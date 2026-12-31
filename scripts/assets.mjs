#!/usr/bin/env node
// 이미지·효과음을 asset-pipeline MCP 서버로 만든다(v2 5단계). 리드는 그림을 그리거나 소리를 합성하지 않고
// 이 스크립트가 MCP 서버를 stdio로 직접 띄워 asset_build_brief → asset_route → asset_generate → asset_inspect_run을
// 한 프로세스 수명 안에서 돈다(서버가 죽으면 STARTING인 run의 자식 프로세스를 더 추적할 수 없다).
// 프롬프트는 작업 파일이 아니라 애셋 매니페스트 항목(prompt, negative_prompt)에서 읽는다. 매니페스트는 검사 기준 파일이라
// 작업 범위 밖에 있고, 무엇을 만들지와 어떤 규격이어야 하는지가 한 곳에 있게 된다.
//
//   generate TASK.json   후보를 만든다. 결과는 HFGS_HOME/assets/<task_id>/에 모이고 게임 저장소에는 쓰지 않는다.
//   pick     TASK.json N 사용자가 보고 들어 고른 후보 N을 --approved --sha256 HASH로 반입한다.
//   status   TASK.json   저장된 run_id로 미확정 실행과 채택 상태를 다시 조회하고 노트를 보여 준다.
// 사용법:
//   node scripts/assets.mjs generate TASK.json [TASK2.json ...] [--repo DIR] [--candidates N] [--allow-experimental]
//   node scripts/assets.mjs sheet TASK.json [--repo DIR] [--format png|html]
//   node scripts/assets.mjs batch BATCH.json [--repo DIR] [--candidates N] [--seed S]
//   node scripts/assets.mjs progress|resume BATCH_ID [--repo DIR]
//   node scripts/assets.mjs pick TASK.json <N> --approved --sha256 HASH [--from FILE --conversion JSON] [--repo DIR]
//   node scripts/assets.mjs status TASK.json
// MCP 서버는 HFGS_ASSET_MCP(JSON {"command":..,"args":[..],"env":{..}})가 있으면 그것을, 없으면 현재 호스트 우선으로
// Antigravity·Gemini(~/.gemini/config/mcp_config.json 및 활성 플러그인, ~/.gemini/settings.json)·Claude(~/.claude.json)·Codex(~/.codex/config.toml)에서 찾는다.
// 종료 코드: 성공 0, 생성 실패·차단 1, 사용법·환경 오류 2.
import fs from 'node:fs';
import os from 'node:os';
import {createHash,randomUUID} from 'node:crypto';
import path from 'node:path';
import readline from 'node:readline';
import {spawn as spawnChild,spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {assetBase,nearest} from './lib/asset-receipt.mjs';
import {writeSheet} from './lib/asset-sheet.mjs';
import {unsupportedModel} from './lib/host.mjs';
import {plan,loadKinds,homeDir,pipelineReferences} from './task.mjs';
import {resolveHost,normalizeHost} from './lib/host.mjs';
import {checkAsset,readPng} from '../tools/check-assets.mjs';

function fail(m,usage=true){throw Object.assign(Error(m),{usage});}
const str=v=>typeof v==='string'&&v.trim().length>0;
export const PENDING=['STARTING','RUNNING'];
const SERVER_KEYS=['asset_pipeline','asset-pipeline','assetpipe'];

// Antigravity의 plugin.json은 JSONC(주석·후행 쉼표)를 허용한다. 문자열 안의 "//"나 쉼표는 건드리지 않는다.
export function parseJsonc(text){
 const src=String(text??'').replace(/^\uFEFF/,'');
 let noComments='',inString=false;
 for(let i=0;i<src.length;i++){
  const c=src[i],n=src[i+1];
  if(inString){
   noComments+=c;
   if(c==='\\'){if(i+1<src.length)noComments+=src[++i];}
   else if(c==='"')inString=false;
   continue;
  }
  if(c==='"'){inString=true;noComments+=c;continue;}
  if(c==='/'&&n==='/'){while(i<src.length&&src[i]!=='\n')i++;if(i<src.length)noComments+='\n';continue;}
  if(c==='/'&&n==='*'){i+=2;while(i<src.length&&!(src[i]==='*'&&src[i+1]==='/'))i++;i++;continue;}
  noComments+=c;
 }
 let cleaned='',str2=false;
 for(let i=0;i<noComments.length;i++){
  const c=noComments[i];
  if(str2){
   cleaned+=c;
   if(c==='\\'){if(i+1<noComments.length)cleaned+=noComments[++i];}
   else if(c==='"')str2=false;
   continue;
  }
  if(c==='"'){str2=true;cleaned+=c;continue;}
  if(c===','){
   let j=i+1;
   while(j<noComments.length&&/\s/.test(noComments[j]))j++;
   if(noComments[j]==='}'||noComments[j]===']')continue;
  }
  cleaned+=c;
 }
 return JSON.parse(cleaned);
}
const readJsonc=file=>{try{return parseJsonc(fs.readFileSync(file,'utf8'));}catch{return null;}};
const pickServer=file=>{
 const servers=readJsonc(file)?.mcpServers??{};
 const key=SERVER_KEYS.find(k=>servers[k]&&servers[k].disabled!==true);
 return key?{entry:servers[key],source:`${file} mcpServers.${key}`}:null;
};

// Codex config.toml에서 [mcp_servers.*] 및 [mcp_servers.*.env] 테이블만 읽는다.
export function parseCodexMcpToml(text){
 const src=String(text??'').replace(/^\uFEFF/,''),servers={};
 const skipInline=(s,i)=>{while(i<s.length&&(s[i]===' '||s[i]==='\t'))i++;return i;};
 const skipAll=(s,i)=>{
  while(i<s.length){
   const c=s[i];
   if(c===' '||c==='\t'||c==='\r'||c==='\n'){i++;continue;}
   if(c==='#'){while(i<s.length&&s[i]!=='\n')i++;continue;}
   break;
  }
  return i;
 };
 const skipLine=(s,i)=>{while(i<s.length&&s[i]!=='\n')i++;return i<s.length?i+1:i;};
 const readStr=(s,i)=>{
  const q=s[i++];
  let out='';
  if(q==="'"){
   while(i<s.length&&s[i]!=="'"&&s[i]!=='\n')out+=s[i++];
   if(s[i]==="'")i++;
   return {value:out,next:i};
  }
  const ESC={b:'\b',t:'\t',n:'\n',f:'\f',r:'\r','"':'"','\\':'\\'};
  while(i<s.length&&s[i]!=='"'){
   if(s[i]==='\\'&&i+1<s.length){
    const e=s[++i];
    if(ESC[e]!==undefined){out+=ESC[e];i++;}
    else if(e==='u'&&/^[0-9a-fA-F]{4}$/.test(s.slice(i+1,i+5))){out+=String.fromCodePoint(parseInt(s.slice(i+1,i+5),16));i+=5;}
    else if(e==='U'&&/^[0-9a-fA-F]{8}$/.test(s.slice(i+1,i+9))){out+=String.fromCodePoint(parseInt(s.slice(i+1,i+9),16));i+=9;}
    else{out+=e;i++;}
    continue;
   }
   out+=s[i++];
  }
  if(s[i]==='"')i++;
  return {value:out,next:i};
 };
 const readKeyParts=(s,i)=>{
  const parts=[];
  for(;;){
   i=skipInline(s,i);
   if(s[i]==='"'||s[i]==="'"){const r=readStr(s,i);parts.push(r.value);i=r.next;}
   else{
    const start=i;
    while(i<s.length&&/[A-Za-z0-9_-]/.test(s[i]))i++;
    if(i===start)break;
    parts.push(s.slice(start,i));
   }
   i=skipInline(s,i);
   if(s[i]==='.')i++;else break;
  }
  return {parts,next:i};
 };
 const readVal=(s,i)=>{
  i=skipInline(s,i);
  if(s[i]==='"'||s[i]==="'")return readStr(s,i);
  if(s[i]==='['){
   const arr=[];i++;
   for(;;){
    i=skipAll(s,i);
    if(i>=s.length||s[i]===']')return {value:arr,next:i<s.length?i+1:i};
    const item=readVal(s,i);
    arr.push(item.value);
    i=skipAll(s,item.next);
    if(s[i]===',')i++;
    else if(s[i]===']')return {value:arr,next:i+1};
    else break;
   }
   return {value:arr,next:i};
  }
  if(s[i]==='{'){
   const obj={};i++;
   for(;;){
    i=skipAll(s,i);
    if(i>=s.length||s[i]==='}')return {value:obj,next:i<s.length?i+1:i};
    const k=readKeyParts(s,i);
    i=skipInline(s,k.next);
    if(!k.parts.length||s[i]!=='=')break;
    const v=readVal(s,i+1);
    obj[k.parts.join('.')]=String(v.value);
    i=skipAll(s,v.next);
    if(s[i]===',')i++;
    else if(s[i]==='}')return {value:obj,next:i+1};
    else break;
   }
   return {value:obj,next:i};
  }
  const start=i;
  while(i<s.length&&!/[\s,\[\]{}#]/.test(s[i]))i++;
  const raw=s.slice(start,i);
  if(raw==='true')return {value:true,next:i};
  if(raw==='false')return {value:false,next:i};
  return {value:raw,next:i};
 };

 let cur=null,i=0;
 while(i<src.length){
  i=skipAll(src,i);
  if(i>=src.length)break;
  if(src[i]==='['){
   if(src[i+1]==='['){cur=null;i=skipLine(src,i);continue;}
   const {parts,next}=readKeyParts(src,i+1);
   i=skipInline(src,next);
   if(src[i]===']')i=skipLine(src,i+1);else{cur=null;i=skipLine(src,i);continue;}
   if(parts[0]==='mcp_servers'&&parts.length===2){
    cur={name:parts[1],sub:null};
    servers[cur.name]??={env:{}};
   }else if(parts[0]==='mcp_servers'&&parts.length===3&&parts[2]==='env'){
    cur={name:parts[1],sub:'env'};
    servers[cur.name]??={env:{}};
   }else cur=null;
   continue;
  }
  const {parts,next}=readKeyParts(src,i);
  i=skipInline(src,next);
  if(!parts.length||src[i]!=='='){i=skipLine(src,i);continue;}
  const {value,next:after}=readVal(src,i+1);
  i=after;
  if(!cur)continue;
  const entry=servers[cur.name];
  if(cur.sub==='env'&&parts.length===1){entry.env[parts[0]]=String(value);continue;}
  if(cur.sub!==null)continue;
  if(parts.length===2&&parts[0]==='env'){entry.env[parts[1]]=String(value);continue;}
  if(parts.length!==1)continue;
  const k=parts[0];
  if(k==='enabled')entry.disabled=!value;
  else if(k==='disabled')entry.disabled=Boolean(value);
  else if(k==='env'&&value&&typeof value==='object'&&!Array.isArray(value))entry.env={...entry.env,...value};
  else if(['command','args','url','serverUrl','type'].includes(k))entry[k]=value;
 }
 return servers;
}

function findAntigravityServer(home){
 const configDir=path.join(home,'.gemini','config');
 const hit=pickServer(path.join(configDir,'mcp_config.json'));
 if(hit)return hit;
 const pluginsDir=path.join(configDir,'plugins');
 const pluginStates=readJsonc(path.join(configDir,'config.json'))?.plugins??{};
 let dirs=[];
 try{dirs=fs.readdirSync(pluginsDir).sort();}catch{}
 for(const dir of dirs){
  const pluginPath=path.join(pluginsDir,dir);
  try{if(!fs.statSync(pluginPath).isDirectory())continue;}catch{continue;}
  const manifest=readJsonc(path.join(pluginPath,'plugin.json'));
  if(!manifest||typeof manifest!=='object'||Array.isArray(manifest))continue;
  const override=pluginStates[dir]?.enabled;
  const enabled=typeof override==='boolean'?override:manifest.disabled!==true;
  if(!enabled)continue;
  const pluginHit=pickServer(path.join(pluginPath,'mcp_config.json'));
  if(pluginHit)return pluginHit;
 }
 return pickServer(path.join(home,'.gemini','settings.json'));
}

// Repository settings may veto a shared server. Only an explicitly
// untracked or ignored local file may also grant permission.
function checkoutClaudeSettings(root){
 const dir=path.join(root,'.claude');
 const stat=fs.lstatSync(dir,{throwIfNoEntry:false});
 if(!stat)return [];
 if(!stat.isDirectory())fail('CLAUDE_MCP_INVALID_SETTINGS');
 const denyOnly=c=>({disabledMcpjsonServers:c.disabledMcpjsonServers});
 const shared=denyOnly(approvalSettings(path.join(dir,'settings.json')));
 const name='.claude/settings.local.json',file=path.join(root,name);
 if(!fs.lstatSync(file,{throwIfNoEntry:false}))return [shared];
 // A staged deletion followed by a new copy yields multiple records.
 const r=spawnSync('git',['-C',root,'--no-optional-locks','status','--porcelain=v1','-z',
  '--no-renames','--ignored','--untracked-files=all','--',name],{encoding:'utf8',windowsHide:true});
 const untracked=r.status===0&&['?? ','!! '].some(prefix=>r.stdout===prefix+name+'\0');
 const local=approvalSettings(file);
 return [shared,untracked?local:denyOnly(local)];
}

function approvalSettings(file){
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(!stat)return {};
 if(!stat.isFile())fail('CLAUDE_MCP_INVALID_SETTINGS');
 const settings=readJsonc(file);
 if(!settings||typeof settings!=='object'||Array.isArray(settings))fail('CLAUDE_MCP_INVALID_SETTINGS');
 for(const key of ['enabledMcpjsonServers','disabledMcpjsonServers']){
  if(settings[key]!==undefined&&(!Array.isArray(settings[key])||!settings[key].every(str)))
   fail('CLAUDE_MCP_INVALID_SETTINGS: '+key);
 }
 return settings;
}

function findClaudeServer(home,env,repo){
 const custom=env.CLAUDE_CONFIG_DIR;
 if(custom&&!path.isAbsolute(custom))fail('CLAUDE_CONFIG_DIR 절대 경로 필요');
 const file=custom?path.join(custom,'.claude.json'):path.join(home,'.claude.json');
 if(!repo)return pickServer(file);
 const config=readJsonc(file)??{};
 const root=fs.realpathSync.native(repo);
 const same=key=>{
  if(!path.isAbsolute(key))return false;
  try{return fs.realpathSync.native(key)===root;}catch{return false;}
 };
 const candidates=Object.keys(config.projects??{}).filter(same);
 if(candidates.length>1)fail('CLAUDE_MCP_AMBIGUOUS_PROJECT');
 const project=candidates.length?(config.projects[candidates[0]]??{}):{};
 const includes=(list,key)=>Array.isArray(list)&&list.includes(key);
 function find(servers,source,hash){
  const key=SERVER_KEYS.find(k=>Object.hasOwn(servers??{},k));
  if(!key)return null;
  const entry=servers[key];
  if(!entry||entry.disabled===true||entry.enabled===false||
     [project,config].some(c=>includes(c.disabledMcpServers,key)))fail('CLAUDE_MCP_DISABLED: '+key);
  if(hash){
   // Claude authorizes a name. This process launches the command directly,
   // so also bind the reviewed bytes, without trusting repository settings.
   const userFile=path.join(custom||path.join(home,'.claude'),'settings.json');
   // A checkout-provided settings.json must never count as user approval.
   const rel=fs.existsSync(userFile)?path.relative(root,fs.realpathSync.native(userFile)):null;
   const user=rel&&(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep))?approvalSettings(userFile):{};
   const sources=[project,user,...checkoutClaudeSettings(root)];
   if(sources.some(c=>includes(c.disabledMcpjsonServers,key)))fail('CLAUDE_MCP_DISABLED: '+key);
   if(!sources.some(c=>includes(c.enabledMcpjsonServers,key)))fail('CLAUDE_MCP_APPROVAL_REQUIRED: '+key);
   if(env.HFGS_CLAUDE_MCP_SHA256!==hash)fail('CLAUDE_MCP_HASH_APPROVAL_REQUIRED: '+source+' sha256='+hash);
  }
  return {entry,source:source+' mcpServers.'+key};
 }
 const local=find(project.mcpServers,file+' (local)');
 if(local)return {...local,cwd:root};
 const shared=path.join(root,'.mcp.json');
 if(fs.existsSync(shared)){
  if(!fs.lstatSync(shared).isFile())fail('CLAUDE_MCP_FILE_REQUIRED');
  const bytes=fs.readFileSync(shared);
  const hit=find(parseJsonc(bytes.toString('utf8')).mcpServers,shared,createHash('sha256').update(bytes).digest('hex'));
  if(hit)return {...hit,cwd:root};
 }
 return find(config.mcpServers,file);
}

function findCodexServer(home,env){
 const file=path.join(env.CODEX_HOME||path.join(home,'.codex'),'config.toml');
 let text;
 try{text=fs.readFileSync(file,'utf8');}catch{return null;}
 const servers=parseCodexMcpToml(text);
 const key=SERVER_KEYS.find(k=>servers[k]&&servers[k].disabled!==true);
 return key?{entry:servers[key],source:`${file} mcp_servers.${key}`}:null;
}

// MCP 서버 명령. 스크립트가 서버를 직접 띄우므로 현재 호스트를 우선해 등록된 설정을 읽는다.
export function serverCommand({env=process.env,home=os.homedir(),host,repo=process.cwd()}={}){
 let found,source,cwd;
 if(env.HFGS_ASSET_MCP){
  try{found=JSON.parse(env.HFGS_ASSET_MCP);}catch{fail('HFGS_ASSET_MCP는 {"command": "...", "args": [...]} JSON');}
  source='HFGS_ASSET_MCP';
 }else{
  const resolved=host!==undefined&&host!==null?{host:normalizeHost(host),source:'flag'}:resolveHost({env});
  const mapped=resolved.source==='default'?null:(resolved.host==='gemini'?'agy':resolved.host);
  const order=mapped?[mapped,...['agy','claude','codex'].filter(h=>h!==mapped)]:['agy','claude','codex'];
  const finders={
   agy:()=>findAntigravityServer(home),
   claude:()=>findClaudeServer(home,env,mapped==='claude'?repo:null),
   codex:()=>findCodexServer(home,env)
  };
  for(const h of order){
   const hit=finders[h]();
   if(hit){found=hit.entry;source=hit.source;cwd=hit.cwd;break;}
  }
  if(!found)fail(`asset-pipeline MCP 서버를 찾지 못함: ~/.gemini/config/mcp_config.json(및 활성 플러그인), ~/.claude.json, ~/.codex/config.toml에 ${SERVER_KEYS[0]}가 없음. `
   +'사용 중인 호스트(Antigravity·Claude Code·Codex)에 asset_pipeline MCP를 등록하거나 HFGS_ASSET_MCP에 명령을 JSON으로 적을 것');
 }
 if((found.type!==undefined&&found.type!=='stdio')||found.url!==undefined||found.serverUrl!==undefined)
  fail(`${source}: stdio 서버만 띄울 수 있음(type: ${found.type??'http'})`);
 if(!str(found.command))fail(`${source}: command가 없음`);
 const args=found.args??[];
 if(!Array.isArray(args)||!args.every(str))fail(`${source}: args는 문자열 배열`);
 return {command:found.command,args,env:found.env??{},source,...(cwd?{cwd}:{})};
}

// 최소 MCP 클라이언트(stdio, 줄 단위 JSON-RPC). 도구 호출 하나가 요청 하나다.
export class McpClient{
 constructor(server,{spawn=spawnChild,env=process.env}={}){
  this.server=server;this.spawn=spawn;this.env=env;this.pending=new Map();this.id=0;this.stderr='';
 }
 start(){
  const {command,args,env}=this.server;
  this.child=this.spawn(command,args,{cwd:this.server.cwd,env:{...this.env,...env},stdio:['pipe','pipe','pipe'],windowsHide:true});
  this.child.stdin.on('error',e=>this.abort(e));
  this.child.on('error',e=>this.abort(Error(`MCP 서버를 띄우지 못함(${command}): ${e.message}`)));
  this.child.on('exit',(code,signal)=>this.abort(Error(`MCP 서버가 끝남(${signal??code})${this.stderr?': '+this.stderr.trim().slice(-800):''}`)));
  this.child.stderr.on('data',d=>{this.stderr=(this.stderr+d).slice(-4000);});
  readline.createInterface({input:this.child.stdout}).on('line',line=>{
   if(!line.trim())return;
   let msg;
   try{msg=JSON.parse(line);}catch{return;}
   const p=this.pending.get(msg.id);
   if(!p)return;
   this.pending.delete(msg.id);
   if(msg.error)p.reject(Error(`MCP ${p.method}: ${msg.error.message??JSON.stringify(msg.error)}`));else p.resolve(msg.result);
  });
  return this.request('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'hf-game-studio',version:'0.1.0'}})
   .then(r=>{this.notify('notifications/initialized');return r;});
 }
 abort(err){
  this.exited=err;
  for(const p of this.pending.values())p.reject(err);
  this.pending.clear();
 }
 send(msg){
  if(this.exited)throw this.exited;
  this.child.stdin.write(JSON.stringify(msg)+'\n');
 }
 notify(method,params){this.send({jsonrpc:'2.0',method,...(params?{params}:{})});}
 request(method,params,{timeoutMs=5*60*1000}={}){
  const id=++this.id;
  return new Promise((resolve,reject)=>{
   const timer=setTimeout(()=>{this.pending.delete(id);reject(Error(`MCP ${method}: ${Math.round(timeoutMs/1000)}초 안에 응답이 없음`));},timeoutMs);
   this.pending.set(id,{method,resolve:v=>{clearTimeout(timer);resolve(v);},reject:e=>{clearTimeout(timer);reject(e);}});
   try{this.send({jsonrpc:'2.0',id,method,params});}catch(e){clearTimeout(timer);this.pending.delete(id);reject(e);}
  });
 }
 // 도구 결과는 structuredContent가 있으면 그것, 없으면 첫 텍스트를 JSON으로 읽는다. isError는 서버 쪽 예외다.
 async call(name,args={},options){
  const r=await this.request('tools/call',{name,arguments:args},options);
  const text=(r.content??[]).filter(c=>c.type==='text').map(c=>c.text).join('\n');
  if(r.isError)throw Object.assign(Error(`${name}: ${text||'도구 오류'}`),{usage:false,tool:name});
  if(r.structuredContent!==undefined)return r.structuredContent?.result??r.structuredContent;
  try{return JSON.parse(text);}catch{return text;}
 }
 close(){
  if(!this.child||this.exited)return;
  try{this.child.stdin.end();}catch{}
  this.child.kill();
 }
}

function safeId(id){
 if(typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id))fail('task_id 오류');
 return id;
}
export const noteFile=(id,env=process.env,repo)=>path.join(assetBase(homeDir(env),'assets',safeId(id),repo),id+'.json');
export const candidateDir=(id,env=process.env,repo)=>path.join(path.dirname(noteFile(id,env,repo)),id);
const sha=data=>createHash('sha256').update(data).digest('hex');
// JSON object order is not part of a task, a spec, or an MCP result.
export const hash=value=>sha(JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
 Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v));
const now=()=>new Date().toISOString();
const stat=f=>fs.lstatSync(f,{throwIfNoEntry:false});
const sleepMs=ms=>new Promise(r=>setTimeout(r,ms));
const relSafe=(repo,f)=>path.relative(repo,f).split(path.sep).join('/');
const stopped=['FAILED','BLOCKED','UNAVAILABLE','TIMEOUT','UNKNOWN'];
const runId=id=>typeof id==='string'&&/^[a-f0-9]{32}$/.test(id);
function conflict(msg){fail('CONFLICT: '+msg,false);}
export function regular(file){
 if(!str(file)||!path.isAbsolute(file)||!stat(file)?.isFile()||fs.realpathSync(file)!==path.resolve(file))
  conflict('일반 파일 경로만 허용: '+file);
 return fs.readFileSync(file);
}
function inside(parent,file){
 const rel=path.relative(parent,file);
 return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
}
function destination(repo,file){
 const dest=path.resolve(repo,file);
 if(!inside(repo,dest)||relSafe(repo,dest)!==file||file.includes(':')||file.includes('\\')||file.includes('\0'))
  conflict('대상 상대 경로 오류');
 for(let dir=path.dirname(dest);dir!==repo;dir=path.dirname(dir)){
  const entry=stat(dir);
  if(entry&&!entry.isDirectory())conflict('대상 연결 경로 거부');
 }
 const entry=stat(dest);
 return {dest,target_sha256:entry?sha(regular(dest)):null};
}
export function readNote(id,env=process.env,repo){
 return readNoteAt(noteFile(id,env,repo));
}
function readNoteAt(file){
 if(!stat(file))fail('작업 노트가 없음: '+file);
 try{return JSON.parse(regular(file).toString('utf8'));}
 catch(e){conflict('노트 읽기 실패: '+e.message);}
}
export function persist(file,note){
 const tmp=file+'.'+randomUUID()+'.tmp';
 const fd=fs.openSync(tmp,'wx',0o600);
 try{fs.writeFileSync(fd,JSON.stringify(note,null,1)+'\n');fs.fsyncSync(fd);}
 finally{fs.closeSync(fd);}
 fs.renameSync(tmp,file);
}
export function context(task,repo){
 const t=target(task,{repo});
 if(!task.scope.paths.includes(t.file))conflict('대상이 task 범위 밖에 있음');
 const {dest,target_sha256}=destination(repo,t.file);
 const {project_id,output_class}=task.asset_pipeline;
 const identity={task_id:task.task_id,repo,project_id,output_class,file:t.file,task_sha256:hash(task),spec_sha256:hash(t.spec)};
 if(task.asset_pipeline.reference_images)identity.reference_sha256=pipelineReferences(task.asset_pipeline)
  .map(ref=>sha(regular(path.resolve(repo,ref))));
 return {t,dest,target_sha256,identity};
}
// Reclaim only a local lock whose owner is known to have exited. Serialize
// reclaimers so an older read can never unlink a replacement worker's lock.
export function acquireAssetLock(file){
 const record=JSON.stringify({pid:process.pid,host:os.hostname(),at:now()});
 const create=name=>fs.writeFileSync(name,record,{flag:'wx',mode:0o600});
 const busy=()=>conflict('동시 실행 잠금: '+file);
 try{create(file);}
 catch(e){
  if(e.code!=='EEXIST')throw e;
  const guard=file+'.recover';
  try{create(guard);}catch{busy();}
  try{
   let owner;
   try{owner=JSON.parse(regular(file));}catch{busy();}
   if(owner.host!==os.hostname()||!Number.isSafeInteger(owner.pid)||owner.pid<=0)busy();
   let dead=false;
   try{process.kill(owner.pid,0);}catch(error){dead=error.code==='ESRCH';}
   if(!dead)busy();
   fs.unlinkSync(file);
   try{create(file);}catch{busy();}
  }finally{fs.unlinkSync(guard);}
 }
 return ()=>fs.unlinkSync(file);
}
async function locked(task,repo,env,mode,fn){
 repo=fs.realpathSync(repo);
 plan(task,{repo,baselineWarning:false,warn:()=>{}});
 const ctx=context(task,repo);
 const file=noteFile(task.task_id,env,repo),dir=path.join(path.dirname(file),task.task_id);
 const base=path.dirname(file);
 let ancestor=base;
 while(!stat(ancestor)){
  if(ancestor===path.dirname(ancestor))conflict('노트 볼륨 없음');
  ancestor=path.dirname(ancestor);
 }
 if(inside(repo,base)||inside(repo,fs.realpathSync(ancestor))||fs.realpathSync(ancestor)!==ancestor)
  conflict('후보와 노트는 게임 저장소 밖의 실제 폴더에 보관');
 fs.mkdirSync(base,{recursive:true});
 const unlock=acquireAssetLock(file+'.lock');
 try{
  const existing=stat(file);
  const note=existing||mode!=='generate'?readNoteAt(file):
   {...ctx.identity,target_sha256:ctx.target_sha256,candidates:[]};
  if(!note||!Array.isArray(note.candidates)||
     hash(Object.fromEntries(Object.keys(ctx.identity).map(key=>[key,note[key]])))!==hash(ctx.identity)||
     note.candidates.some((c,i)=>c?.n!==i+1||!/^[a-f0-9-]{36}$/.test(c.intent_id)||c.brief_sha256!==note.brief_sha256))
   conflict('작업·프로젝트·대상·규격 또는 노트 불일치');
  // Legacy single-reference notes did not record this hash. Bind new ones
  // without changing the identity contract of existing receipts.
  const checkReference=()=>{
   if(!task.asset_pipeline.reference_image)return;
   const ref=path.resolve(repo,task.asset_pipeline.reference_image);
   if(!existing&&!note.reference_sha256)note.reference_sha256=[sha(regular(ref))];
   if(note.reference_sha256&&note.reference_sha256[0]!==sha(regular(ref)))conflict('참조 이미지 변경');
  };
  checkReference();
  if(mode==='generate'&&existing)conflict('기존 노트 재제출 금지. status로 확인하고 새 요청에는 별도 task_id 사용');
  if(mode!=='status'&&(note.picked||note.target_sha256!==ctx.target_sha256))conflict('이미 반입했거나 계획 뒤 대상 변경');
  if(stat(dir)&&!stat(dir).isDirectory())conflict('후보 경로 오류');
  let previous=existing?hash(note):null;
  const save=()=>{
   if(previous===null?stat(file):!stat(file)||hash(readNoteAt(file))!==previous)
    conflict('실행 중 노트가 변경됨');
   persist(file,note);
   previous=hash(note);
  };
  const recheck=()=>{
   if(fs.realpathSync(repo)!==repo)conflict('저장소 경로 변경');
   checkReference();
   const current=context(task,repo);
   if(hash(current.identity)!==hash(ctx.identity)||current.target_sha256!==note.target_sha256)
    conflict('작업·규격 또는 대상 변경');
  };
  await fn({...ctx,repo,file,dir,note,save,recheck});
  return {note,file,dir};
 }finally{unlock();}
}

// 작업이 만들 애셋과 그 매니페스트 항목. 애셋 작업은 파일 하나를 만든다(후보가 여럿이어도 고르는 것은 하나).
export function target(task,{repo}){
 const kind=loadKinds().kinds[task.kind];
 if(!kind?.pipeline)fail(`${task.kind}는 asset-pipeline 작업이 아님`);
 const files=task.asset_files??task.scope.paths.filter(p=>/\.(png|wav)$/i.test(p));
 if(files.length!==1)fail(`애셋 작업은 PNG·WAV 하나를 만든다: scope.paths(또는 asset_files)에 ${files.length}개`);
 const [file]=files;
 const manifestPath=path.join(repo,task.assets_manifest);
 let manifest;
 try{manifest=JSON.parse(fs.readFileSync(manifestPath,'utf8'));}catch(e){fail(`매니페스트를 읽을 수 없음(${task.assets_manifest}): ${e.message}`);}
 const matches=(manifest.assets??[]).filter(a=>a.file===file);
 if(matches.length>1)conflict('매니페스트 대상 중복');
 const [spec]=matches;
 if(!spec)fail(`매니페스트(${task.assets_manifest})에 ${file} 항목이 없음`);
 if(!str(spec.prompt))fail(`매니페스트 항목 ${file}에 prompt가 없음: 무엇을 만들지는 매니페스트에 적는다(검사 기준과 한 곳)`);
 if(spec.negative_prompt!==undefined&&!str(spec.negative_prompt))fail(`매니페스트 항목 ${file}의 negative_prompt는 비지 않은 문자열`);
 const sfx=task.asset_pipeline.output_class==='SFX';
 if(!/\.(png|wav)$/i.test(file)||sfx!==/\.wav$/i.test(file))fail(`output_class ${task.asset_pipeline.output_class}와 파일 ${file}의 형식이 맞지 않음`);
 const min=spec.min_alpha_ratio;
 if(min!==undefined&&(sfx||!Number.isFinite(min)||min<0||min>1))fail('min_alpha_ratio는 PNG용 0~1 사이 숫자');
 const assetId=path.basename(file).replace(/\.[^.]+$/,'').replace(/[^A-Za-z0-9_-]/g,'-').slice(0,64)||'asset';
 return {file,spec,assetId,sfx,ext:path.extname(file).toLowerCase()};
}

// asset_build_brief 인자. task.mjs의 pipelineDirectives가 리드에게 시키는 것과 같은 값이다.
export function briefArgs(task,{spec,assetId},{repo}){
 const p=task.asset_pipeline;
 const args={request_text:spec.prompt,requested_output_type:p.output_class,asset_id:assetId,project_id:p.project_id};
 if(p.duration_seconds!==undefined)args.duration_seconds=p.duration_seconds;
 if(p.workflow_id)args.workflow_id=p.workflow_id;
 const [ref]=pipelineReferences(p);
 if(ref)args.reference_image=path.resolve(repo,ref);
 return args;
}
const needsTransparency=spec=>spec.alpha===true||(Number.isFinite(spec.min_alpha_ratio)&&spec.min_alpha_ratio>0);
// 생성 해상도와 게임의 납품 규격을 분리한다.
export function prepareBrief(brief,task,spec,{allowExperimental=false}={}){
 const {workflow_id,output_class}=task.asset_pipeline;
 const preferences={...brief.workflow_preferences};
 delete preferences.allow_experimental;
 if(workflow_id)preferences.id=workflow_id;
 if(allowExperimental===true&&workflow_id)preferences.allow_experimental=true;
 const out={...brief,workflow_preferences:preferences};
 if(spec.negative_prompt)out.negative_prompt=spec.negative_prompt;
 if(output_class!=='SFX'){
  const c={...brief.constraints};
  if(output_class==='PIXEL_STATIC')c.resolution=workflow_id==='krea2_pixel64'?[64,64]:null;
  else if(spec.width!==undefined&&spec.height!==undefined)c.resolution=[spec.width,spec.height];
  if(needsTransparency(spec)||typeof spec.alpha==='boolean')c.transparency=needsTransparency(spec);
  if(spec.max_kb!==undefined)c.max_file_kb=spec.max_kb;
  out.constraints=c;
 }
 return out;
}

// The role, not a filename or the order of outputs, selects a delivery.
const usages=['CANDIDATE','APPROVED_FOR_SCOPE','DIAGNOSTIC','REVIEW_ONLY','ADOPTED'];
const adoptionActions={CANDIDATE:'DECIDE',ADOPTED:'USE',REJECTED:'FIX_INPUT'};
const adoptionResult=v=>v?.version===1&&Object.hasOwn(adoptionActions,v.review);
export const previewable=c=>c.status==='REVIEW_REQUIRED'&&(c.previewable===true||c.eligible===true)&&!!c.candidate;
const rowIdentity=({usage,...row})=>row;
export const technicalPass=(v,qa)=>v?.technical_qa==='PASS'&&!(qa??[]).some(q=>['FAILED','FAIL','BLOCKED','NEEDS_REVIEW'].includes(q.status));
const roles=['SOURCE','PREVIEW','OPAQUE_MASTER','TRANSPARENT_DELIVERY','IMAGE','AUDIO_ORIGINAL','AUDIO_WAV','FRAME','SHEET','TIMING','GODOT','PHASER','REPORT'];
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).length===keys.length&&keys.every(k=>Object.hasOwn(o,k));
function verified(row){
 const data=regular(row.path);
 if(row.bytes!==data.length||row.sha256!==sha(data))conflict('무결성 오류: '+row.id);
 return data;
}
function pixelProof(r,row){
 const a=r.static_approval;
 if(a?.valid!==true||a.status!=='APPROVED_STATIC_MASTER'||!str(a.reviewed_by)||!str(a.approved_at)||
    !str(r.manifest)||a.record!==path.join(path.dirname(r.manifest),'approval_record.json'))
  conflict('Pixel64 마스터 승인 근거 필요');
 const bytes=regular(a.record),record=JSON.parse(bytes);
 if(record.status!==a.status||record.approved_export!==a.approved_export||record.reviewed_by!==a.reviewed_by||
    record.approved_at!==a.approved_at||record.approved_export_sha256!==sha(regular(a.approved_export)))
  conflict('Pixel64 마스터 승인 해시 오류');
 if(row.role==='TRANSPARENT_DELIVERY'){
  if(a.transparent!==row.path||record.delivery?.transparent!==row.path||record.delivery.transparent_sha256!==row.sha256)
   conflict('Pixel64 투명 승인 근거 필요');
 }else if(row.path!==a.approved_export||row.sha256!==record.approved_export_sha256)conflict('승인 마스터 불일치');
 return {record:a.record,record_sha256:sha(bytes),master_sha256:record.approved_export_sha256,reviewed_by:a.reviewed_by};
}
function matchRun(r,c,note,t){
 if(!r||r.run_id!==c.run_id||r.project_id!==note.project_id||
  (r.asset_id!=null&&r.asset_id!==t.assetId)||(r.output_class!=null&&r.output_class!==note.output_class)||
  (r.workflow_id!=null&&r.workflow_id!==c.workflow_id))conflict('run_id 또는 실행 출처 불일치');
}
function delivery(r,c,note,t){
 matchRun(r,c,note,t);
 const v=r.result_v1,pixel=note.output_class==='PIXEL_STATIC';
 const adoption=adoptionResult(v),adopted=adoption&&v.review==='ADOPTED';
 const qaPass=technicalPass(v,r.qa);
 if(r.status!=='REVIEW_REQUIRED'||r.error||r.error_code||(r.game_ready===true&&!adopted)||
    !exact(v,['version','execution','engine_status','technical_qa','review','dispatch','artifacts','blocked_reason','next_actions','game_ready'])||
    v.version!==1||v.execution!=='COMPLETED'||v.game_ready!==adopted||v.blocked_reason!==null||
    (adoption?!['PASS','FAIL','NEEDS_REVIEW','NOT_RUN','UNKNOWN'].includes(v.technical_qa):!qaPass)||v.engine_status!==r.engine_status||
    !['ATTEMPTED','CONFIRMED','UNKNOWN','NOT_APPLICABLE'].includes(v.dispatch)||
    !Array.isArray(v.artifacts)||!Array.isArray(v.next_actions)||v.next_actions.length!==1)
  conflict('result_v1 완료·QA 근거 부족');
 const allowed=t.sfx?['AUDIO_CANDIDATE_READY_REVIEW_REQUIRED']:pixel&&!adoption?['EXPORT_READY_REVIEW_REQUIRED']:
  ['CANDIDATE_READY_REVIEW_REQUIRED','CANDIDATE_REVIEW_REQUIRED','EXPORT_READY_REVIEW_REQUIRED',
   ...(adoption?['PIXEL_GATE_REVIEW_REQUIRED','RESOLUTION_REVIEW_REQUIRED']:[])];
 const actions=adoption?adoptionActions:t.sfx?{LISTENING_REQUIRED:'REQUEST_LISTENING',LISTENED:'REQUEST_HUMAN_REVIEW'}:
  {HUMAN_REQUIRED:'REQUEST_HUMAN_REVIEW',APPROVED_FOR_SCOPE:'CHECK_TARGET_IMPORT'};
 if(!allowed.includes(v.engine_status)||!Object.hasOwn(actions,v.review)||actions[v.review]!==v.next_actions[0])
  conflict('기술·시각·청취 검토 상태 오류');
 const ids=new Set();
 for(const a of v.artifacts){
  if(!exact(a,['id','role','path','sha256','bytes','usage','bundle_id'])||!str(a.id)||ids.has(a.id)||
    !roles.includes(a.role)||!usages.includes(a.usage)||!str(a.path)||!path.isAbsolute(a.path)||
    !/^[a-f0-9]{64}$/.test(a.sha256)||!Number.isSafeInteger(a.bytes)||a.bytes<0||
    !(a.bundle_id===null||str(a.bundle_id))||
    (adoption?!['CANDIDATE','ADOPTED','DIAGNOSTIC'].includes(a.usage)||a.usage==='ADOPTED'&&!adopted:
     a.usage==='ADOPTED'||a.usage==='APPROVED_FOR_SCOPE'&&v.review!=='APPROVED_FOR_SCOPE'))
   conflict('result_v1 아티팩트 오류');
  ids.add(a.id);
  if(a.usage!=='DIAGNOSTIC')verified(a);
 }
 const role=t.sfx?'AUDIO_WAV':needsTransparency(t.spec)?'TRANSPARENT_DELIVERY':pixel?'OPAQUE_MASTER':'IMAGE';
 const matches=v.artifacts.filter(a=>a.role===role&&['CANDIDATE','APPROVED_FOR_SCOPE','ADOPTED'].includes(a.usage));
 if(adoption&&v.review==='REJECTED')return {row:null,adoption,eligible:false,reason:'Asset Pipeline에서 후보가 거절됨'};
 if(adoption&&pixel&&!matches.length&&!adopted)return {row:null,adoption,eligible:false,reason:'Pixel64 납품 후보 대기'};
 if(matches.length!==1||path.extname(matches[0].path).toLowerCase()!==t.ext)conflict('납품 역할 누락 또는 중복: '+role);
 const row=matches[0];
 if(!adoption&&pixel&&(v.review!=='APPROVED_FOR_SCOPE'||row.usage!=='APPROVED_FOR_SCOPE'))conflict('Pixel64 승인 필요');
 const eligible=adoption?adopted&&row.usage==='ADOPTED'&&qaPass:true;
 const pixel_approval=pixel&&eligible?pixelProof(r,row):null;
 return {row,adoption,eligible,pixel_approval,
  reason:eligible?null:!qaPass?'기술 QA 검토 대기':'해당 납품 파일의 Asset Pipeline 채택 대기'};
}

