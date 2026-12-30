import {dashboard} from '../scripts/dashboard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFile,execFileSync} from 'node:child_process';
import {promisify} from 'node:util';
import {sessions} from '../scripts/sessions.mjs';
import {start,verify,recordEvidence,readState} from '../scripts/task.mjs';
import {reserveStudioCall} from '../scripts/lib/execution.mjs';

const cli=fileURLToPath(new URL('../scripts/sessions.mjs',import.meta.url));
function fixture(t){
 const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-seat-')));
 t.after(()=>fs.rmSync(home,{force:true,recursive:true}));
 const repo=path.join(home,'repo');
 fs.mkdirSync(repo);
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});
 git('init','-q');git('config','user.email','t@example.invalid');git('config','user.name','t');
 fs.cpSync(new URL('../templates/design',import.meta.url),path.join(repo,'design'),{recursive:true});
 fs.cpSync(new URL('../tools',import.meta.url),path.join(repo,'tools/hfgs'),{recursive:true});
 git('add','.');git('commit','-qm','base');
 const env=id=>({HFGS_HOST_MODEL:'gpt-6.1-sol',HFGS_HOME:home,CODEX_HOME:home,CODEX_THREAD_ID:'01900000-0000-7000-8000-00000000000'+id,
  CODEX_TOOL_CALL_ID:'test',HFGS_PERSISTENT_CALL:'test'});
 const run=(id,...args)=>sessions(args,{repo,env:env(id)});
 const processRun=async(id,...args)=>{
  const child={...process.env,...env(id),HFGS_HOST:'codex',HFGS_HOST_MODEL:'gpt-6.1-sol',HFGS_LESSON_LIBRARY:''};
  for(const key of ['CLAUDECODE','CLAUDE_CODE_SESSION_ID','GEMINI_CLI','AGY_SESSION_ID','ANTIGRAVITY_AGENT','ANTIGRAVITY_SESSION_ID'])delete child[key];
  const {stdout}=await promisify(execFile)(process.execPath,[cli,...args],{cwd:repo,env:child});
  return JSON.parse(stdout);
 };
 const save=(name,value)=>{
  const f=path.join(home,name+'.json');
  fs.writeFileSync(f,JSON.stringify(value));return f;
 };
 const tasks={};
 const phases=['art','rules','gallery'].map(id=>{
  const file=id+'.txt';
  const cmd=['node','-e',"process.exit(require('fs').existsSync('"+file+"')?0:1)"];
  tasks[id]={task_id:id,design_context:{goal:'first day'},kind:'code',objective:'build '+id,scope:{paths:[file]},after:id==='gallery'?['art']:[],
   success_criteria:['AC1: create file'],acceptance_commands:[cmd],acceptance_map:{AC1:[cmd]},
   execution:{version:1,evidence:{}}};
  return {task:save(id,tasks[id]),calls:0};
 });
 const config={milestone:'M0',roles:{아트:['art'],밸런스:['rules','gallery']},context:['design/gdd.md'],
  run:save('run',{id:'team',budget:{calls:0},phases,orchestration:{mode:'parallel',local_commits:true,max_write_workers:2}})};
 const spec=save('config',config);
 async function approve(){
  const {digest}=await run(1,'plan',spec);
  return run(1,'approve',spec,digest);
 }
 function complete(id,job){
  const opts={repo:job.repo,env:env(id)},input=tasks[job.task_id];
  fs.writeFileSync(path.join(job.repo,input.task_id+'.txt'),'done');
  assert.ok(verify(input,opts).ok);
  recordEvidence(input,{...opts,record:{type:'self_review',by:'lead',observation:'diff',boundaries:'1/2',risks:'none'}});
 }
 return {run,repo,env,processRun,save,tasks,config,spec,approve,complete,home};
}

