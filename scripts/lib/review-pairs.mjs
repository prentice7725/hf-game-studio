import {createHash} from 'node:crypto';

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
 const old=JSON.stringify(entries)===JSON.stringify(legacy);
 if(old&&(!plan.execution.evidence?.AC3?.includes('visual')||!plan.execution.evidence?.AC4?.includes('human')))return;
 const needs=[];
 for(const line of entries){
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
