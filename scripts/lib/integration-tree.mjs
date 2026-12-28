import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {processLock} from './process-lock.mjs';
import {checkLinkedTree} from './git-state.mjs';

// Called under the board/campaign lock. Never remove a leftover tree: even a
// clean index may hide ignored files or an unpublished detached commit.
function recover(repo,tree,git){
 const stat=fs.lstatSync(tree,{throwIfNoEntry:false});
 if(!stat)return;
 if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('INTEGRATION_PATH_UNSAFE');
 if(!fs.readdirSync(tree).length)return; // interrupted before worktree add
 if(!fs.lstatSync(path.join(tree,'.git'),{throwIfNoEntry:false})?.isFile())
  throw Error('INTEGRATION_PATH_UNOWNED: '+tree);
 checkLinkedTree(repo,tree,git);
 if(git(tree,['branch','--show-current']).trim())throw Error('INTEGRATION_NOT_DETACHED');
 const saved=tree+'-preserved-'+randomUUID();
 // Git refuses locked worktrees and updates both links on a successful move.
 git(repo,['worktree','move',tree,saved]);
 console.error('INTEGRATION_TREE_PRESERVED: '+saved);
}

export function withIntegrationTree({repo,dir,state},git,probe,run){
 if(!/^[a-f0-9]{64}$/.test(state.digest))throw Error('INVALID_INTEGRATION_DIGEST');
 const tree=path.join(dir,'integration-'+state.digest);
 const release=processLock(tree+'.lock');
 try{
  recover(repo,tree,git);
  if(!fs.existsSync(tree))fs.mkdirSync(tree,{mode:0o700});
  git(repo,['worktree','add','--detach',...(probe?['--no-checkout']:[]),tree,state.head]);
  try{
   if(state.session)checkLinkedTree(repo,tree,git);
   return run(tree);
  }finally{
   // Only the new scratch checkout allocated by this invocation is disposable.
   git(repo,['worktree','remove','--force',tree]);
  }
 }finally{release();}
}