test('separate CLI processes join by role, coordinate without director and integrate while a question waits',async t=>{
 const {spec,processRun,run,complete,save,env,repo}=fixture(t);
 const plan=await processRun(1,'plan',spec);
 const board=await processRun(1,'approve',spec,plan.digest);
 // The director CLI has exited before either worker joins.
 assert.equal(board.role,'director');
 assert.equal(board.jobs.every(j=>j.status==='QUEUED'),true);
 const [a,b]=await Promise.all([processRun(2,'join','아트'),processRun(3,'join','밸런스')]);
 assert.equal(a.jobs.find(j=>j.task_id==='art').design_context.goal,'first day');
 assert.equal(a.milestone,'M0');assert.equal(b.context.length,1);
 const [art,balance]=await Promise.all([processRun(2,'next'),processRun(3,'next')]);
 const x=art.dispatch[0],y=balance.dispatch[0];
 assert.equal(x?.task_id,'art',JSON.stringify(art));
 assert.equal(y?.task_id,'rules',JSON.stringify(balance));
 assert.notEqual(x.repo,y.repo);
 assert.equal((await sessions(['status'],{repo:x.repo,env:env(2)})).role,'아트');
 await assert.rejects(run(2,'next','rules'),/SESSION_NOT_ASSIGNED/);
 await run(2,'note','밸런스','가격표 대기');
 assert.equal((await run(3,'status')).notes[0].message,'가격표 대기');
 await run(2,'ask',save('ask',[{task_id:'art',id:'palette',text:'색상?'}]));
 const snapshot=dashboard({repo,env:env(1)});
 assert.deepEqual(snapshot.warnings,[]);
 assert.equal(snapshot.decisions,1);
 assert.deepEqual(snapshot.rows.find(r=>r.id==='gallery').waits,['art']);
 assert.deepEqual(snapshot.rows.find(r=>r.id==='art').scope,['art.txt']);
 assert.equal(dashboard({repo,env:env(3)}).rows.find(r=>r.id==='art').restricted,true);
 const answer=save('answer',[{id:'palette',text:'blue'}]);
 await assert.rejects(run(3,'answer',answer),/SESSION_NOT_ASSIGNED/);
 complete(3,y);
 const result=await processRun(3,'next','rules');
 assert.equal(result.questions.length,1);
 assert.equal(result.completed[0]?.task_id,'rules',JSON.stringify(result));
 assert.equal(fs.readFileSync(path.join(repo,'rules.txt'),'utf8'),'done');
 assert.equal(result.dispatch.length,0);
 await run(1,'answer',answer);
 const resume=await run(2,'next');
 assert.equal(resume.dispatch[0].answers[0].answer,'blue');
 complete(2,x);
 await run(2,'next','art');
 const gallery=(await run(3,'next')).dispatch[0];
 assert.equal(fs.existsSync(path.join(gallery.repo,'art.txt')),true);
 complete(3,gallery);
 assert.equal((await run(3,'next','gallery')).status,'DONE');
 await run(1,'archive',board.digest);
 assert.equal((await run(3,'status')).status,'NO_STUDIO');
});

test('exclusive seat, explicit takeover and graceful handoff retain the worktree and revoke the former thread',async t=>{
 const {approve,run,env,home,complete,tasks,repo}=fixture(t);
 await approve();
 assert.throws(()=>start(tasks.art,{env:env(2),repo}),/ACTIVE_MULTI_SESSION_STUDIO/);
 const first=await run(2,'join','아트');
 await assert.rejects(run(3,'join','아트'),/ROLE_OCCUPIED/);
 const x=(await run(2,'next')).dispatch[0];
 const token=first.roles.find(r=>r.role==='아트').handoff_id;
 await run(3,'takeover','아트',token);
 await assert.rejects(run(2,'takeover','아트',token),/HANDOFF_CHANGED/);
 await assert.rejects(run(2,'next','art'),/JOIN_REQUIRED/);
 assert.throws(()=>verify(tasks.art,{repo:x.repo,env:env(2)}),/SESSION_NOT_ASSIGNED/);
 const task=readState('art',env(3));
 assert.throws(()=>reserveStudioCall(task,home,env(2)),/SESSION_NOT_ASSIGNED/);
 assert.throws(()=>reserveStudioCall(task,home,env(3)),/BUDGET_EXHAUSTED/);
 assert.equal((await run(3,'next')).active[0].repo,x.repo);
 await run(3,'leave');
 await run(4,'join','아트');
 assert.equal((await run(4,'next')).dispatch[0].repo,x.repo);
 complete(4,x);
 assert.equal((await run(4,'next','art')).completed.length,1);
});

