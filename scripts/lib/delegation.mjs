// Project authority is separate from the immutable per-board execution contract.
// Mutations run under sessions.mjs's Git-common-directory SQLite lock.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {contractHash,fileHash} from './execution.mjs';

const journal=dir=>path.join(dir,'delegation.json');
const same=(a,b)=>contractHash(a)===contractHash(b);
const exact=(obj,keys)=>obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>keys.includes(k));
export function ledger(dir){
 const file=journal(dir);
 const rows=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):[];
 let active=null,wave=null,previous=null,reserved=0;
 for(const {hash,...event} of rows){
  if(event.previous!==previous||contractHash(event)!==hash)throw Error('DELEGATION_HISTORY_CHANGED');
  previous=hash;
  if(event.action==='wave-grant')wave=event;
  if(event.action==='wave-revoke')wave=null;
  if(event.action==='grant'){
   active=event;reserved=0;
  }else if(event.action==='revoke')active=null;
  else if(event.action==='register'&&active?.id===event.id)reserved+=event.calls;
 }
 return {rows,active,wave,previous,reserved};
}
export function audit(dir,thread,details){
 const {rows,previous}=ledger(dir);
 const event={...details,at:new Date().toISOString(),thread,previous};
 rows.push({...event,hash:contractHash(event)});
 const tmp=journal(dir)+'.'+randomUUID();
 fs.writeFileSync(tmp,JSON.stringify(rows,null,2),{flag:'wx',mode:0o600});
 fs.renameSync(tmp,journal(dir));
}

export function safePath(repo,name){
 if(typeof name!=='string'||!name||/[\\:*?\x00-\x1f]/.test(name))return false;
 let current=repo;
 for(const part of name.replace(/\/$/,'').split('/')){
  if(!part||/[. ]$/.test(part)||/^\.git$/i.test(part))return false;
  current=path.join(current,part);
  if(fs.lstatSync(current,{throwIfNoEntry:false})?.isSymbolicLink())return false;
 }
 return true;
}

// Match approved checks, evidence requirements and routing, not task IDs,
// objectives or the paths the role selects within its approved area.
function profile({p,input,calls},role,repo){
 return {role,kind:p.kind,execution:p.execution,calls,checks:p.acceptance_commands,map:p.acceptance_map,
  static_checks:p.static_commands,static_off:p.static_off,no_visual_check:p.no_visual_check,
  criteria_files:p.criteria_files.map(name=>({name,sha256:fileHash(path.resolve(repo,name))})),timeout:p.check_timeout_minutes,baseline:input.baseline_green,
  learning:input.learning,asset_pipeline:input.asset_pipeline,change_profile:p.change_profile};
}
function limits(summary){
 const {branch,integration,max_write_workers,max_concurrent_jobs}=summary.orchestration;
 return {branch,integration,max_write_workers,max_concurrent_jobs};
}
export function policyFor(spec,{approval,phases},key,previous){
 const {summary,context,assignments,base,origin,library}=approval;
 if(!exact(spec,['studio','paths','review'])||!context.length||!exact(spec.paths,[...new Set(Object.values(assignments))]))
  throw Error('INVALID_PROJECT_DELEGATION');
 const paths=spec.paths,review=spec.review??null;
 if(review!==null&&(!exact(review,['reviewer','model','calls','access'])||
    !['claude','codex','gemini-api'].includes(review.reviewer)||typeof review.model!=='string'||!review.model.trim()||
    review.access!==(review.reviewer==='gemini-api'?'bundle':'repository')||
    !Number.isSafeInteger(review.calls)||review.calls<1))throw Error('INVALID_DELEGATED_REVIEW');
 for(const role of new Set(Object.values(assignments))){
  const list=Object.hasOwn(paths,role)&&paths[role];
  if(!Array.isArray(list)||!list.length||list.some(p=>!safePath(summary.repo,p)))throw Error('INVALID_DELEGATED_PATHS');
 }
 const profiles=phases.map(row=>profile(row,assignments[row.p.task_id],summary.repo));
 const policy={project:key,repo:summary.repo,base,origin,previous,library,context,paths,profiles,review,
  ...limits(summary),local_commits:true,push:false};
 return {policy,id:contractHash(policy)};
}

export function classify({approval,phases},{active,reserved},key,git,reviewGrant){
 if(!active)throw Error('PROJECT_DELEGATION_REQUIRED');
 const {policy:p,id}=active;
 const {summary,assignments,context,library,base}=approval;
 const cfg=limits(summary);
 if(key!==p.project||summary.repo!==p.repo||library!==p.library||!same(p.context,context)||
    cfg.branch!==p.branch||cfg.integration!==p.integration||
    cfg.max_write_workers>p.max_write_workers||cfg.max_concurrent_jobs>p.max_concurrent_jobs)
  throw Error('DELEGATION_PLAN_OUT_OF_SCOPE');
 git(p.repo,['merge-base','--is-ancestor',p.base,base]);
 const held=Object.create(null);
 let calls=0;
 for(const row of phases){
  const {p:task}=row,role=assignments[task.task_id],allowed=Object.hasOwn(p.paths,role)&&p.paths[role];
  const name=task.task_id;
  if(!allowed||task.allow_out_of_scope.length||!task.scope.length||task.scope.some(file=>
     !safePath(p.repo,file)||!allowed.some(rule=>rule.endsWith('/')?file.startsWith(rule):file===rule)))
   held[name]='ROLE_OR_PATH';
  else if(task.execution.mode==='STUDIO'||!p.profiles.some(t=>t.role===role&&same(t,profile(row,role,p.repo))))held[name]='CONTRACT';
  else if(row.calls&&!p.review&&reviewGrant)continue;
  else if(row.calls&&(reserved+calls+row.calls>(p.review?.calls??0)))held[name]='EXTERNAL_BUDGET';
  else calls+=row.calls;
 }
 return {id,held,calls,...(!p.review&&reviewGrant?{review_grant:reviewGrant}:{})};
}

// Used both by the scheduler and by short-lived task and review processes.
// A revoked board can continue only after an explicit, board-specific approval.
export function authority(dir,state,taskId){
 if(!state.delegation)return null;
 const {active,rows}=ledger(dir);
 const {id}=state.delegation;
 const registration=rows.find(e=>e.action==='register'&&e.digest===state.digest&&e.id===id);
 if(!registration||!same(registration.delegation,state.delegation))throw Error('DELEGATION_BINDING_CHANGED');
 const approvals=rows.filter(e=>e.action==='authorize'&&e.digest===state.digest&&e.id===id);
 if(approvals.some(e=>!e.task_id))return null;
 if(active?.id!==id)throw Error('DELEGATION_REVOKED');
 const policy=active.policy;
 if(policy.project!==state.session||policy.repo!==state.summary.repo||policy.branch!==state.branch||
    policy.context.some(c=>fileHash(path.join(policy.repo,c.file))!==c.sha256))
  throw Error('DELEGATION_CONTEXT_CHANGED');
 if(taskId&&approvals.some(e=>e.task_id===taskId))return null;
 return policy;
}

export async function projectLock(dir,run){
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const {DatabaseSync}=await import('node:sqlite');
 const db=new DatabaseSync(path.join(dir,'lock.sqlite'),{timeout:30000});
 try{
  db.exec('BEGIN IMMEDIATE');
  return await run();
 }finally{db.close();}
}
