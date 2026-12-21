import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {ADAPTERS,geminiAdapter} from '../scripts/lib/adapters/index.mjs';
import {call} from '../scripts/lib/gemini-call.mjs';
import {write,review,familyOf,WRITE_SCHEMA} from '../scripts/consult.mjs';
import {plan} from '../scripts/task.mjs';
import {cliEnv} from '../scripts/lib/env.mjs';

const api=ADAPTERS['gemini-api'];
const tmp=()=>fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-gemini-'));
const env={GEMINI_API_KEY:'fake-test-key',HFGS_GEMINI_MODEL:'gemini-test'};

test('Gemini 경로 선택과 키 격리',()=>{
 assert.equal(geminiAdapter(undefined,{}),'agy');
 assert.equal(geminiAdapter(undefined,{HFGS_GEMINI_BACKEND:'api'}),'gemini-api');
 assert.equal(geminiAdapter('agy',{HFGS_GEMINI_BACKEND:'api'}),'agy');
 assert.throws(()=>geminiAdapter('other'));
 assert.throws(()=>api.probe({model:'gemini-test'},{}),/GEMINI_NO_KEY/);
 assert.throws(()=>api.probe({model:'../other'},env),/GEMINI_NO_MODEL/);
 assert.deepEqual(api.probe({reasoning_effort:'high'},env).warnings,['THINKING_UNSUPPORTED']);
 assert.deepEqual(cliEnv(api.auth,{...env,GOOGLE_APPLICATION_CREDENTIALS:'other',XAI_API_KEY:'secret'}),{GEMINI_API_KEY:env.GEMINI_API_KEY,PYTHONDONTWRITEBYTECODE:'1'});
 assert.ok(api.probe({},env).prefix_args[0].endsWith('gemini-call.mjs'));
});

test('API 키는 헤더에만 전송하며 JSON 스키마와 토큰 사용량을 전달한다',async()=>{
 const request=api.command({prompt:'글',schema:WRITE_SCHEMA,options:{model:'gemini-test'}});
 assert.ok(!JSON.stringify(request).includes(env.GEMINI_API_KEY));
 const response=await call(JSON.parse(request.stdin),{env,fetch:async(url,init)=>{
  assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-test:generateContent');
  assert.equal(init.headers['x-goog-api-key'],env.GEMINI_API_KEY);
  assert.equal(init.redirect,'error');
  assert.equal(init.body.includes(env.GEMINI_API_KEY),false);
  const body=JSON.parse(init.body);
  assert.deepEqual(body.generationConfig.responseJsonSchema,WRITE_SCHEMA);
  assert.equal(body.contents[0].parts[0].text,'글');
  return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'ignore',thought:true},{text:JSON.stringify({content:'결과'})}]}}],usageMetadata:{promptTokenCount:4}});
 }});
 const parsed=api.parse(JSON.stringify(response));
 assert.equal(parsed.result.content,'결과');
 assert.equal(parsed.usage.promptTokenCount,4);
 assert.throws(()=>api.parse(JSON.stringify({...response,finish_reason:'MAX_TOKENS'})),/MAX_TOKENS/);
 await assert.rejects(call({model:'gemini-test'},{env,fetch:async()=>new Response(env.GEMINI_API_KEY,{status:403})}),/^Error: GEMINI_API: HTTP 403$/);
 await assert.rejects(call({model:'gemini-test'},{env,fetch:async()=>Response.json({})}),/후보 없음/);
});

test('작가 선택은 명시적 경로를 우선하고 기본 작가도 설정을 따른다',()=>{
 const repo=gameRepo(),seen=[];
 const invoke=(adapter)=>{seen.push(adapter.name);return {result:{content:'ok',new_terms:[],notes:''},redacted:0};};
 for(const writer of [undefined,'gemini','agy','gemini-api'])
  write({task:'글',context_docs:[]},{repo,writer,host:'codex'},{invoke,dir:tmp(),env:{...env,HFGS_GEMINI_BACKEND:'api'}});
 assert.deepEqual(seen,['gemini-api','gemini-api','agy','gemini-api']);
});