test('a racing join has one winner and overlapping paths cannot dispatch across roles',async t=>{
 const {approve,processRun,run,save,tasks}=fixture(t);
 save('rules',{...tasks.rules,scope:{paths:['ART.txt']}});
 await approve();
 const results=await Promise.allSettled([processRun(2,'join','아트'),processRun(3,'join','아트')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.match(results.find(r=>r.status==='rejected').reason.message,/ROLE_OCCUPIED/);
 await run(4,'join','밸런스');
 const blocked=await run(4,'next');
 assert.equal(blocked.dispatch.length,0);
 assert.equal(blocked.jobs.find(j=>j.task_id==='rules').waits[0].on,'art');
 assert.equal((await run(1,'next')).dispatch.length,0);
});

test('handoff does not replenish an approved external call budget',async t=>{
 const {approve,run,env,home,save,tasks,config,repo}=fixture(t);
 const campaign=JSON.parse(fs.readFileSync(config.run,'utf8'));
 campaign.budget.calls=1;
 campaign.phases[0].calls=1;
 save('run',campaign);
 save('art',{...tasks.art,execution:{version:1,review:'independent',evidence:{}}});
 await approve();
 await run(2,'join','아트');
 await run(2,'next');
 const task=readState('art',env(2));
 assert.equal(reserveStudioCall(task,home,env(2)),1);
 await run(2,'leave');
 const board=await run(3,'join','아트');
 assert.equal(board.spent,1);
 const panel=dashboard({repo,env:env(1)});
 assert.equal(panel.spent,1);
 assert.equal(panel.remaining,0);
 assert.equal(board.jobs.find(j=>j.task_id==='art').remaining,0);
 await run(3,'next');
 assert.throws(()=>reserveStudioCall(task,home,env(3)),/BUDGET_EXHAUSTED/);
});

test('consent binds role assignments, project, task content and mode',async t=>{
 const {run,save,config,spec,tasks,repo,env,approve}=fixture(t);
 await assert.rejects(sessions(['status'],{repo,env:{...env(1),HFGS_PERSISTENT_CALL:''}}),/PERSISTENT_REQUIRED/);
 const plan=await run(1,'plan',spec);
 await assert.rejects(run(2,'approve',spec,plan.digest),/APPROVAL_MISMATCH/);
 const bad=save('bad',{...config,roles:{아트:['art','rules'],밸런스:['rules','gallery']}});
 await assert.rejects(run(1,'plan',bad),/DUPLICATE_ASSIGNMENT/);
 await approve();
 await assert.rejects(run(1,'approve',spec,plan.digest),/ALREADY_ACTIVE/);
 await run(2,'join','아트');
 save('art',{...tasks.art,scope:{paths:['unapproved.txt']}});
 await assert.rejects(run(2,'next'),/REAPPROVAL_REQUIRED/);
 const board=await run(1,'status');
 assert.equal(board.status,'BLOCKED');
 const replacement=await run(5,'takeover','director',board.roles.find(r=>r.role==='director').handoff_id);
 assert.equal(replacement.status,'BLOCKED');
 await assert.rejects(run(5,'next'),/REAPPROVAL_REQUIRED/);
 assert.equal((await run(5,'archive',board.digest)).status,'ARCHIVED');
});

test('blocked assignment stays visible alongside queued dependents and recovers',async t=>{
 const {approve,repo,env,run}=fixture(t);
 const {worktreePath}=await import('../scripts/wave.mjs');
 await approve();await run(2,'join','아트');
 const dir=worktreePath(repo,'art',env(2));
 fs.mkdirSync(dir,{recursive:true});
 const board=await run(2,'next');
 assert.equal(board.status,'BLOCKED');
 assert.equal(board.blockers[0].error,'WORKER_PATH_TAKEN');
 assert.deepEqual(board.dependents.map(x=>x.task_id),['gallery']);
 fs.rmdirSync(dir);
 assert.equal((await run(2,'retry','art')).dispatch[0].repo,dir);
});

test('extra reviews bind one verification and recipient without resetting failed calls',async t=>{
 const {approve,run,processRun,env,home,save,tasks,config}=fixture(t);
 const {reviewAttempt,usage}=await import('../scripts/lib/review-cycle.mjs');
 const {reviewScope}=await import('../scripts/lib/execution.mjs');
 const campaign=JSON.parse(fs.readFileSync(config.run,'utf8'));
 campaign.budget.calls=campaign.phases[0].calls=1;
 save('run',campaign);
 const input={...tasks.art,execution:{version:1,review:'independent',evidence:{}}};
 save('art',input);
 const {digest}=await approve();
 await run(2,'join','아트');
 const {repo}=(await run(2,'next')).dispatch[0];
 const file=path.join(repo,'art.txt');
 fs.writeFileSync(file,'done');
 assert.ok(verify(input,{repo,env:env(2)}).ok);
 const task=readState('art',env(2));
 const scope=reviewScope(task,'claude','claude-opus-5-6');
 const call=s=>reviewAttempt(task,home,env(2),dispatch=>{dispatch();throw Error('CLAUDE_USAGE_LIMIT');},s);
 assert.throws(()=>call(scope),/budget_debited=true/);
 assert.equal((await run(2,'next','art')).status,'BLOCKED');
 const {fileHash}=await import('../scripts/lib/execution.mjs');
 const metric=save('performance',{fps:60});
 const manifest=save('manifest',{verification_id:task.verify.id,reviewer:scope.reviewer,sanitized:true,
  files:[{path:'performance.json',sha256:fileHash(metric)}]});
 const attached=await run(2,'budget-request','art','1',scope.reviewer,scope.model,manifest,fileHash(manifest));
 assert.equal(attached.request.attachments,1);
 save('performance',{fps:30});
 await assert.rejects(run(1,'budget-approve','art',attached.id),/EVIDENCE_CHANGED/);
 assert.equal((await run(1,'status')).budget.calls,1);
 const {id,request}=await run(2,'budget-request','art','1',scope.reviewer,scope.model);
 assert.equal(request.digest,digest);
 await assert.rejects(run(2,'budget-approve','art',id),/NOT_ASSIGNED/);
 await assert.rejects(run(1,'budget-approve','art','bad'),/MISMATCH/);
 fs.writeFileSync(file,'edit');
 await assert.rejects(run(1,'budget-approve','art',id),/VERIFICATION_CHANGED/);
 fs.writeFileSync(file,'done');
 const boards=await Promise.all([1,2].map(()=>processRun(1,'budget-approve','art',id)));
 for(const b of boards)assert.equal(b.budget.calls,2);
 assert.equal((await run(2,'retry','art')).dispatch[0].repo,repo);
 assert.equal(readState('art',env(2)).verify.id,task.verify.id);
 for(const change of [{reviewer:'codex'},{manifest_sha256:'different'},{verification_id:'other'},{criteria:[]}]){
  assert.throws(()=>call({...scope,...change}),/REVIEW_SCOPE_REAPPROVAL_REQUIRED/);
 }
 assert.throws(()=>reserveStudioCall(task,home,env(2)),/BUDGET_EXHAUSTED/);
 const child=`
  import {review,reviewInputFromTask} from './scripts/consult.mjs';
  const env=JSON.parse(process.argv[2]);
  try{
   review({...reviewInputFromTask('art',{env}),reviewer:'claude',model:'claude-opus-5-6'},
    {env,invoke:()=>{throw Error('CLAUDE_USAGE_LIMIT');}});
  }catch(e){console.log(e.message);}
 `;
 const attempts=await Promise.all([1,2].map(()=>promisify(execFile)(process.execPath,
  ['--input-type=module','-e',child,'tests/sessions.test.mjs',JSON.stringify(env(2))],{cwd:fileURLToPath(new URL('../',import.meta.url))})));
 assert.equal(attempts.filter(r=>r.stdout.includes('budget_debited=true')).length,1,JSON.stringify(attempts));
 assert.throws(()=>call(scope),/BUDGET_EXHAUSTED/);
 assert.equal(usage(task,home).review_failures,2);
 assert.equal((await run(2,'next','art')).status,'BLOCKED');
});

test('Git ownership refusal suggests only matching linked paths and same assignment recovers',async t=>{
 const {approve,run,repo,env,home}=fixture(t);
 const {worktreePath,gitOut}=await import('../scripts/wave.mjs');
 const {checkLinkedTree}=await import('../scripts/lib/git-state.mjs');
 await approve();await run(2,'join','아트');
 const tree=worktreePath(repo,'art',env(2));
 const foreign=path.join(home,'foreign');
 execFileSync('git',['init','-q',foreign]);
 const keys=['GIT_TEST_ASSUME_DIFFERENT_OWNER','GIT_CONFIG_COUNT',...[0,1,2,3].flatMap(i=>['GIT_CONFIG_KEY_'+i,'GIT_CONFIG_VALUE_'+i])];
 const old=keys.map(k=>process.env[k]);
 t.after(()=>keys.forEach((k,i)=>{if(old[i]===undefined)delete process.env[k];else process.env[k]=old[i];}));
 process.env.GIT_TEST_ASSUME_DIFFERENT_OWNER='1';
 function trust(i,file){
  process.env.GIT_CONFIG_COUNT=String(i+1);
  process.env['GIT_CONFIG_KEY_'+i]='safe.directory';
  process.env['GIT_CONFIG_VALUE_'+i]=file.split(path.sep).join('/');
 }
 // Reset inherited safe.directory entries for this test's child Git processes only.
 trust(0,'');
 await assert.rejects(run(2,'next'),/PROJECT_OWNERSHIP/);
 trust(1,repo);
 const first=await run(2,'next');
 assert.equal(first.blockers[0]?.error,'WORKTREE_OWNERSHIP: process-only safe.directory='+tree.split(path.sep).join('/'),JSON.stringify(first.blockers));
 assert.throws(()=>checkLinkedTree(repo,foreign,gitOut),/PROJECT_MISMATCH/);
 trust(2,tree);
 const second=await run(2,'retry','art');
 const scratch=second.blockers[0]?.error.split('safe.directory=')[1];
 assert.match(scratch,/integration-[a-f0-9]{64}$/);
 trust(3,scratch);
 const recovered=await run(2,'retry','art');
 assert.equal(recovered.dispatch[0]?.repo,tree,JSON.stringify(recovered.blockers));
 assert.throws(()=>gitOut(foreign,['status']),/dubious ownership/);
});

test('publication distinguishes EOL conversion and resumes the same journal without a second commit',async t=>{
 const {approve,run,repo,env,tasks,save}=fixture(t);
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:'pipe'}).trim();
 fs.writeFileSync(path.join(repo,'.gitattributes'),'*.txt text eol=crlf\n*.png -text\n');
 git('add','.gitattributes');git('commit','-qm','attributes');
 const base=git('rev-parse','HEAD');
 const files={'art.txt':'LF\n','mixed.txt':'one\r\ntwo\n','dos.txt':'dos\r\n','art.png':Buffer.from('89504e470d0a1a0a','hex')};
 const task={...tasks.art,scope:{paths:Object.keys(files)}};
 save('art',task);
 await approve();await run(2,'join','아트');
 const worker=(await run(2,'next')).dispatch[0].repo;
 for(const [p,data] of Object.entries(files))fs.writeFileSync(path.join(worker,p),data);
 const opts={repo:worker,env:env(2)};
 assert.ok(verify(task,opts).ok);
 recordEvidence(task,{...opts,record:{type:'self_review',by:'lead',observation:'diff',boundaries:'1/2',risks:'none'}});
 const first=await run(2,'next','art');
 const message=first.blockers[0]?.error;
 assert.match(message,/PUBLISH_EOL_CHANGED/);
 assert.match(message,/art\.txt/);assert.match(message,/mixed\.txt/);
 assert.doesNotMatch(message,/dos\.txt|art\.png/);
 for(const name of ['art.txt','mixed.txt'])fs.copyFileSync(path.join(worker,name),path.join(repo,name));
 for(const name of ['art.txt','art.png']){
  fs.appendFileSync(path.join(repo,name),'x');
  await assert.rejects(run(2,'retry','art'),/STUDIO_BASE_CHANGED/);
  fs.copyFileSync(path.join(worker,name),path.join(repo,name));
 }
 git('add','--','art.txt','mixed.txt');
 assert.equal(git('diff','--cached','--name-only'),'');
 assert.equal((await run(2,'retry','art')).completed[0].task_id,'art');
 assert.equal(git('rev-list','--count',base+'..HEAD'),'1');
});

