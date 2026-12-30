#!/usr/bin/env node
// Historical reporting only. Never finish tasks, grant approvals or edit the roadmap.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {homeDir,ownerKey,readState} from './task.mjs';
import {legacyEol,blobHashes} from './lib/publication-proof.mjs';
import {contractHash} from './lib/execution.mjs';

const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const oid=v=>typeof v==='string'&&/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(v);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const validId=v=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(v);
const blocked=reason=>({status:'BLOCKED',reason});

function roadmap(bytes){
 const {milestones}=JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));
 if(!Array.isArray(milestones)||!milestones.length)throw Error('EMPTY_ROADMAP');
 const byId=new Map(),tasks=new Set();
 for(const m of milestones){
  if(!validId(m?.id)||!validId(String(m.act??''))||byId.has(m.id)||
     !['PLANNED','READY','IN_PROGRESS','BLOCKED','DONE'].includes(m.status)||
     (m.task_id!==undefined&&(!validId(m.task_id)||m.task_id.includes('.')||tasks.has(m.task_id)))||
     (m.receipt!==undefined&&(!m.task_id||!digest(m.receipt)))||
     (m.commit!==undefined&&(!m.task_id||!oid(m.commit)))||
     (m.depends_on!==undefined&&!Array.isArray(m.depends_on)))throw Error('INVALID_MILESTONE '+m?.id);
  byId.set(m.id,m);
  if(m.task_id)tasks.add(m.task_id);
 }
 const visiting=new Set(),visited=new Set();
 function visit(id){
  if(visited.has(id))return;
  if(!byId.has(id)||visiting.has(id))throw Error('INVALID_DEPENDENCY '+id);
  visiting.add(id);
  for(const dep of byId.get(id).depends_on??[])visit(dep);
  visiting.delete(id);visited.add(id);
 }
 for(const id of byId.keys())visit(id);
 return milestones;
}

function publication(git,head,state,pin,repo){
 const v=state.verify;
 const names=Object.keys(v.changed_hashes??{});
 if(!oid(v.base)||!names.length||names.some(n=>!n||n.includes('\0')||
   (v.changed_hashes[n]!==null&&!digest(v.changed_hashes[n]))))return;
 // Only commits reachable from the inspected HEAD that touched verified paths.
 const candidates=git('log','--first-parent','--diff-merges=first-parent','--ancestry-path','--format=%H',v.base+'..'+head,'--',...names)
  .toString().trim().split('\n').filter(oid);
 for(const commit of candidates.reverse()){
  if(pin&&pin!==commit)continue;
  const changed=new Set(git('diff','--name-only','--no-renames','-z',v.base,commit,'--',...names).toString().split('\0'));
  if(!names.every(n=>changed.has(n)))continue;
  const blobs=new Map();
  for(const line of git('ls-tree','-z',commit,'--',...names).toString().split('\0')){
   if(!line)continue;
   const tab=line.indexOf('\t'),[mode,type,id]=line.slice(0,tab).split(' ');
   blobs.set(line.slice(tab+1),type==='blob'&&['100644','100755','120000'].includes(mode)?{mode,id}:null);
  }
  const differences=[],eol=[];
  const hashes=v.git_forms?null:blobHashes(repo,blobs);
  const matched=names.every(name=>{
   const expected=v.changed_hashes[name],entry=blobs.get(name);
   if(expected===null)return !blobs.has(name)&&(!v.git_forms||v.git_forms[name]===null);
   if(!entry||!oid(entry.id))return false;
   if(v.git_forms){
    const form=v.git_forms[name];
    if(form?.id!==entry.id||form.mode!==entry.mode)return false;
    if(form.eol)eol.push(name);
   }else if(entry.mode==='120000')return false;
   else if(hashes.get(entry.id)!==expected)differences.push({name,...entry});
   return true;
  });
  if(!matched)continue;
  if(differences.length){
   try{if(!legacyEol(repo,state,commit,differences,git))continue;}catch{continue;}
   eol.push(...differences.map(item=>item.name));
  }
  return {commit,link:{base:v.base,method:v.git_forms?'git_forms':eol.length?'archived_eol':'exact',
   eol,objects:Object.fromEntries(blobs)}};
 }
}

