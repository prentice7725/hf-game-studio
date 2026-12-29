import {godotBinary} from '../tools/godot-bin.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {fileURLToPath} from 'node:url';
import {execFileSync,spawnSync} from 'node:child_process';
import {draft,emit} from '../scripts/concept.mjs';
import {infer,knowledge,validateGraph} from '../scripts/lib/concept-graph.mjs';
import {hybridDispatch} from '../scripts/lib/hybrid.mjs';
import {plan,start,verify} from '../scripts/task.mjs';
import {run} from '../scripts/persistent.mjs';

function fixture(t){
 const tmp=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-concept-')));
 t.after(()=>fs.rmSync(tmp,{recursive:true,force:true}));
 const repo=path.join(tmp,'game'),out=path.join(tmp,'plan');
 execFileSync('git',['init','-q',repo]);
 execFileSync('git',['-C',repo,'-c','user.name=Test','-c','user.email=test@example.com','commit','--allow-empty','-qm','init']);
 return {repo,out,library:path.join(tmp,'library'),env:{HFGS_HOME:path.join(tmp,'home'),CODEX_THREAD_ID:'01900000-0000-7000-8000-000000000000',
  CODEX_TOOL_CALL_ID:'call1',HFGS_PERSISTENT_CALL:'call1',HFGS_HOST_MODEL:'gpt-6.1-astra',CODEX_HOME:path.join(tmp,'home')}};
}
test('catalog rejects broken edges and cycles',()=>{
 const k=structuredClone(knowledge);
 k.mechanics[0].requires=['unknown'];
 assert.throws(()=>validateGraph(k),/UNKNOWN_MECHANIC/);
 k.mechanics[0].requires=[k.mechanics[0].id];
 assert.throws(()=>validateGraph(k),/CYCLE/);
});
test('all genres produce deterministic, dependency-ordered HYBRID tasks',t=>{
 const opts=fixture(t);
 for(const g of knowledge.genres){
  const spec={concept:'작은 게임',genres:[g.id]};
  const {project:p,design}=draft(spec,opts);
  assert.deepEqual(p,draft(spec,opts).project);
  assert.equal(design.loop,g.loop);
  const seen=new Set();
  for(const task of p.tasks){
   assert.equal(task.execution.mode,'HYBRID');
   assert.ok(task.after.every(id=>seen.has(id)));
   assert.equal(task.design_context.design_sha256,p.design_sha256);
   seen.add(task.task_id);
  }
  assert.equal(p.steps.at(-1).id,'main');
  assert.ok(p.levels.some(level=>level.length>1));
 }
});
test('explicit constraints, optional exclusions, conditional edges and ambiguous requests',t=>{
 const opts=fixture(t);
 const d=infer({concept:'3D 유품 정리사. 전투 없이 물건 조사'});
 assert.ok(d.links.some(e=>e.from==='inspect'&&e.relation==='requires_if'&&e.to==='camera'));
 assert.ok(!infer({concept:'2D 조사'}).mechanics.some(m=>m.id==='camera'));
 for(const concept of ['A cozy farming game without combat','전투 없는 탐험','자동 전투 없이 농사']){
  const x=draft(concept,opts);
  assert.equal(x.status,'PROPOSED');
  assert.ok(!x.design.mechanics.some(m=>m.id==='combat'));
 }
 for(const concept of ['자동 전투, 전투 금지','전투 포함, 전투 불가','멋진 게임','Unity platformer']){
  assert.equal(draft(concept,opts).status,'BLOCKED',concept);
 }
 assert.throws(()=>draft({concept:'농사',id:'../escape'},opts),/INVALID_PROJECT_ID/);
 assert.throws(()=>infer({concept:'농사',required:['fake']}),/UNKNOWN_MECHANIC/);
});
test('proposal goes through both persistent planners with approval and budget intact',t=>{
 const opts=fixture(t),{out,repo}=opts;
 const x=draft('용병단을 운영하고 전투는 자동으로 진행한다. 영구 사망과 유대',opts);
 assert.ok(x.project.steps.some(s=>s.id==='auto'));
 assert.throws(()=>emit(x,path.join(repo,'plan'),repo),/OUTSIDE/);
 emit(x,out,repo);
 assert.throws(()=>emit(x,out,repo),/EEXIST/);
 const file=path.join(out,'run.json');
 assert.throws(()=>run('plan',file,null,{repo,env:{}}),/CODEX_PERSISTENT_REQUIRED/);
 const a=run('plan',file,null,opts),b=run('plan',path.join(out,'parallel.json'),null,opts);
 assert.notEqual(a.digest,b.digest);
 assert.equal(a.summary.allocated,x.project.serial.budget.calls);
 assert.equal(b.summary.allocated,a.summary.allocated);
 assert.ok(a.summary.phases.every(p=>p.hybrid));
 assert.equal(b.summary.orchestration.integration,'batch');
 assert.equal(b.summary.orchestration.graph.at(-1).waits.length,x.project.tasks.length-1);
 assert.deepEqual(x.project.tasks.at(-1).execution.evidence.AC4,['human']);
 assert.equal(execFileSync('git',['-C',repo,'status','--porcelain'],{encoding:'utf8'}),'');
 fs.writeFileSync(file,JSON.stringify({...x.project.serial,budget:{calls:0}}));
 assert.throws(()=>run('plan',file,null,opts),/BUDGET/);
});
test('CLI emits design only for blocked input and protects an existing game',t=>{
 const {repo,out}=fixture(t);
 const cli=fileURLToPath(new URL('../scripts/concept.mjs',import.meta.url));
 const result=spawnSync(process.execPath,[cli,'자동 전투, 전투 금지','--out',out],{cwd:repo});
 assert.equal(result.status,1);
 assert.deepEqual(fs.readdirSync(out).sort(),['GDD.md','design.json']);
 fs.mkdirSync(path.join(repo,'prototype','example'),{recursive:true});
 assert.equal(draft({id:'example',concept:'농장'},{repo}).status,'BLOCKED');
});
test('generated web command fails closed before implementation, on skipped and broken tests, then passes',t=>{
 const opts=fixture(t),{repo}=opts;
 const p=draft('농장 경영',opts).project;
 const x=draft('농장 경영',opts);
 emit(x,opts.out,repo);
 const file=path.join(opts.out,'run.json');
 const {digest}=run('plan',file,null,opts);
 assert.throws(()=>run('next',file,null,opts),/APPROVAL_REQUIRED/);
 const active=run('approve',file,digest,opts);
 assert.equal(active.task_id,p.tasks[0].task_id);
 const [cmd,...args]=p.tasks[0].acceptance_commands[0];
 const check=()=>spawnSync(cmd,args,{cwd:repo,encoding:'utf8'}).status;
 assert.equal(check(),1);
 const [src,spec]=p.tasks[0].scope.paths.map(f=>path.resolve(repo,f));
 fs.mkdirSync(path.dirname(src),{recursive:true});
 fs.writeFileSync(src,'export const initial=()=>0;');
 for(const [body,expected] of [["test.skip('state',()=>{});",1],["test('state',()=>assert.equal(initial(),1));",1],["test('state',()=>assert.equal(initial(),0));",0]]){
  fs.writeFileSync(spec,"import test from 'node:test';import assert from 'node:assert';import {initial} from './state.mjs';"+body);
  assert.equal(check(),expected);
 }
 const result=verify(p.tasks[0],opts);
 assert.ok(result.ok,JSON.stringify(result).slice(0,600));
 const changed={...p.tasks[0],design_context:{...p.tasks[0].design_context,goal:'수정'}};
 fs.writeFileSync(active.task,JSON.stringify(changed));
 assert.throws(()=>run('next',file,null,opts),/CAMPAIGN_CHANGED/);
});

