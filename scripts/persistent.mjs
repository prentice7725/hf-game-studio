// Codex drives implementation in its current thread. This runner owns transitions.
import {processLock} from './lib/process-lock.mjs';
import {maintain} from './lib/storage-hook.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {pending as lessonReviews} from './lib/lesson-flow.mjs';
import {libraryPath} from './lib/reference-graph.mjs';
import {hybridDispatch} from './lib/hybrid.mjs';
import {completionPolicy,usage,limitReason} from './lib/review-cycle.mjs';
import {contractHash,planContract} from './lib/execution.mjs';
import {plan,start,finish,readState,homeDir} from './task.mjs';
import {guardIndependent} from './lib/session-access.mjs';
import {admitRun,gitOut} from './wave.mjs';
import {parallelPlan,parallelRun} from './lib/parallel.mjs';
import {assertLocalDirector,hostModel} from './lib/host.mjs';
import {requireMode} from './lib/persistent-host.mjs';
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const validId=id=>typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id);
const count=n=>Number.isSafeInteger(n)&&n>=0;
const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));

export function campaign(file,{repo=process.cwd(),env=process.env}={}){
 const thread=requireMode(env);
 repo=fs.realpathSync(repo);
 const spec=read(file);
 if(!exact(spec,['id','budget','phases','orchestration','completionPolicy'])||!validId(spec.id)||!exact(spec.budget,['calls'])||
    !count(spec.budget.calls)||!Array.isArray(spec.phases)||!spec.phases.length)throw Error('INVALID_CAMPAIGN');
 let allocated=0;
 const seen=new Set();
 const phases=spec.phases.map(row=>{
  if(!exact(row,['task','calls'])||typeof row.task!=='string'||row.calls!==undefined&&!count(row.calls))throw Error('INVALID_PHASE');
  const task=path.resolve(path.dirname(file),row.task),input=read(task);
  const p=plan(input,{repo,host:'codex',baselineWarning:false});
  const e=p.execution;
  if(!e||p.unclassified.length||seen.has(p.task_id.toLowerCase())||
     (spec.orchestration===undefined&&(input.after??[]).some(id=>!seen.has(id.toLowerCase()))))throw Error('INVALID_PHASE_ORDER_OR_CONTRACT');
  seen.add(p.task_id.toLowerCase());
  const calls=row.calls??e.hybrid?.calls;
  const min=e.review==='self'?0:1;
  const valid=e.hybrid?calls>=min&&calls<=e.hybrid.calls:
   e.mode==='STUDIO'?calls===e.budget.calls:min?calls>=1:calls===0;
  if(!count(calls)||!valid)throw Error('INVALID_PHASE_BUDGET');
  allocated+=calls;
  if(allocated>spec.budget.calls)throw Error('CAMPAIGN_BUDGET_EXCEEDED');
  return {task,input,p,calls};
 });
 const summary={id:spec.id,repo,budget:spec.budget,allocated,phases:phases.map(({task,input,p,calls})=>({
  ...(input.learning?{learning:input.learning,learning_library_sha256:input.learning_library_sha256}:{}),
  task,task_id:p.task_id,objective:p.objective,scope:p.scope,exceptions:p.allow_out_of_scope,
  ...(p.execution.hybrid?{hybrid:p.execution.hybrid}:{}),mode:p.execution.mode,review:p.execution.review,team:p.team,calls,criteria:p.success_criteria,
  input_sha256:contractHash(input),plan_sha256:planContract(p)
 }))};
 if(spec.completionPolicy!==undefined){
  if(spec.orchestration!==undefined)throw Error('COMPLETION_POLICY_REQUIRES_SEQUENTIAL_PHASES');
  summary.completionPolicy=completionPolicy(spec.completionPolicy);
 }
 if(spec.orchestration!==undefined)summary.orchestration=parallelPlan(spec.orchestration,phases,repo);
 const digest=contractHash({thread,summary});
 const dir=path.join(homeDir(env),'campaigns',spec.id);
 return {summary,digest,phases,thread,dir};
}

// Keep the synchronous API for callers that cannot await a batch.
export function run(command,file,arg,options){
 return execute(command,file,arg,options,false);
}
export async function runAsync(command,file,arg,options){
 return execute(command,file,arg,options,true);
}

