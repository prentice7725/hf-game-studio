// M20. Shared package content, isolated build outputs and immutable intermediate
// captures. Project identity comes from Git's common directory, never a label.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';

const sha=data=>createHash('sha256').update(data).digest('hex');
export const generation=t=>sha(JSON.stringify([t.task_id,t.started_at,t.head]));
export function layout(home,key,t,scoped=false){
 if(!/^[a-f0-9]{64}$/.test(key)||!/^[\w-]{1,80}$/.test(t.task_id)||!Number.isFinite(Date.parse(t.started_at)))throw Error('UNKNOWN_TASK');
 const scratch='scratch-v1/'+t.task_id+(scoped?'/projects/'+key:'');
 const root=path.join(home,scratch);
 const build=path.join(root,'build',generation(t));
 const env={
  NUGET_PACKAGES:path.join(home,'packages-v1',key,'nuget'),
  HFGS_BUILD_DIR:build,HFGS_SIMULATION_DIR:path.join(root,'simulation'),
  HFGS_CAPTURE_ROOT:path.join(home,'captures-v1',key,generation(t))
 };
 for(const dest of Object.values(env)){
  let dir=dest;
  while(dir!==path.dirname(dir)){
   const st=fs.lstatSync(dir,{throwIfNoEntry:false});
   if(st&&(!st.isDirectory()||st.isSymbolicLink()))throw Error('UNSAFE_LINK');
   if(dir===home)break;
   dir=path.dirname(dir);
  }
 }
 return {task_id:t.task_id,scratch,env};
}

// Publish by content address. Never remove the input, replace a different
// object, or grant cleanup rights to an approval/evidence folder.
export function storeIntermediate(ctx,paths,kind,source,safe){
 if(!['simulation','capture'].includes(kind))throw Error('INVALID_KIND');
 const st=fs.lstatSync(source);
 if(!st.isFile()||st.size>256*2**20||!st.size)throw Error('INVALID_INPUT');
 const bytes=fs.readFileSync(source),digest=sha(bytes),csv=kind==='simulation';
 if(bytes.length!==st.size||fs.statSync(source).mtimeMs!==st.mtimeMs)throw Error('FILE_CHANGED');
 if(csv?!/\.csv$/i.test(source)||bytes.includes(0):!bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')))throw Error('INVALID_INPUT');
 const data=csv?gzipSync(bytes,{level:1}):bytes;
 const name=paths.scratch+'/'+kind+'/'+digest+(csv?'.csv.gz':'.png');
 const dest=safe(ctx.home,name);
 fs.mkdirSync(path.dirname(dest),{recursive:true,mode:0o700});
 const verify=()=>{
  const stored=fs.readFileSync(safe(ctx.home,name));
  if(sha(csv?gunzipSync(stored,{maxOutputLength:bytes.length}):stored)!==digest)throw Error('ARCHIVE_FAILED');
  return stored.length;
 };
 let reused=true;
 if(!fs.existsSync(dest)){
  const tmp=dest+'.'+randomUUID()+'.tmp';
  fs.writeFileSync(tmp,data,{flag:'wx',mode:0o600});
  try{
   try{fs.copyFileSync(tmp,safe(ctx.home,name),fs.constants.COPYFILE_EXCL);reused=false;}
   catch(e){if(e.code!=='EEXIST')throw e;}
  }finally{fs.unlinkSync(tmp);}
 }
 const result={name,sha256:digest,bytes:bytes.length,stored_bytes:verify(),reused};
 if(csv){
  let lines=bytes.at(-1)===10?0:1;
  for(const b of bytes)if(b===10)lines++;
  result.physical_lines=lines;
 }
 return result;
}
