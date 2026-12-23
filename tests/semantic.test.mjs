import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {draft,draftSemantic} from '../scripts/concept.mjs';
import {graph,ingest,edges} from '../scripts/lib/reference-graph.mjs';
import {search} from '../scripts/lib/semantic-search.mjs';
import {encoder,installed} from '../scripts/lib/semantic-model.mjs';

const magic='서로 다른 마법을 엮었더니 예상치 못한 시너지가 터지는 쾌감';
const vec=(x=0)=>[x,Math.sqrt(1-x*x),...Array(382).fill(0)];
function fixture(t){
 const repo=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-m7-')));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 const library=path.join(repo,'library'),cacheRoot=path.join(repo,'cache');
 const target=graph(library).relations.find(r=>r.mechanic==='deck');
 const calls=[];
 const encode=async ([text])=>{
  calls.push(text);
  return [vec([magic,target.experience].includes(text.slice(7))?1:0)];
 };
 return {repo,library,cacheRoot,calls,encode,semantic:'required',target};
}
test('a semantic hit can explain an otherwise unknown concept without adopting literal card rules',async t=>{
 const o=fixture(t);
 assert.equal(draft(magic,o).status,'BLOCKED');
 const x=await draftSemantic(magic,o);
 assert.equal(x.status,'PROPOSED');
 assert.match(x.markdown,/코사인 유사도/);
 assert.match(x.markdown,/능력 조합/);
 assert.doesNotMatch(x.markdown,/재순환/);
 const step=x.project.steps.find(s=>s.id==='deck');
 const task=x.project.tasks.find(a=>a.task_id===step.task_id);
 assert.equal(step.semantic[0].game,'Slay the Spire');
 assert.equal(step.semantic[0].similarity,1);
 assert.deepEqual(step.semantic,task.reference_evidence);
 assert.match(task.success_criteria[0],/조합 효과/);
 assert.ok(x.project.tasks.at(-1).success_criteria[1].includes(x.design.probes[0].question));
 assert.equal(task.design_context.design_sha256,x.project.design_sha256);
 const mixed=await draftSemantic({concept:magic,genres:['puzzler']},o);
 assert.deepEqual(mixed.design.genres,['puzzler']);
 assert.ok(mixed.project.steps.some(s=>s.id==='puzzle'));
 assert.ok(mixed.project.steps.some(s=>s.id==='deck'));
 assert.notEqual(mixed.project.design_sha256,draft({concept:magic,genres:['puzzler']},o).project.design_sha256);
});
test('titles and opt-outs bypass inference, forbidden mechanics cannot return via embeddings',async t=>{
 const o=fixture(t);
 for(const spec of [{concept:magic,references:['Moonlighter']},{concept:'슬더스'}]){
  assert.deepEqual(await draftSemantic(spec,o),draft(spec,o));
 }
 assert.deepEqual(await draftSemantic(magic,{...o,semantic:'off'}),draft(magic,o));
 assert.deepEqual(await draftSemantic(magic,{...o,research:false}),draft(magic,{...o,research:false}));
 assert.equal(o.calls.length,0);
 const forbidden=await draftSemantic({concept:magic,forbidden:['deck']},o);
 assert.equal(forbidden.status,'BLOCKED');
 assert.equal(forbidden.semantic_status,'excluded');
});
test('document cache is content-addressed, isolated, validated and never stores queries',async t=>{
 const o=fixture(t),index=graph(o.library);
 const a=await search(index,magic,o);
 assert.equal(o.calls.length,1+index.relations.length);
 o.calls.length=0;
 assert.deepEqual(await search(index,magic,o),a);
 assert.deepEqual(o.calls,['query: '+magic]);
 const dir=path.join(o.cacheRoot,fs.readdirSync(o.cacheRoot)[0]);
 const files=fs.readdirSync(dir);
 assert.equal(files.length,index.relations.length);
 for(const f of files)assert.ok(!fs.readFileSync(path.join(dir,f),'utf8').includes(magic));
 fs.writeFileSync(path.join(dir,files[0]),'{}');
 assert.deepEqual(await search(index,magic,o),a);
 assert.equal(o.calls.length,3);
 index.relations[0].experience='바뀐 경험';
 await search(index,magic,o);
 assert.equal(o.calls.length,5);
 await search(index,magic,{...o,library:o.repo});
 assert.equal(o.calls.length,6+index.relations.length);
 await assert.rejects(search(index,magic,{...o,encode:async()=>[[NaN]]}),/INVALID_EMBEDDING/);
});
test('low scores, close alternatives, inferred claims and counterexamples do not justify a new mechanic',async t=>{
 const o=fixture(t);
 const rows=[o.target,{...o.target,mechanic:'day',experience:'다른 경험'}];
 const rank=async (x,y)=>search({relations:rows},magic,{...o,cacheRoot:path.join(o.cacheRoot,String(x)),
  encode:async ([text])=>[vec(text.includes(magic)?1:text.includes('다른')?y:x)]});
 assert.equal((await rank(.80,.3)).reason,'weak');
 assert.equal((await rank(.92,.918)).reason,'ambiguous');
 rows[0]={...o.target,eligible:false};
 assert.equal((await rank(.94,.2)).reason,'unsupported');
 const note={id:'RQ-010',question:'능력의 조합이 선택에 어떤 영향을 주는가?',refs:o.target.sources,
  findings:[{id:'F1',kind:'anti-pattern',statement:'합성 반례로 자동 추천을 막는 사례다.',refs:[o.target.sources[0].id]}],stopped_because:'테스트 자료만 사용'};
 const b={game:'Test',genre:'rogue',mechanic:'deck',finding:'F1'};
 assert.throws(()=>edges({note,bindings:[{...b,transfer:'capacity'}]}),/INVALID_TRANSFER/);
 ingest(note,[b],o.library);
 const result=await draftSemantic(magic,o);
 assert.equal(result.semantic_status,'caution');
 assert.equal(result.status,'BLOCKED');
});
test('local E5 retrieves analogous decisions and rejects an unrelated input',{skip:!installed()},async t=>{
 const o=fixture(t);o.encode=await encoder();
 for(const [concept,mechanic] of [[magic,'deck'],['배에 실을 공간이 모자라 무엇을 남겨두고 갈지 결정하고 싶어','inventory'],
  ['좀 더 위험을 감수해서 큰 보상을 얻을까 아니면 안전하게 빠져나갈까','encounter']]){
  const x=await draftSemantic(concept,o);
  assert.equal(x.design.research?.find(r=>r.match==='semantic')?.mechanic,mechanic);
 }
 assert.equal((await draftSemantic('춤을 추며 박자를 맞추는 리듬 게임',o)).semantic_status,'weak');
});
