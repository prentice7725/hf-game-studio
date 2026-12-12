import {fileURLToPath} from 'node:url';
import {extractResult} from '../cli.mjs';
import {validate} from '../gemini-call.mjs';

export const name='gemini-api';
export const auth=['GEMINI_API_KEY'];
export const reader='inline';
export const MODEL_ENV='HFGS_GEMINI_MODEL';
const caller=fileURLToPath(new URL('../gemini-call.mjs',import.meta.url));

export function probe(options={},env=process.env){
 if(options.reasoning_effort)throw Error('Gemini API는 --effort를 받지 않음');
 validate(options.model??env[MODEL_ENV],env);
 return {executable:process.execPath,prefix_args:[caller],supports:{},warnings:[]};
}

export function command({prompt,schema,options={}}){
 const model=options.model??process.env[MODEL_ENV];
 return {args:[],model,stdin:JSON.stringify({model,prompt,schema,timeout_ms:options.timeout_ms})};
}

export function parse(stdout,request){
 let output;
 try{output=JSON.parse(stdout);}catch{throw Error('Gemini API 호출 결과 없음');}
 if(output.finish_reason!=='STOP')throw Error('Gemini API 미완료: '+(output.finish_reason??'unknown'));
 return {session_id:null,result:extractResult(output.text),usage:output.usage??null,model_version:output.model_version??request?.model};
}