test('batch EOL recovery reuses the published revisions for both cards',async t=>{
 const {approve,run,repo,env,tasks,save,config}=fixture(t);
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:'pipe'}).trim();
 fs.writeFileSync(path.join(repo,'.gitattributes'),'*.txt text eol=crlf\n');
 git('add','.gitattributes');git('commit','-qm','attributes');
 const spec=JSON.parse(fs.readFileSync(config.run,'utf8'));
 spec.orchestration.integration='batch';
 save('run',spec);
 save('config',{...config,roles:{worker:['art','rules','gallery']}});
 await approve();await run(2,'join','worker');
 const workers=(await run(2,'next')).dispatch;
 assert.equal(workers.length,2);
 for(const {task_id:id,repo:tree} of workers){
  fs.writeFileSync(path.join(tree,id+'.txt'),id+'\n');
  const opts={repo:tree,env:env(2)};
  assert.ok(verify(tasks[id],opts).ok);
  recordEvidence(tasks[id],{...opts,record:{type:'self_review',by:'lead',observation:'diff',boundaries:'1/2',risks:'none'}});
 }
 await assert.rejects(run(2,'next','art,rules'),/PUBLISH_EOL_CHANGED/);
 const head=git('rev-parse','HEAD');
 for(const {task_id:id,repo:tree} of workers)fs.copyFileSync(path.join(tree,id+'.txt'),path.join(repo,id+'.txt'));
 git('add','--','art.txt','rules.txt');
 const recovered=await run(2,'next');
 assert.equal(recovered.completed.length,2);
 assert.equal(git('rev-parse','HEAD'),head);
});

