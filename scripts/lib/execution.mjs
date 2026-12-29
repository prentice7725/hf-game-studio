import {historicalTransfer} from './review-policy.mjs';
import {sealed} from './review-receipt.mjs';
import {validateTargets} from './approval-ledger.mjs';
import {confirmedByUser,localGates,structuredDecision,authorities} from './approval-engine.mjs';
import {cardBudget} from './supplement-budget.mjs';
import {pairRequest,screenIdentity} from './review-pairs.mjs';
import {supplementReceipt} from './review-policy.mjs';
import {resolveRef,privateSourcePath,requireSourceWindow} from './source-registry.mjs';
import {hybridRoute} from './hybrid.mjs';
import {checkSession} from './session-access.mjs';
import {requireMode} from './persistent-host.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readPng} from '../../tools/check-assets.mjs';

const text=v=>typeof v==='string'&&v.trim().length>0;
const object=v=>v!==null&&typeof v==='object'&&!Array.isArray(v);
const types=['visual','playtest','human'];
const reviews=['self','independent','cross_family'];
export function protectedFile(repo,file){
 if(!text(file)||path.isAbsolute(file)||file.includes('\\')||file.split('/').some(s=>!s||s==='.'||s==='..'))throw Error('INVALID_PROTECTED_PATH: '+file);
 const root=fs.realpathSync(repo),full=path.join(root,file);
 if(!fs.lstatSync(full).isFile()||fs.realpathSync(full)!==full)throw Error('INVALID_PROTECTED_PATH: '+file);
 return file;
}
function normalizeSources(repo,sources){
 if(!Array.isArray(sources)||!sources.length)throw Error('SOT_SOURCES_REQUIRED');
 const isPrivate=privateSourcePath(repo);
 return sources.map(s=>{
  if(object(s)&&Object.hasOwn(s,'ref'))return resolveRef(repo,s);
  if(!object(s)||Object.keys(s).some(k=>!['path','source','version','section','checked_at','status','required','allow_review'].includes(k))||
     !text(s.source)||!text(s.version)||!text(s.section)||!text(s.checked_at)||!['verified','unavailable'].includes(s.status)||typeof s.required!=='boolean'||s.allow_review!==undefined&&typeof s.allow_review!=='boolean')
   throw Error('INVALID_SOT_SOURCE');
  if(s.status==='verified'&&!s.path)throw Error('SOT_EXCERPT_REQUIRED');
  if(s.path&&isPrivate(protectedFile(repo,s.path)))throw Error('SOT_REFERENCE_REQUIRED');
  return {...s};
 });
}
export const policyFile='design/execution.json';
export function contractHash(value){
 return createHash('sha256').update(JSON.stringify(value,(_,v)=>object(v)
  ?Object.fromEntries(Object.keys(v).sort().map(key=>[key,v[key]])):v)).digest('hex');
}
export function executionPlan(input,repo){
 if(input.execution===undefined)return undefined;
 const e=input.execution;
 if(!object(e)||Object.keys(e).some(k=>!['version','mode','review','evidence','approvals','sources','experiment','budget','parallel_write',...(e.mode==='HYBRID'?['risk']:[])].includes(k))||e.version!==1)
  throw Error('INVALID_EXECUTION: execution.version=1과 지원 필드 필요');
 const file=path.join(repo,policyFile);
 let minimum='self';
 if(fs.existsSync(file)){
  const policy=JSON.parse(fs.readFileSync(file,'utf8'));
  if(!object(policy)||Object.keys(policy).some(k=>k!=='minimum_review')||!reviews.includes(policy.minimum_review))
   throw Error('INVALID_EXECUTION_POLICY');
  minimum=policy.minimum_review;
 }
 if(e.review!==undefined&&!reviews.includes(e.review))throw Error('INVALID_EXECUTION: review');
 const hybrid=e.mode==='HYBRID'?hybridRoute(input,minimum):null;
 const mode=hybrid?.mode??e.mode??'STANDARD',review=hybrid?.review??e.review??'self',evidence=e.evidence??{};
 if(!['DIRECT','STANDARD','EXPERIMENT','STUDIO'].includes(mode))throw Error('UNSUPPORTED_EXECUTION_MODE: '+mode);
 if(mode!=='STUDIO'&&input.team!==undefined)throw Error('EXECUTION_TEAM_CONFLICT');
 if(mode==='STUDIO'&&(!object(input.team)||!Array.isArray(input.team.specialists)||!input.team.specialists.length||!Array.isArray(input.team.pool)))throw Error('STUDIO_EXPLICIT_TEAM_REQUIRED');
 if(mode==='STUDIO'&&input.team.pool.includes('gemini')&&!input.team.gemini_backend)throw Error('STUDIO_GEMINI_ROUTE_REQUIRED');
 if(mode==='EXPERIMENT'&&!text(e.experiment)||mode!=='EXPERIMENT'&&e.experiment!==undefined)throw Error('EXPERIMENT_CARD_REQUIRED');
 if(mode==='STUDIO'&&(!object(e.budget)||Object.keys(e.budget).some(k=>k!=='calls')||!Number.isSafeInteger(e.budget.calls)||e.budget.calls<1||e.budget.calls>100)||
    mode!=='STUDIO'&&!hybrid&&e.budget!==undefined)throw Error('INVALID_STUDIO_BUDGET');
 if(e.parallel_write!==undefined&&(!object(e.parallel_write)||Object.keys(e.parallel_write).some(k=>k!=='interface_files')||
    !Array.isArray(e.parallel_write.interface_files)||!e.parallel_write.interface_files.length||
    new Set(e.parallel_write.interface_files).size!==e.parallel_write.interface_files.length))
  throw Error('INVALID_PARALLEL_WRITE_INTERFACE');
 if(!reviews.includes(review)||!object(evidence))throw Error('INVALID_EXECUTION: review 또는 evidence');
 const ids=input.success_criteria.map(c=>c.split(':',1)[0]);
 if(new Set(ids).size!==ids.length)throw Error('INVALID_EXECUTION: 중복 수용 기준 ID');
 for(const [ac,needed] of Object.entries(evidence))
  if(!ids.includes(ac)||!Array.isArray(needed)||!needed.length||new Set(needed).size!==needed.length||
     !needed.every(t=>types.includes(t)))throw Error('INVALID_EXECUTION: evidence '+ac);
 if(reviews.indexOf(review)<reviews.indexOf(minimum))throw Error('REVIEW_POLICY_REQUIRED: '+minimum);
 return {version:1,mode,review,evidence,...(e.approvals===undefined?{}:{approvals:validateTargets(e.approvals,evidence)}),additional_model_calls:hybrid?.calls??e.budget?.calls??0,
  ...(hybrid?{hybrid,budget:{calls:hybrid.calls}}:{}),
  ...(e.sources!==undefined?{sources:normalizeSources(repo,e.sources)}:{}),
  ...(mode==='EXPERIMENT'?{experiment:protectedFile(repo,e.experiment)}:{}),
  ...(mode==='STUDIO'?{budget:{calls:e.budget.calls}}:{}),
  ...(e.parallel_write?{parallel_write:{interface_files:e.parallel_write.interface_files.map(f=>protectedFile(repo,f))}}:{})};
}
export function unclassified(plan){
 return plan.success_criteria.map(c=>c.split(':',1)[0])
  .filter(ac=>!plan.acceptance_map?.[ac]?.length&&!plan.execution.evidence[ac]?.length);
}
export function planContract(plan){
 const fields=['wave_role','shared','kind','objective','scope','allow_out_of_scope','review_context','success_criteria','criteria_files','acceptance_commands','acceptance_map','static_commands','static_off','execution','team','change_profile','no_visual_check','check_timeout_minutes'];
 return contractHash(Object.fromEntries(fields.map(key=>[key,plan[key]])));
}
export function assertContract(state,input,plan){
 if(state&&!state.contract){
  const saved=state.baseline_contract;
  if(saved&&contractHash(input)!==saved.input_sha256||plan&&planContract(plan)!==(saved?.plan_sha256??planContract(state.plan)))throw Error('PLAN_CHANGED: legacy task');
 }
 if(!state?.contract){
  if(state&&input.execution!==undefined)throw Error('PLAN_CHANGED: 신규 실행 계약은 start 필요');
  return;
 }
 const sameInput=contractHash(input)===state.contract.input_sha256;
 if(sameInput&&plan?.execution?.sources){
  for(const live of plan.execution.sources){
   if(live.ref&&state.plan.execution.sources?.some(s=>s.ref===live.ref&&s.status==='verified'&&
     s.version===live.version&&s.checked_at===live.checked_at))requireSourceWindow(live);
  }
 }
 if(!sameInput||plan&&planContract(plan)!==state.contract.plan_sha256)
  throw Error('PLAN_CHANGED: 시작한 작업 계약과 다름. 기준 변경 사유를 남기고 새 task_id로 검증할 것');
}
export function callDirectory(state,home){
 const epoch=state.campaign?.digest??state.budget_epoch??state.started_at;
 return path.join(home,'calls',state.task_id+'-'+contractHash(epoch).slice(0,16));
}
export function reviewScope(state,reviewer,model,manifest_sha256=null){
 return {verification_id:state.verify.id,plan_sha256:planContract(state.plan),
  changed:state.verify.changed_hashes,criteria:state.plan.success_criteria,
  sources:(state.plan.execution.sources??[]).filter(s=>s.allow_review&&s.status==='verified'),
  reviewer,model,manifest_sha256};
}
export function approvedCalls(job){
 let limit=job.binding.calls;
 for(const {request,id} of job.grants??[]){
  if(request.previous!==limit||request.task_id!==job.id||request.digest!==job.binding.digest||
     contractHash(request)!==id||!Number.isSafeInteger(request.extra)||request.extra<1||
     !Number.isSafeInteger(limit+request.extra))throw Error('INVALID_BUDGET_GRANT');
  limit+=request.extra;
 }
 return limit;
}
// O_EXCL reserves a call before invoking a provider. Failed/aborted calls consume a slot.
export function reserveStudioCall(state,home,env=process.env,kind="studio",scope,projectGrant){
 let session;
 if(state.campaign?.session)session=checkSession(state,home,env,{working:true});
 else if(state.campaign&&requireMode(env)!==state.campaign.thread)throw Error('CAMPAIGN_THREAD_CHANGED');
 if(session?.policy){
  const route=session.policy.review;
  const delegated=session.board.delegation?.review_grant;
  if(kind!=='review'||!scope||(route?route.reviewer!==scope.reviewer||route.model!==scope.model:!delegated||delegated!==projectGrant))
   throw Error('DELEGATED_REVIEW_NOT_APPROVED');
 }
 const limit=state.campaign?.calls??state.plan.execution?.budget?.calls;
 if(state.campaign&&(!Number.isSafeInteger(limit)||limit<1))throw Error('STUDIO_BUDGET_EXHAUSTED');
 if(!limit)return null;
 const directory=callDirectory(state,home);
 fs.mkdirSync(directory,{recursive:true,mode:0o700});
 // Recheck the exact slot inside the review lock, immediately before O_EXCL.
 const extension=kind==='review'&&scope?.standalone&&scope.manifest_sha256&&projectGrant&&
  cardBudget(state,directory,projectGrant,scope.standalone);
 if(extension&&(extension.card_remaining!==1||!extension.approval||extension.approval!==scope.approval||
    scope.reviewer!==extension.request.reviewer||scope.model!==extension.request.model))
  throw Error('SUPPLEMENT_BUDGET_MISMATCH');
 const max=extension?limit+1:session&&kind==='review'&&scope?approvedCalls(session.job):limit;
 let unmatched=false;
 for(let index=extension?max:1;index<=max;index++){
  let grant;
  if(extension)grant={id:extension.approval};
  else if(index>limit){
   grant=session.job.grants.find(({request:r})=>index>r.previous&&index<=r.previous+r.extra);
   if(fs.existsSync(path.join(directory,String(index))))continue;
   if(contractHash(grant.request.scope)!==contractHash(scope)){unmatched=true;continue;}
   const phase=session.board.summary.phases.find(p=>p.task_id===state.task_id);
   assertContract(state,JSON.parse(fs.readFileSync(phase.task,'utf8').replace(/^\uFEFF/,'')),state.plan);
  }
  try{
   fs.writeFileSync(path.join(directory,String(index)),JSON.stringify({pid:process.pid,kind,grant:grant?.id,...(extension?{parent:scope.standalone.parent,manifest_sha256:scope.manifest_sha256}:{}),status:"dispatched",at:new Date().toISOString()}),{flag:'wx',mode:0o600});
   return index;
  }catch(e){if(e.code!=='EEXIST')throw e;}
 }
 if(unmatched)throw Object.assign(Error('STUDIO_BUDGET_EXHAUSTED: REVIEW_SCOPE_REAPPROVAL_REQUIRED'),{retryable:false});
 throw Object.assign(Error('STUDIO_BUDGET_EXHAUSTED'),{code:'STUDIO_BUDGET_EXHAUSTED',retryable:false});
}
export function fileHash(file){
 if(!fs.lstatSync(file).isFile())throw Error('일반 증거 파일 필요: '+file);
 return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}
