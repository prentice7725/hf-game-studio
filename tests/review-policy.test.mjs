import {buildReviewBundle,bundleSummary} from '../scripts/lib/review-bundle.mjs';
import {cardBudget,approveCardBudget} from '../scripts/lib/supplement-budget.mjs';
import {checkOnlyChange} from '../scripts/lib/review-reuse.mjs';
import {planContract,callDirectory,reserveStudioCall} from '../scripts/lib/execution.mjs';
import {bindPng} from '../scripts/lib/review-png.mjs';
import {reviewAttempt} from '../scripts/lib/review-cycle.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync,spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {transfer,available,project,manage,currentGrant,routeFor,dispatch,policySpec,permittedEvidence} from '../scripts/lib/review-policy.mjs';
import {STUDIO_ROOT,start,finish,verify,readState,recordEvidence} from '../scripts/task.mjs';
import {supplementBudget,reviewInputFromTask,review} from '../scripts/consult.mjs';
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
 const env={...process.env,HFGS_HOME:home,HFGS_HOST:'codex',HFGS_HOST_MODEL:'gpt-6.1-sol',CLAUDECODE:'',CLAUDE_CODE_SESSION_ID:'',CODEX_THREAD_ID:''};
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
  assert.deepEqual(JSON.parse(req.prompt).controller_checks,ready.external.check_map);
  assert.ok(JSON.parse(req.prompt).instructions.some(line=>line.includes('an assertion that is always true')));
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
 assert.deepEqual(ready.external.check_map,ready.approval_certificate.scope.checks);
 assert.deepEqual(ready.external.check_map.at(-1).criteria,['AC1']);
 assert.equal(ready.approval_certificate.scope.attachments[0].sha256,sha(png));
 assert.equal(ready.approval_certificate.scope.attachments[0].width,1);
 assert.ok(!JSON.stringify(ready.approval_certificate).includes('PRIVATE'));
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

test('M18 approved PNG integration binds replacement and addition to the same adoption without sending originals',t=>{
 const {repo,env,input,p,enable,home,git}=fixture(t);
 const grant=enable(),opts={repo,env,host:'codex'};
 const index='sheets.json',names=['old.png','new.png'];
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const other=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
 const put=(name,data)=>fs.writeFileSync(path.join(repo,name),data);
 put(names[0],other);git('add','old.png');git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','-qm','old');
 input.scope.paths.push(index,...names);
 input.execution.evidence={AC2:['human']};
 input.success_criteria.push('AC2: adopt sheets');
 start(input,opts);
 put('out.txt','ready');
 put(index,JSON.stringify(names.map((n,i)=>({id:n.slice(0,-4),hash:sha(png),credits:{run:String(i+1).repeat(32),approval:'approved'}}))));
 for(const name of names)put(name,png);
 const v=verify(input,opts);
 assert.ok(v.ok,JSON.stringify(v.errors));
 const selection={human:'AC2',technical:'AC1',index};
 const read=()=>readState('one',env);
 const gitRead=(repo,args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:'pipe'});
 const bind=(s,id)=>bindPng(s,grant,home,gitRead,selection,id);
 assert.throws(()=>bind(read()),/adoption-required/);
 recordEvidence(input,{...opts,record:{ac:'AC2',by:'user',type:'human',decision:'confirmed',observation:'PRIVATE APPROVAL'}});
 const args=reviewInputFromTask('one',{env}),original=read();
 let calls=0;
 const invoke=(_,req)=>{
  calls++;
  const data=JSON.parse(req.prompt);
  assert.ok(!req.prompt.includes('PRIVATE APPROVAL')&&!req.prompt.includes(png.toString('base64')));
  assert.equal(req.options.claudeFrames,undefined);
  const assets=data.files.filter(x=>x.approved_png).map(x=>x.approved_png);
  assert.deepEqual(assets.map(x=>x.change),['added','replaced']);
  assert.ok(assets.every(x=>x.sha256===sha(png)&&x.width===1&&x.height===1&&!x.original_sent&&x.verification_id===v.verification_id));
  return {result:{summary:'ok',confidence:'high',verdict:'pass',blocking_criteria:[],findings:[]}};
 };
 const run=(extra={})=>review({...args,...extra},{env,invoke});
 const preview=()=>run({preflight:true});
 const before=preview();
 assert.equal(before.ready,false);
 assert.equal(before.evidence_ready,true);
 assert.equal(before.excluded_counts['png-adoption-unbound'],2);
 assert.match(finish(input,opts).next,/bind-png/);
 assert.throws(()=>run(),/INCOMPLETE_BUNDLE/);
 const {id}=bind(original);
 assert.throws(()=>bind(original,'wrong'),/BINDING_CHANGED/);
 assert.equal(bind(original,id).status,'BOUND');
 assert.deepEqual(read(),original);
 for(const change of [s=>s.observations[0].decision='rejected',s=>s.observations[0].verification_id='old',
  s=>s.verify.check_results[0].exit_code=1]){
  const s=read();change(s);
  assert.equal(run({taskState:s,preflight:true}).ready,false);
  assert.throws(()=>run({taskState:s}),/INCOMPLETE_BUNDLE/);
 }
 // A modified file inventory invalidates the verification before bundle assembly.
 const modified=read();
 modified.verify.changed_hashes['new.png']='mismatch';
 for(const preflight of [true,false])
  assert.throws(()=>run({taskState:modified,preflight}),/VERIFICATION_CHANGED/);
 assert.equal(preview().png_metadata,2);
 put('new.png',other);
 assert.throws(preview,/VERIFICATION_CHANGED/);
 assert.throws(()=>run(),/VERIFICATION_CHANGED/);
 put('new.png',png);
 assert.equal(manage(p,'history').calls.length,0);
 assert.equal(preview().ready,true);
 const result=run({automatic:true});
 assert.equal(result.report.coverage,'FULL');
 assert.equal(finish(input,opts).status,'DONE');
 assert.throws(()=>run({automatic:true}),/ALREADY_COMPLETED/);
 assert.throws(()=>run(),/ALREADY_DISPATCHED/);
 assert.equal(calls,1);
 assert.equal(manage(p,'history').calls.length,1);
});

