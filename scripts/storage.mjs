import {approvalHistory} from './lib/approval-ledger.mjs';
import {layout,generation,storeIntermediate} from './lib/storage-layout.mjs';
import {legacyAudit} from './lib/storage-audit.mjs';
// M17. Inventory is read-only. Eligibility is an allow-list, never a glob
// over project folders. Only the scheduler's own archived jobs can expire.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {ownerKey,homeDir,hashFiles} from './task.mjs';
import {gitOut,worktreePath} from './wave.mjs';
import {checkLinkedTree} from './lib/git-state.mjs';
import {contractHash} from './lib/execution.mjs';
import {projectLock} from './lib/delegation.mjs';

const day=86400000,GiB=2**30,hex=/^[a-f0-9]{64}$/;
const rules={version:1,days:{temp:1,cache:3,worktree:7,simulation:14,capture:14,backup:30},warn:10*GiB,high:20*GiB};
const hash=b=>createHash('sha256').update(b).digest('hex');
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const real=fs.realpathSync.native;
const git=(repo,args)=>gitOut(repo,['--no-optional-locks','-c','core.fsmonitor=false','-c','core.untrackedCache=false',...args]);
function requireSafe(test,reason){if(!test)throw Error(reason);}
function inside(dir,file){
 const rel=path.relative(dir,file);
 return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
}
function safe(root,rel){
 const full=path.resolve(root,rel);
 requireSafe(!path.relative(root,full).startsWith('..')&&!path.isAbsolute(path.relative(root,full)),'OUTSIDE_HOME');
 let p=root;
 for(const segment of path.relative(root,full).split(path.sep)){
  p=path.join(p,segment);
  const st=fs.lstatSync(p,{throwIfNoEntry:false});
  requireSafe(!st||!st.isSymbolicLink()&&(st.isDirectory()||st.isFile()&&st.nlink===1),'UNSAFE_LINK');
 }
 return full;
}
function context(env,repo){
 const home=path.resolve(homeDir(env));
 requireSafe(home!==path.parse(home).root&&(!fs.existsSync(home)||!path.relative(home,real(home))),'INVALID_STORAGE_HOME');
 const root=real(repo),dir=safe(home,'storage-v1');
 return {home,root,dir,env:{...env,HFGS_HOME:home},policy:contractHash({home,root,rules})};
}
function inventory(home,compare=false,treeOnly=false,audit){
 const sizes=new Map(),byTask=new Map(),projectBytes=new Map();
 const groups=new Map(),trees=new Map(),scratch=[],types=new Map(),issues=[];
 let total=0,count=0,latest=fs.existsSync(home)?fs.statSync(home).mtimeMs:0;
 function visit(dir,parts=[],tree){
  let entries;
  try{entries=fs.readdirSync(dir,{withFileTypes:true});}
  catch{issues.push(parts.join('/'));if(tree)tree.unsafe=true;return;}
  for(const item of entries){
   const file=path.join(dir,item.name),names=[...parts,item.name],name=names.join('/');
   try{
    const stat=fs.lstatSync(file);
    if(treeOnly&&(/^(?:review-evidence|\.hf-game-studio|\.gitmodules)$/i.test(item.name)||item.name==='.git'&&parts.length))issues.push(name);
    if(stat.isSymbolicLink()||!stat.isDirectory()&&(!stat.isFile()||stat.nlink!==1)){
     if(tree)tree.unsafe=true;
     issues.push(name);continue;
    }
    if(stat.isDirectory()){
     let child=tree;
     if(tree&&/^(?:review-evidence|\.hf-game-studio|\.git)$/i.test(item.name))tree.unsafe=true;
     if(!treeOnly&&names[0]==='worktrees'&&names.length===3){
      child={name,bytes:0,latest:stat.mtimeMs,count:0};trees.set(name,child);
     }
     visit(file,names,child);continue;
    }
    const bytes=stat.size;
    if(audit&&names[0].toLowerCase()===audit.group)audit.observe(name,stat);
    total+=bytes;count++;latest=Math.max(latest,stat.mtimeMs);
    if(names[0]==='scratch-v1'&&names[2]==='projects'&&hex.test(names[3]))projectBytes.set(names[3],(projectBytes.get(names[3])??0)+bytes);
    else if(names[0]==='scratch-v1'&&names[1])byTask.set(names[1],(byTask.get(names[1])??0)+bytes);
    if(['packages-v1','captures-v1'].includes(names[0])&&names[1])projectBytes.set(names[1],(projectBytes.get(names[1])??0)+bytes);
    groups.set(names[0],(groups.get(names[0])??0)+bytes);
    const ext=/\.csv\.gz$/i.test(name)?'.csv.gz':path.extname(name).toLowerCase()||'(none)';
    if(compare&&['.png','.tar','.csv','.csv.gz'].includes(ext)&&bytes>0&&bytes<=256*2**20&&!tree){
     const key=ext+'/'+bytes;
     if(!sizes.has(key))sizes.set(key,[]);
     sizes.get(key).push(name);
    }
    types.set(ext,(types.get(ext)??0)+bytes);
    if(tree){
     if(/^(?:review-evidence|\.hf-game-studio|\.gitmodules)$/i.test(item.name))tree.unsafe=true;
     tree.bytes+=bytes;tree.count++;tree.latest=Math.max(tree.latest,stat.mtimeMs);
     if(names.length>4&&item.name==='.git')tree.unsafe=true;
    }
    if(name.startsWith('scratch-v1/')||name.startsWith('semantic/e5-v1/vectors/'))
     scratch.push({name,bytes,latest:stat.mtimeMs});
   }catch{issues.push(name);if(tree)tree.unsafe=true;}
  }
 }
 if(fs.existsSync(home))visit(home);
 const sorted=m=>Object.fromEntries([...m].sort((a,b)=>b[1]-a[1]));
 const redundant={};
 for(const [key,names] of sizes){
  if(names.length<2)continue;
  const [ext,bytes]=key.split('/'),seen=new Set();
  for(const name of names){
   try{
    const buffer=fs.readFileSync(safe(home,name));
    if(buffer.length!==Number(bytes))throw Error('CHANGED');
    const digest=hash(buffer);
    if(seen.has(digest)){
     const row=redundant[ext]??={files:0,bytes:0};
     row.files++;row.bytes+=buffer.length;
    }
    seen.add(digest);
   }catch{issues.push(name);}
  }
 }
 return {byTask,projectBytes,redundant,total,count,latest,groups:sorted(groups),types:sorted(types),trees,scratch,issues};
}

