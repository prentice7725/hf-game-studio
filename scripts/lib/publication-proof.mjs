import fs from 'node:fs';
import path from 'node:path';
import {isUtf8} from 'node:buffer';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';

export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(repo,args,input)=>execFileSync('git',['--no-replace-objects','--literal-pathspecs',...args],
 {cwd:repo,input,stdio:'pipe',windowsHide:true,maxBuffer:128*1024*1024});
function lf(bytes){
 if(!isUtf8(bytes)||bytes.includes(0))return null;
 const normalized=bytes.toString('utf8').replace(/\r\n/g,'\n');
 return Buffer.from(normalized);
}
const blob=(bytes,length)=>createHash(length===64?'sha256':'sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');

export function blobHashes(repo,objects){
 const ids=[...new Set([...objects.values()].filter(Boolean).map(o=>o.id))];
 const hashes=new Map();
 if(!ids.length)return hashes;
 let data;
 try{data=git(repo,['cat-file','--batch'],ids.join('\n')+'\n');}
 catch(err){
  if(err.code!=='ENOBUFS')throw err;
  for(const id of ids)hashes.set(id,sha(git(repo,['cat-file','blob',id])));
  return hashes;
 }
 let at=0;
 for(const id of ids){
  const end=data.indexOf(10,at);
  const [key,type,size]=data.toString('ascii',at,end).split(' ');
  if(end<0||key!==id||type!=='blob'||!/^\d+$/.test(size))throw Error('INVALID_GIT_BLOB');
  at=end+1+Number(size);
  if(data[at]!==10)throw Error('TRUNCATED_GIT_BLOB');
  hashes.set(id,sha(data.subarray(end+1,at)));
  at++;
 }
 return hashes;
}

function attributes(repo,names,commit){
 if(!names.length)return {allowed:new Set(),lfs:new Set()};
 const fields=git(repo,['check-attr',...(commit?['--source='+commit]:[]),'-z','--stdin','text','filter','working-tree-encoding','ident'],
  names.join('\0')+'\0').toString().split('\0');
 const allowed=new Set(names),lfs=new Set();
 if(fields.length!==names.length*12+1)throw Error('INVALID_GIT_ATTRIBUTES');
 for(let i=0;i<fields.length-1;i+=3){
  const [name,key,value]=fields.slice(i,i+3);
  if(key==='filter'&&value==='lfs')lfs.add(name);
  if(key==='text'?!['set','auto','unspecified'].includes(value):!['unset','unspecified'].includes(value))allowed.delete(name);
 }
 return {allowed,lfs};
}

function validPath(name){
 if(!name||name.split(/[\\/]/).some(p=>!p||p==='.'||p==='..')||/[:\r\n\0]/.test(name))throw Error('INVALID_PUBLICATION_PATH');
}

function source(repo,name){
 validPath(name);
 let file=repo;
 const target=path.join(repo,name);
 for(const part of name.split('/')){
  file=path.join(file,part);
  if(file!==target&&fs.lstatSync(file).isSymbolicLink())throw Error('UNSAFE_PUBLICATION_PATH');
 }
 const stat=fs.lstatSync(file);
 if(!stat.isFile()&&!stat.isSymbolicLink())throw Error('INVALID_PUBLICATION_FILE');
 return {file,stat};
}
function original(repo,name,expected){
 const {file,stat}=source(repo,name);
 const bytes=stat.isSymbolicLink()?fs.readlinkSync(file,{encoding:'buffer'}):fs.readFileSync(file);
 if(sha(bytes)!==expected)throw Error('PUBLICATION_SOURCE_CHANGED');
 return {bytes,stat};
}

// Git's clean representation is additional evidence, never a replacement for the raw hash.
const unknown=reason=>({unverified:true,reason});
// Bind the complete canonical v1 pointer to the verified bytes.
export function matchesLfsPointer(id,digest,size){
 const pointer=Buffer.from('version https://git-lfs.github.com/spec/v1\noid sha256:'+digest+'\nsize '+size+'\n');
 return blob(pointer,id.length)===id;
}

export function fileModes(repo,files){
 const names=Object.keys(files),present=names.filter(name=>files[name]!==null);
 if(!present.length)return Object.fromEntries(names.map(name=>[name,null]));
 const fileMode=git(repo,['config','--type=bool','--default=true','core.fileMode']).toString().trim()==='true';
 const modes=new Map();
 if(!fileMode){
  const wanted=new Set(present);
  const paths=present.join(' ').length<12000?present:[];
  for(const entry of git(repo,['ls-files','--stage','-z','--',...paths]).toString().split('\0').filter(Boolean)){
   const tab=entry.indexOf('\t'),name=entry.slice(tab+1);
   if(!wanted.has(name))continue;
   if(!entry.slice(0,tab).endsWith(' 0'))throw Error('PUBLICATION_INDEX_CONFLICT');
   modes.set(name,entry.slice(0,6));
  }
 }
 return Object.fromEntries(names.map(name=>{
  if(files[name]===null)return [name,null];
  const {stat}=source(repo,name);
  const executable=fileMode?Boolean(stat.mode&0o100):modes.get(name)==='100755';
  return [name,stat.isSymbolicLink()?'120000':executable?'100755':'100644'];
 }));
}

