import {access,boardFile,boardStart,readBoard} from './board-access.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {authority} from './delegation.mjs';
import {requireMode} from './persistent-host.mjs';

export function projectDir(home,key){
 if(!/^[a-f0-9]{64}$/.test(key))throw Error('INVALID_STUDIO_KEY');
 return path.join(home,'sessions-v1',key);
}

// Git worktrees share a common directory even when opened in different tabs.
export function locate(repo,home,git,hash){
 const [top,common]=git(repo,['rev-parse','--path-format=absolute','--show-toplevel','--git-common-dir']).trimEnd().split(/\r?\n/);
 const key=hash(fs.realpathSync.native(common));
 return {key,dir:projectDir(home,key),root:fs.realpathSync.native(top)};
}
export function guardIndependent(repo,home,git,hash,start){
 if(!fs.existsSync(path.join(home,'sessions-v1')))return;
 const {dir,key}=locate(repo,home,git,hash);
 if(fs.existsSync(path.join(dir,'state.json')))throw Error('ACTIVE_MULTI_SESSION_STUDIO');
 if(fs.existsSync(boardFile(dir))){
  if(!start)throw Error('ACTIVE_WAVE_BOARD');
  return boardStart(readBoard(dir),key,{repo,...start});
 }
}

// Role ownership is durable across calls but revocable on handoff. The
// campaign digest (hence the call ledger) never changes when a seat changes.
export function checkSession(state,home,env,{working=false,integration=false}={}){
 if(state?.board)return access(readBoard(projectDir(home,state.board.project)),state,env,integration);
 const binding=state?.campaign;
 if(!binding?.session)return;
 const thread=requireMode(env);
 const dir=projectDir(home,binding.session);
 const board=JSON.parse(fs.readFileSync(path.join(dir,'state.json'),'utf8'));
 const job=board.jobs.find(j=>j.id===state.task_id);
 if(board.digest!==binding.digest||!job||job.status==='DONE'||job.path!==state.repo||
    (working&&!['RUNNING','NEEDS_USER'].includes(job.status))||
    board.assignments[job.id]!==binding.role||
    job.binding.role!==binding.role||job.binding.calls!==binding.calls||
    board.members.find(m=>m.role===binding.role)?.thread!==thread)
  throw Error('SESSION_NOT_ASSIGNED');
 if(binding.grant!==board.delegation?.id||binding.grant!==job.binding.grant)throw Error('DELEGATION_BINDING_CHANGED');
 const policy=authority(dir,board,job.id);
 if(policy&&Object.hasOwn(board.delegation.held,job.id))throw Error('DELEGATION_APPROVAL_REQUIRED');
 return {board,job,policy};
}
