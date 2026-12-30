import {createHash} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {baselineChecks,hashFiles,acTable,plan} from '../task.mjs';
import {planContract} from './execution.mjs';
import {runChecks} from './checks.mjs';

// Read canonical pointers from the fresh checkout. No remote, hooks, user
// configuration or shared cache is exposed to the disposable check process.
function materializeLfs(root,repo,git,local){
 const query=(args,input)=>execFileSync('git',['-C',repo,...args],{
  env:local,stdio:'pipe',windowsHide:true,maxBuffer:64*1024*1024,input});
 const names=query(['ls-files','-z']);
 if(!names.length)return;
 const attrs=query(['check-attr','-z','--stdin','filter'],names).toString().split('\0');
 const hydrated=[];
 let common;
 for(let i=0;i<attrs.length-1;i+=3){
  if(attrs[i+2]!=='lfs')continue;
  const name=attrs[i],target=path.join(repo,name);
  const info=fs.lstatSync(target);
  if(!info.isFile()||info.size>1024)throw Error('LFS_POINTER_INVALID');
  const pointer=fs.readFileSync(target,'utf8');
  if(!pointer.length)continue; // Git LFS leaves empty files empty.
  const match=/^version https:\/\/git-lfs.github.com\/spec\/v1\noid sha256:([a-f0-9]{64})\nsize (0|[1-9]\d*)\n$/.exec(pointer);
  if(!match)throw Error('LFS_POINTER_INVALID');
  const [,oid,size]=match;
  if(!common){
   common=git('-C',root,'rev-parse','--path-format=absolute','--git-common-dir');
   try{git('lfs','version');}catch{throw Error('LFS_TOOL_MISSING');}
   git('-C',repo,'config','filter.lfs.clean','git-lfs clean -- %f');
   git('-C',repo,'config','filter.lfs.required','true');
  }
  const original=path.join(root,name);
  if(!fs.lstatSync(original,{throwIfNoEntry:false})?.isFile())throw Error('LFS_SOURCE_MISSING');
  if(fs.statSync(original).size<=1024&&fs.readFileSync(original,'utf8')===pointer)throw Error('LFS_POINTER_ONLY');
  const cache=path.join(common,'lfs','objects',oid.slice(0,2),oid.slice(2,4),oid);
  if(!fs.lstatSync(cache,{throwIfNoEntry:false})?.isFile())throw Error('LFS_CACHE_MISSING');
  if(!matches(original,oid,size))throw Error('LFS_SOURCE_MISMATCH');
  if(String(fs.statSync(cache).size)!==size)throw Error('LFS_CACHE_MISMATCH');
  fs.copyFileSync(cache,target);
  if(!matches(target,oid,size))throw Error('LFS_CACHE_MISMATCH');
  hydrated.push(name);
 }
 if(hydrated.length){
  // Refresh the clone's cached stat sizes only if clean reproduces HEAD.
  query(['--literal-pathspecs','add','--pathspec-from-file=-','--pathspec-file-nul'],hydrated.join('\0')+'\0');
  if(query(['diff','--cached','--name-only','-z']).length)throw Error('LFS_CLEAN_MISMATCH');
 }
}

function matches(file,oid,size){
 if(String(fs.statSync(file).size)!==size)return false;
 const hash=createHash('sha256'),chunk=Buffer.allocUnsafe(1024*1024),fd=fs.openSync(file,'r');
 try{
  for(;;){
   const n=fs.readSync(fd,chunk,0,chunk.length,null);
   if(!n)break;
   hash.update(chunk.subarray(0,n));
  }
 }finally{fs.closeSync(fd);}
 return hash.digest('hex')===oid;
}

