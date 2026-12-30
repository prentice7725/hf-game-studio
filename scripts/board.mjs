import {registrationPreflight} from './lib/registration-preflight.mjs';
// One manually coordinated wave per project. The host owns session creation.
import {maintain} from './lib/storage-hook.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {actor,boardFile,boardMember,checkInputs,readBoard} from './lib/board-access.mjs';
import {contractHash,fileHash,planContract} from './lib/execution.mjs';
import {projectLock,safePath} from './lib/delegation.mjs';
import {locate} from './lib/session-access.mjs';
import {checkLinkedTree,worktreeStatus} from './lib/git-state.mjs';
import {finish,homeDir,plan,readState} from './task.mjs';
import {finished,gitOut,mainRoot,open,land,waves,describePlan,worktreePath} from './wave.mjs';

const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const now=()=>new Date().toISOString();
const valid=s=>typeof s==='string'&&s.trim()&&s.length<=2000;
function proposal(file,here,who,env){
 const spec=read(file),{root:repo,key}=here;
 mainRoot(repo,gitOut);
 const {head:base,branch,dirty}=worktreeStatus(repo,gitOut);
 if(!branch||dirty)throw Error('CLEAN_BRANCH_REQUIRED');
 if(!spec||Object.keys(spec).some(k=>!['tasks','context','milestone'].includes(k))||!valid(spec.milestone)||
    !Array.isArray(spec.tasks)||!spec.tasks.length||!Array.isArray(spec.context??[]))throw Error('INVALID_BOARD');
 const context=(spec.context??[]).map(name=>{
  if(!safePath(repo,name))throw Error('INVALID_BOARD_CONTEXT');
  return {name,hash:fileHash(path.join(repo,name))};
 });
 const roles=new Map(),graph=[],ids=new Set();
 const jobs=spec.tasks.map(row=>{
  if(!row||Object.keys(row).some(k=>!['card','host'].includes(k))||!valid(row.card)||!['claude','codex'].includes(row.host))throw Error('INVALID_BOARD_TASK');
  const card=fs.realpathSync(path.resolve(path.dirname(file),row.card)),input=read(card);
  const p=plan(input,{repo,host:row.host,baselineWarning:false});
  const {task_id:id,wave_role:role}=p;
  if(!role||['director','all'].includes(role)||roles.has(role)&&roles.get(role)!==row.host||
    !p.execution||p.execution.mode==='STUDIO'||p.unclassified.length||p.allow_out_of_scope.length||
    p.scope.some(f=>!safePath(repo,f)||context.some(c=>c.name.toLowerCase()===f.toLowerCase())))
   throw Error('INVALID_BOARD_CONTRACT: '+id);
  if(ids.has(id.toLowerCase())||readState(id,env,repo))throw Error('TASK_ALREADY_EXISTS: '+id);
  roles.set(role,row.host);ids.add(id.toLowerCase());
  const task=describePlan(p);
  for(const k of ['criteria','writes'])task[k]=task[k].map(n=>n.normalize('NFC').toLowerCase());
  graph.push(task);
  return {id,role,host:row.host,card,input:contractHash(input),contract:planContract(p),
   repo:worktreePath(repo,id,env),objective:p.objective,scope:p.scope,criteria:p.success_criteria,
   execution:p.execution,checks:[...p.static_commands,...p.acceptance_commands]};
 });
 if(waves(graph,{done:id=>finished(id,{repo,env,landedOnly:true})}).length!==1)throw Error('BOARD_NOT_INDEPENDENT');
 const board={project:key,repo,branch,base,director:who,milestone:spec.milestone,context,jobs,
  automatic_commits:false,push:false,persistent:false};
 return {plan:board,digest:contractHash(board)};
}

function view(b,who,env){
 const member=boardMember(b,who),role=member?.role;
 const jobs=b.plan.jobs.map(job=>{
  const update=b.updates[job.id],state=readState(job.id,env,job.repo);
  const landed=state?.board?.digest===b.digest&&state.land?.integration?.ok&&state.land.repo===b.plan.repo;
  return {id:job.id,role:job.role,host:job.host,objective:job.objective,...update,
   status:landed?'LANDED':update.status,
   ...(role===job.role||role==='director'?{card:job.card,repo:job.repo,scope:job.scope,criteria:job.criteria,
    started:state?.board?.digest===b.digest,verified:state?.verify?.ok??false}:{} )};
 });
 return {digest:b.digest,milestone:b.plan.milestone,repo:b.plan.repo,role,context:b.plan.context,
  roles:[...new Set(b.plan.jobs.map(j=>j.role))].map(name=>({name,occupied:b.members.some(m=>m.role===name)})),
  jobs,notes:b.notes.filter(n=>role&&(role==='director'||[n.from,n.to,'all'].includes(role))),
  status:jobs.every(j=>j.status==='LANDED')?'DONE':'ACTIVE'};
}

