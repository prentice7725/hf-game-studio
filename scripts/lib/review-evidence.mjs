import {reviewChecks} from './review-checks.mjs';
import {frameTags,frameLabel,validatePairs} from './review-pairs.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {protectedFile,decision} from './execution.mjs';
import {inspectScreenshotPng} from '../../tools/check-assets.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const metric=/^(fps|fps_p95|frame_ms|load_ms|memory_mb|passed|failed|skipped|AC[0-9]+)$/;
// Only observations explicitly marked as sanitized may produce a manifest.
// Reuse the normal evidence parser and its metadata/size checks for every CLI.
export function stageVisual(state,reviewer,dir){
 const current=state.observations?.filter(r=>r.verification_id===state.verify.id&&r.type==='visual'&&
  state.plan.execution.evidence?.[r.ac]?.includes('visual')&&r.by==='lead'&&r.decision==='confirmed'&&r.sanitized===true)??[];
 if(!current.length)return;
 const files=[],seen=new Set();
 const root=path.join(dir,'screenshots');
 fs.mkdirSync(root);
 let bytes=0;
 for(const r of current){
  // Preserve independent captures even when every pixel matches.
  if(seen.has(r.file))continue;
  seen.add(r.file);
  const stat=fs.lstatSync(r.file);
  bytes+=stat.size;
  if(files.length>=12||!stat.isFile()||bytes>15000000)throw Error('INVALID_EVIDENCE_PNG');
  const data=fs.readFileSync(r.file);
  if(sha(data)!==r.sha256)throw Error('EVIDENCE_CHANGED');
  const name='screenshots/frame-'+(files.length+1)+'.png';
  fs.writeFileSync(path.join(dir,name),data,{flag:'wx',mode:0o600});
  files.push({path:name,sha256:r.sha256});
 }
 const file=path.join(dir,'manifest.json');
 fs.writeFileSync(file,JSON.stringify({verification_id:state.verify.id,sanitized:true,reviewer,files}),{flag:'wx',mode:0o600});
 return file;
}

