// Explicit, local import. The shared graph gets a curated summary and hashes,
// never replay files, raw player observations, repository paths or commands.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {contractHash,fileHash,normalizeEvidence} from './lib/execution.mjs';
import {executionState} from './task.mjs';
import {lintExperiment} from './experiment.mjs';
import {libraryPath} from './lib/reference-graph.mjs';
import {checkMeta,lessons,saveLesson} from './lib/lesson-store.mjs';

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
 return {kind:r.type,outcome:item.decision==='confirmed'?'supported':'refuted',
  source:contractHash(['task',input.task_id,state.verify.id,ac,r.type]),proof:contractHash(item)};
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
  data={kind:doc.measures.some(m=>m.type==='human')?'human-experiment':doc.rung,outcome:doc.verdict.result,source:contractHash(['experiment',doc.id]),proof:contractHash(doc)};
 }
 return saveLesson(library,{...meta,...data});
}

function main([cmd,...args]){
 const opts={},files=[];
 for(let i=0;i<args.length;i++){
  if(!args[i].startsWith('--')){files.push(args[i]);continue;}
  const key=args[i].slice(2);
  if(!['repo','library','check','ac','type','genre','mechanic'].includes(key)||opts[key]||!args[i+1]||args[i+1].startsWith('--'))throw Error('INVALID_OPTION');
  opts[key]=args[++i];
 }
 if(cmd==='record'&&files.length===2&&!opts.genre&&!opts.mechanic)return record(files[0],read(files[1]),opts);
 if(cmd==='query'&&!files.length&&!opts.ac&&!opts.type&&!opts.check&&!opts.repo)
  return lessons(opts.library??libraryPath()).filter(r=>(!opts.genre||opts.genre===r.genre)&&(!opts.mechanic||opts.mechanic===r.mechanic));
 throw Error('lessons.mjs record SOURCE.json META.json [--repo GAME] [--check choice | --ac AC2 [--type playtest|human]] | query [--genre ID] [--mechanic ID] [--library DIR]');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{console.log(JSON.stringify(main(process.argv.slice(2)),null,2));}
 catch(e){console.error(e.message);process.exitCode=2;}
}