function inspectForms(repo,present,files,forms){
 const modes=fileModes(repo,Object.fromEntries(present.map(name=>[name,files[name]])));
 const length=git(repo,['rev-parse','--show-object-format']).toString().trim()==='sha256'?64:40;
 const regular=[];
 for(const name of present){
  if(source(repo,name).stat.isSymbolicLink()){
   const {bytes}=original(repo,name,files[name]);
   forms[name]={mode:'120000',id:blob(bytes,length),eol:false};
  }else regular.push(name);
 }
 if(!regular.length)return;
 const {allowed,lfs}=attributes(repo,regular);
 const ids=git(repo,['hash-object','--stdin-paths'],regular.join('\n')+'\n').toString().trim().split(/\r?\n/);
 if(ids.length!==regular.length)throw Error('INVALID_GIT_FORMS');
 for(const [i,name] of regular.entries()){
  const {bytes,stat}=original(repo,name,files[name]),id=ids[i];
  if(stat.isSymbolicLink()||id.length!==length||!/^[a-f0-9]+$/.test(id))throw Error('INVALID_GIT_FORMS');
  const mode=modes[name];
  if(lfs.has(name)&&bytes.length){
   forms[name]=matchesLfsPointer(id,files[name],bytes.length)?{mode,id,eol:false,lfs:true,size:bytes.length}:unknown('LFS_POINTER_MISMATCH');
  }else if(blob(bytes,length)===id)forms[name]={mode,id,eol:false};
  else{
   const normalized=allowed.has(name)&&lf(bytes);
   forms[name]=normalized&&blob(normalized,length)===id?{mode,id,eol:true}:unknown('UNVERIFIED_GIT_CONVERSION');
  }
 }
}

export function gitForms(repo,files){
 const names=Object.keys(files),forms=Object.fromEntries(names.map(n=>[n,null]));
 // Isolate failures without copying filter stderr or local paths into receipts.
 function inspect(batch){
  if(!batch.length)return;
  try{inspectForms(repo,batch,files,forms);}
  catch(error){
   if(batch.length===1){
    forms[batch[0]]=unknown(/^[A-Z_]+$/.test(error.message)?error.message:'GIT_FORM_FAILED');
    return;
   }
   const mid=Math.floor(batch.length/2);
   inspect(batch.slice(0,mid));inspect(batch.slice(mid));
  }
 }
 inspect(names.filter(n=>files[n]!==null));
 return forms;
}

export function assertVerifiedForms(forms={}){
 for(const [name,form] of Object.entries(forms)){
  if(form?.unverified)throw Error('GIT_FORM_UNVERIFIED: '+name+' ('+form.reason+')');
 }
}

export function assertStaged(repo,verify,commit){
 const files=verify.changed_hashes,names=Object.keys(files);
 const expected=verify.git_forms??gitForms(repo,files);
 assertVerifiedForms(expected);
 const args=commit?['ls-tree','-z',commit]:['ls-files','--stage','-z'];
 const entries=new Map();
 for(const row of git(repo,[...args,'--',...names]).toString().split('\0').filter(Boolean)){
  const tab=row.indexOf('\t'),[mode,b,c]=row.slice(0,tab).split(' ');
  if(commit?b!=='blob':c!=='0')throw Error('PUBLICATION_INDEX_CONFLICT');
  entries.set(row.slice(tab+1),{mode,id:commit?c:b});
 }
 for(const name of names){
  const want=expected[name],got=entries.get(name);
  if(files[name]===null?got||want!==null:!want||!isDeepStrictEqual(got,{mode:want.mode,id:want.id}))
   throw Error('PUBLICATION_OBJECT_CHANGED: '+name);
 }
}

// The only legacy exception is direct, exact-scope publication of the verified tree.
export function legacyEol(repo,state,commit,mismatches,gitRead){
 const names=Object.keys(state.verify.changed_hashes);
 if(gitRead('rev-list','--parents','-1',commit).toString().trim()!==commit+' '+state.verify.base)return false;
 const changed=gitRead('diff','--name-only','-z','--no-renames',state.verify.base,commit,'--').toString().split('\0').filter(Boolean);
 if(!isDeepStrictEqual(names.sort(),changed.sort()))return false;
 const {allowed}=attributes(repo,mismatches.map(m=>m.name),commit);
 return mismatches.every(({name,id,mode})=>{
  if(!allowed.has(name)||mode!=='100644')return false;
  const {bytes,stat}=original(state.repo,name,state.verify.changed_hashes[name]);
  const normalized=stat.isFile()&&lf(bytes);
  return normalized&&blob(normalized,id.length)===id;
 });
}