test('M18.1 reuses a pinned adoption and two frames for a changed acceptance script without recycling a verdict',t=>{
 const {home,repo,input,env,p,enable}=fixture(t);
 const grant=enable(),opts={repo,env,host:'codex'};
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
 const frame=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const script='tools/check-sheets.mjs',cmd=['node',script],index='sheets.json';
 input.scope.paths.push(script,index,'idle.png');
 input.acceptance_commands=[cmd];input.acceptance_map.AC1=[cmd];
 input.execution.evidence={AC2:['human'],AC3:['visual']};
 input.success_criteria.push('AC2: adopted sheets','AC3: gameplay');
 const put=(file,data)=>fs.writeFileSync(path.join(repo,file),data);
 put(script,"process.exit(1)");
 start(input,opts);
 put('out.txt','game');
 put(script,"process.exit(0)");
 put('idle.png',png);
 put(index,JSON.stringify([{path:'idle.png',sha256:sha(png),run_id:'1'.repeat(32)}]));
 const first=verify(input,opts);
 assert.ok(first.ok,JSON.stringify(first.errors));
 const old=first.verification_id;
 const dir=path.join(home,'review-evidence','one',old);
 fs.mkdirSync(path.join(dir,'screenshots'),{recursive:true});
 const files=['grid','battle'].map(n=>({path:'screenshots/'+n+'.png',sha256:sha(frame)}));
 for(const f of files)fs.writeFileSync(path.join(dir,f.path),frame);
 const file=path.join(dir,'manifest.json');
 const original=JSON.stringify({verification_id:old,reviewer:'claude',sanitized:true,files});
 fs.writeFileSync(file,original);
 recordEvidence(input,{...opts,record:{type:'human',by:'user',ac:'AC2',decision:'confirmed',observation:'private approval'}});
 recordEvidence(input,{...opts,record:{type:'visual',by:'lead',ac:'AC3',decision:'confirmed',observation:'private scene',
  file:path.join(dir,files[0].path),viewport:[1,1],inputs:['open'],scene:'battle',build:'one'}});
 const git=(repo,args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:'pipe'});
 const bind=id=>bindPng(readState('one',env),grant,home,git,{human:'AC2',technical:'AC1',index},id);
 bind(bind().id);
 let calls=0;
 const run=(extra={})=>review({...reviewInputFromTask('one',{env}),...extra},{env,invoke:(_,req)=>{
  calls++;
  assert.equal(req.options.claudeFrames.length,2);
  assert.ok(!req.prompt.includes(home)&&!req.prompt.includes('private approval'));
  return {result:{summary:'ok',confidence:'high',verdict:'pass',blocking_criteria:[],findings:[]}};
 }});
 run({automatic:true});
 put(script,'process.exit(0); // stronger check');
 const second=verify(input,opts);
 assert.ok(second.ok);
 assert.notEqual(old,second.verification_id);
 assert.equal(second.review_reuse?.from,old,JSON.stringify({held:second.reuse_held,plan:second.plan.acceptance_commands}));
 assert.equal(second.review_reuse.png_count,1);
 assert.notEqual(finish(input,opts).status,'DONE');
 const preview=run({preflight:true});
 assert.equal(preview.ready,true,JSON.stringify(preview));
 assert.equal(preview.transfer_consent,'project');
 assert.equal(preview.external.images,2);
 assert.notEqual(preview.external.manifest_sha256,sha(original));
 fs.appendFileSync(file,' ');
 assert.throws(()=>run(),/APPROVAL_MISMATCH/);
 fs.writeFileSync(file,original);
 fs.appendFileSync(path.join(dir,files[1].path),'tamper');
 assert.throws(()=>run(),/EVIDENCE_CHANGED/);
 fs.writeFileSync(path.join(dir,files[1].path),frame);
 assert.equal(manage(p,'history').calls.length,1);
 const result=run({automatic:true});
 assert.equal(result.report.reused_from,old);
 assert.equal(result.report.review_evidence.manifest_sha256,preview.external.manifest_sha256);
 assert.equal(finish(input,opts).status,'DONE');
 assert.equal(fs.readFileSync(file,'utf8'),original);
 assert.equal(calls,2);
 put('out.txt','changed game');
 assert.equal(verify(input,opts).review_reuse,undefined);
 assert.equal(run({preflight:true}).ready,false);
 manage(p,'revoke',{id:grant.id});
 assert.throws(()=>run({automatic:true}),/REVOKED|DISABLED/);
 assert.equal(manage(p,'history').calls.length,2);
});

