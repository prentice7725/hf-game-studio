import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {review,dispose} from '../scripts/consult.mjs';
import {verificationIdentity} from '../scripts/task.mjs';
import {approvedEvidence} from '../scripts/lib/review-evidence.mjs';
import {decision,planContract} from '../scripts/lib/execution.mjs';
import {receipt,reusable,checkContext,reviewAttempt,usage,limitReason,completionPolicy} from '../scripts/lib/review-cycle.mjs';
import {invoke,probeTimeout} from '../scripts/lib/cli.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
function fixture(t){
 const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-cycle-')));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const repo=path.join(home,'repo');
 fs.mkdirSync(repo);
 fs.writeFileSync(path.join(repo,'main.js'),'done');
 const head='a'.repeat(40),git=(_,args)=>{
  if(args.includes('--porcelain=v2'))return '# branch.oid '+head+'\0# branch.head main\0? main.js\0';
  if(args[0]==='ls-files')return 'main.js\0';
  return args[0]==='rev-parse'?head:'';
 };
 const commands=['node --version'];
 const plan={criteria_files:[],static_commands:[],acceptance_commands:commands,execution:{review:'cross_family',mode:'SOLO',evidence:{}}};
 const state={repo,head,started_at:new Date().toISOString(),task_id:'one',host:'codex',host_model:'gpt-6',dirty_before:{},plan,contract:{plan_sha256:planContract(plan)},
  verify:{base:head,at:new Date().toISOString(),ok:true,check_results:[{command:commands[0],exit_code:0,output_tail:'passed'}],changed_hashes:{'main.js':'hash'}}};
 state.verify.id=verificationIdentity(repo,state,git);
 state.verify.receipt=receipt(state,checkContext(repo,{}));
 return {home,repo,state,git,commands};
}

