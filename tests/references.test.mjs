import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {execFileSync} from 'node:child_process';
import {graph,lookup,ingest} from '../scripts/lib/reference-graph.mjs';
import {draft} from '../scripts/concept.mjs';

function fixture(t){
 const repo=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-refs-')));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 const library=path.join(repo,'library');
 const note={id:'RQ-002',question:'자원 보상을 다음 행동에 어떻게 투자하는가?',
  refs:[{id:'REF-1',url:'https://example.org/info',retrieved_at:'2026-01-02',source_type:'developer',
   evidence_kind:'reported',claim:'플레이어는 퍼즐을 마치고 다음 날의 보상을 정한다.'}],
  findings:[{id:'F1',kind:'pattern',statement:'해결한 퍼즐의 보상은 다음 날에 받는다.',refs:['REF-1']}],
  stopped_because:'테스트용 가상 자료 한 건'};
 const bindings=[{game:'Test Clock',aliases:['시계 예시'],genre:'puzzler',mechanic:'day',finding:'F1'}];
 return {repo,library,note,bindings};
}
test('seed: title, alias, genre, mechanic and cross-genre context',t=>{
 const o=fixture(t),g=graph(o.library);
 assert.equal(lookup(g,{game:'스타듀밸리',genre:'farm',mechanic:'gather'}).length,1);
 assert.equal(lookup(g,{game:'Stardew Valley',mechanic:'deck'}).length,0);
 const x=draft('슬더스 같은 게임',o);
 assert.ok(x.project.steps.some(s=>s.id==='run'&&s.research.length));
 assert.match(x.markdown,/646570/);
 assert.ok(x.design.probes.length);
 assert.ok(x.project.tasks.at(-1).success_criteria[1].includes(x.design.probes[0].question));
 assert.ok(x.markdown.includes(x.design.probes[0].question));
 assert.doesNotMatch(x.markdown,/413150/);
 const y=draft('탐험 중 카드 조합',o);
 assert.ok(y.design.research.some(r=>r.mechanic==='deck'&&r.match==='mechanic'));
 assert.ok(!y.project.steps.some(s=>s.id==='run'));
 assert.ok(draft('스타듀밸리처럼 제작 없이 농사',o).project.steps.every(s=>s.id!=='craft'));
 assert.equal(draft('슬더스 같은 게임',{...o,research:false}).status,'BLOCKED');
});
test('a separate CLI process can reuse a note and cite it in a generated task',t=>{
 const {repo,library,note,bindings}=fixture(t);
 const write=(name,obj)=>fs.writeFileSync(path.join(repo,name),JSON.stringify(obj));
 write('note.json',note);write('bindings.json',bindings);
 const cli=(file,...args)=>JSON.parse(execFileSync(process.execPath,[fileURLToPath(new URL('../scripts/'+file+'.mjs',import.meta.url)),...args],
  {cwd:repo,encoding:'utf8',env:{...process.env,HFGS_HOME:path.dirname(library)}}));
 const load=()=>cli('references','import','note.json','bindings.json');
 const result=load();
 assert.ok(result.added);assert.equal(load().added,false);
 assert.equal(cli('references','query','--game','시계 예시').length,1);
 const game=path.join(repo,'game');
 fs.mkdirSync(game);
 const out=path.join(repo,'result');
 const x=cli('concept','퍼즐 게임','--repo',game,'--out',out);
 const json=file=>JSON.parse(fs.readFileSync(path.join(out,file),'utf8'));
 const task=json('tasks/'+x.id+'-day.json');
 const plan=json('plan.json');
 assert.equal(task.reference_evidence[0].id,result.hash+'#RQ-002/F1');
 assert.equal(task.design_context.design_sha256,plan.design_sha256);
 assert.ok(plan.steps.some(s=>s.id==='day'&&s.research[0]===task.reference_evidence[0].id));
 assert.match(fs.readFileSync(path.join(out,'GDD.md'),'utf8'),/https:\/\/example.org\/info/);
 assert.equal(fs.readdirSync(game).length,0);
});
test('new evidence is scoped, changes the contract and respects prohibitions',t=>{
 const o=fixture(t),{library,note,bindings}=o;
 const concept='퍼즐 게임';
 const before=draft(concept,o);
 ingest(note,bindings,library);
 const after=draft(concept,o);
 assert.notEqual(after.project.design_sha256,before.project.design_sha256);
 assert.deepEqual(before,draft(concept,{...o,research:false}));
 assert.ok(!draft({concept,forbidden:['day']},o).project.steps.some(s=>s.id==='day'));
 const unknown=draft({concept,references:['Other']},o);
 assert.ok(unknown.design.warnings.length);
 assert.ok(!unknown.project.steps.some(s=>s.id==='day'));
 assert.equal(draft({concept:'작은 게임',references:['TEST CLOCK']},o).design.genres[0],'puzzler');
 note.findings[0].kind='anti-pattern';
 ingest(note,bindings,library);
 const held=draft(concept,o);
 assert.ok(!held.project.steps.some(s=>s.id==='day'));
 assert.match(held.markdown,/반례/);
});
test('inferences, invalid records, conflicting aliases and tampering cannot authorize a suggestion',t=>{
 const o=fixture(t),{library,note,bindings}=o;
 const bind=patch=>ingest(note,[{...bindings[0],...patch}],library);
 assert.throws(()=>bind({mechanic:'fake'}),/UNKNOWN_MECHANIC/);
 assert.throws(()=>bind({genre:'unknown'}),/UNKNOWN_GENRE/);
 assert.throws(()=>bind({finding:'F2'}),/UNSUPPORTED_FINDING/);
 assert.throws(()=>bind({aliases:['슬더스']}),/AMBIGUOUS_GAME/);
 note.findings[0].kind='open';
 assert.throws(()=>bind({}),/UNSUPPORTED_FINDING/);
 note.findings[0].kind='pattern';
 note.refs[0].evidence_kind='inferred';
 const result=bind({});
 assert.ok(!draft('퍼즐',o).project.steps.some(s=>s.id==='day'));
 fs.writeFileSync(path.join(library,result.hash+'.json'),'{}');
 assert.throws(()=>graph(library),/HASH_MISMATCH/);
});
