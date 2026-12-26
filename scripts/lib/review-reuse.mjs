// Only the authorization to send persists project-wide. An observation is
// portable within a task only if the verified game and its inputs did not change.
import path from 'node:path';
import fs from 'node:fs';
import {fileHash,matchingReview,planContract} from './execution.mjs';
import {approvedEvidence} from './review-evidence.mjs';
import {approvedPng,bindPng} from './review-png.mjs';
import {currentGrant,completedTransfer,permittedEvidence} from './review-policy.mjs';

function checkScript(name,plan){
 // A test-like filename alone is insufficient. The pinned acceptance command
 // must actually name the check, outside the application source tree.
 if(!/^(?:tools|scripts|tests)\/(?:[\w.-]+\/)*(?:check[-_][\w.-]+|test[-_][\w.-]+|[\w.-]+\.test)\.(?:[cm]?js|ts|ps1|py|sh)$/i.test(name))return false;
 return plan.acceptance_commands.some(cmd=>[cmd].flat().some(arg=>
  String(arg).replaceAll('\\','/').split(/[\s'"=,();]+/).some(token=>token===name||token==='./'+name)));
}

export function checkOnlyChange(state,previous,files,oldDigest){
 if(!previous?.ok||state.verify.base!==previous.base||state.contract.plan_sha256!==planContract(state.plan))return false;
 const before={...state.dirty_before,...previous.changed_hashes};
 if(oldDigest(before)!==previous.id)return false;
 const delta=[...new Set([...Object.keys(before),...Object.keys(files)])].filter(k=>before[k]!==files[k]);
 return delta.length>0&&delta.every(k=>before[k]&&files[k]&&checkScript(k,state.plan));
}

function previousMedia(old,report,home,grant,env){
 const receipt=report.review_evidence;
 if(!receipt)return {};
 const prior=old.verify.review_reuse?.source;
 const standard=path.join(home,'review-evidence',old.task_id,old.verify.id,'manifest.json');
 const file=report.local_manifest??(fs.existsSync(standard)?standard:undefined);
 if(!file&&!prior){
  // An ephemeral stage can be rebuilt only from the same sanitized observations.
  const hashes=new Set(old.observations?.filter(r=>r.verification_id===old.verify.id&&r.type==='visual'&&r.sanitized).map(r=>r.sha256));
  if(receipt.metrics.length||receipt.frames.some(f=>!hashes.has(f.sha256)))throw Error('MISSING_REVIEW_SOURCE');
  return {};
 }
 const source=file?{file,sha256:receipt.manifest_sha256,verification_id:old.verify.id}:prior;
 const evidence=approvedEvidence(source.file,source.sha256,old,report.adapter,{delegated:true},env,file?undefined:source);
 if(evidence.manifest_sha256!==receipt.manifest_sha256)throw Error('EVIDENCE_CHANGED');
 permittedEvidence(grant,evidence);
 return {source};
}

export function reuseReview(state,previous,home,git,env){
 const old={...state,verify:previous};
 const report=matchingReview(old,path.join(home,'reviews'));
 if(!report?.project_grant)return;
 const grant=currentGrant(home,state.repo);
 if(!grant||grant.id!==report.project_grant||!completedTransfer(grant,report))return;
 const records=state.observations??[];
 const original=records.filter(r=>r.verification_id===previous.id);
 const frames=new Set(report.review_evidence?.frames.map(f=>f.sha256));
 const reuse={from:previous.id,grant:grant.id,reviewer:report.adapter,model:report.model,
  ...previousMedia(old,report,home,grant,env)};
 const copies=[];
 const copy=r=>{
  if(records.some(x=>x.verification_id===state.verify.id&&x.ac===r.ac&&x.type===r.type))throw Error('EXISTING_OBSERVATION');
  copies.push({...r,verification_id:state.verify.id,reused_from:previous.id});
 };
 for(const r of original){
  if(r.type!=='visual'||r.by!=='lead'||r.decision!=='confirmed')continue;
  if(!frames.has(r.sha256)||fileHash(r.file)!==r.sha256)throw Error('EVIDENCE_CHANGED');
  copy(r);
 }
 if(Object.keys(previous.changed_hashes).some(n=>/\.png$/i.test(n))){
  const {selection,assets}=approvedPng(old,grant,home,git);
  if(!selection||!assets.size)throw Error('PNG_REUSE_UNAVAILABLE');
  const priorAssets=report.bundle_manifest.included.filter(x=>x.approved_png);
  if(priorAssets.length!==assets.size||priorAssets.some(x=>assets.get(x.file)?.binding_sha256!==x.approved_png.binding_sha256))
   throw Error('PNG_BINDING_CHANGED');
  const user=original.find(r=>r.type==='human'&&r.ac===selection.human);
  if(report.confirmations?.[user.ac]?.status==='rejected')throw Error('REJECTED_ADOPTION');
  copy(user);
  // Re-evaluate the technical AC and all decoded files for the new verification.
  const next={...state,observations:[...records,...copies]};
  const renewed=bindPng(next,grant,home,git,selection);
  bindPng(next,grant,home,git,selection,renewed.id);
  reuse.png_count=assets.size;
 }
 if(!copies.length&&!reuse.source)return;
 state.observations=[...records,...copies];
 state.verify.review_reuse={...reuse,observations:copies.map(r=>({ac:r.ac,type:r.type}))};
}