// An archive may also represent an interrupted or cancelled campaign.
function archived(ctx,id,scope){
 const {home,root}=ctx;
 requireSafe(/^[\w-]{1,80}$/.test(id),'UNKNOWN_TASK');
 const file=safe(home,scope?'tasks/projects/'+id+'/'+scope+'.json':'tasks/'+id+'.json');
 requireSafe(fs.existsSync(file),'UNKNOWN_TASK');
 const t=read(file),key=t.campaign?.session;
 requireSafe(!scope||scope===key&&scope===t.project_key,'PROJECT_MISMATCH');
 requireSafe(t.task_id===id&&hex.test(key)&&hex.test(t.campaign.digest)&&!t.held&&t.verify?.ok===true&&
  hex.test(t.verify.id)&&t.land?.integration?.ok===true&&t.land.repo===root&&
  /^[a-f0-9]{40,64}$/.test(t.land.head)&&t.repo===worktreePath(root,id,ctx.env),'NO_VERIFIED_INTEGRATION');
 const dir=safe(home,'sessions-v1/'+key);
 for(const n of ['state.json','wave-board.json'])requireSafe(!fs.existsSync(safe(dir,n)),'ACTIVE_PROJECT');
 ctx.archives??=new Map();
 if(!ctx.archives.has(key)){
  const archives=fs.readdirSync(dir).filter(n=>/^archive-[a-f0-9-]+\.json$/.test(n)).map(n=>{
   const file=safe(dir,n);
   return {state:read(file),time:fs.statSync(file).mtimeMs};
  });
  ctx.archives.set(key,archives);
 }
 const a=ctx.archives.get(key).find(x=>x.state.digest===t.campaign.digest&&x.state.session===key);
 requireSafe(a&&!a.state.batch&&a.state.jobs.every(j=>j.status==='DONE'&&!j.publish)&&
  a.state.jobs.some(j=>j.id===id&&j.path===t.repo)&&a.state.completed.some(c=>
   c.task_id===id&&c.revision===t.land.head&&c.verification_id===t.verify.id),'NO_COMPLETE_ARCHIVE');
 const ended=Math.max(a.time,Date.parse(t.land.at),fs.statSync(file).mtimeMs);
 requireSafe(Number.isFinite(ended),'INVALID_TIME');
 return {t,key,ended};
}
function project(ctx,t,key){
 const {root}=ctx;
 const revision=key+'/'+t.land.head;
 ctx.checked??=new Set();
 if(ctx.checked.has(revision))return;
 requireSafe(!process.env.GIT_DIR&&!process.env.GIT_INDEX_FILE&&!process.env.GIT_COMMON_DIR&&!process.env.GIT_WORK_TREE&&!ctx.env.GIT_DIR&&!ctx.env.GIT_WORK_TREE&&!ctx.env.GIT_INDEX_FILE&&!ctx.env.GIT_COMMON_DIR,'GIT_OVERRIDE');
 const [top,common]=git(root,['rev-parse','--path-format=absolute','--show-toplevel','--git-common-dir']).trimEnd().split(/\r?\n/);
 requireSafe(real(top)===root&&contractHash(real(common))===key,'PROJECT_MISMATCH');
 git(root,['merge-base','--is-ancestor',t.land.head,'HEAD']);
 ctx.checked.add(revision);
}
// Absolute evidence references can cross cards. Never prune a path used by
// another task, even if the producing card is already archived.
function checkReferences(ctx,name){
 if(!ctx.bindings){
  const bindings=[];
  if(fs.existsSync(safe(ctx.home,'approvals'))){
   const decisions=approvalHistory(ctx.root,ctx.home);
   bindings.push(JSON.stringify(decisions).replace(/\\+/g,'/').toLowerCase());
  }
  for(const area of ['tasks','task-history','reviews','assets','runs','review-evidence','campaigns','sessions-v1','review-png-v1','review-receipts-v1','review-policies-v1','calls','lessons-v1','lesson-review-v1']){
   const dir=safe(ctx.home,area);
   if(!fs.existsSync(dir))continue;
   function walk(folder){
    for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
     const file=safe(ctx.home,path.relative(ctx.home,path.join(folder,entry.name)));
     if(entry.isDirectory()){walk(file);continue;}
     if(!entry.name.toLowerCase().endsWith('.json'))continue;
     const record=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
     if(!record)continue;
     const {repo,...rest}=record;
     if(area==='sessions-v1'&&/^archive-/.test(entry.name)&&Array.isArray(rest.jobs))rest.jobs=rest.jobs.map(({path,...job})=>job);
     if(area==='tasks'&&!record.land)rest.repo=repo;
     const text=JSON.stringify(rest).replace(/\\+/g,'/').toLowerCase();
     if(/worktrees\/|scratch-v1\/|semantic\/e5-v1\/vectors\//.test(text))bindings.push(text);
    }
   }
   walk(dir);
  }
  ctx.bindings=bindings;
 }
 requireSafe(!ctx.bindings.some(s=>s.includes(name.toLowerCase())),'REFERENCED');
}
function worktree(ctx,row,cutoff){
 const id=path.basename(row.name),{home,root}=ctx;
 const dir=safe(home,row.name);
 const projectKey=ownerKey(root);
 const scoped=safe(home,'tasks/projects/'+id+'/'+projectKey+'.json');
 const {t,key,ended}=archived(ctx,id,fs.existsSync(scoped)?projectKey:undefined);
 requireSafe(key===projectKey,'PROJECT_MISMATCH');
 requireSafe(!row.unsafe&&dir===t.repo&&path.relative(dir,real(dir))===''&&!inside(dir,real(process.cwd())),'UNSAFE_TREE');
 requireSafe(!t.verify.evidence?.length&&!t.observations?.some(r=>r.file)&&!Object.keys(t.dirty_before??{}).length,'EVIDENCE_OR_BASELINE');
 requireSafe(Math.max(row.latest,ended)<=cutoff-7*day,'RETENTION');
 checkReferences(ctx,row.name);
 project(ctx,t,key);
 checkLinkedTree(root,dir,git);
 requireSafe(!inside(dir,root)&&!inside(dir,home),'UNSAFE_TREE');
 const admin=real(git(dir,['rev-parse','--absolute-git-dir']).trimEnd());
 requireSafe(!['locked','index.lock','MERGE_HEAD','rebase-merge','rebase-apply','BISECT_START','CHERRY_PICK_HEAD'].some(n=>fs.existsSync(path.join(admin,n))),'GIT_IN_USE');
 const status=git(dir,['status','--porcelain=v2','--branch','--ignored','--no-renames','-uall','-z']).split('\0').filter(Boolean);
 requireSafe(status.includes('# branch.head (detached)')&&status.includes('# branch.oid '+t.head),'HEAD_CHANGED');
 requireSafe(!status.some(s=>s.startsWith('! ')||s.startsWith('1 ')&&!s.startsWith('1 .')),'STAGED_OR_IGNORED');
 requireSafe(!git(dir,['ls-files','-v']).split('\n').some(s=>s&&!s.startsWith('H ')),'HIDDEN_CHANGES');
 requireSafe(!git(dir,['ls-files','--stage']).split('\n').some(s=>s.startsWith('160000 ')),'SUBMODULE');
 const names=git(dir,['status','--porcelain=v1','--no-renames','-uall','-z']).split('\0').filter(Boolean).map(s=>s.slice(3));
 const files=hashFiles(dir,names);
 requireSafe(contractHash(files)===contractHash(t.land.files)&&contractHash(files)===contractHash(t.verify.changed_hashes),'UNLANDED_CHANGES');
 // Prove each landed file still exists in the integrated revision (including deletions).
 for(const name of names){
  const entry=git(root,['--literal-pathspecs','ls-tree','-z',t.land.head,'--',name]);
  const bytes=files[name];
  if(bytes===null)requireSafe(!entry,'COMMIT_MISMATCH');
  else requireSafe(entry.split('\t')[0].split(' ').at(-1)===git(dir,['hash-object','--',name]).trim(),'COMMIT_MISMATCH');
 }
 return {key,changes:contractHash(files),base:t.head,kind:'worktree',action:'remove',id,verification:t.verify.id,revision:t.land.head,
  name:row.name,bytes:row.bytes,latest:row.latest,started:Date.parse(t.started_at),dirty:names.length>0};
}