function recordInspection(ctx,c,r){
 const {note,t,dir,save}=ctx;
 matchRun(r,c,note,t);
 const v=r.result_v1;
 if((c.adoption_contract===true||adoptionResult(c.result_v1))&&v?.execution==='COMPLETED'&&!adoptionResult(v))
  conflict('채택 계약에서 구형 응답으로 변경');
 if(adoptionResult(v))c.adoption_contract=true;
 if(!PENDING.includes(r.status)||v?.blocked_reason)c.inspections.push({at:now(),status:r.status,result_v1:v??null,error:r.error??null});
 Object.assign(c,{awaiting_review:false,status:r.status,engine_status:r.engine_status??null,review_items:r.review_items??[],
  manifest:r.manifest??null,static_approval:r.static_approval??null,qa:r.qa??[],result_v1:v??null,error:r.error??null,inspection_error:r.error??null,error_code:r.error_code??null,game_ready:false,eligible:false,previewable:false});
 if(v?.execution==='UNKNOWN')c.status='UNKNOWN';
 else if(v?.blocked_reason||['BLOCKED','FAILED'].includes(v?.execution))
  c.status=stopped.includes(r.status)?r.status:v.execution==='FAILED'?'FAILED':'BLOCKED';
 if(PENDING.includes(c.status)){
  if(v!==undefined&&(v?.version!==1||v.execution!=='RUNNING'||v.next_actions?.[0]!=='POLL'))c.status='UNKNOWN';
  save();return;
 }
 c.finished_at=now();
 c.diagnostics=[...(Array.isArray(v?.artifacts)?v.artifacts:[]).filter(a=>a?.usage==='DIAGNOSTIC').map(a=>a.path),
  ...[r.outputs,r.review_files].filter(Array.isArray).flat().map(a=>typeof a==='string'?a:a?.path)].filter(str);
 if(c.status==='REVIEW_REQUIRED'){
  if(!v){c.error='구형 응답: 검토 전용';save();return;}
  if(v.version===1&&v.execution==='COMPLETED'&&v.blocked_reason===null&&
    (['TECHNICAL_REQUIRED','RESOLUTION_REQUIRED'].includes(v.review)||
     (note.output_class==='PIXEL_STATIC'&&v.review==='HUMAN_REQUIRED'))){
   c.error='기술 검토 또는 Pixel64 승인 대기';
   c.awaiting_review=true;
   save();return;
  }
  const {row,pixel_approval,eligible,reason,adoption}=delivery(r,c,note,t);
  if(!row){c.error=reason;c.awaiting_review=adoption;save();return;}
  if(c.sha256&&(c.sha256!==row.sha256||c.output!==row.path||c.artifact_id!==row.id||c.role!==row.role))conflict('기존 후보 변경');
  if(c.pixel_approval&&pixel_approval&&hash(c.pixel_approval)!==hash(pixel_approval))conflict('기존 픽셀 승인 변경');
  const bytes=verified(row);
  fs.mkdirSync(dir,{recursive:true});
  const copy=path.join(dir,c.intent_id+t.ext);
  if(fs.realpathSync(dir)!==dir||(c.candidate&&c.candidate!==copy))conflict('후보 경로 변경');
  if(!stat(copy))fs.writeFileSync(copy,bytes,{flag:'wx',mode:0o600});
  if(sha(regular(copy))!==row.sha256)conflict('후보 복사 무결성 오류');
  Object.assign(c,{output:row.path,candidate:copy,artifact_id:row.id,role:row.role,sha256:row.sha256,
   pixel_approval:pixel_approval??c.pixel_approval??null,spec_errors:checkAsset(t.spec,()=>bytes),
   eligible,previewable:true,awaiting_review:adoption&&!eligible,error:reason,diagnostics:[]});
 }else if(!stopped.includes(c.status))c.status='UNKNOWN';
 save();
}
function stop(ctx,c,status,error){
 Object.assign(c,{status,error,eligible:false,previewable:false,finished_at:now()});
 ctx.save();
}
async function inspect(ctx,c,client,timeoutMs){
 let r;
 try{
  r=await client.call('asset_inspect_run',{run_id:c.run_id},{timeoutMs});
 }catch(e){
  stop(ctx,c,/응답이 없음/.test(e.message)?'TIMEOUT':'UNKNOWN',e.message+'; status로 같은 run_id만 재조회');
  return;
 }
 try{recordInspection(ctx,c,r);}
 catch(e){stop(ctx,c,'BLOCKED',e.message);}
}
async function pollRun(ctx,c,client,{intervalMs=5000,timeoutMs=30*60*1000,sleep=sleepMs}){
 const deadline=Date.now()+timeoutMs;
 while(PENDING.includes(c.status)){
  const remaining=deadline-Date.now();
  if(remaining<=0){stop(ctx,c,'TIMEOUT','원격 실행은 계속 돌 수 있다. status로 확인');break;}
  await inspect(ctx,c,client,remaining);
  if(PENDING.includes(c.status))await sleep(Math.max(0,Math.min(intervalMs,deadline-Date.now())));
 }
}