function gameRepo(){
 const dir=tmp();
 const git=(...a)=>execFileSync('git',['-C',dir,...a],{stdio:'pipe'});
 git('init','-q');git('config','user.email','t@example.com');git('config','user.name','t');
 fs.mkdirSync(path.join(dir,'design'));
 fs.writeFileSync(path.join(dir,'design','glossary.md'),'# 용어\n\n## 인물\n\n애쉬: 떠돌이 용병.\n\n## 장소\n\n잿빛 항구: 북쪽 항구 도시.\n');
 fs.writeFileSync(path.join(dir,'design','big.md'),'# 큰 문서\n\n'+'가'.repeat(50*1024));
 fs.writeFileSync(path.join(dir,'.env'),'KEY=1\n');
 git('add','-A');git('commit','-qm','init');
 return dir;
}

test('작업의 Gemini 경로와 모델을 작가 brief에서도 유지한다',()=>{
 const repo=gameRepo();
 const {write_brief}=plan({task_id:'write-test',kind:'lore',objective:'글',context_docs:[],
  success_criteria:['AC1: 글'],scope:{paths:['a.md']},team:{gemini_backend:'api',models:{gemini:'gemini-test'}}},{repo,host:'codex'});
 const invoke=(adapter,{options})=>{
  assert.equal(adapter.name,'gemini-api');
  assert.equal(options.model,'gemini-test');
  return {result:{content:'ok',new_terms:[],notes:''},redacted:0};
 };
 write(write_brief,{repo,host:'codex'},{invoke,dir:tmp(),env:{HFGS_GEMINI_BACKEND:'agy'}});
});

test('gemini-api 작가에게는 읽으라는 지시 대신 문서 본문이 가고, 고른 섹션만 간다',()=>{
 const dir=gameRepo(),seen={};
 const invoke=(adapter,{prompt,options})=>{seen.adapter=adapter.name;seen.prompt=JSON.parse(prompt);seen.options=options;return {result:{content:'글',new_terms:[],notes:''},redacted:0};};
 const {report}=write({task:'애쉬의 첫 등장',context_docs:['design/glossary.md']},{repo:dir,writer:'gemini-api',model:'gemini-test'},{invoke,dir:tmp()});
 assert.equal(seen.adapter,'gemini-api');
 assert.deepEqual(seen.prompt.design_docs,[{path:'design/glossary.md',content:fs.readFileSync(path.join(dir,'design','glossary.md'),'utf8')}]);
 assert.ok(seen.prompt.instructions.some(i=>/no file access and no tools/.test(i)));
 assert.equal(seen.prompt.instructions.some(i=>/Read files|READ-ONLY consultation/.test(i)),false,'파일 읽기 지시는 가지 않는다');
 assert.equal(report.adapter,'gemini-api');
 assert.equal(report.model,'gemini-test');
 write({task:'항구 묘사',context_docs:[],context_sections:{'design/glossary.md':['장소']}},{repo:dir,writer:'gemini-api',model:'gemini-test'},{invoke,dir:tmp()});
 assert.deepEqual(seen.prompt.design_docs,[{path:'design/glossary.md',sections:[{title:'장소',content:'## 장소\n\n잿빛 항구: 북쪽 항구 도시.'}]}]);
});

test('gemini-api 작가: 큰 문서는 섹션을 적어야 하고, 비밀 파일은 보내지 않으며, 리뷰는 맡기지 않는다',()=>{
 const dir=gameRepo();
 const invoke=()=>{throw Error('불려서는 안 됨');};
 assert.throws(()=>write({task:'x',context_docs:['design/big.md']},{repo:dir,writer:'gemini-api',model:'gemini-test'},{invoke,dir:tmp()}),/context_sections에 필요한 섹션/);
 assert.throws(()=>write({task:'x',context_docs:['.env']},{repo:dir,writer:'gemini-api',model:'gemini-test'},{invoke,dir:tmp()}),/비밀 파일은 작가에게 보내지 않음/);
 assert.throws(()=>review({repo:dir,base:'HEAD',reviewer:'gemini-api',criteria:['AC1: x']},{invoke}),/리뷰를 맡길 수 없음/);
 assert.equal(familyOf('gemini-api'),'google');
});