test('M18.1 only carries observations across declared check scripts in the same verified game',()=>{
 const script='tools/check-m44-spears.ps1';
 const plan={acceptance_commands:[['node','-e','spawn("pwsh",["-File","tools/check-m44-spears.ps1"])']]};
 const state={plan,contract:{plan_sha256:planContract(plan)},verify:{base:'base'},dirty_before:{'prior.txt':'same'}};
 const previous={ok:true,base:'base',id:'prior',changed_hashes:{[script]:'v1','hero.png':'one'}};
 const next={...state.dirty_before,...previous.changed_hashes,[script]:'v2'};
 const digest=files=>files[script]==='v1'&&files['prior.txt']==='same'?'prior':'mismatch';
 const can=(files,old=previous)=>checkOnlyChange(state,old,files,digest);
 assert.equal(can(next),true);
 assert.equal(can(next,{...previous,id:'changed'}),false);
 assert.equal(can(next,{...previous,base:'other'}),false);
 assert.equal(can(next,{...previous,ok:false}),false);
 for(const path of ['hero.png','prior.txt','abc.cs','tools/check-other.ps1','Game/check-m44-spears.ps1','sheets.json']){
  assert.equal(can({...next,[path]:'changed'}),false);
 }
 assert.equal(can({...next,[script]:null}),false);
 plan.acceptance_commands=[];
 assert.equal(can(next),false);
});