export async function generate(task,{repo=process.cwd(),client,candidates=1,seed,intervalMs=5000,timeoutMs=30*60*1000,env=process.env,log=()=>{},sleep=sleepMs,allowExperimental=false,batch}={}){
 if(!Number.isInteger(candidates)||candidates<1||candidates>8)fail('--candidates는 1~8');
 if(seed!==undefined&&(!Number.isSafeInteger(seed)||seed<0||!Number.isSafeInteger(seed+candidates-1)))fail('--seed는 0 이상의 안전한 정수');
 if(![intervalMs,timeoutMs].every(v=>Number.isFinite(v)&&v>=0&&v<=2147483647))fail('시간 범위 오류');
 if(allowExperimental===true&&!task.asset_pipeline?.workflow_id)fail('--allow-experimental에는 명시적인 workflow_id가 필요');
 return locked(task,repo,env,batch?.continuing?'continue':'generate',async ctx=>{
  const {note,t}=ctx;
  if(batch){
   batch.validate(ctx);
   if(batch.continuing){
    if(hash(note.batch??null)!==hash(batch.binding)||note.authorized_candidates!==candidates||
       !note.candidates.length||note.candidates.length>=candidates||
       !note.candidates.every(c=>previewable(c)&&!c.spec_errors.length&&technicalPass(c.result_v1,c.qa)))
     conflict('배치의 기존 후보를 재제출할 수 없음');
   }else note.batch=batch.binding;
   const original=ctx.save;
   ctx.save=()=>{original();batch.record(note);};
  }
  const {save}=ctx;
  const args=briefArgs(task,t,{repo:ctx.repo});
  const built=await client.call('asset_build_brief',args);
  if(built.status!=='BRIEF_READY'||!built.brief)fail('asset_build_brief 실패: '+built.status,false);
  if(built.brief.project_id!==note.project_id||built.brief.asset_id!==t.assetId||built.brief.output_class!==note.output_class)
   conflict('brief 출처 불일치');
  const brief=prepareBrief(built.brief,task,t.spec,{allowExperimental});
  const references=pipelineReferences(task.asset_pipeline).map(ref=>path.resolve(ctx.repo,ref));
  if(references.length>1){
   // The MCP adapter validates all paths in the finalized brief before routing or execution.
   brief.source={type:'REFERENCE_IMAGE',paths:[references[0]],references:references.slice(1)};
  }
  const route=await client.call('asset_route',{brief});
  const workflow=route.selected_workflow;
  if(unsupportedModel(workflow))fail('asset_route 차단(BLOCKED): 지원하지 않는 workflow_id '+workflow,false);
  const experimental=route.experimental===true||route.requires_experimental_consent===true||
   [route.workflow_status,route.workflow?.status,route.selected_workflow_status,route.validation_status].includes('EXPERIMENTAL');
  if(route.status!=='ROUTED'||!str(workflow)||route.selected_pipeline!==note.output_class||
   (task.asset_pipeline.workflow_id&&workflow!==task.asset_pipeline.workflow_id)||
   (workflow==='krea2_pixel64'&&note.output_class==='PIXEL_STATIC'&&brief.constraints.resolution===null)||
   (experimental&&allowExperimental!==true))
   fail('asset_route 차단(BLOCKED): '+(route.missing_requirements?.length?route.missing_requirements:[route.reason]).join('; ')+
    ' 실험 경로는 명시적 워크플로와 사용자 동의가 필요. Pixel64는 명시적 native 64 필요',false);
  if(references.length>1&&(!Number.isSafeInteger(route.max_reference_images)||route.max_reference_images<references.length))
   fail(`asset_route 차단(BLOCKED): ${workflow}의 참조 ${references.length}장 지원을 서버가 확인하지 않음 (max_reference_images)`,false);
  log('경로: '+workflow);
  if(batch?.continuing&&(note.brief_sha256!==hash(brief)||note.candidates.some(c=>c.workflow_id!==workflow)))
   conflict('배치 재개 중 brief 또는 워크플로 변경');
  note.brief_sha256=hash(brief);
  note.authorized_candidates=candidates;
  if(allowExperimental===true&&!note.experimental_consent)note.experimental_consent={source:'--allow-experimental',workflow_id:workflow,at:now()};
  for(let i=note.candidates.length;i<candidates;i++){
   ctx.recheck();
   batch?.checkInputs();
   if(hash(brief)!==note.brief_sha256)conflict('brief 변경');
   const c={n:i+1,intent_id:randomUUID(),seed:seed===undefined?null:seed+i,workflow_id:workflow,
    brief_sha256:note.brief_sha256,status:'UNKNOWN',error:'제출 여부 수동 대조 필요',started_at:now(),
    run_id:null,candidate:null,eligible:false,spec_errors:null,inspections:[]};
   note.candidates.push(c);
   save(); // The server cannot deduplicate an intent ID. A crash here must never trigger a resend.
   let g;
   try{g=await client.call('asset_generate',{brief,seed:c.seed});}
   catch(e){stop(ctx,c,'UNKNOWN',e.message+'; run_id 수신 전 연결 종료, 수동 대조 필요');break;}
   if(runId(g?.run_id)){
    c.run_id=g.run_id;
    c.error='status로 기존 run_id 대조 필요';
    save();
   }
   if(PENDING.includes(g?.status)&&g?.result_v1&&(g.result_v1.version!==1||g.result_v1.blocked_reason||g.result_v1.execution!=='RUNNING')){
    stop(ctx,c,'BLOCKED','제출 응답의 실행 상태 불일치');break;
   }
   if(!c.run_id||!PENDING.includes(g?.status)){
    const status=stopped.includes(g?.status)?g.status:'UNKNOWN';
    stop(ctx,c,status,g?.error||g?.review_items?.join('; ')||(status==='UNKNOWN'?'수동 대조 필요':status));
    break;
   }
   if(note.candidates.some(other=>other!==c&&other.run_id===c.run_id)||
      (g.workflow_id!=null&&g.workflow_id!==workflow)||(g.project_id!=null&&g.project_id!==note.project_id)||
      (g.output_class!=null&&g.output_class!==note.output_class)||(g.asset_id!=null&&g.asset_id!==t.assetId)){
    stop(ctx,c,'BLOCKED','중복 run_id 또는 실행 출처 불일치');break;
   }
   c.status=g.status;c.error=null;
   save();
   await pollRun(ctx,c,client,{intervalMs,timeoutMs,sleep});
   log('후보 '+c.n+': '+c.status+' '+(previewable(c)?(c.spec_errors.length?'규격 불일치':c.error??'규격 OK'):c.error??'검토 필요'));
   if(!previewable(c)||c.spec_errors.length||!technicalPass(c.result_v1,c.qa))break;
  }
 });
}

