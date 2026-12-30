import fs from 'node:fs';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {hostname} from 'node:os';

function folder(home,repo){
 const key=createHash('sha256').update(fs.realpathSync.native(repo)).digest('hex');
 return path.join(home,'active-checks-v1',key);
}

// Do not persist commands, arguments, output or credentials. Tracking must never
// turn a successful check into a failure, even when the home is read-only.
export function trackCheck(repo,activity,index,total,timeout,run){
 if(!activity)return run();
 let file;
 try{
  const {home,task_id,phase}=activity;
  const dir=folder(home,repo);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const name=path.join(dir,randomUUID()+'.json');
  fs.writeFileSync(name,JSON.stringify({task_id,phase,index,total,timeout,start:Date.now(),pid:process.pid,host:hostname()}),
   {flag:'wx',mode:0o600});
  file=name;
 }catch{}
 try{return run();}
 finally{if(file)try{fs.unlinkSync(file);}catch{}}
}

export function activeChecks(home,repo,now){
 const rows=[];
 if(!fs.existsSync(repo))return rows;
 const dir=folder(home,repo);
 if(!fs.existsSync(dir))return rows;
 for(const name of fs.readdirSync(dir)){
  if(!/^[0-9a-f-]{36}\.json$/.test(name))continue;
  try{
   const {task_id,phase,index,total,timeout,start,pid,host}=JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
   if(host!==hostname()||!Number.isSafeInteger(pid)||pid<=0||!Number.isSafeInteger(timeout)||
      !Number.isSafeInteger(start)||start>now||now-start>timeout+5000)continue;
   process.kill(pid,0);
   rows.push({task_id,phase,index,total,started_at:new Date(start).toISOString(),elapsed_ms:now-start});
  }catch{} // A completed or killed check is no longer live.
 }
 return rows;
}
