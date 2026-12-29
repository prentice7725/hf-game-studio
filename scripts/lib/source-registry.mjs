// Offline resolution for task planning and verification. Only sources.mjs
// issues network requests. Git worktrees share observations, not credentials.
import fs from 'node:fs';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash,randomUUID} from 'node:crypto';
import {sections} from './markdown.mjs';

export const registryFile='design/sources.json';
export const sha=text=>createHash('sha256').update(text).digest('hex');
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const exact=(v,keys)=>object(v)&&Object.keys(v).every(k=>keys.includes(k));
const valid=s=>typeof s==='string'&&s.trim()===s&&s.length>0&&!/[\x00-\x1f]/.test(s);
const idPattern=/^[a-z][a-z0-9_-]{0,63}$/;
const digest=/^[0-9a-f]{64}$/;
const lockName=id=>'design/sources/'+id+'.lock.json';
const excerptName=(id,hash)=>'design/sources/'+id+'-'+hash+'.md';
export const normalize=s=>s.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n');
const fail=code=>{throw Error(code);};

export function localPath(repo,name){
 if(!valid(name)||/[\\:*?]/.test(name))fail('SOT_INVALID_PATH');
 let full=fs.realpathSync(repo);
 for(const part of name.split('/')){
  if(!part||/[. ]$/.test(part)||/^\.git$/i.test(part))fail('SOT_INVALID_PATH');
  full=path.join(full,part);
  const stat=fs.lstatSync(full,{throwIfNoEntry:false});
  if(stat?.isSymbolicLink())fail('SOT_INVALID_PATH');
 }
 return full;
}
function read(repo,name){
 const file=localPath(repo,name);
 const stat=fs.lstatSync(file);
 if(!stat.isFile()||stat.size>10*1024*1024)fail('SOT_INVALID_FILE');
 return normalize(new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(file)));
}

export function registry(repo){
 const config=JSON.parse(read(repo,registryFile)),seen=new Set();
 if(!exact(config,['version','sources'])||config.version!==1||!Array.isArray(config.sources)||!config.sources.length)
  fail('SOT_INVALID_REGISTRY');
 return config.sources.map(s=>{
  if(!exact(s,['id','provider','file_id','file','section','required','max_age_hours'])||
   !valid(s.id)||!idPattern.test(s.id)||seen.has(s.id)||!valid(s.section)||
   s.required!==undefined&&typeof s.required!=='boolean')fail('SOT_INVALID_ENTRY');
  seen.add(s.id);
  const common={id:s.id,section:s.section,required:s.required??true};
  if(s.provider==='markdown'&&valid(s.file)&&/\.md$/i.test(s.file)&&!/^design\/sources\//i.test(s.file)&&
     s.file_id===undefined&&s.max_age_hours===undefined){
   localPath(repo,s.file);
   return {...common,provider:s.provider,file:s.file};
  }
  const age=s.max_age_hours??24;
  if(s.provider==='drive'&&valid(s.file_id)&&/^[a-zA-Z0-9_-]{1,200}$/.test(s.file_id)&&s.file===undefined&&
     Number.isSafeInteger(age)&&age>=1&&age<=8760)
   return {...common,provider:s.provider,file_id:s.file_id,max_age_hours:age};
  fail('SOT_INVALID_ENTRY: '+s.id);
 });
}
// Registered originals and generated snapshots must never enter a task
// review by a generic patch or an unpinned legacy path.
export function privateSourcePath(repo){
 if(!fs.existsSync(path.join(repo,registryFile)))return ()=>false;
 const files=new Set(registry(repo).filter(s=>s.file).map(s=>s.file.toLowerCase()));
 return name=>{
  const key=name.toLowerCase();
  return key===registryFile||key.startsWith('design/sources/')||files.has(key);
 };
}
export function excerpt(text,title){
 const body=normalize(text);
 const found=sections(body).filter(s=>s.title===title);
 if(found.length!==1)fail(found.length?'SOT_SECTION_AMBIGUOUS':'SOT_SECTION_MISSING');
 const {start,end}=found[0];
 const lines=body.split('\n').slice(start-1,end);
 if(!lines.slice(1).join('').trim())fail('SOT_SECTION_EMPTY');
 return lines.join('\n')+'\n';
}
export function markdown(repo,s){
 const document=read(repo,s.file);
 return {version:sha(document),document};
}