export function readBatchNote(task,repo,env,validate){
 return locked(task,repo,env,'status',validate);
}

export async function status(task,{repo=process.cwd(),env=process.env,client,recovery}={}){
 return locked(task,repo,env,'status',async ctx=>{
  if(recovery)recovery.validate(ctx);
  if(ctx.note.picked)return;
  for(const c of ctx.note.candidates){
   if(!runId(c.run_id)){
    if(c.status==='UNKNOWN'){c.error='run_id 없음: 해당 요청 수동 대조 필요. 재제출 금지';ctx.save();}
    continue;
   }
   if(PENDING.includes(c.status)||['TIMEOUT','UNKNOWN','REVIEW_REQUIRED'].includes(c.status)||
      (c.status==='BLOCKED'&&adoptionResult(c.result_v1)&&c.result_v1.execution==='COMPLETED'&&c.result_v1.blocked_reason===null)){
   if(recovery&&previewable(c)&&!c.spec_errors?.length&&technicalPass(c.result_v1,c.qa))continue;
   await inspect(ctx,c,client,300000);
   if(recovery&&PENDING.includes(c.status))await pollRun(ctx,c,client,recovery);
   }
  }
 });
}

const html=value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

export function loadImage(file,expected,label){
 const data=regular(file),digest=sha(data);
 if(expected&&digest!==expected)conflict('비교 시트 이미지 해시 불일치: '+label);
 const mime={'.png':'png','.jpg':'jpeg','.jpeg':'jpeg','.webp':'webp'}[path.extname(file).toLowerCase()];
 if(!mime)fail('비교 시트 참조는 PNG, JPEG, WebP만 지원: '+file,false);
 return {data,digest,mime};
}
export async function comparisonSheet(task,{repo=process.cwd(),env=process.env,format='png'}={}){
 if(!['png','html'].includes(format))fail('--format은 png 또는 html');
 let output;
 await locked(task,repo,env,'status',async ({repo,dir,note,t})=>{
  if(t.sfx)fail('비교 시트는 이미지 작업 전용');
  const references=pipelineReferences(task.asset_pipeline).map((ref,i)=>({
   file:path.resolve(repo,ref),badge:i?'R'+i:'SRC',label:`${i===0?'편집 원본':'기준 '+i} · ${ref}`,hash:note.reference_sha256?.[i]
  }));
  const candidates=note.candidates.filter(previewable).map(c=>{
   const file=path.join(dir,c.intent_id+t.ext);
   if(file!==c.candidate||!/^[a-f0-9]{64}$/.test(c.sha256))conflict('비교 시트 후보 경로 또는 해시 오류');
   const state=adoptionResult(c.result_v1)?(c.eligible?' · 채택됨':' · 미리보기 전용'):'';
   const failed=!!c.spec_errors?.length||!technicalPass(c.result_v1,c.qa);
   return {file,failed,preview:!c.eligible,badge:'#'+c.n+' '+(failed?'QA!':!c.eligible?'VIEW':'OK'),label:`후보 ${c.n}${state}`,hash:c.sha256,errors:[...(c.spec_errors??[]),...(c.error?[c.error]:[])]};
  });
  if(!candidates.length)fail('비교 시트를 만들 수 있는 이미지 후보가 없음',false);
  const items=[...references,...candidates];
  if(format==='png'){
   for(const item of items){
    item.hash??=sha(regular(item.file));
    item.load=()=>loadImage(item.file,item.hash,item.label);
   }
   output=await writeSheet(dir,'comparison-'+randomUUID(),t.file,items);
   return;
  }
  const cell=({file,label,hash,errors})=>{
   const {data,digest,mime}=loadImage(file,hash,label);
   return `<figure><a href="${html(pathToFileURL(file).href)}"><img alt="${html(label)}" src="data:image/${mime};base64,${data.toString('base64')}"></a>
<figcaption><strong>${html(label)}</strong><code>${digest}</code>${errors?.length?`<p>${html(errors.join(' · '))}</p>`:''}</figcaption></figure>`;
  };
  const content=`<!doctype html>
<html lang="ko"><meta charset="utf-8"><meta name="viewport" content="width=device-width">
<title>${html(note.task_id)} · 후보 비교</title>
<style>
body{margin:2rem;font:1rem system-ui;color:#202020;background:#fafafa}
main{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:1rem}
figure{margin:0}figure a{display:grid;height:260px;place-items:center;background:repeating-conic-gradient(#d1d1d1 0% 25%,#fff 0% 50%) 50%/20px 20px}
img{display:block;width:100%;height:260px;object-fit:contain}figcaption{padding:.6rem 0}code{display:block;overflow-wrap:anywhere}
</style><h1>${html(t.file)}</h1>
<p>이미지를 누르면 원본이 열립니다. 번호와 SHA-256을 확인한 뒤 승인합니다.</p>
<main>${items.map(cell).join('\n')}</main></html>`;
  output=path.join(dir,'comparison-'+randomUUID()+'.html');
  fs.writeFileSync(output,content,{flag:'wx',mode:0o600});
 });
 return output;
}
// Approval is an explicit assertion about the exact bytes the user viewed/listened to.
// --from additionally needs a user-confirmed conversion record, never an unrelated file.
function converted(from,conversion,c,input,ctx){
 if(from===undefined)return {data:input,conversion:null};
 if(!conversion||ctx.t.sfx||ctx.note.output_class==='PIXEL_STATIC')fail('--from: 승인된 이미지 축소 변환 기록 필요');
 const file=path.resolve(ctx.repo,from);
 if(inside(ctx.repo,file)||path.extname(file).toLowerCase()!=='.png')fail('--from은 게임 저장소 밖 PNG만 허용');
 const proof=JSON.parse(regular(path.resolve(ctx.repo,conversion)));
 const data=regular(file);
 const a=readPng(input),b=readPng(data);
 if(proof?.operation!=='nearest-downscale'||proof.run_id!==c.run_id||proof.input_sha256!==sha(input)||
    proof.output_sha256!==sha(data)||proof.approved_by_user!==true||!str(proof.reviewed_by)||
    b.width>=a.width||b.height>=a.height||a.width*b.height!==a.height*b.width)
  fail('--from: 허용한 변환의 입력·출력 해시와 사용자 확인 필요');
 nearest(input,data);
 return {data,conversion:{file,operation:proof.operation,input_sha256:c.sha256,output_sha256:proof.output_sha256,
  reviewed_by:proof.reviewed_by,approved_by_user:true}};
}

