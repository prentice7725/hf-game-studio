import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {install} from '../scripts/setup.mjs';
import {plan} from '../scripts/task.mjs';
import {dispatch} from '../scripts/studio.mjs';
import {resolveReport} from '../scripts/lib/studio-report.mjs';
import {summarize} from '../tools/quality-review.mjs';

const roles=['gs-visual-review','gs-ui-review','gs-playtest','gs-consistency','gs-asset-audit','gs-save-audit','gs-data-audit'];
const row=id=>({id,status:'pass',expected:'20',observed:'20',evidence:'test.log:4',next:'경계값 재현'});
const input={task_id:'audit',kind:'code',objective:'Check capacity',scope:{paths:['bag.js']},success_criteria:['AC1: capacity'],context_docs:[],
 team:{pool:['codex'],deputies:0,specialists:roles.map(role=>({role}))}};
const state={host:'codex',host_model:'gpt-6.1-sol',plan:plan(input,{host:'codex'})};
const mock={host:'codex',env:{HFGS_HOST_MODEL:state.host_model},revision:()=>1,probe:()=>({})};

test('네 호스트에 설치한 단독 검토 도구가 통과, 증거 부족, 형식 오류를 구분한다',t=>{
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'hf quality '));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 fs.mkdirSync(path.join(repo,'.git'));
 const files=install(repo,{host:'all',log:()=>{}});
 for(const role of roles){
  for(const file of ['SKILL.md','agents/openai.yaml'])
   assert.equal(files.filter(f=>f.endsWith('/'+role+'/'+file)).length,4);
 }
 const run=checks=>{
  fs.writeFileSync(path.join(repo,'report.json'),JSON.stringify({checks}));
  return spawnSync(process.execPath,['tools/hfgs/quality-review.mjs','gs-consistency','report.json'],{cwd:repo,encoding:'utf8'}).status;
 };
 const checks=['spec','implementation','boundary'].map(row);
 assert.equal(run(checks),0);
 checks[2].evidence='';
 assert.equal(run(checks),2);
 checks[2].status='unknown';
 assert.equal(run(checks),1);
 assert.equal(run([checks[0],checks[0],checks[1]]),2);
});

test('팀이 스킬별 지침과 스키마를 받고 미확인·실패를 통과로 채택할 수 없다',async()=>{
 const report=await dispatch(state,{...mock,invoke:async(id,{schema,prompt})=>{
  const request=JSON.parse(prompt);
  const ids=schema.properties.checks.items.properties.id.enum;
  assert.deepEqual(request.result_schema,schema);
  for(const key of ids)assert.ok(request.role_rules.some(line=>line.includes(key)));
  const checks=ids.map(row);
  if(request.role==='gs-playtest'){
   Object.assign(checks[0],{status:'unknown',evidence:'',observed:'실행 기록 없음'});
   Object.assign(checks[1],{status:'fail',observed:'21'});
  }
  return {result:{deliverable:'audit',criteria:['AC1'],risks:[],checks}};
 }});
 assert.deepEqual(report.pending,[]);
 assert.equal(report.reviews.length,roles.length);
 assert.deepEqual(report.reviews[2],{id:'S3',role:'gs-playtest',status:'fail',failed:['choice'],unknown:['loop']});
 const decisions=report.reviews.map(r=>r.id+'=accept:검토 완료');
 assert.throws(()=>resolveReport(report,decisions),/재검사/);
 decisions[2]='S3=revise:수정 후 두 경로 재검사 log:12';
 assert.ok(resolveReport(report,decisions));
});

test('누락된 검토는 전문가 호출 실패로 분류하고 알 수 없는 영역은 거절한다',async()=>{
 const report=await dispatch(state,{...mock,invoke:async()=>({result:{deliverable:'ok',criteria:[],risks:[]}})});
 assert.equal(report.pending.length,roles.length);
 assert.throws(()=>summarize('gs-other',[]));
});
