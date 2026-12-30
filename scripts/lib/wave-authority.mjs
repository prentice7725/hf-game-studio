// Local-only authority for ordinary waves. The project lock and audit chain
// are shared with M12, but a session grant never authorizes an ordinary wave.
import fs from 'node:fs';
import path from 'node:path';
import {ledger,audit,projectLock,safePath} from './delegation.mjs';
import {locate,guardIndependent} from './session-access.mjs';
import {contractHash,fileHash,planContract} from './execution.mjs';
import {worktreeStatus,checkLinkedTree} from './git-state.mjs';
import {assertDirector,assertLocalDirector,hostModel,resolveHost} from './host.mjs';
import {assertStaged} from './publication-proof.mjs';
import {objects,verifyPublication} from './parallel.mjs';
import {homeDir,plan,finish,readState,writeState,hashFiles,dirtyPaths} from '../task.mjs';
import {finished,mainRoot,gitOut,land,worktreePath} from '../wave.mjs';

const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const same=(a,b)=>contractHash(a)===contractHash(b);
const live=repo=>worktreeStatus(repo,gitOut);
function snapshot(repo){
 const status=live(repo);
 if(status.dirty||!status.branch)throw Error('CLEAN_BRANCH_REQUIRED');
 return status;
}
function pinned(repo,name){
 if(!safePath(repo,name))throw Error('INVALID_WAVE_PATH');
 return {name,sha256:fileHash(path.join(repo,name))};
}
function eligible(repo,p,paths,context){
 const role=p.wave_role;
 const rules=Object.hasOwn(paths,role)&&paths[role];
 if(!role||!Array.isArray(rules)||!rules.length||p.allow_out_of_scope.length||
    p.scope.some(name=>!safePath(repo,name)||!rules.some(r=>r.endsWith('/')?name.startsWith(r):name===r)||
     context.some(c=>c.name.toLowerCase()===name.toLowerCase())))throw Error('WAVE_ROLE_OR_PATH');
 if(!p.execution||p.execution.mode==='STUDIO'||p.unclassified.length)throw Error('WAVE_EXECUTION_REQUIRED');
}

function profile(repo,input,p){
 // A bundle's input files are versioned data. Their bytes are bound at start
 // and compared again at publication, while the recipe is pinned in the grant.
 const data=p.shared?.outputs.flatMap(b=>b.inputs)??[];
 const criteria=p.criteria_files.filter(f=>!data.includes(f)).map(f=>pinned(repo,f));
 return {role:p.wave_role,kind:p.kind,execution:p.execution,checks:p.acceptance_commands,
  static:p.static_commands,criteria,success:p.success_criteria,baseline:input.baseline_green,
  contract:planContract({...p,scope:[],objective:''}),learning:input.learning,asset_pipeline:input.asset_pipeline};
}
function proposal(ctx,file,previous){
 const {repo,key,host,model}=ctx;
 const {head,branch}=snapshot(repo),spec=read(file);
 const {paths,context:docs,tasks}=spec;
 if(Object.keys(spec).some(k=>!['paths','context','tasks'].includes(k))||
   !Array.isArray(tasks)||!tasks.length||!Array.isArray(docs)||!docs.length||
   !paths||typeof paths!=='object'||Array.isArray(paths)||
   Object.values(paths).some(list=>!Array.isArray(list)||!list.length||list.some(n=>!safePath(repo,n))))
  throw Error('INVALID_WAVE_DELEGATION');
 const context=docs.map(n=>pinned(repo,n));
 const profiles=tasks.map(name=>{
  const input=read(path.resolve(path.dirname(file),name)),p=plan(input,{repo,host});
  eligible(repo,p,paths,context);
  return profile(repo,input,p);
 });
 if(Object.keys(paths).some(role=>!profiles.some(p=>p.role===role)))throw Error('UNUSED_WAVE_ROLE');
 const policy={type:'wave',project:key,repo,host,model,base:head,branch,previous,context,paths,profiles,
  integration:'sequential',local_commits:true,push:false,external_calls:0};
 return {policy,id:contractHash(policy)};
}

