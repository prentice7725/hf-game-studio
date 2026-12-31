// Immutable, local snapshots. Decisions publish the exact reviewed digest.
// No log paths, player messages, replay inputs or commands are copied.
import fs from 'node:fs';
import path from 'node:path';
import {contractHash} from './execution.mjs';
import {redactText} from './redaction.mjs';
import {patternId} from './pattern-confidence.mjs';
import {checkMeta,lessonHistory,saveLesson,withLessonLock,keyOf,snapshot,reviewDir as dir} from './lesson-store.mjs';

const catalog=JSON.parse(fs.readFileSync(new URL('./game-knowledge.json',import.meta.url),'utf8'));
const labels={loop:'플레이 흐름',choice:'선택에 따른 결과 차이',retry:'재시작',
 playtest:'플레이 경로',human:'사용자 평가',experiment:'실험 측정'};
const results={supported:'기대 조건 충족',refuted:'기대 조건 미충족',inconclusive:'판단 유보'};
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const write=(file,v)=>fs.writeFileSync(file,JSON.stringify(v,null,2)+'\n',{mode:0o600,flag:'wx'});
const exact=(o,keys)=>o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).every(k=>keys.includes(k));

export function summarize(data,profile,selector,context,detail=''){
 const target=profile?.targets?.[selector]??{};
 const allowed=['genre','mechanic','hypothesis','retest','review','falsified_if'];
 if(!exact(profile,['project','targets',...allowed])||!exact(target,allowed))throw Error('INVALID_LEARNING_PROFILE');
 const {project,genre=null,mechanic=null,review=false,hypothesis,retest,falsified_if}={...profile,...target};
 if(typeof review!=='boolean'||!labels[context])throw Error('INVALID_LEARNING_PROFILE');
 const m=catalog.mechanics.find(x=>x.id===mechanic);
 if(mechanic!==null&&!m)throw Error('UNKNOWN_LESSON_MECHANIC');
 const topic=labels[context];
 const meta={project,genre,mechanic,hypothesis:hypothesis??(m?m.name+' · ':'')+topic+'의 사전 기대 조건을 만족한다.',
  ...(falsified_if!==undefined?{falsified_if}:{}),
  summary:topic+' — '+results[data.outcome]+detail,
  retest:retest??(context==='human'?'같은 장면을 다시 플레이하고 사용자의 판단과 이유를 확인한다.':
   context==='choice'?'시작 조건을 고정하고 행동 하나만 바꿔 결과와 다음 선택지를 비교한다.':
   context==='retry'?'실패 후 재시작해 초기 상태와 중복 보상을 확인한다.':m?.check??'같은 조건에서 기존 측정을 반복한다.')};
 checkMeta({...meta,genre:genre??catalog.genres[0].id,mechanic:mechanic??'state'});
 return {row:{...meta,...data},review};
}

// A manual import must respect queued decisions and the same source identity
// as automatic collection, even if the caller supplies a different mechanic.
export function recordOnce(library,row){
 return withLessonLock(library,()=>recordLocked(library,row));
}
function recordLocked(library,row){
 const key=keyOf(row),prior=snapshot(library,key);
 if(prior&&prior.decision!=='approve')throw Error('LESSON_REVIEW_'+(prior.decision?'DISMISSED':'PENDING'));
 const history=lessonHistory(library).filter(r=>keyOf(r)===key);
 const active=history.find(r=>r.status==='ACTIVE');
 if(history.length&&!active&&history.every(r=>r.status==='WITHDRAWN'))throw Error('LESSON_WITHDRAWN');
 if(prior&&prior.approvedId!==contractHash(row))throw Error('LESSON_SOURCE_CONFLICT');
 if(history.length&&active?.id!==contractHash(row))throw Error('LESSON_SOURCE_CONFLICT');
 return saveLesson(library,row);
}

export function pending(library){
 const folder=dir(library);
 if(!fs.existsSync(folder))return [];
 return fs.readdirSync(folder).sort().filter(f=>/^[a-f0-9]{64}\.json$/.test(f))
  .map(f=>snapshot(library,f.slice(0,-5))).filter(s=>!s.decision);
}

