import fs from 'node:fs';
import path from 'node:path';
import {isUtf8} from 'node:buffer';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {isDeepStrictEqual} from 'node:util';

export const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const git=(repo,args,input)=>execFileSync('git',['--no-replace-objects','--literal-pathspecs',...args],
 {cwd:repo,input,stdio:'pipe',windowsHide:true,maxBuffer:128*1024*1024});
const plain=/\.(?:[cm]?[jt]sx?|cs|csproj|sln|gd|tscn|tres|godot|json|jsonl|md|txt|csv|tsv|ya?ml|toml|xml|html|css|py|ps1|sh|rs|cpp|c|h|hpp|ini|cfg|glsl|gdshader|lua|sql)$/i;
function lf(name,bytes){
 if(!plain.test(name)||!isUtf8(bytes)||bytes.includes(0))return null;
 const normalized=bytes.toString('utf8').replace(/\r\n/g,'\n');
 return normalized.includes('\r')?null:Buffer.from(normalized);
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

function safeText(repo,names,commit){
 if(!names.length)return new Set();
 const fields=git(repo,['check-attr',...(commit?['--source='+commit]:[]),'-z','--stdin','text','filter','working-tree-encoding','ident'],
  names.join('\0')+'\0').toString().split('\0');
 const allowed=new Set(names);
 if(fields.length!==names.length*12+1)return new Set();
 for(let i=0;i<fields.length-1;i+=3){
  const [name,key,value]=fields.slice(i,i+3);
  if(key==='text'?!['set','auto','unspecified'].includes(value):!['unset','unspecified'].includes(value))allowed.delete(name);
 }
 return allowed;
}

function validPath(name){
 if(!name||name.split(/[\\/]/).some(p=>!p||p==='.'||p==='..')||/[:\r\n\0]/.test(name))throw Error('INVALID_PUBLICATION_PATH');
}

function original(repo,name,expected){
 validPath(name);
 let file=repo;
 for(const part of name.split('/')){
  file=path.join(file,part);
  if(fs.lstatSync(file).isSymbolicLink())throw Error('UNSAFE_PUBLICATION_PATH');
 }
 const stat=fs.statSync(file);
 if(!stat.isFile())throw Error('INVALID_PUBLICATION_FILE');
 const bytes=fs.readFileSync(file);
 if(sha(bytes)!==expected)throw Error('PUBLICATION_SOURCE_CHANGED');
 return {bytes,stat};
}

// Git's clean representation is additional evidence, never a replacement for the raw hash.
export function gitForms(repo,files){
 const names=Object.keys(files),present=names.filter(n=>files[n]!==null);
 names.forEach(validPath);
 const forms=Object.fromEntries(names.map(n=>[n,null]));
 if(!present.length)return forms;
 const modes=new Map();
 for(const entry of git(repo,['ls-files','--stage','-z','--',...present]).toString().split('\0').filter(Boolean)){
  const tab=entry.indexOf('\t');
  modes.set(entry.slice(tab+1),entry.slice(0,6));
 }
 const allowed=safeText(repo,present);
 const ids=git(repo,['hash-object','--stdin-paths'],present.join('\n')+'\n').toString().trim().split(/\r?\n/);
 if(ids.length!==present.length)throw Error('INVALID_GIT_FORMS');
 for(const [i,name] of present.entries()){
  const {bytes,stat}=original(repo,name,files[name]),id=ids[i];
  const mode=process.platform==='win32'?modes.get(name)??'100644':stat.mode&0o100?'100755':'100644';
  const normalized=allowed.has(name)?lf(name,bytes):null;
  const eol=blob(bytes,id.length)!==id;
  if(eol&&(!normalized||blob(normalized,id.length)!==id))throw Error('UNVERIFIED_GIT_CONVERSION: '+name);
  forms[name]={mode,id,eol};
 }
 return forms;
}

export function assertStaged(repo,verify,commit){
 const files=verify.changed_hashes,names=Object.keys(files);
 const expected=verify.git_forms??gitForms(repo,files);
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
 const allowed=safeText(repo,mismatches.map(m=>m.name),commit);
 return mismatches.every(({name,id,mode})=>{
  if(!allowed.has(name)||mode!=='100644')return false;
  const {bytes}=original(state.repo,name,state.verify.changed_hashes[name]);
  const normalized=lf(name,bytes);
  return normalized&&blob(normalized,id.length)===id;
 });
}