function publishNewFile(tmp,dest){
 try{fs.linkSync(tmp,dest);}
 catch(e){
  if(process.platform!=='win32'||!['EISDIR','EPERM','ENOSYS','ENOTSUP','EOPNOTSUPP'].includes(e.code)||
     !stat(tmp)?.isFile()||stat(dest))throw e;
  // Windows File.Move refuses an existing destination and renames within this directory, including on exFAT.
  const powershell=path.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
  const move=spawnSync(powershell,['-NoProfile','-NonInteractive','-Command',
   "$ErrorActionPreference = 'Stop'; [Console]::OutputEncoding = [Text.Encoding]::UTF8; [IO.File]::Move($env:HFGS_PICK_TEMP_FILE, $env:HFGS_PICK_DEST_FILE)"],{
   env:{...process.env,HFGS_PICK_TEMP_FILE:tmp,HFGS_PICK_DEST_FILE:dest},
   encoding:'utf8',windowsHide:true
  });
  if(move.error)throw move.error;
  if(move.status!==0){
   if(stat(dest))conflict('반입 중 대상 파일이 생김: '+dest);
   fail('새 파일 반입 실패: '+(move.stderr?.trim()||move.signal||move.status),false);
  }
 }
}

export async function pick(task,n,{repo=process.cwd(),approved=false,sha256,from,conversion,env=process.env,client}={}){
 if(approved!==true)fail('pick에는 --approved가 필요함: 사용자가 직접 시각·청취 검토 후 고른 경우만 허용');
 let chosen;
 const result=await locked(task,repo,env,'pick',async ctx=>{
  const {note,save,t,dest,dir}=ctx;
  const c=note.candidates.find(c=>c.n===n||c.run_id===String(n));
  if(!c)fail('후보 '+n+'이 없음(있는 번호: '+note.candidates.map(c=>c.n).join(', ')+')');
  if(!previewable(c)||!runId(c.run_id))fail('반입 불가: '+c.status,false);
  if(!str(sha256)||sha256!==c.sha256)fail('--sha256으로 사용자가 확인한 정확한 후보 해시 필요');
  if(!client)fail('승인 전 동일 run_id 재검사 필요');
  const saved={...c,error:Object.hasOwn(c,'inspection_error')?c.inspection_error:c.error,project_id:note.project_id,output_class:note.output_class};
  const first=delivery(saved,c,note,t);
  const fresh=await client.call('asset_inspect_run',{run_id:c.run_id});
  let last;
  try{last=delivery(fresh,c,note,t);}
  catch(e){
   c.inspections.push({at:now(),status:fresh?.status??'UNKNOWN',result_v1:fresh?.result_v1??null,error:e.message});
   stop(ctx,c,'BLOCKED',e.message);
   throw e;
  }
  if((c.adoption_contract===true||first.adoption)&&!last.adoption)conflict('채택 계약에서 구형 응답으로 변경');
  if(last.row&&(hash(rowIdentity(first.row))!==hash(rowIdentity(last.row))||
    last.row.sha256!==sha256||last.row.path!==c.output||last.row.id!==c.artifact_id||last.row.role!==c.role||
    (c.pixel_approval&&last.pixel_approval&&hash(last.pixel_approval)!==hash(c.pixel_approval))||
    c.candidate!==path.join(dir,c.intent_id+t.ext)))conflict('납품 파일 또는 승인 변경');
  if(!last.eligible){
   recordInspection(ctx,c,fresh);
   fail('반입 불가: '+(last.reason??'Asset Pipeline 채택 필요'),false);
  }
  if(last.adoption&&from!==undefined)fail('새 채택 계약은 채택한 파일의 정확한 해시만 반입 가능',false);
  if(!last.adoption&&(hash(first)!==hash(last)||hash(last.pixel_approval)!==hash(c.pixel_approval)))conflict('납품 파일 또는 승인 변경');
  const input=regular(c.candidate);
  if(sha(input)!==sha256)conflict('후보 해시 불일치');
  const {data,conversion:proof}=converted(from,conversion,c,input,ctx);
  const errors=checkAsset(t.spec,()=>data);
  if(errors.length)fail('매니페스트 규격에 맞지 않음: '+errors.join('; '),false);
  if(last.adoption)recordInspection(ctx,c,fresh);
  ctx.recheck();
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  ctx.recheck();
  const tmp=dest+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(tmp,data,{flag:'wx'});
  try{
   ctx.recheck();
   if(note.target_sha256===null)publishNewFile(tmp,dest);
   else fs.renameSync(tmp,dest);
  }finally{if(stat(tmp))fs.unlinkSync(tmp);}
  const digest=sha(regular(dest));
  if(digest!==sha(data))conflict('복사 후 해시 오류');
  note.picked={n:c.n,run_id:c.run_id,intent_id:c.intent_id,artifact_id:c.artifact_id,role:c.role,
   source:c.output,candidate_sha256:sha256,conversion:proof,destination:note.file,sha256:digest,
   review:t.sfx?'listening':'visual',approved_by_user:true,pixel_approval:last.pixel_approval,
   ...(last.adoption?{pipeline_review:'ADOPTED',pipeline_artifact_usage:last.row.usage}:{}),
   game_ready:false,at:now()};
  save();
  chosen={candidate:c,dest};
 });
 return {...result,...chosen};
}

