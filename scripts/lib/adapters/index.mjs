// 읽기 전용 전문가 어댑터. 이름은 consult 스크립트에서 고르는 값이다.
import * as codex from './codex.mjs';
import * as agy from './agy.mjs';
import * as grok from './grok.mjs';
import * as geminiApi from './gemini-api.mjs';
import * as claude from './claude.mjs';
export const ADAPTERS={codex,claude,agy,grok,'gemini-api':geminiApi};

export function geminiAdapter(backend,env=process.env){
 const selected=backend??env.HFGS_GEMINI_BACKEND??'agy';
 if(selected==='agy')return 'agy';
 if(selected==='api')return 'gemini-api';
 throw Error('Gemini 경로는 agy 또는 api만 가능');
}