test('vNext Gemini: 승인된 순서 있는 미디어, 미지원 effort와 구조화 종료 사유',async t=>{
 const root=tmp();t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l9kAAAAASUVORK5CYII=','base64');
 const file=path.join(root,'view.png');fs.writeFileSync(file,bytes);
 const digest=createHash('sha256').update(bytes).digest('hex');
 const approvedInputs={root,files:[{id:'view',path:file,mimeType:'image/png',sha256:digest}]};
 const media=[{id:'view',label:'target'},{id:'view',label:'current'}];
 const request={model:'gemini-test',prompt:'check',schema:WRITE_SCHEMA,media,reasoning_effort:'xhigh'};
 let calls=0;
 const fetch=async(_url,init)=>{
  calls++;
  const body=JSON.parse(init.body);
  assert.deepEqual(body.contents[0].parts.map(p=>p.text??p.inlineData.mimeType),['check','target','image/png','current','image/png']);
  assert.equal(body.generationConfig.thinkingConfig,undefined);
  return Response.json({candidates:[{finishReason:'SAFETY'}],usageMetadata:{promptTokenCount:9},modelVersion:'gemini-test-1'});
 };
 const result=await call(request,{env,approvedInputs,fetch});
 assert.deepEqual(result.warnings,['THINKING_UNSUPPORTED']);
 assert.throws(()=>api.parse(JSON.stringify(result)),e=>e.code==='OUTPUT_BLOCKED'&&e.usage.promptTokenCount===9&&!e.retryable);
 fs.writeFileSync(file,'changed');
 await assert.rejects(call(request,{env,approvedInputs,fetch}),/MEDIA_CHANGED/);
 assert.equal(calls,1);
});

test('Gemini strictly validates structured JSON and schema',()=>{
 const request=api.command({prompt:'x',schema:{type:'object',required:['answer'],properties:{answer:{type:'string'}},additionalProperties:false},options:{model:'gemini-test'}});
 assert.throws(()=>api.parse(JSON.stringify({finish_reason:'STOP',text:'{"wrong":"x"}',usage:{promptTokenCount:7}}),request),e=>e.code==='INVALID_RESULT'&&e.usage.promptTokenCount===7);
 assert.throws(()=>api.parse(JSON.stringify({finish_reason:'STOP',text:'preface {"answer":"x"}'}),request),/JSON/);
 assert.equal(api.parse(JSON.stringify({finish_reason:'STOP',text:'{"answer":"x"}'}),request).result.answer,'x');
});

test('Thinking profiles match probe and REST body, including child process overrides',async t=>{
 const dir=tmp(),file=path.join(dir,'profiles.json');
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const custom={...env,HFGS_GEMINI_THINKING_PROFILES:path.relative(process.cwd(),file)};
 fs.writeFileSync(file,JSON.stringify({'gemini-test':{efforts:{high:{thinkingLevel:'LOW'}}}}));
 for(const [model,effort,expected] of [
  ['gemini-2.5-pro','high',{thinkingBudget:24576}],['gemini-2.5-flash','medium',{thinkingBudget:8192}],
  ['gemini-3-flash-preview','medium',{thinkingLevel:'MEDIUM'}],['gemini-3-pro-preview','medium',undefined],
  ['gemini-test','high',{thinkingLevel:'LOW'}],['gemini-99-unlisted','high',undefined]
 ]){
  const options={model,reasoning_effort:effort},probe=api.probe(options,custom);
  assert.equal(probe.supports.thinking,!!expected);
  assert.deepEqual(probe.warnings,expected?[]:['THINKING_UNSUPPORTED']);
  assert.equal(probe.childEnv.HFGS_GEMINI_THINKING_PROFILES,file);
  const request=JSON.parse(api.command({prompt:'test',options}).stdin);
  let body;
  const result=await call(request,{env:{...cliEnv(api.auth,custom),...probe.childEnv},fetch:async(_,init)=>{
   body=JSON.parse(init.body);
   return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'{}'}]}}]});
  }});
  assert.deepEqual(body.generationConfig.thinkingConfig,expected);
  assert.deepEqual(result.warnings,probe.warnings);
 }
 for(const raw of ['{','[]','{"gemini-test":{"efforts":{"high":{"thinkingLevel":"BAD"}}}}','{"gemini-test":{"efforts":{"low":{"thinkingBudget":-2}}}}']){
  fs.writeFileSync(file,raw);
  assert.throws(()=>api.probe({},custom),/INVALID_THINKING_PROFILE/);
  await assert.rejects(call({model:'gemini-test'},{env:custom,fetch:assert.fail}),/INVALID_THINKING_PROFILE/);
 }
});
