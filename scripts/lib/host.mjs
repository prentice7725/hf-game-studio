// 리드 호스트. 이 스킬을 읽고 스크립트를 부르는 쪽(Claude Code, Codex, Antigravity, Gemini CLI)이다.
// 호스트가 정하는 것은 셋이다: 리드의 모델 계열(누가 리뷰할 수 있는지, 글을 따로 맡길지), 리드 스킬을 까는 폴더, 리뷰 보고서의 작성자 기본값.
//
// 정하는 순서: --host 인자 → HFGS_HOST 환경변수 → 감지(Claude Code는 셸에 CLAUDECODE=1을 넣는다) → 기본값 claude.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const thread=/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const inCodex=env=>thread.test(env.CODEX_THREAD_ID??'');

// UUIDv7의 생성일과 인접 날짜만 본다. 시간대가 달라도 다른 대화의 로그를 열지 않는다.
function sessionModel(env){
 if(!inCodex(env))return null;
 const id=env.CODEX_THREAD_ID;
 const root=env.CODEX_HOME||path.join(os.homedir(),'.codex');
 if(!path.isAbsolute(root))return null;
 const time=parseInt(id.replaceAll('-','').slice(0,12),16);
 const matches=[];
 for(const offset of [0,-1,1]){
  const day=new Date(time+offset*86400000).toISOString().slice(0,10).split('-');
  const dir=path.join(root,'sessions',...day);
  try{
   for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
    if(entry.isFile()&&entry.name.startsWith('rollout-')&&entry.name.endsWith('-'+id+'.jsonl'))
     matches.push(path.join(dir,entry.name));
   }
  }catch(e){if(e.code!=='ENOENT')return null;}
 }
 if(matches.length!==1)return null;
 return latestModel(matches[0],id,'codex');
}

// Only inspect the UUID-named main transcript, never subagent logs, prompts
// or model preferences. A missing transcript needs a manually declared ID.
function claudeModel(env){
 const id=env.CLAUDE_CODE_SESSION_ID;
 if(env.CLAUDECODE!=='1'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id??''))return null;
 const root=env.CLAUDE_CONFIG_DIR||path.join(os.homedir(),'.claude');
 if(!path.isAbsolute(root))return null;
 const projects=path.join(root,'projects'),matches=[];
 try{
  for(const entry of fs.readdirSync(projects,{withFileTypes:true})){
   if(!entry.isDirectory())continue;
   const file=path.join(projects,entry.name,id+'.jsonl');
   if(fs.lstatSync(file,{throwIfNoEntry:false})?.isFile())matches.push(file);
  }
 }catch{return null;}
 if(matches.length>1)throw Error('AMBIGUOUS_CLAUDE_SESSION');
 return matches.length?latestModel(matches[0],id,'claude'):null;
}

function latestModel(file,id,host){
 let fd;
 try{
  fd=fs.openSync(file,'r');
  const size=fs.fstatSync(fd).size;
  const read=(pos,len)=>{
   const bytes=Buffer.alloc(len);
   if(fs.readSync(fd,bytes,0,len,pos)!==len)throw Error('short read');
   return bytes.toString('utf8');
  };
  if(host==='codex'){
   const meta=JSON.parse(read(0,Math.min(size,256*1024)).split('\n',1)[0]);
   if(meta.type!=='session_meta'||meta.payload?.id!==id)return null;
  }
  // 대화 본문에서 모델명을 추측하지 않는다. 잘리거나 불완전한 최신 기록이면 중단한다.
  // 여러 PNG가 한 턴에 포함되면 첫 블록에 모델 정보가 없다. 줄 경계에서 역순으로 읽는다.
  const limit=Math.max(0,size-64*1024*1024);
  let end=size,lineEnd=size;
  // Include a first (or only) Claude record without a preceding newline.
  while(end>limit||host==='claude'&&end===0){
   if(!end){
    const first=JSON.parse(read(0,lineEnd));
    return first.type==='assistant'?assistantModel(first,id):null;
   }
   const start=Math.max(limit,end-256*1024);
   const block=Buffer.alloc(end-start);
   if(fs.readSync(fd,block,0,block.length,start)!==block.length)return null;
   for(let at=block.lastIndexOf(10);at>=0;at=at===0?-1:block.lastIndexOf(10,at-1)){
    const pos=start+at+1;
    const line=read(pos,lineEnd-pos);
    lineEnd=pos-1;
    if(!line.trim())continue;
    const event=JSON.parse(line);
    if(host==='claude'){
     if(event.type==='assistant'&&!event.isSidechain)return assistantModel(event,id);
     continue;
    }
    if(event.type==='turn_context'){
     const model=event.payload?.model;
     return typeof model==='string'&&/^[a-z0-9.-]{1,96}$/i.test(model)?model:null;
    }
   }
   end=start;
  }
 }catch{return null;}
 finally{if(fd!==undefined)fs.closeSync(fd);}
 return null;
}

function assistantModel(event,id){
 const model=event.message?.model;
 if(event.sessionId!==id||event.isSidechain||event.message?.role!=='assistant'||typeof model!=='string'||
    (!/^[a-z0-9._:@-]{1,160}(?:\[1m\])?$/i.test(model)&&!bedrockArn.test(model)))return null;
 return model;
}