function inspect(m,{env,repo,key,git,head}){
 if(!m.task_id)return m.status==='DONE'?blocked('TASK_ID_MISSING'):{};
 const task=m.task_id,dir=path.join(homeDir(env),'task-history',task);
 const owns=s=>s.task_id===task&&(s.project_key?s.project_key===key:
  typeof s.repo==='string'&&path.resolve(s.repo)===repo);
 const live=m.receipt?null:readState(task,env,repo);
 const receipts=[];
 for(const name of fs.existsSync(dir)?fs.readdirSync(dir):[]){
  if(!/^[a-f0-9]{64}\.json$/.test(name)||(m.receipt&&name!==m.receipt+'.json'))continue;
  const state=JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
  if(!owns(state)||!state.completion)continue;
  if(contractHash(state)+'.json'!==name)return blocked('RECEIPT_CHANGED');
  receipts.push(state);
 }
 if(!receipts.length){
  if(m.receipt||m.commit||m.status==='DONE')return blocked('RECEIPT_MISSING');
  if(!live||!owns(live))return {};
  if(live.held||live.verify?.ok===false)return blocked(live.held?'HELD':'VERIFY_FAILED');
  return {status:'IN_PROGRESS',reason:live.verify?.ok?'FINISH_REQUIRED':'STARTED'};
 }
 if(receipts.length!==1)return blocked('SELECT_RECEIPT');
 const state=receipts[0],{verify:v,completion:c}=state;
 if(!m.receipt&&live&&owns(live)&&(live.started_at!==state.started_at||live.verify?.id!==v?.id||live.held))
  return blocked('TASK_REOPENED');
 if(!digest(v?.id)||v.ok!==true||c.verification_id!==v.id||c.task_id!==task||
    c.done!==true||c.status!=='DONE'||c.verify_ok!==true||c.missing?.length||
    v.check_results?.some(r=>r.exit_code!==0)||!Array.isArray(c.gates)||
    c.gates.some(g=>g.status!=='confirmed'))return blocked('INVALID_COMPLETION');
 const approvals=c.gates.filter(g=>g.type==='human').map(({ac,approval})=>({ac,approval:approval??null}));
 for(const [ac,types] of Object.entries(state.plan?.execution?.evidence??{})){
  if(types.some(type=>!c.gates.some(g=>g.ac===ac&&g.type===type)))return blocked('MISSING_GATE');
 }
 const evidence={receipt:contractHash(state),verification_id:v.id,approvals};
 const unverified=Object.entries(v.git_forms??{}).filter(([,form])=>form?.unverified)
  .map(([path,form])=>({path,reason:form.reason}));
 if(unverified.length)return {...evidence,...blocked('GIT_FORM_UNVERIFIED'),unverified};
 const pin=c.publication?.head;
 if(pin&&m.commit&&m.commit!==pin)return {...evidence,...blocked('COMMIT_MISMATCH')};
 const proof=publication(git,head,state,pin??m.commit,repo);
 return proof?{...evidence,status:'DONE',...proof}:{...evidence,...blocked('COMMIT_NOT_VERIFIED')};
}

export function milestoneStatus({repo=process.cwd(),env=process.env,file='design/milestones.json',act}={}){
 repo=fs.realpathSync.native(repo);
 const git=(...args)=>execFileSync('git',['--no-replace-objects','--literal-pathspecs',...args],
  {cwd:repo,stdio:'pipe',maxBuffer:128*1024*1024});
 const head=git('rev-parse','HEAD').toString().trim();
 const bytes=fs.readFileSync(path.resolve(repo,file)),items=roadmap(bytes);
 const ctx={repo,env,git,head,key:ownerKey(repo)},rows=new Map();
 for(const m of items){
  const facts=inspect(m,ctx);
  rows.set(m.id,{id:m.id,act:m.act,task_id:m.task_id,planned:m.status,...facts});
 }
 for(const m of items){
  const row=rows.get(m.id);
  if(!row.status){
   const ready=(m.depends_on??[]).every(id=>rows.get(id).status==='DONE');
   row.status=['BLOCKED','IN_PROGRESS'].includes(m.status)?m.status:ready?'READY':'PLANNED';
  }
 }
 const milestones=[...rows.values()].filter(m=>act===undefined||String(m.act)===String(act));
 if(!milestones.length)throw Error('UNKNOWN_ACT');
 const drift=milestones.filter(m=>m.status!==m.planned);
 const proposals=drift.filter(m=>m.status==='DONE').map(({id,planned,commit,receipt})=>
  ({id,from:planned,status:'DONE',commit,receipt}));
 return {read_only:true,head,roadmap_sha256:sha(bytes),milestones,drift:drift.length,proposals};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const {positionals,values}=parseArgs({allowPositionals:true,options:{
   repo:{type:'string'},file:{type:'string'},proof:{type:'string'},act:{type:'string'},json:{type:'boolean'}}});
  const [cmd]=positionals;
  if(positionals.length!==1||!['status','report','reconcile'].includes(cmd))
   throw Error('milestone.mjs status|report|reconcile [--repo DIR] [--file FILE] [--act N] [--json] [--proof NEW.json]');
  const result=milestoneStatus(values);
  if(values.proof)fs.writeFileSync(values.proof,JSON.stringify(result,null,2)+'\n',{mode:0o600,flag:'wx'});
  if(values.json||cmd==='reconcile')console.log(JSON.stringify(result,null,2));
  else{
   console.log('HEAD '+result.head+' · Roadmap drift '+result.drift);
   for(const m of result.milestones){
    console.log(['ACT',m.act,m.id,m.status,m.commit?.slice(0,8),m.reason].filter(Boolean).join(' '));
    for(const item of m.unverified??[])console.log('  '+item.path+' '+item.reason);
    if(cmd==='report'&&m.receipt)console.log('  '+JSON.stringify({verification_id:m.verification_id,receipt:m.receipt,approvals:m.approvals}));
   }
  }
 }catch(e){console.error(e.message);process.exitCode=2;}
}
