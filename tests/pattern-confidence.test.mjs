import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {contractHash,fileHash} from '../scripts/lib/execution.mjs';
import {saveLesson} from '../scripts/lib/lesson-store.mjs';
import {submit,resolveBatch} from '../scripts/lib/lesson-flow.mjs';
import {patternConfidence} from '../scripts/lib/pattern-confidence.mjs';
import {graph} from '../scripts/lib/reference-graph.mjs';
import {collect,runLessons} from '../scripts/lessons.mjs';
import {draft,emit} from '../scripts/concept.mjs';

function row(i,extra={}){
 return {project:'shop-'+i,genre:'management',mechanic:'trade',hypothesis:'판매 시점에 따라 수입이 달라진다.',
  summary:'두 경로의 수입을 비교했다.',retest:'초기 재고를 고정하고 판매 시점만 바꾼다.',
  kind:'playtest',outcome:'supported',source:contractHash(['source',i]),proof:contractHash(['proof',i]),...extra};
}
function fixture(t){
 const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'pattern-'));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const repo=path.join(tmp,'game'),library=path.join(tmp,'memory');
 fs.mkdirSync(repo);
 return {repo,library,out:path.join(tmp,'plan')};
}
const rate=rows=>patternConfidence(rows.map(r=>({...r,id:contractHash(r)})))[0];

test('scores use independent project groups and do not reward copied proofs or repeated builds',()=>{
 const rows=[row(1),row(2,{project:'shop-1'}),row(3,{proof:row(2).proof}),row(4,{project:'shop-3'})];
 assert.equal(rate(rows).score,67);
 assert.deepEqual(rate(rows),rate(rows.toReversed()));
 assert.equal(rate(rows).votes.supported,1);
 rows.push(row(5,{project:'shop-1',outcome:'refuted'}));
 assert.equal(rate(rows).score,50);
 assert.equal(rate(rows).votes.mixed,1);
 assert.equal(rate(rows).level,'mixed');
 assert.equal(rate([row(1,{outcome:'inconclusive'})]).score,null);
 assert.equal(rate([row(1,{outcome:'refuted'})]).level,'refuted');
});
test('separate genres, mechanics and hypotheses; do not promote generic, unresolved or sim-only results',()=>{
 const sim=[1,2,3].map(i=>row(i,{kind:'sim'}));
 assert.equal(rate(sim).level,'tentative');
 const played=[...sim,row(4,{kind:'prototype'})];
 assert.equal(rate(played).level,'replicated');
 assert.equal(rate([...played,row(5,{outcome:'inconclusive'})]).level,'tentative');
 assert.equal(rate(played.map(r=>({...r,hypothesis:'거래의 사전 기대 조건을 만족한다.'}))).level,'tentative');
 assert.equal(patternConfidence([...played,row(5,{genre:'puzzle'}),row(6,{mechanic:'state'}),row(7,{hypothesis:'다른 가설'})]).length,4);
});
test('approved counterexample updates graph, GDD, exported steps and tasks without mutating an approved plan',t=>{
 const o=fixture(t),{library}=o;
 const query=()=>runLessons(['patterns','--library',library,'--genre','management','--mechanic','trade']);
 const make=()=>draft('상점 경영',o);
 assert.deepEqual(query(),[]);
 for(const i of [1,2,3])submit(library,{row:row(i,{kind:i===2?'sim':'playtest'})});
 const before=make();
 assert.deepEqual(query(),graph(library).patterns);
 assert.equal(query()[0].score,80);
 assert.match(before.markdown,/반복 재현/);
 const trade=x=>x.project.tasks.find(t=>t.task_id.endsWith('-trade'));
 assert.match(trade(before).objective,/기준안/);
 emit(before,o.out,o.repo);
 const read=()=>JSON.parse(fs.readFileSync(path.join(o.out,'plan.json'),'utf8'));
 assert.equal(read().steps.find(s=>s.id==='trade').patterns[0].score,80);
 const rejected=submit(library,{row:row(4,{outcome:'refuted'})});
 resolveBatch(library,[{id:rejected.id,decision:'dismiss'}]);
 const pending=submit(library,{row:row(5,{hypothesis:' '+row(1).hypothesis,outcome:'refuted'})});
 assert.equal(pending.status,'PENDING');
 assert.deepEqual(make(),before);
 resolveBatch(library,[{id:pending.id,decision:'approve'}]);
 const after=make();
 assert.equal(query()[0].score,67);
 assert.equal(query()[0].evidence.length,4);
 assert.match(after.markdown,/결과 상충/);
 assert.match(trade(after).success_criteria[0],/두 결과를 비교/);
 assert.equal(after.project.steps.find(s=>s.id==='trade').patterns[0].action,'mixed');
 assert.notEqual(after.project.design_sha256,before.project.design_sha256);
 assert.equal(read().design_sha256,before.project.design_sha256);
 assert.equal(draft('상점 경영',{...o,lessons:false}).design.patterns,undefined);
 assert.equal(draft({concept:'상점',forbidden:['trade']},o).design.patterns,undefined);
});
test('M9 reports and closed experiments combine when the profile names the same hypothesis',t=>{
 const o=fixture(t);
 const {genre,mechanic,hypothesis}=row(1);
 const save=(name,obj)=>{
  const file=path.join(o.repo,name);
  fs.writeFileSync(file,JSON.stringify(obj));
  return file;
 };
 const sha256=fileHash(save('log.json',{input:'private'}));
 const report=save('report.json',{build:'v1',checks:['loop','choice','retry'].map(id=>id==='choice'?
  {id,expected:'expected',observed:'private',next:'again',evidence:'log.json',sha256,status:'pass'}:
  {id,status:'unknown'})});
 const profile={project:'game-one',genre,mechanic,hypothesis};
 assert.equal(collect([report],{...o,profile}).items[1].status,'SAVED');
 fs.mkdirSync(path.join(o.repo,'design'));
 fs.writeFileSync(path.join(o.repo,'design/gdd.md'),'# Test\n## Loop\n');
 const card=save('EXP-001.json',{id:'EXP-001',question:'판매 행동이 결과를 바꾸는가?',
  sot_anchor:{'design/gdd.md':['Loop']},origin:'GDD',hypothesis,
  falsified_if:'두 전략의 수입이 동일하게 나온다.',rung:'sim',
  measures:[{id:'M1',type:'sim',what:'두 전략의 수입 차이',check:'node test.mjs'}],
  scope:{paths:['prototype/rules']},budget:{tasks:1},
  verdict:{result:'supported',at:'2026-02-01',measures:{M1:'25%'},next:'추가 검증을 진행한다.'}});
 const opts={...o,profile:{...profile,project:'game-two'}};
 assert.equal(collect([card],opts).items[0].status,'SAVED');
 assert.equal(collect([card],opts).items[0].status,'EXISTS');
 const x=draft('상점 경영',o);
 assert.equal(x.design.patterns.length,1);
 assert.equal(x.design.patterns[0].score,75);
 assert.equal(x.design.patterns[0].records,2);
 assert.doesNotMatch(JSON.stringify(x),/private|log\.json/);
});
test('transfer requires fresh evidence and human tests remain in the integration gate',t=>{
 const o=fixture(t);
 for(const i of [1,2,3])saveLesson(o.library,row(i,{kind:'human-experiment'}));
 const x=draft({concept:'퍼즐 게임',required:['trade']},o);
 assert.equal(x.design.patterns[0].action,'transfer');
 const main=x.project.tasks.at(-1);
 assert.deepEqual(main.execution.evidence.AC4,['human']);
 assert.match(main.success_criteria[3],/다른 장르/);
 assert.doesNotMatch(x.project.tasks.find(t=>t.task_id.endsWith('-trade')).objective,/기준안/);
 const dir=path.join(o.library,'lessons-v1'),file=path.join(dir,fs.readdirSync(dir)[0]);
 const item=JSON.parse(fs.readFileSync(file,'utf8'));
 item.row.outcome='refuted';
 fs.writeFileSync(file,JSON.stringify(item));
 assert.throws(()=>runLessons(['patterns','--library',o.library]),/HASH_MISMATCH/);
 assert.throws(()=>draft('상점',o),/HASH_MISMATCH/);
});

