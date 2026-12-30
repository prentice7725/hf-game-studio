#!/usr/bin/env node
// Local evidence inventory only. No task approvals or external review grants.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';

const kinds=new Map([
 ['unit','E1'],['simulation','E2'],['integration','E2'],
 ['scene','E3'],['preset','E3'],['input_replay','E4'],['human_play','E5']
]);
const levels=[...new Set(kinds.values())];
const text=v=>typeof v==='string'&&v.trim().length>0;
const positive=v=>Number.isSafeInteger(v)&&v>0;
const read=bytes=>JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/,''));

function readRun(root,ref){
 if(!text(ref?.file)||path.isAbsolute(ref.file)||ref.file.includes(':')||ref.file.split(/[\\/]/).includes('..')||
    !/\.json$/i.test(ref.file)||typeof ref.sha256!=='string'||!/^[a-f0-9]{64}$/.test(ref.sha256))
  throw Error('INVALID_PLAY_REFERENCE');
 const file=fs.realpathSync(path.join(root,ref.file)),rel=path.relative(root,file);
 if(path.isAbsolute(rel)||rel.split(path.sep)[0]==='..'||!fs.statSync(file).isFile())throw Error('PLAY_REFERENCE_OUTSIDE_ROOT');
 const bytes=fs.readFileSync(file);
 if(createHash('sha256').update(bytes).digest('hex')!==ref.sha256)throw Error('PLAY_EVIDENCE_CHANGED');
 return read(bytes);
}

// A partial run cannot establish a full playthrough. Keep reported failures visible.
function covers(run){
 switch(run.kind){
  case 'unit':case 'simulation':case 'integration':return positive(run.executed);
  case 'scene':case 'preset':return text(run.scene)&&text(run.observed);
  case 'input_replay':case 'human_play':
   if(run.start!=='beginning'||run.end!=='completion'||run.state_injected!==false||
      !text(run.observed)||!text(run.device))return false;
   if(run.kind==='input_replay')return run.channel==='game_input'&&positive(run.input_count);
   return run.by==='user'&&run.direct_play===true&&run.physical_device===true&&run.confirmed===true;
 }
}

export function playEvidence(report,dir){
 const {build,scope,play_evidence:refs,required_levels:required=[]}=report;
 if(!text(build)||!text(scope)||!Array.isArray(refs)||!Array.isArray(required)||
    required.some(level=>!levels.includes(level)))throw Error('INVALID_PLAY_REPORT');
 const root=fs.realpathSync(dir),seen=new Set();
 const results=Object.fromEntries(levels.map(level=>[level,{status:'PENDING',runs:[]}]));
 for(const ref of refs){
  const run=readRun(root,ref);
  if(run?.build!==build||run.scope!==scope)throw Error('PLAY_CONTEXT_MISMATCH');
  if(!kinds.has(run.kind)||!['pass','fail','unknown'].includes(run.status))throw Error('INVALID_PLAY_RUN');
  if(seen.has(ref.sha256))throw Error('DUPLICATE_PLAY_RUN');
  seen.add(ref.sha256);
  const status=run.status==='fail'?'FAIL':run.status==='pass'&&covers(run)?'PASS':'PENDING';
  results[kinds.get(run.kind)].runs.push({kind:run.kind,sha256:ref.sha256,status});
 }
 for(const result of Object.values(results)){
  const {runs}=result;
  if(runs.some(r=>r.status==='FAIL'))result.status='FAIL';
  else if(runs.length&&runs.every(r=>r.status==='PASS'))result.status='PASS';
 }
 const highest_verified=levels.findLast(level=>results[level].status==='PASS')??null;
 const missing=required.filter(level=>results[level].status!=='PASS');
 return {build,scope,levels:results,highest_verified,unmet_required:missing,
  ok:!missing.length&&!levels.some(level=>results[level].status==='FAIL')};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const [file,...rest]=process.argv.slice(2);
  if(!file||rest.length)throw Error('play-evidence.mjs REPORT.json');
  const result=playEvidence(read(fs.readFileSync(file)),path.dirname(file));
  console.log(JSON.stringify(result,null,2));
  if(!result.ok)process.exitCode=1;
 }catch(e){console.error(e.message);process.exitCode=2;}
}
