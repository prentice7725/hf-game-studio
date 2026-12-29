// Stage every byte before touching the main tree. The journal also lets the
// same verified wave resume after a process exit between publishing and saving.
import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {safePath} from './delegation.mjs';
import {processLock} from './process-lock.mjs';

const digest=s=>createHash('sha256').update(s).digest('hex');
function fingerprint(file){
 const stat=fs.lstatSync(file,{throwIfNoEntry:false});
 if(!stat)return null;
 if(!stat.isFile())throw Error('LAND_UNSAFE_PATH: '+file);
 return digest(fs.readFileSync(file));
}
function replace(src,dst){
 if(!src){fs.unlinkSync(dst);return;}
 fs.mkdirSync(path.dirname(dst),{recursive:true});
 const tmp=dst+'.'+randomUUID()+'.tmp';
 try{
  fs.copyFileSync(src,tmp,fs.constants.COPYFILE_EXCL);
  fs.renameSync(tmp,dst);
 }finally{fs.rmSync(tmp,{force:true});}
}

export function withLanding(home,root,run){
 const dir=path.join(home,'land-v1',digest(root));
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const release=processLock(path.join(dir,'lock'));
 try{return run(dir);}finally{release();}
}

export function prepareLanding(dir,root,head,tasks,git){
 const file=path.join(dir,'pending.json');
 const id=digest(JSON.stringify([head,tasks.map(t=>[t.id,t.state.verify.id,t.files])]));
 const prior=fs.existsSync(file)?JSON.parse(fs.readFileSync(file,'utf8')):null;
 if(prior&&prior.id!==id)throw Error('LAND_RECOVERY_PENDING: '+file);
 const staged=new Set(git(root,['diff','--cached','--name-only','--no-renames','-z','HEAD','--']).split('\0'));
 const entries=new Map();
 for(const t of tasks){
  const previous=t.state.land?.repo===root?t.state.land.files:{};
  for(const name of new Set([...Object.keys(t.files),...Object.keys(previous)])){
   if(!safePath(root,name)||!safePath(t.dir,name)||entries.has(name))throw Error('LAND_UNSAFE_PATH: '+name);
   if(staged.has(name))throw Error('LAND_CONFLICT: staged '+name);
   const dst=path.join(root,name),before=fingerprint(dst);
   const reset=!Object.hasOwn(t.files,name);
   const after=reset?null:t.files[name];
   const saved=prior?.entries.find(e=>e.name===name);
   const resumed=saved&&saved.after===before;
   if(prior&&(!saved||!resumed&&saved.before!==before))throw Error('LAND_CONFLICT: '+name);
   entries.set(name,{name,dst,before,after,reset,src:path.join(t.dir,name),resumed});
  }
 }
 return {entries,apply(save){
  const temp=fs.mkdtempSync(path.join(dir,'stage-'));
  const applied=[];
  let preserve=false;
  try{
   let i=0;
   for(const e of entries.values()){
    const prefix=path.join(temp,String(i++));
    if(e.reset){
     const index=git(root,['--literal-pathspecs','ls-files','--',e.name]);
     if(index){
      const out=prefix+'-base/';
      git(root,['--literal-pathspecs','checkout-index','--prefix='+out.replaceAll('\\','/'),'--',e.name]);
      e.stage=path.join(out,e.name);
      e.after=fingerprint(e.stage);
     }
    }else if(e.after!==null){
     e.stage=prefix+'.new';
     fs.cpSync(e.src,e.stage,{errorOnExist:true,force:false});
     if(fingerprint(e.stage)!==e.after)throw Error('LAND_STALE: '+e.name);
    }
    if(e.before!==null){
     e.backup=prefix+'.old';
     fs.copyFileSync(e.dst,e.backup);
     if(fingerprint(e.backup)!==e.before)throw Error('LAND_CONFLICT: '+e.name);
    }
   }
   if(!prior){
    const rows=[...entries.values()].map(({name,before,after})=>({name,before,after}));
    const journal=path.join(temp,'manifest');
    fs.writeFileSync(journal,JSON.stringify({id,entries:rows,stage:path.basename(temp)}));
    fs.renameSync(journal,file);
   }
   try{
    for(const e of entries.values()){
     if(!safePath(root,e.name)||fingerprint(e.dst)!==e.before)throw Error('LAND_CONFLICT: '+e.name);
     if(e.before===e.after)continue;
     replace(e.stage,e.dst);
     applied.push(e);
    }
    save();
   }catch(error){
    for(const e of applied.reverse()){
     try{
      if(!safePath(root,e.name)||fingerprint(e.dst)!==e.after)throw Error('changed');
      replace(e.backup,e.dst);
     }catch{preserve=true;}
    }
    if(preserve)throw Error('LAND_RECOVERY_REQUIRED: '+temp,{cause:error});
    if(!prior)fs.unlinkSync(file);
    throw error;
   }
   fs.unlinkSync(file);
   if(prior&&/^stage-[a-zA-Z0-9]{6}$/.test(prior.stage)){
    const previous=path.join(dir,prior.stage);
    if(fs.lstatSync(previous,{throwIfNoEntry:false})?.isDirectory())fs.rmSync(previous,{recursive:true,force:true});
   }
  }finally{if(!preserve)fs.rmSync(temp,{force:true,recursive:true});}
 }};
}