function scratchFile(ctx,row,now){
 const name=row.name;
 const scoped=/^scratch-v1\/([\w-]+)\/projects\/([a-f0-9]{64})\/(.+)$/.exec(name);
 const relativeName=scoped?'scratch-v1/'+scoped[1]+'/'+scoped[3]:name;
 let kind,started=row.latest,action='remove',key,id,verification,ended=0;
 if(/^semantic\/e5-v1\/vectors\/[a-f0-9]{64}\/[a-f0-9]{64}\.json(?:\.[a-f0-9-]{36}\.tmp)?$/.test(name)){
  kind=name.endsWith('.tmp')?'temp':'cache';
 }else{
  const build=/^scratch-v1\/([\w-]+)\/build\/([a-f0-9]{64})\/(.+)$/.exec(relativeName);
  if(build){
   const [,owner,epoch,relative]=build;
   requireSafe(/\.(?:dll|exe|pdb|deps\.json|runtimeconfig\.json|so|dylib)$/i.test(relative)&&
    !/(?:approv|proof|evidence|verified|receipt|manifest|consent|checkpoint|review|adopt|승인|검증)/i.test(relative),'UNMANAGED');
   const a=archived(ctx,owner,scoped?.[2]);
   requireSafe(generation(a.t)===epoch,'GENERATION_CHANGED');
   requireSafe(Math.max(a.ended,row.latest)<=now-3*day&&row.bytes<=256*2**20,'RETENTION_OR_SIZE');
   project(ctx,a.t,a.key);
   checkReferences(ctx,name);
   const content=fs.readFileSync(safe(ctx.home,name));
   requireSafe(content.length===row.bytes,'FILE_CHANGED');
   return {...row,kind:'build',action:'remove',id:owner,key:a.key,started:Date.parse(a.t.started_at),
    verification:a.t.verify.id,sha256:hash(content)};
  }
  const match=/^scratch-v1\/([\w-]+)\/(temp|cache|simulation|capture|backup)\/([^/]+)$/.exec(relativeName);
  requireSafe(match,'UNMANAGED');
  [,id,kind]=match;
  const a=archived(ctx,id,scoped?.[2]);
  key=a.key;ended=a.ended;started=Date.parse(a.t.started_at);verification=a.t.verify.id;
  requireSafe(!JSON.stringify([a.t.verify,a.t.observations]).includes(match[3]),'REFERENCED');
  const allowed={temp:/\.tmp$/,cache:/\.cache$/,simulation:/\.csv(?:\.gz)?$/,capture:/\.png$/,backup:/\.tar$/};
  requireSafe(allowed[kind].test(name)&&!/(?:approv|proof|evidence|verified|receipt|manifest|consent|checkpoint|review|adopt|승인|검증)/i.test(match[3]),'UNMANAGED');
  if(kind==='backup'||kind==='simulation')action='gzip';
  if(kind==='capture')action='deduplicate';
  requireSafe(Math.max(ended,row.latest)<=now-rules.days[kind]*day,'RETENTION');
  project(ctx,a.t,key);
 }
 requireSafe(row.latest<=now-rules.days[kind]*day&&row.bytes<=256*2**20,'RETENTION_OR_SIZE');
 checkReferences(ctx,name);
 const file=safe(ctx.home,name),bytes=fs.readFileSync(file);
 requireSafe(bytes.length===row.bytes,'FILE_CHANGED');
 if(kind==='cache'&&name.startsWith('semantic/')){
  const data=JSON.parse(bytes);
  requireSafe(Array.isArray(data.vector)&&data.vector.length===384&&data.hash===hash(path.basename(name,'.json')+JSON.stringify(data.vector)),'INVALID_CACHE');
 }
 if(kind==='simulation'&&name.endsWith('.csv.gz')){
  let content;
  try{content=gunzipSync(bytes,{maxOutputLength:256*2**20});}
  catch{throw Error('INVALID_ARCHIVE');}
  const digest=hash(content),stem=path.basename(name,'.csv.gz');
  requireSafe(content.length&&!content.includes(0)&&(!hex.test(stem)||stem===digest),'INVALID_ARCHIVE');
  return {...row,kind,action:'deduplicate',started,key,id,verification,sha256:hash(bytes),content_sha256:digest};
 }
 let saved=row.bytes;
 if(action==='gzip'){
  requireSafe(!fs.existsSync(safe(ctx.home,name+'.gz')),'ARCHIVE_EXISTS');
  saved-=gzipSync(bytes).length;
  requireSafe(saved>0,'NO_SAVINGS');
 }
 return {...row,kind,action,started,key,id,verification,sha256:hash(bytes),bytes:saved};
}
function code(e){
 const reason=String(e.message);
 return /^[A-Z_]+$/.test(reason)?reason:/dubious ownership|unsafe repository/i.test(reason)?'GIT_OWNERSHIP':'UNVERIFIED';
}
function taskWorkspace(ctx,id){
 requireSafe(/^[\w-]{1,80}$/.test(id),'UNKNOWN_TASK');
 const key=contractHash(real(git(ctx.root,['rev-parse','--path-format=absolute','--git-common-dir']).trimEnd()));
 const scoped=safe(ctx.home,'tasks/projects/'+id+'/'+key+'.json');
 const separate=fs.existsSync(scoped);
 const t=read(separate?scoped:safe(ctx.home,'tasks/'+id+'.json'));
 requireSafe(!separate||t.project_key===key,'PROJECT_MISMATCH');
 requireSafe(t.task_id===id&&!t.held&&!t.land&&(t.repo===ctx.root||t.repo===worktreePath(ctx.root,id,ctx.env)),'NOT_ACTIVE_TASK');
 requireSafe(!t.campaign?.session||t.campaign.session===key,'PROJECT_MISMATCH');
 const paths=layout(ctx.home,key,t,separate);
 for(const file of Object.values(paths.env))safe(ctx.home,path.relative(ctx.home,file));
 return {t,paths};
}
function usage(ctx,scan,now){
 const projectName=path.basename(ctx.root).toLowerCase();
 const legacy=Object.entries(scan.groups).filter(([name])=>name.toLowerCase()===projectName).reduce((n,[,v])=>n+v,0);
 const prefix=path.basename(path.dirname(worktreePath(ctx.root,'placeholder',ctx.env)));
 let bytes=legacy;
 for(const [name,row] of scan.trees)if(name.split('/')[1]===prefix)bytes+=row.bytes;
 for(const [id,size] of scan.byTask){
  try{
   const t=read(safe(ctx.home,'tasks/'+id+'.json'));
   if(t.task_id===id&&(t.repo===ctx.root||t.repo===worktreePath(ctx.root,id,ctx.env)))bytes+=size;
  }catch{/* unknown ownership remains in the home total */}
 }
 try{
  const key=contractHash(real(git(ctx.root,['rev-parse','--path-format=absolute','--git-common-dir']).trimEnd()));
  bytes+=scan.projectBytes.get(key)??0;
 }catch{/* inventory also works outside Git */}
 const config=safe(ctx.dir,ctx.policy+'.limit.json');
 const limit=fs.existsSync(config)?read(config).bytes:rules.high;
 requireSafe(Number.isSafeInteger(limit)&&limit>0,'INVALID_STORAGE_LIMIT');
 const previous=ctx.history().reverse().find(r=>r.project_usage&&Date.parse(r.time)<now);
 const delta=previous?bytes-previous.project_usage.bytes:null;
 return {bytes,limit_bytes:limit,over_limit:bytes>=limit,delta_bytes:delta,
  bytes_per_day:previous?Math.round(delta*day/(now-Date.parse(previous.time))):null};
}
function preview(ctx,now,after=0,includeLanded=false,includeBuilds=false){
 const scan=inventory(ctx.home,ctx.compare,false,ctx.audit),candidates=[],held=[],duplicates=new Map();
 const inspect=(row,fn)=>{
  try{
   if(after&&row.name.endsWith('.csv.gz'))throw Error('MANUAL_REVIEW');
   const item=fn(ctx,row,now);
   requireSafe(Number.isFinite(item.started)&&item.started>=after,'PREDATES_POLICY');
   if(after&&item.kind==='build'&&!includeBuilds)throw Error('MANUAL_REVIEW');
   if(after&&item.dirty&&!includeLanded)throw Error('MANUAL_REVIEW');
   if(item.content_sha256){
    // Existing automatic policies only authorized CSV compression.
    const key='csv/'+item.id+'/'+item.content_sha256;
    const original=duplicates.get(key);
    if(!original){duplicates.set(key,item);throw Error('KEEP_ORIGINAL');}
    item.keep=original.name;
    item.keep_sha256=original.sha256;
   }
   if(item.action==='deduplicate'&&!item.content_sha256){
    const key='capture/'+item.id+'/'+item.sha256;
    if(!duplicates.has(key)){duplicates.set(key,item.name);throw Error('KEEP_ORIGINAL');}
    item.keep=duplicates.get(key);
   }
   candidates.push(item);
  }catch(e){held.push({name:row.name,bytes:row.bytes,reason:code(e)});}
 };
 for(const tree of scan.trees.values())inspect(tree,worktree);
 // Prefer M20's content-addressed archive over a legacy named copy.
 const priority=name=>/\/[a-f0-9]{64}\.csv\.gz$/.test(name)?0:1;
 for(const file of scan.scratch.sort((a,b)=>priority(a.name)-priority(b.name)||a.name.localeCompare(b.name)))inspect(file,scratchFile);
 candidates.sort((a,b)=>a.name.localeCompare(b.name));
 const level=scan.total>=rules.high?'HIGH':scan.total>=rules.warn?'WARN':'NORMAL';
 return {home:ctx.home,project:ctx.root,project_usage:usage(ctx,scan,now),level,total_bytes:scan.total,files:scan.count,groups:scan.groups,
  ...(ctx.compare?{duplicate_bytes_by_type:scan.redundant}:{}),extensions:scan.types,skipped:scan.issues,held,candidates,estimated_bytes:candidates.reduce((n,c)=>n+c.bytes,0),
  rules,policy:ctx.policy,digest:contractHash({policy:ctx.policy,candidates})};
}
function applyOne(ctx,item,now){
 const file=safe(ctx.home,item.name);
 if(item.kind==='worktree'){
  const fresh=worktree(ctx,item,now);
  const live=inventory(file,false,true);
  requireSafe(!live.issues.length&&live.total===item.bytes&&live.latest===item.latest,'TREE_CHANGED');
  requireSafe(contractHash(fresh)===contractHash(item),'TREE_CHANGED');
  git(ctx.root,['worktree','remove',...(item.dirty?['--force']:[]),file]);
  return;
 }
 const st=fs.statSync(file);
 const fresh=scratchFile(ctx,{name:item.name,bytes:st.size,latest:st.mtimeMs},now);
 const {keep,keep_sha256,...expected}=item;
 requireSafe(contractHash(fresh)===contractHash(expected),'FILE_CHANGED');
 if(keep)requireSafe(hash(fs.readFileSync(safe(ctx.home,keep)))===(keep_sha256??item.sha256),'ORIGINAL_CHANGED');
 if(item.action==='gzip'){
  const out=safe(ctx.home,item.name+'.gz');
  fs.writeFileSync(out,gzipSync(fs.readFileSync(file)),{flag:'wx',mode:0o600});
  requireSafe(hash(gunzipSync(fs.readFileSync(out)))===item.sha256,'ARCHIVE_FAILED');
 }
 requireSafe(hash(fs.readFileSync(safe(ctx.home,item.name)))===item.sha256,'FILE_CHANGED');
 fs.unlinkSync(file);
}
function write(ctx,name,data){
 const dest=safe(ctx.dir,name),temp=dest+'.'+randomUUID();
 fs.writeFileSync(temp,JSON.stringify(data),{flag:'wx',mode:0o600});
 fs.renameSync(temp,dest);
}
// DatabaseSync waits synchronously across processes. Queue callers in the
// same event loop first so one cannot block another's transaction close.
const queues=new Map();
async function serialized(dir,fn){
 const prior=queues.get(dir)??Promise.resolve();
 const current=prior.then(fn,fn);
 queues.set(dir,current);
 try{return await current;}finally{if(queues.get(dir)===current)queues.delete(dir);}
}
export async function storage(args,{env=process.env,repo=process.cwd(),now=Date.now()}={}){
 const ctx=context(env,repo),[cmd,arg,value]=args;
 const policyFile=ctx.policy+'.json',policyPath=safe(ctx.dir,policyFile),journal=safe(ctx.dir,'history.jsonl');
 const enabled=()=>fs.existsSync(policyPath)?read(policyPath):null;
 ctx.history=()=>fs.existsSync(journal)?fs.readFileSync(journal,'utf8').split('\n').filter(Boolean).map(s=>JSON.parse(s)).filter(e=>e.project===ctx.root):[];
 if(cmd==='history'&&args.length===1)return ctx.history();
 if(cmd==='workspace'&&args.length===2)return taskWorkspace(ctx,arg).paths;
 if(cmd==='store'&&args.length===4){
  const {paths}=taskWorkspace(ctx,arg);
  return storeIntermediate(ctx,paths,value,args[3],safe);
 }
 if(cmd==='audit'&&args.length===1){
  ctx.audit={group:path.basename(ctx.root).toLowerCase(),...legacyAudit(ctx.home,safe)};
  const report=preview(ctx,now);
  return {...report,legacy:ctx.audit.report(),automatic:enabled()};
 }
 ctx.compare=cmd==='status'&&args.length===2&&arg==='--duplicates';
 if(ctx.compare||(cmd==='status'&&args.length===1)||(cmd==='clean'&&args.length===2&&arg==='--dry-run')){
  const report=preview(ctx,now);
  return {...report,automatic:enabled()};
 }
 const manual=cmd==='clean'&&args.length===3&&arg==='--apply'&&hex.test(value);
 const automatic=cmd==='auto'&&(args.length===1||args.length===2&&arg==='--milestone');
 if(automatic&&!enabled())return {status:'DISABLED'};
 const flags=args.slice(2);
 const enable=cmd==='enable'&&flags.every(f=>['--include-landed','--include-builds'].includes(f))&&arg===ctx.policy;
 const limit=cmd==='limit'&&args.length===2&&/^[1-9]\d{0,5}$/.test(arg);
 const disable=cmd==='disable'&&args.length===1;
 requireSafe(manual||automatic||enable||disable||limit,'USE_STATUS_OR_CLEAN_DRY_RUN_FIRST');
 safe(ctx.dir,'lock.sqlite');
 return serialized(ctx.dir,()=>projectLock(ctx.dir,async()=>{
  const audit=event=>fs.appendFileSync(safe(ctx.dir,'history.jsonl'),JSON.stringify({time:new Date(now).toISOString(),project:ctx.root,...event})+'\n',{mode:0o600});
  if(limit){
   const bytes=Number(arg)*GiB;
   write(ctx,ctx.policy+'.limit.json',{bytes});
   audit({cmd,bytes});return {limit_bytes:bytes};
  }
  if(disable){
   fs.rmSync(policyPath,{force:true});audit({cmd});return {status:'DISABLED'};
  }
  if(enable){
   const includeLanded=flags.includes('--include-landed'),includeBuilds=flags.includes('--include-builds');
   const current=enabled();
   if(!current||current.includeLanded!==includeLanded||!!current.includeBuilds!==includeBuilds)write(ctx,policyFile,{policy:ctx.policy,since:now,last:0,includeLanded,includeBuilds});
   audit({cmd,policy:ctx.policy,includeLanded,includeBuilds});return {status:'ENABLED',includeLanded,includeBuilds};
  }
  const policy=enabled();
  if(automatic){
   if(!policy)return {status:'DISABLED'};
   requireSafe(policy.policy===ctx.policy&&Number.isSafeInteger(policy.since)&&policy.since>0,'INVALID_POLICY');
   if(!arg&&now-policy.last<day)return {status:'NOT_DUE'};
  }
  const plan=preview(ctx,now,automatic?policy.since:0,automatic&&policy.includeLanded===true,automatic&&policy.includeBuilds===true);
  if(manual)requireSafe(value===plan.digest,'STORAGE_PLAN_CHANGED');
  const result={status:'DONE',level:plan.level,project_usage:plan.project_usage,
   ...(plan.level==='HIGH'?{largest_groups:Object.entries(plan.groups).slice(0,3),held:plan.held.length}:{}),total_bytes:plan.total_bytes,estimated_bytes:plan.estimated_bytes,reclaimed_bytes:0,processed:[],failed:[]};
  audit({cmd,digest:plan.digest,level:plan.level,estimated_bytes:plan.estimated_bytes});
  // Recheck references and Git ancestry once per task under its session
  // lock. Still recheck each build file's live bytes before unlinking it.
  const batches=new Map();
  for(const item of plan.candidates){
   const group=item.kind==='build'?item.key+'/'+item.id:item.name;
   if(!batches.has(group))batches.set(group,[]);
   batches.get(group).push(item);
  }
  const failed=(item,e)=>{result.status='PARTIAL';result.failed.push({name:item.name,reason:code(e)});};
  for(const batch of batches.values()){
   const run=()=>{
    ctx.archives=undefined;ctx.bindings=undefined;ctx.checked=undefined;
    for(const item of batch){
     try{
      audit({action:'intent',item});
      applyOne(ctx,item,now);
      result.processed.push(item.name);result.reclaimed_bytes+=item.bytes;
     }catch(e){failed(item,e);}
    }
   };
   const {key}=batch[0];
   try{
    if(key){
     const dir=safe(ctx.home,'sessions-v1/'+key);
     safe(dir,'lock.sqlite');
     await projectLock(dir,run);
    }else run();
   }catch(e){for(const item of batch)failed(item,e);}
  }
  audit(result);
  if(automatic)write(ctx,policyFile,{...policy,last:now});
  return result;
 }));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const args=process.argv.slice(2);
  const result=await storage(args);
  console.log(JSON.stringify(result,null,2));
  if(result.status==='PARTIAL')process.exitCode=1;
 }catch(e){console.error(code(e));process.exitCode=2;}
}