function execute(command,file,arg,options={},concurrent){
 const env=options.env??process.env;
 const {summary,digest,phases,thread,dir}=campaign(file,options);
 if(command==='plan')return {summary,digest};
 if(!['approve','next','ask','answer','status',...(summary.orchestration?['retry']:['progress'])].includes(command))throw Error('INVALID_COMMAND');
 const repo=summary.repo;
 if(command!=='status')guardIndependent(repo,homeDir(env),gitOut,contractHash);
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const lock=path.join(dir,'lock'),stateFile=path.join(dir,'state.json');
 const unlock=processLock(lock);
 // Publishing memories is independent of the existing execution and human gates.
 function withReviews(result){
  if(command!=='status'&&!['NEEDS_USER','CHECKPOINT','DONE'].includes(result.status))return result;
  const projects=new Set(phases.map(p=>p.input.learning?.project).filter(Boolean));
  if(!projects.size)return result;
  try{
   const reviews=lessonReviews(libraryPath(env)).filter(r=>projects.has(r.row.project));
   return reviews.length?{...result,lesson_reviews:reviews}:result;
  }catch(e){return {...result,lesson_review_error:e.message};}
 }
 if(concurrent)return Promise.resolve().then(advance).then(withReviews).finally(unlock);
 try{return withReviews(advance());}finally{unlock();}
 function advance(){
  const save=()=>{
   const tmp=stateFile+'.tmp';
   fs.writeFileSync(tmp,JSON.stringify(state,null,2),{mode:0o600});
   fs.renameSync(tmp,stateFile);
  };
  let state;
  if(command==='approve'){
   if(arg!==digest||fs.existsSync(stateFile))throw Error('APPROVAL_MISMATCH_OR_EXISTS');
   if(phases.some(({p})=>p.execution.hybrid&&p.execution.review==='cross_family')&&
      !assertLocalDirector(hostModel('codex',env),'codex',env).family)throw Error('REVIEW_AUTHOR_UNVERIFIED');
   if(phases.some(({p})=>readState(p.task_id,env,repo)))throw Error('TASK_ALREADY_EXISTS');
   state={digest,thread,summary,approved_at:new Date().toISOString(),completed:[],questions:[]};
   admitRun(repo,env,'campaign',save);
  }else{
   if(!fs.existsSync(stateFile))throw Error('APPROVAL_REQUIRED');
   state=read(stateFile);
   if(state.thread!==thread||state.digest!==digest||contractHash({thread,summary:state.summary})!==digest)throw Error('CAMPAIGN_CHANGED_REAPPROVAL_REQUIRED');
  }
  if(summary.orchestration)return parallelRun({command,arg,repo,env,phases,dir,state,save,concurrent});
  const progress=()=>{
   const rows=summary.phases.map((phase,i)=>{
    const id=phase.task_id,done=state.completed[i];
    const counts=done??usage({task_id:id,campaign:{digest}},homeDir(env));
    return {task_id:id,objective:phase.objective,status:done?'DONE':i===state.completed.length?'ACTIVE':'QUEUED',
     spent:counts.spent,reviews:counts.reviews??0,review_failures:counts.review_failures??0};
   });
   const sum=key=>rows.reduce((n,r)=>n+r[key],0);
   return {campaign:summary.id,completed:state.completed.length,total:rows.length,phases:rows,
    calls_used:sum('spent'),calls_limit:summary.budget.calls,reviews:sum('reviews'),review_failures:sum('review_failures'),
    stop_after:rows.at(-1).task_id,auto_expand:false,backlog:state.completed.flatMap(r=>r.backlog??[]),
    ...(state.detail?.task_id===rows[state.completed.length]?.task_id&&state.detail?{detail:state.detail}:{})};
  };
  const done=()=>({status:'DONE',completed:state.completed,progress:progress()});
  const bind=calls=>({digest,thread,calls,...(summary.completionPolicy?{completionPolicy:summary.completionPolicy}:{})});
  const index=state.completed.length;
  if(index===phases.length)return done();
  const {input,p,calls,task}=phases[index];
  const task_id=p.task_id;
  const pending=()=>state.questions.filter(q=>!q.answer);
  const waiting=()=>pending().some(q=>!q.defer)||index===phases.length-1&&pending().length>0;
  if(command==='ask'||command==='answer'){
   const items=read(arg);
   if(!Array.isArray(items)||!items.length)throw Error('INVALID_QUESTIONS');
   for(const item of items){
    if(!exact(item,command==='ask'?['id','text','defer']:['id','text'])||!validId(item?.id)||typeof item.text!=='string'||!item.text.trim())throw Error('INVALID_QUESTIONS');
    const q=state.questions.find(x=>x.id===item.id);
    if(command==='ask'){
     if(q)throw Error('DUPLICATE_QUESTION');
     state.questions.push({task_id,id:item.id,text:item.text,defer:item.defer===true});
    }else{
     if(!q||q.answer)throw Error('UNKNOWN_QUESTION');
     q.answer=item.text;
    }
   }
   save();
  }
  if(command==='progress'){
   const detail=read(arg);
   if(!exact(detail,['task_id','step','current','total'])||detail.task_id!==task_id||typeof detail.step!=='string'||!detail.step.trim()||detail.step.length>120||!count(detail.current)||!count(detail.total)||!detail.total||detail.current>detail.total)throw Error('INVALID_PROGRESS');
   state.detail=detail;save();
  }
  const counts=usage({task_id,campaign:{digest}},homeDir(env)),spent=counts.spent;
  const info={task_id,task,...(p.execution.hybrid?{hybrid:p.execution.hybrid}:{}),progress:progress(),phase:index+1,total:phases.length,questions:pending(),calls,spent};
  if(command==='status'||command==='progress'||command==='ask'||command==='answer')return {...info,status:waiting()?'NEEDS_USER':state.checkpoint?'CHECKPOINT':'ACTIVE',checkpoint:state.checkpoint,history:state.questions,completed:state.completed};
  const active=readState(task_id,env,repo);
  const binding=bind(calls);
  if(active){
   if(active.repo!==repo||active.host!=='codex'||contractHash(active.campaign??null)!==contractHash(binding))
    throw Error('CAMPAIGN_TASK_MISMATCH');
   const result=finish(input,{repo,env});
   const manual=result.missing.filter(m=>(m.type==='human'&&m.reason==='OBSERVATION_MISSING')||m.reason==='STRUCTURE_UNKNOWN');
   const work=result.missing.filter(m=>!manual.includes(m));
   if(work.length){
    const limit=limitReason(active,counts);
    if(limit&&(limit==='PHASE_TIME_LIMIT'||work.some(m=>m.reason==='INDEPENDENT_REVIEW_UNAVAILABLE'||m.reason.startsWith('REVIEW_REQUIRED:')||m.reason==='REVIEW_REJECTED'))){
     state.checkpoint={at:new Date().toISOString(),task_id,reason:limit,work,verification_id:active.verify?.id,...counts};
     save();return {...info,status:'CHECKPOINT',checkpoint:state.checkpoint,result};
    }
    const exhausted=spent>=calls&&work.some(m=>m.reason==='INDEPENDENT_REVIEW_UNAVAILABLE');
    const blocked=exhausted||work.some(m=>m.type==='contract'||m.reason==='TASK_HELD'||m.reason.startsWith('STRUCTURE_BLOCKED:'));
    return {...info,status:blocked?'BLOCKED':'CONTINUE',...(exhausted?{reason:'REVIEW_BUDGET_EXHAUSTED'}:{}),result,work,...(p.execution.hybrid&&work.length===1&&work[0].reason==='INDEPENDENT_REVIEW_UNAVAILABLE'&&!blocked?{review_command:active.verify.review_command}:{}),questions:[...pending(),...manual]};
   }
   if(!result.done||waiting())return {...info,status:'NEEDS_USER',questions:[...pending(),...manual],result};
   delete state.checkpoint;
   state.completed.push({task_id,...counts,verification_id:active.verify.id,backlog:result.backlog.map(f=>({...f,task_id}))});
   save();
   if(index+1===phases.length)return done();
  }else if(waiting())return {...info,status:'NEEDS_USER'};
  const next=phases[state.completed.length];
  if(readState(next.p.task_id,env,repo))throw Error('TASK_ALREADY_EXISTS');
  start(next.input,{repo,env,campaign:bind(next.calls),approvedPlan:planContract(next.p)});
  return {status:'CONTINUE',...hybridDispatch(next.p),progress:progress(),phase:state.completed.length+1,total:phases.length,task:next.task,
   task_id:next.p.task_id,calls:next.calls,work:'IMPLEMENT',questions:pending()};
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const [cmd,file,arg]=process.argv.slice(2);
  const result=await runAsync(cmd,file,arg);
  if(cmd==='approve'||cmd==='next')maintain(process.cwd(),result.status==='DONE');
  console.log(JSON.stringify(result,null,2));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
