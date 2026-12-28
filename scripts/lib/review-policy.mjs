// Project grants live outside the checkout. All linked worktrees use one
// SQLite transaction at dispatch, including on retry, not at verification.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {familyOf} from './host.mjs';

const require=createRequire(import.meta.url);
const hash=data=>createHash('sha256').update(JSON.stringify(data)).digest('hex');
function check(ok,code='INVALID_REVIEW_POLICY'){
 if(!ok)throw Object.assign(Error(code),{retryable:false});
}
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));
const count=n=>Number.isSafeInteger(n)&&n>0;
const families={claude:'anthropic',codex:'openai',agy:'google','gemini-api':'google'};
export function policySpec(spec){
 check(exact(spec,['routes','daily','monthly','per_task','screenshots','metrics','on_verify','paid_api']));
 const {routes,daily=100,monthly=2000,per_task=3,screenshots=false,metrics=false,on_verify=false,paid_api=null}=spec;
 check([daily,monthly,per_task].every(count)&&[screenshots,metrics,on_verify].every(v=>typeof v==='boolean'));
 check(Array.isArray(routes)&&routes.length&&new Set(routes.map(r=>r?.reviewer+'@'+r?.model)).size===routes.length);
 for(const r of routes){
  check(exact(r,['reviewer','model'])&&Object.hasOwn(families,r.reviewer)&&typeof r.model==='string'&&
   /^[a-z][a-z0-9._-]*\d[a-z0-9._-]*$/.test(r.model)&&!r.model.includes('latest')&&
   familyOf(null,r.model)===families[r.reviewer]);
 }
 if(routes.some(r=>r.reviewer==='gemini-api'))
  check(exact(paid_api,['daily','monthly'])&&count(paid_api.daily)&&count(paid_api.monthly)&&paid_api.daily<=daily&&paid_api.monthly<=monthly,'PAID_API_APPROVAL_REQUIRED');
 else check(paid_api===null);
 return {routes,daily,monthly,per_task,screenshots,metrics,on_verify,paid_api};
}
export function project(home,repo){
 const git=args=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:'pipe',windowsHide:true}).trimEnd();
 check(fs.realpathSync.native(git(['rev-parse','--show-toplevel']))===fs.realpathSync.native(repo),'REVIEW_PROJECT_ROOT_REQUIRED');
 const common=fs.realpathSync.native(git(['rev-parse','--path-format=absolute','--git-common-dir']));
 const key=hash(common);
 const remote=git(['remote']).split(/\r?\n/).includes('origin')?hash(git(['remote','get-url','origin'])):null;
 const dir=path.resolve(home,'review-policies-v1',key);
 return {key,common,remote,dir};
}
function transact(p,write,run){
 const file=path.join(p.dir,'ledger.sqlite');
 for(const name of [path.dirname(p.dir),p.dir,file]){
  const stat=fs.lstatSync(name,{throwIfNoEntry:false});
  check(!stat||!stat.isSymbolicLink()&&(name!==file||stat.isFile()&&stat.nlink===1),'UNSAFE_REVIEW_LEDGER');
 }
 if(!write&&!fs.existsSync(file))return run(null,null);
 if(write)fs.mkdirSync(p.dir,{recursive:true,mode:0o700});
 const {DatabaseSync}=require('node:sqlite');
 const db=new DatabaseSync(file,{timeout:15000,readOnly:!write});
 try{
  if(write){
   db.exec("CREATE TABLE IF NOT EXISTS events (seq INTEGER PRIMARY KEY, kind TEXT, at TEXT, payload TEXT); CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, grant_id TEXT, at TEXT, task TEXT, verification TEXT, reviewer TEXT, model TEXT, manifest TEXT, bundle TEXT, status TEXT)");
   db.exec('BEGIN IMMEDIATE');
  }else db.exec('BEGIN');
  const last=db.prepare('SELECT * FROM events ORDER BY seq DESC LIMIT 1').get();
  const active=last?.kind==='grant'?JSON.parse(last.payload):null;
  if(active){
   const {id,...body}=active;
   check(hash(body)===id&&active.key===p.key&&active.common===p.common,'REVIEW_POLICY_CHANGED');
  }
  const result=run(db,active,last?.seq??0);
  db.exec('COMMIT');
  return result;
 }finally{db.close();}
}
function budget(db,spec,task,now){
 const rows=db.prepare("SELECT task,at,reviewer FROM calls WHERE status!='cancelled' AND (at>=? OR task=?)").all(now.slice(0,7),task??null);
 const used=(list,period)=>list.filter(row=>row.at.startsWith(period)).length;
 const remaining=(limit,list)=>({daily:Math.max(0,limit.daily-used(list,now.slice(0,10))),monthly:Math.max(0,limit.monthly-used(list,now.slice(0,7)))});
 return {...remaining(spec,rows),...(task?{task:Math.max(0,spec.per_task-rows.filter(r=>r.task===task).length)}:{}),
  ...(spec.paid_api?{paid_api:remaining(spec.paid_api,rows.filter(r=>r.reviewer==='gemini-api'))}:{})};
}
export function manage(p,cmd,{spec,id}={}){
 check(['plan','grant','revoke','history','status'].includes(cmd));
 const at=new Date().toISOString();
 return transact(p,['grant','revoke'].includes(cmd),(db,active,previous=0)=>{
  if(cmd==='status')return {active,transfer_consent:consentFor(db,active),origin_changed:!!active&&active.remote!==p.remote,remaining:active?budget(db,active.spec,null,at):null,project:p.key};
  if(cmd==='history')return {consents:hasTable(db,'transfer_consent')?db.prepare('SELECT * FROM transfer_consent').all():[],
   host_requests:hasTable(db,'host_holds')?db.prepare('SELECT * FROM host_holds').all():[],events:db?.prepare('SELECT * FROM events ORDER BY seq').all().map(r=>({...r,payload:JSON.parse(r.payload)}))??[],
   calls:db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='certificates'").get()
    ?db.prepare('SELECT c.*,a.id AS certificate_id FROM calls c LEFT JOIN certificates a ON a.call_id=c.id ORDER BY c.rowid').all()
    :db?.prepare('SELECT * FROM calls ORDER BY rowid').all()??[]};
  let entry;
  if(cmd==='revoke'){
   check(active&&id===active.id,'REVIEW_GRANT_MISMATCH');
   entry={id};
  }else{
   const body={version:1,key:p.key,common:p.common,remote:p.remote,previous,access:'verified_bundle',spec:policySpec(spec)};
   entry={...body,id:hash(body)};
   if(cmd==='plan')return entry;
   check(!active,'REVOKE_EXISTING_REVIEW_GRANT_FIRST');
   check(id===entry.id,'REVIEW_APPROVAL_MISMATCH');
  }
  db.prepare('INSERT INTO events(kind,at,payload) VALUES(?,?,?)').run(cmd,at,JSON.stringify(entry));
  return {status:cmd==='grant'?'GRANTED':'REVOKED',id};
 });
}
export function currentGrant(home,repo,{requireExplicit=false}={}){
 if(!fs.existsSync(path.join(home,'review-policies-v1')))return null;
 const p=project(home,repo);
 return transact(p,false,(db,active,previous)=>{
  if(!active){
   check(!requireExplicit||!previous,'PROJECT_REVIEW_REVOKED');
   return null;
  }
  check(active.remote===p.remote,'REVIEW_ORIGIN_CHANGED');
  const consent=consentFor(db,active);
  validTime(consent,new Date().toISOString());
  return {...active,...(consent?{transfer_consent:consent}:{}),dir:p.dir,granted_at:db.prepare('SELECT at FROM events WHERE seq=?').get(previous).at};
 });
}
export function routeFor(grant,state,reviewer,model,env,legacy){
 const author=familyOf(null,state.host_model);
 const visual=Object.values(state.plan.execution.evidence??{}).some(types=>types.includes('visual'));
 const route=grant.spec.routes.find(r=>
  (!reviewer||reviewer==='auto'||r.reviewer===reviewer)&&(!model||model===r.model)&&
  (!legacy||legacy.reviewer===r.reviewer&&legacy.model===r.model)&&
  (state.plan.execution.review==='independent'||families[r.reviewer]!==author)&&
  (r.reviewer!=='agy'||env.HFGS_AGY_BUNDLE_VERIFIED_VERSION&&(!visual||env.HFGS_AGY_VISION_VERIFIED_VERSION)));
 check(route,'PROJECT_REVIEW_ROUTE_NOT_APPROVED');
 return route;
}
export function permittedEvidence(grant,evidence){
 if(!evidence)return;
 check(!evidence.frames.length||grant.spec.screenshots,'PROJECT_SCREENSHOTS_NOT_APPROVED');
 check(!evidence.metrics.length||grant.spec.metrics,'PROJECT_METRICS_NOT_APPROVED');
}
// Authenticate the previous local report against the shared dispatch ledger.
export function historicalTransfer(home,report){
 if(!report.project_grant)return true;
 return completedTransfer({...project(home,report.repo),id:report.project_grant},report,true);
}
export function completedTransfer(grant,report,historical=false){
 return transact(grant,false,(db,active)=>!!db&&(historical||active?.id===grant.id)&&!!db.prepare(
  "SELECT 1 FROM calls WHERE grant_id=? AND task=? AND verification=? AND reviewer=? AND model=? AND manifest IS ? AND bundle=? AND status='completed'"
 ).get(grant.id,report.task_id,report.verification_id,report.adapter,report.model,
  report.review_evidence?.manifest_sha256??null,hash(report.bundle_manifest)));
}
export function available(grant,state,route,automatic=false,parent){
 return transact(grant,false,(db,active)=>checkBudget(db,active,grant,state,route,automatic,new Date().toISOString(),parent));
}
function checkBudget(db,active,grant,state,route,automatic,at,parent){
 check(active&&active.id===grant.id,'PROJECT_REVIEW_REVOKED');
 check(active.spec.routes.some(r=>r.reviewer===route.reviewer&&r.model===route.model),'PROJECT_REVIEW_ROUTE_NOT_APPROVED');
 const consent=consentFor(db,active);
 validTime(consent,at);
 check(consent?.id===grant.transfer_consent?.id,'TRANSFER_CONSENT_CHANGED');
 const left=budget(db,active.spec,state.task_id,at);
 check(left.daily&&left.monthly&&left.task,'PROJECT_REVIEW_BUDGET_EXHAUSTED');
 if(route.reviewer==='gemini-api')check(left.paid_api?.daily&&left.paid_api.monthly,'PROJECT_PAID_BUDGET_EXHAUSTED');
 if(automatic)check(active.spec.on_verify,'REVIEW_AUTORUN_DISABLED');
 // A resumed integration may use the manual CLI after an automatic attempt.
 if(parent){
  check(!automatic&&/^[a-f0-9]{64}$/.test(parent),'INVALID_SUPPLEMENT');
  if(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='supplements'").get())
   check(!db.prepare("SELECT 1 FROM supplements s JOIN calls c ON c.id=s.call_id WHERE s.parent=? AND c.status!='cancelled'").get(parent),'SUPPLEMENT_ALREADY_DISPATCHED');
 }else if(automatic||Object.keys(state.verify.changed_hashes??{}).some(name=>/\.png$/i.test(name))){
  check(!db.prepare("SELECT 1 FROM calls WHERE task=? AND verification=? AND status IN ('dispatched','completed')").get(state.task_id,state.verify.id),'REVIEW_ALREADY_DISPATCHED');
 }
 return left;
}
export function dispatch(grant,state,route,evidence,bundle,automatic,reserve,certificate,projection=certificate){
 const id=randomUUID();
 let rollback;
 try{
  transact(grant,true,(db,active)=>{
   const at=new Date().toISOString();
   const left=checkBudget(db,active,grant,state,route,automatic,at,bundle.parent);
   const host=projection&&hostState(db,projection);
   if(host)check(certificate&&host.status==='HOST_REPLY_RECORDED',host.status);
   if(certificate){
    check(certificate.budget.utc_day===at.slice(0,10)&&hash(left)===hash(certificate.budget.remaining),'REVIEW_CERTIFICATE_STALE');
    db.exec('CREATE TABLE IF NOT EXISTS certificates(id TEXT PRIMARY KEY,call_id TEXT UNIQUE NOT NULL)');
    check(!db.prepare('SELECT 1 FROM certificates WHERE id=?').get(certificate.id),'REVIEW_CERTIFICATE_USED');
    db.prepare('INSERT INTO certificates VALUES(?,?)').run(certificate.id,id);
   }
   if(host&&hasTable(db,'host_scopes')&&db.prepare('SELECT 1 FROM host_scopes WHERE cert=?').get(host.cert)){
    const used=db.prepare('UPDATE host_scopes SET used=1 WHERE cert=? AND used=0').run(host.cert);
    check(used.changes===1,'HOST_REPLY_USED');
   }
   permittedEvidence(active,evidence);
   db.prepare("INSERT INTO calls VALUES(?,?,?,?,?,?,?,?,?,'dispatched')").run(id,active.id,at,state.task_id,state.verify.id,route.reviewer,route.model,evidence?.manifest_sha256??null,hash(bundle));
   if(bundle.parent){
    db.exec('CREATE TABLE IF NOT EXISTS supplements(call_id TEXT PRIMARY KEY,parent TEXT NOT NULL,outcome TEXT)');
    db.prepare('INSERT INTO supplements VALUES(?,?,NULL)').run(id,bundle.parent);
   }
   rollback=reserve();
  });
 }catch(e){rollback?.();throw e;}
 const finish=(status,outcome)=>transact(grant,true,db=>{
  const result=db.prepare("UPDATE calls SET status=? WHERE id=? AND status='dispatched'").run(status,id);
  if(result.changes&&bundle.parent&&status==='completed')
   db.prepare('UPDATE supplements SET outcome=? WHERE call_id=?').run(outcomeHash(outcome),id);
  if(result.changes&&status==='cancelled')rollback?.();
 });
 return {finish,cancel:()=>finish('cancelled')};
}

// Supplements are separate calls and never replace a full report. Bind the
// outcome and exact approved manifest to the original decision in the ledger.
const outcomeHash=({verdict,blocking_criteria,findings,summary,confidence})=>
 hash([verdict,blocking_criteria,findings.map(({id,...f})=>f),summary,confidence]);
export function supplementReceipt(home,state,report){
 if(report.bundle_manifest?.parent!==report.parent||hash(report.bundle_manifest.frames??[])!==hash(report.review_evidence?.frames??[]))return false;
 const p=project(home,state.repo);
 return transact(p,false,db=>{
  if(!db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='supplements'").get())return false;
  return !!db.prepare(`SELECT 1 FROM calls c JOIN supplements s ON c.id=s.call_id
   WHERE c.grant_id=? AND c.task=? AND c.verification=? AND c.reviewer=? AND c.model=? AND c.manifest=?
   AND c.status='completed' AND s.parent=? AND s.outcome=? AND c.bundle=?`).get(report.project_grant,state.task_id,
   state.verify.id,report.adapter,report.model,report.review_evidence.manifest_sha256,report.parent,
   outcomeHash(report),hash(report.bundle_manifest));
 });
}

// A local record of an operator-observed user reply, never a host permission.
function replyRef(value){
 check(typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)&&!/^0[-0]+$/.test(value),'USER_REPLY_REFERENCE_REQUIRED');
 return value.toLowerCase();
}
function transferPlan(grant,expires){
 check(expires==='until-revoked'||(typeof expires==='string'&&Number.isFinite(Date.parse(expires))&&
  new Date(expires).toISOString()===expires),'INVALID_CONSENT_EXPIRY');
 const {screenshots,metrics,...policy}=grant.spec;
 const scope={version:1,project:grant.key,grant_id:grant.id,origin:grant.remote,expires,
  purpose:'repeated_verified_reviews_across_sessions_and_revisions',...policy,
  categories:['private_source_and_patches','design_excerpts','approved_png_metadata','criteria','checks','decision_status',
   ...(screenshots?['sanitized_screenshots']:[]),...(metrics?['sanitized_metrics']:[])],
  excluded:['workspace_access','original_assets','secrets','personal_data'],supplement_requires_manifest_approval:true};
 return {...scope,scope_sha256:hash(scope)};
}
const hasTable=(db,name)=>db?.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
function consentFor(db,grant){
 if(!grant||!hasTable(db,'transfer_consent'))return null;
 const row=db.prepare('SELECT * FROM transfer_consent WHERE grant_id=?').get(grant.id);
 if(!row)return null;
 const body={...transferPlan(grant,row.expires),reply_ref:replyRef(row.reply),recorded_at:row.at};
 check(hash(body)===row.id,'TRANSFER_CONSENT_CHANGED');
 return {...body,id:row.id};
}
function validTime(c,now){
 check(!c||c.expires==='until-revoked'||c.expires>now,'TRANSFER_CONSENT_EXPIRED');
}
export function transfer(p,cmd,{expires,id,reply,certificate}={}){
 return transact(p,cmd!=='consent-plan',(db,grant)=>{
  check(grant&&grant.remote===p.remote,'ACTIVE_PROJECT_GRANT_REQUIRED');
  const now=new Date().toISOString();
  if(cmd==='consent-plan'||cmd==='consent'){
   const plan=transferPlan(grant,expires);
   validTime(plan,now);
   if(cmd==='consent-plan')return plan;
   check(id===plan.scope_sha256,'TRANSFER_SCOPE_MISMATCH');
   const body={...plan,reply_ref:replyRef(reply),recorded_at:now};
   db.exec('CREATE TABLE IF NOT EXISTS transfer_consent(grant_id TEXT PRIMARY KEY,expires TEXT,reply TEXT UNIQUE,at TEXT,id TEXT)');
   const old=consentFor(db,grant);
   if(old){
    check(old.scope_sha256===id&&old.reply_ref===body.reply_ref,'REVOKE_EXISTING_REVIEW_GRANT_FIRST');
    return old;
   }
   check(!hasTable(db,'host_holds')||!db.prepare('SELECT 1 FROM host_holds WHERE reply=?').get(body.reply_ref),'USER_REPLY_ALREADY_USED');
   db.prepare('INSERT INTO transfer_consent VALUES(?,?,?,?,?)').run(grant.id,expires,body.reply_ref,now,hash(body));
   return consentFor(db,grant);
  }
  check(['host-hold','host-answer'].includes(cmd),'INVALID_HOST_ACTION');
  check(certificate?.authority&&certificate.scope,'INVALID_REVIEW_CERTIFICATE');
  const {id:cert,justification,...body}=certificate;
  check(hash(body)===cert&&body.project===grant.key&&body.authority.id===grant.id,'INVALID_REVIEW_CERTIFICATE');
  const consent=consentFor(db,grant);
  validTime(consent,now);
  check(consent?.id===body.authority.transfer_consent?.id,'TRANSFER_CONSENT_CHANGED');
  db.exec('CREATE TABLE IF NOT EXISTS host_holds(request TEXT,grant_id TEXT,cert TEXT PRIMARY KEY,held_at TEXT,reply TEXT UNIQUE,answered_at TEXT,blocked_at TEXT)');
  db.exec('CREATE TABLE IF NOT EXISTS host_scopes(cert TEXT PRIMARY KEY,scope TEXT NOT NULL,used INTEGER NOT NULL DEFAULT 0)');
  const key=requestKey(certificate);
  const old=db.prepare('SELECT * FROM host_holds WHERE cert=?').get(cert);
  if(cmd==='host-hold'){
   const prior=hostState(db,certificate);
   if(!old&&prior?.status==='HOST_REPLY_RECORDED'){
    db.prepare('UPDATE host_holds SET blocked_at=? WHERE cert=?').run(now,prior.cert);
    return {...hostState(db,certificate),ask_user:false};
   }
   db.prepare('INSERT OR IGNORE INTO host_scopes(cert,scope) VALUES(?,?)').run(cert,stableScope(certificate));
   if(!old)db.prepare('INSERT INTO host_holds VALUES(?,?,?,?,NULL,NULL,NULL)').run(key,grant.id,cert,now);
   else if(old.reply&&!old.blocked_at)db.prepare('UPDATE host_holds SET blocked_at=? WHERE cert=?').run(now,cert);
   return {...hostState(db,certificate),ask_user:!old};
  }else{
   check(old?.cert===cert&&!old.blocked_at&&hostState(db,certificate)?.status!=='HOST_CERTIFICATE_CHANGED','HOST_REQUEST_MISMATCH');
   const ref=replyRef(reply);
   check((!hasTable(db,'transfer_consent')||!db.prepare('SELECT 1 FROM transfer_consent WHERE reply=?').get(ref))&&(!old.reply||old.reply===ref),'HOST_REPLY_MISMATCH');
   if(!old.reply)db.prepare('UPDATE host_holds SET reply=?,answered_at=? WHERE cert=?').run(ref,now,cert);
  }
  return hostState(db,certificate);
 });
}
// Budget snapshots can change while another session works. Never use a
// previous answer if any authority, scope, card budget or route changed.
function stableScope({id,justification,budget,...fixed}){
 const {utc_day,remaining,...limits}=budget;
 return hash([fixed,limits]);
}
const requestKey=c=>hash([c.project,c.authority.id,c.task_id,c.verification_id,c.recipient,c.scope.payload_sha256,c.scope.manifest_sha256,c.scope.parent]);
function hostState(db,c){
 if(!hasTable(db,'host_holds'))return null;
 const row=db.prepare('SELECT * FROM host_holds WHERE request=? ORDER BY rowid DESC LIMIT 1').get(requestKey(c));
 if(!row)return null;
 const saved=hasTable(db,'host_scopes')&&db.prepare('SELECT * FROM host_scopes WHERE cert=?').get(row.cert);
 if(row.cert!==c.id&&saved?.scope!==stableScope(c))return {status:'HOST_CERTIFICATE_CHANGED'};
 if(saved?.used)return {status:'HOST_REPLY_USED'};
 return row.blocked_at?{status:'HOST_REJECTED'}:row.reply?
  {status:'HOST_REPLY_RECORDED',cert:row.cert,reply_ref:replyRef(row.reply),answered_at:new Date(row.answered_at).toISOString()}:
  {status:'HOST_CONSENT_REQUIRED',held_at:row.held_at};
}
export function hostReview(grant,c){
 return transact(grant,false,(db,active)=>{
  check(active?.id===grant.id,'PROJECT_REVIEW_REVOKED');
  return hostState(db,c);
 });
}
