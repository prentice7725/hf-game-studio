import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {validate as validateSchema} from '../../../tools/validate-data.mjs';
import {validate,resolveThinking,loadThinkingProfiles} from '../gemini-call.mjs';

export const name='gemini-api';
export const auth=['GEMINI_API_KEY'];
export const reader='inline';
export const reviewMode='inline-bundle';
export const payloadMode='stdin';
export const MODEL_ENV='HFGS_GEMINI_MODEL';
const caller=fileURLToPath(new URL('../gemini-call.mjs',import.meta.url));

export function probe(options={},env=process.env){
 const model=options.model??env[MODEL_ENV];
 validate(model,env);
 const {warnings}=resolveThinking(model,options.reasoning_effort,loadThinkingProfiles(env));
 const file=env.HFGS_GEMINI_THINKING_PROFILES?.trim();
 const childEnv=file?{HFGS_GEMINI_THINKING_PROFILES:path.resolve(file)}:{};
 return {childEnv,executable:process.execPath,prefix_args:[caller],supports:{media:true,thinking:!warnings.length&&!!options.reasoning_effort},warnings};
}
export function command({prompt,schema,options={},dir}){
 const model=options.model??process.env[MODEL_ENV];
 const {media,approvedInputs,reasoning_effort,maxOutputTokens,timeout_ms}=options;
 const approvedManifest=media?.length&&approvedInputs&&dir?path.join(dir,'media.json'):undefined;
 if(media?.length&&!approvedManifest)throw Error('MEDIA_NOT_APPROVED');
 const files=approvedManifest?[{path:approvedManifest,content:JSON.stringify(approvedInputs)}]:[];
 return {args:[],model,schema,stdin:JSON.stringify({model,prompt,schema,timeout_ms,media,approvedManifest,reasoning_effort,maxOutputTokens}),...(files.length?{files}:{})};
}
export function parse(stdout,request){
 let output;
 try{output=JSON.parse(stdout);}catch{throw Error('Gemini API 호출 결과 없음');}
 if(output.error)throw Object.assign(Error(output.error.message),output.error);
 const data={usage:output.usage??null,model_version:output.model_version??request?.model,finish_reason:output.finish_reason??null,retryable:false};
 if(output.finish_reason!=='STOP'){
  const reason=output.finish_reason;
  const code=reason==='MAX_TOKENS'?'OUTPUT_TRUNCATED':['SAFETY','RECITATION','BLOCKLIST','PROHIBITED_CONTENT','SPII','IMAGE_SAFETY'].includes(reason)?'OUTPUT_BLOCKED':'OUTPUT_INCOMPLETE';
  throw Object.assign(Error('Gemini API 미완료: '+(reason??'unknown')),{...data,code});
 }
 let result;
 try{
  result=JSON.parse(output.text);
  if(request?.schema&&validateSchema(request.schema,result).length)throw Error('schema');
 }catch{throw Object.assign(Error('Gemini API 결과 JSON 또는 스키마 오류'),{...data,code:'INVALID_RESULT'});}
 return {session_id:null,result,usage:data.usage,model_version:data.model_version,warnings:output.warnings??[]};
}