test('Godot 4 slice uses a real headless SceneTree when available',t=>{
 const bin=godotBinary({fallback:'godot'});
 if(spawnSync(bin,['--version'],{timeout:15000}).error?.code==='ENOENT')return t.skip('Godot not installed');
 const opts=fixture(t),p=draft('3D 유품 정리사',opts).project;
 const [cmd,...args]=p.tasks[0].acceptance_commands[0];
 const [src,spec,project]=p.tasks[0].scope.paths.map(f=>path.resolve(opts.repo,f));
 fs.mkdirSync(path.dirname(src),{recursive:true});
 fs.writeFileSync(project,'config_version=5\n[application]\nconfig/name="Test"\n');
 fs.writeFileSync(src,'extends RefCounted\nstatic func initial():\n    return 0\n');
 fs.writeFileSync(spec,'extends SceneTree\nfunc _initialize():\n    if preload("res://state.gd").initial() == 0:\n        print("HFGS_PASS")\n    quit()\n');
 const r=spawnSync(cmd,args,{cwd:opts.repo,encoding:'utf8'});
 assert.equal(r.status,0,r.stderr);
});

test('S5 Korean words, English exclusions and engine names respect boundaries',t=>{
 const opts=fixture(t);
 const shop=draft('장비 거래가 핵심인 상점 경영 게임',opts);
 assert.equal(shop.status,'PROPOSED');
 assert.ok(shop.design.required.includes('trade'));
 const card=shop.project.tasks.find(t=>t.task_id.endsWith('-trade'));
 const {delegate}=hybridDispatch(plan(card,{repo:opts.repo,host:'codex',baselineWarning:false}));
 assert.ok(card.design_context);
 assert.deepEqual(delegate.design_context,card.design_context);
 assert.ok(!shop.design.forbidden.includes('trade'));
 for(const concept of ['A cozy farming game without any combat','Farming with no real-time combat','Farming: exclude all direct combat']){
  const x=draft(concept,opts);
  assert.equal(x.status,'PROPOSED');
  assert.ok(x.design.forbidden.includes('combat'),concept);
  assert.ok(!x.project.tasks.some(a=>a.task_id.endsWith('-combat')));
 }
 const mixed=infer({concept:'Farming without any combat but with trade and inventory'});
 assert.deepEqual(mixed.forbidden,['combat']);
 assert.ok(mixed.required.includes('trade')&&mixed.required.includes('inventory'));
 assert.ok(infer({concept:'without any combat',required:['combat']}).required.includes('combat'));
 assert.equal(draft('A community garden management game',opts).status,'PROPOSED');
 assert.equal(draft('A Unity game about farming',opts).status,'BLOCKED');
 assert.equal(draft('Unreal Engine 5 farming',opts).status,'BLOCKED');
 assert.equal(infer({concept:'비전투 중심 탐험'}).forbidden.includes('combat'),true);
});

