import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFile,execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {collect,record,runLessons} from '../scripts/lessons.mjs';
import {pending,resolveBatch,closedData,summarize,submit,experimentSummary} from '../scripts/lib/lesson-flow.mjs';
import {lessons} from '../scripts/lib/lesson-store.mjs';
import {contractHash,fileHash} from '../scripts/lib/execution.mjs';
import {draft,emit} from '../scripts/concept.mjs';
import {start,verify,recordEvidence} from '../scripts/task.mjs';
import {run} from '../scripts/persistent.mjs';

function fixture(t){
 const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'auto-lessons-')));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const repo=path.join(dir,'repo'),library=path.join(dir,'memory');
 fs.mkdirSync(repo);
 const git=(...args)=>execFileSync('git',['-C',repo,...args]);
 git('init','-q');git('-c','user.name=test','-c','user.email=test@example.org','commit','--allow-empty','-qm','init');
 const write=(file,data)=>{
  const name=path.join(dir,file);fs.writeFileSync(name,JSON.stringify(data));return name;
 };
 const log=write('play.json',{player:'do-not-share'});
 const report=(build='a',status=['pass','fail','unknown'])=>write(build+'.json',{build,
  checks:['loop','choice','retry'].map((id,i)=>({id,status:status[i],expected:'private-hypothesis',observed:'do-not-share 24코인',next:'secret',
   evidence:'play.json',sha256:fileHash(log)}))});
 const profile={project:'market-sample',genre:'management',mechanic:'trade'};
 const env={...process.env,CLAUDE_CODE_SESSION_ID:'',HFGS_HOME:path.join(dir,'home'),HFGS_LESSON_LIBRARY:library,HFGS_HOST:'claude',HFGS_HOST_MODEL:'claude-opus-5-5'};
 return {repo,dir,library,profile,env,write,report,log,runGit:git};
}
test('collect: independent checks publish only verified outcomes, keep unknown and conflicting results for one batch',t=>{
 const o=fixture(t),a=o.report(),b=o.report('second',['fail','fail','unknown']);
 const result=collect([a,b],o);
 assert.deepEqual(result.items.map(r=>r.status),['SAVED','SAVED','PENDING','PENDING','SAVED','PENDING']);
 assert.ok(result.pending.some(r=>r.reasons.includes('CONFLICT')));
 const saved=lessons(o.library);
 assert.equal(saved.length,3);
 assert.ok(saved.every(r=>r.summary.includes('24코인')));
 assert.doesNotMatch(JSON.stringify([saved,result.pending]),/do-not-share|private-hypothesis|secret|play\.json/);
 const [x,y,z]=result.pending;
 assert.throws(()=>resolveBatch(o.library,[{id:x.id,decision:'approve'},{id:'stale',decision:'approve'}]),/STALE/);
 assert.throws(()=>resolveBatch(o.library,[{id:x.id,decision:'approve',outcome:'supported'}]),/STALE/);
 assert.equal(lessons(o.library).length,3);
 const answers=[{id:x.id,decision:'approve'},{id:y.id,decision:'dismiss'}];
 const file=o.write('answers.json',answers);
 const cli=fileURLToPath(new URL('../scripts/lessons.mjs',import.meta.url));
 const applied=JSON.parse(execFileSync(process.execPath,[cli,'resolve',file,'--library',o.library],{encoding:'utf8'}));
 assert.deepEqual(applied.pending.map(p=>p.id),[z.id]);
 assert.ok(lessons(o.library).some(r=>r.proof===x.row.proof&&r.outcome===x.row.outcome));
 assert.throws(()=>resolveBatch(o.library,answers),/STALE/);
 assert.equal(collect([a,b],o).pending.length,1);
 assert.equal(lessons(o.library).length,4);
});
test('invalid evidence cannot be approved, classification needs explicit taxonomy, pending snapshot is immutable',t=>{
 const o=fixture(t),file=o.report();
 const doc=JSON.parse(fs.readFileSync(file));
 doc.checks[1].sha256='0'.repeat(64);
 doc.checks[2].evidence='';
 const r=collect([o.write('broken.json',doc)],{...o,profile:undefined});
 assert.deepEqual(r.items.map(i=>i.status),['PENDING','ERROR','NO_EVIDENCE']);
 assert.equal(r.pending.length,1);
 const {id}=r.pending[0];
 assert.throws(()=>resolveBatch(o.library,[{id,decision:'approve'}]),/METADATA/);
 assert.throws(()=>resolveBatch(o.library,[{id,decision:'approve',genre:'management',mechanic:'fake'}]),/UNKNOWN/);
 resolveBatch(o.library,[{id,decision:'approve',genre:'management',mechanic:'trade'}]);
 assert.equal(lessons(o.library).length,1);
 const folder=path.join(o.library,'lesson-review-v1');
 fs.writeFileSync(path.join(folder,fs.readdirSync(folder).find(n=>n.endsWith('.json'))),'{}');
 assert.throws(()=>pending(o.library),/HASH_MISMATCH/);
});
test('closed experiments: lint remains read only, numeric measurements survive and human interpretation waits',t=>{
 const o=fixture(t);
 fs.mkdirSync(path.join(o.repo,'design'));
 fs.writeFileSync(path.join(o.repo,'design/gdd.md'),'# GDD\n## Loop\n');
 const card={id:'EXP-001',question:'판매 행동이 결과를 바꾸는가?',sot_anchor:{'design/gdd.md':['Loop']},origin:'GDD',
  hypothesis:'가격을 바꾸면 결과가 달라진다.',falsified_if:'두 전략의 수입이 동일하게 나온다.',rung:'sim',
  measures:[{id:'M1',type:'sim',what:'두 전략의 수입 차이',check:'node test.mjs'}],
  scope:{paths:['prototype/rules']},budget:{tasks:1},verdict:{result:'refuted',at:'2026-02-01',measures:{M1:'0%'},next:'new plan'}};
 const cli=fileURLToPath(new URL('../scripts/experiment.mjs',import.meta.url));
 const args=[o.write('EXP-001.json',card),'--repo',o.repo];
 execFileSync(process.execPath,[cli,'lint',...args],{env:o.env});
 assert.equal(lessons(o.library).length,0);
 execFileSync(process.execPath,[cli,'close',...args,'--profile',o.write('profile.json',o.profile)],{env:o.env});
 assert.match(lessons(o.library)[0].summary,/M1=0%/);
 const saved=lessons(o.library)[0];
 assert.equal(saved.hypothesis,card.hypothesis);
 assert.equal(saved.falsified_if,card.falsified_if);
 const next=draft('상점 경영',o);
 assert.ok(next.markdown.includes(card.falsified_if));
 assert.ok(next.project.tasks.find(t=>t.task_id.endsWith('-trade')).success_criteria[0].includes(card.falsified_if));
 assert.doesNotMatch(JSON.stringify(saved),/node test|new plan/);
 const legacy=path.join(o.library,'legacy');
 const prior=summarize(closedData(card),o.profile,card.id,'experiment',' · EXP-001 · 측정 1건 (M1=0%)');
 submit(legacy,prior);
 const before=lessons(legacy);
 assert.equal(collect([args[0]],{...o,library:legacy}).items[0].status,'EXISTS');
 assert.deepEqual(lessons(legacy),before);
 assert.throws(()=>submit(legacy,experimentSummary({...card,hypothesis:'새로운 가설이다.'},o.profile)),/SOURCE_CONFLICT/);
 const unsafe={...card,hypothesis:'C:/hidden/project/test.csv 분석'};
 assert.throws(()=>experimentSummary(unsafe,o.profile),/PROFILE_REQUIRED/);
 for(const sample of ['경로=/Users/alice/private/card.json','자료 design/internal/plan.md','파일=./private.txt','참조(../notes)','저장소 docs/plan.md']){
  for(const field of ['hypothesis','falsified_if','retest'])
   assert.throws(()=>experimentSummary(card,{...o.profile,[field]:sample}),/PROFILE_REQUIRED/);
 }
 for(const hypothesis of ['2026/12/31에 검토한다.','거리 / 시간을 비교한다.','완주 비율은 1/2 이상이다.'])
  assert.equal(experimentSummary({...card,hypothesis},o.profile).row.hypothesis,hypothesis);
 const clean=experimentSummary(unsafe,{...o.profile,targets:{[card.id]:{hypothesis:'판매량이 달라진다.'}}});
 assert.equal(clean.row.hypothesis,'판매량이 달라진다.');
 assert.doesNotMatch(JSON.stringify(clean),/hidden/);
 const meta={...o.profile,hypothesis:saved.hypothesis,retest:saved.retest,summary:saved.summary};
 assert.equal(record(args[0],meta,o).added,false);
 assert.throws(()=>record(args[0],{...meta,mechanic:'state'},o),/SOURCE_CONFLICT/);
 const human={...card,id:'EXP-002',rung:'prototype',skipped_rungs:{sim:'사용자 인지 여부는 사람에게 묻는다.'},
  measures:[{id:'M1',type:'human',ask:'결과가 보였는가?'}],verdict:{...card.verdict,measures:{M1:'private reply'}}};
 const result=collect([o.write('EXP-002.json',human),o.write('EXP-003.json',{...card,id:'EXP-003',verdict:undefined})],o);
 assert.deepEqual(result.items.map(r=>r.status),['PENDING','ERROR']);
 assert.doesNotMatch(JSON.stringify(result.pending),/private reply/);
 assert.throws(()=>record(o.write('EXP-002.json',human),meta,o),/LESSON_REVIEW_PENDING/);
 resolveBatch(o.library,[{id:result.pending[0].id,decision:'dismiss'}]);
 assert.throws(()=>record(o.write('EXP-002.json',human),meta,o),/LESSON_REVIEW_DISMISSED/);
});
test('task evidence hook is verification-bound and separate from approval of the game',t=>{
 const o=fixture(t);
 const cmd=['node','-e',"process.exit(require('fs').existsSync('out.txt')?0:1)"];
 const input={task_id:'auto-trial',kind:'code',objective:'test',learning:o.profile,scope:{paths:['out.txt']},
  success_criteria:['AC1: file','AC2: play','AC3: human'],acceptance_commands:[cmd],acceptance_map:{AC1:[cmd]},
  execution:{version:1,review:'self',evidence:{AC2:['playtest'],AC3:['human']}}};
 const record={type:'playtest',ac:'AC2',by:'lead',decision:'confirmed',observation:'private',build:'b',scene:'shop',inputs:['buy'],expected:'private',actual:'24코인',file:o.log};
 start(input,o);
 const dest=path.join(o.repo,'out.txt');fs.writeFileSync(dest,'done');
 assert.ok(verify(input,o).ok);
 assert.throws(()=>recordEvidence({...input,learning:{}},{...o,record}),/PLAN_CHANGED/);
 assert.equal(recordEvidence(input,{...o,record}).learning.status,'SAVED');
 assert.equal(recordEvidence(input,{...o,record}).learning.status,'EXISTS');
 const human={ac:'AC3',type:'human',decision:'rejected',by:'user',observation:'private'};
 assert.equal(recordEvidence(input,{...o,record:human}).learning.status,'SAVED');
 assert.doesNotMatch(JSON.stringify(lessons(o.library)),/private/);
 fs.writeFileSync(dest,'changed');
 assert.throws(()=>recordEvidence(input,{...o,record}),/VERIFICATION_CHANGED/);
});
test('generated plans bind learning scope, opt out, and expose pending reviews without pausing a campaign',t=>{
 const o=fixture(t);
 const result=draft('상점 경영',o);
 const main=result.project.tasks.at(-1);
 assert.equal(main.learning_library_sha256,contractHash(o.library));
 assert.equal(draft('상점 경영',{...o,learn:false}).project.tasks.at(-1).learning,undefined);
 const out=path.join(o.dir,'plan');emit(result,out,o.repo);
 const env={HFGS_HOME:o.env.HFGS_HOME,HFGS_LESSON_LIBRARY:o.library,CODEX_THREAD_ID:'01900000-0000-7000-8000-000000000000',
  CODEX_TOOL_CALL_ID:'c1',HFGS_PERSISTENT_CALL:'c1',HFGS_HOST_MODEL:'gpt-6.1-astra',CODEX_HOME:o.env.HFGS_HOME};
 const file=path.join(out,'run.json'),opts={repo:o.repo,env};
 const {digest}=run('plan',file,null,opts);
 run('approve',file,digest,opts);
 collect([o.report()],{...o,profile:main.learning});
 const status=run('status',file,null,opts);
 assert.equal(status.status,'ACTIVE');
 assert.equal(status.lesson_reviews.length,1);
});

