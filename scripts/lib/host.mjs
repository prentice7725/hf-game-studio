// 리드 호스트. 이 스킬을 읽고 스크립트를 부르는 쪽(Claude Code, Codex, Antigravity, Gemini CLI)이다.
// 호스트가 정하는 것은 셋이다: 리드의 모델 계열(누가 리뷰할 수 있는지, 글을 따로 맡길지), 리드 스킬을 까는 폴더, 리뷰 보고서의 작성자 기본값.
//
// 정하는 순서: --host 인자 → HFGS_HOST 환경변수 → 감지(Claude Code는 셸에 CLAUDECODE=1을 넣는다) → 기본값 claude.
// Codex와 Antigravity는 믿을 만한 표식을 확인하지 못해 감지하지 않는다. 그 호스트에서는 HFGS_HOST를 두고 쓴다.

export const HOSTS={
 claude:{label:'Claude Code',family:'anthropic',skills:'.claude/skills'},
 codex:{label:'Codex',family:'openai',skills:'.codex/skills'},
 agy:{label:'Antigravity',family:'google',skills:'.agents/skills'},
 gemini:{label:'Gemini CLI',family:'google',skills:'.gemini/skills'}
};
const ALIASES={'claude-code':'claude',claudecode:'claude',antigravity:'agy','gemini-cli':'gemini'};
export const HOST_ENV='HFGS_HOST';
export const HOST_MODEL_ENV='HFGS_HOST_MODEL';

export function normalizeHost(value){
 const id=String(value??'').trim().toLowerCase(),host=ALIASES[id]??id;
 if(!HOSTS[host])throw Object.assign(Error(`알 수 없는 호스트: ${value} (가능: ${Object.keys(HOSTS).join(', ')})`),{usage:true});
 return host;
}

// source가 'default'면 근거 없이 claude로 본 것이다. 부르는 쪽이 경고를 낸다.
export function resolveHost({flag,env=process.env}={}){
 if(flag!==undefined&&flag!==null&&flag!=='')return {host:normalizeHost(flag),source:'flag'};
 if(env[HOST_ENV])return {host:normalizeHost(env[HOST_ENV]),source:'env'};
 if(env.CLAUDECODE==='1')return {host:'claude',source:'detected'};
 return {host:'claude',source:'default'};
}
export const hostWarning=({source})=>source==='default'?`호스트를 알 수 없어 claude로 봄. Codex·Antigravity·Gemini CLI에서 쓰면 ${HOST_ENV}=codex|agy|gemini 를 환경에 두거나 --host로 정할 것`:null;

// 모델 계열. 리뷰 독립성은 모델을 만든 회사로 판단한다. 모델 이름을 알면 그것이 먼저다(agy는 Claude 모델도 돌린다).
const FAMILY={claude:'anthropic',codex:'openai',agy:'google',gemini:'google',grok:'xai','gemini-api':'google'};
export function familyOf(who,model){
 if(/^(claude[- ]|fable\b|opus\b)/i.test(model??''))return 'anthropic';
 if(/^(gpt[- ]|o\d|codex\b)/i.test(model??''))return 'openai';
 if(/^(gemini[- ]|neon\b|carbon\b|orchestrator )/i.test(model??''))return 'google';
 if(/^grok\b/i.test(model??''))return 'xai';
 return FAMILY[who]??null;
}
export const hostFamily=(host,env=process.env)=>familyOf(host,env[HOST_MODEL_ENV]);

// 작성자와 계열이 다른 리뷰어를 고른다. agy는 맨 뒤다: 다른 에이전트가 agy를 구동하는 것은 구글 개인 요금제 약관에 걸린다.
export const REVIEWER_ORDER=['codex','claude','grok','agy'];
export function pickReviewer(authorFamily,available=REVIEWER_ORDER){
 return REVIEWER_ORDER.find(r=>available.includes(r)&&familyOf(r)!==authorFamily)??null;
}

// 디렉터만 허용 목록을 적용한다. 전문가 모델은 역할별로 별도 지정한다.
const DIRECTORS=[
 ['anthropic',/^(?:claude-)?(?:opus|fable)(?:-\d+(?:[.-]\d+)*)?$/],
 ['openai',/^(?:(?:gpt|codex)(?:-\d+(?:\.\d+)*)?-)?(?:sol|astra)$/],
 ['google',/^(?:gemini(?:-\d+(?:\.\d+)*|-pro-orchestrator)?-)?(?:neon|carbon)$/]
];
export function leadEligibility(model){
 const base=typeof model==='string'?model.trim().toLowerCase()
  .replace(/\s*\((low|medium|high|xhigh|max)\)$/,'')
  .replace(/^orchestrator \((neon|carbon)\)$/,'$1')
  .replace(/\s+/g,'-').replace(/-(low|medium|high|xhigh|max)$/,''):'';
 const family=DIRECTORS.find(([,pattern])=>pattern.test(base))?.[0];
 return {eligible:!!family,known:!!family,base:base||null,family:family??familyOf(null,base)};
}
export function assertLeadModel(model){
 const r=leadEligibility(model);
 if(!r.eligible)throw Error('LEAD_MODEL_BELOW_MINIMUM: HFGS_HOST_MODEL에 실제 리드 모델이 필요함 (Claude Opus/Fable, GPT Sol/Astra, Gemini Neon/Carbon). 미확인 모델은 총괄할 수 없음');
 return r;
}
export function assertDirector(model,host){
 const r=assertLeadModel(model);
 if(host!=='agy'&&r.family!==HOSTS[host]?.family)throw Error('LEAD_HOST_MISMATCH: 리드 호스트와 모델 계열이 다름');
 return r;
}