for(const extend of [false,true,null])test(extend===null?'S2 STANDARD supplement needs separate consent and project capacity':extend?'M18.3 one approved standalone supplement, no transfer or contract expansion':'M18.2 linked pair-only supplement preserves the first decision and requires exact approval and remaining budget',t=>{
 const {home,repo,input,env,p,enable}=fixture(t);
 enable();
 const opts={repo,env,host:'codex'};
 input.execution={version:1,mode:'HYBRID',risk:'high',budget:{calls:2},evidence:{AC2:['visual']}};
 if(extend===null)input.execution={version:1,mode:'STANDARD',review:'cross_family',evidence:{AC2:['visual']}};
 input.success_criteria.push('AC2: compare transition');
 start(input,opts);
 fs.writeFileSync(path.join(repo,'out.txt'),'NEVER_SEND_TWICE');
 const v=verify(input,opts);
 assert.ok(v.ok);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const dir=path.join(home,'proof'),file=path.join(dir,'manifest.json');
 fs.mkdirSync(path.join(dir,'screenshots'),{recursive:true});
 const files=['reference','current'].map((role,i)=>{
  const name='screenshots/private-'+i+'.png';
  fs.writeFileSync(path.join(dir,name),png);
  return {path:name,role,pair:1,viewport:[1,1],scene:'transition',ac:'AC2',sha256:sha(png)};
 });
 const save=(extra={})=>{
  fs.writeFileSync(file,JSON.stringify({verification_id:v.verification_id,reviewer:'claude',sanitized:true,files,...extra}));
  return sha(fs.readFileSync(file));
 };
 if(extend!==null)recordEvidence(input,{...opts,record:{type:'delegation',by:'lead',agent_id:'fixture',integration:'checked',observation:'ok'}});
 recordEvidence(input,{...opts,record:{type:'visual',by:'lead',ac:'AC2',decision:'confirmed',observation:'ok',
  file:path.join(dir,files[1].path),viewport:[1,1],inputs:['open'],scene:'transition',build:'one'}});
 const args=reviewInputFromTask('one',{env});
 let calls=0;
 const run=extra=>review({...args,evidenceFile:file,...extra},{env,invoke:(_,req)=>{
  calls++;
  assert.ok(!req.prompt.includes('private-'));
  const parsed=JSON.parse(req.prompt);
  assert.equal(parsed.review_evidence.frames.length,2);
  assert.equal(req.options.claudeFrames[1].label,'frame-2 P1 current transition 1x1 AC2');
  if(calls===2){
   assert.equal(parsed.files,undefined);
   assert.ok(!req.prompt.includes('NEVER_SEND_TWICE'));
   assert.equal(parsed.review_evidence.frames[0].role,'adopted');
  }
  return {result:{summary:'ok',confidence:'high',verdict:calls===1?'decision':'pass',
   blocking_criteria:calls===1?[{criterion:'AC2',category:'EVIDENCE_MISSING',pair:1,description:'need comparison'}]:[],findings:[]}};
 }});
 if(extend)reviewAttempt(args.taskState,home,env,reserve=>{reserve();});
 const first=run({evidenceApproval:save()});
 const original=fs.readFileSync(first.file,'utf8');
 const held=finish(input,opts);
 assert.equal(held.status,'BLOCKED',JSON.stringify(held));
 const parent=held.supplement.parent;
 files[0].role='adopted';
 const evidenceApproval=save({supplement_of:parent});
 const budget=(command,id)=>supplementBudget(command,'one',parent,id,env);
 const dirCalls=callDirectory(args.taskState,home);
 const receipt=n=>fs.readFileSync(path.join(dirCalls,String(n)),'utf8');
 const history=extend?[receipt(1),receipt(2)]:[];
 if(extend){
  assert.equal(held.supplement.card_remaining,0);
  assert.throws(()=>run({parent,evidenceApproval}),/BUDGET_EXHAUSTED/);
  const request=budget('budget-request');
  assert.equal(request.request.extra,1);
  assert.equal(request.transfer_approved,false);
  assert.throws(()=>budget('budget-approve','bad'),/BUDGET_MISMATCH/);
  assert.throws(()=>supplementBudget('budget-approve','one','a'.repeat(64),request.id,env),/PARENT_MISMATCH/);
  assert.equal(budget('budget-status').card_remaining,0);
  const approved=budget('budget-approve',request.id);
  assert.equal(approved.card_remaining,1);
  assert.equal(approved.transfer_approved,false);
  assert.throws(()=>budget('budget-approve',request.id),/ALREADY_APPROVED/);
  assert.throws(()=>reserveStudioCall(args.taskState,home,env,'review'),/BUDGET_EXHAUSTED/);
  assert.deepEqual(readState('one',env),args.taskState);
  assert.deepEqual([receipt(1),receipt(2)],history);
  assert.equal(finish(input,opts).supplement.card_remaining,1);
  assert.equal(run({parent,preflight:true}).card_remaining,1);
  assert.equal(calls,1);
 }else assert.throws(()=>budget('budget-request'),/EXTENSION_UNAVAILABLE/);
 assert.throws(()=>run({parent}),/APPROVAL_REQUIRED/);
 assert.throws(()=>run({parent,evidenceApproval:'bad'}),/APPROVAL_MISMATCH/);
 assert.equal(run({parent,preflight:true}).ready,false);
 assert.equal(run({parent,preflight:true,evidenceApproval}).ready,true);
 assert.equal(calls,1);
 const proof=run({parent,preflight:true,evidenceApproval}).approval_certificate;
 assert.deepEqual(proof.scope.files,[]);
 assert.deepEqual(proof.scope.checks,[]);
 assert.equal(proof.scope.attachments.length,2);
 assert.equal(proof.authority.attachment_basis,'explicit_manifest');
 assert.equal(run({parent,preflight:true}).approval_certificate,undefined);
 const second=run({parent,evidenceApproval,certificateId:proof.id});
 assert.equal(second.report.kind,'review-supplement');
 if(extend){
  const status=budget('budget-status');
  assert.equal(status.card_remaining,0);
  assert.equal(status.card_spent,3);
  assert.equal(second.report.budget_approval,status.approval);
  assert.equal(JSON.parse(receipt(3)).grant,status.approval);
  assert.equal(JSON.parse(receipt(3)).manifest_sha256,evidenceApproval);
  assert.equal(finish(input,opts).supplement.card_remaining,0);
  assert.deepEqual([receipt(1),receipt(2)],history);
  assert.throws(()=>budget('budget-request'),/ALREADY_APPROVED/);
 }
 assert.equal(fs.readFileSync(first.file,'utf8'),original);
 assert.equal(finish(input,opts).status,'DONE');
 assert.throws(()=>run({parent,evidenceApproval}),/BUDGET_EXHAUSTED|ALREADY_DISPATCHED/);
 assert.equal(calls,2);
 assert.equal(manage(p,'history').calls.length,2);
 fs.writeFileSync(second.file,JSON.stringify({...second.report,summary:'edited'}));
 assert.equal(finish(input,opts).status,'BLOCKED');
});