test('experiment_result hook uses validated measurements and the matching closed card is idempotent',t=>{
 const o=fixture(t),{repo}=o;
 const doc='design/experiments/EXP-004.json';
 fs.mkdirSync(path.join(repo,'design','experiments'),{recursive:true});
 fs.writeFileSync(path.join(repo,'design/gdd.md'),'# GDD\n## Loop\n');
 const cmd=['node','-e',"process.exit(require('fs').existsSync('out.txt')?0:1)"];
 const card={id:'EXP-004',question:'판매 행동이 결과를 바꾸는가?',sot_anchor:{'design/gdd.md':['Loop']},origin:'GDD',
  hypothesis:'가격을 바꾸면 결과가 달라진다.',falsified_if:'두 전략의 수입이 동일하게 나온다.',rung:'sim',
  measures:[{id:'M1',type:'sim',what:'두 전략의 수입 차이',check:cmd}],scope:{paths:['out.txt']},budget:{tasks:1}};
 const file=path.join(repo,doc);
 fs.writeFileSync(file,JSON.stringify(card));
 o.runGit('add','design');o.runGit('-c','user.name=test','-c','user.email=test@example.org','commit','-qm','experiment');
 const input={task_id:'experiment-auto',kind:'code',objective:'test',learning:o.profile,scope:card.scope,
  success_criteria:['AC1: file'],acceptance_commands:[cmd],acceptance_map:{AC1:[cmd]},
  execution:{version:1,mode:'EXPERIMENT',experiment:doc}};
 start(input,o);
 fs.writeFileSync(path.join(repo,'out.txt'),'done');
 assert.ok(verify(input,o).ok);
 const record={type:'experiment_result',by:'lead',result:'rejected',observation:'private',measurements:[]};
 assert.throws(()=>recordEvidence(input,{...o,record}),/측정 누락/);
 assert.equal(lessons(o.library).length,0);
 record.measurements.push({id:'M1',by:'lead',expected:'15%',actual:'2%',evidence:'private'});
 assert.equal(recordEvidence(input,{...o,record}).learning.status,'SAVED');
 const row=lessons(o.library)[0];
 assert.equal(row.outcome,'refuted');
 assert.equal(row.hypothesis,card.hypothesis);
 assert.equal(row.falsified_if,card.falsified_if);
 assert.match(row.summary,/M1=2%/);
 assert.equal(JSON.parse(fs.readFileSync(file)).verdict,undefined);
 fs.writeFileSync(file,JSON.stringify({...card,verdict:{result:'refuted',at:'2026-01-02',measures:{M1:'2%'},next:'next test'}}));
 assert.equal(collect([file],o).items[0].status,'EXISTS');
});