test('S12 prototype labels and prerequisite paths do not spend review calls',t=>{
 const opts=fixture(t),{repo,out}=opts;
 for(const engine of ['web','godot']){
  const x=draft({id:'shop',concept:'장비 거래가 핵심인 상점 경영 게임',engine},opts);
  const p=x.project;
  for(const key of ['inventory','trade']){
   const task=p.tasks.find(a=>a.task_id==='shop-'+key);
   const route=patch=>plan({...task,...patch},{repo,host:'codex'}).execution.hybrid;
   const clean=route({});
   assert.deepEqual([clean.tier,clean.implementation,clean.review,clean.calls],['STANDARD','subagent','self',0]);
   const legacy=structuredClone(task);
   delete legacy.design_context.routing_version;
   assert.equal(route(legacy).calls,2);
   for(const patch of [
    {objective:task.objective+' 저장 슬롯 호환성 변경'},
    {success_criteria:['AC1: 결제 재화 차감']},
    {allow_out_of_scope:['src/Inventory.ts']},
    {execution:{...task.execution,risk:'high'}}
   ])assert.equal(route(patch).review,'cross_family');
   assert.equal(route({execution:{...task.execution,review:'independent'}}).review,'independent');
  }
  assert.equal(p.steps.at(-1).route.tier,'RELEASE');
  if(engine==='web'){
   emit(x,out,repo);
   for(const filename of ['run.json','parallel.json']){
    const {summary}=run('plan',path.join(out,filename),null,opts);
    assert.equal(summary.allocated,3);
    assert.equal(summary.allocated,p.serial.budget.calls);
   }
  }
 }
});
test('S12 concept verification recognizes only its own prototype inventory files',t=>{
 const opts=fixture(t),{repo}=opts;
 const x=draft({id:'shop',concept:'장비 거래가 핵심인 상점 경영 게임'},opts);
 const task=x.project.tasks.find(a=>a.task_id==='shop-inventory');
 start(task,{...opts,host:'codex'});
 const [src,spec]=task.scope.paths.map(f=>path.resolve(repo,f));
 fs.mkdirSync(path.dirname(src),{recursive:true});
 fs.writeFileSync(src,'export const initial=()=>0;');
 fs.writeFileSync(spec,"import test from 'node:test';import assert from 'node:assert';import {initial} from './inventory.mjs';test('start',()=>assert.equal(initial(),0));");
 const result=verify(task,opts);
 assert.equal(result.ok,true,JSON.stringify(result.errors));
 assert.equal(result.review_command,null);
 fs.writeFileSync(path.join(repo,'SaveManager.ts'),'changed');
 assert.ok(verify(task,opts).errors.some(e=>e.startsWith('HYBRID_RISK_CHANGED')));
});

