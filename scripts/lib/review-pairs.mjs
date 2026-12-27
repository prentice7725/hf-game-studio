import {validBlocker} from './approval-engine.mjs';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {inspectScreenshotPng} from '../../tools/check-assets.mjs';

// Legacy, untagged screen exports. The CSV is a locator only. The review's
// manifest digest and ordered frame receipts pin both roles and every byte.
function localBytes(file,max){
 if(/^[/\\]{2}/.test(file))throw Error('INVALID_LOCAL_PROOF');
 const stat=fs.lstatSync(file);
 if(!stat.isFile()||stat.nlink!==1||stat.size>max||fs.realpathSync(file)!==file)throw Error('INVALID_LOCAL_PROOF');
 return fs.readFileSync(file);
}
const hash=data=>createHash('sha256').update(data).digest('hex');
export function screenIdentity(review){
 try{
  const file=review.local_manifest,receipt=review.review_evidence;
  if(!path.isAbsolute(file)||path.basename(file)!=='manifest.json')return false;
  const root=path.dirname(file),base=path.dirname(path.dirname(root));
  const raw=localBytes(file,65536);
  if(hash(raw)!==receipt.manifest_sha256)return false;
  const manifest=JSON.parse(raw),items=manifest.files;
  if(manifest.verification_id!==review.verification_id||manifest.reviewer!==review.adapter||
     manifest.sanitized!==true||manifest.supplement_of!==undefined||!Array.isArray(items)||
     !items.length||items.length>12||items.length%2||receipt.file_count!==items.length||
     receipt.frames.length!==items.length||receipt.metrics.length)return false;
  const rows=localBytes(path.join(root,'originals.csv'),65536).toString('utf8').trimEnd().split(/\r?\n/);
  if(rows.shift()!=='"frame","source","sha256"'||rows.length!==items.length)return false;
  const seen=new Set();
  let total=0;
  for(const [i,item] of items.entries()){
   const frame=receipt.frames[i];
   const row=/^"([^"]+)","([^"]+)","([a-f0-9]{64})"$/.exec(rows[i]);
   const name=/^screenshots\/(approved|revised)-(\d+)x(\d+)-f(\d+)\.png$/.exec(item.path);
   if(!row||!name||Object.keys(item).some(k=>!['path','sha256'].includes(k))||
      frame.id!=='frame-'+(i+1)||frame.sha256!==item.sha256||row[1]!==item.path||row[3]!==item.sha256||
      seen.has(item.path)||!path.isAbsolute(row[2]))return false;
   const revised=i%2===1;
   if(name[1]!==(revised?'revised':'approved')||revised&&(
      items[i-1].path.replace('/approved-','/revised-')!==item.path||items[i-1].sha256!==item.sha256))return false;
   const source=path.normalize(row[2]),rel=path.relative(base,source),relative=rel.split(path.sep);
   if(path.isAbsolute(rel)||rel.includes(':')||source.startsWith(root+path.sep)||relative.includes('..')||
      !relative.includes(revised?'revised':'candidate')||relative.includes(revised?'candidate':'revised')||
      !source.endsWith('.png')||seen.has(source))return false;
   seen.add(item.path);
   seen.add(source);
   const data=localBytes(path.join(root,item.path),15000000);
   total+=data.length;
   if(total>15000000||hash(data)!==item.sha256||inspectScreenshotPng(data).status==='SKIPPED'||
      data.readUInt32BE(16)!==Number(name[2])||data.readUInt32BE(20)!==Number(name[3])||
      !data.equals(localBytes(source,data.length)))return false;
  }
  return total===receipt.bytes_total;
 }catch{return false;}
}

const requirePair=(ok,code='INVALID_REVIEW_PAIR')=>{if(!ok)throw Error(code);};
const keys=['pair','role','scene','viewport','ac'];
const scenes=['battle','transition','hud','menu','results','dialogue','gameplay','dense','late','handoff'];
export function frameTags(item,state,data){
 if(!keys.some(k=>Object.hasOwn(item,k)))return {};
 const {pair,role,scene,viewport}=item;
 const ac=Array.isArray(item.ac)?item.ac:[item.ac];
 requirePair(Object.keys(item).every(k=>keys.includes(k)||k==='path'||k==='sha256'));
 requirePair(Number.isSafeInteger(pair)&&pair>0&&pair<=999&&['reference','adopted','current'].includes(role)&&scenes.includes(scene));
 requirePair(Array.isArray(viewport)&&viewport.length===2&&viewport.every((v,i)=>Number.isSafeInteger(v)&&v>0&&v===data.readUInt32BE(16+4*i)));
 requirePair(ac.length&&ac.length<=8&&new Set(ac).size===ac.length&&ac.every(a=>typeof a==='string'&&/^AC[1-9]\d{0,3}$/.test(a)&&
  state.plan.execution.evidence?.[a]?.some(t=>['visual','human'].includes(t))));
 return {pair,role,scene,viewport,ac};
}
export function frameLabel(id,tags){
 return tags.pair? [id,'P'+tags.pair,tags.role,tags.scene,tags.viewport.join('x'),...tags.ac].join(' '):id;
}
export function validatePairs(frames){
 const seen=new Set();
 for(let i=0;i<frames.length;i++){
  const a=frames[i];
  if(!a.pair)continue;
  const b=frames[++i];
  requirePair(!seen.has(a.pair)&&a.role!=='current'&&b?.role==='current'&&a.pair===b.pair&&
   a.scene===b.scene&&String(a.viewport)===String(b.viewport)&&String(a.ac)===String(b.ac),'REVIEW_PAIR_ORDER_OR_SCOPE');
  seen.add(a.pair);
 }
}