test('parallel campaign surfaces only its own pending learning items without blocking dispatch',t=>{
 const o=fixture(t),out=path.join(o.dir,'plan');
 const result=draft('상점',o);
 emit(result,out,o.repo);
 collect([o.report()],{...o,profile:result.project.tasks.at(-1).learning});
 collect([o.report('other')],o);
 const env={HFGS_HOME:o.env.HFGS_HOME,HFGS_LESSON_LIBRARY:o.library,CODEX_THREAD_ID:'01900000-0000-7000-8000-000000000000',
  CODEX_TOOL_CALL_ID:'c1',HFGS_PERSISTENT_CALL:'c1',HFGS_HOST_MODEL:'gpt-6.1-astra',CODEX_HOME:o.env.HFGS_HOME};
 const file=path.join(out,'parallel.json'),opts={repo:o.repo,env};
 const {digest,summary}=run('plan',file,null,opts);
 assert.equal(summary.phases.at(-1).learning.project,result.id);
 const launched=run('approve',file,digest,opts);
 assert.ok(launched.dispatch.length);
 const status=run('status',file,null,opts);
 assert.equal(status.status,'CONTINUE');
 assert.equal(status.lesson_reviews.length,1);
 assert.equal(status.lesson_reviews[0].row.project,result.id);
});

