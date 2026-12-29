// Explicit, local import. The shared graph gets a curated summary and hashes,
// never replay files, raw player observations, repository paths or commands.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {contractHash,fileHash,normalizeEvidence} from './lib/execution.mjs';
import {recordOnce,closedData,readings,experimentSummary,observationData,pending,resolveBatch,submit,summarize} from './lib/lesson-flow.mjs';
import {executionState} from './task.mjs';
import {lintExperiment} from './experiment.mjs';
import {libraryPath} from './lib/reference-graph.mjs';
import {patternConfidence} from './lib/pattern-confidence.mjs';
import {checkMeta,lessons,lessonHistory,withdrawLesson} from './lib/lesson-store.mjs';

const read=f=>JSON.parse(fs.readFileSync(f,'utf8').replace(/^\uFEFF/,''));
const text=s=>typeof s==='string'&&s.trim();
function playtest(report,check,base){
 const ids=['loop','choice','retry'];
 if(!text(report.build)||!Array.isArray(report.checks)||report.checks.length!==3||
    !ids.every(id=>report.checks.some(c=>c.id===id))||!ids.includes(check))throw Error('INVALID_PLAYTEST_REPORT');
 const c=report.checks.find(c=>c.id===check);
 if(!['pass','fail','unknown'].includes(c.status)||![c.expected,c.observed,c.next,c.evidence].every(text)||
    !/^[a-f0-9]{64}$/.test(c.sha256))throw Error('PLAYTEST_EVIDENCE_REQUIRED');
 const file=path.resolve(base,c.evidence);
 const stat=fs.lstatSync(file);
 if(!stat.isFile()||!stat.size||fileHash(file)!==c.sha256)
  throw Error('PLAYTEST_EVIDENCE_CHANGED');
 const {evidence,...values}=c;
 return {kind:'playtest',outcome:{pass:'supported',fail:'refuted',unknown:'inconclusive'}[c.status],
  source:contractHash(['report',report.build,check,c.sha256]),proof:contractHash(values)};
}
function taskResult(input,ac,repo,env,type){
 if(!/^AC[0-9]+$/.test(ac))throw Error('AC_REQUIRED');
 const {state,current}=executionState(input,{repo,env});
 if(!current||!state.verify.ok||state.held)throw Error('VERIFICATION_CHANGED');
 const matches=(state.observations??[]).filter(r=>r.verification_id===state.verify.id&&r.ac===ac&&(!type||r.type===type)&&['playtest','human'].includes(r.type));
 if(matches.length!==1)throw Error('CURRENT_OBSERVATION_REQUIRED');
 const r=matches[0],item=normalizeEvidence(r,state.plan,repo);
 if(item.type==='playtest'&&(item.sha256!==r.sha256||!item.inputs.length))throw Error('PLAYTEST_EVIDENCE_CHANGED');
 return observationData(input,state,item);
}
export function record(file,meta,{repo=process.cwd(),library=libraryPath(),env=process.env,check,ac,type}={}){
 checkMeta(meta);
 repo=fs.realpathSync(repo);
 const doc=read(file);
 let data;
 if(type!==undefined&&(!doc.task_id||!['human','playtest'].includes(type)))throw Error('INVALID_EVIDENCE_TYPE');
 if(doc.task_id){
  if(check!==undefined)throw Error('INVALID_SELECTOR');
  data=taskResult(doc,ac,repo,env,type);
 }else if(doc.checks){
  if(ac!==undefined)throw Error('INVALID_SELECTOR');
  data=playtest(doc,check,path.dirname(file));
 }else{
  if(ac!==undefined||check!==undefined)throw Error('INVALID_SELECTOR');
  if(!doc.verdict)throw Error('CLOSED_EXPERIMENT_REQUIRED');
  const errors=lintExperiment(doc,{repo,file});
  if(errors.length)throw Error('INVALID_EXPERIMENT: '+errors.join('; '));
  data=closedData(doc);
  const old=lessons(library).find(r=>r.project===meta.project&&r.source===data.source);
  if(old?.id===contractHash({...meta,...data,proof:contractHash(doc)}))
   return {added:false,id:old.id,kind:old.kind,outcome:old.outcome};
  const {row}=experimentSummary(doc,{project:meta.project,genre:meta.genre,mechanic:meta.mechanic,
   hypothesis:meta.hypothesis,falsified_if:meta.falsified_if,retest:meta.retest});
  data.falsified_if=row.falsified_if;
 }
 return recordOnce(library,{...meta,...data});
}

