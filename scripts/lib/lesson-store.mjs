import {processLock} from './process-lock.mjs';
import {patternConfidence,planPatterns,genericHypothesis} from './pattern-confidence.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {contractHash} from './execution.mjs';

const catalog=JSON.parse(fs.readFileSync(new URL('./game-knowledge.json',import.meta.url),'utf8'));
const hash=/^[0-9a-f]{64}$/;
const folder=library=>path.join(library,'lessons-v1');
const kinds=['playtest','human','sim','prototype','godot','human-experiment'];
const outcomes=['supported','refuted','inconclusive'];
const identity=row=>contractHash([row.project,row.source,row.mechanic]);
const fields=['project','genre','mechanic','hypothesis','summary','retest'];
const sentence=s=>typeof s==='string'&&s.trim().length>=3&&s.length<=300&&!/[\x00-\x1f<>]/.test(s);
export function checkMeta(meta){
 if(!meta||Object.keys(meta).some(k=>k!=='falsified_if'&&!fields.includes(k))||!fields.every(k=>sentence(meta[k]))||
    Object.hasOwn(meta,'falsified_if')&&!sentence(meta.falsified_if)||
    !/^[a-z][a-z0-9-]{0,63}$/.test(meta.project))throw Error('INVALID_LESSON_METADATA');
 if(!catalog.genres.some(g=>g.id===meta.genre))throw Error('UNKNOWN_LESSON_GENRE');
 if(!catalog.mechanics.some(m=>m.id===meta.mechanic))throw Error('UNKNOWN_LESSON_MECHANIC');
}
function validate(row){
 const {source,proof,kind,outcome,...meta}=row;
 checkMeta(meta);
 if(![source,proof].every(v=>typeof v==='string'&&hash.test(v))||!kinds.includes(kind)||!outcomes.includes(outcome))
  throw Error('INVALID_LESSON_SOURCE');
}
function read(file){
 if(!fs.lstatSync(file).isFile())throw Error('INVALID_LESSON_FILE');
 const {row,id}=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!row||contractHash(row)!==id||path.basename(file)!==identity(row)+'.json')throw Error('LESSON_HASH_MISMATCH');
 validate(row);
 return {...row,id};
}
export const reviewDir=library=>path.join(library,'lesson-review-v1');
export const keyOf=row=>contractHash([row.project,row.source]);
const withdrawalDir=library=>path.join(library,'lesson-withdrawals-v1');
const reasons=new Set(['duplicate','invalid-evidence','misclassified','obsolete']);
const json=file=>JSON.parse(fs.readFileSync(file,'utf8'));

export function withLessonLock(library,fn){
 fs.mkdirSync(library,{recursive:true,mode:0o700});
 const deadline=Date.now()+5000,pause=new Int32Array(new SharedArrayBuffer(4));
 let unlock;
 while(!unlock){
  try{unlock=processLock(path.join(library,'.lesson-write.lock'));}
  catch(e){
   if(e.code!=='EEXIST')throw e;
   if(Date.now()>=deadline)throw Error('LESSON_LIBRARY_BUSY');
   Atomics.wait(pause,0,0,50);
  }
 }
 try{return fn();}finally{unlock();}
}

export function snapshot(library,key){
 const base=path.join(reviewDir(library),key),file=base+'.json';
 if(!fs.existsSync(file)){
  if(fs.existsSync(base+'.decision')||fs.existsSync(base+'.intent'))throw Error('REVIEW_HASH_MISMATCH');
  return null;
 }
 const {id,row,reasons}=json(file);
 if(!fs.lstatSync(file).isFile()||id!==contractHash({row,reasons})||keyOf(row)!==key)throw Error('REVIEW_HASH_MISMATCH');
 const receipt=base+'.decision';
 let decision,approvedId;
 if(fs.existsSync(receipt)){
  const d=json(receipt);
  if(d.id!==id||!['approve','dismiss'].includes(d.decision)||!fs.lstatSync(receipt).isFile()||
    !fs.lstatSync(base+'.intent',{throwIfNoEntry:false})?.isFile()||contractHash(json(base+'.intent'))!==contractHash(d))
   throw Error('INVALID_REVIEW_RECEIPT');
  decision=d.decision;
  if(decision==='approve'){
   const approved={...row,genre:row.genre??d.genre,mechanic:row.mechanic??d.mechanic};
   approvedId=contractHash(approved);
  }
 }
 return {id,row,reasons,decision,approvedId};
}

function withdrawals(library){
 const dir=withdrawalDir(library),result=new Map();
 if(!fs.existsSync(dir))return result;
 for(const name of fs.readdirSync(dir).sort()){
  if(!/^[0-9a-f]{64}\.json$/.test(name))continue;
  const file=path.join(dir,name);
  if(!fs.lstatSync(file).isFile())throw Error('WITHDRAWAL_HASH_MISMATCH');
  const {digest,...data}=json(file);
  if(digest!==contractHash(data)||name!==data.id+'.json'||!reasons.has(data.reason))throw Error('WITHDRAWAL_HASH_MISMATCH');
  result.set(data.id,data);
 }
 return result;
}