test('S13 an interrupted approval stays out of plans until its exact receipt is recovered',t=>{
 const o=fixture(t),file=o.report();
 const {id}=collect([file],{...o,profile:{...o.profile,review:true}}).pending[0];
 const answer={id,decision:'approve'};
 const [{lesson}]=resolveBatch(o.library,[answer]).resolved;
 const receipt=path.join(o.library,'lesson-review-v1',contractHash([o.profile.project,lessons(o.library)[0].source])+'.decision');
 fs.unlinkSync(receipt); // crash between immutable row and decision receipt
 assert.equal(lessons(o.library).length,0);
 assert.throws(()=>resolveBatch(o.library,[{id,decision:'dismiss'}]),/DECISION_CONFLICT/);
 assert.equal(resolveBatch(o.library,[answer]).resolved[0].lesson,lesson);
 assert.deepEqual(lessons(o.library).map(x=>x.id),[lesson]);
 fs.writeFileSync(receipt,JSON.stringify({id,decision:'dismiss'}));
 assert.throws(()=>draft('상점 경영',o),/INVALID_REVIEW_RECEIPT/);
});

test('S13 withdrawal preserves original bytes, excludes future votes and prevents reimport',t=>{
 const o=fixture(t),file=o.report(),opts={...o,profile:{...o.profile,review:true}};
 const {id}=collect([file],opts).pending[0];
 const {lesson}=resolveBatch(o.library,[{id,decision:'approve'}]).resolved[0];
 const original=lessons(o.library)[0],before=draft('상점 경영',o);
 assert.ok(before.design.lessons.some(r=>r.id===lesson));
 const bytes=()=>['lessons-v1','lesson-review-v1'].flatMap(d=>fs.readdirSync(path.join(o.library,d)).sort().map(f=>fileHash(path.join(o.library,d,f))));
 const hashes=bytes(),cli=(...args)=>runLessons([...args,'--library',o.library]);
 assert.throws(()=>cli('withdraw',id,'--reason','duplicate'),/UNKNOWN_LESSON_ID/);
 assert.throws(()=>cli('withdraw',lesson,'--reason','free text'),/INVALID_WITHDRAWAL/);
 const withdraw=()=>cli('withdraw',lesson,'--reason','duplicate');
 assert.equal(withdraw().added,true);
 assert.equal(withdraw().added,false);
 assert.throws(()=>cli('withdraw',lesson,'--reason','invalid-evidence'),/WITHDRAWAL_CONFLICT/);
 assert.deepEqual(cli('query'),[]);
 assert.deepEqual(cli('patterns'),[]);
 assert.equal(cli('history')[0].withdrawal.reason,'duplicate');
 assert.equal(draft('상점 경영',o).design.lessons,undefined);
 assert.equal(collect([file],opts).items.find(i=>i.id===id).status,'WITHDRAWN');
 assert.deepEqual(bytes(),hashes);
 const receipt=path.join(o.library,'lesson-withdrawals-v1',original.id+'.json');
 const value=JSON.parse(fs.readFileSync(receipt));
 value.reason='invalid-evidence';
 fs.writeFileSync(receipt,JSON.stringify(value));
 assert.throws(()=>draft('상점 경영',o),/WITHDRAWAL_HASH_MISMATCH/);
});

