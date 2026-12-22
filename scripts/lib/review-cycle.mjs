import fs from 'node:fs';
import path from 'node:path';
import {contractHash,planContract,callDirectory,reserveStudioCall} from './execution.mjs';

// Hash inputs, never persist environment values. Per-tool invocation IDs rotate between calls.
export function checkContext(repo,env=process.env){
 const inputs={};
 for(const name of ['package.json','package-lock.json','pnpm-lock.yaml','yarn.lock','bun.lock','bun.lockb',
  'node_modules/.package-lock.json','node_modules/.modules.yaml','node_modules/.yarn-state.yml','.pnp.cjs',
  'project.godot','.env','.env.local','.npmrc']){
  const file=path.join(repo,name);
  if(fs.existsSync(file))inputs[name]=contractHash(fs.readFileSync(file).toString('base64'));
 }
 const variables=Object.entries(env).filter(([k])=>!['CODEX_TOOL_CALL_ID','HFGS_PERSISTENT_CALL','_'].includes(k)).sort();
 return contractHash({repo,node:process.version,platform:process.platform,arch:process.arch,inputs,variables});
}
export function receipt(state,context){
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
export function reviewAttempt(state,home,env,run){
 if(!state?.campaign&&state?.plan.execution.mode!=='STUDIO')return run(()=>{});
 const dir=callDirectory(state,home);
 let file,entry;
 const dispatch=()=>{
  if(file)throw Error('REVIEW_ALREADY_DISPATCHED');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const lock=path.join(dir,'review.lock');
  fs.writeFileSync(lock,String(process.pid),{flag:'wx',mode:0o600});
  try{
   const reason=limitReason(state,usage(state,home));
   if(reason)throw Error(reason);
   const index=reserveStudioCall(state,home,env,'review');
   file=path.join(dir,String(index));
   entry=JSON.parse(fs.readFileSync(file,'utf8'));
  }finally{fs.unlinkSync(lock);}
  return ()=>{fs.unlinkSync(file);file=null;};
 };
 try{
  const result=run(dispatch);
  if(file)fs.writeFileSync(file,JSON.stringify({...entry,status:'completed'}));
  return result;
 }catch(e){
  if(file)fs.writeFileSync(file,JSON.stringify({...entry,status:'failed'}));
  throw e;
 }
}