test('review reuses a fresh receipt only for the same checks, inputs and verified checkout',t=>{
 const {home,repo,state,git,commands}=fixture(t);
 let calls=0;
 const input={taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: done'],author:'codex',host:'codex',authorModel:'gpt-6',reviewer:'claude'};
 const run=()=>review(input,{env:{},git,dir:home,spawn:()=>{calls++;return {status:0};},
  invoke:()=>({result:{verdict:'pass',summary:'ok',findings:[],blocking_criteria:[]}})});
 assert.equal(run().report.checks_reused,true);
 assert.equal(calls,0);
 assert.equal(reusable(state,commands,{NODE_ENV:'test'}),false);
 assert.equal(reusable(state,commands,{},Date.now()+3600001),false);
 assert.equal(reusable(state,['other'],{}),false);
 state.verify.check_results[0].output_tail='tampered';
 assert.equal(reusable(state,commands,{}),false);
 state.verify.check_results[0].output_tail='passed';
 fs.writeFileSync(path.join(repo,'package-lock.json'),'{}');
 assert.equal(run().report.checks_reused,false);
 assert.equal(calls,1);
 fs.writeFileSync(path.join(repo,'main.js'),'changed');
 assert.throws(run,/VERIFICATION_CHANGED/);
});

test('local setup failures cost nothing, dispatched failures and completions use separate counters',t=>{
 const {home,state,repo}=fixture(t);
 state.plan.execution={mode:'STUDIO',budget:{calls:2}};
 const adapter={auth:[],probe:()=>({executable:'fake',prefix_args:[]}),command:()=>({args:[]}),parse:()=>({result:{}})};
 const attempt=(changes,spawn)=>reviewAttempt(state,home,{},beforeDispatch=>invoke({...adapter,...changes},{repo,prompt:'ok',beforeDispatch,spawn}));
 const fail=()=>{throw Error('fixture');};
 for(const stage of ['probe','command'])assert.throws(()=>attempt({[stage]:fail},fail),/fixture/);
 assert.throws(()=>attempt({},()=>({error:{code:'ENOENT'}})));
 assert.equal(usage(state,home).spent,0);
 assert.throws(()=>attempt({},fail),/fixture/);
 attempt({},()=>({status:0}));
 assert.deepEqual(usage(state,home),{spent:2,review_attempts:2,review_failures:1,reviews:1});
 assert.throws(()=>attempt({},fail),/BUDGET_EXHAUSTED/);
 assert.equal(probeTimeout({HFGS_PROBE_TIMEOUT_SECONDS:'60'}),60000);
 assert.throws(()=>probeTimeout({HFGS_PROBE_TIMEOUT_SECONDS:'61'}));
});

test('serious findings require action or grounded dismissal, minor needs triage, nit is deferred',t=>{
 const {state}=fixture(t);
 const report={kind:'review',verdict:'pass',findings:['major','minor','nit'].map((severity,i)=>({id:'F'+i,severity}))};
 const finish=()=>decision(state,{current:true,review:report});
 assert.throws(()=>dispose(report,['F0=noted']),/REVIEW_REQUIRED/);
 assert.equal(finish().done,false);
 dispose(report,['F0=dismissed:reproduced correct result']);
 assert.equal(finish().done,false);
 dispose(report,['F1=noted']);
 assert.equal(finish().done,true);
 assert.deepEqual(finish().backlog.map(f=>f.id),['F1','F2']);
});

test('review evidence pins recipient, manifest, files and verification; free text is rejected',t=>{
 const {state,home,repo,git,commands}=fixture(t);
 const dir=path.join(home,'screenshots');fs.mkdirSync(dir);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 fs.writeFileSync(path.join(dir,'one.png'),png);
 const file=path.join(home,'manifest.json'),metrics=path.join(home,'performance.json');
 const write=value=>{
  fs.writeFileSync(metrics,JSON.stringify(value));
  fs.writeFileSync(file,JSON.stringify({verification_id:state.verify.id,sanitized:true,reviewer:'gemini-api',
   files:[{path:'screenshots/one.png',sha256:sha(png)},{path:'performance.json',sha256:sha(fs.readFileSync(metrics))}]}));
  return sha(fs.readFileSync(file));
 };
 const options={},hash=write({fps:60});
 const send=(approval=hash,who='gemini-api')=>approvedEvidence(file,approval,state,who,options,{});
 assert.equal(send().metrics[0].values.fps,60);
 assert.equal(options.media.length,1);
 const result=review({taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: game'],
  author:'codex',host:'codex',authorModel:'gpt-6',reviewer:'gemini-api',model:'gemini-test',
  evidenceFile:file,evidenceApproval:hash},{env:{},git,dir:home,spawn:assert.fail,invoke:(_,{prompt,options})=>{
   assert.equal(JSON.parse(prompt).review_evidence.metrics[0].values.fps,60);
   assert.equal(options.approvedInputs.files[0].sha256,sha(png));
   assert.equal(prompt.includes(home),false);
   return {result:{verdict:'pass',summary:'ok',findings:[],blocking_criteria:[]}};
  }});
 assert.equal(result.report.review_evidence.manifest_sha256,hash);
 assert.throws(()=>send('fake'),/MISMATCH/);
 assert.throws(()=>send(hash,'claude'),/MISMATCH/);
 fs.appendFileSync(metrics,' ');
 assert.throws(()=>send(),/CHANGED/);
 assert.throws(()=>send(write({text:'private'})),/UNSAFE/);
 state.verify.id='new';
 assert.throws(()=>send(),/MISMATCH/);
});

test('completion policy never expands scope and checkpoints at explicit limits',()=>{
 const state={started_at:new Date(0).toISOString(),campaign:{completionPolicy:completionPolicy({})}};
 assert.equal(limitReason(state,{review_attempts:2},0),null);
 assert.equal(limitReason(state,{review_attempts:3},0),'REVIEW_ROUND_LIMIT');
 assert.equal(limitReason(state,{review_attempts:0},7200000),'PHASE_TIME_LIMIT');
 assert.throws(()=>completionPolicy({autoExpandScope:true}));
 assert.throws(()=>completionPolicy({maxReviewRounds:0}));
});

test('nested project installation changes invalidate the receipt without walking installed packages',t=>{
 const {state,repo,commands}=fixture(t);
 const modules=path.join(repo,'prototype','node_modules');
 fs.mkdirSync(path.join(modules,'dependency'),{recursive:true});
 const marker=path.join(modules,'.package-lock.json');
 const cached=()=>reusable(state,commands,{});
 const verify=()=>{state.verify.receipt=receipt(state,checkContext(repo,{}));};
 fs.writeFileSync(marker,'{}');
 assert.equal(cached(),false);
 verify();
 fs.writeFileSync(path.join(modules,'dependency','package.json'),'{}');
 assert.equal(cached(),true);
 fs.writeFileSync(marker,'{"rev":2}');
 assert.equal(cached(),false);
 verify();
 fs.unlinkSync(marker);
 assert.equal(cached(),false);
 verify();
 fs.mkdirSync(path.join(repo,'packages','ui'),{recursive:true});
 fs.writeFileSync(path.join(repo,'packages','ui','pnpm-lock.yaml'),'lockfileVersion: 9');
 assert.equal(cached(),false);
});

test('Claude review sends only approved frame bytes on stdin and validates the streamed result',t=>{
 const {state,home,repo,git,commands}=fixture(t);
 const dir=path.join(home,'screenshots');fs.mkdirSync(dir);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const image=path.join(dir,'desk.png');
 fs.writeFileSync(image,png);
 const file=path.join(home,'manifest.json');
 fs.writeFileSync(file,JSON.stringify({verification_id:state.verify.id,reviewer:'claude',sanitized:true,
  files:[{path:'screenshots/desk.png',sha256:sha(png)}]}));
 const input={taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: desk'],author:'codex',
  host:'codex',authorModel:'gpt-6',reviewer:'claude',evidenceFile:file,evidenceApproval:sha(fs.readFileSync(file))};
 const {report}=review(input,{git,env:{},dir:home,spawn:assert.fail,invoke:(adapter,req)=>{
  fs.writeFileSync(image,'changed after approval');
  const request=adapter.command(req);
  assert.ok(request.args.includes('--no-session-persistence'));
  assert.ok(request.args.includes('--safe-mode'));
  assert.ok(!request.args.join(' ').includes(png.toString('base64')));
  const {message,session_id}=JSON.parse(request.stdin);
  assert.equal(session_id,request.session);
  assert.equal(message.content[1].source.data,png.toString('base64'));
  assert.equal(message.content.at(-1).text,req.prompt);
  const result={type:'result',subtype:'success',session_id,structured_output:{verdict:'pass',findings:[],blocking_criteria:[]}};
  const stream='{"type":"system"}\n'+JSON.stringify(result)+'\n';
  assert.throws(()=>adapter.parse(stream,{...request,session:'wrong'}),/세션/);
  assert.throws(()=>adapter.parse(JSON.stringify({...result,permission_denials:[{tool_name:'Write'}]}),request),/허용/);
  return adapter.parse(stream,request);
 }});
 assert.equal(report.review_evidence.frames[0].sha256,sha(png));
 assert.ok(!JSON.stringify(report).includes(png.toString('base64')));
 assert.throws(()=>review(input,{git,env:{},dir:home,invoke:assert.fail}),/EVIDENCE_CHANGED/);
});

test('preflight separates local decisions from approved images and blocks incomplete review before dispatch',t=>{
 const {state,home,repo,git,commands}=fixture(t);
 state.plan.execution.evidence={AC1:['visual','human']};
 state.verify.check_results[0].output_tail='PRIVATE '+home;
 state.contract.plan_sha256=planContract(state.plan);
 state.verify.id=verificationIdentity(repo,state,git);
 state.verify.receipt=receipt(state,checkContext(repo,{}));
 const dir=path.join(home,'screenshots');fs.mkdirSync(dir);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const image=path.join(dir,'one.png'),file=path.join(home,'manifest.json');
 fs.writeFileSync(image,png);
 fs.writeFileSync(file,JSON.stringify({verification_id:state.verify.id,sanitized:true,reviewer:'claude',
  files:[{path:'screenshots/one.png',sha256:sha(png)}]}));
 const input={taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: game'],
  author:'codex',host:'codex',authorModel:'gpt-6',reviewer:'claude'};
 const run=extra=>review({...input,...extra},{env:{},git,dir:home,spawn:assert.fail,invoke:assert.fail});
 const preview=()=>run({preflight:true,evidenceFile:file});
 const first=preview();
 assert.equal(first.ready,false);
 assert.equal(first.external.bytes,png.length);
 assert.equal(first.external.files,1);
 assert.equal(first.external.manifest_sha256,sha(fs.readFileSync(file)));
 const approved={evidenceFile:file,evidenceApproval:first.external.manifest_sha256};
 assert.throws(()=>run(approved),/human missing/);
 const row={verification_id:state.verify.id,ac:'AC1',decision:'confirmed',observation:'PRIVATE'};
 state.observations=[{...row,by:'user',type:'human'},{...row,by:'lead',type:'visual',file:image,sha256:sha(png)}];
 assert.deepEqual(preview().missing,['TRANSFER_APPROVAL_REQUIRED']);
 assert.throws(()=>run({}),/matching PNG/);
 assert.throws(()=>run({evidenceFile:file}),/APPROVAL_REQUIRED/);
 const ready=run({...approved,preflight:true});
 assert.ok(ready.ready);
 assert.ok(!JSON.stringify(ready).includes(home)&&!JSON.stringify(ready).includes('PRIVATE'));
 review({...input,...approved},{env:{},git,dir:home,spawn:assert.fail,invoke:(_,{prompt})=>{
  assert.ok(!prompt.includes('PRIVATE'));
  assert.deepEqual(JSON.parse(prompt).controller_checks,[{check:1,exit_code:0}]);
  return {result:{verdict:'pass',summary:'ok',findings:[],blocking_criteria:[]}};
 }});
 fs.appendFileSync(image,'changed');
 assert.throws(()=>run(approved),/EVIDENCE_CHANGED/);
});