test('S5 generated integration checks and legacy templates are not replicated design evidence',t=>{
 const o=fixture(t);
 const main=draft('상점 경영',o).project.tasks.at(-1);
 const old='시작부터 목표 달성과 재시작까지 진행할 수 있다.';
 assert.match(main.learning.targets.AC2.hypothesis,/trade/);
 for(const hypothesis of [old,main.learning.targets.AC2.hypothesis,'사용자 플레이에서 의도한 경험이 확인된다.']){
  const rows=[1,2,3].map(i=>row(i,{hypothesis,mechanic:'state'}));
  assert.equal(rate(rows).level,'tentative');
  assert.equal(rate(rows).score,null);
  assert.equal(rate(rows).generic,true);
 }
 for(const i of [1,2,3])saveLesson(o.library,row(i,{hypothesis:old,mechanic:'state'}));
 const next=draft('상점 경영',o);
 assert.doesNotMatch(next.markdown,/반복 재현|80\/100/);
 assert.equal(next.project.steps.find(x=>x.id==='state').patterns[0].action,'tentative');
});

test('S5 distinct falsification criteria cannot establish replication',()=>{
 const rows=[1,2,3].map(i=>row(i,{falsified_if:'수입 차이가 5% 미만이다.'}));
 assert.equal(rate(rows).level,'replicated');
 rows[2].falsified_if='수입 차이가 20% 미만이다.';
 assert.equal(rate(rows).level,'tentative');
 assert.equal(rate(rows).score,null);
 assert.deepEqual(rate(rows),rate(rows.toReversed()));
 rows[2].outcome='refuted';
 assert.equal(rate(rows).level,'mixed');
});

test('S13 withdrawal recomputes independent votes without rewriting an emitted plan',t=>{
 const o=fixture(t),saved=[1,2,3].map(i=>saveLesson(o.library,row(i)));
 const before=draft('상점 경영',o);
 assert.equal(before.design.patterns[0].level,'replicated');
 emit(before,o.out,o.repo);
 const hashes=()=>fs.readdirSync(o.out,{recursive:true}).map(f=>path.join(o.out,f))
  .filter(f=>fs.statSync(f).isFile()).map(fileHash);
 const original=hashes();
 runLessons(['withdraw',saved[0].id,'--reason','obsolete','--library',o.library]);
 const after=draft('상점 경영',o);
 assert.equal(after.design.patterns[0].level,'tentative');
 assert.equal(after.design.patterns[0].score,75);
 assert.ok(!JSON.stringify(after).includes(saved[0].id));
 assert.deepEqual(hashes(),original);
 assert.equal(submit(o.library,{row:row(1)}).status,'WITHDRAWN');
 assert.throws(()=>submit(o.library,{row:row(1,{mechanic:'state'})}),/LESSON_WITHDRAWN/);
});
