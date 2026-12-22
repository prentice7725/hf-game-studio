import test from 'node:test';
import assert from 'node:assert/strict';
import {plan} from '../scripts/task.mjs';
import {dispatch} from '../scripts/studio.mjs';
import {planner,critic,eligiblePlanner} from '../scripts/lib/moonshot.mjs';

const env={HFGS_HOST:'codex',HFGS_HOST_MODEL:'gpt-6.1-astra'};
const options={env,host:'codex',probe:()=>({}),revision:()=>1};
function state(team={}){
 const input={task_id:'idea',kind:'code',objective:'Explore a new choice',scope:{paths:['game.js']},
  success_criteria:['AC1: choice'],context_docs:[],team:{pool:['codex','claude'],specialists:[{role:critic},{role:planner}],...team}};
 return {host:'codex',host_model:env.HFGS_HOST_MODEL,plan:plan(input,{host:'codex'})};
}
function answer(schema){
 const result={deliverable:'proposal',criteria:['AC1'],risks:[]};
 if(schema.properties.ideas)result.ideas=Object.fromEntries(Object.entries(schema.properties.ideas.properties)
  .map(([tier,row])=>[tier,Object.fromEntries(row.required.map(k=>[k,tier+' '+k]))]));
 return {result};
}

test('기획자 제출 → 독립 반론 → 부책임자, 배정 순서와 무관하게 실행한다',async()=>{
 const calls=[];
 const report=await dispatch(state({deputies:1}),{...options,invoke:async(provider,{schema,prompt})=>{
  const input=JSON.parse(prompt);
  calls.push([input.role,provider,input.specialist_reports]);
  return answer(schema);
 }});
 assert.deepEqual(report.pending,[]);
 assert.deepEqual(calls.map(c=>c.slice(0,2)),[[planner,'claude'],[critic,'codex'],['integration-deputy','claude']]);
 assert.equal(calls[0][2],undefined);
 assert.equal(calls[1][2].length,1);
 assert.equal(calls[1][2][0].result.ideas.Moonshot.mechanic,'Moonshot mechanic');
 assert.equal(calls[2][2].length,2);
 assert.equal(report.specialists[0].source_id,'S2');
});

test('불완전한 제안에서는 반론을 보류하고 재시도 시 필요한 호출만 한다',async()=>{
 const s=state(),calls=[];
 const invoke=async(provider,{schema})=>{
  calls.push(provider);
  const response=answer(schema);
  if(calls.length===1)delete response.result.ideas.Impossible;
  if(calls.length===3)response.result.ideas.Moonshot.counterexample=' ';
  return response;
 };
 const first=await dispatch(s,{...options,invoke});
 assert.deepEqual(calls,['claude']);
 assert.equal(first.specialists[0].blocked,true);
 const second=await dispatch(s,{...options,invoke,previous:first,retry:['S2=claude']});
 assert.deepEqual(second.pending,['S1']);
 const last=await dispatch(s,{...options,invoke,previous:second,retry:['S1=codex']});
 assert.deepEqual(last.pending,[]);
 assert.deepEqual(calls,['claude','claude','codex','codex']);
 assert.equal(last.usage.calls,4);
});

test('기획자 모델 제한과 잘못된 배정은 호출 전 검사한다',async()=>{
 assert.throws(()=>state({specialists:[{role:critic}]}),/기획자/);
 assert.throws(()=>state({specialists:[{role:planner},{role:planner}]}),/기획자/);
 assert.equal(eligiblePlanner('grok','grok-example',env),false);
 assert.equal(eligiblePlanner('grok','grok-example',{HFGS_MOONSHOT_GROK_MODELS:'grok-example'}),false);
 assert.equal(eligiblePlanner('gemini','gemini-neon',env),true);
 assert.equal(eligiblePlanner('claude','gpt-6.1-astra',env),false);
 const r=await dispatch(state({pool:['codex'],models:{codex:'gpt-6-luna'}}),{...options,invoke:async()=>{throw Error('unexpected');}});
 assert.equal(r.usage.calls,0);
 assert.equal(r.specialists[0].blocked,true);
});
