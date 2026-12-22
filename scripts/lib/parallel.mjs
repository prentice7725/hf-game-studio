// The Codex lead launches the returned assignments concurrently. Only the lead
// changes this queue, under the same approval lock as the serial runner.
import fs from 'node:fs';
import path from 'node:path';
import {Worker} from 'node:worker_threads';
import {describePlan,waves,open,land,gitOut,worktreePath} from '../wave.mjs';
import {readState,writeState,homeDir,dirtyPaths,hashFiles,start,finish} from '../task.mjs';
import {contractHash,planContract,callDirectory} from './execution.mjs';
import {worktreeStatus} from './git-state.mjs';
import {requireMode} from './persistent-host.mjs';

export function parallelPlan(config,phases,repo){
 const policy={scheduler:'dag',isolation:'git-worktree',integration:'sequential',failure_policy:'continue_independent',human_decisions:'batch'};
 const keys=['mode','max_concurrent_jobs','max_write_workers','local_commits',...Object.keys(policy)];
 for(const [key,value] of Object.entries(policy))
  if(config?.[key]!==undefined&&config[key]!==value)throw Error('INVALID_PARALLEL_POLICY: '+key);
 if(config?.mode!=='parallel'||config.local_commits!==true||Object.keys(config).some(k=>!keys.includes(k)))
  throw Error('PARALLEL_LOCAL_COMMITS_APPROVAL_REQUIRED');
 const cap=config.max_concurrent_jobs??4,writers=config.max_write_workers??Math.min(3,cap);
 if(!Number.isSafeInteger(cap)||cap<1||!Number.isSafeInteger(writers)||writers<1||writers>cap)
  throw Error('INVALID_PARALLEL_LIMIT');
 const tasks=phases.map(({p})=>describePlan(p));
 for(const t of tasks){
  // Case-only aliases on Windows cannot own separate locks.
  for(const key of ['writes','criteria'])t[key]=t[key].map(f=>f.normalize('NFC').toLowerCase());
 }
 const graph=waves(tasks).flat().map(({id,lanes,waits})=>({id,lanes,waits}));
 return {...policy,branch:branch(repo),mode:'parallel',max_concurrent_jobs:cap,max_write_workers:writers,local_commits:true,graph};
}

const branch=dir=>gitOut(dir,['symbolic-ref','HEAD']).trim();
const equal=(a,b)=>contractHash(a)===contractHash(b);
function clean(repo,expectedBranch){
 const snapshot=worktreeStatus(repo,gitOut);
 if(snapshot.dirty)throw Error('PARALLEL_MAIN_DIRTY');
 if(expectedBranch!==undefined&&snapshot.branch!==expectedBranch)throw Error('PARALLEL_BASE_CHANGED');
 return snapshot.head;
}

// Check a private copy of the proposed integration. Never reset the user's tree
// when a check fails. Publish only the reviewed paths on the approved branch.
function integrate(ctx,phase,active,job){
 const {repo,env,dir,state,save}=ctx;
 const id=job.id,base=clean(repo,state.branch);
 if(base!==state.head)throw Error('PARALLEL_BASE_CHANGED');
 const scratch=fs.mkdtempSync(path.join(dir,'integration-'));
 gitOut(repo,['worktree','add','--detach',scratch,base]);
 try{
  const result=land([phase.task],{repo,env,previewRoot:scratch,approvedTaskHash:active.contract.input_sha256});
  if(!result.ok)throw Error('INTEGRATION_FAILED: '+JSON.stringify(result.integration).slice(0,1200));
  const expected=active.verify.changed_hashes;
  const files=Object.keys(expected);
  if(!equal(hashFiles(scratch,dirtyPaths(scratch)),expected))throw Error('INTEGRATION_FILES_CHANGED');
  if(files.length){
   gitOut(scratch,['--literal-pathspecs','add','--',...files]);
   gitOut(scratch,['commit','-m','Parallel Studio '+id]);
  }
  const revision=clean(scratch,null);
  const changed=gitOut(scratch,['diff','--name-only','--no-renames','-z',base,revision]).split('\0').filter(Boolean);
  if(!equal(changed.sort(),files.sort()))throw Error('INTEGRATION_COMMIT_SCOPE_CHANGED');
  if(!equal(hashFiles(scratch,files),expected))throw Error('INTEGRATION_COMMIT_CHANGED');
  requireMode(env);
  job.publish={base,revision,files:expected,verification_id:active.verify.id};
  save();
  publish(ctx,job,active,true);
 }finally{
  // Only the temporary worktree created above is disposable.
  gitOut(repo,['worktree','remove','--force',scratch]);
 }
}