// Monotonic Drive versions. A newer observation in any linked checkout must
// invalidate older snapshots even before an updated excerpt is committed.
function observationDir(repo,s){
 const root=execFileSync('git',['-C',repo,'rev-parse','--path-format=absolute','--git-common-dir'],
  {encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','pipe']}).trimEnd();
 return localPath(root,'hfgs-source-versions/'+sha(s.file_id));
}
export function observe(repo,s,version){
 if(!/^\d{1,20}$/.test(version))fail('SOT_INVALID_VERSION');
 const dir=observationDir(repo,s);
 fs.mkdirSync(dir,{recursive:true});
 const file=localPath(dir,version);
 fs.writeFileSync(file,'',{flag:'a',mode:0o600});
 const now=new Date();
 fs.utimesSync(file,now,now);
 if(latest(repo,s)?.version!==version)fail('SOT_VERSION_ROLLBACK');
}
function latest(repo,s){
 const dir=observationDir(repo,s);
 if(!fs.existsSync(dir))return null;
 const version=fs.readdirSync(dir).filter(v=>/^\d{1,20}$/.test(v)).reduce((a,b)=>!a||BigInt(b)>BigInt(a)?b:a,null);
 return version?{version,at:fs.statSync(localPath(dir,version)).mtimeMs}:null;
}

export function inspect(repo,s,now=Date.now()){
 const lock=lockName(s.id),base={id:s.id,provider:s.provider,section:s.section,required:s.required,lock};
 const file=localPath(repo,lock);
 if(!fs.existsSync(file))return {...base,state:'MISSING'};
 const meta=JSON.parse(read(repo,lock));
 if(!exact(meta,['definition','version','checked_at','sha256'])||!valid(meta.version)||!digest.test(meta.sha256)||
    !valid(meta.checked_at)||!Number.isFinite(Date.parse(meta.checked_at)))fail('SOT_INVALID_LOCK');
 const target=excerptName(s.id,meta.sha256);
 const result={...base,version:meta.version,checked_at:meta.checked_at,sha256:meta.sha256,path:target};
 if(meta.definition!==sha(JSON.stringify(s)))return {...result,state:'DEFINITION_CHANGED'};
 if(!fs.existsSync(localPath(repo,target))||sha(read(repo,target))!==meta.sha256)return {...result,state:'EXCERPT_CHANGED'};
 if(s.provider==='markdown'){
  if(!fs.existsSync(localPath(repo,s.file)))return {...result,state:'UNAVAILABLE'};
  const {version,document}=markdown(repo,s);
  if(version!==meta.version)return {...result,state:'STALE',latest_version:version};
  if(sha(excerpt(document,s.section))!==meta.sha256)return {...result,state:'EXCERPT_CHANGED'};
 }else{
  if(!/^\d{1,20}$/.test(meta.version))fail('SOT_INVALID_VERSION');
  const observed=latest(repo,s);
  if(observed&&BigInt(observed.version)>BigInt(meta.version))return {...result,state:'STALE',latest_version:observed.version};
  const checked=Math.max(Date.parse(meta.checked_at),observed?.version===meta.version?observed.at:0);
  if(checked>now+60000||now-checked>s.max_age_hours*3600000)return {...result,state:'EXPIRED'};
  result.last_checked=new Date(checked).toISOString();
 }
 return {...result,state:'CURRENT'};
}

export function saveSnapshot(repo,s,version,document){
 const text=excerpt(document,s.section),hash=sha(text);
 const target=localPath(repo,excerptName(s.id,hash)),lock=localPath(repo,lockName(s.id));
 fs.mkdirSync(path.dirname(lock),{recursive:true});
 if(!fs.existsSync(target))fs.writeFileSync(target,text,{flag:'wx'});
 if(sha(read(repo,excerptName(s.id,hash)))!==hash)fail('SOT_EXCERPT_CHANGED');
 const definition=sha(JSON.stringify(s));
 if(fs.existsSync(lock)){
  const previous=JSON.parse(read(repo,lockName(s.id)));
  if(previous.definition===definition&&previous.version===version&&previous.sha256===hash)return inspect(repo,s);
 }
 const meta={definition,version,checked_at:new Date().toISOString(),sha256:hash};
 const tmp=lock+'.'+randomUUID();
 fs.writeFileSync(tmp,JSON.stringify(meta,null,2)+'\n',{flag:'wx'});
 try{fs.renameSync(tmp,lock);}finally{fs.rmSync(tmp,{force:true});}
 return inspect(repo,s);
}

// Expiration is recoverable by checking the same Drive version. It never
// grants access to an expired excerpt or changes the stored task contract.
export function requireSourceWindow(info){
 if(info.state==='EXPIRED'){
  const id=info.ref??info.id;
  fail('SOT_REVALIDATION_REQUIRED: '+id+' (EXPIRED) — sources.mjs check '+id+' --drive');
 }
}

export function resolveRef(repo,ref){
 if(!exact(ref,['ref','required','allow_review','version','sha256'])||
    ref.required!==undefined&&typeof ref.required!=='boolean'||
    ref.allow_review!==undefined&&typeof ref.allow_review!=='boolean')fail('SOT_INVALID_REFERENCE');
 const s=registry(repo).find(item=>item.id===ref.ref);
 if(!s)fail('SOT_UNKNOWN_REFERENCE');
 if(s.required&&ref.required===false)fail('SOT_REQUIRED_SOURCE');
 const info=inspect(repo,s);
 const approved=ref.allow_review===true;
 if(ref.version===info.version&&ref.sha256===info.sha256&&info.version!==undefined)requireSourceWindow(info);
 if((approved||ref.version!==undefined||ref.sha256!==undefined)&&
    (info.state!=='CURRENT'||ref.version!==info.version||ref.sha256!==info.sha256))fail('SOT_APPROVAL_CHANGED: '+s.id);
 const criteria=[registryFile];
 if(info.version)criteria.push(info.lock);
 if(s.provider==='markdown'&&info.state==='CURRENT')criteria.push(s.file);
 return {ref:s.id,source:s.id,section:s.section,version:info.version??'unknown',checked_at:info.checked_at??'unknown',
  required:ref.required??s.required,status:info.state==='CURRENT'?'verified':'unavailable',state:info.state,
  ...(info.state==='CURRENT'?{path:info.path,sha256:info.sha256}:{}),allow_review:approved,criteria};
}

export function assertFresh(repo,sources=[]){
 for(const source of sources.filter(s=>s.ref)){
  const live=resolveRef(repo,{ref:source.ref,required:source.required});
  if(source.status==='verified')requireSourceWindow(live);
  if(source.status!==live.status||source.version!==live.version||source.sha256!==live.sha256||
     source.section!==live.section||source.checked_at!==live.checked_at||source.required&&live.status!=='verified')
   fail('SOT_REVALIDATION_REQUIRED: '+source.ref);
 }
}