function delegatedFixture(t){
 const f=fixture(t);
 const {config,save,spec,tasks,run}=f;
 const campaign=JSON.parse(fs.readFileSync(config.run,'utf8'));
 const policy={studio:spec,paths:{아트:['art.txt','frames/'],밸런스:['rules.txt','gallery.txt']}};
 const file=save('policy',policy);
 async function grant(){
  save('policy',policy);
  const {id}=await run(1,'delegation-plan',file);
  const result=await run(1,'delegate',file,id);
  assert.equal(result.status,'DELEGATED');
  return id;
 }
 function single(id,role='아트'){
  policy.paths={[role]:policy.paths[role]};
  const phase=campaign.phases.find(row=>row.task.endsWith(id+'.json'));
  save('run',{...campaign,phases:[phase]});
  save('config',{...config,roles:{[role]:[id]}});
 }
 return {...f,policy,file,grant,single,campaign};
}

test('M12 one project grant spans new phases, different threads, verified commits and the audit history',async t=>{
 const {tasks,grant,single,run,spec,processRun,env,save,config,campaign,repo}=delegatedFixture(t);
 const task={...tasks.art,baseline_green:'Repeated edits retain the existing frame file',execution:{version:1,mode:'HYBRID',evidence:{}}};
 const check=['node','-e',"process.exit(require('fs').existsSync('frames/current.txt')?0:1)"];
 Object.assign(task,{scope:{paths:['frames/current.txt']},acceptance_commands:[check],acceptance_map:{AC1:[check]}});
 save('art',task);
 single('art');
 const id=await grant();
 assert.equal((await processRun(2,'status')).delegation,id);
 const first=await processRun(2,'register',spec);
 assert.equal(first.delegation.id,id);
 await run(3,'join','아트');
 const job=(await run(3,'next')).dispatch[0];
 const opts={repo:job.repo,env:env(3)};
 fs.mkdirSync(path.join(job.repo,'frames'));
 fs.writeFileSync(path.join(job.repo,'frames/current.txt'),'first');
 assert.ok(verify(task,opts).ok);
 assert.equal((await run(3,'next','art')).completed.length,0);
 recordEvidence(task,{...opts,record:{type:'self_review',by:'lead',observation:'checked',boundaries:'1/2',risks:'none'}});
 assert.equal((await run(3,'next','art')).status,'DONE');
 assert.equal(fs.readFileSync(path.join(repo,'frames/current.txt'),'utf8'),'first');
 const next={...task,task_id:'art2',objective:'adjust frame'};
 save('run',{...campaign,id:'second',phases:[{task:save('art2',next),calls:0}]});
 save('config',{...config,milestone:'M1',roles:{아트:['art2']}});
 const second=await processRun(4,'register',spec);
 assert.notEqual(second.digest,first.digest);
 assert.equal(second.delegation.id,id);
 await processRun(5,'join','아트');
 const secondTree=(await processRun(5,'next')).dispatch[0].repo;
 const secondOpts={repo:secondTree,env:env(5)};
 fs.writeFileSync(path.join(secondTree,'frames/current.txt'),'second');
 assert.ok(verify(next,secondOpts).ok);
 recordEvidence(next,{...secondOpts,record:{type:'self_review',by:'lead',observation:'updated',boundaries:'1/2',risks:'none'}});
 assert.equal((await processRun(5,'next','art2')).status,'DONE');
 assert.equal(fs.readFileSync(path.join(repo,'frames/current.txt'),'utf8'),'second');
 const history=await run(3,'history');
 assert.deepEqual(history.events.map(e=>e.action),['grant','register','register']);
 assert.equal(history.boards.length,2);
 const previous=history.boards.find(b=>b.digest===first.digest);
 assert.ok(previous.events.some(e=>e.status==='DONE'&&e.revision&&e.verification_id));
});

