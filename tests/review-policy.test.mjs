import {reviewAttempt} from '../scripts/lib/review-cycle.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {project,manage,currentGrant,routeFor,dispatch,policySpec,permittedEvidence} from '../scripts/lib/review-policy.mjs';
import {STUDIO_ROOT,start,finish,verify,readState,recordEvidence} from '../scripts/task.mjs';
import {reviewInputFromTask,review} from '../scripts/consult.mjs';
const claude={reviewer:'claude',model:'claude-opus-5-6'};
const codex={reviewer:'codex',model:'gpt-6.1-sol'};
const api={reviewer:'gemini-api',model:'gemini-4-test'};
const spec={routes:[claude,codex],screenshots:true,metrics:true,on_verify:true};
const sha=b=>createHash('sha256').update(b).digest('hex');
function fixture(t){
 const home=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'review-policy-')));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:5}));
 const repo=path.join(home,'repo');fs.mkdirSync(repo);
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});
 git('init','-q');
 fs.cpSync(path.join(STUDIO_ROOT,'templates/design'),path.join(repo,'design'),{recursive:true});
 fs.cpSync(path.join(STUDIO_ROOT,'tools'),path.join(repo,'tools/hfgs'),{recursive:true});
 git('add','.');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','base');
 const p=project(home,repo);
 const enable=(s=spec)=>{
  const {id}=manage(p,'plan',{spec:s});
  manage(p,'grant',{spec:s,id});
  return currentGrant(home,repo);
 };
 const env={...process.env,HFGS_HOME:home,HFGS_HOST:'codex',HFGS_HOST_MODEL:'gpt-6',CLAUDECODE:'',CLAUDE_CODE_SESSION_ID:'',CODEX_THREAD_ID:''};
 const check=['node','-e',"process.exit(require('fs').existsSync('out.txt')?0:1)"];
 const input={task_id:'one',kind:'code',objective:'visible response',scope:{paths:['out.txt']},
  success_criteria:['AC1: out.txt'],acceptance_commands:[check],acceptance_map:{AC1:[check]},
  execution:{version:1,review:'cross_family'}};
 return {home,repo,git,env,input,p,enable};
}

test('M18 project, origin, model, media kinds, paid API and grant epochs are explicit',t=>{
 const {home,repo,p,git,enable}=fixture(t);
 assert.equal(currentGrant(home,repo),null);
 const plan=manage(p,'plan',{spec});
 assert.deepEqual([plan.spec.daily,plan.spec.monthly,plan.spec.per_task],[100,2000,3]);
 assert.throws(()=>manage(p,'grant',{id:plan.id,spec:{...spec,daily:101}}),/APPROVAL_MISMATCH/);
 for(const bad of [{routes:[{...claude,model:codex.model}]},{routes:[api]},{monthly:0},{screenshots:1},{routes:[]},{routes:[claude,claude]}])
  assert.throws(()=>policySpec({...spec,...bad}));
 const grant=enable(),state={plan:{execution:{review:'cross_family'}},host_model:'gpt-6'};
 assert.deepEqual(routeFor(grant,state,'auto',null,{}),claude);
 assert.deepEqual(routeFor(grant,{...state,host_model:claude.model},null,null,{}),codex);
 assert.throws(()=>routeFor(grant,state,'claude','claude-opus-5-5',{}),/NOT_APPROVED/);
 assert.throws(()=>routeFor(grant,state,'codex',null,{}),/NOT_APPROVED/);
 for(const kind of ['screenshots','metrics']){
  assert.throws(()=>permittedEvidence({spec:{...spec,[kind]:false}},{frames:[{}],metrics:[{}]}),/NOT_APPROVED/);
 }
 const tree=path.join(home,'linked');
 git('worktree','add','--detach',tree,'HEAD');
 assert.equal(currentGrant(home,tree).id,grant.id);
 git('remote','add','origin','https://example.invalid/different');
 assert.throws(()=>currentGrant(home,tree),/ORIGIN_CHANGED/);
 git('remote','remove','origin');
 manage(p,'revoke',{id:grant.id});
 assert.equal(currentGrant(home,tree),null);
 assert.notEqual(enable().id,grant.id);
 assert.throws(()=>dispatch(grant,{task_id:'one',verify:{id:'v'}},claude,null,{},false,assert.fail),/REVOKED/);
});

test('M18 atomic shared budgets, local failures, cancellation, retry, paid cap and revocation',t=>{
 const {p,enable}=fixture(t);
 const grant=enable({...spec,routes:[claude,api],paid_api:{daily:1,monthly:1},daily:3,monthly:4,per_task:2});
 const call=(id,route=claude,reserve=()=>{})=>dispatch(grant,{task_id:id,verify:{id:'v'}},route,null,{},false,reserve);
 assert.throws(()=>call('a',claude,()=>{throw Error('local limit');}),/local limit/);
 let cancelled=0;
 call('a',claude,()=>()=>cancelled++).cancel();
 assert.equal(cancelled,1);
 call('a',api).finish('failed');
 assert.throws(()=>call('b',api),/PAID_BUDGET/);
 call('a').finish('completed');
 assert.throws(()=>call('a'),/BUDGET_EXHAUSTED/);
 call('b').finish('completed');
 assert.throws(()=>call('c'),/BUDGET_EXHAUSTED/);
 const ledger=manage(p,'history');
 assert.deepEqual(ledger.calls.map(c=>c.status),['cancelled','failed','completed','completed']);
 assert.equal(manage(p,'status').remaining.monthly,1);
 manage(p,'revoke',{id:grant.id});
 enable({...spec,monthly:3});
 assert.equal(manage(p,'status').remaining.monthly,0);
});