test('S12 CLI distinguishes missing embeddings from opt-out without changing execution plans',t=>{
 const {repo,out,env}=fixture(t);
 let baseline;
 for(const [flag,status] of [['','model_not_installed'],['--no-semantic','disabled'],['--no-research','research_disabled']]){
  const dest=out+'-'+status;
  const summary=JSON.parse(execFileSync(process.execPath,['scripts/concept.mjs','장비 거래가 핵심인 상점 경영 게임','--repo',repo,'--out',dest,...(flag?[flag]:[])],{env:{...process.env,...env},encoding:'utf8'}));
  const read=name=>JSON.parse(fs.readFileSync(path.join(dest,name),'utf8'));
  assert.equal(summary.semantic,status);
  assert.deepEqual(read('plan.json').retrieval,summary.retrieval);
  const plans=[read('run.json'),read('parallel.json')];
  baseline??=plans;
  assert.deepEqual(plans,baseline);
 }
});

test('S20 genre boundaries and scoped negatives in Korean and English',()=>{
 const genres=concept=>infer({concept}).genres;
 assert.deepEqual(genres('농장 게임, 상점은 제외'),['farm']);
 assert.deepEqual(genres('history of interaction in a supermarket workshop'),[]);
 assert.ok(genres('A farming game about mercenaries and exploration').includes('expedition'));
 assert.ok(genres('A farming game about mercenaries and exploration').includes('explore'));
 assert.ok(genres('deck-building roguelike').includes('deckbuilding'));
 for(const concept of ['farming avoids combat but includes trade','neither combat nor inventory, with trade']){
  const d=infer({concept});
  assert.ok(d.forbidden.includes('combat'));
  assert.ok(d.required.includes('trade'));
  if(concept.startsWith('neither'))assert.ok(d.forbidden.includes('inventory'));
 }
 assert.deepEqual(genres('neither action nor puzzle, with farming'),['farm']);
});

test('S21 English plural genres and Korean alternatives stay scoped',()=>{
 for(const [word,id] of [['detectives','investigation'],['visual novels','story'],['stories','story']]){
  assert.ok(infer({concept:word}).genres.includes(id));
  assert.ok(!infer({concept:'pre'+word+'suffix'}).genres.includes(id));
 }
 assert.deepEqual(infer({concept:'상점이 아닌 농장'}).genres,['farm']);
 assert.deepEqual(infer({concept:'농사가 아니라 추리'}).genres,['investigation']);
 const d=infer({concept:'전투가 아니라 거래, 수확이 아닌 조사'});
 assert.ok(d.forbidden.includes('combat')&&d.forbidden.includes('grow'));
 assert.ok(d.required.includes('trade')&&d.required.includes('inspect'));
});
