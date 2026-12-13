import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {plan,start,verify} from '../scripts/task.mjs';
import {dispatch,main,doctor,smoke} from '../scripts/studio.mjs';
import {resolveReport} from '../scripts/lib/studio-report.mjs';

const env={HFGS_HOST:'codex',HFGS_HOST_MODEL:'gpt-6.1-astra',HFGS_GEMINI_BACKEND:'api',HFGS_GEMINI_MODEL:'gemini-test'};
const task={task_id:'staff',kind:'code',objective:'Implement capacity',scope:{paths:['bag.js']},success_criteria:['AC1: limit'],context_docs:[]};
const state=team=>({task_id:'staff',host:'codex',host_model:env.HFGS_HOST_MODEL,plan:plan({...task,team},{host:'codex'})});
const mock={env,revision:()=>1,probe:()=>({})};
const result={deliverable:'patch',criteria:['AC1'],risks:[]};

test('기본 팀 규모와 명시적 배정 검사',()=>{
 assert.equal(state().plan.team.deputies.length,0);
 assert.equal(plan({...task,difficulty:'hard'}).team.deputies.length,1);
 assert.equal(state({deputies:2}).plan.team.deputies.length,2);
 for(const team of [{deputies:3},{specialists:[]},{pool:['unknown']},{specialists:[{role:'../other'}]},
  {pool:['codex'],specialists:[{role:'writer',provider:'grok'}]},{specialists:[{role:'quality-deputy'}]}])
  assert.throws(()=>state(team));
});

test('네 공급자를 병렬로 호출한 뒤 부책임자 둘이 결과를 각각 검토한다',async()=>{
 const providers=['codex','claude','grok','gemini'];
 const team={specialists:providers.map(provider=>({provider,role:'systems-designer'})),deputies:2};
 let active=0,peak=0,done=0;
 const calls=[];
 const report=await dispatch(state(team),{...mock,invoke:async(id,{prompt})=>{
  const input=JSON.parse(prompt);
  calls.push(id);
  if(input.specialist_reports){
   assert.equal(done,4);
   assert.equal(input.specialist_reports.length,4);
  }else{
   peak=Math.max(peak,++active);
   await new Promise(resolve=>setTimeout(resolve,10));active--;done++;
  }
  return {result};
 }});
 assert.equal(peak,3);
 assert.deepEqual(calls,['codex','claude','grok','gemini-api','claude','grok']);
 assert.equal(report.deputies.length,2);
 assert.equal(report.status,'integration_required');
 assert.deepEqual(report.pending,[]);
});

test('Gemini는 작업별 경로를 우선하고 실패 시 다른 Gemini 경로를 부르지 않는다',async()=>{
 const calls=[];
 const invoke=async(id,{prompt})=>{calls.push([id,JSON.parse(prompt).instructions]);return {result};};
 const pool=['gemini'];
 const cli=await dispatch(state({pool,gemini_backend:'agy'}),{...mock,invoke});
 assert.equal(cli.specialists[0].adapter,'agy');
 const api=await dispatch(state({pool,gemini_backend:'api'}),{...mock,env:{...env,HFGS_GEMINI_BACKEND:'agy'},invoke});
 assert.equal(api.specialists[0].adapter,'gemini-api');
 assert.ok(calls[1][1].some(x=>x.includes('no file access')));
 const fail=await dispatch(state({pool}),{...mock,invoke,probe:()=>{throw Error('offline');}});
 assert.equal(fail.status,'director_required');
 assert.equal(calls.length,2);
 assert.throws(()=>state({gemini_backend:'invalid'}),/gemini_backend/);
});

test('미달 리드와 보류 작업은 호출 전에 차단하고 저장소 변경 시 결과를 버린다',async()=>{
 const invoke=async()=>({result});
 for(const model of [undefined,'gpt-6-luna','gpt-6.1-sol','claude-opus-5-5'])
  await assert.rejects(dispatch(state(),{...mock,env:{...env,HFGS_HOST_MODEL:model},invoke}),/LEAD_|DIRECTOR_CHANGED/);
 await assert.rejects(dispatch({...state(),held:true},{...mock,invoke}),/활성화/);
 let n=0;
 await assert.rejects(dispatch(state(),{...mock,invoke,revision:()=>n++}),/STUDIO_DIRTY/);
});