test('M18.3 approval binds verification, grant, model and exact prior receipts',t=>{
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-topup-')));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const state={task_id:'one',repo:'fixture',started_at:'epoch',plan:{execution:{budget:{calls:2}}},contract:{plan_sha256:'plan'},verify:{id:'v',base:'base'}};
 const scope={...claude,parent:'original',needs:[{ac:'AC3'}]};
 const file=path.join(dir,'1');
 fs.writeFileSync(file,JSON.stringify({status:'failed'}));
 fs.writeFileSync(path.join(dir,'2'),JSON.stringify({status:'completed'}));
 const read=()=>cardBudget(state,dir,'grant',scope);
 const initial=read();
 approveCardBudget(dir,initial,initial.id);
 assert.equal(read().card_remaining,1);
 assert.throws(()=>approveCardBudget(dir,initial,initial.id),/ALREADY_APPROVED/);
 for(const changed of [
  cardBudget({...state,verify:{...state.verify,id:'different'}},dir,'grant',scope),
  cardBudget(state,dir,'new-grant',scope),
  cardBudget(state,dir,'grant',{...scope,model:'other'})
 ]){
  assert.equal(changed.card_remaining,0);
  assert.equal(changed.conflict,true);
 }
 fs.writeFileSync(file,JSON.stringify({status:'completed'}));
 assert.equal(read().card_remaining,0);
 fs.unlinkSync(file);
 assert.throws(read,/INVALID_CARD_HISTORY/);
});

function reviewCli(t,human=false){
 const {home,repo,input,env,p,enable}=fixture(t);
 const grant=enable();
 const file=path.join(home,'task.json'),bin=path.join(home,'mock.cjs'),marker=path.join(home,'dispatch.log');
 if(human){
  input.success_criteria.push('AC2: user confirms');
  input.execution.evidence={AC2:['human']};
 }
 fs.writeFileSync(file,JSON.stringify(input));
 fs.writeFileSync(bin,`const args=process.argv;
 if(args.includes('--help'))console.log('--model --output-format --json-schema --session-id --safe-mode --tools --allowedTools --disallowedTools --permission-mode');
 else if(args.includes('--version'))console.log('2.1.357');
 else {
  require('fs').appendFileSync(${JSON.stringify(marker)},require('fs').readFileSync(0,'utf8')+'\\n');
  console.log(JSON.stringify({type:'result',subtype:'success',session_id:args[args.indexOf('--session-id')+1],
   structured_output:{summary:'ok',verdict:'pass',confidence:'high',blocking_criteria:[],findings:[]}}));
 }`);
 Object.assign(env,{CODEX_THREAD_ID:'019abcde-1234-7000-8000-000000000012',HFGS_CLAUDE_BIN:bin,HFGS_HOST_MODEL:'gpt-6.1-sol'});
 const run=(script,...args)=>execFileSync(process.execPath,[path.join(STUDIO_ROOT,'scripts',script+'.mjs'),...args],
  {cwd:repo,env,encoding:'utf8',stdio:'pipe'});
 return {home,repo,env,input,file,marker,p,grant,run};
}

test('S24 local-only releases no private inputs, prepare pins evidence and send consumes one call',t=>{
 const {home,repo,file,marker,p,run}=reviewCli(t,true);
 run('task','start',file,'--json');
 fs.writeFileSync(path.join(repo,'out.txt'),'PRIVATE_SOURCE_CONTENT');
 const v=JSON.parse(run('task','verify',file,'--local-only','--json'));
 assert.equal(v.project_review.status,'LOCAL_ONLY');
 const proof=path.join(home,'human.json');
 fs.writeFileSync(proof,JSON.stringify({ac:'AC2',by:'user',type:'human',decision:'confirmed',observation:'private approval'}));
 const note=JSON.parse(run('task','evidence',file,'--local-only','--record',proof));
 assert.equal(note.verification_id,v.verification_id);
 assert.equal(note.project_review.status,'LOCAL_ONLY');
 assert.throws(()=>run('task','finish',file),e=>!JSON.parse(e.stdout).done);
 const ready=JSON.parse(run('consult','prepare','--task','one'));
 assert.equal(ready.approval_certificate.verification_id,v.verification_id);
 assert.equal(manage(p,'history').calls.length,0);
 assert.equal(fs.existsSync(marker),false);
 fs.writeFileSync(path.join(repo,'out.txt'),'changed');
 assert.throws(()=>run('consult',...ready.resume_args),/VERIFICATION_CHANGED/);
 assert.equal(manage(p,'history').calls.length,0);
 fs.writeFileSync(path.join(repo,'out.txt'),'PRIVATE_SOURCE_CONTENT');
 const result=JSON.parse(run('consult',...ready.resume_args));
 assert.equal(result.status,'REVIEWED');
 assert.equal(manage(p,'history').calls.length,1);
 assert.equal(JSON.parse(run('task','finish',file)).done,true);
 assert.throws(()=>run('consult',...ready.resume_args));
 assert.equal(manage(p,'history').calls.length,1);
});