// Standalone reports and closed experiments share the task evidence queue.
// Only controlled metadata and numeric measurements can leave the project.
export function collect(files,{library=libraryPath(),repo=process.cwd(),profile}={}){
 repo=fs.realpathSync(repo);
 const config=path.join(repo,'design','learning.json');
 const defaults=profile??(fs.existsSync(config)?read(config):{project:'game-'+contractHash(repo).slice(0,12)});
 const items=[];
 function attempt(index,selector,fn){
  try{items.push({index,selector,...fn()});}
  catch(e){items.push({index,selector,status:'ERROR',error:e.message});}
 }
 files.forEach((file,index)=>{
  let doc;
  try{doc=read(file);}catch(e){items.push({index,status:'ERROR',error:e.message});return;}
  if(doc?.checks){
   for(const check of ['loop','choice','retry'])attempt(index,check,()=>{
    const item=doc.checks.find(x=>x.id===check);
    if(item?.status==='unknown'&&!item.evidence)return {status:'NO_EVIDENCE'};
    const data=playtest(doc,check,path.dirname(file));
    return submit(library,summarize(data,defaults,check,check,readings(item.observed)));
   });
  }else attempt(index,'experiment',()=>{
   if(!doc?.verdict)throw Error('CLOSED_EXPERIMENT_REQUIRED');
   const errors=lintExperiment(doc,{repo,file});
   if(errors.length)throw Error('INVALID_EXPERIMENT: '+errors.join('; '));
   return submit(library,experimentSummary(doc,defaults));
  });
 });
 return {items,pending:pending(library)};
}

export function runLessons([cmd,...args]){
 const opts={},files=[];
 for(let i=0;i<args.length;i++){
  if(!args[i].startsWith('--')){files.push(args[i]);continue;}
  const key=args[i].slice(2);
  if(!['repo','library','profile','check','ac','type','genre','mechanic','reason'].includes(key)||opts[key]||!args[i+1]||args[i+1].startsWith('--'))throw Error('INVALID_OPTION');
  opts[key]=args[++i];
 }
 const library=opts.library??libraryPath();
 const only=(...keys)=>Object.keys(opts).every(k=>k==='library'||keys.includes(k));
 if(cmd==='withdraw'&&files.length===1&&only('reason'))return withdrawLesson(library,files[0],opts.reason);
 if(opts.reason)throw Error('INVALID_OPTION');
 if(cmd==='pending'&&!files.length&&only())return pending(library);
 if(cmd==='resolve'&&files.length===1&&only())return resolveBatch(library,read(files[0]));
 if(cmd==='collect'&&files.length&&only('repo','profile')){
  const result=collect(files,{...opts,profile:opts.profile?read(opts.profile):undefined});
  if(result.items.some(i=>i.status==='ERROR'))process.exitCode=1;
  return result;
 }
 if(opts.profile)throw Error('INVALID_PROFILE_OPTION');
 if(cmd==='record'&&files.length===2&&!opts.genre&&!opts.mechanic)return record(files[0],read(files[1]),opts);
 if(['query','patterns','history'].includes(cmd)&&!files.length&&only('genre','mechanic')){
  const rows=(cmd==='history'?lessonHistory(library):lessons(library)).filter(r=>(!opts.genre||opts.genre===r.genre)&&(!opts.mechanic||opts.mechanic===r.mechanic));
  return cmd==='patterns'?patternConfidence(rows):rows;
 }
 throw Error('lessons.mjs collect SOURCE.json ... [--profile FILE] | pending | resolve ANSWERS.json | record SOURCE.json META.json [--repo GAME] [--check choice | --ac AC2 [--type playtest|human]] | withdraw LESSON_ID --reason duplicate|invalid-evidence|misclassified|obsolete | history | query | patterns [--genre ID] [--mechanic ID] [--library DIR]');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{console.log(JSON.stringify(runLessons(process.argv.slice(2)),null,2));}
 catch(e){console.error(e.message);process.exitCode=2;}
}