test('M12 holds changed checks and scope while independent work proceeds, then revokes active access',async t=>{
 const {run,grant,save,tasks,spec,env,home,complete}=delegatedFixture(t);
 const id=await grant();
 save('art',{...tasks.art,scope:{paths:['frames-old/escape.txt']}});
 save('gallery',{...tasks.gallery,acceptance_commands:[...tasks.gallery.acceptance_commands,['node','--version']]});
 const preview=await run(2,'preflight',spec);
 assert.deepEqual(preview.cards.map(c=>c.reason),['ROLE_OR_PATH',undefined,'CONTRACT']);
 const board=await run(2,'register',spec);
 assert.deepEqual({...board.delegation.held},{art:'ROLE_OR_PATH',gallery:'CONTRACT'});
 await run(3,'join','아트');
 assert.equal((await run(3,'retry','art')).dispatch.length,0);
 await run(4,'join','밸런스');
 const rules=(await run(4,'next')).dispatch[0];
 assert.equal(rules.task_id,'rules');
 complete(4,rules);
 const task=readState('rules',env(4));
 await assert.rejects(run(4,'authorize',board.digest,'art'),/MISMATCH/);
 await assert.rejects(run(2,'authorize',board.digest),/SPECIFY_HELD_TASK/);
 const partial=await run(2,'authorize',board.digest,'gallery');
 assert.equal(partial.jobs.find(j=>j.task_id==='art').status,'BLOCKED');
 assert.equal(partial.jobs.find(j=>j.task_id==='gallery').status,'QUEUED');
 await assert.rejects(run(2,'revoke','wrong'),/MISMATCH/);
 await run(2,'revoke',id);
 assert.equal((await run(4,'status')).reason,'DELEGATION_REVOKED');
 await assert.rejects(run(4,'next','rules'),/REVOKED/);
 assert.throws(()=>reserveStudioCall(task,home,env(4)),/REVOKED/);
 assert.throws(()=>verify(tasks.rules,{repo:rules.repo,env:env(4)}),/REVOKED/);
 await run(2,'authorize',board.digest);
 assert.equal((await run(4,'next','rules')).completed[0].task_id,'rules');
 assert.equal((await run(2,'history')).active,null);
});