function parseArgs(argv){
 const [command,...rest]=argv,opts={positional:[]};
 const taskFile=command==='progress'&&rest[0]?.startsWith('--')?undefined:rest.shift();
 const FLAGS={'--format':'format','--repo':'repo','--candidates':'candidates','--seed':'seed','--interval':'interval','--timeout':'timeout','--from':'from','--conversion':'conversion','--sha256':'sha256'};
 for(let i=0;i<rest.length;i++){
  const a=rest[i];
  if(a==='--json')opts.json=true;
  else if(a==='--approved')opts.approved=true;
  else if(a==='--allow-experimental')opts.allowExperimental=true;
  else if(FLAGS[a]){if(rest[i+1]===undefined)fail(`${a}에 값이 없음`);opts[FLAGS[a]]=rest[++i];}
  else if(a.startsWith('--'))fail(`알 수 없는 옵션: ${a}`);
  else opts.positional.push(a);
 }
 return {command,taskFile,opts};
}
const int=(v,name)=>{const n=Number(v);if(!Number.isInteger(n))fail(`${name}는 정수`);return n;};

async function refreshProgress(note,repo){
 if(!note.batch)return;
 try{
  const {assetBatch}=await import('./lib/asset-runs.mjs');
  await assetBatch('progress',note.batch.id,{repo});
 }catch(error){
  // The task receipt is already durable. A stale index never invalidates a pick.
  console.error('배치 요약은 progress로 갱신하세요: '+error.message);
 }
}

