// Local, deterministic projection of a live grant. Never included in provider
// input. The digest pins the projection, it cannot create or extend consent.
import {createHash} from 'node:crypto';
import {evidenceInventory} from './review-evidence.mjs';
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');

export function reviewCertificate({state,grant,route,evidence,bundle,remaining,card,parent,automatic,approval,local}){
 const {verify:v,task_id}=state;
 const {daily,monthly,per_task,screenshots,metrics,on_verify,paid_api}=grant.spec;
 const manifest=bundle.manifest;
 const files=parent?[]:manifest.included.map(item=>{
  const {file,sha256,approved_png}=item;
  if(item.section!==undefined)return {kind:'excerpt',file,lines:item.lines,entry_sha256:sha256};
  const raw=item.read_only?state.criteria_before[file]:v.changed_hashes[file];
  if(item.binary)return {kind:'binary_metadata',file,verified_sha256:raw,entry_sha256:sha256,
   size:item.binary.size,sha256:item.binary.sha256,...(item.deleted?{deleted:true}:{}),content_reviewed:false,...(item.read_only?{read_only:true}:{})};
  if(item.read_only)return {kind:'read_only_text',file,verified_sha256:raw,entry_sha256:sha256};
  return {kind:approved_png?'png_metadata':raw===null?'deleted_patch':'text_and_patch',
   file,verified_sha256:raw,entry_sha256:sha256};
 });
 const attachments=evidence?evidenceInventory(evidence):[];
 const checks=parent?[]:bundle.payload.checks;
 const projected=parent?{parent,manifest_sha256:evidence.manifest_sha256,frames:evidence.frames}:manifest;
 const consent=grant.transfer_consent;
 const requested=[...new Set([
  ...files.map(f=>f.kind==='excerpt'?'design_excerpts':f.kind==='png_metadata'?'approved_png_metadata':'private_source_and_patches'),
  ...(parent?[]:['criteria','checks','decision_status']),
  ...attachments.map(a=>a.kind==='png'?'sanitized_screenshots':'sanitized_metrics')
 ])];
 if(consent&&(!consent.routes.some(r=>r.model===route.model&&r.reviewer===route.reviewer)||
  requested.some(k=>!consent.categories.includes(k))))throw Error('TRANSFER_SCOPE_MISMATCH');
 const body={
  version:1,project:grant.key,task_id,verification_id:v.id,plan_sha256:state.contract.plan_sha256,
  authority:{...(consent?{transfer_consent:consent,matched_categories:requested}:{}),kind:'project_grant',id:grant.id,recorded_at:grant.granted_at,access:grant.access,
   screenshots,metrics,on_verify,local_approval_ids:parent?[]:local.filter(r=>r.approval).map(r=>({ac:r.ac,id:r.approval})),attachment_basis:!evidence?'none':approval?'explicit_manifest':'project_grant',
   ...(approval&&evidence?{approved_manifest_sha256:approval}:{}),...(card?.approval?{supplement_budget:card.approval}:{})},
  recipient:{reviewer:route.reviewer,model:route.model},
  scope:{mode:parent?'supplement':automatic?'auto-review':'review',attempts:1,workspace_access:false,
   original_assets:false,...(parent?{parent}:{}),files,checks,criteria:parent?0:bundle.payload.criteria.length,
   local_decisions:parent?[]:local.filter(r=>r.type==='human').map(({ac,status})=>({ac,status})),
   bundle_sha256:digest(projected),payload_sha256:parent?null:digest(bundle.payload),manifest_sha256:evidence?.manifest_sha256??null,
   attachments,attachment_bytes:evidence?.bytes_total??0},
  budget:{utc_day:new Date().toISOString().slice(0,10),limits:{daily,monthly,per_task,paid_api},
   remaining,...(card?{card_limit:card.card_limit,card_spent:card.card_spent,card_remaining:card.card_remaining}:{})}
 };
 const id=digest(body);
 // Only controlled fields go into host instructions. Repository strings such
 // as file names remain data in the inventory, not executable shell fragments.
 const basis=parent?'보완 목록 별도 동의':approval?'목록 별도 동의':'프로젝트 전결 범위';
 const justification=[
  ...(consent?[
   '사용자 답변을 담당자가 기록한 프로젝트 반복 전송 동의(담당자 기록의 진위는 미검증, 호스트 독립 심사 필요). 답변 참조 '+consent.reply_ref+
   ', 기록 '+consent.recorded_at+', 만료 '+consent.expires+', 범위 SHA-256 '+consent.scope_sha256+'.',
   '후속 세션·검증본의 검토 허용 범주 '+consent.categories.join(', ')+'. 이번 전송 '+requested.join(', ')+'.'
  ]:[]),
  '프로젝트 '+grant.key+' 작업 '+task_id+' 검토 전결 '+grant.id+' ('+grant.granted_at+'), 검증본 '+v.id,
  route.reviewer+' ('+route.model+')에 한 번 전송. '+basis+'. 개별 파일별 사용자 동의를 뜻하지 않음.',
  '검토 항목 '+files.length+'개(변경 본문·패치, 읽기 전용 관련 파일 또는 허용된 발췌·메타데이터), 검사 결과 '+checks.length+'개, 수용 기준 '+body.scope.criteria+'개, 사용자 판단 상태 '+body.scope.local_decisions.length+'개.',
  '첨부 '+attachments.length+'개 '+body.scope.attachment_bytes+'바이트. 작업 폴더 접근·원본 에셋 제외.',
  '잔여 일 '+remaining.daily+', 월 '+remaining.monthly+', 작업 '+remaining.task+(card?', 카드 '+card.card_remaining:'')+'.',
  ...(evidence?['첨부 목록 SHA-256 '+evidence.manifest_sha256]:[]),
  ...(route.reviewer==='gemini-api'?['유료 API 잔여 일 '+remaining.paid_api.daily+', 월 '+remaining.paid_api.monthly]:[]),
  '증명서 '+id+'. 항목별 SHA-256(원본 또는 삭제 패치·발췌, 첨부):',
  ...files.map((f,i)=>'S'+(i+1)+' '+(/^[a-zA-Z0-9._/-]{1,180}$/.test(f.file)?f.file:'[relative path in inventory]')+' '+(f.verified_sha256??f.entry_sha256)),
  ...attachments.map(a=>a.id+(a.kind==='png'?' '+a.width+'x'+a.height:'')+' '+a.sha256)
 ].join(' ');
 return {id,...body,justification};
}
