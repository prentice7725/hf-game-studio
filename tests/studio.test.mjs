import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {plan,start} from '../scripts/task.mjs';
import {dispatch,main} from '../scripts/studio.mjs';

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
 start({...task,team:{pool:['claude'],deputies:1},acceptance_commands:[['node','-e','process.exit(1)']]},{repo,env:e,host:'codex'});
 assert.equal((await main(['plan','staff'],e)).model,env.HFGS_HOST_MODEL);
 const {file}=await main(['run','staff'],e);
 const report=JSON.parse(fs.readFileSync(file,'utf8'));
 assert.equal(report.status,'integration_required',JSON.stringify(report));
 assert.equal(report.specialists[0].result.deliverable,'gameplay-programmer');
 assert.equal(report.deputies[0].result.deliverable,'integration-deputy');
});