// Exact legacy pair of requests only. No substring matching of defect prose.
const legacy=['AC3: 승인된 C안 원본 픽셀이 제공되지 않아 전환 화면과의 대조를 확인할 수 없습니다.',
 'AC4: 채택된 C안과 전환 안내의 유지 여부도 같은 원본 확인이 필요합니다.'];
export function pairRequest(report,plan){
 const entries=report?.blocking_criteria;
 if(report?.verdict!=='decision'||!report.verification_id||!Array.isArray(entries)||!entries.length)return;
 if(entries.some(e=>typeof e!==typeof entries[0])||report.review_format===2&&typeof entries[0]==='string')return;
 const old=JSON.stringify(entries)===JSON.stringify(legacy);
 if(old&&(!plan.execution.evidence?.AC3?.includes('visual')||!plan.execution.evidence?.AC4?.includes('human')))return;
 const needs=[];
 for(const line of entries){
  if(validBlocker(line)&&line.category==='EVIDENCE_MISSING'&&line.pair){
   const {criterion:ac,pair}=line;
   if(!plan.execution.evidence?.[ac]?.some(t=>t==='visual'||t==='human')||
      !report.review_evidence?.frames?.some(f=>f.pair===pair&&f.role==='current'&&f.ac.includes(ac))||
      needs.some(n=>n.ac===ac&&n.pair===pair))return;
   needs.push({ac,pair});
   continue;
  }
  const match=typeof line==='string'&&(old?/^(AC\d+):/.exec(line):/^(AC[1-9]\d{0,3}): PAIR_EVIDENCE_REQUIRED P([1-9]\d{0,2})$/.exec(line));
  if(!match||!plan.execution.evidence?.[match[1]]?.some(t=>t==='visual'||t==='human'))return;
  const ac=match[1],pair=old?null:Number(match[2]);
  if(pair&&!report.review_evidence?.frames?.some(f=>f.pair===pair&&f.role==='current'&&f.ac.includes(ac)))return;
  needs.push({ac,pair});
 }
 // Dispositions can be recorded separately without changing the underlying verdict.
 const {task_id,verification_id,created_at,adapter,model,project_grant,base,bundle_manifest,review_evidence,verdict}=report;
 const identity={task_id,verification_id,created_at,adapter,model,project_grant,base,bundle_manifest,review_evidence,verdict,entries,
  findings:report.findings?.map(({id,severity,file,line,issue,suggestion})=>({id,severity,file,line,issue,suggestion}))};
 return {parent:createHash('sha256').update(JSON.stringify(identity)).digest('hex'),needs};
}
export function checkSupplement(report,request,evidence){
 requirePair(evidence?.frames.length&&!evidence.metrics.length&&evidence.file_count===evidence.frames.length,'PAIR_IMAGES_ONLY');
 const frames=evidence.frames;
 validatePairs(frames);
 for(const f of frames){
  requirePair(f.pair&&f.role!=='reference'&&f.ac.every(ac=>request.needs.some(n=>n.ac===ac&&(!n.pair||n.pair===f.pair))),'PAIR_OUTSIDE_REQUEST');
  if(f.role==='current'&&request.needs[0].pair){
   const prior=report.review_evidence.frames.find(p=>p.role==='current'&&p.pair===f.pair);
   requirePair(prior?.sha256===f.sha256&&prior.scene===f.scene&&String(prior.viewport)===String(f.viewport),'PAIR_CURRENT_CHANGED');
  }
 }
 requirePair(request.needs.every(n=>frames.some(f=>(!n.pair||n.pair===f.pair)&&f.ac.includes(n.ac))),'PAIR_INCOMPLETE');
}