// The historical filename includes the mechanic. Different labels cannot turn
// one project/source pair into independent observations.
export function lessonHistory(library){
 const dir=folder(library),removed=withdrawals(library);
 const files=fs.existsSync(dir)?fs.readdirSync(dir):[];
 const rows=files.filter(f=>/^[0-9a-f]{64}\.json$/.test(f)).sort().map(f=>read(path.join(dir,f)));
 const counts=new Map();
 const history=rows.map(row=>{
  const key=keyOf(row),withdrawal=removed.get(row.id);
  removed.delete(row.id);
  if(withdrawal)return {...row,status:'WITHDRAWN',withdrawal};
  const decision=snapshot(library,key);
  if(decision&&!decision.decision)return {...row,status:'PENDING'};
  if(decision&&decision.approvedId!==row.id)return {...row,status:'CONFLICT'};
  counts.set(key,(counts.get(key)??0)+1);
  return {...row,status:'ACTIVE'};
 });
 if(removed.size)throw Error('WITHDRAWAL_HASH_MISMATCH');
 for(const row of history)if(row.status==='ACTIVE'&&counts.get(keyOf(row))>1)row.status='CONFLICT';
 return history;
}
export function lessons(library){
 return lessonHistory(library).filter(r=>r.status==='ACTIVE').map(({status,...row})=>row);
}

export function withdrawLesson(library,id,reason){
 if(typeof id!=='string'||!hash.test(id)||!reasons.has(reason))throw Error('INVALID_WITHDRAWAL');
 return withLessonLock(library,()=>{
  const row=lessonHistory(library).find(r=>r.id===id);
  if(!row||row.status==='PENDING')throw Error('UNKNOWN_LESSON_ID');
  if(row.withdrawal){
   if(row.withdrawal.reason!==reason)throw Error('WITHDRAWAL_CONFLICT');
   return {added:false,...row.withdrawal};
  }
  const data={id,reason,at:new Date().toISOString()};
  const dir=withdrawalDir(library);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  fs.writeFileSync(path.join(dir,id+'.json'),JSON.stringify({...data,digest:contractHash(data)},null,2)+'\n',{flag:'wx',mode:0o600});
  return {added:true,...data};
 });
}
export function saveLesson(library,row){
 validate(row);
 const id=contractHash(row),dir=folder(library);
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const file=path.join(dir,identity(row)+'.json');
 try{
  fs.writeFileSync(file,JSON.stringify({id,row},null,2)+'\n',{flag:'wx',mode:0o600});
  return {added:true,id,kind:row.kind,outcome:row.outcome};
 }catch(e){
  if(e.code!=='EEXIST')throw e;
  if(read(file).id!==id)throw Error('LESSON_SOURCE_CONFLICT');
  return {added:false,id,kind:row.kind,outcome:row.outcome};
 }
}

// Keep empirical outcomes separate from third-party claims. A failed design
// never vetoes a requested mechanic; it changes the verification plan.
export const category=kind=>kind.startsWith('human')?'human':kind==='sim'?'sim':'playtest';
// A strong prior result and a web analogy compete for the same optional slot.
export function proposeLesson(index,query,selected,add){
 const hit=index?.lessonHit;
 if(!hit||genericHypothesis(hit.row)||hit.row.outcome!=='supported'||selected.has(hit.row.mechanic))return false;
 const {row}=hit;
 if(query.hit&&(query.hit.row.mechanic===row.mechanic||hit.score-query.hit.score<index.semantic.margin))return false;
 if(index.lessons.some(r=>r.mechanic===row.mechanic&&r.genre===row.genre&&r.outcome!=='supported'))return false;
 if(index.relations.some(r=>r.mechanic===row.mechanic&&r.kind==='anti-pattern'))return false;
 add(row.mechanic,'lesson:'+row.id,false);
 return selected.has(row.mechanic);
}

export function applyLessons(index,{genres,required,selected,links,warnings,research}){
 const rows=index?.lessons??[];
 const hit=index?.lessonHit;
 const used=[],matched=[];
 for(const mechanic of selected.keys()){
  const matches=rows.filter(r=>r.mechanic===mechanic&&(
   genres.includes(r.genre)||required.has(mechanic)||hit?.row.mechanic===mechanic&&r.genre===hit.row.genre||
   research.some(x=>x.mechanic===mechanic&&x.genre===r.genre)));
  if(!matches.length)continue;
  matched.push(...matches);
  const positive=matches.some(r=>r.outcome==='supported');
  const negative=matches.some(r=>r.outcome==='refuted');
  if(negative)warnings.push(mechanic+(positive?' — 이전 결과가 엇갈린다. 조건을 나눠 재검증한다.':' — 과거에 기각된 가설이 있다. 실패 조건을 재검증한다.'));
  // Show both sides, never let repeated successes crowd out a counterexample.
  for(const outcome of ['refuted','inconclusive','supported'])for(const type of ['human','sim','playtest']){
   const subset=matches.filter(r=>r.outcome===outcome&&category(r.kind)===type);
   if(!subset.length)continue;
   const row=subset.find(r=>r.id===hit?.row.id)??subset.find(r=>genres.includes(r.genre))??subset[0];
   const semantic=row.id===hit?.row.id;
   used.push({...row,count:subset.length,match:semantic?'semantic':genres.includes(row.genre)?'genre':'mechanic',
    ...(semantic?{similarity:hit.score}:{})});
   links.push({from:'lesson:'+row.id,relation:'tested_in',to:row.genre},
    {from:'lesson:'+row.id,relation:'tested_mechanic',to:mechanic,outcome});
  }
 }
 // Matching uses whole genre/mechanic pairs, before M8 samples representatives.
 const ids=new Set(matched.map(r=>r.id));
 const patterns=planPatterns((index?.patterns??patternConfidence(matched)).filter(p=>ids.has(p.evidence[0])),genres);
 for(const p of patterns)links.push({from:'pattern:'+p.id,relation:'tested_mechanic',to:p.mechanic,level:p.level});
 return {lessons:used,patterns};
}
