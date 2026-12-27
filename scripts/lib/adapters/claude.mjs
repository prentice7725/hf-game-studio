// Claude Code CLI 헤드리스 모드를 읽기 전용 리뷰어·작가로 부른다. 리드가 Claude가 아닐 때(Codex, Antigravity) 다른 계열 의견으로 쓴다.
// 출처: hyperfusion scripts/adapters/claude.mjs (MIT). 구현 모드·재개·Bash 허용 목록은 뺐다.
// 플래그 출처: https://code.claude.com/docs/en/headless, https://code.claude.com/docs/en/cli-reference
import crypto from 'node:crypto';
import {probe as probeCli,SECRET_READ_PATHS} from '../cli.mjs';

export const name='claude';
export const auth=['ANTHROPIC_','CLAUDE_'];
export const reader='generic';
export const DEFAULT_MODEL='claude-opus-5-6';
export const binary=(env=process.env)=>env.HFGS_CLAUDE_BIN||'claude';
export const requiredFlags=['--model','--output-format','--json-schema','--session-id','--safe-mode','--tools','--allowedTools','--disallowedTools','--permission-mode'];
export const probe=(options={})=>probeCli('Claude Code',binary(),[...requiredFlags,...(options.claudeFrames?['--input-format','--verbose','--no-session-persistence']:[]),...(options.reasoning_effort?['--effort']:[])],[],{auth});

// 읽기 도구만 준다. Bash·편집·하위 에이전트·MCP가 없으면 트리를 바꿀 수단이 없다. 그래도 호출하는 쪽이 전후로 작업 트리를 비교한다.
export const TOOLS='Read,Glob,Grep';
export const DENY=['Agent','Task','Skill','mcp__*','Edit','Write','Bash',...SECRET_READ_PATHS.map(p=>`Read(${p})`)];

export function command({prompt,schema,options={}}){
 const session=crypto.randomUUID();
 // safe-mode로 사용자 플러그인·훅·메모리를 끄고, dontAsk로 허용 목록 밖은 묻지 않고 거절한다.
 const frames=options.claudeFrames;
 const tools=options.visionOnly?'':TOOLS;
 const args=['-p','--model',options.model??DEFAULT_MODEL,...(options.reasoning_effort?['--effort',options.reasoning_effort]:[]),
  '--safe-mode','--output-format',frames?'stream-json':'json','--json-schema',JSON.stringify(schema),'--permission-mode','dontAsk',
  '--tools',tools,'--allowedTools',tools,'--disallowedTools',DENY.join(','),'--max-turns',String(options.max_turns??40),'--session-id',session];
 if(!frames)return {args,session,stdin:prompt};
 args.push('--input-format','stream-json','--verbose','--no-session-persistence');
 const content=[];
 for(const {id,label,data} of frames){
  if(data.length>5000000)throw Error('CLAUDE_IMAGE_TOO_LARGE');
  content.push({type:'text',text:label??id},{type:'image',source:{type:'base64',media_type:'image/png',data:data.toString('base64')}});
 }
 content.push({type:'text',text:prompt});
 const message={type:'user',session_id:session,parent_tool_use_id:null,message:{role:'user',content}};
 return {args,session,stream:true,stdin:JSON.stringify(message)+'\n'};
}

// A truncated final event invalidates the stream. Never fall back to an earlier verdict.
function resultEvent(stdout){
 const raw=String(stdout??'').trim();
 try{return JSON.parse(raw);}catch{
  const lines=raw.split(/\r?\n/);
  if(lines.length<2)return null;
  try{
   const last=JSON.parse(lines.pop());
   for(const line of lines)if(line.trim()&&JSON.parse(line)?.type==='result')return null;
   return last;
  }catch{return null;}
 }
}
function diagnosis(e){
 if(e?.type!=='result'||!e.error&&e.is_error!==true&&e.subtype==='success')return null;
 const text=typeof e.result==='string'?e.result:'';
 if(/(?:usage|rate|session|weekly|claude|plan|spending)[ _-]*limit|hit your limit|quota[ _-](?:exceeded|exhausted)|insufficient_quota/i.test([e.error,e.error?.type,e.subtype,text].filter(v=>typeof v==='string').join(' '))){
  const reset=text.match(/\bresets?(?:\s+at)?\s+((?:[01]?\d|2[0-3])(?::[0-5]\d)?(?:\s?[ap]m)?)\b(?:\s+\(?([A-Za-z_]+\/[A-Za-z_]+|UTC|GMT)\b)?/i);
  const zone=reset?.[2];
  const known=zone&&(['UTC','GMT'].includes(zone)||Intl.supportedValuesOf('timeZone').includes(zone));
  return 'CLAUDE_USAGE_LIMIT (Usage limit reached) reset='+(reset?.[1]??'unknown')+' timezone='+(known?zone:'unknown');
 }
 return e.subtype==='error_max_turns'?'error_max_turns':'CLAUDE_RESULT_ERROR';
}
export function diagnose(stdout){return diagnosis(resultEvent(stdout));}

export function parse(stdout,request){
 const e=resultEvent(stdout);
 if(!e)throw Error('Claude가 JSON이 아닌 응답을 냄');
 const error=diagnosis(e);
 if(error||e.type!=='result'||e.subtype!=='success'||e.is_error!==undefined&&e.is_error!==false)throw Error(error??'CLAUDE_INVALID_RESULT');
 if(request?.session&&e.session_id!==request.session)throw Error('Claude 세션이 요청과 다름');
 // 거부된 도구 호출이 있으면 읽으려던 것을 못 읽고 낸 답일 수 있다.
 if(e.permission_denials?.length)throw Error(`Claude가 허용되지 않은 도구를 쓰려 함(${e.permission_denials.map(d=>d.tool_name).filter(Boolean).join(', ')||'알 수 없음'}): 답을 받지 않음`);
 if(!e.structured_output||typeof e.structured_output!=='object')throw Error('Claude 응답에 결과 JSON이 없음');
 return {session_id:e.session_id,result:e.structured_output,usage:e.usage??null,...(typeof e.total_cost_usd==='number'?{cost_usd:e.total_cost_usd}:{})};
}