test('S13 conflicting legacy mechanics cannot vote twice or bypass withdrawal via manual record',t=>{
 const o=fixture(t),file=o.report(),meta={...o.profile,hypothesis:'가격 선택에 따라 수익이 달라진다.',summary:'판매 시점에 따라 차이를 확인했다.',retest:'정해진 가격으로 다시 거래한다.'};
 const opts={...o,check:'choice'},a=record(file,meta,opts);
 const {id,...row}=lessons(o.library)[0];
 row.mechanic='state';
 const other=contractHash(row);
 fs.writeFileSync(path.join(o.library,'lessons-v1',contractHash([row.project,row.source,row.mechanic])+'.json'),JSON.stringify({id:other,row}));
 assert.deepEqual(lessons(o.library),[]);
 const cli=(...args)=>runLessons([...args,'--library',o.library]);
 assert.deepEqual(cli('history').map(x=>x.status),['CONFLICT','CONFLICT']);
 cli('withdraw',other,'--reason','duplicate');
 assert.deepEqual(lessons(o.library).map(x=>x.id),[a.id]);
 cli('withdraw',a.id,'--reason','invalid-evidence');
 assert.throws(()=>record(file,{...meta,mechanic:'day'},opts),/LESSON_WITHDRAWN/);
 assert.equal(lessons(o.library).length,0);
});

test('S13 simultaneous manual and automatic registration share a project/source lock',async t=>{
 const o=fixture(t),file=o.report(),meta={...o.profile,hypothesis:'판매 조건이 수입에 영향을 준다.',summary:'판매 조건에 따라 수입이 달라졌다.',retest:'가격별 수입을 비교한다.'};
 const cli=fileURLToPath(new URL('../scripts/lessons.mjs',import.meta.url));
 const manual=['record',file,o.write('meta.json',{...meta,mechanic:'state'}),'--check','choice'];
 const auto=['collect',file,'--profile',o.write('profile.json',o.profile)];
 const invoke=args=>new Promise(resolve=>{
  execFile(process.execPath,[cli,...args,'--library',o.library,'--repo',o.repo],(err,out,stderr)=>resolve({code:err?.code??0,output:out+stderr}));
 });
 const results=await Promise.all([invoke(manual),invoke(auto)]);
 assert.equal(results.filter(r=>r.code===0).length,1,JSON.stringify(results));
 assert.match(results.find(r=>r.code!==0).output,/LESSON_SOURCE_CONFLICT/);
 const history=runLessons(['history','--library',o.library]);
 assert.equal(history.length,2);
 assert.ok(history.every(r=>r.status==='ACTIVE'));
});