test('M18 separate processes race for the last monthly slot',async t=>{
 const {enable,p}=fixture(t),grant=enable({...spec,monthly:1});
 const url=new URL('../scripts/lib/review-policy.mjs',import.meta.url).href;
 const child=id=>new Promise((resolve,reject)=>{
  const code="import {dispatch} from "+JSON.stringify(url)+";try{dispatch("+JSON.stringify(grant)+",{task_id:'"+id+"',verify:{id:'v'}},"+JSON.stringify(claude)+",null,{},false,()=>{}).finish('completed')}catch(e){process.exitCode=e.message==='PROJECT_REVIEW_BUDGET_EXHAUSTED'?2:3}";
  spawn(process.execPath,['--input-type=module','-e',code],{windowsHide:true,stdio:'ignore'}).on('error',reject).on('exit',resolve);
 });
 assert.deepEqual((await Promise.all([child('one'),child('two')])).sort(),[0,2]);
 assert.equal(manage(p,'history').calls.length,1);
});

test('M18 verified visual review uses only approved bundle, current manifest and pinned model',t=>{
 const {repo,env,input,p,enable,home}=fixture(t);
 const grant=enable(),opts={repo,env,host:'codex'};
 input.execution.evidence={AC2:['visual']};input.success_criteria.push('AC2: HUD');
 start(input,opts);fs.writeFileSync(path.join(repo,'out.txt'),'working');
 assert.ok(verify(input,opts).ok);
 const id=readState('one',env).verify.id;
 const folder=path.join(home,'review-evidence','one',id);
 fs.mkdirSync(path.join(folder,'screenshots'),{recursive:true});
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const image=path.join(folder,'screenshots','one.png'),file=path.join(folder,'manifest.json');
 fs.writeFileSync(image,png);
 recordEvidence(input,{...opts,record:{ac:'AC2',by:'lead',type:'visual',decision:'confirmed',observation:'PRIVATE',file:image,viewport:[1,1],inputs:['open'],build:'v',scene:'hud'}});
 const manifest={reviewer:'claude',verification_id:id,sanitized:true,files:[{path:'screenshots/one.png',sha256:sha(png)}]};
 const save=overrides=>fs.writeFileSync(file,JSON.stringify({...manifest,...overrides}));
 const args=reviewInputFromTask('one',{env});
 const invoke=(_,req)=>{
  assert.notEqual(req.repo,repo);
  assert.equal(req.options.model,claude.model);
  assert.equal(req.options.claudeFrames.length,1);
  assert.ok(!req.prompt.includes('PRIVATE')&&!req.prompt.includes(home));
  return {result:{summary:'ok',confidence:'high',verdict:'pass',blocking_criteria:[],findings:[]}};
 };
 const run=extra=>review({...args,...extra},{env,invoke});
 assert.equal(run({preflight:true}).ready,false);
 recordEvidence(input,{...opts,record:{ac:'AC2',by:'lead',type:'visual',decision:'confirmed',observation:'PRIVATE',file:image,viewport:[1,1],inputs:['open'],build:'v',scene:'hud',sanitized:true}});
 Object.assign(args,reviewInputFromTask('one',{env}));
 assert.equal(run({preflight:true}).ready,true);
 assert.equal(fs.existsSync(file),false);
 for(const invalid of [{sanitized:false},{verification_id:'old'},{reviewer:'codex'}]){
  save(invalid);assert.throws(()=>run({}),/EVIDENCE_MISMATCH/);
 }
 save({});
 const ready=run({preflight:true});
 assert.equal(ready.ready,true);
 assert.equal(ready.project_grant,grant.id);
 assert.equal(ready.external.transfer_approved,true);
 assert.throws(()=>run({evidenceApproval:'bad'}),/APPROVAL_MISMATCH/);
 fs.appendFileSync(image,'change');assert.throws(()=>run({}),/EVIDENCE_CHANGED/);
 fs.writeFileSync(image,png);
 assert.equal(manage(p,'history').calls.length,0);
 const result=run({automatic:true});
 assert.equal(result.report.project_grant,grant.id);
 assert.equal(result.report.review_evidence.manifest_sha256,sha(fs.readFileSync(file)));
 assert.equal(finish(input,opts).status,'DONE');
 assert.throws(()=>run({automatic:true}),/ALREADY_COMPLETED/);
 assert.equal(manage(p,'history').calls.length,1);
 manage(p,'revoke',{id:grant.id});
 assert.throws(()=>run({automatic:true}),/AUTORUN_DISABLED|REVOKED/);
});