function validate(ctx,grant,input){
 const {repo,host,model,key,dir,env}=ctx,{policy}=grant;
 if(ledger(dir).wave?.id!==grant.id||contractHash(policy)!==grant.id)throw Error('DELEGATION_REVOKED');
 const {head,branch}=snapshot(repo);
 if(policy.project!==key||policy.repo!==repo||policy.branch!==branch||policy.host!==host||policy.model!==model||
    policy.context.some(c=>!same(c,pinned(repo,c.name))))throw Error('DELEGATION_CONTEXT_CHANGED');
 gitOut(repo,['merge-base','--is-ancestor',policy.base,head]);
 const p=plan(input,{repo,host,baselineWarning:false});
 eligible(repo,p,policy.paths,policy.context);
 if(!policy.profiles.some(row=>same(row,profile(repo,input,p))))throw Error('WAVE_CONTRACT_CHANGED');
 const active=readState(p.task_id,env,repo);
 if(!active?.contract||active.campaign||active.host!==host||active.host_model!==model||
   active.repo!==worktreePath(repo,p.task_id,env)||active.held||!active.verify?.ok||
   Object.keys(active.dirty_before).length||planContract(p)!==active.contract.plan_sha256)
  throw Error('WAVE_VERIFICATION_REQUIRED');
 for(const dep of p.after??[]){
  if(!finished(dep,{repo,env,landedOnly:true}))throw Error('WAVE_DEP_PENDING: '+dep);
 }
 const changed=Object.keys(active.verify.changed_hashes);
 if(!changed.length||changed.some(f=>!p.scope.includes(f)||!safePath(active.repo,f)||!safePath(repo,f)))
  throw Error('WAVE_COMMIT_SCOPE');
 if(!same(hashFiles(repo,p.criteria_files),active.criteria_before))throw Error('WAVE_CRITERIA_CHANGED');
 checkLinkedTree(repo,active.repo,gitOut);
 if(!finish(input,{repo:active.repo,host,env}).done)throw Error('LAND_INCOMPLETE');
 return {active,head};
}

// Verify in a detached tree. Failure before publication leaves the main tree untouched.
function prepare(ctx,file,input,base,active){
 const {repo,dir,host,env}=ctx,files=active.verify.changed_hashes,names=Object.keys(files);
 const tree=fs.mkdtempSync(path.join(dir,'wave-'));
 gitOut(repo,['worktree','add','--detach',tree,base]);
 try{
  checkLinkedTree(repo,tree,gitOut);
  const result=land([file],{repo,env,host,previewRoot:tree,approvedTaskHash:contractHash(input)});
  if(!result.ok)throw Error('WAVE_INTEGRATION_FAILED');
  if(!same(hashFiles(tree,dirtyPaths(tree)),files))throw Error('INTEGRATION_FILES_CHANGED');
  gitOut(tree,['--literal-pathspecs','add','--',...names]);
  assertStaged(tree,active.verify);
  gitOut(tree,['commit','-m','Wave '+input.task_id]);
  assertStaged(tree,active.verify,'HEAD');
  const {head:revision,dirty,branch}=live(tree);
  const changed=gitOut(tree,['diff','--no-renames','--name-only','-z',base,revision]).split('\0').filter(Boolean);
  if(dirty||branch||!same(changed.sort(),names.sort())||!same(hashFiles(tree,names),files)||
     gitOut(tree,['rev-parse',revision+'^']).trim()!==base)throw Error('INTEGRATION_COMMIT_CHANGED');
  return {base,revision,files,blobs:objects(tree,names,revision)};
 }finally{gitOut(repo,['worktree','remove','--force',tree]);}
}

