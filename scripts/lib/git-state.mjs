import {execFileSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

// Keep historical task keys byte-for-byte stable across linked worktrees.
export function ownerKey(repo){
 const root=path.resolve(repo);
 let identity=root;
 try{
  const git=path.join(root,'.git');
  if(fs.statSync(git).isDirectory())identity=fs.realpathSync.native(git);
  else identity=fs.realpathSync.native(execFileSync('git',['-C',root,'rev-parse','--path-format=absolute','--git-common-dir'],
   {encoding:'utf8',stdio:'pipe',windowsHide:true}).trimEnd());
 }catch{/* Non-Git projects use the absolute directory. */}
 return crypto.createHash('sha256').update(JSON.stringify(identity)).digest('hex');
}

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

// Compare Git's visible paths with the project ignore rules alone. Never add
// locally excluded names or bytes to the review payload or task file.
export function localExcludesDigest(repo,git,untracked,{legacy=false}={}){
 const visible=new Set(untracked),hidden=[];
 const entries=git(repo,['ls-files','-v','-z','--cached','--others','--exclude-per-directory=.gitignore']);
 for(const entry of entries.split('\0')){
  if(/^[a-zS] /.test(entry))throw Error('GIT_INDEX_VISIBILITY: git ls-files -v에서 skip-worktree 또는 assume-unchanged 설정 확인 필요');
  if(!entry.startsWith('? '))continue;
  const name=entry.slice(2);
  if(visible.has(name))continue;
  if(!legacy&&(name==='.claude/settings.local.json'||path.posix.basename(name)==='.DS_Store')&&
     fs.lstatSync(path.join(repo,name),{throwIfNoEntry:false})?.isFile())continue;
  hidden.push(name);
 }
 if(!hidden.length)return null;
 const digest=crypto.createHash('sha256'),buffer=Buffer.allocUnsafe(65536);
 try{
  for(const name of hidden.sort()){
   const file=path.join(repo,name),stat=fs.lstatSync(file);
   const content=crypto.createHash('sha256');
   if(stat.isSymbolicLink())content.update(fs.readlinkSync(file,{encoding:'buffer'}));
   else if(stat.isFile()){
    const fd=fs.openSync(file,'r');
    try{
     let n;
     while((n=fs.readSync(fd,buffer,0,buffer.length,null))>0)content.update(buffer.subarray(0,n));
    }finally{fs.closeSync(fd);}
   }else throw Error('Unsupported entry');
   digest.update(JSON.stringify([name,stat.mode,content.digest('hex')]));
  }
 }catch{throw Error('LOCAL_EXCLUDES_UNREADABLE: 로컬 제외 파일을 확인할 수 없습니다');}
 return digest.digest('hex');
}

export function checkoutInfo(repo,git){
 const parts=git(repo,['rev-parse','--show-toplevel','--absolute-git-dir','--git-common-dir','HEAD']).trimEnd().split(/\r?\n/);
 if(parts.length!==4||!parts.every(Boolean)||!validHead(parts[3]))throw Error('INVALID_CHECKOUT');
 const [top,gitDir,common,head]=parts;
 return {top,gitDir,common,head};
}
