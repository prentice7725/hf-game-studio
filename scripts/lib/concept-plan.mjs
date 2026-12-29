import {advice,integrationHypothesis,experienceHypothesis} from './pattern-confidence.mjs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {category} from './lesson-store.mjs';
import {plan} from '../task.mjs';
import {describePlan,waves} from '../wave.mjs';
import {contractHash} from './execution.mjs';

const runner=fileURLToPath(new URL('../check-slice.mjs',import.meta.url));

// Decompose the playable slice into engine-specific methods. A primitive owns
// its implementation and test; only the integration method writes the entry scene.
export function decompose(d,id,repo,{learn=true,library}={}){
 const godot=d.engine==='godot',ext=godot?'gd':'mjs',root='prototype/'+id;
 const steps=[],tasks=[],plans=[],known=new Set();
 const file=key=>root+'/'+key+'.'+ext;
 const taskId=key=>id+'-'+key;
 const actors=d.mechanics.map(m=>m.id);
 const design_sha256=contractHash(d);
 const design_context={routing_version:2,design_sha256,concept:d.concept,loop:d.loop,goal:d.goal,forbidden:d.forbidden,
  modules:actors,dimension:d.dimension,engine:d.engine,
  contract:'state에서 초기 상태와 명령 형식을 정의한다. 규칙 모듈은 (state, action) 입력으로 {state, events}를 반환한다. 화면과 실제 입력은 main에서 연결한다.'};
 const retest=row=>row.retest+(row.falsified_if?' 반증 조건 — '+row.falsified_if:'');
 function primitive(key,needs,objective,criterion,extra=[],visual=false){
  if(known.has(key)||needs.some(n=>!known.has(n)))throw Error('INVALID_DEPENDENCIES: '+key);
  const source=file(key),test=file(key+'.test');
  const paths=[source,test,...extra];
  const check=['node',runner,d.engine,root,key,...(visual?actors:[])];
  const success=['AC1: '+criterion+' 정상·경계 사례를 실행 테스트로 검증한다.'];
  const evidence={};
  const lessons=(d.lessons??[]).filter(r=>visual||r.mechanic===key);
  const patterns=(d.patterns??[]).filter(p=>visual||p.mechanic===key);
  if(patterns.length&&!visual){
   for(const action of new Set(patterns.filter(p=>!p.human).map(p=>p.action)))
    success[0]+=' '+advice(action);
   if(patterns.some(p=>['mixed','refuted'].includes(p.action)))objective+=' 반례를 먼저 재현하고 대안을 비교한다.';
   else if(patterns.some(p=>p.action==='replicated'))objective+=' 반복 재현된 패턴을 기준안으로 검토한다.';
  }
  if(lessons.length&&!visual){
   objective+=' 이전 검증 기록을 검토하고 이번 조건에 맞춘 재검사 방법을 기록한다.';
   const simulations=lessons.filter(r=>r.kind==='sim');
   if(simulations.length)success[0]+=' 시뮬레이션 재검증 — '+simulations.map(retest).join(' / ');
   if(lessons.some(r=>r.outcome==='refuted'&&category(r.kind)!=='human'))success[0]+=' 이전 실패 조건의 회귀 사례를 포함한다.';
  }
  if(visual){
   success.push('AC2: 실제 입력으로 시작부터 목표 달성 후 재시작까지 확인한다. '+d.goal,
    'AC3: '+d.dimension+' 플레이 화면의 가림, 조작 피드백과 읽기 쉬운 상태 표시를 확인한다.');
   if(d.probes?.length)success[1]+=' '+d.probes.map(p=>p.question).join(' ');
   evidence.AC2=['playtest'];evidence.AC3=['visual'];
   const retests=lessons.filter(r=>category(r.kind)==='playtest');
   if(retests.length)success[1]+=' 이전 사례 재검증 — '+retests.map(retest).join(' / ');
   for(const action of new Set(patterns.filter(p=>p.playtest).map(p=>p.action)))
    success[1]+=' '+advice(action);
   const human=lessons.filter(r=>category(r.kind)==='human');
   if(d.experiences.length||human.length){
    success.push('AC4: 사용자 플레이로 경험 가설을 검토한다. '+d.experiences.map(x=>x.measure).join(' '));
    if(human.length)success[3]+=' '+human.map(retest).join(' / ');
    for(const action of new Set(patterns.filter(p=>p.human).map(p=>p.action)))
     success[3]+=' '+advice(action);
    evidence.AC4=['human'];
   }
  }
  const refs=(d.research??[]).filter(r=>r.mechanic===key).map(r=>({
   id:r.evidence,game:r.game,status:r.status,observation:r.statement,match:r.match,genre:r.genre,
   ...(r.match==='semantic'?{similarity:r.similarity,experience:r.experience??r.statement}:{})
  }));
  if(refs.length)objective+=' reference_evidence의 사례와 위험을 검토하고 우리 규칙에 맞게 적용하거나 제외한 이유를 기록한다.';
  const semantic=refs.filter(r=>r.match==='semantic');
  if(semantic.length)objective+=' 원작의 소재를 옮기지 않고 이 컨셉의 선택과 결과로 재해석한다.';
  const patternPlan=patterns.map(({id,genre,mechanic,level,score,action,hypothesis})=>({
   id,genre,mechanic,level,score,action,hypothesis,check:advice(action)
  }));
  const context=patternPlan.length?{patterns:patternPlan}:{};
  const task={design_context,...context,...(lessons.length?{prior_results:lessons}:{}),...(refs.length?{reference_evidence:refs}:{}),task_id:taskId(key),kind:'code',objective,scope:{paths},after:needs.map(taskId),
   context_docs:[],change_profile:'FEATURE',success_criteria:success,acceptance_commands:[check],acceptance_map:{AC1:[check]},
   execution:{version:1,mode:'HYBRID',evidence,...(visual?{risk:'release'}:{})}};
  if(visual&&learn){
   // Integration tests cover the loop, not every individual mechanic.
   // Use catalog identifiers only. Never copy the project brief into shared lessons.
   const loop=actors.filter(k=>!['state','input','feedback'].includes(k)).sort().join(', ');
   const experience=d.experiences.map(x=>x.id).sort().join(', ');
   task.learning={project:id.length>=3?id:'game-'+id,genre:d.genres.length===1?d.genres[0]:null,
    mechanic:'state',targets:{AC2:{hypothesis:[loop,integrationHypothesis].filter(Boolean).join(' · '),retest:'실제 입력으로 목표 달성 후 재시작하고 초기 상태를 대조한다.'},
     ...(evidence.AC4?{AC4:{mechanic:'feedback',hypothesis:[experience,experienceHypothesis].filter(Boolean).join(' · ')}}:{})}};
   if(library)task.learning_library_sha256=contractHash(path.resolve(library));
  }
  const p=plan(task,{repo,host:'codex',baselineWarning:false});
  if(p.unclassified.length)throw Error('UNCLASSIFIED: '+key);
  tasks.push(task);plans.push(p);known.add(key);
  steps.push({id:key,...context,...(lessons.length?{lessons:lessons.map(r=>({id:r.id,outcome:r.outcome,retest:r.retest,...(r.falsified_if?{falsified_if:r.falsified_if}:{})}))}:{}),...(refs.length?{research:refs.map(r=>r.id)}:{}),...(semantic.length?{semantic}:{}),task_id:task.task_id,requires:needs,outputs:paths,method:objective,check:criterion,route:p.execution.hybrid});
 }
 for(const m of d.mechanics){
  const foundation=m.id==='state';
  const method=godot?'Godot 4 GDScript, SceneTree 테스트':'브라우저 ES 모듈, node:test';
  const setup=foundation?(godot?' 독립 project.godot과 입력·이벤트 계약을 만든다.':' DOM에 의존하지 않는 상태·명령·이벤트 계약을 정의한다.'):'';
  const context=foundation?' 목표 루프: '+d.loop:' 선행 모듈: '+m.requires.map(file).join(', ');
  primitive(m.id,m.requires,m.name+' — '+m.method+'. '+method+'.'+setup+context,m.check,
   foundation&&godot?[root+'/project.godot']:[]);
 }
 const entry=godot?'main.tscn':'index.html';
 primitive('main',actors,d.dimension+' '+d.engine+' 최종 통합. '+d.concept+' / '+d.loop+
  ' / '+entry+'에서 모든 모듈을 연결한다. '+(godot?'경로로 장면을 실행한다.':'브라우저 입력과 화면을 연결하고 테스트 가능한 전이를 분리한다.')+
  (d.forbidden.length?' 금지: '+d.forbidden.join(', '):''),'회귀 검사와 전체 루프에서 목표 달성 및 재시작을 검증한다.',[root+'/'+entry],true);
 const levels=waves(plans.map(describePlan)).map(level=>level.map(t=>t.id));
 const hierarchy={goal:d.goal,method:godot?'godot-scene':'web-page',children:[
  ...d.systems.map(s=>({system:s.id,method:s.name,tasks:s.members.map(taskId)})),
  {system:'integration',method:entry,tasks:[taskId('main')]}
 ]};
 const phases=tasks.map(task=>({task:'tasks/'+task.task_id+'.json'}));
 const budget={calls:steps.reduce((n,s)=>n+s.route.calls,0)};
 const serial={id:id+'-seq',budget,phases,completionPolicy:{maxReviewRounds:3,maxPhaseMinutes:120}};
 const parallel={id:id+'-par',budget,phases,orchestration:{mode:'parallel',integration:'batch',local_commits:true,max_concurrent_jobs:3,max_write_workers:3}};
 return {root,hierarchy,steps,tasks,levels,serial,parallel,design_sha256};
}