test('M12 binds user approval to project, thread, GDD, branch, limits, policy and integration mode',async t=>{
 const {run,file,policy,save,repo,spec,campaign,env,config}=delegatedFixture(t);
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});
 const {id}=await run(1,'delegation-plan',file);
 await assert.rejects(run(2,'delegate',file,id),/APPROVAL_MISMATCH/);
 save('policy',{...policy,paths:{...policy.paths,아트:['../escape']}});
 await assert.rejects(run(1,'delegate',file,id),/INVALID_DELEGATED_PATHS/);
 save('policy',policy);
 await run(1,'delegate',file,id);
 await assert.rejects(sessions(['register',spec],{repo,env:{...env(1),HFGS_PERSISTENT_CALL:''}}),/PERSISTENT_REQUIRED/);
 await assert.rejects(run(2,'delegate',file,id),/REVOKE_EXISTING/);
 save('run',{...campaign,orchestration:{...campaign.orchestration,integration:'batch'}});
 await assert.rejects(run(2,'register',spec),/OUT_OF_SCOPE/);
 save('run',campaign);
 const other=fixture(t);
 await assert.rejects(sessions(['register',spec],{repo:other.repo,env:env(1)}),/PROJECT_DELEGATION_REQUIRED/);
 git('switch','-c','other');await assert.rejects(run(1,'register',spec),/OUT_OF_SCOPE/);
 git('switch','-');
 fs.appendFileSync(path.join(repo,config.context[0]),'changed');
 git('commit','-am','change GDD');
 await assert.rejects(run(2,'register',spec),/OUT_OF_SCOPE/);
 await run(2,'revoke',id);
 await assert.rejects(run(1,'delegate',file,id),/APPROVAL_MISMATCH/);
});

test('M12 review delegation caps reservations across phases and enforces the approved recipient',async t=>{
 const {run,tasks,save,spec,config,grant,single,campaign,policy,home,env}=delegatedFixture(t);
 policy.review={reviewer:'claude',model:'claude-opus-5-6',calls:1,access:'repository'};
 campaign.budget.calls=1;campaign.phases[0].calls=1;
 const task={...tasks.art,execution:{version:1,review:'independent',evidence:{}}};
 save('art',task);single('art');await grant();
 const board=await run(2,'register',spec);
 await run(3,'join','아트');
 await run(3,'next');
 const current=readState('art',env(3));
 const reserve=scope=>reserveStudioCall(current,home,env(3),'review',scope);
 assert.throws(()=>reserve({...policy.review,model:'other'}),/NOT_APPROVED/);
 assert.throws(()=>reserve({...policy.review,reviewer:'codex'}),/NOT_APPROVED/);
 assert.equal(reserve(policy.review),1);
 assert.throws(()=>reserve(policy.review),/EXHAUSTED/);
 await run(3,'leave');await run(2,'archive',board.digest);
 save('run',{...campaign,phases:[{task:save('art2',{...task,task_id:'art2'}),calls:1}]});
 save('config',{...config,roles:{아트:['art2']}});
 await assert.rejects(run(4,'register',spec),/EXTERNAL_BUDGET/);
 const history=await run(2,'history');
 assert.equal(history.reserved,1);
 assert.equal(history.remaining,0);
 assert.equal(history.boards[0].jobs[0].spent,1);
});

