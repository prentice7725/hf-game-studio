// CLI boundary only. Never hold the session lock while running maintenance.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';

export function maintain(repo=process.cwd(),milestone=false){
 const home=path.resolve(process.env.HFGS_HOME??path.join(os.homedir(),'.hf-game-studio'));
 if(!fs.existsSync(path.join(home,'storage-v1')))return;
 try{
  const script=fileURLToPath(new URL('../storage.mjs',import.meta.url));
  const args=[script,'auto',...(milestone?['--milestone']:[])];
  const output=spawnSync(process.execPath,args,{cwd:repo,windowsHide:true,encoding:'utf8',
   env:{...process.env,HFGS_HOME:home},maxBuffer:16*1024*1024});
  if(output.status!==0)throw Error('STORAGE_CHECK_FAILED');
  const result=JSON.parse(output.stdout);
  if(result.status==='DONE'&&(result.level!=='NORMAL'||result.processed.length))
   console.error('[storage] '+result.level+' '+(result.total_bytes/2**30).toFixed(2)+' GiB, '+result.processed.length+' processed. See storage.mjs status.');
  const usage=result.project_usage;
  if(usage&&(usage.over_limit||usage.bytes_per_day>=2**30))
   console.error('[storage] project '+(usage.bytes/2**30).toFixed(2)+' GiB / '+(usage.limit_bytes/2**30)+' GiB'+
    (usage.bytes_per_day===null?'':' (growth '+(usage.bytes_per_day/2**30).toFixed(2)+' GiB/day)')+'. See storage.mjs audit.');
  if(result.largest_groups)console.error('[storage] '+result.largest_groups.map(([name,size])=>name+' '+(size/2**30).toFixed(2)+' GiB').join(', '));
 }catch{console.error('[storage] 자동 정리 미완료. storage.mjs history 및 status 확인 필요');}
}
