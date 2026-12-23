// One approved board per Git common directory. Each call is short-lived:
// the director process is never the owner of a running service.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
import {campaign} from './persistent.mjs';
import {homeDir,readState,verificationIdentity} from './task.mjs';
import {gitOut} from './wave.mjs';
import {worktreeStatus} from './lib/git-state.mjs';
import {approvedEvidence} from './lib/review-evidence.mjs';
import {contractHash,fileHash,callDirectory,reviewScope,approvedCalls,assertContract} from './lib/execution.mjs';
import {requireMode} from './lib/persistent-host.mjs';
import {parallelRun} from './lib/parallel.mjs';
import {locate} from './lib/session-access.mjs';
import {assertLocalDirector,hostModel} from './lib/host.mjs';
import {pending} from './lib/lesson-flow.mjs';
import {libraryPath} from './lib/reference-graph.mjs';

const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const now=()=>new Date().toISOString();
const text=s=>typeof s==='string'&&s.trim()&&s.length<=2000;
const seat=(state,thread)=>state.members.find(m=>m.thread===thread);
const real=p=>fs.realpathSync.native(p);
function location(repo,env){
 try{return locate(repo,homeDir(env),gitOut,contractHash);}
 catch(e){
  if(/dubious ownership|unsafe repository/i.test(e.message))throw Error('PROJECT_OWNERSHIP: verify the project owner before starting Studio');
  throw e;
 }
}

function proposal(file,repo,env,origin,base){
 const spec=read(file);
 if(!spec||Object.keys(spec).some(k=>!['run','milestone','roles','context'].includes(k))||
    !text(spec.run)||!text(spec.milestone)||!spec.roles||Array.isArray(spec.roles)||typeof spec.roles!=='object'||
    !Array.isArray(spec.context??[]))throw Error('INVALID_STUDIO_SPEC');
 const {summary,phases}=campaign(path.resolve(path.dirname(file),spec.run),{repo,env});
 if(!summary.orchestration)throw Error('PARALLEL_PLAN_REQUIRED');
 const assignments=Object.create(null);
 for(const [role,ids] of Object.entries(spec.roles)){
  if(role==='all'||!/^[\p{L}\p{N}_-]{1,40}$/u.test(role)||!Array.isArray(ids)||!ids.length)throw Error('INVALID_ROLE');
  for(const id of ids){
   if(typeof id!=='string'||Object.hasOwn(assignments,id))throw Error('DUPLICATE_ASSIGNMENT');
   assignments[id]=role;
  }
 }
 if(Object.keys(assignments).length!==phases.length||phases.some(({p})=>!Object.hasOwn(assignments,p.task_id)))
  throw Error('INCOMPLETE_ASSIGNMENTS');
 const context=(spec.context??[]).map(name=>{
  if(!text(name)||path.isAbsolute(name))throw Error('INVALID_CONTEXT');
  const full=real(path.resolve(repo,name)),rel=path.relative(repo,full);
  if(!rel||rel.startsWith('..')||path.isAbsolute(rel))throw Error('INVALID_CONTEXT');
  return {file:rel,sha256:fileHash(full)};
 });
 const paths=new Set(context.map(c=>c.file.replaceAll('\\','/').normalize('NFC').toLowerCase()));
 for(const p of summary.phases)for(const name of [...p.scope,...p.exceptions]){
  if(!text(name)||/[\\:*?]/.test(name)||name.split('/').some(part=>!part||/[. ]$/.test(part)||part.toLowerCase()==='.git'))
   throw Error('INVALID_SESSION_PATH');
  if(paths.has(name.normalize('NFC').toLowerCase()))throw Error('CONTEXT_WRITE_CONFLICT');
 }
 // Carry only the context for the assigned task, never the entire design corpus.
 for(const [i,phase] of phases.entries()){
  const {design_context,context_sections}=phase.input;
  if(design_context)summary.phases[i].design_context=design_context;
  if(context_sections)summary.phases[i].context_sections=context_sections;
 }
 const approval={summary,assignments,context,origin,base,milestone:spec.milestone,library:path.resolve(libraryPath(env))};
 return {approval,digest:contractHash(approval),phases};
}