export function submit(library,item){
 return withLessonLock(library,()=>submitLocked(library,item));
}
function submitLocked(library,{row,review,previousId}){
 const key=keyOf(row);
 const previous=snapshot(library,key);
 const history=lessonHistory(library),matches=history.filter(r=>keyOf(r)===key);
 if(matches.some(r=>r.status==='CONFLICT'))throw Error('LESSON_SOURCE_CONFLICT');
 const idMatches=id=>id===contractHash(row)||id===previousId;
 if(previous){
  if(!idMatches(contractHash(previous.row)))throw Error('LESSON_SOURCE_CONFLICT');
  if(previous.decision!=='approve')return {status:previous.decision?'DISMISSED':'PENDING',id:previous.id};
  const approved=matches.find(r=>r.id===previous.approvedId);
  if(!approved)throw Error('INVALID_REVIEW_RECEIPT');
  if(approved.status==='WITHDRAWN')return {status:'WITHDRAWN',id:previous.id,lesson:approved.id};
  return {status:'EXISTS',id:previous.id};
 }
 if(matches.length&&matches.every(r=>r.status==='WITHDRAWN')){
  const prior=matches.find(r=>idMatches(r.id));
  if(!prior)throw Error('LESSON_WITHDRAWN');
  return {status:'WITHDRAWN',id:prior.id};
 }
 const existing=history.filter(r=>r.status==='ACTIVE');
 const prior=existing.find(r=>keyOf(r)===key);
 if(prior){
  if(!idMatches(prior.id))throw Error('LESSON_SOURCE_CONFLICT');
  return {status:'EXISTS',id:prior.id};
 }
 const reasons=[];
 if(!row.genre||!row.mechanic)reasons.push('CLASSIFY');
 if(review)reasons.push('REQUESTED');
 if(row.outcome==='inconclusive')reasons.push('INCONCLUSIVE');
 if(row.kind==='human-experiment')reasons.push('HUMAN_INTERPRETATION');
 if(row.outcome!=='inconclusive'&&existing.some(r=>r.genre===row.genre&&r.mechanic===row.mechanic&&
  patternId(r)===patternId(row)&&r.outcome!=='inconclusive'&&r.outcome!==row.outcome))reasons.push('CONFLICT');
 if(!reasons.length){
  const saved=saveLesson(library,row);
  return {status:saved.added?'SAVED':'EXISTS',id:saved.id};
 }
 fs.mkdirSync(dir(library),{recursive:true,mode:0o700});
 const id=contractHash({row,reasons});
 write(path.join(dir(library),key+'.json'),{id,row,reasons});
 return {status:'PENDING',id,reasons};
}

// Validate all requested IDs before applying a partial or complete batch.
// Publishing before writing the receipt makes interruption retries idempotent.
export function resolveBatch(library,answers){
 return withLessonLock(library,()=>resolveLocked(library,answers));
}
function resolveLocked(library,answers){
 if(!Array.isArray(answers)||!answers.length)throw Error('DECISIONS_REQUIRED');
 const open=new Map(pending(library).map(s=>[s.id,s]));
 const seen=new Set();
 for(const a of answers){
  const row=open.get(a?.id)?.row;
  const missing=row&&a.decision==='approve'?['genre','mechanic'].filter(k=>!row[k]):[];
  if(!exact(a,['id','decision',...missing])||!open.has(a.id)||seen.has(a.id)||!['approve','dismiss'].includes(a.decision))
   throw Error('INVALID_OR_STALE_DECISION');
  if(a.decision==='approve'){
   const {source,proof,kind,outcome,...meta}=row;
   checkMeta({...meta,...Object.fromEntries(missing.map(k=>[k,a[k]]))});
  }
  const intent=path.join(dir(library),keyOf(row)+'.intent');
  if(fs.existsSync(intent)&&(!fs.lstatSync(intent).isFile()||contractHash(read(intent))!==contractHash(a)))throw Error('DECISION_CONFLICT');
  seen.add(a.id);
 }
 const resolved=answers.map(a=>{
  const {row}=open.get(a.id);
  const key=keyOf(row),intent=path.join(dir(library),key+'.intent');
  // Persist the decision before publishing. An interrupted process can replay
  // the same answer only, without an orphaned process lock.
  try{write(intent,a);}catch(e){
   if(e.code!=='EEXIST'||contractHash(read(intent))!==contractHash(a))throw Error('DECISION_CONFLICT');
  }
  const fresh=snapshot(library,key);
  if(fresh.id!==a.id||fresh.decision)throw Error('INVALID_OR_STALE_DECISION');
  const saved=a.decision==='approve'?saveLesson(library,{...row,genre:row.genre??a.genre,mechanic:row.mechanic??a.mechanic}):null;
  write(path.join(dir(library),key+'.decision'),a);
  return {...a,lesson:saved?.id};
 });
 return {resolved,pending:pending(library)};
}

