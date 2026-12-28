// A local lead binds a previous user decision to exact verified assets.
// The project index supplies provenance only. It cannot authorize a review.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {decodePng,readPng} from '../../tools/check-assets.mjs';
import {privateSourcePath} from './source-registry.mjs';
import {planContract} from './execution.mjs';

const digest=data=>createHash('sha256').update(data).digest('hex');
const hash=obj=>digest(JSON.stringify(obj));
const ensure=(ok,reason)=>{if(!ok)throw Error(reason);};
export function privateInput(name){
 // Source names are allowed only outside hard-private paths. Save data,
 // credential directories and unknown formats still fail closed.
 if(/(?:^|\/)(?:secret|saves|profile|log)\//i.test(name))return true;
 if(/(?:^|\/)(?:\.git|\.env|private|secrets|credentials|user-?data|savegames?|logs|profiles)(?:\/|\.|$)/i.test(name))return true;
 if(/\.(?:gd|gdshader|tscn|cs|ts|tsx|js|jsx|mjs|cpp|h|py)$/i.test(name))return false;
 return /(^|\/)(?:saves?|savegames?|userdata|user-data|profiles?|private|secrets?|credentials|logs?|\.git|\.env)(?:\/|\.|$)|\.(?:sav|log|sqlite|db)$/i.test(name);
}
function regular(root,name,limit){
 ensure(typeof name==='string'&&!name.includes('\\')&&!name.includes(':')&&!path.isAbsolute(name)&&
  !name.split('/').some(p=>!p||p==='.'||p==='..'),'invalid-path');
 const target=path.join(root,name);
 const stat=fs.lstatSync(target,{throwIfNoEntry:false});
 ensure(stat,'missing-file');
 ensure(stat.isFile()&&stat.nlink===1&&fs.realpathSync(target)===target,'non-regular-file');
 ensure(stat.size<=limit,'file-size-limit');
 return fs.readFileSync(target);
}
function dimensions(bytes){
 try{
  const info=readPng(bytes);
  ensure(bytes.readUInt32BE(8)===13&&bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082','hex')),'invalid-png');
  for(let pos=8;pos<bytes.length;){
   const kind=bytes.toString('latin1',pos+4,pos+8);
   ensure(!['acTL','fcTL','fdAT'].includes(kind)&&(kind!=='IHDR'||pos===8),'invalid-png');
   pos+=12+bytes.readUInt32BE(pos);
   ensure(pos<=bytes.length&&(kind!=='IEND'||pos===bytes.length),'invalid-png');
  }
  decodePng(bytes); // verifies CRC, scanlines, palette, filters and decoded length
  return info;
 }catch{throw Error('invalid-png');}
}
function proof(state,grant,git,{index,human,technical}){
 const {verify:v,plan,repo}=state;
 ensure(grant?.access==='verified_bundle'&&state.contract?.plan_sha256===planContract(plan)&&
  v?.ok&&!state.held&&plan.execution.review!=='self','png-policy-required');
 const records=(state.observations??[]).filter(r=>r.verification_id===v.id&&r.type==='human'&&r.ac===human);
 const user=records[0];
 ensure(records.length===1&&plan.execution.evidence?.[human]?.includes('human')&&user.by==='user'&&
  user.decision==='confirmed'&&user.observation?.trim(),'png-adoption-required');
 ensure(plan.acceptance_map?.[technical]?.length&&v.ac.some(a=>a.id===technical&&a.status==='pass')&&
  plan.acceptance_map[technical].every(cmd=>v.check_results?.some(r=>r.command===cmd))&&v.check_results.every(r=>r.exit_code===0),'png-technical-required');
 const root=fs.realpathSync(repo),isPrivate=privateSourcePath(repo);
 const hashes=v.changed_hashes;
 ensure(typeof index==='string'&&index.endsWith('.json')&&Object.hasOwn(hashes,index)&&
  !isPrivate(index)&&!privateInput(index),'png-index-required');
 const data=regular(root,index,2000000);
 ensure(digest(data)===hashes[index],'png-index-changed');
 const rows=JSON.parse(data.toString('utf8').replace(/^\uFEFF/,''));
 ensure(Array.isArray(rows),'png-index-required');
 const names=Object.keys(hashes).filter(n=>/\.png$/i.test(n)).sort();
 ensure(names.length,'png-required');
 const added=new Set(git(repo,['diff','--name-only','--no-renames','--diff-filter=A','-z',v.base,'--']).split('\0'));
 for(const n of git(repo,['ls-files','-z','--others','--exclude-standard']).split('\0'))added.add(n);
 const assets=names.map(file=>{
  ensure(!isPrivate(file)&&!privateInput(file),'private-input');
  const bytes=regular(root,file,15000000),sha256=digest(bytes);
  ensure(sha256===hashes[file],'png-hash-mismatch');
  const entries=rows.filter(r=>r&&(r.path??(typeof r.id==='string'&&!r.id.includes('/')?path.posix.join(path.posix.dirname(index),r.id+'.png'):null))===file);
  const row=entries[0],run_id=row?.run_id??row?.credits?.run;
  ensure(entries.length===1&&(row.sha256??row.hash)===sha256&&typeof run_id==='string'&&/^[a-f0-9]{32}$/.test(run_id),'png-provenance-required');
  const info=dimensions(bytes);
  ensure((row.width===undefined||row.width===info.width)&&(row.height===undefined||row.height===info.height),'png-dimensions-mismatch');
  return {file,change:added.has(file)?'added':'replaced',sha256,run_id,bytes:bytes.length,...info};
 });
 return {purpose:'integration-only',project:grant.key,repo:state.repo,task_id:state.task_id,verification_id:v.id,
  index,index_sha256:hashes[index],human,technical,adoption_sha256:hash(user),checks_sha256:hash(v.check_results),assets};
}
function location(home,state){
 const root=fs.realpathSync(home),dir=path.join(root,'review-png-v1');
 ensure(/^[a-f0-9]{64}$/.test(state.verify.id)&&!fs.lstatSync(dir,{throwIfNoEntry:false})?.isSymbolicLink()&&
  !inside(state.repo,dir),'unsafe-png-store');
 return {dir,file:path.join(dir,hash([state.repo,state.task_id,state.verify.id])+'.json')};
}
function inside(repo,dir){
 const rel=path.relative(fs.realpathSync(repo),dir);
 return !path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep);
}
export function bindPng(state,grant,home,git,selection,confirm){
 const body=proof(state,grant,git,selection),id=hash(body);
 if(confirm===undefined)return {id,...body};
 ensure(confirm===id,'PNG_BINDING_CHANGED');
 const {dir,file}=location(home,state);
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const data=JSON.stringify({id,index:body.index,human:body.human,technical:body.technical});
 try{fs.writeFileSync(file,data,{flag:'wx',mode:0o600});}
 catch(e){if(e.code!=='EEXIST'||regular(dir,path.basename(file),4096).toString()!==data)throw Error('PNG_BINDING_CONFLICT');}
 return {id,status:'BOUND',assets:body.assets.length};
}
export function approvedPng(state,grant,home,git){
 try{
  const {dir,file}=location(home,state);
  if(!fs.existsSync(file))return {reason:'png-adoption-unbound'};
  const record=JSON.parse(regular(dir,path.basename(file),4096));
  const body=proof(state,grant,git,record);
  ensure(hash(body)===record.id,'png-binding-changed');
  return {selection:record,assets:new Map(body.assets.map(a=>[a.file,{...a,scope:body.purpose,original_sent:false,
   verification_id:body.verification_id,binding_sha256:record.id,adoption:{by:'user',ac:body.human,status:'confirmed'},
   technical:{ac:body.technical,status:'pass'}}]))};
 }catch(e){return {reason:/^(png-[a-z-]+|invalid-png|private-input|file-size-limit|non-regular-file|missing-file)$/.test(e.message)?e.message:'png-binding-invalid'};}
}