function describe(state,thread,env){
 const role=seat(state,thread)?.role;
 const roles=[...new Set(['director',...Object.values(state.assignments)])].map(name=>{
  const member=state.members.find(m=>m.role===name);
  return {role:name,occupied:!!member,last_seen:member?.seen,
   handoff_id:member?contractHash([state.digest,name,member.token]):undefined};
 });
 const jobs=state.jobs.map(j=>{
  const p=state.summary.phases.find(x=>x.task_id===j.id);
  const ledger=callDirectory({task_id:j.id,campaign:j.binding},homeDir(env));
  const spent=fs.existsSync(ledger)?fs.readdirSync(ledger).filter(f=>/^\d+$/.test(f)).length:0;
  return {spent,remaining:approvedCalls(j)-spent,task_id:j.id,role:j.binding.role,status:j.status,objective:p.objective,
   lanes:j.lanes,waits:j.waits.filter(w=>!state.completed.some(c=>c.task_id===w.on)),error:j.error,
   ...(j.binding.role===role||role==='director'?{task:p.task,repo:j.path,scope:p.scope,exceptions:p.exceptions,
    design_context:p.design_context,context_sections:p.context_sections,hybrid:p.hybrid,
    criteria:p.criteria,calls:approvedCalls(j),original_calls:p.calls,grants:j.grants,
    pending_budget:j.pending_budget&&{id:j.pending_budget.id,request:j.pending_budget.request},work:j.work,manual:j.manual}:{} )};
 });
 const projects=new Set(state.summary.phases.map(p=>p.learning?.project).filter(Boolean));
 let reviews={};
 if(projects.size)try{reviews.lesson_reviews=pending(state.library).filter(r=>projects.has(r.row.project));}
 catch(e){reviews.lesson_review_error=e.message;}
 const added=state.jobs.reduce((n,j)=>n+approvedCalls(j)-j.binding.calls,0);
 return {budget:{calls:state.summary.budget.calls+added},original_budget:state.summary.budget,
  studio:state.summary.id,repo:state.summary.repo,milestone:state.milestone,digest:state.digest,
  role,roles,context:state.context,head:state.head,completed:state.completed,progress:[state.completed.length,jobs.length],
  jobs,notes:state.notes.filter(n=>role==='director'||n.to==='all'||n.to===role||n.from===role),
  answers:state.questions.filter(q=>q.answer),...reviews};
}

