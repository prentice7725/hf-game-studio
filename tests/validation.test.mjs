import test from 'node:test';
import assert from 'node:assert/strict';
import {autoAcceptance,criteriaFiles,loadKinds} from '../scripts/task.mjs';
import {parseArgs} from '../tools/screenshot.mjs';
import {checkScenario,runScenario} from '../tools/godot-playtest.mjs';
import {renderGeometry} from '../tools/geometry.mjs';
import {runSuite,compareRuns} from '../tools/simulation-runner.mjs';
import suite from '../examples/simulation/vectors.json' with {type:'json'};
import {simulate} from '../examples/simulation/model.mjs';

test('승인 화면과 벡터는 검사 기준으로 보호하고 화면 차이 허용치를 전달한다',()=>{
 const kind=loadKinds().kinds['web-prototype'];
 const s={file:'index.html',selector:'body',baseline:'approved.png',max_diff:0.001};
 const input={task_id:"baseline",screenshot:[s],simulation:{vectors:'vectors.json',models:['a.mjs','b.json']}};
 assert.deepEqual(criteriaFiles(input,kind),['vectors.json','approved.png']);
 const [sim,shot]=autoAcceptance(input,kind);
 assert.deepEqual(sim.slice(2),['vectors.json','a.mjs','b.json']);
 assert.equal(parseArgs(shot.slice(2)).maxDiff,0.001);
 for(const max_diff of [-1,2,'1'])assert.throws(()=>autoAcceptance({screenshot:{...s,max_diff}},kind));
 assert.throws(()=>parseArgs(['--file','a','--selector','body','--max-diff','1']));
});

test('절차적 SVG는 같은 규격에서 동일하며 범위 안의 파일만 검증한다',()=>{
 const kind=loadKinds().kinds['art-procedural'];
 const input={kind:'art-procedural',assets_manifest:'manifest.json',scope:{paths:['dial.svg']}};
 assert.deepEqual(autoAcceptance(input,kind)[0].slice(2),['manifest.json','--procedural','--only','dial.svg']);
 assert.throws(()=>autoAcceptance({...input,asset_files:['other.svg']},kind));
 const spec={size:64,count:8,color:'#456abc'};
 for(const shape of ['ticks','star','polygon']){
  const svg=renderGeometry({...spec,shape});
  assert.equal(svg,renderGeometry({...spec,shape}));
  assert.match(svg,/viewBox="0 0 64 64"/);
 }
 assert.throws(()=>renderGeometry({...spec,count:1}));
 assert.throws(()=>renderGeometry({...spec,color:'red"'}));
});

test('시드 재실행, 허용 오차, 모델 간 차이, 중복 벡터와 비정상 수치',async()=>{
 const {failures,results}=await runSuite(suite,simulate);
 assert.deepEqual(failures,[]);
 let n=0;
 const random=await runSuite(suite,(input,seed)=>({...simulate(input),extra:seed+n++}));
 assert.equal(random.failures.length,3);
 assert.equal(random.failures[1].seed,17);
 const other=structuredClone(results);
 other.full.stored+=1e-8;
 assert.deepEqual(compareRuns(suite,results,other),[]);
 other.full.stored+=1;
 assert.equal(compareRuns(suite,results,other)[0].id,'full');
 await assert.rejects(runSuite({cases:[...suite.cases,suite.cases[0]]},simulate));
 assert.equal((await runSuite(suite,()=>({stored:NaN}))).failures.length,3);
});

function driver(){
 const calls=[];
 let reads=0;
 const call=async(name,{op,params})=>{
  calls.push({op,params});
  if(op==='get_ui_elements'){
   reads++;
   const elements=['Source','Target'].map((name,i)=>({name,text:reads>3?'ready':'busy',visible:true,
    global_rect:{position:{x:20*i,y:0},size:{x:10,y:10}}}));
   return {text:JSON.stringify({elements})};
  }
  return {text:'{}'};
 };
 return {calls,call,log:()=>{},sleep:async()=>{},maxSteps:4};
}
const scenario=steps=>checkScenario({name:'test',steps});

test('입력 시나리오가 이동 경로, 누름과 해제, 대기 결과를 검증한다',async()=>{
 const d=driver();
 const steps=[{wait_until:{Target:'ready'}},{drag_from_to:{from:'Source',to:'Target',steps:2}},
  {hover:'Target'},{wheel:{at:'Target',direction:'up'}},{key:'Enter'},{pan:{from:{x:1,y:2},to:'Source',steps:1}}];
 assert.equal((await runScenario(scenario(steps),d)).ok,true);
 const mouse=d.calls.filter(c=>c.op==='input_mouse').map(c=>c.params);
 assert.deepEqual(mouse.slice(0,5).map(m=>m.position.x),[5,5,15,25,25]);
 assert.deepEqual(mouse.filter(m=>m.pressed).map(m=>m.button),['left','wheel_up','middle']);
 assert.deepEqual(d.calls.filter(c=>c.op==='input_key').map(c=>c.params.pressed),[true,false]);
 for(const bad of [{key:''},{drag:{from:'a',to:'b',steps:0}},{wheel:{at:'x',direction:'left'}},{wait_until:{}}])
  assert.throws(()=>scenario([bad]));
 for(const st of [{hover:'Missing'},{wait_until:{Source:'never'}}])
  assert.equal((await runScenario(scenario([st]),driver())).ok,false);
});

test('노드의 실제 속성을 읽고 수치 허용치와 누락을 구분한다',async()=>{
 const d=driver(),send=d.call;
 d.call=async(n,a)=>a.op==='get_node_info'?{text:JSON.stringify({found:true,properties:{value:2.001,visible:true}})}:send(n,a);
 const check=properties=>({expect_value:{path:'Gauge',properties,tolerance:0.01}});
 assert.equal((await runScenario(scenario([{expect_state:{path:'Gauge',properties:{visible:true}}},check({value:2})]),d)).ok,true);
 for(const bad of [{value:1},{missing:0}])assert.equal((await runScenario(scenario([check(bad)]),d)).ok,false);
 assert.throws(()=>scenario([check({value:'2'})]));
});

test('드래그 도중 오류가 나도 버튼을 놓고 게임을 종료한다',async()=>{
 const d=driver(),send=d.call;
 d.call=async(n,a)=>{
  if(a.params?.event==='motion'&&a.params.position.x>5)throw Error('motion failed');
  return send(n,a);
 };
 await assert.rejects(runScenario(scenario([{drag:{from:'Source',to:'Target'}}]),d),/motion failed/);
 assert.equal(d.calls.at(-2).params.pressed,false);
 assert.equal(d.calls.at(-1).op,'stop');
});
