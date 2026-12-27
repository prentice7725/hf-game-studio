import fs from 'node:fs';
import {createHash} from 'node:crypto';

const categories=['HUMAN_CONFIRMATION','IDENTITY_CHECK','EVIDENCE_MISSING','TECHNICAL_DEFECT','ADVISORY','UNKNOWN'];
export const blockerSchema={type:'object',additionalProperties:false,
 properties:{criterion:{type:'string'},category:{type:'string',enum:categories},pair:{type:'integer',minimum:0,maximum:999},description:{type:'string'}},
 required:['criterion','category','pair','description']};
export const reviewRules='Use one structured blocking_criteria entry per unmet AC. criterion is its exact AC id. pair is 0 except EVIDENCE_MISSING for a missing comparison (use its positive pair number). Use HUMAN_CONFIRMATION for local user decisions only, IDENTITY_CHECK for local approval file checks, EVIDENCE_MISSING for missing proof, UNKNOWN for ambiguity. Report technical defects independently with TECHNICAL_DEFECT and redo. User conversations stay local. Do not request them or adjudicate personal preferences. Local approval does not prove technical correctness. Put advisory suggestions in minor or nit findings. Write description in Korean.';
const text=s=>typeof s==='string'&&!!s.trim();
export function validBlocker(b){
 return b&&typeof b==='object'&&!Array.isArray(b)&&Object.keys(b).length===4&&
  blockerSchema.required.every(k=>Object.hasOwn(b,k))&&typeof b.criterion==='string'&&/^AC\d+$/.test(b.criterion)&&
  categories.includes(b.category)&&text(b.description)&&Number.isSafeInteger(b.pair)&&b.pair>=0&&b.pair<=999&&
  (!b.pair||b.category==='EVIDENCE_MISSING');
}

// Derived from the signed-off plan, never from model prose. Several authorities
// may be necessary for one AC; an approval cannot replace an automatic check.
export function authorities(plan){
 const {evidence={},approvals={}}=plan.execution;
 const ids=new Set([...(plan.success_criteria??[]).map(c=>c.split(':',1)[0]),...Object.keys(evidence),...Object.keys(plan.acceptance_map??{})]);
 return [...ids].map(ac=>({ac,checks:!!plan.acceptance_map?.[ac]?.length,
  observations:(evidence[ac]??[]).filter(t=>t!=='human'),human:!!evidence[ac]?.includes('human'),
  identity:!!approvals[ac],technical_review:plan.execution.review}));
}
export const confirmedByUser=(c,id)=>c?.status==='confirmed'&&c.by==='user'&&text(c.note)&&
 (c.verification_id===undefined||c.verification_id===id);

export function localGates(state,records=[],review,approvals={}){
 const id=state.verify.id,rows=[];
 for(const [ac,types] of Object.entries(state.plan.execution.evidence??{}))for(const type of types){
  const items=records.filter(r=>r.verification_id===id&&r.ac===ac&&r.type===type);
  const item=items[0],human=type==='human',target=human&&state.plan.execution.approvals?.[ac];
  const c=human&&id&&review?.verification_id===id?review.confirmations?.[ac]:undefined;
  const approval=target&&approvals[ac]?.id;
  let status='missing';
  if(items.some(r=>r.decision==='rejected')||c?.status==='rejected')status='rejected';
  else if(items.length>1)status='conflict';
  else if(human){
   const direct=confirmedByUser(c,id)||item?.decision==='confirmed'&&item.by==='user'&&text(item.observation);
   // A stale observation cannot reactivate a revoked project approval.
   if(target?approval:direct)status='confirmed';
  }else if(item?.decision==='confirmed'){
   try{
    status=item.by==='lead'&&fs.lstatSync(item.file).isFile()&&
     createHash('sha256').update(fs.readFileSync(item.file)).digest('hex')===item.sha256?'confirmed':'changed';
   }catch{status='changed';}
  }
  rows.push({ac,type,status,...(approval?{approval}:{}),...(target?{identity:true}:{}),
   ...(type==='visual'&&status==='confirmed'?{sha256:item.sha256}:{})});
 }
 return rows;
}

export function structuredDecision(review,plan,validVisual){
 const entries=review.blocking_criteria;
 if(!Array.isArray(entries)||!entries.some(e=>typeof e!=='string'))return;
 if(review.verdict!=='decision'||!entries.every(validBlocker)||new Set(entries.map(b=>[b.criterion,b.category,b.pair].join(':'))).size!==entries.length)return 'REVIEW_REJECTED';
 const rules=authorities(plan);
 let hold=null;
 for(const b of entries){
  const ac=b.criterion,rule=rules.find(r=>r.ac===ac);
  if(!rule||b.category==='TECHNICAL_DEFECT')return 'REVIEW_REJECTED';
  switch(b.category){
   case 'HUMAN_CONFIRMATION':
    if(rule.human)break; // localGates still requires a current user decision.
    if(!rule.observations.includes('visual'))return 'REVIEW_REJECTED';
    if(review.confirmations?.[ac]?.status==='rejected')return 'REVIEW_REJECTED';
    if(!confirmedByUser(review.confirmations?.[ac],review.verification_id)||
       !validVisual(ac))hold='USER_CONFIRMATION_REQUIRED';
    break;
   case 'IDENTITY_CHECK':
    if(!rule.identity)return 'REVIEW_REJECTED';
    break;
   case 'EVIDENCE_MISSING':hold='REVIEW_EVIDENCE_MISSING';break;
   default:hold='REVIEW_CLARIFICATION_REQUIRED';
  }
 }
 return hold??'RESOLVED';
}