test('M19.6 Codex prepares a local certificate before launch and binds a single auto-review',t=>{
 const {home,repo,file,marker,p,grant,run}=reviewCli(t);
 run('task','start',file,'--json');
 fs.writeFileSync(path.join(repo,'out.txt'),'PRIVATE_SOURCE_CONTENT');
 const ready=JSON.parse(run('task','verify',file,'--json')).project_review;
 assert.equal(ready.status,'AWAITING_HOST_REVIEW',JSON.stringify(ready));
 const {approval_certificate:c,resume_args:args}=ready;
 assert.equal(c.recipient.model,claude.model);
 assert.equal(c.authority.id,grant.id);
 assert.equal(c.authority.recorded_at,manage(p,'history').events[0].at);
 assert.equal(c.scope.workspace_access,false);
 assert.equal(c.scope.files[0].verified_sha256,sha('PRIVATE_SOURCE_CONTENT'));
 assert.equal(c.budget.remaining.task,3);
 assert.ok(c.justification.includes(sha('PRIVATE_SOURCE_CONTENT')));
 assert.ok(!JSON.stringify(c).includes('PRIVATE_SOURCE_CONTENT')&&!JSON.stringify(c).includes(home));
 assert.equal(manage(p,'history').calls.length,0);
 assert.equal(fs.existsSync(marker),false);
 assert.throws(()=>run('consult',...args.slice(0,-1),'0'.repeat(64)),/CERTIFICATE_MISMATCH/);
 assert.equal(manage(p,'history').calls.length,0);
 assert.equal(fs.existsSync(marker),false);
 const sent=JSON.parse(run('consult',...args));
 assert.equal(sent.status,'REVIEWED');
 assert.equal(JSON.parse(fs.readFileSync(sent.file)).approval_certificate_id,c.id);
 assert.ok(!fs.readFileSync(marker,'utf8').includes(c.id));
 assert.equal(manage(p,'history').calls[0].certificate_id,c.id);
 assert.throws(()=>run('consult',...args),/ALREADY_COMPLETED|ALREADY_DISPATCHED/);
 assert.equal(manage(p,'history').calls.length,1);
});

test('M19.6 pins the budget snapshot, recipient, manifest, and live grant without claiming individual consent',t=>{
 const {home,repo,input,env,p,enable}=fixture(t);
 const grant=enable();
 const opts={repo,env};
 start(input,opts);
 fs.writeFileSync(path.join(repo,'out.txt'),'private implementation');
 const v=verify(input,opts);
 const file=path.join(home,'manifest.json'),metric=path.join(home,'browser-results.json');
 fs.writeFileSync(metric,'{"passed":3}');
 const manifest={verification_id:v.verification_id,reviewer:'claude',sanitized:true,
  files:[{path:'browser-results.json',sha256:sha(fs.readFileSync(metric))}]};
 fs.writeFileSync(file,JSON.stringify(manifest));
 const args=reviewInputFromTask('one',{env});
 const run=(extra={})=>review({...args,evidenceFile:file,...extra},{env,invoke:assert.fail});
 const preview=()=>run({preflight:true}).approval_certificate;
 const cert=preview();
 assert.equal(cert.authority.attachment_basis,'project_grant');
 assert.equal(cert.scope.attachments[0].sha256,manifest.files[0].sha256);
 assert.equal(cert.scope.checks.length,v.results.length+v.static_results.length);
 assert.deepEqual(preview(),cert);
 const send=()=>run({certificateId:cert.id});
 fs.appendFileSync(file,' ');
 assert.throws(send,/CERTIFICATE_MISMATCH/);
 fs.writeFileSync(file,JSON.stringify(manifest));
 fs.appendFileSync(metric,' ');
 assert.throws(send,/EVIDENCE_CHANGED/);
 fs.writeFileSync(metric,'{"passed":3}');
 assert.equal(manage(p,'history').calls.length,0);
 transfer(p,'host-hold',{certificate:cert});
 transfer(p,'host-answer',{certificate:cert,reply:'12345678-1111-4444-9999-123456789abc'});
 dispatch(grant,args.taskState,claude,null,{},false,()=>{}).finish('failed');
 assert.equal(run({preflight:true}).host_review.status,'HOST_REPLY_RECORDED');
 assert.throws(send,/CERTIFICATE_MISMATCH/);
 assert.equal(preview().budget.remaining.task,2);
 const fresh=preview();
 assert.throws(()=>run({certificateId:fresh.id,reviewer:'codex'}),/NOT_APPROVED|계열|MISMATCH/);
 manage(p,'revoke',{id:grant.id});
 assert.throws(send,/REVOKED|INVALID_REVIEW_CERTIFICATE/);
 assert.equal(manage(p,'history').calls.length,1);
});