// Bind local per-file receipts to the parsed object without serializing
// extra paths or metadata into reviewer prompts.
const inventories=new WeakMap();
export function evidenceInventory(evidence){
 const items=inventories.get(evidence);
 if(!items)throw Error('EVIDENCE_INVENTORY_MISSING');
 return items;
}
export function approvedEvidence(file,approval,state,reviewer,options,env,source){
 if(!file&&!approval)return null;
 if(!state?.verify?.id||!file||!approval)throw Error('REVIEW_EVIDENCE_APPROVAL_REQUIRED');
 const manifest=fs.realpathSync(file),root=path.dirname(manifest);
 const rel=path.relative(fs.realpathSync(state.repo),root);
 if(!rel||!(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep)))throw Error('EVIDENCE_OUTSIDE_REPO_REQUIRED');
 const bytes=fs.readFileSync(manifest);
 if(sha(bytes)!==approval)throw Error('REVIEW_EVIDENCE_APPROVAL_MISMATCH');
 const m=JSON.parse(bytes);
 if(m.supplement_of!==options.supplementOf)throw Error('SUPPLEMENT_PARENT_MISMATCH');
 if(source){
  if(source.sha256!==approval||source.file!==file||source.verification_id!==m.verification_id)
   throw Error('REVIEW_EVIDENCE_MISMATCH');
  // Derive a new manifest in memory only. The immutable source stays on disk.
  m.verification_id=state.verify.id;
  approval=sha(JSON.stringify(m));
 }
 if(m.verification_id!==state.verify.id||m.reviewer!==reviewer||m.sanitized!==true||
    !Array.isArray(m.files)||!m.files.length||m.files.length>12)throw Error('REVIEW_EVIDENCE_MISMATCH');
 const inventory=[],files=[],claudeFrames=[],codexFrames=[],metrics=[],seen=new Set();
 let total=0,bytes_total=0;
 for(const item of m.files){
  const name=protectedFile(root,item.path);
  if(seen.has(name))throw Error('DUPLICATE_EVIDENCE');
  seen.add(name);
  const image=/^(screenshots|gameplay)\/[a-zA-Z0-9_-]+\.png$/.test(name);
  if(!image&&!/^(performance|browser-results|acceptance-results)\.json$/.test(name))throw Error('UNSUPPORTED_EVIDENCE');
  const target=path.join(root,name);
  if(fs.statSync(target).size>(image?15000000:16384))throw Error('EVIDENCE_TOO_LARGE');
  const data=fs.readFileSync(target);
  bytes_total+=data.length;
  if(sha(data)!==item.sha256)throw Error('EVIDENCE_CHANGED');
  if(image){
   total+=data.length;
   if(total>15000000||inspectScreenshotPng(data).status==='SKIPPED')throw Error('INVALID_EVIDENCE_PNG');
   for(let pos=8;pos<data.length;){
    const type=data.toString('ascii',pos+4,pos+8);
    pos+=12+data.readUInt32BE(pos);
    if(!['IHDR','sRGB','gAMA','cHRM','pHYs','IDAT','IEND'].includes(type)||type==='IEND'&&pos!==data.length)throw Error('UNSAFE_PNG_METADATA');
   }
   const id='frame-'+(files.length+1),tags=frameTags(item,state,data),label=frameLabel(id,tags);
   inventory.push({id,kind:'png',sha256:item.sha256,bytes:data.length,
    width:data.readUInt32BE(16),height:data.readUInt32BE(20),...tags});
   if(reviewer==='codex'&&options.delegated)codexFrames.push(data);
   if(reviewer==='claude'){
    if(data.length>5000000)throw Error('CLAUDE_IMAGE_TOO_LARGE');
    claudeFrames.push({id,label,data});
   }
   files.push({id,label,...tags,path:name,mimeType:'image/png',sha256:item.sha256});
  }else{
   const values=JSON.parse(data);
   if(!values||Array.isArray(values)||typeof values!=='object'||!Object.keys(values).length||
    Object.entries(values).some(([k,v])=>!metric.test(k)||!(Number.isFinite(v)||typeof v==='boolean')))throw Error('UNSAFE_EVIDENCE_FIELDS');
   inventory.push({id:name,kind:'metrics',sha256:item.sha256,bytes:data.length});
   metrics.push({type:name,values});
  }
 }
 validatePairs(files);
 if(files.length){
  const media=files.map(({id,label})=>({id,label})),approvedInputs={root,files};
  if(reviewer==='codex'&&options.delegated)options.codexFrames=codexFrames;
  else if(reviewer==='claude')options.claudeFrames=claudeFrames;
  else if(reviewer==='gemini-api')Object.assign(options,{media,approvedInputs});
  else if(reviewer==='agy'&&options.payloadMode==='temp-dir'&&env.HFGS_AGY_VISION_VERIFIED_VERSION&&files.length<=3)
   Object.assign(options,{approvedImages:approvedInputs,verifiedVisionVersion:env.HFGS_AGY_VISION_VERIFIED_VERSION});
  else throw Error('REVIEW_VISION_UNAVAILABLE');
 }
 const evidence={manifest_sha256:approval,file_count:m.files.length,bytes_total,frames:files.map(({path,label,mimeType,...frame})=>frame),metrics};
 inventories.set(evidence,inventory);
 return evidence;
}

// Only return counts, identifiers and decisions. Local notes and file paths
// stay out of both the preflight output and the provider prompt.
export function evidenceSummary(state,reviewer,model,evidence,approved=false,supplement=false,{review,approvals}={}){
 const missing=[],local=[];
 const checks=state.verify.check_results??[];
 const passed=checks.filter(c=>c.exit_code===0).length;
 if(!state.verify.ok||state.held||passed!==checks.length)missing.push('VERIFY_REQUIRED');
 const result=decision(state,{current:true,records:state.observations,review,approvals});
 for(const {ac,type,status,sha256,identity,approval} of result.gates){
  const attached=type==='visual'&&status==='confirmed'&&!!evidence?.frames.some(f=>f.sha256===sha256&&(!f.pair||f.role==='current'&&f.ac.includes(ac)));
  local.push({ac,type,status,attached,...(identity?{identity,approval}:{})});
  if(status!=='confirmed')missing.push(ac+' '+type+' '+status+(identity?' — task.mjs approval-request':' — task.mjs evidence'));
  else if(!supplement&&type==='visual'&&!attached)missing.push(ac+' visual — attach matching PNG via --evidence');
 }
 if(evidence&&!approved)missing.push('TRANSFER_APPROVAL_REQUIRED');
 const completion={status:result.status,missing:result.missing.map(({type,ac,reason})=>({type,ac,reason:reason.split(':')[0]}))};
 return {verification_id:state.verify.id,reviewer,model,local,completion,authorities:result.authorities,
  external:{checks:supplement?0:checks.length,passed:supplement?0:passed,
   check_map:supplement?[]:reviewChecks(state.plan,checks),images:evidence?.frames.length??0,files:evidence?.file_count??0,
   frames:evidence?.frames??[],bytes:evidence?.bytes_total??0,manifest_sha256:evidence?.manifest_sha256??null,transfer_approved:approved},
  missing,ready:!missing.length};
}
