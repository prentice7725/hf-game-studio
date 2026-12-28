import {processLock} from './process-lock.mjs';
import {checkSession} from './session-access.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {contractHash,planContract,callDirectory,reserveStudioCall} from './execution.mjs';

const metadata=new Set(['hfgs.resources.json','playwright.config.ts','playwright.config.js','playwright.config.mjs','package.json','package-lock.json','npm-shrinkwrap.json','pnpm-lock.yaml','pnpm-workspace.yaml',
 'yarn.lock','bun.lock','bun.lockb','.pnp.cjs','project.godot','.env','.env.local','.npmrc','.yarnrc.yml']);
const installed=new Set(['.package-lock.json','.modules.yaml','.yarn-state.yml','.pnpm-workspace-state-v1.json']);

// Discover nested projects even when the install state is ignored by Git.
// Never descend into installed package trees or directory links.
function dependencyInputs(repo){
 const inputs={},pending=[repo];
 while(pending.length){
  const dir=pending.pop();
  for(const entry of fs.readdirSync(dir,{withFileTypes:true})){
   const name=entry.name,file=path.join(dir,name);
   if(name==='.git')continue;
   if(name==='node_modules'){
    if(!entry.isDirectory())return null;
    for(const marker of installed){
     const target=path.join(file,marker);
     const stat=fs.lstatSync(target,{throwIfNoEntry:false});
     if(!stat)continue;
     if(!stat.isFile())return null;
     inputs[path.relative(repo,target)]=contractHash(fs.readFileSync(target).toString('base64'));
    }
   }else if(entry.isDirectory())pending.push(file);
   else if(metadata.has(name)){
    if(!entry.isFile())return null;
    inputs[path.relative(repo,file)]=contractHash(fs.readFileSync(file).toString('base64'));
   }
  }
 }
 return inputs;
}

// Hash inputs, never persist environment values. Per-tool invocation IDs rotate between calls.
export function checkContext(repo,env=process.env){
 let inputs;
 try{inputs=dependencyInputs(repo);}catch{return null;}
 if(!inputs)return null;
 const variables=Object.entries(env).filter(([k])=>!['CODEX_TOOL_CALL_ID','HFGS_PERSISTENT_CALL','_'].includes(k)).sort();
 return contractHash({checkVersion:13,repo,node:process.version,platform:process.platform,arch:process.arch,inputs,variables});
}
export function receipt(state,context){
 if(!context)return null;
 const {id,at,check_results}=state.verify;
 return contractHash({id,at,check_results,context});
}
export function reusable(state,commands,env=process.env,now=Date.now()){
 const v=state?.verify;
 if(!v?.ok||!v.receipt||state.held||state.contract.plan_sha256!==planContract(state.plan))return false;
 const age=now-Date.parse(v.at),ttl=Number(env.HFGS_VERIFY_TTL_MINUTES??60);
 const expected=[...(state.plan.static_commands??[]),...state.plan.acceptance_commands];
 return age>=0&&ttl>0&&ttl<=1440&&age<ttl*60000&&contractHash(commands)===contractHash(expected)&&
  v.check_results?.length===expected.length&&v.check_results.every(x=>x.exit_code===0)&&
  v.receipt===receipt(state,checkContext(state.repo,env));
}

export function completionPolicy(input){
 const fixed={stopAtLastPhase:true,autoExpandScope:false,followUpImprovements:'backlog',onTimeLimit:'checkpoint'};
 if(!input||typeof input!=='object'||Array.isArray(input))throw Error('INVALID_COMPLETION_POLICY');
 for(const [key,value] of Object.entries(input)){
  if(['maxReviewRounds','maxPhaseMinutes'].includes(key)?!Number.isSafeInteger(value)||value<1:
   !Object.hasOwn(fixed,key)||fixed[key]!==value)throw Error('INVALID_COMPLETION_POLICY');
 }
 return {...fixed,maxReviewRounds:3,maxPhaseMinutes:120,...input};
}
export function usage(state,home){
 const dir=callDirectory(state,home);
 const rows=fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>/^\d+$/.test(n)).map(n=>{
  try{return JSON.parse(fs.readFileSync(path.join(dir,n),'utf8'));}catch{return {};}
 }):[];
 const reviews=rows.filter(r=>r.kind==='review');
 return {spent:rows.length,review_attempts:reviews.length,reviews:reviews.filter(r=>r.status==='completed').length,
  review_failures:reviews.filter(r=>r.status==='failed').length};
}
export function limitReason(state,counts,now=Date.now()){
 const policy=state.campaign?.completionPolicy;
 if(!policy)return null;
 if(now-Date.parse(state.phase_started_at??state.started_at)>=policy.maxPhaseMinutes*60000)return 'PHASE_TIME_LIMIT';
 if(counts.review_attempts>=policy.maxReviewRounds)return 'REVIEW_ROUND_LIMIT';
 return null;
}

// A local probe or request construction error occurs before dispatch. Once launched,
// a CLI may have submitted remotely even if it exits with a timeout.
export function reviewAttempt(state,home,env,run,scope,projectGrant){
 if(state?.board)checkSession(state,home,env,{working:true});
 if(state?.plan.execution.hybrid?.review==='self')throw Error('SELF_REVIEW_REQUIRED');
 if(!state?.campaign&&!state?.plan.execution.hybrid&&state?.plan.execution.mode!=='STUDIO')return run(()=>{});
 const dir=callDirectory(state,home);
 let file,entry;
 const dispatch=()=>{
  if(file)throw Error('REVIEW_ALREADY_DISPATCHED');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const lock=path.join(dir,'review.lock');
  const unlock=processLock(lock);
  try{
   const reason=limitReason(state,usage(state,home));
   if(reason)throw Error(reason);
   const index=reserveStudioCall(state,home,env,'review',scope,projectGrant);
   file=path.join(dir,String(index));
   entry=JSON.parse(fs.readFileSync(file,'utf8'));
  }finally{unlock();}
  return ()=>{fs.unlinkSync(file);file=null;};
 };
 try{
  const result=run(dispatch);
  if(file)fs.writeFileSync(file,JSON.stringify({...entry,status:'completed'}));
  return result;
 }catch(e){
  if(file)fs.writeFileSync(file,JSON.stringify({...entry,status:'failed'}));
  if(/^CLAUDE_/.test(e.message))e.message+=' budget_debited='+Boolean(file);
  throw e;
 }
}