test('M19.7 recurring consent pins the active grant, expiry, reply and original limits',t=>{
 const {home,repo,p,enable}=fixture(t);
 const grant=enable();
 const expires='until-revoked',reply='12345678-1111-4444-9999-123456789abc';
 const plan=transfer(p,'consent-plan',{expires});
 assert.equal(plan.grant_id,grant.id);
 assert.equal(currentGrant(home,repo).transfer_consent,undefined);
 assert.throws(()=>transfer(p,'consent-plan',{expires:'2000-01-01T00:00:00.000Z'}),/EXPIRED/);
 const opts={expires,reply,id:plan.scope_sha256};
 assert.throws(()=>transfer(p,'consent',{...opts,reply:'free text'}),/REFERENCE_REQUIRED/);
 assert.throws(()=>transfer(p,'consent',{...opts,expires:'2099-01-01T00:00:00.000Z'}),/SCOPE_MISMATCH/);
 const receipt=transfer(p,'consent',opts);
 assert.deepEqual(transfer(p,'consent',opts),receipt);
 assert.deepEqual(currentGrant(home,repo).transfer_consent,receipt);
 assert.equal(manage(p,'history').consents.length,1);
 assert.throws(()=>available(grant,{task_id:'one'},claude),/CONSENT_CHANGED/);
 manage(p,'revoke',{id:grant.id});
 assert.equal(manage(p,'status').transfer_consent,null);
 assert.throws(()=>available({...grant,transfer_consent:receipt},{task_id:'one'},claude),/REVOKED/);
 const next=enable({...spec,screenshots:false});
 assert.equal(next.transfer_consent,undefined);
 assert.throws(()=>transfer(p,'consent',opts),/SCOPE_MISMATCH/);
 assert.ok(!transfer(p,'consent-plan',{expires}).categories.includes('sanitized_screenshots'));
});

test('M19.7 Codex repeated prepare across processes holds one rejected request until a distinct user reply',t=>{
 const {home,repo,input,env,p,enable}=fixture(t);
 enable();
 const file=path.join(home,'task.json'),prepared=path.join(home,'prepared.json');
 fs.writeFileSync(file,JSON.stringify(input));
 Object.assign(env,{CODEX_THREAD_ID:'019abcde-1234-7000-8000-000000000012',HFGS_HOST_MODEL:'gpt-6.1-sol'});
 const run=(script,...args)=>JSON.parse(execFileSync(process.execPath,[path.join(STUDIO_ROOT,'scripts',script+'.mjs'),...args],
  {cwd:repo,env,encoding:'utf8',stdio:'pipe'}));
 const policy=(...args)=>run('review-policy',...args);
 const ref='12345678-1111-4444-9999-123456789abc';
 const expiry='until-revoked';
 const plan=policy('consent-plan',expiry);
 policy('consent',expiry,plan.scope_sha256,ref);
 run('task','start',file,'--json');
 fs.writeFileSync(path.join(repo,'out.txt'),'PRIVATE_SOURCE_CONTENT');
 const first=run('task','verify',file,'--json').project_review;
 assert.equal(first.status,'AWAITING_HOST_REVIEW');
 const c=first.approval_certificate;
 assert.ok(c.justification.includes(ref)&&c.justification.includes(plan.scope_sha256));
 assert.ok(c.authority.matched_categories.includes('private_source_and_patches'));
 assert.ok(!c.justification.includes('PRIVATE_SOURCE_CONTENT'));
 const args=first.resume_args;
 const prepare=()=>run('consult',...args.slice(0,-2));
 fs.writeFileSync(prepared,JSON.stringify(first));
 const prompts=Array.from({length:3},()=>policy('host-hold',prepared));
 assert.deepEqual(prompts.map(r=>r.ask_user),[true,false,false]);
 assert.equal(prompts[0].status,'HOST_CONSENT_REQUIRED');
 for(let i=0;i<2;i++){
  const held=prepare();
  assert.equal(held.status,'HOST_CONSENT_REQUIRED');
  assert.equal(held.resume_args,undefined);
 }
 assert.throws(()=>run('consult',...args),/HOST_CONSENT_REQUIRED/);
 assert.equal(policy('history').host_requests.length,1);
 assert.throws(()=>policy('host-answer',prepared,ref),/HOST_REPLY_MISMATCH/);
 const answer='12345678-1111-4444-9999-123456789abd';
 fs.writeFileSync(prepared,JSON.stringify(first).replace(c.recipient.model,'other'));
 assert.throws(()=>policy('host-answer',prepared,answer),/INVALID_REVIEW_CERTIFICATE/);
 fs.writeFileSync(prepared,JSON.stringify(first));
 policy('host-answer',prepared,answer);
 const resumed=prepare();
 assert.deepEqual(resumed.resume_args,args);
 assert.equal(resumed.host_review.reply_ref,answer);
 assert.equal(resumed.approval_certificate.id,c.id);
 assert.equal(policy('host-hold',prepared).status,'HOST_REJECTED');
 assert.equal(prepare().status,'HOST_REJECTED');
 assert.throws(()=>run('consult',...args),/HOST_REJECTED/);
 // A new revision gets the standing scope, never the old one-shot reply.
 env.CODEX_THREAD_ID='019abcde-1234-7000-8000-000000000013';
 fs.writeFileSync(path.join(repo,'out.txt'),'SECOND_PRIVATE_VERSION');
 const next=run('task','verify',file,'--json').project_review;
 assert.equal(next.status,'AWAITING_HOST_REVIEW');
 assert.notEqual(next.approval_certificate.id,c.id);
 assert.equal(next.approval_certificate.authority.transfer_consent.scope_sha256,plan.scope_sha256);
 assert.equal(next.host_review,undefined);
 assert.ok(!next.approval_certificate.justification.includes(answer));
 assert.equal(policy('history').consents.length,1);
 assert.equal(manage(p,'history').calls.length,0);
});

