#!/usr/bin/env node
// Offline audits of exported test fixtures only. Never launch a game or edit saves.
import fs from 'node:fs';
import path from 'node:path';
import {isDeepStrictEqual as equal} from 'node:util';
import {gunzipSync} from 'node:zlib';
import {pathToFileURL} from 'node:url';
import {collect,validate} from './validate-data.mjs';

const fields=(object,names)=>object&&typeof object==='object'&&!Array.isArray(object)&&
 Object.keys(object).every(key=>names.includes(key));
const limit=16*1024*1024;
const text=v=>typeof v==='string'&&v.trim().length>0;
const pointer=v=>text(v)&&v.startsWith('/')&&v.length>1;
const list=v=>Array.isArray(v)&&v.length>0;
const scalar=v=>text(v)||Number.isSafeInteger(v);
function requireValid(ok){if(!ok)throw Error('INVALID_AUDIT_INPUT');}
function read(root,file){
 requireValid(text(file)&&!/[\\:\0]/.test(file));
 let target=root;
 for(const part of file.split('/')){
  requireValid(part&&part!=='.'&&part!=='..'&&!/[. ]$/.test(part)&&part.toLowerCase()!=='.git');
  target=path.join(target,part);
  requireValid(!fs.lstatSync(target).isSymbolicLink());
 }
 const stat=fs.statSync(target);
 requireValid(stat.isFile()&&stat.size<=limit);
 const raw=fs.readFileSync(target);
 const bytes=file.endsWith('.gz')?gunzipSync(raw,{maxOutputLength:limit}):raw;
 return new TextDecoder('utf8',{fatal:true}).decode(bytes).replace(/^\uFEFF/,'');
}

function dataAudit(plan,json,source,issue){
 requireValid(list(plan.tables)&&Array.isArray(plan.references??[])&&Array.isArray(plan.forbidden??[]));
 const tables=new Map();
 for(const table of plan.tables){
  requireValid(fields(table,['name','file','schema','rows','id']));
  const {name,file,schema,rows,id}=table;
  requireValid(text(name)&&!tables.has(name)&&pointer(rows)&&text(id));
  const doc=json(file);
  const errors=validate(json(schema),doc);
  if(errors.length)issue(name,'SCHEMA',errors.length);
  const items=collect(doc,rows);
  requireValid(items.length===1&&Array.isArray(items[0]));
  const ids=new Set();
  for(const row of items[0]){
   if(!row||typeof row!=='object'||Array.isArray(row)||!Object.hasOwn(row,id)||!scalar(row[id]))issue(name,'INVALID_ID');
   else if(ids.has(row[id]))issue(name,'DUPLICATE_ID');
   else ids.add(row[id]);
  }
  tables.set(name,{doc,ids});
 }
 for(const {from,values,to} of plan.references??[]){
  requireValid(tables.has(from)&&tables.has(to)&&pointer(values));
  const refs=collect(tables.get(from).doc,values);
  if(!refs.length)issue(from,'REFERENCE_MISSING');
  for(const ref of refs)if(!tables.get(to).ids.has(ref))issue(from,'DANGLING_REFERENCE');
 }
 for(const {file,literal} of plan.forbidden??[]){
  requireValid(text(literal));
  if(source(file).includes(literal))issue(file,'HARDCODED_LITERAL');
 }
}

function saveAudit(plan,json,issue){
 requireValid(pointer(plan.version_path)&&scalar(plan.target)&&list(plan.cases)&&list(plan.preserve)&&
  plan.preserve.every(pointer)&&list(plan.settlement)&&plan.settlement.every(pointer));
 const unchanged=plan.unchanged_on_settlement??[];
 requireValid(Array.isArray(unchanged)&&unchanged.every(pointer));
 const seen=new Set();
 for(const c of plan.cases){
  requireValid(text(c.id)&&!seen.has(c.id)&&scalar(c.from));
  seen.add(c.id);
  const files=[c.original,c.migrated,c.reloaded,c.recovered,c.settled,c.replayed];
  requireValid(files.every(text)&&new Set(files).size===files.length);
  const [original,migrated,reloaded,recovered,settled,replayed]=files.map(json);
  const value=(doc,p)=>{
   const values=collect(doc,p);
   if(values.length!==1){issue(c.id,'FIELD_MISSING');return;}
   return values[0];
  };
  if(value(original,plan.version_path)!==c.from)issue(c.id,'SOURCE_VERSION');
  for(const doc of [migrated,reloaded,recovered,settled,replayed])
   if(value(doc,plan.version_path)!==plan.target)issue(c.id,'TARGET_VERSION');
  for(const p of plan.preserve){
   const before=value(original,p);
   if(!equal(before,value(migrated,p)))issue(c.id,'MIGRATION_LOSS');
  }
  if(!equal(migrated,reloaded))issue(c.id,'ROUNDTRIP_CHANGED');
  if(!equal(migrated,recovered))issue(c.id,'RECOVERY_CHANGED');
  requireValid(c.expected&&plan.settlement.every(p=>Object.hasOwn(c.expected,p)));
  let changed=false;
  for(const p of plan.settlement){
   const once=value(settled,p);
   if(!equal(once,c.expected[p]))issue(c.id,'SETTLEMENT_RESULT');
   if(!equal(value(reloaded,p),once))changed=true;
  }
  for(const p of unchanged)if(!equal(value(reloaded,p),value(settled,p)))issue(c.id,'SETTLEMENT_CHANGED');
  if(!changed)issue(c.id,'SETTLEMENT_NOT_EXERCISED');
  if(!equal(settled,replayed))issue(c.id,'REPLAY_CHANGED');
 }
}

export function audit(mode,file){
 const root=fs.realpathSync(path.dirname(file));
 const source=name=>read(root,name);
 // Preserve wide integer IDs before Number rounding can merge adjacent saves.
 const json=name=>JSON.parse(source(name),mode==='save'?(_key,value,context)=>{
  if(typeof value!=='number'||Number.isSafeInteger(value)||Math.abs(value)<Number.MAX_SAFE_INTEGER)return value;
  requireValid(/^-?\d+$/.test(context.source));
  return BigInt(context.source);
 }:undefined);
 const plan=json(path.basename(file)),issues=[];
 const issue=(item,code,count=1)=>issues.push({item,code,count});
 requireValid(plan.version===1&&['data','save'].includes(mode));
 requireValid(fields(plan,mode==='data'?['version','tables','references','forbidden']:
  ['version','version_path','target','cases','preserve','settlement','unchanged_on_settlement']));
 if(mode==='data')dataAudit(plan,json,source,issue);
 else saveAudit(plan,json,issue);
 return {mode,ok:issues.length===0,issues};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const [mode,file,...extra]=process.argv.slice(2);
  if(!file||extra.length)throw Error();
  const report=audit(mode,file);
  console.log(JSON.stringify(report,null,2));
  if(!report.ok)process.exitCode=1;
 }catch{console.error('INVALID_AUDIT_INPUT: game-audit.mjs data|save PLAN.json');process.exitCode=2;}
}