test('실행 전 후보 교체, 고정 공급자 실패, 잘못된 응답을 구분한다',async()=>{
 const probe=id=>{if(id==='codex')throw Error('missing');return {};};
 const invoke=async()=>({result});
 const report=await dispatch(state(),{...mock,probe,invoke});
 assert.equal(report.specialists[0].provider,'claude');
 const pinned=state({specialists:[{role:'writer',provider:'codex'}],deputies:1});
 const failed=await dispatch(pinned,{...mock,probe,invoke});
 assert.deepEqual(failed.pending,['S1']);
 assert.equal(failed.deputies.length,0);
 assert.equal((await dispatch(state(),{...mock,invoke:async()=>({result:{}})})).status,'director_required');
});

test('실제 워커와 모의 CLI로 start → 배정 → 보고서 저장을 확인한다',async t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'studio '));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const repo=path.join(home,'game');
 fs.mkdirSync(repo);
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});
 git('init','-q');git('-c','user.email=t@example.com','-c','user.name=Test','commit','--allow-empty','-qm','init');
 const bin=path.join(home,'mock.cjs');
 fs.writeFileSync(bin,`const args=process.argv;
 if(args.includes('--help'))console.log('--model --output-format --json-schema --session-id --safe-mode --tools --allowedTools --disallowedTools --permission-mode');
 else if(args.includes('--version'))console.log('mock');
 else {
  const input=JSON.parse(require('fs').readFileSync(0,'utf8'));
  console.log(JSON.stringify({type:'result',subtype:'success',session_id:args[args.indexOf('--session-id')+1],structured_output:{deliverable:input.role,criteria:['AC1'],risks:[]}}));
 }`);
 const prev=process.env.HFGS_CLAUDE_BIN;
 process.env.HFGS_CLAUDE_BIN=bin;
 t.after(()=>{if(prev===undefined)delete process.env.HFGS_CLAUDE_BIN;else process.env.HFGS_CLAUDE_BIN=prev;});
 const e={...env,HFGS_HOME:home};
 const input={...task,team:{pool:['claude'],deputies:1},acceptance_commands:[['node','-e','process.exit(1)']]};
 start(input,{repo,env:e,host:'codex'});
 assert.equal((await main(['plan','staff'],e)).model,env.HFGS_HOST_MODEL);
 const {file}=await main(['run','staff'],e);
 const report=JSON.parse(fs.readFileSync(file,'utf8'));
 assert.equal(report.status,'integration_required',JSON.stringify(report));
 assert.equal(report.specialists[0].result.deliverable,'gameplay-programmer');
 assert.equal(report.deputies[0].result.deliverable,'integration-deputy');
 const check=()=>verify(input,{repo,env:e,checks:()=>[]});
 assert.throws(check,/STUDIO_UNRESOLVED/);
 await assert.rejects(main(['run','staff'],e),/이미 실행/);
 await assert.rejects(main(['resolve','staff','S1=accept:반영'],e),/모든 제출/);
 await main(['resolve','staff','S1=accept:상한 반영','D1=revise:오류 조건 추가'],e);
 assert.equal((await main(['status','staff'],e)).status,'resolved');
 assert.throws(()=>verify(input,{repo,env:{...e,HFGS_HOST_MODEL:'gpt-6.1-sol'}}),/DIRECTOR_CHANGED/);
 assert.doesNotThrow(check);
 fs.appendFileSync(file,' ');
 assert.throws(check,/STUDIO_REPORT_CHANGED/);
});