function publishOne(ctx,grant,file){
 const {repo,env,dir,log}=ctx,input=read(file),{task_id, wave_role:role}=input;
 const {active,head}=validate(ctx,grant,input);
 const verification_id=active.verify.id;
 const events=ledger(dir).rows.filter(e=>e.id===grant.id&&e.task_id===task_id&&e.verification_id===verification_id);
 const done=events.find(e=>e.action==='wave-published');
 if(done){
  gitOut(repo,['merge-base','--is-ancestor',done.revision,head]);
  return {task_id,status:'ALREADY_PUBLISHED',revision:done.revision};
 }
 const prior=events.findLast(e=>e.action==='wave-prepared'&&[e.base,e.revision].includes(head));
 const record=prior??prepare(ctx,file,input,head,active);
 if(!same(record.files,active.verify.changed_hashes))throw Error('WAVE_PUBLICATION_CHANGED');
 if(!same(input,read(file)))throw Error('TASK_CHANGED');
 const current=validate(ctx,grant,input);
 if(current.head!==head||current.active.verify.id!==verification_id)throw Error('WAVE_PUBLICATION_CHANGED');
 const info={id:grant.id,task_id,role,verification_id,revision:record.revision};
 if(!prior)log({action:'wave-prepared',...info,...record});
 if(head!==record.revision)gitOut(repo,['merge','--ff-only',record.revision]);
 const after=snapshot(repo);
 if(after.head!==record.revision||after.branch!==grant.policy.branch)throw Error('PUBLISH_CHANGED');
 verifyPublication(repo,[{active}],[record]);
 const at=new Date().toISOString();
 current.active.land={repo,at,head:record.revision,files:record.files,integration:{ok:true,at}};
 writeState(current.active,env);
 log({action:'wave-published',...info});
 return {task_id,status:'PUBLISHED',revision:record.revision};
}

async function publishFiles(ctx,args){
 const {repo,dir,env,log}=ctx;
 const id=ledger(dir).wave?.id;
 if(!id)throw Error('WAVE_DELEGATION_REQUIRED');
 const results=[];
 // Release the M12 lock between cards so a pending revocation can take
 // effect. Never silently switch to a different grant during a batch.
 for(const file of args){
  const result=await projectLock(dir,()=>{
   const {wave}=ledger(dir);
   try{
    if(wave?.id!==id)throw Error('DELEGATION_REVOKED');
    guardIndependent(repo,homeDir(env),gitOut,contractHash);
    return publishOne(ctx,wave,file);
   }catch(e){
    const reason=e.message.slice(0,500);
    let task_id;
    try{task_id=read(file).task_id;}catch{}
    log({action:'wave-held',id,task_id,reason:reason.split(':')[0].slice(0,80)});
    return {file,task_id,status:'HELD',reason};
   }
  });
  results.push(result);
 }
 return {ok:results.every(r=>r.status!=='HELD'),results};
}

export async function waveAuthority(command,args,{repo=process.cwd(),env=process.env}={}){
 const {root}=mainRoot(repo,gitOut);
 const {key,dir}=locate(root,homeDir(env),gitOut,contractHash);
 const {host}=resolveHost({env});
 const thread=env.CODEX_THREAD_ID||env.CLAUDE_CODE_SESSION_ID||host;
 const log=event=>audit(dir,thread,event);
 const ctx={repo:root,dir,key,host,env,log};
 if(!['history','revoke'].includes(command)){
  ctx.model=hostModel(host,env);
  assertDirector(ctx.model,host);
  assertLocalDirector(ctx.model,host,env);
 }
 if(command==='publish'&&args.length)return publishFiles(ctx,args);

 return projectLock(dir,()=>{
  const {wave,rows,previous}=ledger(dir);
  if(command==='history'&&!args.length)return {active:wave?.id??null,events:rows.filter(e=>e.action.startsWith('wave-'))};
  if(command==='revoke'&&args.length===1){
   if(wave?.id!==args[0])throw Error('DELEGATION_MISMATCH');
   log({action:'wave-revoke',id:wave.id});
   return {status:'REVOKED',id:wave.id};
  }
  guardIndependent(root,homeDir(env),gitOut,contractHash);

  if(command==='delegation-plan'&&args.length===1||command==='delegate'&&args.length===2){
   if(wave)throw Error('REVOKE_EXISTING_DELEGATION_FIRST');
   const grant=proposal(ctx,args[0],previous);
   if(command==='delegation-plan')return grant;
   if(args[1]!==grant.id)throw Error('APPROVAL_MISMATCH');
   log({action:'wave-grant',...grant});
   return {status:'DELEGATED',...grant};
  }
  throw Error('INVALID_WAVE_ARGUMENTS');
 });
}