export async function board([cmd,...args],{repo=process.cwd(),env=process.env}={}){
 if(cmd==='preflight'){
  if(!valid(args[0])||args.length>2||args.length===2&&args[1]!=='--all')throw Error('INVALID_BOARD_ARGUMENTS');
  const who=actor(env),here=locate(repo,homeDir(env),gitOut,contractHash);
  if(readBoard(here.dir)||fs.existsSync(path.join(here.dir,'state.json')))throw Error('BOARD_ALREADY_ACTIVE');
  const {plan:spec,digest}=proposal(args[0],here,who,env);
  const rows=spec.jobs.map(j=>{
   const input=read(j.card),p=plan(input,{repo:here.root,host:j.host,baselineWarning:false});
   if(contractHash(input)!==j.input||planContract(p)!==j.contract)throw Error('BOARD_INPUT_CHANGED');
   return {input,p};
  });
  return registrationPreflight({root:here.root,base:spec.base,digest,rows,env,all:args.length===2});
 }
 const counts={integrate:args.length||1,'takeover-plan':0,takeover:1,plan:1,approve:2,status:0,join:1,leave:0,release:1,note:2,block:2,resume:1,report:1,return:2,archive:1,cancel:1};
 if(!Object.hasOwn(counts,cmd)||args.length!==counts[cmd]||!args.every(valid))throw Error('INVALID_BOARD_ARGUMENTS');
 const who=actor(env),here=locate(repo,homeDir(env),gitOut,contractHash);
 const {dir,key}=here;
 return projectLock(dir,()=>{
  let b=readBoard(dir);
  const save=()=>{
   b.history.push({at:now(),session:who.session,cmd,target:cmd==='integrate'?args:args[0]});
   const file=boardFile(dir),tmp=file+'.'+randomUUID();
   fs.writeFileSync(tmp,JSON.stringify(b,null,2),{flag:'wx',mode:0o600});
   fs.renameSync(tmp,file);
   return view(b,who,env);
  };
  if(cmd==='plan'||cmd==='approve'){
   if(b||fs.existsSync(path.join(dir,'state.json')))throw Error('BOARD_ALREADY_ACTIVE');
   const spec=proposal(args[0],here,who,env);
   if(cmd==='plan')return spec;
   if(spec.digest!==args[1])throw Error('APPROVAL_MISMATCH');
   const {jobs,base,branch,repo:main}=spec.plan;
   return open(jobs.map(j=>j.card),{boardOpening:true,repo:main,env,host:who.host,expectedHead:base,expectedBranch:branch,registerBoard(){
    for(const j of jobs){
     checkLinkedTree(main,j.repo,gitOut);
     const status=worktreeStatus(j.repo,gitOut);
     if(status.dirty||status.branch||status.head!==base)throw Error('BOARD_WORKTREE_CHANGED');
     checkInputs(spec,j);
    }
    b={...spec,members:[{...who,role:'director'}],notes:[],history:[],
     updates:Object.fromEntries(jobs.map(j=>[j.id,{status:'OPEN'}]))};
    return save();
   }});
  }
  if(!b&&cmd==='status')return {status:'NO_BOARD'};
  if(!b||b.plan.project!==key)throw Error('BOARD_REQUIRED');
  const member=boardMember(b,who),director=member?.role==='director';
  const [target,message]=args;
  if(cmd==='status')return view(b,who,env);
  if(cmd==='takeover-plan'||cmd==='takeover'){
   const previous=b.members.find(m=>m.role==='director');
   if(member||who.host!==previous.host||who.model!==previous.model)throw Error('BOARD_TAKEOVER_DENIED');
   const request={digest:b.digest,previous:previous.session,replacement:who,version:b.history.length};
   const id=contractHash(request);
   if(cmd==='takeover-plan')return {id,request};
   if(target!==id)throw Error('HANDOFF_CHANGED');
   b.members=b.members.filter(m=>m!==previous);
   b.members.push({...who,role:'director'});
   return save();
  }
  if(cmd==='integrate'){
   if(!director||new Set(args).size!==args.length)throw Error('BOARD_DIRECTOR_REQUIRED');
   const root=b.plan.repo;
   const live=worktreeStatus(root,gitOut);
   if(live.branch!==b.plan.branch||live.head!==b.plan.base)throw Error('BOARD_BASE_CHANGED');
   const cards=args.map(id=>{
    const job=b.plan.jobs.find(j=>j.id===id);
    if(!job||b.updates[id].status!=='REPORTED')throw Error('BOARD_REPORT_REQUIRED');
    checkInputs(b,job);
    return job.card;
   });
   const result=land(cards,{repo:root,env,host:who.host,boardDigest:b.digest});
   return {...save(),integration:result};
  }
  if(cmd==='archive'||cmd==='cancel'){
   if(!director||target!==b.digest||cmd==='archive'&&view(b,who,env).status!=='DONE')throw Error('BOARD_CLOSE_DENIED');
   save();
   fs.renameSync(boardFile(dir),path.join(dir,'wave-'+b.digest+'-'+randomUUID()+'.json'));
   return {status:cmd==='archive'?'ARCHIVED':'CANCELLED'};
  }
  const assigned=b.plan.jobs.filter(j=>j.role===target);
  if(cmd==='join'){
   if(!assigned.length||assigned.some(j=>j.host!==who.host))throw Error('BOARD_HOST_OR_ROLE');
   if(member&&member.role!==target||!member&&b.members.some(m=>m.role===target))throw Error('ROLE_OCCUPIED');
   for(const j of assigned){
    checkInputs(b,j);
    checkLinkedTree(b.plan.repo,j.repo,gitOut);
    if(b.updates[j.id].status==='OPEN')b.updates[j.id]={status:'ASSIGNED'};
   }
   if(!member)b.members.push({...who,role:target});
   return save();
  }
  if(!member)throw Error('JOIN_REQUIRED');
  if(cmd==='leave'||cmd==='release'){
   const role=cmd==='leave'?member.role:target;
   if(role==='director'||cmd==='release'&&!director||!b.members.some(m=>m.role===role))throw Error('BOARD_RELEASE_DENIED');
   b.members=b.members.filter(m=>m.role!==role);
   for(const j of b.plan.jobs)if(j.role===role&&b.updates[j.id].status==='ASSIGNED')b.updates[j.id]={status:'OPEN'};
   return save();
  }
  if(cmd==='note'){
   if(!assigned.length&&!['director','all'].includes(target))throw Error('INVALID_NOTE');
   b.notes.push({from:member.role,to:target,message,at:now()});
   return save();
  }
  const job=b.plan.jobs.find(j=>j.id===target),update=b.updates[target];
  if(!job||!(cmd==='return'?director:member.role===job.role))throw Error('BOARD_NOT_ASSIGNED');
  if(cmd==='return'&&update.status==='REPORTED'&&!readState(target,env,repo)?.land?.integration?.ok)
   b.updates[target]={status:'BLOCKED',reason:message};
  else if(cmd==='block'&&update.status==='ASSIGNED')b.updates[target]={status:'BLOCKED',reason:message};
  else if(cmd==='resume'&&update.status==='BLOCKED')b.updates[target]={status:'ASSIGNED'};
  else if(cmd==='report'&&update.status==='ASSIGNED'){
   checkInputs(b,job);
   const state=readState(target,env,repo);
   if(state?.board?.digest!==b.digest||!finish(read(job.card),{repo:job.repo,env,host:job.host}).done)
    throw Error('BOARD_FINISH_REQUIRED');
   b.updates[target]={status:'REPORTED',verification:state.verify.id,at:now()};
  }else throw Error('INVALID_BOARD_TRANSITION');
  return save();
 });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const result=await board(process.argv.slice(2));
  if(['approve','join','archive'].includes(process.argv[2]))maintain(process.cwd(),result.status==='ARCHIVED');
  console.log(JSON.stringify(result,null,2));
  if(result.blocked>0&&process.argv[2]==='preflight')process.exitCode=2;
  if(result.integration?.ok===false)process.exitCode=1;
 }
 catch(e){console.error(e.message);process.exitCode=1;}
}
