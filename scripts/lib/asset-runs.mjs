import {assetBase} from './asset-receipt.mjs';
// A run is a durable index. Task notes remain the authority for submission,
// review and pick. No action here ever approves a candidate.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {ownerKey,plan,homeDir,pipelineReferences} from '../task.mjs';
import {acquireAssetLock,context,hash,regular,persist,generate,status,comparisonSheet,
 noteFile,candidateDir,previewable,technicalPass,loadImage,readBatchNote} from '../assets.mjs';
import {renderSheet,escapeMd,link} from './asset-sheet.mjs';

function requireState(ok,message){
 if(!ok)throw Object.assign(Error('배치: '+message),{usage:false});
}
const read=file=>JSON.parse(regular(file));
const digest=data=>createHash('sha256').update(data).digest('hex');
const exists=f=>!!fs.lstatSync(f,{throwIfNoEntry:false});
const passed=c=>previewable(c)&&!c.spec_errors?.length&&technicalPass(c.result_v1,c.qa);
const pending=c=>['STARTING','RUNNING','UNKNOWN','TIMEOUT'].includes(c.status);

function snapshot(task,repo){
 plan(task,{repo,baselineWarning:false,warn:()=>{}});
 const {identity,target_sha256}=context(task,repo);
 const refs=pipelineReferences(task.asset_pipeline).map(ref=>digest(regular(path.resolve(repo,ref))));
 return {identity,refs,target_sha256};
}
function buildPlan(files,repo,{candidates=1,seed,allowExperimental=false,format='png'}){
 requireState(Array.isArray(files)&&files.length&&files.every(f=>typeof f==='string'&&f.trim()),'tasks에 작업 파일 경로 필요');
 requireState(Number.isSafeInteger(candidates)&&candidates>=1&&candidates<=8,'후보 수는 1~8');
 requireState(seed===undefined||(Number.isSafeInteger(seed)&&seed>=0&&Number.isSafeInteger(seed+candidates-1)),'시드 범위 오류');
 requireState(['png','html'].includes(format),'형식 오류');
 const ids=new Set(),targets=new Set();
 const tasks=files.map(f=>{
  const source=fs.realpathSync(f),task=read(source);
  const {identity,refs,target_sha256}=snapshot(task,repo);
  const id=identity.task_id.toLowerCase(),file=identity.file.normalize('NFC').toLowerCase();
  requireState(!ids.has(id)&&!targets.has(file),'배치 작업 ID 또는 납품 파일 중복');
  ids.add(id);targets.add(file);
  if(allowExperimental)requireState(task.asset_pipeline.workflow_id,'--allow-experimental에는 각 작업에 명시적인 workflow_id가 필요');
  return {source,identity,refs,target_sha256};
 });
 return {repo,tasks,candidates,seed:seed??null,allowExperimental,format};
}

function verifyIndex(run,id,repo){
 const {checkpoint_sha256,...body}=run;
 requireState(run.version===1&&run.id===id&&run.plan.repo===repo&&run.plan_sha256===hash(run.plan)&&
  run.tasks.length===run.plan.tasks.length&&hash(body)===checkpoint_sha256,'체크포인트 또는 저장소 불일치');
}

// Discovery reads the last atomic checkpoint, even if a worker holds its lock.
// Rebuilding review sheets and contacting the MCP require separate commands.
export function listAssetRuns({repo=process.cwd(),env=process.env,warn=()=>{}}={}){
 repo=fs.realpathSync(repo);
 const root=path.resolve(homeDir(env),'runs'),rows=[];
 if(!exists(root))return rows;
 requireState(fs.realpathSync(root)===root,'runs 연결 경로 거부');
 for(const base of [root,path.join(root,'.projects',ownerKey(repo))]){
  if(!exists(base))continue;
  requireState(fs.realpathSync(base)===base,'runs 연결 경로 거부');
  for(const folder of fs.readdirSync(base,{withFileTypes:true})){
   if(!folder.isDirectory())continue;
   const id=folder.name,file=path.join(base,id,'run.json');
   if(!exists(file))continue;
   try{
    const run=read(file);
    if(run.plan?.repo!==repo)continue;
    verifyIndex(run,id,repo);
    const counts={};
    for(const task of run.tasks){
     const status=task.error?'ERROR':task.status;
     counts[status]=(counts[status]??0)+1;
    }
    rows.push({id,updated_at:run.updated_at,total:run.tasks.length,counts,file});
   }catch(error){warn(id+' · '+error.message);}
  }
 }
 return rows.sort((a,b)=>b.updated_at.localeCompare(a.updated_at));
}

