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
 const env=id=>({HFGS_HOME:home,CODEX_HOME:home,CODEX_THREAD_ID:'01900000-0000-7000-8000-00000000000'+id,
  CODEX_TOOL_CALL_ID:'test',HFGS_PERSISTENT_CALL:'test'});
 const run=(id,...args)=>sessions(args,{repo,env:env(id)});
 const processRun=async(id,...args)=>{
  const child={...process.env,...env(id),HFGS_HOST:'codex',HFGS_HOST_MODEL:'',HFGS_LESSON_LIBRARY:''};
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
 const {approve,run,env,home,save,tasks,config}=fixture(t);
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
