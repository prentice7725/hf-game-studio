import fs from 'node:fs';
import path from 'node:path';

// Called only for a path allocated by the scheduler. Check both directions
// before suggesting an exact process-local exception, even when Git refuses it.
export function checkLinkedTree(repo,tree,git){
 const real=fs.realpathSync.native;
 const common=real(git(repo,['rev-parse','--path-format=absolute','--git-common-dir']).trimEnd());
 const root=real(tree),dot=path.join(root,'.git');
 const invalid=()=>{throw Error('WORKTREE_PROJECT_MISMATCH');};
 const read=file=>{
  if(!fs.lstatSync(file).isFile())invalid();
  return fs.readFileSync(file,'utf8').trimEnd();
 };
 if(path.relative(root,path.resolve(tree))||/[\r\n*]/.test(root))invalid();
 const link=read(dot);
 if(!link.startsWith('gitdir: '))invalid();
 const admin=real(path.resolve(root,link.slice(8)));
 if(path.dirname(admin)!==path.join(common,'worktrees')||
    real(path.resolve(admin,read(path.join(admin,'commondir'))))!==common||
    real(path.resolve(admin,read(path.join(admin,'gitdir'))))!==dot)invalid();
 try{
  const [top,shared]=git(root,['rev-parse','--path-format=absolute','--show-toplevel','--git-common-dir']).trimEnd().split(/\r?\n/);
  if(real(top)!==root||real(shared)!==common)invalid();
 }catch(e){
  if(!/dubious ownership|unsafe repository/i.test(e.message))throw e;
  throw Error('WORKTREE_OWNERSHIP: process-only safe.directory='+root.split(path.sep).join('/'));
 }
}

// A snapshot is valid only at the call site. Re-read it across checks, hooks,
// publication, and any other operation that may change HEAD or the checkout.
const validHead=oid=>/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(oid??'');

export function worktreeStatus(repo,git){
 const records=git(repo,['status','--porcelain=v2','--branch','--no-ahead-behind','--no-renames','-uall','-z']).split('\0');
 let head,branch,tracked=false;
 const untracked=[];
 for(const record of records){
  if(!record)continue;
  if(record.startsWith('# branch.oid '))head=record.slice(13);
  else if(record.startsWith('# branch.head '))branch=record.slice(14);
  else if(record.startsWith('? '))untracked.push(record.slice(2));
  else if(!record.startsWith('# '))tracked=true;
 }
 if(!validHead(head)||!branch)throw Error('INVALID_WORKTREE_STATUS');
 return {head,branch:branch==='(detached)'?null:'refs/heads/'+branch,tracked,untracked,dirty:tracked||untracked.length>0};
}

export function checkoutInfo(repo,git){
 const parts=git(repo,['rev-parse','--show-toplevel','--absolute-git-dir','--git-common-dir','HEAD']).trimEnd().split(/\r?\n/);
 if(parts.length!==4||!parts.every(Boolean)||!validHead(parts[3]))throw Error('INVALID_CHECKOUT');
 const [top,gitDir,common,head]=parts;
 return {top,gitDir,common,head};
}
