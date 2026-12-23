import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {record} from '../scripts/lessons.mjs';
import {graph} from '../scripts/lib/reference-graph.mjs';
import {draft,draftSemantic} from '../scripts/concept.mjs';
import {start,verify,recordEvidence} from '../scripts/task.mjs';

const meta={project:'market-one',genre:'management',mechanic:'trade',hypothesis:'판매 시점에 따라 재고와 수입이 달라진다.',
 summary:'서로 다른 두 경로에서 총 수입 차이가 나타났다.',retest:'같은 초기 상태에서 두 전략을 비교한다.'};
function fixture(t){
 const tmp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'studio-lessons-')));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const repo=path.join(tmp,'game'),library=path.join(tmp,'library');
 fs.mkdirSync(repo);
 const write=(name,value)=>{
  const file=path.join(tmp,name);
  fs.writeFileSync(file,JSON.stringify(value));return file;
 };
 const log=write('log.json',{player:'private-input'});
 const sha256=createHash('sha256').update(fs.readFileSync(log)).digest('hex');
 const report=(status='pass',build='b1')=>write('report.json',{build,checks:['loop','choice','retry'].map(id=>({
  id,status,expected:'expected',observed:'private-input',next:'retry',evidence:'log.json',sha256
 }))});
 return {repo,library,log,report,write,cacheRoot:path.join(tmp,'cache'),env:{...process.env,CLAUDE_CODE_SESSION_ID:'',HFGS_HOME:path.join(tmp,'home'),HFGS_HOST:'claude',HFGS_HOST_MODEL:'claude-opus-5-5'}};
}
test('playtest outcomes persist, deduplicate and preserve conflicting evidence in GDD and cards',t=>{
 const o=fixture(t),opts={...o,check:'choice'};
 const before=draft('상점 경영',o);
 const ok=record(o.report(),meta,opts);
 assert.ok(ok.added);
 assert.equal(record(o.report(),meta,opts).added,false);
 assert.throws(()=>record(o.report('fail'),meta,opts),/SOURCE_CONFLICT/);
 const bad=record(o.report('fail','b2'),{...meta,summary:'조기 판매가 항상 최선이었다.'},opts);
 record(o.report('unknown','b3'),{...meta,summary:'두 번째 기록은 측정할 수 없었다.'},opts);
 const index=graph(o.library);
 assert.equal(index.lessons.length,3);
 assert.doesNotMatch(JSON.stringify(index.lessons),/private-input|log.json/);
 const x=draft('상점 경영',o);
 assert.match(x.markdown,/엇갈린다/);
 assert.match(x.markdown,/판단 유보/);
 assert.notEqual(x.project.design_sha256,before.project.design_sha256);
 assert.deepEqual(before,draft('상점 경영',{...o,lessons:false}));
 assert.equal(draft('퍼즐 게임',o).design.lessons,undefined);
 assert.equal(draft({concept:'상점',forbidden:['trade']},o).design.lessons,undefined);
 const task=x.project.tasks.find(a=>a.task_id.endsWith('-trade'));
 assert.match(task.success_criteria[0],/회귀/);
 assert.deepEqual(task.prior_results.map(r=>r.outcome),['refuted','inconclusive','supported']);
 assert.ok(x.project.tasks.at(-1).success_criteria[1].includes(meta.retest));
 for(const {id} of [ok,bad]){
  assert.ok(x.design.links.some(l=>l.from==='lesson:'+id&&l.to==='trade'));
  assert.ok(x.project.steps.find(s=>s.id==='trade').lessons.some(r=>r.id===id));
 }
 assert.deepEqual(task.acceptance_commands,before.project.tasks.find(a=>a.task_id.endsWith('-trade')).acceptance_commands);
});
test('stale evidence, unknown taxonomy, extra fields and tampered memory fail closed',t=>{
 const o=fixture(t),file=o.report(),opts={...o,check:'retry'};
 assert.throws(()=>record(file,{...meta,mechanic:'fake'},opts),/UNKNOWN_LESSON/);
 assert.throws(()=>record(file,{...meta,outcome:'supported'},opts),/METADATA/);
 record(file,meta,opts);
 fs.writeFileSync(o.log,'changed');
 assert.throws(()=>record(file,meta,opts),/EVIDENCE_CHANGED/);
 const dir=path.join(o.library,'lessons-v1');
 fs.writeFileSync(path.join(dir,fs.readdirSync(dir)[0]),'{}');
 assert.throws(()=>draft('상점',o),/LESSON_HASH_MISMATCH/);
 assert.ok(draft('상점',{...o,lessons:false}).project);
});
test('only closed experiment cards passing the existing lint are indexed',t=>{
 const o=fixture(t);
 fs.mkdirSync(path.join(o.repo,'design'));
 fs.writeFileSync(path.join(o.repo,'design/gdd.md'),'# Test\n## Loop\n');
 const card={id:'EXP-001',question:'판매 행동이 결과를 바꾸는가?',sot_anchor:{'design/gdd.md':['Loop']},origin:'GDD',hypothesis:meta.hypothesis,
  falsified_if:'두 전략의 수입이 동일하게 나온다.',rung:'sim',measures:[{id:'M1',type:'sim',what:'두 전략의 수입 차이',check:'node test.mjs'}],
  scope:{paths:['prototype/rules']},budget:{tasks:1}};
 const save=()=>record(o.write('EXP-001.json',card),meta,o);
 assert.throws(save,/CLOSED_EXPERIMENT/);
 card.verdict={result:'refuted',at:'2026-02-01',measures:{},next:meta.retest};
 assert.throws(save,/INVALID_EXPERIMENT/);
 card.verdict.measures.M1='차이 0%';
 assert.equal(save().outcome,'refuted');
 const p=draft('상점',o).project;
 assert.ok(p.tasks.find(a=>a.task_id.endsWith('-trade')).success_criteria[0].includes(meta.retest));
 assert.ok(!p.tasks.at(-1).success_criteria[1].includes(meta.retest));
});
test('semantic reuse keeps outcomes distinct from web patterns and honors exclusions',async t=>{
 const o=fixture(t),concept='무엇을 팔지 고민하는 게임';
 record(o.report(),meta,{...o,check:'choice'});
 const encode=async ([s])=>[[...(s.endsWith(meta.hypothesis)||s.endsWith(concept)?[1,0]:[0,1]),...Array(382).fill(0)]];
 const opts={...o,encode,semantic:'required'};
 const analogy=graph(o.library).relations.find(r=>r.mechanic==='run').experience;
 const competing=async ([s])=>s.endsWith(analogy)?[[.90,Math.sqrt(.19),...Array(382).fill(0)]]:encode([s]);
 const prior=await draftSemantic(concept,{...opts,encode:competing,cacheRoot:path.join(o.cacheRoot,'rank')});
 assert.ok(prior.project.steps.some(r=>r.id==='trade'));
 assert.ok(!prior.project.steps.some(r=>r.id==='run'));
 const x=await draftSemantic(concept,opts);
 assert.equal(x.design.lessons[0].match,'semantic');
 assert.equal(x.status,'PROPOSED');
 assert.equal(x.design.research,undefined);
 assert.equal((await draftSemantic({concept,forbidden:['trade']},opts)).status,'BLOCKED');
 record(o.report('fail','b2'),meta,{...o,check:'choice'});
 assert.equal((await draftSemantic(concept,opts)).status,'BLOCKED');
});
test('task imports require current evidence and preserve human decision gates',t=>{
 const o=fixture(t);
 const git=(...args)=>execFileSync('git',['-C',o.repo,...args]);
 git('init','-q');git('-c','user.name=test','-c','user.email=test@example.org','commit','--allow-empty','-qm','init');
 const check=['node','-e',"process.exit(require('fs').existsSync('out.txt')?0:1)"];
 const task={task_id:'trial',kind:'code',objective:'test',scope:{paths:['out.txt']},success_criteria:['AC1: file','AC2: user','AC3: play'],
  acceptance_commands:[check],acceptance_map:{AC1:[check]},execution:{version:1,review:'self',evidence:{AC2:['human'],AC3:['playtest']}}};
 const file=o.write('task.json',task);
 const save=ac=>record(file,meta,{...o,ac});
 start(task,o);
 const dest=path.join(o.repo,'out.txt');
 fs.writeFileSync(dest,'done');
 assert.ok(verify(task,o).ok);
 assert.throws(()=>save('AC2'),/OBSERVATION_REQUIRED/);
 recordEvidence(task,{...o,record:{type:'human',ac:'AC2',by:'user',decision:'rejected',observation:'private-input'}});
 assert.equal(save('AC2').outcome,'refuted');
 recordEvidence(task,{...o,record:{type:'playtest',ac:'AC3',by:'lead',decision:'confirmed',observation:'test',build:'b1',scene:'a',inputs:['buy'],expected:'a',actual:'a',file:o.log}});
 assert.equal(save('AC3').kind,'playtest');
 assert.throws(()=>record(file,meta,{...o,ac:'AC3',type:'human'}),/CURRENT_OBSERVATION_REQUIRED/);
 const p=draft({concept:'상점',experiences:[]},o).project;
 assert.deepEqual(p.tasks.at(-1).execution.evidence.AC4,['human']);
 assert.ok(p.tasks.at(-1).success_criteria[3].includes(meta.retest));
 fs.writeFileSync(o.log,'changed');
 assert.throws(()=>save('AC3'),/EVIDENCE_CHANGED/);
 fs.writeFileSync(dest,'different');
 assert.throws(()=>save('AC2'),/VERIFICATION_CHANGED/);
});
