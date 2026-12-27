// Local user decisions only. No transfer permission, review budget or model access.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import {project} from './review-policy.mjs';

const hash=x=>createHash('sha256').update(JSON.stringify(x)).digest('hex');
const require=createRequire(import.meta.url);
function check(ok,code='INVALID_APPROVAL_TARGET'){if(!ok)throw Error(code);}
const safe=name=>typeof name==='string'&&name.length>0&&!path.isAbsolute(name)&&
 !/[\\:\x00-\x1f]/.test(name)&&name.split('/').every(p=>p&&p!=='.'&&p!=='..'&&p.toLowerCase()!=='.git');

export function validateTargets(targets,evidence){
 check(targets&&typeof targets==='object'&&!Array.isArray(targets)&&Object.keys(targets).length);
 for(const [ac,t] of Object.entries(targets)){
  check(/^AC\d+$/.test(ac)&&evidence[ac]?.includes('human')&&t&&
   Object.keys(t).every(k=>['kind','scope','files','context'].includes(k))&&
   ['asset','screen','audio','design','decision'].includes(t.kind)&&
   typeof t.scope==='string'&&t.scope.trim()&&t.scope.length<=256&&
   Array.isArray(t.files)&&t.files.length&&(t.context===undefined||Array.isArray(t.context))&&
   (t.kind!=='screen'||t.context?.length));
  const names=[...t.files,...(t.context??[])];
  check(names.length<=64&&names.every(safe)&&new Set(names).size===names.length);
 }
 return targets;
}

export function approvalInputs(repo,targets){
 const root=fs.realpathSync(repo),files=Object.create(null);
 for(const t of Object.values(targets)){
  for(const name of [...t.files,...(t.context??[])]){
   if(Object.hasOwn(files,name))continue;
   const file=path.join(root,name);
   check(safe(name)&&fs.lstatSync(file).isFile()&&fs.realpathSync(file)===file,'UNSAFE_APPROVAL_FILE');
   files[name]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  }
 }
 return files;
}

function snapshot(state,p,ac){
 const {plan,repo}=state,t=plan.execution.approvals?.[ac];
 check(t);
 const inputs=approvalInputs(repo,{[ac]:t});
 const files=names=>[...names].sort().map(name=>({path:name,sha256:inputs[name]}));
 const criterion=plan.success_criteria.find(c=>c.startsWith(ac+':'));
 check(criterion);
 const target={project:p.key,remote:p.remote,kind:t.kind,scope:t.scope,criterion:criterion.slice(ac.length+1).trim(),
  files:files(t.files),context:files(t.context??[])};
 return {target,key:hash(target)};
}

function ledger(p,write,fn){
 const dir=path.join(path.dirname(path.dirname(p.dir)),'approvals',p.key),file=path.join(dir,'history.sqlite');
 for(const f of [path.dirname(dir),dir,file]){
  const stat=fs.lstatSync(f,{throwIfNoEntry:false});
  check(!stat||!stat.isSymbolicLink()&&(f!==file||stat.isFile()&&stat.nlink===1),'UNSAFE_APPROVAL_LEDGER');
 }
 if(!write&&!fs.existsSync(file))return fn([],null);
 if(write)fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const {DatabaseSync}=require('node:sqlite');
 const db=new DatabaseSync(file,{readOnly:!write,timeout:15000});
 try{
  if(write)db.exec('CREATE TABLE IF NOT EXISTS decisions(seq INTEGER PRIMARY KEY,id TEXT UNIQUE,body TEXT)');
  db.exec(write?'BEGIN IMMEDIATE':'BEGIN');
  const events=[];
  for(const {id,body} of db.prepare('SELECT id,body FROM decisions ORDER BY seq').all()){
   const event=JSON.parse(body);
   check(id===hash(event)&&event.project===p.key&&event.previous===(events.at(-1)?.id??null),'APPROVAL_HISTORY_CHANGED');
   events.push({...event,id});
  }
  const result=fn(events,db);
  db.exec('COMMIT');
  return result;
 }finally{db.close();}
}
const last=(events,key)=>events.findLast(e=>e.key===key);
export function projectApprovals(state,home){
 const targets=state.plan.execution.approvals;
 if(!targets)return {};
 validateTargets(targets,state.plan.execution.evidence);
 const p=project(home,state.repo);
 return ledger(p,false,events=>Object.fromEntries(Object.keys(targets).map(ac=>{
  const {key}=snapshot(state,p,ac),event=last(events,key);
  return [ac,event?.action==='approve'?{id:event.id,key,verification_id:event.verification_id}:{key}];
 })));
}

export function approvalHistory(repo,home){
 return ledger(project(home,repo),false,events=>events);
}
export function revokeApproval(repo,home,id,reason){
 const p=project(home,repo);
 check(typeof reason==='string'&&reason.trim(),'APPROVAL_REASON_REQUIRED');
 return ledger(p,true,(events,db)=>{
  const event=events.find(e=>e.id===id);
  check(event?.action==='approve'&&last(events,event.key)===event,'APPROVAL_NOT_ACTIVE');
  return append(db,{action:'revoke',project:p.key,key:event.key,approval:id,previous:events.at(-1).id},reason);
 });
}
function append(db,request,reason){
 const body={...request,reason,by:'user',at:new Date().toISOString()},id=hash(body);
 db.prepare('INSERT INTO decisions(id,body) VALUES(?,?)').run(id,JSON.stringify(body));
 return {...body,id};
}
export function requestApproval(state,home,ac,approval,reason){
 validateTargets(state.plan.execution.approvals,state.plan.execution.evidence);
 const p=project(home,state.repo);
 return ledger(p,approval!==undefined,(events,db)=>{
  const {target,key}=snapshot(state,p,ac);
  const request={action:'approve',project:p.key,key,target,ac,task:state.task_id,verification_id:state.verify.id,
   base:state.verify.base,contract:state.contract.plan_sha256,prior:last(events,key)?.id??null};
  const id=hash(request);
  check(last(events,key)?.action!=='approve','APPROVAL_ALREADY_ACTIVE');
  if(approval===undefined)return {id,request,transfer_approved:false};
  check(id===approval,'APPROVAL_REQUEST_CHANGED');
  check(typeof reason==='string'&&reason.trim(),'APPROVAL_REASON_REQUIRED');
  return append(db,{...request,request_id:id,previous:events.at(-1)?.id??null},reason);
 });
}