async function main(argv){
 const {command,taskFile,opts}=parseArgs(argv);
 if(!['generate','pick','status','sheet','batch','progress','resume'].includes(command)||(!taskFile&&command!=='progress'))fail('사용법: assets.mjs <generate|pick|status|sheet|batch|progress|resume> TASK.json [...]');
 if(!['generate','batch'].includes(command)&&opts.allowExperimental)fail('--allow-experimental은 generate 또는 batch 전용');
 if(command!=='generate'&&opts.positional.length!==(command==='pick'?1:0))fail('작업 인자 수 오류');
 const format=opts.format??'png';
 if(!['png','html'].includes(format))fail('--format은 png 또는 html');
 const task=['progress','resume','generate'].includes(command)?null:JSON.parse(fs.readFileSync(taskFile,'utf8'));
 const repo=path.resolve(opts.repo??process.cwd());
 if(command==='progress'&&!taskFile){
  const {listAssetRuns}=await import('./lib/asset-runs.mjs');
  const rows=listAssetRuns({repo,warn:m=>console.error(m)});
  if(opts.json)console.log(JSON.stringify(rows,null,1));
  else if(!rows.length)console.log('이 저장소의 에셋 배치 기록이 없습니다.');
  else for(const r of rows)console.log(r.id,r.updated_at,r.total,JSON.stringify(r.counts));
  return 0;
 }
 if(command==='sheet'){
  const file=await comparisonSheet(task,{repo,format});
  if(format==='png')console.log('PNG: '+file.slice(0,-3)+'.png');
  console.log('비교 시트: '+file);
  return 0;
 }
 let server;
 const client={async call(...args){
  if(!server){server=new McpClient(serverCommand({repo}));await server.start();}
  return server.call(...args);
 }};
 try{
  if(['batch','progress','resume','generate'].includes(command)){
   const {assetBatch}=await import('./lib/asset-runs.mjs');
   const legacy=command==='generate',create=legacy||command==='batch';
   const spec=legacy?{id:randomUUID(),tasks:[taskFile,...opts.positional]}:task;
   if(create&&(!spec||typeof spec.id!=='string'||!Array.isArray(spec.tasks)||Object.keys(spec).some(key=>!['id','tasks'].includes(key))))
    fail('배치 파일에는 id와 tasks 배열이 필요합니다');
   if(!create&&[opts.candidates,opts.seed,opts.format].some(v=>v!==undefined))
    fail('재개할 때 후보 수·시드·형식을 변경할 수 없습니다');
   const files=create?spec.tasks.map(f=>path.resolve(legacy?process.cwd():path.dirname(taskFile),f)):undefined;
   const result=await assetBatch(legacy?'batch':command,create?spec.id:taskFile,{
    repo,client,files,format,allowExperimental:!!opts.allowExperimental,
    candidates:opts.candidates===undefined?1:int(opts.candidates,'--candidates'),
    seed:opts.seed===undefined?undefined:int(opts.seed,'--seed'),
    intervalMs:opts.interval===undefined?5000:Number(opts.interval)*1000,
    timeoutMs:opts.timeout===undefined?30*60*1000:Number(opts.timeout)*60*1000,
    log:m=>console.error(m)});
   const {run,results,report,stopped}=result;
   if(opts.json)console.log(JSON.stringify(legacy?(files.length===1?results[0]:results):run,null,1));
   else{
    for(const entry of run.tasks){
     console.log(entry.task_id,entry.status,entry.error??'');
     for(const c of entry.candidates)console.log(' ',c.n,c.run_id??'-',c.status,c.sha256??'',c.error??'');
     if(entry.comparison_png)console.log('PNG: '+entry.comparison_png);
     if(entry.comparison_sheet)console.log('비교 시트: '+entry.comparison_sheet);
    }
    console.log('진행 기록: '+report+' · 검토 뒤 pick TASK.json N --approved --sha256 HASH');
   }
   return stopped?1:0;
  }
  if(command==='status'){
   const {note}=await status(task,{repo,client});
   await refreshProgress(note,repo);
   console.log(JSON.stringify(note,null,1));
   return note.picked||note.candidates.some(previewable)?0:1;
  }
  if(command==='pick'){
   const [n]=opts.positional;
   if(!n)fail('pick에는 후보 번호가 필요함');
   const {dest,candidate,note}=await pick(task,/^\d{1,2}$/.test(n)?Number(n):n,{repo,client,approved:opts.approved,
    sha256:opts.sha256,from:opts.from,conversion:opts.conversion});
   await refreshProgress(note,repo);
   console.log('후보 '+candidate.n+' → '+relSafe(repo,dest)+'. 다음: task.mjs verify');
   return 0;
  }
 }finally{server?.close();}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 main(process.argv.slice(2)).then(code=>process.exit(code),e=>{console.error(e.message);process.exit(e.usage===false?1:2);});
}
