// 사용량 표시(미터). 전문가 호출과 검사가 쓴 토큰·비용·시간을 알려 주기만 한다.
// 한도를 정하거나 "줄여라" 같은 지시를 하지 않는다. 얼마를 썼는지 보고 판단하는 것은 리드다.
// 재지 못한 값은 0이나 추정으로 채우지 않고 null로 두며, 표시는 "미측정"이다.
const count=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;
const sum=(...xs)=>{const got=xs.map(count).filter(v=>v!==null);return got.length?got.reduce((a,b)=>a+b,0):null;};
const first=(o,keys)=>keys.map(k=>count(o?.[k])).find(v=>v!==null)??null;

// CLI마다 다른 usage를 {input_tokens, output_tokens, cost_usd}로 맞춘다.
//   Claude: input_tokens에 캐시 읽기·쓰기가 빠져 있어 cache_creation_input_tokens와 cache_read_input_tokens를 더한다.
//   Codex: cached_input_tokens는 input_tokens에 이미 들어 있어 더하지 않는다.
//   Vertex(Gemini): promptTokenCount, candidatesTokenCount에 생각 토큰(thoughtsTokenCount)을 더한다.
// 비용은 CLI가 직접 알려 준 값만 쓴다(단가표로 계산하지 않는다).
export function normalizeUsage(usage,cost){
 const u=usage&&typeof usage==='object'?usage:null;
 const input=first(u,['input_tokens','prompt_tokens','promptTokenCount']);
 const output=first(u,['output_tokens','completion_tokens','candidatesTokenCount']);
 return {
  input_tokens:input===null?null:sum(input,u.cache_creation_input_tokens,u.cache_read_input_tokens),
  output_tokens:output===null?null:sum(output,u.thoughtsTokenCount),
  cost_usd:count(cost)
 };
}

// 60초 미만은 소수 첫째 자리까지, 그 위는 분·초, 한 시간부터는 시간·분.
export function formatDuration(ms){
 if(count(ms)===null)return '미측정';
 const s=ms/1000;
 if(s<60)return `${s.toFixed(1)}초`;
 const m=Math.floor(s/60);
 if(m<60)return `${m}분 ${Math.floor(s%60)}초`;
 return `${Math.floor(m/60)}시간 ${m%60}분`;
}
const n=v=>v.toLocaleString('en-US');

// 전문가 호출 한 번의 표시 줄. 예: "사용량: codex 입력 12,345 · 출력 678 토큰, 비용 미측정, 42.0초"
export function formatCallUsage(label,usage,durationMs){
 const u=usage??{},tokens=u.input_tokens==null&&u.output_tokens==null?'토큰 미측정'
  :`입력 ${u.input_tokens==null?'미측정':n(u.input_tokens)} · 출력 ${u.output_tokens==null?'미측정':n(u.output_tokens)} 토큰`;
 return `사용량: ${label} ${tokens}, ${u.cost_usd==null?'비용 미측정':'$'+u.cost_usd.toFixed(4)}, ${formatDuration(durationMs)}`;
}

// 검사 결과들의 실행 시간 합. 하나도 재지 못했으면 null.
export const checksDuration=results=>sum(...results.map(r=>r?.duration_ms));

// 검사 실행과 작업 경과의 표시 줄. 예: "사용량: 검사 실행 12.3초 | 시작 후 1시간 5분"
export function formatTaskUsage({checks_ms,since_start_ms}={}){
 const parts=[`검사 실행 ${formatDuration(checks_ms)}`,...(count(since_start_ms)===null?[]:[`시작 후 ${formatDuration(since_start_ms)}`])];
 return `사용량: ${parts.join(' | ')}`;
}