function publish({repo,env,state,save},job,active,fresh=false){
 const {base,revision,files,verification_id}=job.publish;
 const current=clean(repo,state.branch);
 if(current!==base&&(fresh||current!==revision))throw Error('PARALLEL_BASE_CHANGED');
 if(current!==revision)gitOut(repo,['merge','--ff-only',revision]);
 if(clean(repo,state.branch)!==revision||!equal(hashFiles(repo,Object.keys(files)),files))throw Error('PUBLISH_CHANGED');
 const at=new Date().toISOString();
 active.land={repo,at,head:revision,files,integration:{ok:true,at}};
 writeState(active,env);
 state.head=revision;
 state.completed.push({task_id:job.id,verification_id,revision});
 job.status='DONE';
 delete job.publish;
 save();
}

function questions(state,items,answer){
 if(!Array.isArray(items)||!items.length)throw Error('INVALID_QUESTIONS');
 for(const item of items){
  if(typeof item?.id!=='string'||!item.id.trim()||typeof item.text!=='string'||!item.text.trim())throw Error('INVALID_QUESTIONS');
  const existing=state.questions.find(q=>q.id===item.id);
  if(answer){
   if(!existing||existing.answer)throw Error('UNKNOWN_QUESTION');
   existing.answer=item.text;
  }else{
   const job=state.jobs.find(j=>j.id===item.task_id);
   if(existing||!job||!['RUNNING','NEEDS_USER'].includes(job.status))throw Error('INVALID_QUESTION_TARGET');
   state.questions.push({task_id:job.id,id:item.id,text:item.text});
   job.status='NEEDS_USER';
  }
 }
 if(answer)for(const job of state.jobs){
  if(job.status==='NEEDS_USER'&&!job.manual?.length&&!state.questions.some(q=>q.task_id===job.id&&!q.answer))job.status='READY';
 }
}

function pending(state){
 return [...state.questions.filter(q=>!q.answer),...state.jobs.flatMap(j=>(j.manual??[]).map(m=>({task_id:j.id,...m})))];
}

function activeTask(ctx,phase,job){
 const active=readState(job.id,ctx.env);
 if(active){
  if(active.repo!==job.path||active.host!=='codex'||!equal(active.campaign??null,job.binding)||
     active.contract?.input_sha256!==contractHash(phase.input)||active.contract.plan_sha256!==planContract(phase.p))
   throw Error('CAMPAIGN_TASK_MISMATCH');
 }
 return active;
}

function collect(ctx,phase,job){
 const active=activeTask(ctx,phase,job);
 if(!active)throw Error('MISSING_WORKER_STATE');
 const result=finish(phase.input,{env:ctx.env,repo:job.path});
 if(job.publish){
  if(!result.done||active.verify.id!==job.publish.verification_id||
     !equal(active.verify.changed_hashes,job.publish.files))throw Error('PUBLISH_VERIFICATION_CHANGED');
  if(clean(ctx.repo,ctx.state.branch)===job.publish.revision)return publish(ctx,job,active);
  // The original integration did not land. Re-check against the latest tree.
  delete job.publish;
 }
 job.manual=result.missing.filter(m=>m.type==='human'&&m.reason==='OBSERVATION_MISSING'||m.reason==='STRUCTURE_UNKNOWN');
 job.work=result.missing.filter(m=>!job.manual.includes(m));
 if(result.done)return integrate(ctx,phase,active,job);
 if(job.manual.length&&!job.work.length){job.status='NEEDS_USER';return;}
 if(job.work.some(m=>m.reason==='INDEPENDENT_REVIEW_UNAVAILABLE')&&job.spent>=phase.calls)
  throw Error('REVIEW_BUDGET_EXHAUSTED');
 if(result.status==='FAILED'||job.work.some(m=>m.type==='contract'||m.reason==='TASK_HELD'))
  throw Error(result.next??'WORKER_FAILED');
 job.status='READY';
}

function prepare(ctx,phase,job){
 const {repo,env,state}=ctx;
 if(!job.path){
  const dir=worktreePath(repo,job.id,env);
  if(fs.existsSync(dir)||readState(job.id,env))throw Error('WORKER_PATH_TAKEN');
  const opened=open([phase.task],{repo,env,host:'codex',parallel:true,expectedHead:state.head,
   expectedBranch:state.branch,approvedTaskHash:contractHash(phase.input)});
  job.path=opened.worktrees[0].path;
  job.base=opened.head;
  job.missing=opened.missing;
  ctx.save();
 }
 if(activeTask(ctx,phase,job))return;
 return {input:phase.input,options:{repo:job.path,campaign:job.binding,workerBase:job.base??state.head,
  approvedPlan:planContract(phase.p),...(env===process.env?{}:{env})}};
}

function startWorker(workerData){
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./parallel-start.mjs',import.meta.url),{workerData});
  let error;
  worker.once('error',e=>{error=e;});
  worker.once('exit',code=>{
   if(error||code)reject(error??Error('WORKER_START_FAILED: '+code));
   else resolve();
  });
 });
}

