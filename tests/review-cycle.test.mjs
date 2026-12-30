import {redactText} from '../scripts/lib/redaction.mjs';
import {displayCheck} from '../scripts/lib/checks.mjs';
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
 const env={HFGS_HOME:home}; // Keep mock repositories independent of real project grants.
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
  verify:{base:head,at:new Date().toISOString(),ok:true,check_results:[{command:commands[0],exit_code:0,output_tail:'passed'}],changed_hashes:{'main.js':'a4c3ed04a95a3da14a9d235c83d868bed7c0f45cf7f3faa751ee8f50598d2211'}}};
 state.verify.id=verificationIdentity(repo,state,git);
 state.verify.receipt=receipt(state,checkContext(repo,env));
 return {env,home,repo,state,git,commands};
}

test('review reuses a fresh receipt only for the same checks, inputs and verified checkout',t=>{
 const {env,home,repo,state,git,commands}=fixture(t);
 let calls=0;
 const input={taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: done'],author:'codex',host:'codex',authorModel:'gpt-6',reviewer:'claude'};
 const run=()=>review(input,{env,git,dir:home,spawn:()=>{calls++;return {status:0};},
  invoke:()=>({result:{verdict:'pass',summary:'ok',confidence:'high',findings:[],blocking_criteria:[]}})});
 assert.equal(run().report.checks_reused,true);
 assert.equal(calls,0);
 assert.equal(reusable(state,commands,{...env,NODE_ENV:'test'}),false);
 assert.equal(reusable(state,commands,env,Date.now()+3600001),false);
 assert.equal(reusable(state,['other'],env),false);
 state.verify.check_results[0].output_tail='tampered';
 assert.equal(reusable(state,commands,env),false);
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
 const {env,state,home,repo,git,commands}=fixture(t);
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
  evidenceFile:file,evidenceApproval:hash},{env,git,dir:home,spawn:assert.fail,invoke:(_,{prompt,options})=>{
   assert.equal(JSON.parse(prompt).review_evidence.metrics[0].values.fps,60);
   assert.equal(options.approvedInputs.files[0].sha256,sha(png));
   assert.equal(prompt.includes(home),false);
   return {result:{verdict:'pass',summary:'ok',confidence:'high',findings:[],blocking_criteria:[]}};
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
 const {env,state,repo,commands}=fixture(t);
 const modules=path.join(repo,'prototype','node_modules');
 fs.mkdirSync(path.join(modules,'dependency'),{recursive:true});
 const marker=path.join(modules,'.package-lock.json');
 const cached=()=>reusable(state,commands,env);
 const verify=()=>{state.verify.receipt=receipt(state,checkContext(repo,env));};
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
 const {env,state,home,repo,git,commands}=fixture(t);
 const dir=path.join(home,'screenshots');fs.mkdirSync(dir);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const image=path.join(dir,'desk.png');
 fs.writeFileSync(image,png);
 const file=path.join(home,'manifest.json');
 fs.writeFileSync(file,JSON.stringify({verification_id:state.verify.id,reviewer:'claude',sanitized:true,
  files:[{path:'screenshots/desk.png',sha256:sha(png)}]}));
 const input={taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: desk'],author:'codex',
  host:'codex',authorModel:'gpt-6',reviewer:'claude',evidenceFile:file,evidenceApproval:sha(fs.readFileSync(file))};
 const {report}=review(input,{git,env,dir:home,spawn:assert.fail,invoke:(adapter,req)=>{
  fs.writeFileSync(image,'changed after approval');
  const request=adapter.command(req);
  assert.ok(request.args.includes('--no-session-persistence'));
  assert.ok(request.args.includes('--safe-mode'));
  assert.ok(!request.args.join(' ').includes(png.toString('base64')));
  const {message,session_id}=JSON.parse(request.stdin);
  assert.equal(session_id,request.session);
  assert.equal(message.content[1].source.data,png.toString('base64'));
  assert.equal(message.content.at(-1).text,req.prompt);
  const result={type:'result',subtype:'success',session_id,structured_output:{verdict:'pass',summary:'ok',confidence:'high',findings:[],blocking_criteria:[]}};
  const stream='{"type":"system"}\n'+JSON.stringify(result)+'\n';
  assert.throws(()=>adapter.parse(stream,{...request,session:'wrong'}),/세션/);
  assert.throws(()=>adapter.parse(JSON.stringify({...result,permission_denials:[{tool_name:'Write'}]}),request),/허용/);
  return adapter.parse(stream,request);
 }});
 assert.equal(report.review_evidence.frames[0].sha256,sha(png));
 assert.ok(!JSON.stringify(report).includes(png.toString('base64')));
 assert.throws(()=>review(input,{git,env,dir:home,invoke:assert.fail}),/EVIDENCE_CHANGED/);
});

test('preflight separates local decisions from approved images and blocks incomplete review before dispatch',t=>{
 const {env,state,home,repo,git,commands}=fixture(t);
 state.plan.execution.evidence={AC1:['visual','human']};
 state.verify.check_results[0].output_tail='PRIVATE '+home;
 state.contract.plan_sha256=planContract(state.plan);
 state.verify.id=verificationIdentity(repo,state,git);
 state.verify.receipt=receipt(state,checkContext(repo,env));
 const dir=path.join(home,'screenshots');fs.mkdirSync(dir);
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const image=path.join(dir,'one.png'),file=path.join(home,'manifest.json');
 fs.writeFileSync(image,png);
 fs.writeFileSync(file,JSON.stringify({verification_id:state.verify.id,sanitized:true,reviewer:'claude',
  files:[{path:'screenshots/one.png',sha256:sha(png)}]}));
 const input={taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: game'],
  author:'codex',host:'codex',authorModel:'gpt-6',reviewer:'claude'};
 const run=extra=>review({...input,...extra},{env,git,dir:home,spawn:assert.fail,invoke:assert.fail});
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
 review({...input,...approved},{env,git,dir:home,spawn:assert.fail,invoke:(_,{prompt})=>{
  assert.ok(!prompt.includes('PRIVATE'));
  assert.deepEqual(JSON.parse(prompt).local_decisions,[{ac:'AC1',status:'confirmed'}]);
  assert.deepEqual(JSON.parse(prompt).controller_checks,[{check:1,type:'acceptance',criteria:[],label:'Acceptance check',command_sha256:sha('node --version'),exit_code:0}]);
  return {result:{verdict:'pass',summary:'ok',confidence:'high',findings:[],blocking_criteria:[]}};
 }});
 fs.appendFileSync(image,'changed');
 assert.throws(()=>run(approved),/EVIDENCE_CHANGED/);
});

test('Condotta M3.7.1a DECISION resolves only explicit human gates on the current verification',t=>{
 const {state}=fixture(t);
 const id=state.verify.id;
 state.plan.execution.evidence={AC3:['human']};
 const criteria=['AC1: tests','AC3: user signs off','AC4: user approves audio'];
 const legacy='AC3: 사용자가 720p·1080p 실제 게임 HUD 검증본을 확인했다는 증거가 없음. 사용자의 직접 확인이 필요함';
 const report={kind:'review',verification_id:id,criteria,verdict:'decision',blocking_criteria:[legacy],
  findings:[{id:'F1',severity:'minor'},{id:'F2',severity:'nit'}]};
 const finish=(changes={},records=[])=>decision(state,{current:true,records,review:{...report,...changes}});
 const record={verification_id:id,ac:'AC3',by:'user',type:'human',decision:'confirmed',observation:'approved HUD'};
 dispose(report,['F1=noted','F2=noted']);
 assert.equal(finish().status,'PENDING');
 assert.equal(finish({},[record]).status,'DONE');
 dispose(report,['AC3=confirmed:approved HUD']);
 const original=structuredClone(report);
 assert.equal(finish().status,'DONE');
 assert.equal(finish({findings:[]}).status,'DONE');
 assert.deepEqual(report,original);
 assert.equal(finish({confirmations:{},findings:[]}).status,'PENDING');
 assert.equal(finish({confirmations:{}},[{...record,verification_id:'old'}]).status,'PENDING');
 assert.equal(finish({verification_id:'old'}).done,false);
 for(const bad of [{by:'lead'},{note:' '},{verification_id:'old'}]){
  assert.equal(finish({confirmations:{AC3:{...report.confirmations.AC3,...bad}}}).done,false);
 }
 for(const bad of [{by:'lead'},{observation:' '},{decision:'pending'}]){
  assert.equal(finish({confirmations:{}},[{...record,...bad}]).done,false);
 }
 assert.equal(finish({},[{...record,decision:'rejected'}]).status,'FAILED');
 assert.equal(finish({confirmations:{AC3:{status:'rejected',by:'user',note:'no'}}},[record]).status,'FAILED');
 for(const blocking_criteria of [[legacy,'AC1'],['AC1: HUMAN_CONFIRMATION_REQUIRED'],['AC3: HUD crashes; user confirmation required'],
  [legacy+' HUD가 깨짐'],[legacy.replace('HUD','HUD 충돌 및')],['AC30'],['AC3: 사용자 승인 필요. 저장 실패'],[],['unknown']]){
  assert.equal(finish({blocking_criteria}).status,'FAILED',JSON.stringify(blocking_criteria));
 }
 assert.equal(finish({verdict:'redo'}).status,'FAILED');
 assert.equal(finish({verdict:'redo',blocking_criteria:[]}).status,'FAILED');
 assert.equal(finish({verdict:'pass',blocking_criteria:[]}).status,'DONE');
 assert.equal(finish({verdict:'pass'}).status,'FAILED');
 assert.equal(finish({findings:[{id:'F3',severity:'major'}]}).status,'FAILED');
 assert.equal(finish({blocking_criteria:['AC3']}).status,'DONE');
 state.plan.acceptance_map={AC3:['check']};
 assert.equal(finish({blocking_criteria:['AC3']}).status,'FAILED');
 state.plan.execution.evidence.AC3=['human','visual'];
 assert.equal(finish().done,false);
 state.plan.execution.evidence.AC3=['human'];
 state.plan.execution.evidence.AC4=['human'];
 const both={blocking_criteria:['AC3: HUMAN_CONFIRMATION_REQUIRED','AC4: HUMAN_CONFIRMATION_REQUIRED']};
 assert.deepEqual(finish(both).missing,[{type:'human',ac:'AC4',reason:'OBSERVATION_MISSING'}]);
 assert.equal(finish(both).status,'PENDING');
 dispose(report,['AC4=confirmed:approved audio']);
 assert.equal(finish(both).status,'DONE');
});

test('Condotta M4.3 DECISION requires both a current visual observation and explicit confirmation for the exact visual gate',t=>{
 const {state,home}=fixture(t);
 const id=state.verify.id,file=path.join(home,'swords.png');
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 fs.writeFileSync(file,png);
 state.plan.execution.evidence={AC3:['visual'],AC4:['human']};
 const visual={ac:'AC3',type:'visual',by:'lead',verification_id:id,decision:'confirmed',observation:'pose visible',
  build:'test',scene:'duel',inputs:['start'],viewport:[1,1],file,sha256:sha(png)};
 const human={ac:'AC4',type:'human',by:'user',verification_id:id,decision:'confirmed',observation:'approved'};
 const gate='AC3: HUMAN_CONFIRMATION_REQUIRED';
 const report={kind:'review',verification_id:id,verdict:'decision',blocking_criteria:[gate,'AC4: HUMAN_CONFIRMATION_REQUIRED'],
  criteria:['AC3: pose','AC4: approval'],findings:[{id:'F1',severity:'minor',disposition:'noted'}]};
 dispose(report,['AC3=confirmed:accepted pose','AC4=confirmed:approved']);
 const original=structuredClone(report);
 const check=(changes={},records=[visual,human])=>decision(state,{current:true,review:{...report,...changes},records});
 assert.equal(check().status,'DONE');
 const typed={review_format:2,blocking_criteria:['AC3','AC4'].map(criterion=>({criterion,category:'HUMAN_CONFIRMATION',pair:0,description:'verify'}))};
 assert.equal(check(typed).status,'DONE');
 assert.notEqual(check(typed,[human]).status,'DONE');
 assert.notEqual(check({...typed,confirmations:{AC4:report.confirmations.AC4}}).status,'DONE');
 assert.equal(check({},[{...visual,verification_id:'old',decision:'rejected'},visual,human]).status,'DONE');
 assert.deepEqual(report,original);
 const confirmation=report.confirmations.AC3;
 const confirm=fields=>({confirmations:{...report.confirmations,AC3:{...confirmation,...fields}}});
 assert.equal(check(confirm({verification_id:id})).status,'DONE');
 for(const bad of [{by:'lead'},{status:'rejected'},{note:' '},{verification_id:'other'}])
  assert.equal(check(confirm(bad)).status,'FAILED');
 for(const bad of [{verification_id:'old'},{ac:'AC4'},{by:'user'},{decision:'rejected'},{decision:'pending'},
   {sha256:'other'},{file:undefined},{observation:''},{viewport:[]}])
  assert.equal(check({},[{...visual,...bad},human]).status,'FAILED');
 assert.equal(check({},[human]).status,'FAILED');
 for(const change of [{verdict:'redo'},{verification_id:'old'},{confirmations:{AC4:confirmation}},
  {blocking_criteria:[gate,'AC3: clipping']},{blocking_criteria:[gate,'AC2: technical']},
  ...['AC3','AC3: user approval required',gate+'.',gate+' and clipping',gate.toLowerCase()].map(s=>({blocking_criteria:[s]})),
  ...['major','critical','blocker'].map(severity=>({findings:[{id:'F2',severity}]}))])
  assert.equal(check(change).status,'FAILED',JSON.stringify(change));
 assert.equal(check({verdict:'pass',blocking_criteria:[],confirmations:{}}).status,'DONE');
 fs.writeFileSync(file,'not a PNG');
 assert.equal(check().status,'FAILED');
 assert.equal(check({},[{...visual,sha256:sha('not a PNG')},human]).status,'FAILED');
 fs.unlinkSync(file);
 assert.equal(check().status,'FAILED');
 assert.deepEqual(report,original);
});

test('Condotta M4.5c DECISION accepts only a single verbatim human screen identity with verified local originals',t=>{
 const {state,home}=fixture(t),id=state.verify.id;
 const line='AC4: 사용자가 선택한 M4.5c 화면 후보와 동일성을 확인한다.';
 state.plan.success_criteria=[line];
 state.plan.execution.evidence={AC4:['human']};
 const root=path.join(home,'formal','proof'),manifest=path.join(root,'manifest.json'),csv=path.join(root,'originals.csv');
 fs.mkdirSync(path.join(root,'screenshots'),{recursive:true});
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
 const rows=['"frame","source","sha256"'],sources=[];
 const files=['approved','revised'].map((role,i)=>{
  const name='screenshots/'+role+'-1x1-f10.png';
  const source=path.join(home,i?'revised':'candidate','capture.png');
  fs.mkdirSync(path.dirname(source));
  fs.writeFileSync(source,png);
  fs.writeFileSync(path.join(root,name),png);
  sources.push(source);
  rows.push('"'+name+'","'+source+'","'+sha(png)+'"');
  return {path:name,sha256:sha(png)};
 });
 const data=JSON.stringify({sanitized:true,verification_id:id,reviewer:'claude',files});
 fs.writeFileSync(manifest,data);
 fs.writeFileSync(csv,rows.join('\r\n'));
 const human={type:'human',ac:'AC4',verification_id:id,by:'user',decision:'confirmed',observation:'approved both'};
 const evidence={manifest_sha256:sha(data),frames:files.map((f,i)=>({id:'frame-'+(i+1),sha256:f.sha256})),
  file_count:2,bytes_total:png.length*2,metrics:[]};
 const report={verdict:'decision',verification_id:id,criteria:[line],blocking_criteria:[line],adapter:'claude',
  local_manifest:manifest,review_evidence:evidence,confirmations:{AC4:{status:'confirmed',by:'user',note:'accepted'}},
  findings:[{id:'F1',severity:'major',disposition:'dismissed',reason:'matched originals'}]};
 const original=structuredClone(report);
 const check=(changes={},records=[human])=>decision(state,{current:true,review:{...report,...changes},records}).status;
 assert.equal(check(),'DONE');
 assert.deepEqual(report,original);
 for(const changes of [{verdict:'redo'},{verification_id:'old'},{criteria:[]},{confirmations:{}},
  {confirmations:{AC4:{...report.confirmations.AC4,status:'rejected'}}},
  {confirmations:{AC4:{...report.confirmations.AC4,verification_id:'old'}}},
  {blocking_criteria:[line,'AC4: HUMAN_CONFIRMATION_REQUIRED']},{blocking_criteria:[line+' 결함']},
  {findings:[{severity:'major',id:'F1'}]},{review_evidence:{...evidence,frames:evidence.frames.toReversed()}}])
  assert.equal(check(changes),'FAILED',JSON.stringify(changes));
 for(const records of [[],[{...human,verification_id:'old'}],[{...human,decision:'rejected'}],[{...human,by:'lead'}]])
  assert.equal(check({},records),'FAILED');
 state.plan.success_criteria=[line+' 확인'];
 assert.equal(check(),'FAILED');
 state.plan.success_criteria=[line];
 state.plan.acceptance_map={AC4:['test']};
 assert.equal(check(),'FAILED');
 state.plan.acceptance_map={};
 state.plan.execution.evidence.AC4=['human','visual'];
 assert.equal(check(),'FAILED');
 state.plan.execution.evidence.AC4=['human'];
 for(const [file,content] of [[manifest,data+' '],[csv,rows.join('\n').replace(sources[0],sources[1])],
  [sources[0],'changed'],[sources[1],'changed'],[path.join(root,files[1].path),'changed']]){
  const before=fs.readFileSync(file);
  fs.writeFileSync(file,content);
  assert.equal(check(),'FAILED',file);
  fs.writeFileSync(file,before);
 }
 assert.equal(check(),'DONE');
 fs.unlinkSync(csv);
 assert.equal(check(),'FAILED');
});

test('S14 invalid review payloads and local report failures do not complete card reviews',t=>{
 const {home,env,state,repo,git,commands}=fixture(t);
 Object.assign(state.plan.execution,{mode:'STUDIO',budget:{calls:5}});
 state.contract.plan_sha256=planContract(state.plan);
 state.verify.id=verificationIdentity(repo,state,git);
 state.verify.receipt=receipt(state,checkContext(repo,env));
 const input={taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: done'],author:'codex',host:'codex',authorModel:'gpt-6',reviewer:'claude'};
 const ok={summary:'ok',verdict:'pass',confidence:'high',findings:[],blocking_criteria:[]};
 const output=path.join(home,'reviews');
 let calls=0;
 const run=(result,dir=output)=>review(input,{env,git,dir,invoke:()=>{calls++;return {result};}});
 assert.throws(()=>run({...ok,verdict:'unrecognized'}),/INVALID_REVIEW_RESULT/);
 assert.throws(()=>run({...ok,findings:[{file:'a',line:1,severity:'minor',issue:'test',suggestion:'fix',disposition:'noted'}]}),/INVALID_REVIEW_RESULT/);
 const occupied=path.join(home,'overloaded');
 fs.writeFileSync(occupied,'keep');
 assert.throws(()=>run(ok,occupied),/EEXIST|REVIEW_REPORT/);
 assert.equal(calls,3);
 assert.equal(fs.existsSync(output),false);
 assert.deepEqual(usage(state,home),{spent:3,review_attempts:3,review_failures:3,reviews:0});
 const saved=review(input,{env,git,dir:output,invoke:()=>{
  if(++calls===4)throw Object.assign(Error('transient'),{retryable:true,usage:{promptTokenCount:3},duration_ms:40});
  return {result:ok,usage:{promptTokenCount:7},duration_ms:60};
 }});
 const report=JSON.parse(fs.readFileSync(saved.file,'utf8'));
 assert.equal(report.attempt_usage.calls,2);
 assert.equal(report.usage.input_tokens,10);
 assert.equal(report.duration_ms,100);
 assert.deepEqual(usage(state,home),{spent:5,review_attempts:5,review_failures:4,reviews:1});
 assert.throws(()=>run(ok),/BUDGET_EXHAUSTED/);
 assert.equal(calls,5);
});

test('S15 nine checks retain AC1/AC3 links without sharing private commands or output',t=>{
 const {home,env,state,repo,git}=fixture(t);
 state.host='claude';state.host_model='claude-opus-5-6';
 const shared=['dotnet','test','PRIVATE/Project.csproj'];
 const commands=['node --version',shared,'node --test',shared,'npm test',
  ['node','tools/hfgs/godot-check.mjs','all','--project',home],
  'node -e "PRIVATE"','node --test','node --version'];
 Object.assign(state.plan,{static_commands:commands.slice(0,2),acceptance_commands:commands.slice(2),
  acceptance_map:{AC1:['dotnet test PRIVATE/Project.csproj','node --test'],AC3:['node --test',displayCheck(commands[5])]},
  success_criteria:['AC1: rules','AC2: opinion','AC3: integration']});
 state.contract.plan_sha256=planContract(state.plan);
 state.verify.check_results=commands.map(c=>({command:displayCheck(c),exit_code:0,output_tail:'PRIVATE '+home,visual_paths:[home]}));
 state.verify.id=verificationIdentity(repo,state,git);
 state.verify.receipt=receipt(state,checkContext(repo,env));
 const input={taskState:state,repo,checks:commands,criteria:state.plan.success_criteria,base:state.head,author:state.host,host:state.host,authorModel:state.host_model,reviewer:'codex'};
 const run=(extra={},invoke=assert.fail)=>review({...input,...extra},{env,git,dir:home,spawn:assert.fail,invoke});
 const preview=run({preflight:true});
 const rows=preview.external.check_map;
 assert.equal(rows.length,9);
 assert.deepEqual(rows.map(r=>r.criteria),[[],[],['AC1','AC3'],['AC1'],[],['AC3'],[],['AC1','AC3'],[]]);
 assert.equal(rows[1].type,'static');
 assert.deepEqual(rows[3],{check:4,type:'acceptance',criteria:['AC1'],label:'.NET test',command_sha256:sha(displayCheck(shared)),exit_code:0});
 assert.equal(rows[5].label,'Godot regression test');
 assert.equal(rows[6].label,'Acceptance check');
 assert.ok(!JSON.stringify(preview).includes('PRIVATE'));
 const result=run({},(adapter,{prompt})=>{
  assert.equal(adapter.name,'codex');
  const message=JSON.parse(prompt);
  assert.deepEqual(message.controller_checks,rows);
  assert.deepEqual(message.checks,rows);
  assert.ok(!prompt.includes('PRIVATE')&&!prompt.includes(home)&&!prompt.includes('node --version'));
  return {result:{verdict:'pass',summary:'ok',confidence:'high',findings:[],blocking_criteria:[]}};
 });
 assert.equal(result.report.checks_reused,true);
 assert.equal(result.report.checks[0].output_tail,'PRIVATE '+home);
 const missing=structuredClone(state);
 missing.verify.check_results.pop();
 assert.throws(()=>run({taskState:missing}),/REVIEW_CHECK_MISMATCH/);
 const altered=structuredClone(state);
 altered.verify.check_results.reverse();
 assert.throws(()=>run({taskState:altered,preflight:true}),/REVIEW_CHECK_MISMATCH/);
});

test('S15 rerun must match the approved command identity even when all exit codes are zero',t=>{
 const {home,env,state,repo,git,commands}=fixture(t);
 state.plan.acceptance_map={AC1:commands};
 state.contract.plan_sha256=planContract(state.plan);
 state.verify.id=verificationIdentity(repo,state,git);
 delete state.verify.receipt;
 const input={taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: done'],author:'codex',host:'codex',authorModel:'gpt-6',reviewer:'claude'};
 const deps={env,git,dir:home,spawn:()=>({status:0,stdout:'PRIVATE OUTPUT'}),invoke:assert.fail};
 const before=review({...input,preflight:true},deps).external.check_map;
 assert.deepEqual(before[0].criteria,['AC1']);
 assert.throws(()=>review({...input,checks:['node --help']},{...deps,spawn:assert.fail}),/REVIEW_CHECK_MISMATCH/);
 const {report}=review(input,{...deps,invoke:(_,{prompt})=>{
  assert.deepEqual(JSON.parse(prompt).controller_checks,before);
  assert.ok(!prompt.includes('PRIVATE OUTPUT'));
  return {result:{verdict:'pass',summary:'ok',confidence:'high',findings:[],blocking_criteria:[]}};
 }});
 assert.equal(report.checks_reused,false);
});

test('S21 sensitive expressions are masked in source, patch and the actual review prompt',t=>{
 const samples=[
 ['string clientSecret = "client-marker";','client-marker'],
 ['string dbPassword = "db-marker";','db-marker'],
 ['string _password = "field-marker";','field-marker'],
 ['string serviceApiKey = "service-marker";','service-marker'],
 ['string _accessToken = "access-marker";','access-marker'],
 ['api_key=abcdef0123456789 (expired)','abcdef0123456789'],
 ['password: SuperSecret99 (admin)','SuperSecret99'],
 ['password=hunter2x(abc)','hunter2x'],
 ['api_key = String("prod-key-778899")','prod-key-778899'],
 ['secret = Buffer.from("cHJvZC1rZXk=")','cHJvZC1rZXk='],
 ['apiKey: z.string().default("prod-key-778899")','prod-key-778899'],
 ['if (password=="hunter2hunter2")','hunter2hunter2'],
 ['env("API_KEY") || "prod-key-778899"','prod-key-778899'],
 ["if (pwd === 'hidden comparison')",'hidden comparison'],
 ['token = readKey("hidden argument")','hidden argument'],
 ['secret = getToken() || "hidden fallback"','hidden fallback'],
 ['api_key = String ("spaced argument")','spaced argument'],
 ['if ("left secret" === password)','left secret'],
 ['password=first|hiddenTail','hiddenTail'],
 ['apiKey: string = "typed-value"','typed-value'],
 ['API_KEY: String = "typed-env"','typed-env'],
 ['token := "private-token"','private-token'],
 ['pwd !== "unequal-value"','unequal-value'],
 ['process.env.API_KEY ?? "coalesced-value"','coalesced-value'],
 ['os.environ.get("API_KEY", "python-default")','python-default'],
 ['API_KEY =\n  "wrapped-value"','wrapped-value'],
 ['const API_KEY =\n  "patched-value"','patched-value'],
 ['apiKey: string =\n  "typed-wrapped"','typed-wrapped'],
 ['api_key = (\n  "inside-parens"\n)','inside-parens'],
 ['password: |\n  yaml-secret','yaml-secret'],
 ['password: >-\n  folded-secret','folded-secret'],
 ['const token =',null],
 ['  board.current',null],
 ['opts.name || "player"',null],
 ['.default("ko")',null],
 ['token = getUser(readId())',null],
 ['pwd == door.code',null]
];
 const {env,home,repo,state,git,commands}=fixture(t);
 const text='const visible = 1;\n'.repeat(50)+samples.map(([line])=>line).join('\n');
 fs.writeFileSync(path.join(repo,'main.js'),text);
 state.verify.changed_hashes['main.js']=sha(text);
 state.verify.id=verificationIdentity(repo,state,git);
 state.verify.receipt=receipt(state,checkContext(repo,env));
 const patch=samples.map(([line])=>'+'+line.replaceAll('\n','\n+')).join('\n');
 let sent;
 const input={taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: done'],author:'codex',host:'codex',authorModel:'gpt-6',reviewer:'claude'};
 const {report}=review(input,{env,git:(cwd,args)=>args[0]==='diff'&&args.includes('--no-textconv')?patch:git(cwd,args),dir:home,
  invoke:(_,{prompt})=>{
   sent=prompt;
   return {result:{verdict:'pass',summary:'ok',confidence:'high',findings:[],blocking_criteria:[]}};
  }});
 let wire;
 invoke({name:'mock',auth:[],command:({prompt})=>({args:[],stdin:prompt}),parse:()=>({result:{}})},
  {repo,prompt:sent,probed:{executable:'mock',prefix_args:[]},spawn:(_exe,_args,opts)=>{
   wire=opts.input;
   return {status:0,stdout:'{}',stderr:''};
  }});
 const [entry]=JSON.parse(wire).files;
 const stats=report.bundle_manifest.included[0].redaction;
 assert.ok(stats.content.count>0&&stats.patch.count>0);
 assert.ok(stats.content.ratio>0&&stats.content.ratio<0.3);
 assert.equal(report.bundle_manifest.redaction_count,stats.content.count+stats.patch.count);
 assert.equal(report.coverage,'FULL');
 assert.deepEqual(entry,JSON.parse(sent).files[0]);
 for(const [line,value] of samples){
  if(value){
   assert.ok(!redactText(line).includes(value),line);
   assert.ok(!sent.includes(value)&&!wire.includes(value),line);
  }else{
   assert.equal(redactText(line),line);
   assert.ok(entry.content.includes(line)&&entry.patch.includes(line),line);
  }
 }
 assert.equal(fs.readFileSync(path.join(repo,'main.js'),'utf8'),text);
});

test('S22 excessive masking stops both preview and dispatch before a review call',t=>{
 const {env,home,repo,state,git,commands}=fixture(t);
 const text='token = "'+'sensitive-example'.repeat(14)+'"';
 fs.writeFileSync(path.join(repo,'main.js'),text);
 state.verify.changed_hashes['main.js']=sha(text);
 state.verify.id=verificationIdentity(repo,state,git);
 state.verify.receipt=receipt(state,checkContext(repo,env));
 const input={taskState:state,repo,base:state.head,checks:commands,criteria:['AC1: done'],author:'codex',host:'codex',authorModel:'gpt-6',reviewer:'claude'};
 let calls=0;
 const deps={env,git,dir:home,invoke:()=>{calls++;}};
 const preview=review({...input,preflight:true},deps);
 assert.equal(preview.ready,false);
 assert.equal(preview.redaction_count,1);
 assert.ok(preview.redaction_files[0].content.ratio>=0.3);
 assert.doesNotMatch(JSON.stringify(preview),/sensitive-example/);
 assert.throws(()=>review(input,deps),/excessive-redaction/);
 assert.equal(calls,0);
});