test('S14 discarded, malformed and unsaved responses consume calls without completing a review',t=>{
 const {repo,env,input,p,enable,home}=fixture(t);
 enable({...spec,per_task:5});
 const opts={repo,env,host:'codex'},file=path.join(repo,'out.txt');
 start(input,opts);fs.writeFileSync(file,'working');
 assert.ok(verify(input,opts).ok);
 const args={...reviewInputFromTask('one',{env}),automatic:true};
 const ok={summary:'ok',confidence:'high',verdict:'pass',blocking_criteria:[],findings:[]};
 const run=(invoke,dir)=>review(args,{env,invoke,dir});
 const status=()=>manage(p,'history').calls.map(c=>c.status);
 assert.throws(()=>run(()=>{fs.writeFileSync(file,'other');return {result:ok};}),/저장소가 바뀜/);
 fs.writeFileSync(file,'working');
 assert.deepEqual(status(),['failed']);
 const occupied=path.join(home,'output');
 assert.throws(()=>run(()=>{fs.writeFileSync(occupied,'keep');return {result:ok};},occupied),/EEXIST|REVIEW_REPORT/);
 assert.equal(fs.readFileSync(occupied,'utf8'),'keep');
 assert.deepEqual(status(),['failed','failed']);
 assert.throws(()=>run(()=>({result:{...ok,findings:[{severity:'major',disposition:'dismissed'}]}})),/INVALID_REVIEW_RESULT/);
 assert.deepEqual(status(),['failed','failed','failed']);
 assert.equal(finish(input,opts).done,false);
 assert.equal(run(()=>({result:ok})).report.verdict,'pass');
 assert.deepEqual(status(),['failed','failed','failed','completed']);
 assert.equal(finish(input,opts).status,'DONE');
});

test('S41 delegated context PNG is held before start and old bundles give an actionable reason',t=>{
 const {repo,env,input,enable,git}=fixture(t);
 const name='context.PNG';
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 fs.writeFileSync(path.join(repo,name),png);
 git('add',name);git('-c','user.name=Test','-c','user.email=t@example.invalid','commit','-qm','context');
 input.review_context=[name];
 enable();
 assert.throws(()=>start(input,{repo,env,host:'codex'}),/REVIEW_CONTEXT_PNG_UNSUPPORTED/);
 assert.equal(readState(input.task_id,env,repo),null);
 const args={repo,git:assert.fail,changed:[],untracked:[],required:[],reviewContext:[name],
  contextHashes:{[name]:sha(png)},criteria:[],checks:[]};
 const local=buildReviewBundle({...args,delegated:{requireAdoption:false,hashes:{}}});
 assert.equal(bundleSummary(local).binary_metadata,1);
 assert.equal(bundleSummary(local).read_only_files,1);
 assert.doesNotMatch(JSON.stringify(local),/iVBOR/);
 const bundle=buildReviewBundle({...args,delegated:{requireAdoption:true}});
 const summary=bundleSummary(bundle);
 assert.equal(summary.bundle_ready,false);
 assert.equal(summary.excluded_counts['png-read-only-context'],1);
 assert.doesNotMatch(summary.next_actions.join(' '),/bind-png/);
});