test('M18 task CLI automatically runs an isolated mock reviewer once, then stops on revocation',t=>{
 const {home,repo,input,env,p}=fixture(t);
 const file=path.join(home,'task.json'),bin=path.join(home,'mock.cjs'),specFile=path.join(home,'policy.json');
 fs.writeFileSync(file,JSON.stringify(input));
 fs.writeFileSync(specFile,JSON.stringify(spec));
 fs.writeFileSync(bin,`const args=process.argv;
 if(args.includes('--help'))console.log('--model --output-format --json-schema --session-id --safe-mode --tools --allowedTools --disallowedTools --permission-mode');
 else if(args.includes('--version'))console.log('mock');
 else {
  const prompt=JSON.parse(require('fs').readFileSync(0,'utf8'));
  if(!prompt.files.length||args[args.indexOf('--model')+1]!=='claude-opus-5-6'||args[args.indexOf('--tools')+1]!=='')process.exit(7);
  console.log(JSON.stringify({type:'result',subtype:'success',session_id:args[args.indexOf('--session-id')+1],
   structured_output:{summary:'ok',verdict:'pass',confidence:'high',blocking_criteria:[],findings:[]}}));
 }`);
 Object.assign(env,{HFGS_CLAUDE_BIN:bin,HFGS_HOST_MODEL:'gpt-6.1-sol'});
 const cli=(script,...args)=>JSON.parse(execFileSync(process.execPath,[path.join(STUDIO_ROOT,'scripts',script+'.mjs'),...args],
  {cwd:repo,env,encoding:'utf8',stdio:'pipe'}));
 const {id}=cli('review-policy','plan',specFile);
 cli('review-policy','grant',specFile,id);
 const run=cmd=>cli('task',cmd,file,'--json');
 run('start');
 fs.writeFileSync(path.join(repo,'out.txt'),'done');
 const result=run('verify');
 assert.equal(result.project_review?.status,'REVIEWED',JSON.stringify(result.project_review));
 assert.equal(result.review_command,null);
 assert.equal(run('finish').status,'DONE');
 assert.equal(run('verify').project_review.status,'EXISTING');
 cli('review-policy','revoke',id);
 fs.writeFileSync(path.join(repo,'out.txt'),'new work');
 assert.equal(run('verify').project_review,undefined);
 assert.equal(manage(p,'history').calls.length,1);
});


test('M18 shares a project ceiling and respects narrower task and campaign limits',t=>{
 const {home,enable,p}=fixture(t);
 const grant=enable({...spec,daily:5});
 const env={HFGS_HOME:home,CODEX_HOME:home,CODEX_THREAD_ID:'01900000-0000-7000-8000-000000000002',
  CODEX_TOOL_CALL_ID:'mock',HFGS_PERSISTENT_CALL:'mock'};
 for(const mode of ['DIRECT','HYBRID','STUDIO','persistent','parallel']){
  const execution={mode,budget:{calls:1}};
  if(mode==='HYBRID')execution.hybrid={review:'cross_family'};
  const state={task_id:mode,plan:{execution},verify:{id:sha(mode)},started_at:new Date().toISOString()};
  if(['persistent','parallel'].includes(mode))state.campaign={thread:env.CODEX_THREAD_ID,calls:1,digest:sha(mode)};
  const attempt=()=>reviewAttempt(state,home,env,reserve=>{
   dispatch(grant,state,claude,null,{},false,reserve).finish('completed');
  },undefined,grant.id);
  attempt();
  if(mode==='HYBRID'||mode==='STUDIO'||mode==='persistent')assert.throws(attempt,/STUDIO_BUDGET_EXHAUSTED/);
  if(mode==='parallel')assert.throws(attempt,/PROJECT_REVIEW_BUDGET_EXHAUSTED/);
 }
 assert.equal(manage(p,'history').calls.length,5);
 assert.equal(manage(p,'status').remaining.daily,0);
});

test('M18 Codex refuses an MCP bypass before probing and packages only passed frames',async t=>{
 const adapter=await import('../scripts/lib/adapters/codex.mjs');
 const key=adapter.ALLOW_MCP_ENV,old=process.env[key];
 t.after(()=>{if(old===undefined)delete process.env[key];else process.env[key]=old;});
 process.env[key]='1';
 assert.throws(()=>adapter.probe({delegated:true}),/REQUIRES_MCP_OFF/);
 const bytes=Buffer.from('frame');
 const req={repo:os.tmpdir(),dir:os.tmpdir(),schema:{type:'object',properties:{}},prompt:'review',options:{codexFrames:[bytes]},cli:{}};
 assert.throws(()=>adapter.command(req),/--image/);
 req.cli.supports={'--image':true};
 const {files,args}=adapter.command(req);
 assert.equal(files[1].content,bytes);
 assert.equal(args[args.indexOf('--image')+1],files[1].path);
});
