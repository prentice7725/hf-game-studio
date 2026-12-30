import {loadParity} from './runtime-parity.mjs';
// node tools/hfgs/simulation-runner.mjs vectors.json model.mjs [results.json ...]
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const record=v=>v&&typeof v==='object'&&!Array.isArray(v);
const metrics=v=>record(v)&&Object.keys(v).length>0&&Object.values(v).every(Number.isFinite);
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));

export function validateSuite({cases,tolerance=0}){
 if(!Number.isFinite(tolerance)||tolerance<0||!Array.isArray(cases)||!cases.length)throw Error('cases 또는 tolerance 오류');
 const ids=new Set();
 for(const c of cases){
  if(typeof c?.id!=='string'||!c.id.trim()||ids.has(c.id)||!Number.isSafeInteger(c.seed)||!record(c.input)||!metrics(c.expected))
   throw Error('잘못되거나 중복된 벡터: '+c?.id);
  ids.add(c.id);
 }
}

export async function runSuite(suite,simulate,parity,modelFile){
 validateSuite(suite);
 if(suite.runtime_parity!==undefined){
  if(parity)throw Error('DUPLICATE_RUNTIME_PARITY');
  parity=loadParity(suite.runtime_parity);
 }
 if(parity){if(!modelFile)throw Error('RUNTIME_PARITY_UNVERIFIED: model');parity.requireModel(modelFile);}
 const results={},failures=[];
 for(const {id,seed,input,expected} of suite.cases){
  const run=async()=>structuredClone(await simulate(structuredClone(input),seed,id));
  try{
   const actual=await run();
   parity?.requireSample(id,seed,input,actual);
   if(!metrics(actual))throw Error('출력은 유한한 수치 객체여야 함');
   if(!isDeepStrictEqual(actual,await run()))failures.push({id,seed,error:'비결정적 결과'});
   Object.defineProperty(results,id,{value:actual,enumerable:true});
   for(const [key,value] of Object.entries(expected)){
    if(!Object.hasOwn(actual,key)||Math.abs(actual[key]-value)>(suite.tolerance??0))
     failures.push({id,seed,key,expected:value,actual:actual[key]??null});
   }
  }catch(e){failures.push({id,seed,error:e?.message??String(e)});}
 }
 return {results,failures};
}

export function compareRuns(suite,first,other){
 const failures=[];
 for(const {id,seed} of suite.cases){
  const a=first[id],b=other[id];
  if(!metrics(a)||!metrics(b))continue; // runSuite reports missing results
  for(const key of new Set([...Object.keys(a),...Object.keys(b)]))
   if(!Object.hasOwn(a,key)||!Object.hasOwn(b,key)||Math.abs(a[key]-b[key])>(suite.tolerance??0))
    failures.push({id,seed,key,first:a[key],other:b[key]});
 }
 return failures;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const args=process.argv.slice(2);
  const summary=args[0]==='--summary';
  if(summary)args.shift();
  const single=args[0]==='--case';
  const id=single?args.splice(0,2)[1]:undefined;
  let parity;
  if(args[0]==='--parity'){
   const [,reference,candidate]=args.splice(0,3);
   parity=loadParity({reference,candidate});
  }
  const [file,...models]=args;
  if(!file||!models.length)throw Error('simulation-runner.mjs [--summary] [--case ID] vectors.json model.mjs|results.json [...]');
  const suite=read(file);
  validateSuite(suite);
  if(single){
   suite.cases=suite.cases.filter(c=>c.id===id);
   if(!suite.cases.length)throw Error('없는 벡터 ID: '+id);
  }
  let first;
  for(const model of models){
   if(!fs.existsSync(model)){
    console.error('모델 또는 결과 파일 없음: '+model);
    process.exitCode=1;
    continue;
   }
   let simulate;
   if(model.endsWith('.json')){
    const saved=read(model);
    simulate=(_,seed,id)=>saved[id];
   }else ({simulate}=await import(pathToFileURL(path.resolve(model)).href));
   if(typeof simulate!=='function')throw Error('simulate export 필요: '+model);
   const {results,failures}=await runSuite(suite,simulate,parity,model);
   if(first)failures.push(...compareRuns(suite,first,results));
   first??=results;
   const report=summary?{model,cases:suite.cases.length,failedCases:new Set(failures.map(f=>f.id)).size,
    failureCount:failures.length,failures:failures.slice(0,10)}:{model,results,failures};
   console.log(JSON.stringify(report));
   if(failures.length)process.exitCode=1;
  }
 }catch(e){console.error(e.message);process.exitCode=2;}
}
