// The Codex lead launches the returned assignments concurrently. Only the lead
// changes this queue, under the same approval lock as the serial runner.
import fs from 'node:fs';
import path from 'node:path';
import {loadTasks,waves,open,land,gitOut,worktreePath} from '../wave.mjs';
import {readState,writeState,homeDir,dirtyPaths,hashFiles,start,finish} from '../task.mjs';
import {contractHash,planContract,callDirectory} from './execution.mjs';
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
 const tasks=loadTasks(phases.map(p=>p.task),{repo,host:'codex',strict:true,warn:()=>{}});
 for(const [i,t] of tasks.entries()){
  if(contractHash(t.input)!==contractHash(phases[i].input))throw Error('TASK_CHANGED');
  // Case-only aliases on Windows cannot own separate locks.
  for(const key of ['writes','criteria'])t[key]=t[key].map(f=>f.normalize('NFC').toLowerCase());
 }
 const graph=waves(tasks).flat().map(({id,lanes,waits})=>({id,lanes,waits}));
 return {...policy,branch:branch(repo),mode:'parallel',max_concurrent_jobs:cap,max_write_workers:writers,local_commits:true,graph};
}

const head=dir=>gitOut(dir,['rev-parse','HEAD']).trim();
const branch=dir=>gitOut(dir,['symbolic-ref','HEAD']).trim();
const equal=(a,b)=>contractHash(a)===contractHash(b);
function clean(repo){
 if(dirtyPaths(repo).length)throw Error('PARALLEL_MAIN_DIRTY');
}

// Check a private copy of the proposed integration. Never reset the user's tree
// when a check fails. Publish only the reviewed paths on the approved branch.
function integrate(ctx,phase,active,job){
 const {repo,env,dir,state,save}=ctx;
 const id=job.id,base=head(repo);
 if(branch(repo)!==state.branch||base!==state.head)throw Error('PARALLEL_BASE_CHANGED');
 clean(repo);
 const scratch=fs.mkdtempSync(path.join(dir,'integration-'));
 gitOut(repo,['worktree','add','--detach',scratch,base]);
 try{
  const result=land([phase.task],{repo,env,previewRoot:scratch});
  if(!result.ok)throw Error('INTEGRATION_FAILED: '+JSON.stringify(result.integration).slice(0,1200));
  const expected=active.verify.changed_hashes;
  const files=Object.keys(expected);
  if(!equal(hashFiles(scratch,dirtyPaths(scratch)),expected))throw Error('INTEGRATION_FILES_CHANGED');
  if(files.length){
   gitOut(scratch,['--literal-pathspecs','add','--',...files]);
   gitOut(scratch,['commit','-m','Parallel Studio '+id]);
  }
  const revision=head(scratch);
  const changed=gitOut(scratch,['diff','--name-only','--no-renames','-z',base,revision]).split('\0').filter(Boolean);
  if(!equal(changed.sort(),files.sort()))throw Error('INTEGRATION_COMMIT_SCOPE_CHANGED');
  clean(scratch);
  if(!equal(hashFiles(scratch,files),expected))throw Error('INTEGRATION_COMMIT_CHANGED');
  requireMode(env);
  clean(repo);
  if(head(repo)!==base||branch(repo)!==state.branch)throw Error('PARALLEL_BASE_CHANGED');
  job.publish={base,revision,files:expected,verification_id:active.verify.id};
  save();
  publish(ctx,job,active);
 }finally{
  // Only the temporary worktree created above is disposable.
  gitOut(repo,['worktree','remove','--force',scratch]);
 }
}

function publish({repo,env,state,save},job,active){
 const {base,revision,files,verification_id}=job.publish;
 clean(repo);
 if(branch(repo)!==state.branch||![base,revision].includes(head(repo)))throw Error('PARALLEL_BASE_CHANGED');
 if(head(repo)!==revision)gitOut(repo,['merge','--ff-only',revision]);
 if(head(repo)!==revision||!equal(hashFiles(repo,Object.keys(files)),files))throw Error('PUBLISH_CHANGED');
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
  if(head(ctx.repo)===job.publish.revision)return publish(ctx,job,active);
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

function launch(ctx,phase,job){
 const {repo,env,state}=ctx;
 if(!job.path){
  if(head(repo)!==state.head||branch(repo)!==state.branch)throw Error('PARALLEL_BASE_CHANGED');
  const dir=worktreePath(repo,job.id,env);
  if(fs.existsSync(dir)||readState(job.id,env))throw Error('WORKER_PATH_TAKEN');
  const opened=open([phase.task],{repo,env,host:'codex',parallel:true});
  job.path=opened.worktrees[0].path;
  job.missing=opened.missing;
  ctx.save();
 }
 if(!activeTask(ctx,phase,job)){
  if(dirtyPaths(job.path).length)throw Error('WORKER_DIRTY_BEFORE_START');
  start(phase.input,{repo:job.path,env,campaign:job.binding,approvedPlan:planContract(phase.p)});
 }
 job.status='RUNNING';
 return {task_id:job.id,task:phase.task,repo:job.path,owner:phase.p.owner,lanes:job.lanes,
  remaining:phase.calls-job.spent,work:job.work,answers:state.questions.filter(q=>q.task_id===job.id&&q.answer)};
}

export function parallelRun(ctx){
 const {command,arg,repo,env,phases,state,save}=ctx;
 if(requireMode(env)!==state.thread)throw Error('CAMPAIGN_THREAD_CHANGED');
 const config=state.summary.orchestration;
 const byId=new Map(phases.map(phase=>[phase.p.task_id,phase]));
 if(!state.jobs){
  clean(repo);
  state.branch=branch(repo);
  if(state.branch!==config.branch)throw Error('PARALLEL_BASE_CHANGED');
  state.head=head(repo);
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
 if(command!=='status'){
  const running=jobs.filter(j=>j.status==='RUNNING');
  const busy=new Set(running.flatMap(j=>j.lanes));
  for(const job of jobs){
   if(running.length>=Math.min(config.max_concurrent_jobs,config.max_write_workers))break;
   if(!['QUEUED','READY'].includes(job.status)||job.waits.some(w=>jobFor(w.on).status!=='DONE')||
      job.lanes.some(l=>busy.has(l)))continue;
   try{
    dispatch.push(launch(ctx,byId.get(job.id),job));
    running.push(job);
    for(const lane of job.lanes)busy.add(lane);
   }catch(e){job.status='BLOCKED';job.error=e.message;}
   save();
  }
 }
 const outstanding=pending(state);
 const status=jobs.every(j=>j.status==='DONE')?'DONE':jobs.some(j=>j.status==='RUNNING')?'CONTINUE':
  outstanding.length?'NEEDS_USER':'BLOCKED';
 return {status,dispatch,questions:outstanding,completed:state.completed,
  spent:jobs.reduce((n,j)=>n+j.spent,0),budget:state.summary.budget,
  jobs:jobs.map(({binding,...job})=>({...job,calls:binding.calls}))};
}
