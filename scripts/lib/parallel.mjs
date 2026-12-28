// The Codex lead launches the returned assignments concurrently. Only the lead
// changes this queue, under the same approval lock as the serial runner.
import fs from 'node:fs';
import {isUtf8} from 'node:buffer';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import {hybridDispatch} from './hybrid.mjs';
import {Worker} from 'node:worker_threads';
import {describePlan,waves,open,land,gitOut,worktreePath} from '../wave.mjs';
import {readState,writeState,homeDir,dirtyPaths,hashFiles,start,finish} from '../task.mjs';
import {contractHash,planContract,callDirectory,approvedCalls} from './execution.mjs';
import {worktreeStatus,checkLinkedTree} from './git-state.mjs';
import {authority} from './delegation.mjs';
import {requireMode} from './persistent-host.mjs';

export function parallelPlan(config,phases,repo){
 const policy={scheduler:'dag',isolation:'git-worktree',integration:config?.integration==='batch'?'batch':'sequential',failure_policy:'continue_independent',human_decisions:'batch'};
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

// One deterministic, exclusively created location per locked board. A retry
// can use the exact directory the user inspected during assignment.
function scratchPath(ctx){
 if(!ctx.state.session)return fs.mkdtempSync(path.join(ctx.dir,'integration-'));
 const tree=path.join(ctx.dir,'integration-'+ctx.state.digest);
 fs.mkdirSync(tree,{mode:0o700});
 return tree;
}
function probeIntegration(ctx){
 if(!ctx.state.session||ctx.probed)return;
 const tree=scratchPath(ctx);
 gitOut(ctx.repo,['worktree','add','--detach','--no-checkout',tree,ctx.state.head]);
 try{checkLinkedTree(ctx.repo,tree,gitOut);}
 finally{gitOut(ctx.repo,['worktree','remove','--force',tree]);}
 ctx.probed=true;
}

// Check a private copy of the proposed integration. Never reset the user's tree
// when a check fails. Publish only the reviewed paths on the approved branch.
function integrate(ctx,items){
 const {repo,env,state,save}=ctx;
 const base=clean(repo,state.branch);
 if(base!==state.head)throw Error('PARALLEL_BASE_CHANGED');
 const scratch=scratchPath(ctx);
 gitOut(repo,['worktree','add','--detach',scratch,base]);
 try{
  if(state.session)checkLinkedTree(repo,scratch,gitOut);
  const result=land(items.map(i=>i.phase.task),{repo,env,previewRoot:scratch,
   approvedTaskHashes:items.map(i=>i.active.contract.input_sha256)});
  if(!result.ok)throw Error('INTEGRATION_FAILED: '+JSON.stringify(result.integration.filter(r=>!r.ok)).slice(0,1200));
  const expected=Object.fromEntries(items.flatMap(i=>Object.entries(i.active.verify.changed_hashes)));
  if(!equal(hashFiles(scratch,dirtyPaths(scratch)),expected))throw Error('INTEGRATION_FILES_CHANGED');
  let revision=base;
  const records=[];
  for(const {job,active} of items){
   const files=active.verify.changed_hashes,paths=Object.keys(files);
   const previous=revision;
   if(paths.length){
    gitOut(scratch,['--literal-pathspecs','add','--',...paths]);
    gitOut(scratch,['commit','-m','Parallel Studio '+job.id]);
   }
   revision=records.length===items.length-1?clean(scratch,null):gitOut(scratch,['rev-parse','HEAD']).trim();
   const changed=gitOut(scratch,['diff','--name-only','--no-renames','-z',previous,revision]).split('\0').filter(Boolean);
   if(!equal(changed.sort(),paths.sort()))throw Error('INTEGRATION_COMMIT_SCOPE_CHANGED');
   records.push({id:job.id,revision,files,blobs:objects(scratch,paths,revision),verification_id:active.verify.id});
  }
  if(!equal(hashFiles(scratch,Object.keys(expected)),expected))throw Error('INTEGRATION_COMMIT_CHANGED');
  if(items.length>1)items.forEach((item,i)=>{item.active=checkRecord(ctx,item,records[i]);});
  requireMode(env);
  // From here the merge may already have happened. Never replay individual
  // commits until the journal has been reconciled with the approved branch.
  const journal={base,revision,records};
  if(items.length>1)state.batch=journal;
  else items[0].job.publish={base,...records[0]};
  save();
  publish(ctx,items,journal,true);
 }finally{
  gitOut(repo,['worktree','remove','--force',scratch]);
 }
}

// Persist Git's clean-filter output separately from the verified worktree bytes.
export function objects(repo,paths,revision){
 if(!paths.length)return {};
 const args=revision?['ls-tree','-z',revision]:['ls-files','--stage','-z'];
 const entries=gitOut(repo,['--literal-pathspecs',...args,'--',...paths]).split('\0').filter(Boolean);
 const ids=new Map();
 for(const entry of entries){
  const tab=entry.indexOf('\t'),name=entry.slice(tab+1);
  const [mode,kind,value]=entry.slice(0,tab).split(' ');
  if(revision?kind!=='blob':value!=='0')throw Error('PUBLISH_CHANGED: '+name);
  ids.set(name,revision?value:kind);
 }
 return Object.fromEntries(paths.map(p=>[p,ids.get(p)??null]));
}

export function verifyPublication(repo,items,records){
 const converted=[];
 for(const [i,{files,blobs,revision}] of records.entries()){
  const paths=Object.keys(files),actual=hashFiles(repo,paths);
  if(blobs&&(!equal(objects(repo,paths,revision),blobs)||!equal(objects(repo,paths),blobs)))
   throw Error('PUBLISH_CHANGED: index or commit');
  for(const name of paths){
   if(actual[name]===files[name])continue;
   const worker=items[i].active.repo;
   const fail=()=>{throw Error('PUBLISH_CHANGED: '+name);};
   if(!blobs?.[name]||!actual[name]||hashFiles(worker,[name])[name]!==files[name])fail();
   const attr=gitOut(repo,['ls-files','--eol','-z','--',name]).split('\t')[0];
   if(/-text/.test(attr))fail();
   const data=[fs.readFileSync(path.join(worker,name)),fs.readFileSync(path.join(repo,name)),
    execFileSync('git',['-C',repo,'cat-file','blob',blobs[name]],{windowsHide:true,maxBuffer:64*1024*1024})];
   if(data.some(b=>b.includes(0)||!isUtf8(b))||
      new Set(data.map(b=>b.toString().replace(/\r\n/g,'\n'))).size!==1)fail();
   converted.push({task_id:records[i].id,path:name,eol:attr.trim()});
  }
 }
 if(converted.length)throw Error('PUBLISH_EOL_CHANGED '+JSON.stringify(converted)+
  ' — 검증한 워커 파일을 같은 경로에 바이트 그대로 복원하고 git add -- <복원 경로> 후 스테이징 차이가 없는지 확인하세요. 단일 작업은 retry TASK_ID, 일괄 작업은 next로 재개하세요. 새 커밋을 만들지 마세요.');
}

function publish({repo,env,state,save,dir},items,{base,revision,records},fresh=false){
 const current=clean(repo,state.branch);
 if(current!==(fresh?base:revision))throw Error('PARALLEL_BASE_CHANGED');
 if(state.delegation)authority(dir,state);
 if(current!==revision)gitOut(repo,['merge','--ff-only',revision]);
 if(clean(repo,state.branch)!==revision)throw Error('PUBLISH_CHANGED');
 verifyPublication(repo,items,records);
 const at=new Date().toISOString();
 for(const [i,{active}] of items.entries()){
  active.land={repo,at,head:records[i].revision,files:records[i].files,integration:{ok:true,at}};
  writeState(active,env);
 }
 state.head=revision;
 for(const [i,{job}] of items.entries()){
  const {verification_id,revision}=records[i];
  state.completed.push({task_id:job.id,verification_id,revision});
  job.status='DONE';
  delete job.publish;
 }
 if(items.length>1)delete state.batch;
 save();
}

function checkRecord(ctx,{phase,job},record){
 const active=activeTask(ctx,phase,job);
 if(!active||!finish(phase.input,{env:ctx.env,repo:job.path}).done||
    active.verify.id!==record.verification_id||!equal(active.verify.changed_hashes,record.files))
  throw Error('PUBLISH_VERIFICATION_CHANGED');
 return active;
}

function independent(items){
 const lanes=new Set(),ids=new Set(items.map(i=>i.job.id)),paths=new Set();
 for(const {job,active} of items){
  if(job.waits.some(w=>ids.has(w.on)))return false;
  for(const lane of job.lanes){
   if(lanes.has(lane))return false;
   lanes.add(lane);
  }
  for(const name of Object.keys(active.verify.changed_hashes)){
   const key=name.normalize('NFC').toLowerCase();
   if(paths.has(key))return false;
   paths.add(key);
  }
 }
 return true;
}

function submit(ctx,byId,jobs){
 const {state,save,command}=ctx;
 const ready=[];
 function single(job,defer=false){
  if(state.questions.some(q=>q.task_id===job.id&&!q.answer))return;
  delete job.error;
  try{
   if(command==='retry'&&!job.publish)job.status='READY';
   else{
    const item=collect(ctx,byId.get(job.id),job);
    if(item){
     if(defer)ready.push(item);
     else integrate(ctx,[item]);
    }
   }
  }catch(e){
   if(job.status!=='DONE')job.status='BLOCKED';
   job.error=e.message;
  }
  save();
 }
 const batch=command==='next'&&state.summary.orchestration.integration==='batch'&&jobs.length>1;
 for(const job of jobs)single(job,batch);
 if(!ready.length)return;
 if(ready.length>1&&independent(ready)){
  const task_ids=ready.map(i=>i.job.id);
  try{
   integrate(ctx,ready);
   return {task_ids,status:'BATCHED'};
  }catch(e){
   if(state.batch||ready.some(i=>i.job.status==='DONE'))throw e;
   for(const {job} of ready)single(job);
   return {task_ids,status:'SEQUENTIAL_FALLBACK',reason:e.message};
  }
 }
 for(const {job} of ready)single(job);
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
 const active=readState(job.id,ctx.env,ctx.repo);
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
 if(ctx.state.session)checkLinkedTree(ctx.repo,job.path,gitOut);
 const result=finish(phase.input,{env:ctx.env,repo:job.path});
 if(job.publish){
  if(!result.done||active.verify.id!==job.publish.verification_id||
     !equal(active.verify.changed_hashes,job.publish.files))throw Error('PUBLISH_VERIFICATION_CHANGED');
  if(clean(ctx.repo,ctx.state.branch)===job.publish.revision)return publish(ctx,[{job,active}],{...job.publish,records:[job.publish]});
  // The original integration did not land. Re-check against the latest tree.
  delete job.publish;
 }
 job.manual=result.missing.filter(m=>m.type==='human'&&m.reason==='OBSERVATION_MISSING'||m.reason==='STRUCTURE_UNKNOWN');
 job.work=result.missing.filter(m=>!job.manual.includes(m));
 if(result.done)return {phase,active,job};
 if(job.manual.length&&!job.work.length){job.status='NEEDS_USER';return;}
 if(job.work.some(m=>m.reason==='INDEPENDENT_REVIEW_UNAVAILABLE')&&job.spent>=approvedCalls(job))
  throw Error('REVIEW_BUDGET_EXHAUSTED');
 if(result.status==='FAILED'||job.work.some(m=>m.type==='contract'||m.reason==='TASK_HELD'))
  throw Error(result.next??'WORKER_FAILED');
 job.status='READY';
}

function prepare(ctx,phase,job){
 const {repo,env,state}=ctx;
 if(state.delegation&&authority(ctx.dir,state,job.id)&&Object.hasOwn(state.delegation.held,job.id))
  throw Error('DELEGATION_APPROVAL_REQUIRED: '+state.delegation.held[job.id]);
 if(!job.path){
  const dir=worktreePath(repo,job.id,env);
  if(fs.existsSync(dir)||readState(job.id,env,repo))throw Error('WORKER_PATH_TAKEN');
  const opened=open([phase.task],{repo,env,host:'codex',parallel:true,expectedHead:state.head,
   expectedBranch:state.branch,approvedTaskHash:contractHash(phase.input)});
  job.path=opened.worktrees[0].path;
  job.base=opened.head;
  job.missing=opened.missing;
  ctx.save();
 }
 if(state.session){
  if(job.path!==worktreePath(repo,job.id,env))throw Error('WORKTREE_PATH_CHANGED');
  checkLinkedTree(repo,job.path,gitOut);
  probeIntegration(ctx);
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
export function selectBatch(state,concurrent,role){
 const {max_concurrent_jobs,max_write_workers}=state.summary.orchestration;
 const running=state.jobs.filter(j=>j.status==='RUNNING');
 const free=Math.min(max_concurrent_jobs,max_write_workers)-running.length;
 const limit=Math.min(free,concurrent?4:1);
 const busy=new Set(running.flatMap(j=>j.lanes));
 const done=new Set(state.jobs.filter(j=>j.status==='DONE').map(j=>j.id));
 const batch=[];
 for(const job of state.jobs){
  if(batch.length>=limit)break;
  if(role&&job.binding.role!==role)continue;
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
   dispatch.push({...hybridDispatch(phase.p),task_id:job.id,task:phase.task,repo:job.path,owner:phase.p.owner,lanes:job.lanes,
    remaining:approvedCalls(job)-job.spent,work:job.work,answers:state.questions.filter(q=>q.task_id===job.id&&q.answer)});
  }
  save();
 }
 for(;;){
  const batch=selectBatch(state,ctx.concurrent,ctx.role);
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
 const thread=requireMode(env);
 if(state.session){
  if(!ctx.role||!state.members.some(m=>m.role===ctx.role&&m.thread===thread))throw Error('SESSION_NOT_ASSIGNED');
 }else if(thread!==state.thread)throw Error('CAMPAIGN_THREAD_CHANGED');
 const config=state.summary.orchestration;
 const byId=new Map(phases.map(phase=>[phase.p.task_id,phase]));
 if(!state.jobs){
  state.branch=config.branch;
  state.head=clean(repo,state.branch);
  state.jobs=config.graph.map(node=>({...node,status:'QUEUED',
   ...(state.delegation&&Object.hasOwn(state.delegation.held,node.id)?
    {status:'BLOCKED',error:'DELEGATION_APPROVAL_REQUIRED: '+state.delegation.held[node.id]}:{}),
   binding:{digest:state.digest,...(state.delegation?{grant:state.delegation.id}:{}),calls:byId.get(node.id).calls,...(state.session?
    {session:state.session,role:state.assignments[node.id]}:{thread:state.thread})}}));
  save();
 }
 const jobs=state.jobs;
 const jobFor=id=>jobs.find(j=>j.id===id);
 for(const job of jobs){
  const dir=callDirectory({task_id:job.id,campaign:job.binding},homeDir(env));
  job.spent=fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>/^\d+$/.test(f)).length:0;
 }
 if(state.batch&&command!=='status'){
  if(command!=='next'||arg)throw Error('BATCH_RECOVERY_REQUIRES_EMPTY_NEXT');
  if(ctx.role&&state.batch.records.some(r=>jobFor(r.id).binding.role!==ctx.role))throw Error('SESSION_NOT_ASSIGNED');
  if(clean(repo,state.branch)===state.batch.base){
   // No merge occurred. The next explicit submission must re-run checks.
   delete state.batch;
   save();
  }else{
   const items=state.batch.records.map(record=>{
    const job=jobFor(record.id),phase=byId.get(job.id);
    return {job,phase,active:checkRecord(ctx,{job,phase},record)};
   });
   publish(ctx,items,state.batch);
  }
 }
 if(command==='ask'||command==='answer'){
  const items=JSON.parse(fs.readFileSync(arg,'utf8'));
  if(ctx.role&&(command==='answer'?ctx.role!=='director':!Array.isArray(items)||items.some(i=>jobFor(i?.task_id)?.binding.role!==ctx.role)))
   throw Error('SESSION_NOT_ASSIGNED');
  questions(state,items,command==='answer');
  save();
 }
 // A returned worker must have stopped editing before the lead submits its ID.
 // Never inspect or publish an in-flight worker merely because verify exists.
 const dispatch=[];
 let integration;
 if(command==='next'||command==='retry'){
  const ids=arg?arg.split(','):[];
  if(new Set(ids).size!==ids.length||ids.some(id=>!jobFor(id)))throw Error('INVALID_JOB_LIST');
  for(const id of ids){
   const job=jobFor(id);
   if(ctx.role&&job.binding.role!==ctx.role)throw Error('SESSION_NOT_ASSIGNED');
   if(command==='retry'?job.status!=='BLOCKED':!['RUNNING','NEEDS_USER'].includes(job.status))
    throw Error('INVALID_JOB_STATUS: '+id);
  }
  integration=submit(ctx,byId,ids.map(jobFor));
 }
 const scheduled=command!=='status'&&(!ctx.role||['next','retry'].includes(command))&&schedule(ctx,byId,dispatch);
 if(scheduled)return scheduled.then(()=>report(state,dispatch,integration));
 return report(state,dispatch,integration);
}

function report(state,dispatch,integration){
 const {jobs}=state;
 const outstanding=pending(state);
 const status=jobs.every(j=>j.status==='DONE')?'DONE':jobs.some(j=>j.status==='RUNNING')?'CONTINUE':
  outstanding.length?'NEEDS_USER':'BLOCKED';
 return {status,dispatch,...(state.batch?{pending_batch:state.batch.records.map(r=>r.id)}:{}),...(integration?{integration}:{}),questions:outstanding,completed:state.completed,
  spent:jobs.reduce((n,j)=>n+j.spent,0),budget:state.summary.budget,
  jobs:jobs.map(({binding,...job})=>({...job,calls:binding.calls}))};
}
