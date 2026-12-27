// A standalone pair supplement is a single restricted slot, never an edit to
// the original contract or to any numbered dispatch receipt.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
const requireValue=(ok,message)=>{if(!ok)throw Object.assign(Error(message),{retryable:false});};
const approvalFile=dir=>path.join(dir,'pair-supplement.json');

export function cardBudget(state,dir,grantId,parent){
 const limit=state.plan.execution.budget?.calls;
 requireValue(!state.board&&!state.campaign&&Number.isSafeInteger(limit)&&limit>0,'STANDALONE_CARD_REQUIRED');
 const names=fs.existsSync(dir)?fs.readdirSync(dir).filter(n=>/^\d+$/.test(n)):[];
 const result={card_limit:limit,card_spent:names.length,card_remaining:Math.max(0,limit-names.length)};
 const file=approvalFile(dir),stat=fs.lstatSync(file,{throwIfNoEntry:false});
 requireValue(!stat||names.length>=limit,'INVALID_CARD_HISTORY');
 if(names.length<limit||!parent||!grantId)return result;
 requireValue(fs.realpathSync(dir)===path.resolve(dir),'UNSAFE_CARD_DIRECTORY');
 const history=[];
 for(let n=1;n<=limit;n++){
  const file=path.join(dir,String(n));
  requireValue(names.includes(String(n))&&fs.lstatSync(file).isFile(),'INVALID_CARD_HISTORY');
  const bytes=fs.readFileSync(file);
  if(!['completed','failed'].includes(JSON.parse(bytes).status))return result;
  history.push(createHash('sha256').update(bytes).digest('hex'));
 }
 const request={version:1,kind:'pair-supplement',task_id:state.task_id,repo:state.repo,
  epoch:state.budget_epoch??state.started_at,base:state.verify.base,verification_id:state.verify.id,
  contract:state.contract,grant:grantId,parent:parent.parent,needs:parent.needs,
  reviewer:parent.reviewer,model:parent.model,previous:limit,extra:1,history};
 const id=digest(request);
 if(!stat)return names.length===limit?{...result,request,id}:result;
 requireValue(stat.isFile()&&stat.nlink===1,'INVALID_SUPPLEMENT_APPROVAL');
 const saved=JSON.parse(fs.readFileSync(file,'utf8'));
 requireValue(saved.by==='user'&&saved.id===digest(saved.request),'INVALID_SUPPLEMENT_APPROVAL');
 if(saved.id!==id)return {...result,conflict:true};
 return {...result,request,id,approval:id,approved_at:saved.at,card_remaining:names.length===limit?1:0};
}

export function approveCardBudget(dir,budget,id){
 requireValue(!budget.conflict&&!budget.approval,'SUPPLEMENT_ALREADY_APPROVED');
 requireValue(budget.request&&budget.card_remaining===0&&id&&id===budget.id&&digest(budget.request)===id,'SUPPLEMENT_BUDGET_MISMATCH');
 const record={request:budget.request,id,by:'user',at:new Date().toISOString()};
 try{
  fs.writeFileSync(approvalFile(dir),JSON.stringify(record),{flag:'wx',mode:0o600});
 }catch(e){
  if(e.code==='EEXIST')throw Error('SUPPLEMENT_ALREADY_APPROVED');
  throw e;
 }
}
