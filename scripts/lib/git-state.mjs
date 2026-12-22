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