// Strip only recognized transport wrappers. Keep the raw model for audit
// records, explicit allowlists and provider calls.
// Opaque deployments and application profile IDs do not attest a model tier.
const bedrockArn=/^arn:aws(?:-us-gov|-cn)?:bedrock:[a-z0-9-]{1,20}:(?::foundation-model\/|[0-9]{12}:inference-profile\/)((?:(?:us|eu|apac|au|jp|global)\.)?anthropic\.claude-[a-z0-9.-]+(?::\d+)?)$/i;
function modelBase(value){
 const raw=typeof value==='string'?value.trim().toLowerCase():'';
 if(raw==='opus[1m]')return 'opus';
 const id=bedrockArn.exec(raw)?.[1]??raw;
 const match=/^(?:(?:(?:us|eu|apac|au|jp|global)\.)?anthropic\.)?(claude-(?:opus|fable|sonnet|haiku)(?:-\d+(?:[.-]\d+)*)?)(?:@\d{8}|-v\d+(?::\d+)?)?(?:\[1m\])?$/.exec(id);
 return match?.[1]??raw;
}

export const HOSTS={
 claude:{label:'Claude Code',family:'anthropic',skills:'.claude/skills',projectSkills:'.claude/skills',userSkills:'.claude/skills'},
 codex:{label:'Codex',family:'openai',skills:'.codex/skills',projectSkills:'.codex/skills',userSkills:'.codex/skills'},
 agy:{label:'Antigravity',family:'google',skills:'.agents/skills',projectSkills:'.agents/skills',userSkills:'.gemini/config/skills'},
 gemini:{label:'Gemini CLI',family:'google',skills:'.gemini/skills',projectSkills:'.gemini/skills',userSkills:'.gemini/skills'}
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
 const detected=[];
 if(env.CLAUDECODE==='1')detected.push('claude');
 if(inCodex(env))detected.push('codex');
 if(env.GEMINI_CLI==='1')detected.push('gemini');
 if([env.ANTIGRAVITY_AGENT,env.AGY_SESSION_ID,env.ANTIGRAVITY_SESSION_ID].some(v=>v?.trim()&&!/^(0|false)$/i.test(v.trim())))detected.push('agy');
 if(detected.length>1)throw Error('HOST_SIGNAL_CONFLICT: --host 또는 HFGS_HOST 명시 필요 ('+detected.join(', ')+')');
 return detected.length?{host:detected[0],source:'detected'}:{host:'claude',source:'default'};
}
export const hostWarning=({source})=>source==='default'?`호스트를 알 수 없어 claude로 봄. Codex·Antigravity·Gemini CLI에서 쓰면 ${HOST_ENV}=codex|agy|gemini 를 환경에 두거나 --host로 정할 것`:null;

// 모델 계열. 리뷰 독립성은 모델을 만든 회사로 판단한다. 모델 이름을 알면 그것이 먼저다(agy는 Claude 모델도 돌린다).
const FAMILY={claude:'anthropic',codex:'openai',agy:'google',gemini:'google','gemini-api':'google'};
export const unsupportedModel=id=>/(?:^|[-_./:\s])(?:grok|xai)(?:$|[-_./:\s])/i.test(id);
export function familyOf(who,model){
 model=modelBase(model);
 if(unsupportedModel(who)||unsupportedModel(model))return null;
 if(/^(claude[- ]|fable\b|opus\b)/i.test(model??''))return 'anthropic';
 if(/^(gpt[- ]|o\d|codex\b)/i.test(model??''))return 'openai';
 if(/^(gemini[- ]|neon\b|carbon\b|argon\b|orchestrator )/i.test(model??''))return 'google';
 return FAMILY[who]??null;
}
export function hostModel(host,env=process.env){
 const declared=env[HOST_MODEL_ENV];
 const actual=host==='claude'?claudeModel(env):host==='codex'?sessionModel(env):null;
 if(actual&&declared&&leadEligibility(actual).base!==leadEligibility(declared).base)
  throw Error('DIRECTOR_CHANGED: HFGS_HOST_MODEL과 현재 세션 모델이 다름');
 return actual??declared;
}
export const hostFamily=(host,env=process.env)=>familyOf(host,hostModel(host,env));

// 작성자와 계열이 다른 리뷰어를 고른다. agy는 맨 뒤다: 다른 에이전트가 agy를 구동하는 것은 구글 개인 요금제 약관에 걸린다.
export const REVIEWER_ORDER=['codex','claude','gemini-api','agy'];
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
 const base=modelBase(model)
  .replace(/\s*\((low|medium|high|xhigh|max)\)$/,'')
  .replace(/^orchestrator \((neon|carbon)\)$/,'$1')
  .replace(/\s+/g,'-').replace(/-(low|medium|high|xhigh|max)$/,'');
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

// Opt-in local execution records unknown model IDs without assuming a provider family.
export function assertLocalDirector(model,host,env=process.env){
 const declared=model==='unknown'?null:model;
 if(env.HFGS_DIRECTOR_ALLOWLIST!==undefined){
  const allow=env.HFGS_DIRECTOR_ALLOWLIST.split(',').map(id=>id.trim()).filter(Boolean);
  if(!declared||!allow.includes(declared))throw Error('DIRECTOR_NOT_ALLOWED: HFGS_DIRECTOR_ALLOWLIST');
 }
 const family=familyOf(null,declared);
 if(family&&host!=='agy'&&family!==HOSTS[host]?.family)throw Error('LEAD_HOST_MISMATCH: 리드 호스트와 모델 계열이 다름');
 return {base:modelBase(declared)||null,family};
}
