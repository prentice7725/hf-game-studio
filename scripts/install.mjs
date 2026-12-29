// Install a verified standalone distribution. Never follow a skill junction.
import {homeDir} from '../tools/storage-paths.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {HOSTS} from './lib/host.mjs';

const name='hf-game-studio',marker='.hf-distribution.json';
const source=fileURLToPath(new URL('../',import.meta.url));
const exists=p=>fs.lstatSync(p,{throwIfNoEntry:false});
function directory(dir){
 const stat=exists(dir);
 if(!stat?.isDirectory()||stat.isSymbolicLink())throw Error('실제 설치 폴더 필요: '+dir);
}
function inventory(root){
 directory(root);
 const hashes={};
 function visit(folder){
  for(const entry of fs.readdirSync(folder,{withFileTypes:true})){
   const file=path.join(folder,entry.name);
   const key=path.relative(root,file).split(path.sep).join('/');
   if(entry.isSymbolicLink())throw Error('연결 경로 보호: '+file);
   if(entry.isDirectory())visit(file);
   else if(!entry.isFile())throw Error('일반 파일 필요: '+file);
   else if(key!==marker)hashes[key]=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  }
 }
 visit(root);
 return hashes;
}
export function seal(root,version){
 const files=inventory(root);
 fs.writeFileSync(path.join(root,marker),JSON.stringify({name,version,files},null,2)+'\n',{flag:'wx'});
}
export function verify(root){
 const files=inventory(root);
 const file=path.join(root,marker);
 if(!exists(file))throw Error('관리되지 않는 설치 보호: '+root);
 const manifest=JSON.parse(fs.readFileSync(file,'utf8'));
 if(manifest.name!==name||!manifest.files||!files['SKILL.md']||!files['scripts/studio.mjs']||
    Object.keys(files).length!==Object.keys(manifest.files).length||
    Object.entries(files).some(([k,v])=>manifest.files[k]!==v))
  {
   const changed=[...new Set([...Object.keys(manifest.files??{}),...Object.keys(files)])]
    .filter(k=>manifest.files?.[k]!==files[k]).sort();
   throw Error('설치 파일 변경 또는 손상: '+root+' — '+(changed.slice(0,10).join(', ')||marker));
  }
 return {version:manifest.version,digest:createHash('sha256').update(fs.readFileSync(file)).digest('hex')};
}
export function install(mode,host,{home=os.homedir(),root=source,env=process.env}={}){
 if(!['status','install','update'].includes(mode)||!Object.hasOwn(HOSTS,host))
  throw Error('install.mjs status|install|update codex|claude|agy|gemini');
 const folder=HOSTS[host].userSkills;
 const parent=path.resolve(home,folder),target=path.join(parent,name);
 const next=verify(root);
 const old=exists(target)?verify(target):null;
 const status=!old?'absent':old.digest===next.digest?'current':'different';
 const result={host,target,status,installed:old?.version??null,available:next.version};
 if(mode==='status'||status==='current')return result;
 if(mode==='install'&&old)throw Error('기존 설치 보호: update 사용');
 if(mode==='update'&&!old)throw Error('먼저 install 필요');
 fs.mkdirSync(parent,{recursive:true});
 directory(parent);
 // errorOnExist가 참이면 복사 대상 디렉터리 자체도 존재하지 않아야 한다.
 const stage=fs.mkdtempSync(path.join(parent,'.hf-stage-'));
 const temp=path.join(stage,name);
 const previous=path.join(stage,'previous');
 let backup,published=false;
 try{
  fs.cpSync(root,temp,{recursive:true,errorOnExist:true,force:false});
  if(verify(temp).digest!==next.digest)throw Error('설치본 검증 실패');
  if(old){
   const dir=path.resolve(homeDir(env,home),'backups',host);
   if([target,root,stage].some(p=>{const rel=path.relative(p,dir);return !path.isAbsolute(rel)&&!rel.startsWith('..');}))
    throw Error('설치 폴더 내부 백업 경로 거절');
   for(let p=dir;p!==path.dirname(p);p=path.dirname(p))if(exists(p))directory(p);
   fs.mkdirSync(dir,{recursive:true,mode:0o700});
   backup=path.join(dir,randomUUID());
   if(verify(target).digest!==old.digest)throw Error('설치본이 변경됨');
   // Keep the rollback rename on the installation volume, even when the
   // configured history lives on a separate drive.
   fs.cpSync(target,backup,{recursive:true,force:false,errorOnExist:true});
   if(verify(backup).digest!==old.digest||verify(target).digest!==old.digest)
    throw Error('백업 검증 실패: '+backup);
   fs.renameSync(target,previous);
  }
  try{fs.renameSync(temp,target);}
  catch(e){
   if(exists(previous)&&!exists(target))fs.renameSync(previous,target);
   throw e;
  }
  published=true;
  return {...result,status:old?'updated':'installed',installed:next.version,backup};
 }finally{if((published||!exists(previous))&&exists(stage))fs.rmSync(stage,{recursive:true,force:true});}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  if(process.argv.length!==4)throw Error('install.mjs status|install|update HOST');
  console.log(JSON.stringify(install(process.argv[2],process.argv[3]),null,2));
 }catch(e){console.error(e.message);process.exitCode=2;}
}