test('진단은 인증을 단정하지 않고 실호출 점검은 지정한 경로와 빈 저장소만 사용한다',async()=>{
 const rows=doctor(undefined,env,id=>{if(id==='grok')throw Error('offline');return {};});
 assert.equal(rows.find(r=>r.provider==='grok').ready,false);
 assert.ok(rows.every(r=>r.authentication==='unverified'));
 let temp;
 const invoke=async(id,{repo,prompt})=>{
  temp=repo;
  assert.equal(id,'gemini-api');
  assert.deepEqual(fs.readdirSync(repo),['.git']);
  assert.ok(!prompt.includes(task.objective));
  return {result:{...result,deliverable:'OK'},usage:{promptTokenCount:10}};
 };
 assert.equal((await smoke('gemini-api',env,{...mock,invoke})).usage.input_tokens,10);
 assert.equal(fs.existsSync(temp),false);
 await assert.rejects(smoke('grok',{...env,HFGS_HOST_MODEL:'luna'}),/LEAD_/);
});

test('재배정은 지정한 실패 역할과 영향받는 부책임자만 다시 호출하며 사용량을 누적한다',async()=>{
 const s=state({specialists:[{role:'writer',provider:'claude'},{role:'gameplay-programmer'}],deputies:1});
 const calls=[];
 const invoke=async(id,{prompt})=>{
  calls.push(JSON.parse(prompt).role);
  return id==='codex'?{result:{},cost_usd:0.25}:{result,usage:{input_tokens:8}};
 };
 const previous=await dispatch(s,{...mock,invoke});
 assert.deepEqual(previous.pending,['S2']);
 assert.throws(()=>resolveReport(previous,['S1=accept:a','S2=accept:b','D1=accept:c']));
 assert.ok(resolveReport(previous,['S1=accept:a','S2=handled:b','D1=reject:c']));
 const retry=['S2=grok'];
 const opts={...mock,previous,invoke,retry};
 calls.length=0;
 await assert.rejects(dispatch(s,{...opts,retry:['S1=grok']}),/재배정/);
 await assert.rejects(dispatch(s,{...opts,revision:()=>2}),/STUDIO_CHANGED/);
 await assert.rejects(dispatch(s,{...opts,env:{...env,HFGS_GEMINI_BACKEND:'agy'}}),/STUDIO_CHANGED/);
 const r=await dispatch(s,opts);
 assert.deepEqual(calls,['gameplay-programmer','integration-deputy']);
 assert.equal(r.usage.calls,5);
 assert.equal(r.usage.cost_usd,0.25);
 assert.equal(r.usage.missing.cost_usd,4);
 assert.equal(r.usage.input_tokens,32);
 assert.deepEqual(r.pending,[]);
});

test('smoke codex는 프롬프트에 없는 파일 내용을 읽어야 통과한다',async()=>{
 const invoke=async(id,{repo,prompt})=>{
  const token=fs.readFileSync(path.join(repo,'probe.txt'),'utf8');
  assert.equal(prompt.includes(token),false);
  return {result:{...result,deliverable:token}};
 };
 assert.equal((await smoke('codex',env,{...mock,invoke})).status,'confirmed');
 await assert.rejects(smoke('codex',env,{...mock,invoke:async()=>({result:{...result,deliverable:'OK'}})}),/CODEX_SHELL_UNVERIFIED/);
});

test('agy 조직 모델은 API 경로와 분리하고 작업별 지정을 우선한다',()=>{
 const e={...env,HFGS_AGY_MODEL:'gemini-4-neon-high'};
 const model=(gemini_backend,models={})=>doctor({models,gemini_backend},e,()=>({})).find(x=>x.provider==='gemini').model;
 assert.equal(model('agy'),'gemini-4-neon-high');
 assert.equal(model('agy',{gemini:'gemini-4-carbon-high'}),'gemini-4-carbon-high');
 assert.equal(model('api'),'gemini-test');
});

test('동기 공급자 확인 후 병렬 전문가를 시작한다',async()=>{
 const seen=[];
 const s=state({specialists:[{role:'qa-engineer',provider:'codex'},{role:'writer',provider:'claude'}],deputies:0});
 await dispatch(s,{...mock,probe:id=>{seen.push('probe '+id);return {};},invoke:async id=>{seen.push('call '+id);return {result};}});
 assert.deepEqual(seen,['probe codex','probe claude','call codex','call claude']);
});
