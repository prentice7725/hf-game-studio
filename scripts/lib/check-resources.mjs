import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID,createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';

const defaults={maxBrowserJobs:2,maxBuildJobs:1,maxPlaywrightWorkers:1};
const pause=new Int32Array(new SharedArrayBuffer(4));

export function resources(command,declared){
 const screenshot=declared==='screenshot'||/\bscreenshot\.mjs\b/.test(command);
 const playwright=declared==='playwright'||/\bplaywright(?:\.cmd)?\s+test\b|\b(?:npm|yarn|pnpm|bun)\b.*\s(?:test:e2e|e2e|test:browser|test:playwright)\b/.test(command);
 const build=declared==='build'||/\b(?:npm|yarn|pnpm|bun|vite|tsc|dotnet|cargo|cmake|gradle)\b.*\bbuild\b|(?:^|\s)tsc(?:\s|$)/.test(command);
 const shot=/\b(?:npm|yarn|pnpm|bun)\b.*\s(?:run\s+)?shot(?:\s|$)/.test(command);
 return {browser:screenshot||playwright||shot||declared==='browser',playwright,build,
  serve:shot||declared==='screenshot'||screenshot&&/--serve\b/.test(command)};
}

function settings(repo){
 const file=path.join(repo,'hfgs.resources.json');
 if(!fs.existsSync(file))return defaults;
 const data=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!data||typeof data!=='object'||Array.isArray(data)||Object.entries(data).filter(([key])=>key!=='commands').some(([k,v])=>
  !Object.hasOwn(defaults,k)||!Number.isSafeInteger(v)||v<1||v>128))throw Error('INVALID_RESOURCE_LIMIT');
 if(data.commands!==undefined&&(!data.commands||typeof data.commands!=='object'||Array.isArray(data.commands)||
   Object.values(data.commands).some(value=>!['browser','build','playwright','screenshot'].includes(value))))throw Error('INVALID_RESOURCE_COMMAND');
 return {...defaults,...data};
}

export function resourceRoot(repo){
 const git=spawnSync('git',['rev-parse','--path-format=absolute','--git-common-dir'],{cwd:repo,encoding:'utf8',windowsHide:true});
 if(git.status!==0&&fs.existsSync(path.join(repo,'.git')))throw Error('RESOURCE_GIT_COMMON_DIR');
 const root=fs.realpathSync(git.status===0?git.stdout.trim():repo);
 if(git.status===0)return path.join(root,'hfgs-checks');
 return path.join(os.tmpdir(),'hfgs-checks',createHash('sha256').update(root).digest('hex'));
}

// Worktrees contend for the same slots. Never steal a slow (or stale) owner's lock.
export function acquire(root,kind,limit,deadline){
 fs.mkdirSync(root,{recursive:true});
 do{
  for(let i=0;i<limit;i++){
   const file=path.join(root,kind+'-'+i+'.lock');
   try{fs.writeFileSync(file,JSON.stringify({pid:process.pid,start:Date.now()}),{flag:'wx'});}
   catch(e){if(e.code==='EEXIST')continue;throw e;}
   return ()=>fs.unlinkSync(file);
  }
  if(Date.now()>=deadline)throw Error('RESOURCE_WAIT_TIMEOUT: '+kind+' '+root);
  Atomics.wait(pause,0,0,50);
 }while(true);
}

function port(){
 const module=new URL('../../tools/browser-server.mjs',import.meta.url);
 const result=spawnSync(process.execPath,['--input-type=module','-e','import {freePort} from '+JSON.stringify(module.href)+'; console.log(await freePort())'],
  {encoding:'utf8',windowsHide:true,timeout:5000});
 if(result.status!==0||!Number(result.stdout))throw Error('PORT_ALLOCATION_FAILED');
 return result.stdout.trim();
}

export function managedCheck(repo,command,env,timeoutMs,run){
 const release=[];
 try{
  const limits=settings(repo),kind=resources(command,limits.commands?.[command]);
  if(!kind.browser&&!kind.build)return run(env);
  const root=resourceRoot(repo),deadline=Date.now()+timeoutMs;
  if(kind.build)release.push(acquire(root,'build',limits.maxBuildJobs,deadline));
  if(kind.browser)release.push(acquire(root,'browser',limits.maxBrowserJobs,deadline));
  if(!kind.playwright&&!kind.serve)return run(env);
  const id=randomUUID(),proof=path.join(root,id+'.proof');
  release.push(()=>fs.rmSync(proof,{force:true}));
  const extra={HFGS_CHECK_ROOT:path.resolve(repo),HFGS_RUN_ID:id,HFGS_CHECK_PROOF:proof};
  if(kind.playwright){
   const p=port();
   extra.HFGS_DOCUMENT_PROOF=proof+'.document';
   release.push(()=>fs.rmSync(extra.HFGS_DOCUMENT_PROOF,{force:true}));
   Object.assign(extra,{PORT:p,HFGS_BASE_URL:'http://127.0.0.1:'+p,HFGS_WORKERS:String(limits.maxPlaywrightWorkers)});
  }
  const result=run({...env,...extra});
  const valid=file=>fs.existsSync(file)&&fs.readFileSync(file,'utf8')===id;
  if((result.exit_code===0||result.exit_code===1)&&(!valid(proof)||kind.playwright&&!valid(extra.HFGS_DOCUMENT_PROOF)))
   return {...result,exit_code:2,visual_paths:[],output_tail:'SERVER_PROOF_MISSING: update tools/hfgs or configure studioPlaywright\n'+result.output_tail};
  return result;
 }catch(error){
  return {command,shell:false,exit_code:2,output_tail:error.message,duration_ms:0};
 }finally{for(const free of release.reverse())free();}
}