export function normalizeEvidence(record,plan,repo){
 if(!object(record)||!text(record.observation))throw Error('증거 관찰 내용 필요');
 const {type,ac,by}=record;
 if(type==='experiment_result'){
  if(plan.execution.mode!=='EXPERIMENT'||by!=='lead'||!['supported','rejected','inconclusive'].includes(record.result)||!Array.isArray(record.measurements))
   throw Error('INVALID_EXPERIMENT_RESULT');
  const expected=plan.execution.experiment_measures;
  if(record.measurements.length!==expected.length||new Set(record.measurements.map(m=>m.id)).size!==expected.length)throw Error('실험 측정 누락');
  const measurements=expected.map(m=>{
   const got=record.measurements.find(x=>x.id===m.id);
   if(!got||!text(got.actual)||!text(got.expected)||!text(got.evidence)||got.by!==(m.type==='human'?'user':'lead'))throw Error('실험 측정 근거 필요: '+m.id);
   return {id:m.id,by:got.by,actual:got.actual,expected:got.expected,evidence:got.evidence};
  });
  return {type,by,result:record.result,observation:record.observation,measurements};
 }
 if(type==='structure_review'){
  if(by!=='lead'||!text(record.boundaries)||!['confirmed','rejected'].includes(record.decision))throw Error('구조 변경 수동 검토 근거 필요');
  return {type,by,observation:record.observation,boundaries:record.boundaries,decision:record.decision};
 }
 if(type==='delegation'){
  if(plan.execution.hybrid?.implementation!=='subagent'||by!=='lead'||!text(record.agent_id)||!text(record.integration))
   throw Error('INVALID_DELEGATION_EVIDENCE');
  return {type,by,agent_id:record.agent_id,observation:record.observation,integration:record.integration};
 }
 if(type==='self_review'){
  if(plan.execution.review!=='self'||by!=='lead'||!text(record.boundaries)||!text(record.risks))
   throw Error('자체 검토의 diff, 경계값, 잔여 위험 기록 필요');
  return {type,by,observation:record.observation,boundaries:record.boundaries,risks:record.risks};
 }
 if(!plan.execution.evidence[ac]?.includes(type))throw Error('요청된 수용 기준의 증거 유형 필요');
 if(type==='human'){
  if(by!=='user'||!['confirmed','rejected'].includes(record.decision))throw Error('실제 사용자 확인 또는 거부 필요');
  return {type,ac,by,decision:record.decision,observation:record.observation};
 }
 if(by!=='lead'||!text(record.build)||!text(record.scene)||!Array.isArray(record.inputs)||
    !record.inputs.every(text)||!text(record.file))throw Error('빌드·장면·입력 순서·증거 파일 필요');
 if(type==='visual'&&(!Array.isArray(record.viewport)||record.viewport.length!==2||
    !record.viewport.every(n=>Number.isSafeInteger(n)&&n>0)))throw Error('화면 크기 필요');
 if(type==='playtest'&&(!text(record.expected)||!text(record.actual)))throw Error('기대 결과와 실제 결과 필요');
 if(!['confirmed','rejected'].includes(record.decision))throw Error('관찰의 확인 또는 거부 판정 필요');
 const file=path.resolve(repo,record.file),sha256=fileHash(file);
 if(type==='visual'){const dimensions=readPng(fs.readFileSync(file));if(!dimensions.width||!dimensions.height)throw Error('PNG 화면 증거 필요');}
 return {type,ac,by,decision:record.decision,observation:record.observation,build:record.build,scene:record.scene,inputs:record.inputs,
  file,sha256,...(type==='visual'?{viewport:record.viewport,...(record.sanitized===true?{sanitized:true}:{})}:{expected:record.expected,actual:record.actual})};
}
export function matchingReview(state,dir){
 if(!fs.existsSync(dir))return undefined;
 const reports=fs.readdirSync(dir).filter(name=>name.endsWith('.json')).flatMap(name=>{
  try{return [JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'))];}catch{return [];}
 });
 const review=reports.filter(r=>r.kind==='review'&&r.task_id===state.task_id&&r.verification_id===state.verify.id&&
  r.repo===state.repo&&r.base===state.verify.base&&(!state.review_receipts||sealed(path.dirname(dir),r)&&historicalTransfer(path.dirname(dir),r))&&r.coverage==='FULL'&&r.author_family&&r.reviewer_family&&(state.plan.execution.review!=='cross_family'||r.author_family!==r.reviewer_family))
 .sort((a,b)=>String(a.created_at).localeCompare(String(b.created_at))).at(-1);
 const request=pairRequest(review,state.plan);
 if(request){
  const extra=reports.find(r=>r.kind==='review-supplement'&&r.parent===request.parent&&r.task_id===review.task_id&&
   r.repo===review.repo&&r.base===review.base&&r.verification_id===review.verification_id&&
   r.project_grant===review.project_grant&&r.model===review.model&&r.adapter===review.adapter);
  if(extra&&supplementReceipt(path.dirname(dir),state,extra))validated.set(review,extra);
 }
 return review;
}
const validated=new WeakMap();
export function followUps(review){
 return (review?.findings??[]).filter(f=>['minor','nit'].includes(f.severity)&&
  !['act','dismissed','contract_misread'].includes(f.disposition)&&
  (f.severity==='nit'||['noted','consider'].includes(f.disposition)))
  .map(({id,file,line,severity,issue,suggestion})=>({id,file,line,severity,issue,suggestion}));
}

function validVisual(ac,plan,notes){
 const observed=notes.filter(r=>r.ac===ac&&r.type==='visual');
 if(observed.length!==1||observed[0].decision!=='confirmed')return false;
 const record=observed[0];
 try{
  return path.isAbsolute(record.file)&&normalizeEvidence(record,plan,path.dirname(record.file)).sha256===record.sha256;
 }catch{return false;}
}

// Delegate only an unambiguous human gate to the evidence loop. Never strip an
// AC prefix from an arbitrary defect or edit the original review for recovery.
function humanGate(entry,plan,review,notes){
 if(typeof entry!=='string')return false;
 const match=/^(AC\d+)(?::\s*(.+))?$/.exec(entry.trim());
 if(!match)return false;
 const [,ac,reason]=match,types=plan.execution.evidence[ac];
 if(types?.includes('visual')&&!types.includes('human')){
  // A visual-only criterion needs both the original lead observation and
  // a separate user disposition. Legacy prose is for human criteria only.
  if(entry!==ac+': HUMAN_CONFIRMATION_REQUIRED'||!confirmedByUser(review.confirmations?.[ac],review.verification_id))return false;
  return validVisual(ac,plan,notes);
 }
 if(!types?.includes('human'))return false;
 // A verbatim screen-identity criterion is not a generic approval request.
 if(types.length===1&&!plan.acceptance_map?.[ac]?.length&&review.blocking_criteria.length===1&&
    /^사용자가 선택한 (?:[A-Za-z0-9._-]+ )?화면 후보와 동일성을 확인한다[.]$/.test(reason)){
  const exact=list=>Array.isArray(list)&&list.filter(c=>typeof c==='string'&&c.startsWith(ac+':')).length===1&&list.includes(entry);
  const users=notes.filter(r=>r.type==='human'&&r.ac===ac);
  return exact(plan.success_criteria)&&exact(review.criteria)&&users.length===1&&
   users[0].by==='user'&&users[0].decision==='confirmed'&&text(users[0].observation)&&
   confirmedByUser(review.confirmations?.[ac],review.verification_id)&&screenIdentity(review);
 }
 if(!reason)return types.length===1&&!plan.acceptance_map?.[ac]?.length;
 if(/^(?:HUMAN_CONFIRMATION_REQUIRED|user (?:confirmation|approval) required|사용자(?:의)? (?:직접 )?(?:확인|승인)(?:이|가)? 필요(?:함)?)[.]?$/i.test(reason))return true;
 // Older reviews described missing evidence in prose. Accept only a complete
 // request for confirmation, never a second defect in the same entry.
 return /^사용자가 (?:\d{3,4}p(?:[·/]\d{3,4}p)* )?(?:실제 게임 )?(?:(?:HUD|UI|화면|캐릭터|음향|사운드) )?(?:검증본|화면|이미지|음향|소리)(?:을|를) (?:확인|승인)했다는 증거가 없음\. 사용자의 직접 확인이 필요함\.?$/.test(reason);
}

function reviewRejected(review,plan,id,notes){
 const blockers=review.blocking_criteria??[];
 if(!Array.isArray(blockers)||review.review_format===2&&blockers.length)return true;
 if(review.verification_id!==undefined&&review.verification_id!==id)return true;
 if(review.verdict==='pass')return blockers.length>0;
 if(review.verdict!=='decision'||!id||review.verification_id!==id||!blockers.length)return true;
 return !blockers.every(entry=>humanGate(entry,plan,review,notes));
}

export function decision(state,{current,review,records=[],studioError,approvals={}}={}){
 const missing=[], add=(type,reason,ac)=>missing.push({...(ac?{ac}:{}),type,reason});
 let failed=false,blocked=false;
 const plan=state.plan,v=state.verify;
 const gates=v&&current&&v.ok?localGates(state,records,review,approvals):[];
 if(studioError){blocked=true;add('studio',studioError);}
 for(const source of plan.execution.sources??[]){
  if(source.required&&source.status!=='verified'){blocked=true;add('source','SOT_UNAVAILABLE:'+source.source+(source.state?':'+source.state:''));}
 }
 if(state.held){blocked=true;add('verification','TASK_HELD');}
 if(!v){blocked=true;add('verification','VERIFY_REQUIRED');}
 else if(!current){blocked=true;add('verification','VERIFICATION_CHANGED');}
 if(v&&current&&!v.ok&&v.errors?.some(e=>e.startsWith('HYBRID_RISK_CHANGED:'))){
  blocked=true;add('contract','HYBRID_RISK_CHANGED');
 }else if(v&&current&&!v.ok){
  failed=(v.check_results??[]).some(r=>r.exit_code===1)||Boolean(v.errors?.length);
  blocked||=(v.check_results??[]).some(r=>![0,1].includes(r.exit_code));
  if(!failed&&!blocked)failed=true;
  add('verification',failed?'CHECK_FAILED':'CHECK_UNAVAILABLE');
 }
 if(v&&current&&v.ok){
  if(v.check_results?.some(r=>r.exit_code!==0)){failed=true;add('verification','CHECK_FAILED');}
  const notes=records.filter(r=>r.verification_id===v.id);
  if(v.structure?.enforcement){
   const policy=v.structure.enforcement;
   for(const item of policy.blocked??[]){failed=true;add('structure','STRUCTURE_BLOCKED:'+item.type+':'+item.path+':'+item.detail);}
   if(policy.status==='UNKNOWN'){
    const manual=notes.find(r=>r.type==='structure_review');
    if(manual?.decision==='rejected'){failed=true;add('structure','STRUCTURE_REVIEW_REJECTED');}
    else if(manual?.decision!=='confirmed'){blocked=true;add('structure','STRUCTURE_UNKNOWN');}
   }
  }
  for(const {ac,type,status,identity} of gates){
   if(status==='confirmed')continue;
   if(status==='rejected'){failed=true;add(type,'OBSERVATION_REJECTED',ac);}
   else if(status==='conflict'){blocked=true;add(type,'EVIDENCE_CONFLICT',ac);}
   else add(type,status==='changed'?'EVIDENCE_CHANGED':identity?'PROJECT_APPROVAL_REQUIRED':'OBSERVATION_MISSING',ac);
  }
  if(plan.execution.hybrid?.implementation==='subagent'&&!notes.some(r=>r.type==='delegation'))add('delegation','DELEGATION_MISSING');
  if(plan.execution.mode==='EXPERIMENT'&&!notes.some(r=>r.type==='experiment_result'))add('experiment','EXPERIMENT_RESULT_MISSING');
  if(plan.execution.review==='self'){
   if(!notes.some(r=>r.type==='self_review'))add('review','SELF_REVIEW_MISSING');
  }else if(!review){blocked=true;add('review','INDEPENDENT_REVIEW_UNAVAILABLE');}
  else{
   const request=review.verification_id===v.id&&pairRequest(review,plan);
   const extra=validated.get(review);
   const typed=review.verification_id===v.id&&structuredDecision(review,plan,ac=>validVisual(ac,plan,notes));
   if(request&&!extra){
    blocked=true;
    add('review','PAIR_EVIDENCE_REQUIRED');
   }else if(request&&extra){
    if(extra.verdict!=='pass'||extra.blocking_criteria.length||extra.findings.length){
     failed=true;add('review','SUPPLEMENT_REJECTED');
    }
   }else if(typed&&typed!=='RESOLVED'&&typed!=='REVIEW_REJECTED'){blocked=true;add('review',typed);}
   else if(typed==='REVIEW_REJECTED'||!typed&&reviewRejected(review,plan,v.id,notes)){failed=true;add('review','REVIEW_REJECTED');}
   for(const f of review.findings??[]){
    if(['blocker','critical','major'].includes(f.severity)){
     if(!['dismissed','contract_misread'].includes(f.disposition)||!text(f.reason)){
      failed=true;add('review','REVIEW_REQUIRED:'+f.id);
     }
     continue;
    }
    if(f.severity==='nit'&&!f.disposition)continue;
    if(!f.disposition||f.disposition==='act'||(f.disposition==='consider'&&!text(f.reason)))
     add('review','FINDING_UNRESOLVED:'+f.id);
   }
  }
 }
 const status=failed?'FAILED':blocked?'BLOCKED':missing.length?'PENDING':'DONE';
 const request=review&&review.verification_id===v?.id&&pairRequest(review,plan);
 const supplement=request?{...request,verdict:validated.get(review)?.verdict??null}:undefined;
 return {authorities:authorities(plan),gates,...(supplement?{supplement}:{}),task_id:state.task_id,verify_ok:v?.ok===true,done:status==='DONE',status,missing,backlog:followUps(review),next:missing[0]?.reason??null};
}