async function operate(command,args,here,env){
 const {dir,key,root}=here;
 const file=path.join(dir,'state.json');
 const thread=requireMode(env);
 let state=fs.existsSync(file)?read(file):null;
 const save=()=>{
  const tmp=file+'.'+randomUUID();
  fs.writeFileSync(tmp,JSON.stringify(state,null,2),{mode:0o600,flag:'wx'});
  fs.renameSync(tmp,file);
 };
 if(command==='plan'||command==='approve'){
  if(state)throw Error('STUDIO_ALREADY_ACTIVE');
  const config=real(args[0]);
  const live=worktreeStatus(root,gitOut);
  if(live.dirty||!live.branch)throw Error('CLEAN_BRANCH_REQUIRED');
  const {approval,digest,phases}=proposal(config,root,env,thread,live.head);
  if(command==='plan')return {config,...approval,digest};
  if(args[1]!==digest)throw Error('APPROVAL_MISMATCH');
  if(phases.some(({p})=>readState(p.task_id,env)))throw Error('TASK_ALREADY_EXISTS');
  if(phases.some(({p})=>p.execution.hybrid&&p.execution.review==='cross_family')&&
     !assertLocalDirector(hostModel('codex',env),'codex',env).family)throw Error('REVIEW_AUTHOR_UNVERIFIED');
  state={...approval,config,digest,session:key,approved_at:now(),questions:[],completed:[],notes:[],
   members:[{role:'director',thread,seen:now(),token:randomUUID()}]};
  parallelRun({state,repo:root,env,phases,dir,save,role:'director',command:'status'});
 }
 if(!state){
  if(command==='status')return {status:'NO_STUDIO',repo:root};
  throw Error('STUDIO_APPROVAL_REQUIRED');
 }
 const repo=state.summary.repo;
 if(state.session!==key||location(repo,env).key!==key)throw Error('STUDIO_REPO_CHANGED');
 const member=seat(state,thread);
 const info=()=>describe(state,thread,env);
 let blocked;
 const status=()=>{
  const board=info();
  return {...board,status:blocked?'BLOCKED':state.completed.length===state.jobs.length?'DONE':'ACTIVE',reason:blocked,
  questions:[...state.questions.filter(q=>!q.answer),...state.jobs.flatMap(j=>(j.manual??[]).map(m=>({task_id:j.id,...m})))],
  spent:board.jobs.reduce((sum,j)=>sum+j.spent,0)};
 };
 if(command==='archive'){
  if(member?.role!=='director'||args[0]!==state.digest||state.batch||state.jobs.some(j=>j.status==='RUNNING'||j.publish))
   throw Error('ARCHIVE_REQUIRES_STOPPED_STUDIO');
  fs.renameSync(file,path.join(dir,'archive-'+randomUUID()+'.json'));
  return {status:'ARCHIVED'};
 }
 if(command==='leave'){
  if(!member||state.batch||state.jobs.some(j=>j.binding.role===member.role&&j.publish))throw Error('CANNOT_LEAVE');
  for(const j of state.jobs)if(j.binding.role===member.role&&j.status==='RUNNING')j.status='READY';
  state.members=state.members.filter(m=>m!==member);
  save();return {status:'RELEASED',role:member.role};
 }
 // A changed brief, task, design input or call allocation needs reapproval.
 let phases;
 try{
  const result=proposal(state.config,repo,env,state.origin,state.base);
  const {summary,assignments,context,origin,base,milestone,library}=state;
  if(result.digest!==state.digest||contractHash({summary,assignments,context,origin,base,milestone,library})!==state.digest)
   throw Error('STUDIO_REAPPROVAL_REQUIRED');
  phases=result.phases;
  const expected=summary.orchestration.graph.map(({id,lanes,waits})=>({
   id,lanes,waits,binding:{digest:state.digest,session:key,role:assignments[id],
    calls:summary.phases.find(p=>p.task_id===id).calls}
  }));
  if(state.branch!==summary.orchestration.branch||
    contractHash(state.jobs.map(({id,lanes,waits,binding})=>({id,lanes,waits,binding})))!==contractHash(expected))
   throw Error('STUDIO_BINDING_CHANGED');
  const live=worktreeStatus(repo,gitOut);
  if(live.dirty||live.branch!==state.branch||live.head!==state.head&&!state.batch&&!state.jobs.some(j=>j.publish))
   throw Error('STUDIO_BASE_CHANGED');
 }catch(e){
  // An unavailable director must not strand a changed project. Reclaiming
  // the seat can only allow an orderly shutdown, never dispatch a task.
  if(command!=='status'&&!(args[0]==='director'&&['join','takeover'].includes(command)))throw e;
  blocked=e.message;
 }
 if(command==='status'||command==='approve')return status();
 if(command==='join'||command==='takeover'){
  const role=args[0];
  const current=info().roles.find(r=>r.role===role);
  if(!current||member&&member.role!==role)throw Error('INVALID_SESSION_ROLE');
  if(command==='takeover'){
   if(!current.occupied||!args[1]||args[1]!==current.handoff_id)throw Error('HANDOFF_CHANGED');
   state.members=state.members.filter(m=>m.role!==role);
  }else if(current.occupied&&!member)throw Error('ROLE_OCCUPIED');
  if(!member||command==='takeover')state.members.push({role,thread,seen:now(),token:randomUUID()});
  else member.seen=now();
  save();return status();
 }
 if(!member)throw Error('JOIN_REQUIRED');
 member.seen=now();
 if(command==='budget-request'||command==='budget-approve'){
  const approving=command==='budget-approve';
  const [task_id,extraText,reviewer,model,manifest,sha]=args;
  const job=state.jobs.find(j=>j.id===task_id);
  if(!job||member.role!=='director'&&(approving||member.role!==job.binding.role))throw Error('SESSION_NOT_ASSIGNED');
  if(approving&&job.grants?.some(g=>g.id===extraText))return status();
  const pending=job.pending_budget;
  if(approving&&(!pending||pending.id!==extraText))throw Error('APPROVAL_MISMATCH');
  const spec=approving?pending.spec:{extra:Number(extraText),reviewer,model,manifest:manifest&&real(manifest),sha};
  const previous=approvedCalls(job);
  if(!Number.isSafeInteger(spec.extra)||spec.extra<1||!Number.isSafeInteger(previous+spec.extra)||
     !Number.isSafeInteger(info().budget.calls+spec.extra)||!['claude','codex','agy','gemini-api'].includes(spec.reviewer)||
     !text(spec.model)||!['RUNNING','NEEDS_USER','BLOCKED'].includes(job.status)||job.publish)throw Error('INVALID_REVIEW_EXTENSION');
  const active=readState(task_id,env),phase=phases.find(p=>p.p.task_id===task_id);
  if(!active?.verify?.ok||active.held||active.repo!==job.path||contractHash(active.campaign)!==contractHash(job.binding)||
     active.plan.execution.review==='self'||verificationIdentity(job.path,active)!==active.verify.id)throw Error('VERIFICATION_CHANGED');
  assertContract(active,phase.input,phase.p);
  assertContract(active,phase.input,active.plan);
  const evidence=approvedEvidence(spec.manifest,spec.sha,active,spec.reviewer,{payloadMode:'temp-dir'},env);
  const scope=reviewScope(active,spec.reviewer,spec.model,evidence?.manifest_sha256);
  const request={digest:state.digest,task_id,previous,extra:spec.extra,scope,
   attachments:(evidence?.frames.length??0)+(evidence?.metrics.length??0)};
  const id=contractHash(request);
  if(!approving){
   job.pending_budget={id,request,spec,at:now()};
   save();return {status:'APPROVAL_REQUIRED',id,request};
  }
  if(id!==extraText)throw Error('APPROVAL_MISMATCH');
  (job.grants??=[]).push({id,request,approved_at:now(),requested_at:pending.at});
  delete job.pending_budget;
  save();return status();
 }
 if(command==='note'){
  const [to,message]=args;
  if(!text(message)||to!=='all'&&!info().roles.some(r=>r.role===to))throw Error('INVALID_NOTE');
  state.notes.push({from:member.role,to,message,at:now()});
  save();return status();
 }
 if(!['next','ask','answer','retry'].includes(command))throw Error('INVALID_SESSION_COMMAND');
 const result=await parallelRun({state,command,arg:args[0],role:member.role,repo,phases,env,dir,save,concurrent:true});
 save();
 const board=info();
 const active=board.jobs.filter(j=>j.role===member.role&&j.status==='RUNNING');
 const blockers=board.jobs.filter(j=>j.status==='BLOCKED'&&(member.role==='director'||j.role===member.role))
  .map(({task_id,error})=>({task_id,error}));
 const affected=new Set(blockers.map(j=>j.task_id));
 const dependents=[];
 for(let count=-1;count!==affected.size;){
  count=affected.size;
  for(const j of board.jobs)if(!affected.has(j.task_id)&&j.status==='QUEUED'&&j.waits.some(w=>affected.has(w.on))){
   affected.add(j.task_id);
   dependents.push({task_id:j.task_id,waits:j.waits});
  }
 }
 return {...result,...board,active,blockers,dependents,
  status:blockers.length&&!active.length?'BLOCKED':result.status==='BLOCKED'&&state.jobs.some(j=>j.status==='QUEUED'||j.status==='READY')?'WAITING':result.status};
}

export async function sessions([command,...args],{repo=process.cwd(),env=process.env}={}){
 const counts={plan:[1],approve:[2],status:[0],join:[1],takeover:[2],leave:[0],note:[2],
  'budget-request':[4,6],'budget-approve':[2],next:[0,1],retry:[1],ask:[1],answer:[1],archive:[1]};
 if(!Object.hasOwn(counts,command)||!counts[command].includes(args.length))throw Error('INVALID_SESSION_ARGUMENTS');
 requireMode(env);
 const here=location(repo,env);
 if(command==='status'&&!fs.existsSync(path.join(here.dir,'state.json')))return {status:'NO_STUDIO',repo:here.root};
 fs.mkdirSync(here.dir,{recursive:true,mode:0o700});
 // OS-backed lock releases even when a CLI process is killed. No long-lived
 // database connection or lock is held while a developer edits a worktree.
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(path.join(here.dir,'lock.sqlite'),{timeout:30000});
 try{
  db.exec('BEGIN IMMEDIATE');
  return await operate(command,args,here,env);
 }finally{db.close();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{console.log(JSON.stringify(await sessions(process.argv.slice(2)),null,2));}
 catch(e){console.error(e.message);process.exitCode=1;}
}