test('M12 serializes competing registration, preserves human approval and refuses modified history',async t=>{
 const {grant,run,processRun,tasks,save,spec,complete,home,env}=delegatedFixture(t);
 tasks.art.execution.evidence={AC1:['human']};
 save('art',tasks.art);
 await grant();
 const race=await Promise.allSettled([processRun(2,'register',spec),processRun(3,'register',spec)]);
 assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
 assert.match(race.find(r=>r.status==='rejected').reason.message,/STUDIO_ALREADY_ACTIVE/);
 await run(4,'join','아트');
 const job=(await run(4,'next')).dispatch[0];
 complete(4,job);
 const result=await run(4,'next','art');
 assert.equal(result.completed.length,0);
 assert.equal(result.jobs.find(j=>j.task_id==='art').status,'NEEDS_USER');
 const task=readState('art',env(4));
 const file=path.join(home,'sessions-v1',task.campaign.session,'delegation.json');
 const rows=JSON.parse(fs.readFileSync(file,'utf8'));
 rows[0].policy.paths.아트.push('private/');
 fs.writeFileSync(file,JSON.stringify(rows));
 await assert.rejects(run(4,'next'),/DELEGATION_HISTORY_CHANGED/);
});

test('M18 supplies verified review permission to M12 without replacing local authority or phase caps',async t=>{
 const {project,manage}=await import('../scripts/lib/review-policy.mjs');
 const {review,reviewInputFromTask}=await import('../scripts/consult.mjs');
 const {run,tasks,save,spec,grant,single,campaign,policy,home,env,repo}=delegatedFixture(t);
 campaign.budget.calls=1;campaign.phases[0].calls=1;
 const task={...tasks.art,execution:{version:1,review:'independent',evidence:{}}};
 save('art',task);single('art');await grant();
 await assert.rejects(run(2,'register',spec),/EXTERNAL_BUDGET/);
 const projectInfo=project(home,repo);
 const rule={routes:[{reviewer:'claude',model:'claude-opus-5-6'}]};
 const {id}=manage(projectInfo,'plan',{spec:rule});
 manage(projectInfo,'grant',{spec:rule,id});
 await run(2,'register',spec);
 await run(3,'join','아트');
 await run(3,'next');
 const current=readState('art',env(3));
 fs.writeFileSync(path.join(current.repo,'art.txt'),'done');
 assert.ok(verify(task,{repo:current.repo,env:env(3)}).ok);
 const input=reviewInputFromTask('art',{env:env(3)});
 const call=()=>review(input,{env:env(3),invoke:()=>({session_id:'mock',result:{summary:'ok',confidence:'high',verdict:'pass',findings:[],blocking_criteria:[]}})});
 assert.equal(call().report.project_grant,id);
 assert.throws(call,/BUDGET_EXHAUSTED/);
 assert.equal(manage(projectInfo,'history').calls.length,1);
 manage(projectInfo,'revoke',{id});
 assert.throws(call,/REVIEWER_REQUIRED|REVOKED/);
 assert.equal(policy.review,undefined);
});

test('S8 a plain wave and a multi-session board cannot own the same project',async t=>{
 const {repo,env,approve,home}=fixture(t);
 const {open,close}=await import('../scripts/wave.mjs');
 const files=[path.join(home,'art.json')],opts={repo,env:env(1),host:'codex'};
 open(files,opts);
 await assert.rejects(approve(),/ACTIVE_WAVE/);
 close(files,{...opts,discard:true});
 await approve();
 assert.throws(()=>open(files,opts),/ACTIVE_MULTI_SESSION_STUDIO/);
});

test('S8 an incomplete persistent campaign excludes other campaigns and ordinary waves',async t=>{
 const {repo,env,home,save}=fixture(t);
 const {run}=await import('../scripts/persistent.mjs');
 const {open}=await import('../scripts/wave.mjs');
 const opts={repo,env:env(1),host:'codex'};
 const begin=id=>{
  const file=save('campaign-'+id,{id,budget:{calls:0},phases:[{task:id+'.json',calls:0}]});
  return run('approve',file,run('plan',file,undefined,opts).digest,opts);
 };
 assert.equal(begin('art').status,'CONTINUE');
 assert.throws(()=>begin('rules'),/ACTIVE_CAMPAIGN/);
 assert.throws(()=>open([path.join(home,'rules.json')],opts),/ACTIVE_CAMPAIGN/);
});

test('S26 isolated session preflight leaves task IDs and approvals available',async t=>{
 const {spec,run,approve,repo}=fixture(t);
 const result=await run(1,'preflight',spec,'--all');
 assert.deepEqual(result.cards.map(x=>x.status),['PASS','PASS','WAITING'],JSON.stringify(result));
 assert.equal((await run(1,'status')).status,'NO_STUDIO');
 assert.equal(fs.existsSync(path.join(repo,'art.txt')),false);
 await approve();
});
