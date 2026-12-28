// Keep O_EXCL compatibility with the old tools. Serialize stale-owner checks
// with a process-bound SQLite lock, so a killed reclaimer cannot strand a guard.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {createRequire} from 'node:module';

const require=createRequire(import.meta.url);
function read(file){
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(!stat?.isFile()||stat.nlink!==1||stat.size>2048)return null;
 try{return fs.readFileSync(file,'utf8');}
 catch(e){if(e.code==='ENOENT')return null;throw e;}
}
function dead(raw){
 let owner;
 try{owner=JSON.parse(raw);}catch{return false;}
 // Older locks were decimal PIDs or local resource slots with {pid,start}.
 const pid=typeof owner==='number'?owner:owner?.pid;
 if(!Number.isSafeInteger(pid)||pid<=0||pid>2147483647)return false;
 if(typeof owner==='object'&&(owner.host!==undefined?owner.host!==os.hostname():!Number.isFinite(owner.start)))return false;
 try{process.kill(pid,0);}catch(e){return e.code==='ESRCH';}
 return false;
}
export function processLock(file){
 const token=JSON.stringify({host:os.hostname(),pid:process.pid,nonce:randomUUID()});
 const create=()=>fs.writeFileSync(file,token,{flag:'wx',mode:0o600});
 try{create();}
 catch(error){
  if(error.code!=='EEXIST'||!dead(read(file)))throw error;
  const guard=path.join(path.dirname(file),'.hfgs-recovery.sqlite');
  const stat=fs.lstatSync(guard,{throwIfNoEntry:false});
  if(stat&&(!stat.isFile()||stat.nlink!==1))throw error;
  const {DatabaseSync}=require('node:sqlite');
  const db=new DatabaseSync(guard,{timeout:1000});
  try{
   db.exec('BEGIN IMMEDIATE');
   if(!dead(read(file)))throw error;
   fs.unlinkSync(file);
   create();
  }finally{db.close();}
 }
 let released=false;
 return ()=>{
  if(released)return;
  released=true;
  if(read(file)===token)fs.unlinkSync(file);
 };
}