function openIndex(id,env,repo,create){
 requireState(typeof id==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/.test(id),'잘못된 배치 ID');
 const base=assetBase(homeDir(env),'runs',id,repo),dir=path.join(base,id),file=path.join(dir,'run.json');
 const rel=path.relative(repo,base);
 requireState(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep),'runs는 게임 저장소 밖에 두세요');
 if(create)fs.mkdirSync(base,{recursive:true,mode:0o700});
 requireState(fs.realpathSync(base)===base,'runs 연결 경로 거부');
 if(create){
  requireState(!exists(dir),'이미 존재하는 배치입니다. resume을 사용하세요');
  fs.mkdirSync(dir,{mode:0o700});
 }
 requireState(fs.realpathSync(dir)===dir,'배치 연결 경로 거부');
 const unlock=acquireAssetLock(file+'.lock');
 try{
  const run=create?{version:1,id,progress:path.join(dir,'progress.md'),plan:create,plan_sha256:hash(create),
   tasks:create.tasks.map(t=>({task_id:t.identity.task_id,status:'QUEUED',candidates:[]}))}:read(file);
  if(!create)verifyIndex(run,id,repo);
  let previous=create?null:hash(run);
  const save=()=>{
   if(previous)requireState(hash(read(file))===previous,'실행 중 체크포인트 변경');
   else requireState(!exists(file),'체크포인트가 이미 있음');
   run.updated_at=new Date().toISOString();
   delete run.checkpoint_sha256;
   run.checkpoint_sha256=hash(run);
   persist(file,run);
   previous=hash(run);
  };
  if(create)save();
  return {dir,run,save,unlock};
 }catch(error){unlock();throw error;}
}

function update(entry,note){
 entry.candidates=note.candidates.map(c=>({
  n:c.n,intent_id:c.intent_id,run_id:c.run_id,seed:c.seed,workflow_id:c.workflow_id,status:c.status,
  review:c.result_v1?.review??null,sha256:c.sha256??null,previewable:previewable(c),
  eligible:c.eligible,qa_pass:passed(c),error:c.error??null
 }));
 const last=note.candidates.at(-1);
 entry.picked=note.picked??null;
 entry.status=note.picked?'PICKED':
  !last?'QUEUED':pending(last)?(last.run_id?'PENDING':'MANUAL_CHECK'):
  !note.candidates.every(passed)?'BLOCKED':
  note.candidates.length<note.authorized_candidates?'PARTIAL':'REVIEW';
}

function validateNote(ctx,entry,binding,plan,record){
 const {note,identity,target_sha256,t,dir}=ctx;
 requireState(hash(identity)===hash(record.identity)&&target_sha256===(note.picked?.sha256??record.target_sha256),
  '대상 또는 작업 변경: '+entry.task_id);
 if(!note.candidates.length){
  requireState(!entry.candidates.length&&!note.batch,'제출 기록 손실');
  return;
 }
 requireState(hash(note.batch??null)===hash(binding)&&note.authorized_candidates===plan.candidates&&
  !!note.experimental_consent===plan.allowExperimental&&note.target_sha256===record.target_sha256&&
  note.candidates.length>=entry.candidates.length&&note.candidates.length<=plan.candidates,'기존 노트 재사용 또는 후보 기록 손실');
 for(const [i,c] of note.candidates.entries()){
  const previous=entry.candidates[i];
  requireState(c.seed===(plan.seed===null?null:plan.seed+i)&&(!previous||
   (previous.intent_id===c.intent_id&&(!previous.run_id||previous.run_id===c.run_id)&&
    (!previous.sha256||previous.sha256===c.sha256))),'후보 이력 변경');
  if(previewable(c)){
   requireState(c.candidate===path.join(dir,c.intent_id+t.ext)&&digest(regular(c.candidate))===c.sha256,'후보 경로 또는 해시 불일치');
  }
 }
}