// Reserve lanes before starting any checks. A failed start frees its slot for
// the next independent job. This cap limits setup threads, not dispatch size.
export function selectBatch(state,concurrent){
 const {max_concurrent_jobs,max_write_workers}=state.summary.orchestration;
 const running=state.jobs.filter(j=>j.status==='RUNNING');
 const free=Math.min(max_concurrent_jobs,max_write_workers)-running.length;
 const limit=Math.min(free,concurrent?4:1);
 const busy=new Set(running.flatMap(j=>j.lanes));
 const done=new Set(state.jobs.filter(j=>j.status==='DONE').map(j=>j.id));
 const batch=[];
 for(const job of state.jobs){
  if(batch.length>=limit)break;
  if(!['QUEUED','READY'].includes(job.status)||job.waits.some(w=>!done.has(w.on))||job.lanes.some(l=>busy.has(l)))continue;
  batch.push(job);
  for(const lane of job.lanes)busy.add(lane);
 }
 return batch;
}

function schedule(ctx,byId,dispatch){
 const {state,save}=ctx;
 function complete(job,error){
  if(error){
   job.status='BLOCKED';
   job.error=error.message;
  }else{
   const phase=byId.get(job.id);
   job.status='RUNNING';
   dispatch.push({task_id:job.id,task:phase.task,repo:job.path,owner:phase.p.owner,lanes:job.lanes,
    remaining:phase.calls-job.spent,work:job.work,answers:state.questions.filter(q=>q.task_id===job.id&&q.answer)});
  }
  save();
 }
 for(;;){
  const batch=selectBatch(state,ctx.concurrent);
  if(!batch.length)return;
  const starts=[];
  for(const job of batch){
   try{starts.push({job,data:prepare(ctx,byId.get(job.id),job)});}
   catch(e){complete(job,e);}
  }
  if(starts.filter(s=>s.data).length>1){
   // No queue writes until every thread has exited, including on failure.
   return Promise.allSettled(starts.map(({data})=>data&&startWorker(data))).then(results=>{
    results.forEach((r,i)=>complete(starts[i].job,r.reason));
    return schedule(ctx,byId,dispatch);
   });
  }
  for(const {job,data} of starts){
   try{if(data)start(data.input,data.options);}
   catch(e){complete(job,e);continue;}
   complete(job);
  }
 }
}

export function parallelRun(ctx){
 const {command,arg,repo,env,phases,state,save}=ctx;
 if(requireMode(env)!==state.thread)throw Error('CAMPAIGN_THREAD_CHANGED');
 const config=state.summary.orchestration;
 const byId=new Map(phases.map(phase=>[phase.p.task_id,phase]));
 if(!state.jobs){
  state.branch=config.branch;
  state.head=clean(repo,state.branch);
  state.jobs=config.graph.map(node=>({...node,status:'QUEUED',
   binding:{digest:state.digest,thread:state.thread,calls:byId.get(node.id).calls}}));
  save();
 }
 const jobs=state.jobs;
 const jobFor=id=>jobs.find(j=>j.id===id);
 for(const job of jobs){
  const dir=callDirectory({task_id:job.id,campaign:job.binding},homeDir(env));
  job.spent=fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>/^\d+$/.test(f)).length:0;
 }
 if(command==='ask'||command==='answer'){
  questions(state,JSON.parse(fs.readFileSync(arg,'utf8')),command==='answer');
  save();
 }
 // A returned worker must have stopped editing before the lead submits its ID.
 // Never inspect or publish an in-flight worker merely because verify exists.
 const dispatch=[];
 if(command==='next'||command==='retry'){
  const ids=arg?arg.split(','):[];
  if(new Set(ids).size!==ids.length||ids.some(id=>!jobFor(id)))throw Error('INVALID_JOB_LIST');
  for(const id of ids){
   const job=jobFor(id);
   if(command==='retry'?job.status!=='BLOCKED':!['RUNNING','NEEDS_USER'].includes(job.status))
    throw Error('INVALID_JOB_STATUS: '+id);
  }
  for(const id of ids){
   const job=jobFor(id);
   if(state.questions.some(q=>q.task_id===id&&!q.answer))continue;
   delete job.error;
   try{
    if(command==='retry'&&!job.publish)job.status='READY';
    else collect(ctx,byId.get(id),job);
   }catch(e){
    if(job.status!=='DONE')job.status='BLOCKED';
    job.error=e.message;
   }
   save();
  }
 }
 const scheduled=command!=='status'&&schedule(ctx,byId,dispatch);
 if(scheduled)return scheduled.then(()=>report(state,dispatch));
 return report(state,dispatch);
}

function report(state,dispatch){
 const {jobs}=state;
 const outstanding=pending(state);
 const status=jobs.every(j=>j.status==='DONE')?'DONE':jobs.some(j=>j.status==='RUNNING')?'CONTINUE':
  outstanding.length?'NEEDS_USER':'BLOCKED';
 return {status,dispatch,questions:outstanding,completed:state.completed,
  spent:jobs.reduce((n,j)=>n+j.spent,0),budget:state.summary.budget,
  jobs:jobs.map(({binding,...job})=>({...job,calls:binding.calls}))};
}