// Do not share the real repository's .git, task home, user saves or reviewer
// credentials with a check. This isolates ordinary builds, not hostile code.
function trial(root,base,row,env){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-start-'));
 const repo=path.join(dir,'game'),home=path.join(dir,'home');
 try{
  fs.mkdirSync(home);
  const local={HOME:home,USERPROFILE:home,HFGS_HOME:path.join(home,'studio'),TMPDIR:home,TEMP:home,TMP:home,
   APPDATA:path.join(home,'AppData','Roaming'),LOCALAPPDATA:path.join(home,'AppData','Local'),XDG_DATA_HOME:home,DOTNET_CLI_HOME:home,
   DOTNET_CLI_TELEMETRY_OPTOUT:'1',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:path.join(home,'no-config'),GIT_TERMINAL_PROMPT:'0'};
  for(const folder of [local.APPDATA,local.LOCALAPPDATA,local.HFGS_HOME])fs.mkdirSync(folder,{recursive:true});
  for(const [key,v] of Object.entries({...process.env,...env}))
   if(/^(path|pathext|systemroot|windir|comspec|programfiles(\(x86\))?|dotnet_root|godot_bin|hfgs_godot_bin|lang)$/i.test(key))local[key]=v;
  const rawGit=(...args)=>execFileSync('git',args,{env:local,stdio:'pipe',windowsHide:true,encoding:'utf8',maxBuffer:64*1024*1024});
  const git=(...args)=>rawGit(...args).trimEnd();
  git('clone','--no-local','--no-tags','--depth=1','--quiet','--',root,repo);
  git('-C',repo,'remote','remove','origin');
  if(git('-C',repo,'rev-parse','HEAD')!==base)throw Error('BASE_CHANGED');
  materializeLfs(root,repo,git,local);
  const {input,p}=row;
  const isolated=plan(input,{repo,host:p.host,baselineWarning:false});
  if(planContract(isolated)!==planContract(p))throw Error('ISOLATED_PLAN_CHANGED');
  if(input.kind==='godot-dotnet'){
   // A fresh checkout has no obj/project.assets.json. Use the local package
   // cache as an offline feed and restore only into the disposable profile.
   const feed=env.NUGET_PACKAGES||process.env.NUGET_PACKAGES||path.join(os.homedir(),'.nuget','packages');
   if(!fs.existsSync(feed))throw Error('DOTNET_CACHE_MISSING');
   const config=path.join(home,'NuGet.Config');
   const source=path.resolve(feed).replaceAll('&','&amp;').replaceAll('"','&quot;').replaceAll('<','&lt;');
   fs.writeFileSync(config,'<configuration><packageSources><clear/><add key="cache" value="'+source+'"/></packageSources></configuration>');
   for(const target of new Set([input.dotnet.project,input.dotnet.tests])){
    try{
     execFileSync('dotnet',['restore',path.join(repo,target),'--configfile',config,'-p:NuGetAudit=false'],{
      env:local,cwd:home,stdio:'pipe',windowsHide:true,timeout:120000});
    }catch{throw Error('DOTNET_OFFLINE_RESTORE_FAILED');}
   }
  }
  const checks=(cwd,commands,options)=>runChecks(cwd,commands,{...options,env:local});
  const {baseline}=baselineChecks({repo,input,p:isolated,checks,git:(cwd,args)=>rawGit('-C',cwd,...args),criteriaBefore:hashFiles(repo,p.criteria_files)});
  if(git('-C',repo,'rev-parse','HEAD')!==base||git('-C',repo,'status','--porcelain'))throw Error('WORKER_DIRTY_BEFORE_START');
  return {status:'PASS',criteria:acTable(p,baseline)};
 }catch(e){
  const code=/^[A-Z][A-Z_]+(?=:|$)/.exec(e.message)?.[0]??'ISOLATION_FAILED';
  return {status:'BLOCKED',reason:code,...(e.baseline?{criteria:acTable(row.p,e.baseline)}:{})};
 }finally{fs.rmSync(dir,{recursive:true,force:true,maxRetries:3});}
}

export function registrationPreflight({root,base,digest,rows,held={},env,all}){
 const ids=new Set(rows.map(r=>r.p.task_id));
 const cards=rows.map(row=>{
  const task_id=row.p.task_id;
  const pending=(row.p.after??[]).filter(id=>ids.has(id));
  if(Object.hasOwn(held,task_id))return {task_id,status:'BLOCKED',reason:held[task_id]};
  if(pending.length)return {task_id,status:'WAITING',after:pending};
  return {task_id,...(all?trial(root,base,row,env):{status:'PLANNED'})};
 });
 const passed=cards.filter(c=>c.status==='PASS').length;
 const blocked=cards.filter(c=>c.status==='BLOCKED').length;
 return {base,digest,executed:all,ready:all&&passed===cards.length,passed,blocked,total:cards.length,cards};
}
