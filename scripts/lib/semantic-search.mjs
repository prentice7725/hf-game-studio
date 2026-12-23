import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {runtime,model,revision,engine,digest,encoder} from './semantic-model.mjs';
import {libraryPath} from './reference-graph.mjs';

const format=[model,revision,engine,'q8-mean-query-v1'].join('/');
const dimensions=384;
const valid=v=>Array.isArray(v)&&v.length===dimensions&&v.every(Number.isFinite)&&
 Math.abs(v.reduce((sum,x)=>sum+x*x,0)-1)<1e-4;
const dot=(a,b)=>a.reduce((sum,v,i)=>sum+v*b[i],0);
const compare=(a,b)=>a<b?-1:a>b?1:0;
export const threshold=0.875,margin=0.005;

// Both sides describe the same kind of experience, so E5 uses query: on both.
// Only document vectors are persisted. The query never enters the cache.
export async function search(index,text,{library=libraryPath(),encode,cacheRoot=path.join(runtime,'vectors')}={}){
 if(typeof text!=='string'||!text.trim()||text.length>8000)throw Error('INVALID_SEMANTIC_QUERY');
 const dir=path.join(cacheRoot,digest(path.resolve(library)));
 const embed=encode??await encoder();
 async function vector(input){
  const [v]=await embed(['query: '+input.trim().normalize('NFKC')]);
  if(!valid(v))throw Error('INVALID_EMBEDDING');
  return v;
 }
 async function document(input){
  const id=digest(JSON.stringify([format,input]));
  const file=path.join(dir,id+'.json');
  if(fs.existsSync(file)){
   let entry;
   try{entry=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(!(e instanceof SyntaxError))throw e;}
   if(valid(entry?.vector)&&entry.hash===digest(id+JSON.stringify(entry.vector)))return entry.vector;
  }
  const v=await vector(input);
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{
   fs.writeFileSync(tmp,JSON.stringify({vector:v,hash:digest(id+JSON.stringify(v))}),{flag:'wx',mode:0o600});
   fs.renameSync(tmp,file);
  }finally{fs.rmSync(tmp,{force:true});}
  return v;
 }
 const query=await vector(text);
 const results=[];
 for(const row of index.relations){
  const v=await document(row.experience??row.statement);
  const score=Number(Math.min(1,Math.max(-1,dot(query,v))).toFixed(5));
  results.push({row,score});
 }
 results.sort((a,b)=>b.score-a.score||compare(a.row.evidence,b.row.evidence)||
  compare(a.row.mechanic,b.row.mechanic)||compare(a.row.genre,b.row.genre));
 const top=results[0];
 const next=results.find(r=>r.row.mechanic!==top.row.mechanic);
 const reason=!top||top.score<threshold?'weak':!top.row.eligible?'unsupported':
  next&&top.score-next.score<margin?'ambiguous':
  results.some(r=>r.row.mechanic===top.row.mechanic&&r.row.kind==='anti-pattern')?'caution':'candidate';
 return {model,revision,threshold,margin,reason,results:results.slice(0,5)};
}