export function observationData(input,state,item){
 const {ac,type}=item;
 if(type==='playtest'&&!item.inputs.length)throw Error('PLAYTEST_INPUTS_REQUIRED');
 return {kind:type,outcome:item.decision==='confirmed'?'supported':'refuted',
  source:contractHash(['task',input.task_id,state.verify.id,ac,type]),proof:contractHash(item)};
}
// Keep only numeric readings with known game units, never arbitrary prose.
export function readings(text){
 const values=String(text).match(/(?<![\d.,+-])(?:재고 |점수 |시드 )?[+-]?\d{1,6}(?:\.\d{1,3})?(?:코인|턴|점|개|초|회|%|ms|fps)/g)??[];
 return values.length?' · 관찰값 '+values.slice(0,6).join(', '):'';
}
function measurementSummary(id,measures){
 const pairs=Object.entries(measures);
 const values=pairs.filter(([key,v])=>/^M\d{1,6}$/.test(key)&&typeof v==='string'&&/^-?\d{1,6}(?:\.\d{1,5})?(?:%|ms|s|fps|회|점)?$/.test(v))
  .slice(0,5).map(([key,v])=>key+'='+v);
 return ' · '+id+' · 측정 '+pairs.length+'건'+(values.length?' ('+values.join(', ')+')':'');
}
export function closedData(doc){
 const {verdict,...card}=doc;
 return {kind:doc.measures.some(m=>m.type==='human')?'human-experiment':doc.rung,outcome:verdict.result,
  source:contractHash(['experiment',doc.id]),proof:contractHash([card,verdict.result,verdict.measures])};
}
// Check both design statements and any curated retest before sharing.
function statement(value){
 // Match paths after punctuation as well as whitespace. Keep dates and ratios.
 const pathLike=/(?:[A-Za-z]:[\\/]|https?:\/\/|[\\\r\n]|(?:^|[^\p{L}\p{N}_])(?:~|\.\.?)?\/(?=\S)|[\p{L}\p{N}_.-]+\/(?:[\p{L}\p{N}_.-]+\/)*[\p{L}\p{N}_-]+\.[\p{L}\p{N}]+|[\p{L}_-][\p{L}\p{N}_.-]*\/[\p{L}\p{N}_.-]+\/[\p{L}\p{N}_.-]+)/u;
 if(typeof value!=='string'||value.length>300||redactText(value)!==value||pathLike.test(value))
  throw Error('EXPERIMENT_LESSON_PROFILE_REQUIRED');
 return value.trim().replaceAll('<=','≤').replaceAll('>=','≥').replaceAll('<','＜').replaceAll('>','＞');
}
export function experimentSummary(doc,profile){
 const data=closedData(doc);
 const values=Object.fromEntries(doc.measures.map(m=>[m.id,m.type==='human'?'':doc.verdict.measures[m.id]]));
 const detail=measurementSummary(doc.id,values);
 const target=profile.targets?.[doc.id]??{};
 if(!exact(target,['genre','mechanic','hypothesis','retest','review','falsified_if']))throw Error('INVALID_LEARNING_PROFILE');
 const effective={...profile,targets:{...profile.targets,[doc.id]:{...target,
  ...(target.retest!==undefined||profile.retest!==undefined?{retest:statement(target.retest??profile.retest)}:{}),
  hypothesis:statement(target.hypothesis??profile.hypothesis??doc.hypothesis),
  falsified_if:statement(target.falsified_if??profile.falsified_if??doc.falsified_if)
 }}};
 const summary=summarize(data,effective,doc.id,'experiment',detail);
 // Older snapshots used the same proof but lacked the two card statements.
 // Accept only that exact previous projection, without rewriting any record.
 if(profile.falsified_if===undefined&&target.falsified_if===undefined)
  summary.previousId=contractHash(summarize(data,profile,doc.id,'experiment',detail).row);
 return summary;
}
export function onObservation(input,state,item,library){
 if(!input.learning||!['playtest','human','experiment_result'].includes(item.type))return;
 const profile=input.learning;
 if(item.type==='experiment_result'){
  const doc=JSON.parse(fs.readFileSync(path.join(state.repo,state.plan.execution.experiment),'utf8'));
  const result=item.result==='rejected'?'refuted':item.result;
  const measures=Object.fromEntries(item.measurements.map(m=>[m.id,m.actual]));
  return submit(library,experimentSummary({...doc,verdict:{result,measures}},profile));
 }
 const detail=item.type==='playtest'?' · 입력 '+item.inputs.length+'단계'+readings(item.actual):'';
 return submit(library,summarize(observationData(input,state,item),profile,item.ac,item.type,detail));
}