async function ensureSheet(task,note,entry,options){
 if(note.output_class==='SFX'||!note.candidates.some(previewable)){
  delete entry.comparison_sheet;
  delete entry.comparison_png;
  delete entry.sheet_key;
  return;
 }
 const key=hash(entry.candidates);
 if(entry.sheet_key===key&&entry.comparison_sheet&&exists(entry.comparison_sheet)&&
    (options.format==='html'||entry.comparison_png&&exists(entry.comparison_png)))return;
 entry.comparison_sheet=await comparisonSheet(task,options);
 if(options.format==='png')entry.comparison_png=entry.comparison_sheet.slice(0,-3)+'.png';
 entry.sheet_key=key;
}

async function progressFiles(dir,run,env){
 const lines=['# '+escapeMd(run.id),'','검수용 요약입니다. 반입하려면 원본과 SHA-256을 보고 별도로 승인하세요.',''];
 const images=[];
 const counts=new Map();
 for(const entry of run.tasks)counts.set(entry.status,(counts.get(entry.status)??0)+1);
 lines.splice(2,0,'총 '+run.tasks.length+'개 · '+[...counts].map(([key,n])=>key+' '+n).join(' · '),'');
 for(const [i,entry] of run.tasks.entries()){
  const title=String(i+1)+' · '+entry.task_id;
  lines.push('## '+title+' · '+entry.status,'','[작업 카드]('+link(dir,run.plan.tasks[i].source)+')','');
  if(entry.comparison_sheet)lines.push('[비교 시트]('+link(dir,entry.comparison_sheet)+')','');
  if(entry.error)lines.push(escapeMd(entry.error),'');
  for(const c of entry.candidates){
   lines.push('- #'+c.n+' · '+escapeMd(c.review??c.status)+' · seed '+(c.seed??'auto')+' · run `'+(c.run_id??'—')+'`');
   if(c.error)lines.push('  - '+escapeMd(c.error));
   if(!c.previewable)continue;
   const audio=run.plan.tasks[i].identity.output_class==='SFX';
   const file=path.join(candidateDir(entry.task_id,env,run.plan.repo),c.intent_id+(audio?'.wav':'.png'));
   lines.push('  - [원본]('+link(dir,file)+') · SHA-256 `'+c.sha256+'`');
   if(!audio)images.push({badge:(i+1)+'-#'+c.n+' '+(!c.qa_pass?'QA!':!c.eligible?'VIEW':'OK'),
    failed:!c.qa_pass,preview:!c.eligible,load:()=>loadImage(file,c.sha256,title)});
  }
  lines.push('');
 }
 const pages=[];
 for(let i=0;i<images.length;i+=16){
  const bytes=await renderSheet(images.slice(i,i+16));
  const name='comparison-'+digest(bytes).slice(0,20)+'.png';
  const file=path.join(dir,name);
  if(!exists(file))fs.writeFileSync(file,bytes,{flag:'wx',mode:0o600});
  else requireState(digest(regular(file))===digest(bytes),'배치 시트 해시 불일치');
  pages.push('![작업 번호와 후보 번호]('+name+')','');
 }
 lines.splice(6,0,...pages);
 const tmp=path.join(dir,randomUUID()+'.tmp');
 fs.writeFileSync(tmp,lines.join('\n'),{flag:'wx',mode:0o600});
 fs.renameSync(tmp,path.join(dir,'progress.md'));
}

