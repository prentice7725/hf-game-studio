import {createHash} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {pathToFileURL} from 'node:url';

const obj=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
const text=x=>typeof x==='string'&&x.trim();
const digest=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const key=(id,seed)=>JSON.stringify([id,seed]);
const fields=['rules_version','feature_flags','content_hash','initial_state','input_sequence','events','result_hash'];
function missing(reason){throw Error('RUNTIME_PARITY_UNVERIFIED: '+reason);}
function index(report,role){
 if(report?.role!==role||!text(report.build)||!Array.isArray(report.cases)||!report.cases.length)missing(role);
 const rows=new Map();
 for(const c of report.cases){
  if(!text(c?.id)||!Number.isSafeInteger(c.seed)||rows.has(key(c.id,c.seed)))missing('case id/seed');
  if(!text(c.rules_version)||!obj(c.feature_flags)||!Object.keys(c.feature_flags).length||
     !digest(c.content_hash)||!digest(c.result_hash)||!obj(c.initial_state)||!Object.keys(c.initial_state).length||
     !Array.isArray(c.input_sequence)||!Array.isArray(c.events)||!c.events.length||
     !c.events.every(e=>Number.isSafeInteger(e?.turn)&&e.turn>=0&&text(e.type)))missing(c.id);
  rows.set(key(c.id,c.seed),c);
 }
 return rows;
}

export function compareParity(game,simulation){
 const a=index(game,'game'),b=index(simulation,'simulation');
 if(a.size!==b.size)missing('case count');
 const failures=[];
 for(const [k,left] of a){
  const right=b.get(k);
  if(!right)missing('case or seed '+left.id);
  for(const field of fields){
   if(equal(left[field],right[field]))continue;
   const failure={id:left.id,seed:left.seed,field};
   if(field==='events'){
    const i=left.events.findIndex((event,n)=>!equal(event,right.events[n]));
    const at=i<0?left.events.length:i;
    const e=left.events[at]??right.events[at];
    Object.assign(failure,{index:at,turn:e.turn,unit_id:e.unit_id,type:e.type});
   }else if(field==='feature_flags'){
    failure.flags=[...new Set([...Object.keys(left[field]),...Object.keys(right[field])])].filter(f=>!equal(left[field][f],right[field][f]));
   }
   failures.push(failure);
   break;
  }
 }
 return {status:failures.length?'RUNTIME_PARITY_FAILED':'PASS',game:game.build,simulation:simulation.build,cases:a.size,failures};
}

export function parityPaths(spec){
 const valid=p=>text(p)&&!p.startsWith('-')&&!/[\\:\0\r\n]/.test(p)&&p.endsWith('.json')&&p.split('/').every(x=>x&&x!=='.'&&x!=='..');
 if(!obj(spec)||Object.keys(spec).some(k=>!['reference','candidate'].includes(k))||
    !valid(spec.reference)||!valid(spec.candidate)||spec.reference===spec.candidate)missing('reference/candidate JSON paths');
 return [spec.reference,spec.candidate];
}

export function loadParity(spec){
 const [game,simulation]=parityPaths(spec).map(f=>{
  const file=fs.realpathSync(f),rel=path.relative(process.cwd(),file);
  if(path.isAbsolute(rel)||rel.startsWith('..'+path.sep))missing('outside project');
  return JSON.parse(fs.readFileSync(file,'utf8'));
 });
 const report=compareParity(game,simulation);
 const rows=index(simulation,'simulation');
 return {report,requireModel(file){
  if(!digest(simulation.model_sha256)||simulation.model_sha256!==createHash('sha256').update(fs.readFileSync(file)).digest('hex'))missing('model_sha256');
 },requireSample(id,seed,input,metrics){
  if(report.failures.length)throw Error('RUNTIME_PARITY_FAILED '+JSON.stringify(report.failures[0]));
  const row=rows.get(key(id,seed));
  if(!row||!equal(row.input,input)||!equal(row.metrics,metrics))missing('sample '+id+' seed='+seed);
 }};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const [reference,candidate,...rest]=process.argv.slice(2);
  if(rest.length)missing('expected two reports');
  const {report}=loadParity({reference,candidate});
  console.log(JSON.stringify({...report,failures:report.failures.slice(0,10)}));
  if(report.failures.length)process.exitCode=1;
 }catch(e){console.error(e.message);process.exitCode=2;}
}
