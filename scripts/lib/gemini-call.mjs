// Gemini Developer API. The key stays in the request header, never in argv or the URL.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export function validate(model,env){
 if(typeof model!=='string'||!/^gemini-[a-zA-Z0-9._-]+$/.test(model))
  throw Error('GEMINI_NO_MODEL: HFGS_GEMINI_MODEL 또는 --model에 Gemini API 모델 ID 필요');
 if(!env.GEMINI_API_KEY?.trim())throw Error('GEMINI_NO_KEY: GEMINI_API_KEY 필요');
}
const error=(code,message,fields={})=>Object.assign(Error(message),{code,retryable:false,usage:null,model_version:null,finish_reason:null,...fields});
export const MEDIA_LIMIT=15000000;
export const REQUEST_LIMIT=19000000;
// Exact model IDs only. Budgets are Studio presets, not provider defaults.
const budgets={efforts:{low:{thinkingBudget:1024},medium:{thinkingBudget:8192},high:{thinkingBudget:24576}}};
const levels={efforts:{low:{thinkingLevel:'LOW'},medium:{thinkingLevel:'MEDIUM'},high:{thinkingLevel:'HIGH'}}};
const defaults=new Map([
 ['gemini-2.5-pro',budgets],['gemini-2.5-flash',budgets],
 ['gemini-3-pro-preview',{efforts:{low:levels.efforts.low,high:levels.efforts.high}}],
 ['gemini-3-flash-preview',levels],['gemini-3.1-pro-preview',levels]
]);
const efforts=['low','medium','high','xhigh'];
const record=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
function checkSetting(entry){
 if(!record(entry)||Object.keys(entry).length!==1||
    !(Number.isSafeInteger(entry.thinkingBudget)&&entry.thinkingBudget>=0||
      ['MINIMAL','LOW','MEDIUM','HIGH'].includes(entry.thinkingLevel)))throw Error('INVALID_THINKING_PROFILE');
}
export function loadThinkingProfiles(env=process.env){
 const profiles=structuredClone(defaults);
 const file=env.HFGS_GEMINI_THINKING_PROFILES?.trim();
 if(!file)return profiles;
 let raw;
 try{raw=JSON.parse(fs.readFileSync(file,'utf8'));}
 catch{throw Error('INVALID_THINKING_PROFILE: HFGS_GEMINI_THINKING_PROFILES');}
 if(!record(raw))throw Error('INVALID_THINKING_PROFILE');
 for(const [model,spec] of Object.entries(raw)){
  if(!/^gemini-[a-zA-Z0-9._-]+$/.test(model)||!record(spec?.efforts)||Object.keys(spec).length!==1||
     !Object.keys(spec.efforts).length)throw Error('INVALID_THINKING_PROFILE');
  for(const [effort,entry] of Object.entries(spec.efforts)){
   if(!efforts.includes(effort))throw Error('INVALID_THINKING_PROFILE');
   checkSetting(entry);
  }
  profiles.set(model,spec);
 }
 return profiles;
}
export function resolveThinking(model,effort,profiles=defaults){
 if(effort===undefined||effort===null)return {config:{},warnings:[]};
 if(!efforts.includes(effort))throw Error('INVALID_THINKING: low|medium|high|xhigh');
 const entry=profiles.get(model)?.efforts?.[effort];
 if(entry===undefined)return {config:{},warnings:['THINKING_UNSUPPORTED']};
 checkSetting(entry);
 return {config:{thinkingConfig:{...entry}},warnings:[]};
}
const mimeChecks={
 'image/png':b=>b.length>=8&&b.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),
 'image/jpeg':b=>b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255,
 'image/webp':b=>b.length>=12&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WEBP',
 'audio/wav':b=>b.length>=12&&b.toString('ascii',0,4)==='RIFF'&&b.toString('ascii',8,12)==='WAVE',
 'audio/mp3':b=>b.length>=3&&(b.toString('ascii',0,3)==='ID3'||b[0]===255&&(b[1]&224)===224)
};
export function buildParts({prompt,media=[]},approvedInputs){
 const parts=[{text:prompt}];
 if(!Array.isArray(media)||media.length>32)throw Error('INVALID_MEDIA: 최대 32개');
 if(!media.length)return parts;
 if(!approvedInputs||!path.isAbsolute(approvedInputs.root)||!Array.isArray(approvedInputs.files))
  throw Error('MEDIA_NOT_APPROVED');
 const root=fs.realpathSync(approvedInputs.root);
 const approved=new Map(approvedInputs.files.map(f=>[f.id,f]));
 if(approved.size!==approvedInputs.files.length)throw Error('MEDIA_NOT_APPROVED: 중복 ID');
 let total=0;
 for(const item of media){
  const {id,label}=item??{},entry=approved.get(id);
  if(!entry||typeof label!=='string'||!/^[-\w .:]{1,128}$/.test(label)||!Object.hasOwn(mimeChecks,entry.mimeType)||
     !/^[a-f0-9]{64}$/.test(entry.sha256??''))throw Error('MEDIA_NOT_APPROVED');
  const file=path.resolve(root,entry.path),rel=path.relative(root,file);
  if(!rel||path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep)||fs.realpathSync(file)!==file||
     !fs.lstatSync(file).isFile())throw Error('INVALID_MEDIA_PATH');
  const size=fs.statSync(file).size;
  if(total+size>MEDIA_LIMIT)throw Error('MEDIA_TOO_LARGE');
  const bytes=fs.readFileSync(file);
  total+=bytes.length;
  if(total>MEDIA_LIMIT)throw Error('MEDIA_TOO_LARGE');
  if(bytes.length!==size||bytes.length!==fs.statSync(file).size||createHash('sha256').update(bytes).digest('hex')!==entry.sha256||
     !mimeChecks[entry.mimeType](bytes))throw Error('MEDIA_CHANGED_OR_INVALID');
  parts.push({text:label},{inlineData:{mimeType:entry.mimeType,data:bytes.toString('base64')}});
 }
 return parts;
}
export async function call({model,prompt,schema,media=[],reasoning_effort,maxOutputTokens,timeout_ms=1200000},
 {env=process.env,fetch:send=fetch,approvedInputs,profiles}={}){
 validate(model,env);
 if(maxOutputTokens!==undefined&&(!Number.isSafeInteger(maxOutputTokens)||maxOutputTokens<1))throw Error('INVALID_MAX_OUTPUT_TOKENS');
 const {config,warnings}=resolveThinking(model,reasoning_effort,profiles??loadThinkingProfiles(env));
 const request=JSON.stringify({contents:[{role:'user',parts:buildParts({prompt,media},approvedInputs)}],
  generationConfig:{responseMimeType:'application/json',responseJsonSchema:schema,...config,...(maxOutputTokens===undefined?{}:{maxOutputTokens})}});
 if(Buffer.byteLength(request)>REQUEST_LIMIT)throw Error('REQUEST_TOO_LARGE');
 let response;
 try{
  response=await send('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(Math.max(1,timeout_ms-1000)),
   headers:{'content-type':'application/json','x-goog-api-key':env.GEMINI_API_KEY.trim()},body:request});
 }catch{throw error('TRANSIENT','GEMINI_API: 통신 또는 시간 초과 (전송 여부 불명)',{retryable:true});}
 if(!response.ok){
  const status=response.status;
  const code=[401,403].includes(status)?'AUTH_FAILED':status===429?'QUOTA_EXHAUSTED':status>=500?'TRANSIENT':'API_ERROR';
  throw error(code,'GEMINI_API: HTTP '+status,{retryable:code==='TRANSIENT'});
 }
 let body;
 try{body=await response.json();}catch{throw error('INVALID_RESULT','GEMINI_API: 응답 JSON 오류');}
 const fields={usage:body.usageMetadata??null,model_version:body.modelVersion??model};
 const candidate=body.candidates?.[0];
 if(!candidate){
  const reason=body.promptFeedback?.blockReason;
  throw error(reason?'OUTPUT_BLOCKED':'NO_CANDIDATE',reason?'GEMINI_API: 프롬프트 차단':'GEMINI_API: 응답 후보 없음',{...fields,finish_reason:reason??null});
 }
 const finish_reason=candidate.finishReason;
 const text=(candidate.content?.parts??[]).filter(p=>typeof p.text==='string'&&!p.thought).map(p=>p.text).join('');
 return {text,finish_reason,...fields,warnings};
}
async function main(){
 let input='';
 process.stdin.setEncoding('utf8');
 for await(const chunk of process.stdin)input+=chunk;
 const {approvedManifest,...request}=JSON.parse(input);
 const approvedInputs=approvedManifest?JSON.parse(fs.readFileSync(approvedManifest,'utf8')):undefined;
 try{console.log(JSON.stringify(await call(request,{approvedInputs})));}
 catch(e){
  console.log(JSON.stringify({error:{code:e.code??'INVALID_REQUEST',message:e.message,usage:e.usage??null,
   finish_reason:e.finish_reason??null,model_version:e.model_version??null,retryable:e.retryable===true}}));
  process.exitCode=1;
 }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href)
 main().catch(()=>{console.error('GEMINI_API: 요청 형식 오류');process.exitCode=1;});