export async function assetBatch(command,id,{repo=process.cwd(),env=process.env,files,client,log=()=>{},...options}={}){
 repo=fs.realpathSync(repo);
 const create=command==='batch';
 requireState(create||['resume','progress'].includes(command),'잘못된 명령');
 for(const ms of [options.intervalMs,options.timeoutMs])if(ms!==undefined)
  requireState(Number.isFinite(ms)&&ms>=0&&ms<=2147483647,'시간 범위 오류');
 const initial=create?buildPlan(files,repo,options):null;
 if(initial)for(const {identity} of initial.tasks){
  const file=noteFile(identity.task_id,env,repo);
  if(!exists(file))continue;
  const existing=read(file);
  const hint=existing.batch?'progress '+existing.batch.id:'status '+identity.task_id+' 작업 카드';
  requireState(false,'기존 노트 재제출 금지. '+hint+' 확인');
 }
 const {dir,run,save,unlock}=openIndex(id,env,repo,initial);
 const binding={id,plan_sha256:run.plan_sha256};
 const results=[];
 const report=path.join(dir,'progress.md');
 try{
  log('배치 '+id+' · '+path.join(dir,'run.json'));
  const config=run.plan;
  const tasks=config.tasks.map((record,index)=>{
   const entry=run.tasks[index],task=read(record.source);
   const current=snapshot(task,repo);
   requireState(entry.task_id===task.task_id&&hash(record.identity)===hash(current.identity)&&
    hash(record.refs)===hash(current.refs),'작업·규격·참조가 변경됨: '+entry.task_id);
   return task;
  });
  let stopped=false;
  for(const [index,task] of tasks.entries()){
   const entry=run.tasks[index],record=config.tasks[index];
   const validate=ctx=>validateNote(ctx,entry,binding,config,record);
   const checkpoint=note=>{update(entry,note);save();};
   const notePath=noteFile(task.task_id,env,repo);
   const local=async()=>{
    if(!exists(notePath)){
     requireState(!entry.candidates.length,'제출 노트 유실. 재제출 금지: '+entry.task_id);
     return;
    }
    const {note}=await readBatchNote(task,repo,env,validate);
    update(entry,note);
    return note;
   };
   let note;
   try{
    note=await local();
    if(command==='progress'||stopped){
     if(note)await ensureSheet(task,note,entry,{repo,env,format:config.format});
     if(note?.picked)delete entry.error;
     continue;
    }
    delete entry.error;
    if(note&&!note.picked&&note.candidates.some(c=>c.run_id&&!passed(c)&&
      (pending(c)||c.status==='REVIEW_REQUIRED'||c.adoption_contract&&c.status==='BLOCKED'))){
     await status(task,{repo,env,client,recovery:{validate,intervalMs:options.intervalMs,timeoutMs:options.timeoutMs}});
     note=await local();
     save();
    }
    if(!note||entry.status==='PARTIAL'){
     const checkInputs=()=>{
      const latest=snapshot(read(record.source),repo);
      requireState(hash(latest)===hash({identity:record.identity,refs:record.refs,target_sha256:record.target_sha256}),
       '제출 전 작업·규격·참조·대상 변경');
     };
     checkInputs();
     const batch={binding,continuing:!!note,validate,record:checkpoint,checkInputs};
     ({note}=await generate(task,{repo,env,client,log,batch,candidates:config.candidates,seed:config.seed??undefined,
      allowExperimental:config.allowExperimental,intervalMs:options.intervalMs,timeoutMs:options.timeoutMs}));
    }
    await ensureSheet(task,note,entry,{repo,env,format:config.format});
    results.push({...note,comparison_sheet:entry.comparison_sheet,comparison_png:entry.comparison_png});
    stopped=!['REVIEW','PICKED'].includes(entry.status);
    save();
   }catch(error){
    entry.error=error.message;
    save();
    throw error;
   }
  }
  save();
  await progressFiles(dir,run,env);
  return {run,results,report,stopped};
 }finally{unlock();}
}
