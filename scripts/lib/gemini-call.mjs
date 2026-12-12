// Gemini Developer API. The key stays in the request header, never in argv or the URL.
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';

export function validate(model,env){
 if(typeof model!=='string'||!/^gemini-[a-zA-Z0-9._-]+$/.test(model))
  throw Error('GEMINI_NO_MODEL: HFGS_GEMINI_MODEL 또는 --model에 Gemini API 모델 ID 필요');
 if(!env.GEMINI_API_KEY?.trim())throw Error('GEMINI_NO_KEY: GEMINI_API_KEY 필요');
}

export async function call({model,prompt,schema,timeout_ms=1200000},{env=process.env,fetch:send=fetch}={}){
 validate(model,env);
 const url='https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent';
 const response=await send(url,{
  method:'POST',redirect:'error',signal:AbortSignal.timeout(Math.max(1,timeout_ms-1000)),
  headers:{'content-type':'application/json','x-goog-api-key':env.GEMINI_API_KEY.trim()},
  body:JSON.stringify({contents:[{role:'user',parts:[{text:prompt}]}],
   generationConfig:{responseMimeType:'application/json',responseJsonSchema:schema}})
 });
 if(!response.ok)throw Error('GEMINI_API: HTTP '+response.status);
 const body=await response.json();
 const candidate=body.candidates?.[0];
 if(!candidate)throw Error('GEMINI_API: 응답 후보 없음');
 const text=(candidate.content?.parts??[]).filter(p=>typeof p.text==='string'&&!p.thought).map(p=>p.text).join('');
 return {text,finish_reason:candidate.finishReason,usage:body.usageMetadata??null,model_version:body.modelVersion??model};
}

async function main(){
 let input='';
 process.stdin.setEncoding('utf8');
 for await(const chunk of process.stdin)input+=chunk;
 console.log(JSON.stringify(await call(JSON.parse(input))));
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href)
 main().catch(e=>{
  console.error(e.name==='TimeoutError'?'GEMINI_API: 시간 초과':/^GEMINI_/.test(e.message)?e.message:'GEMINI_API: 통신 또는 응답 형식 오류');
  process.exitCode=1;
 });
