import {loadParity} from './runtime-parity.mjs';
// node tools/hfgs/balance-sweep.mjs experiment.json model.mjs [--seed N]
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {isDeepStrictEqual} from 'node:util';

const record=x=>!!x&&typeof x==='object'&&!Array.isArray(x);
const average=xs=>xs.reduce((a,b)=>a+b,0)/xs.length;
function distribution(xs){
 if(!Number.isFinite(average(xs)))throw Error('평균이 수치 범위를 벗어남');
 const sorted=[...xs].sort((a,b)=>a-b);
 const quantile=p=>sorted[Math.ceil(sorted.length*p)-1];
 return {mean:average(xs),p10:quantile(.1),p50:quantile(.5),p90:quantile(.9)};
}

export async function sweep({start=1,count,variants,targets={},runtime_parity},simulate,replay,modelFile){
 const parity=runtime_parity===undefined?null:loadParity(runtime_parity);
 if(parity){if(!modelFile)throw Error('RUNTIME_PARITY_UNVERIFIED: model');parity.requireModel(modelFile);}
 if(!Number.isSafeInteger(start)||!Number.isInteger(count)||count<1||count>10000||!Number.isSafeInteger(start+count-1)||
  !Array.isArray(variants)||variants.length<2||variants.length>32||
  variants.some(v=>typeof v?.id!=='string'||!v.id.trim()||!record(v.input))||
  new Set(variants.map(v=>v.id)).size!==variants.length||!record(targets))throw Error('시드 범위 또는 비교안 오류');
 for(const range of Object.values(targets))
  if(!Array.isArray(range)||range.length!==2||!range.every(Number.isFinite)||range[0]>range[1])throw Error('평균 목표 범위 오류');
 if(replay!==undefined&&(!Number.isSafeInteger(replay)||replay<start||replay>start+count-1))throw Error('실험 범위 밖 시드');
 let fields;
 const failures=[],results=[];
 const seeds=replay===undefined?Array.from({length:count},(_,i)=>start+i):[replay];
 const series=[];
 for(const {id,input} of variants){
  const samples=[];
  for(const seed of seeds){
   const run=async()=>structuredClone(await simulate(structuredClone(input),seed,id));
   try{
    const sample=await run();
    if(!record(sample)||!Object.keys(sample).length||!Object.values(sample).every(Number.isFinite))throw Error('유한한 수치 지표 필요');
    fields??=Object.keys(sample).sort();
    if(!isDeepStrictEqual(fields,Object.keys(sample).sort()))throw Error('비교안의 지표 불일치');
    if(!isDeepStrictEqual(sample,await run()))throw Error('비결정적 결과');
    parity?.requireSample(id,seed,input,sample);
    samples.push(sample);
   }catch(e){throw Error(id+' seed='+seed+' '+e.message);}
  }
  for(const key of Object.keys(targets))if(!fields.includes(key))throw Error('목표 지표 없음: '+key);
  const metrics=Object.fromEntries(fields.map(key=>{
   const values=samples.map(s=>s[key]);
   const stats=distribution(values);
   const range=Object.hasOwn(targets,key)&&targets[key];
   if(replay===undefined&&range&&(stats.mean<range[0]||stats.mean>range[1]))failures.push({id,key,range,mean:stats.mean});
   if(series.length){
    const delta=values.map((v,i)=>v-series[0][i][key]);
    if(!delta.every(Number.isFinite))throw Error('비교 차이가 수치 범위를 벗어남');
    const extreme=delta.reduce((best,n,i)=>Math.abs(n)>Math.abs(delta[best])?i:best,0);
    stats.paired={mean:average(delta),higher:delta.filter(x=>x>0).length,lower:delta.filter(x=>x<0).length,
     max_abs_seed:seeds[extreme],delta:delta[extreme]};
   }
   return [key,stats];
  }));
  results.push({id,metrics,...(replay===undefined?{}:{sample:samples[0]})});
  series.push(samples);
 }
 return {start:seeds[0],count:seeds.length,baseline:variants[0].id,results,failures};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const [file,model,flag,n,...extra]=process.argv.slice(2);
  if(!model||extra.length||(flag!==undefined&&(flag!=='--seed'||!/^[-]?\d+$/.test(n))))throw Error('balance-sweep.mjs experiment.json model.mjs [--seed N]');
  const config=JSON.parse(fs.readFileSync(file,'utf8'));
  const {simulate}=await import(pathToFileURL(path.resolve(model)));
  const report=await sweep(config,simulate,flag?Number(n):undefined,model);
  console.log(JSON.stringify(report,null,2));
  if(report.failures.length)process.exitCode=1;
 }catch(e){console.error(e.message);process.exitCode=e.message.includes('RUNTIME_PARITY_FAILED')?1:2;}
}
