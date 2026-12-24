// Interactive seats only. Neither a host override nor a board grants persistence.
import fs from 'node:fs';
import path from 'node:path';
import {assertDirector,assertLocalDirector,hostModel,resolveHost} from './host.mjs';
import {contractHash,fileHash} from './execution.mjs';

export const boardFile=dir=>path.join(dir,'wave-board.json');
export function actor(env){
 const {host,source}=resolveHost({env:{...env,HFGS_HOST:undefined}});
 const id=host==='claude'?env.CLAUDE_CODE_SESSION_ID:env.CODEX_THREAD_ID;
 if(source!=='detected'||!['codex','claude'].includes(host)||resolveHost({env}).host!==host||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id??''))throw Error('BOARD_SESSION_REQUIRED');
 const model=hostModel(host,env);
 assertLocalDirector(model,host,env);
 return {host,model:assertDirector(model,host).base,session:contractHash([host,id.toLowerCase()])};
}
export function readBoard(dir){
 const file=boardFile(dir);
 if(!fs.existsSync(file))return null;
 const state=JSON.parse(fs.readFileSync(file,'utf8'));
 if(contractHash(state.plan)!==state.digest)throw Error('BOARD_PLAN_CHANGED');
 return state;
}
export function boardMember(board,who){
 const member=board.members.find(m=>m.session===who.session);
 if(member&&(member.host!==who.host||member.model!==who.model))throw Error('BOARD_MODEL_CHANGED');
 return member;
}
export function checkInputs(board,job){
 const changed=board.plan.context.some(c=>fileHash(path.join(board.plan.repo,c.name))!==c.hash);
 if(changed||contractHash(JSON.parse(fs.readFileSync(job.card,'utf8')))!==job.input)
  throw Error('BOARD_REAPPROVAL_REQUIRED');
}
export function boardStart(board,key,{repo,env,input,host}){
 const job=board.plan.jobs.find(j=>j.id===input.task_id);
 const member=boardMember(board,actor(env));
 if(!job||board.plan.project!==key||member?.role!==job.role||job.host!==host||
    job.repo!==path.resolve(repo)||job.input!==contractHash(input)||board.updates[job.id]?.status!=='ASSIGNED')
  throw Error('BOARD_NOT_ASSIGNED');
 checkInputs(board,job);
 return {project:key,digest:board.digest,role:job.role,base:board.plan.base};
}
export function access(board,state,env,integration=false){
 const binding=state.board,job=board?.plan.jobs.find(j=>j.id===state.task_id);
 if(!job||binding?.digest!==board.digest||binding.project!==board.plan.project||binding.role!==job.role||
    state.repo!==job.repo||state.host!==job.host||state.contract?.input_sha256!==job.input||
    state.contract?.plan_sha256!==job.contract||state.head!==board.plan.base)
  throw Error('BOARD_BINDING_CHANGED');
 const member=boardMember(board,actor(env));
 const update=board.updates[job.id];
 if(integration){
  if(member?.role!=='director'||update?.status!=='REPORTED'||update.verification!==state.verify?.id)
   throw Error('BOARD_REPORT_REQUIRED');
 }else if(member?.role!==job.role||update?.status!=='ASSIGNED')throw Error('BOARD_NOT_ASSIGNED');
 checkInputs(board,job);
}
