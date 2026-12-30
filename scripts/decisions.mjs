#!/usr/bin/env node
// Read-only impact tracking. Source synchronization stays in sources.mjs.
import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {decisionRows} from './lib/decision-csv.mjs';
import {resolveRef,localPath,normalize,sha} from './lib/source-registry.mjs';

const exact=(v,keys)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).every(k=>keys.includes(k));
const text=s=>typeof s==='string'&&s.trim().length>0;
const digest=s=>typeof s==='string'&&/^[0-9a-f]{64}$/.test(s);
const list=a=>Array.isArray(a)&&a.length>0;
function check(ok,reason){if(!ok)throw Error(reason);}
function load(repo,file){
 const name=localPath(repo,file),stat=fs.statSync(name);
 check(stat.isFile()&&stat.size<=10*1024*1024,'INVALID_DECISION_FILE');
 return normalize(new TextDecoder('utf8',{fatal:true}).decode(fs.readFileSync(name)));
}

function impact(repo,item){
 const {area,file,contains=[],excludes=[],sha256}=item;
 check(exact(item,['area','file','contains','excludes','sha256'])&&text(area)&&text(file)&&[contains,excludes].every(a=>Array.isArray(a)&&a.every(text))&&
  (sha256===undefined||digest(sha256)),'INVALID_IMPACT');
 if(!fs.existsSync(localPath(repo,file)))return {area,file,status:'OUTDATED',reason:'FILE_MISSING'};
 const body=load(repo,file),actual=sha(body);
 const missing=contains.filter(s=>!body.includes(s)).length;
 const obsolete=excludes.filter(s=>body.includes(s)).length;
 const status=missing||obsolete?'OUTDATED':sha256===actual?'UPDATED':'REVIEW_REQUIRED';
 return {area,file,status,sha256:actual,missing,obsolete};
}

export function decisions({repo=process.cwd(),id}={}){
 const config=JSON.parse(load(repo,'design/decisions.json'));
 check(exact(config,['version','decisions','csv'])&&config.version===1&&list(config.decisions),'INVALID_DECISION_REGISTRY');
 const csv=config.csv===undefined?null:decisionRows(load(repo,config.csv));
 const seen=new Set(),replaced=new Map();
 for(const d of config.decisions){
  check(exact(d,['id','title','state','source','supersedes','impacts','csv_id','csv_sha256'])&&exact(d.source,['ref','version','sha256'])&&
   text(d.id)&&/^DEC-\d{4,}$/.test(d.id)&&!seen.has(d.id)&&
   (d.csv_id===undefined?text(d.title)&&d.csv_sha256===undefined:
    csv?.has(d.csv_id)&&d.title===undefined&&digest(d.csv_sha256))&&
   ['adopted','retired','deferred'].includes(d.state)&&text(d.source?.ref)&&list(d.impacts)&&
   (d.source.sha256===undefined||digest(d.source.sha256))&&
   (d.source.version===undefined||text(d.source.version)),'INVALID_DECISION');
  if(d.supersedes!==undefined){
   check(seen.has(d.supersedes)&&!replaced.has(d.supersedes),'INVALID_PREDECESSOR');
   replaced.set(d.supersedes,d.id);
  }
  seen.add(d.id);
 }
 check(id===undefined||seen.has(id),'UNKNOWN_DECISION');
 const rows=config.decisions.filter(d=>!id||d.id===id).map(d=>{
  const {title,state,source,supersedes}=d;
  const entry=csv?.get(d.csv_id);
  const base={id:d.id,title:entry?.title??title,state,supersedes,
   ...(entry?{csv_id:d.csv_id,csv_changed:entry.csv_sha256!==d.csv_sha256}:{})};
  if(replaced.has(d.id))return {...base,status:'SUPERSEDED',replaced_by:replaced.get(d.id)};
  const info=resolveRef(repo,{ref:source.ref});
  const current=!base.csv_changed&&info.status==='verified'&&info.sha256===source.sha256&&info.version===source.version;
  const design={ref:info.ref,section:info.section,version:info.version,sha256:info.sha256,
   status:current?'UPDATED':info.state==='CURRENT'?'REVIEW_REQUIRED':info.state};
  const impacts=d.impacts.map(item=>impact(repo,item));
  const status=impacts.some(i=>i.status==='OUTDATED')?'OUTDATED':
   current&&impacts.every(i=>i.status==='UPDATED')?'UPDATED':'REVIEW_REQUIRED';
  return {...base,design,impacts,status};
 });
 return {ok:rows.every(d=>d.status==='UPDATED'||d.status==='SUPERSEDED'&&!id),decisions:rows};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const {values,positionals:[cmd,...extra]}=parseArgs({allowPositionals:true,options:{
   csv:{type:'string'},repo:{type:'string'},id:{type:'string'},json:{type:'boolean'}}});
  if(cmd==='import'&&!extra.length&&values.csv){
   const rows=decisionRows(load(values.repo??process.cwd(),values.csv));
   console.log(JSON.stringify({csv:values.csv,rows:[...rows.values()]},null,2));
  }else{
   check(!values.csv&&!extra.length&&['status','check'].includes(cmd),'decisions.mjs status|check [--repo DIR] [--id DEC-0042] [--json] | import --csv FILE');
   const report=decisions(values);
   if(values.json)console.log(JSON.stringify(report,null,2));
   else for(const d of report.decisions){
    console.log(d.id,d.state,d.title,d.status,d.replaced_by??'');
    if(d.design)console.log('  Design',d.design.section,d.design.status);
    for(const item of d.impacts??[])console.log(' ',item.area,item.status,item.file);
   }
   if(cmd==='check'&&!report.ok)process.exitCode=1;
  }
 }catch(e){console.error(/^(SOT_|INVALID_|UNKNOWN_|decisions\.mjs)/.test(e.message)?e.message:'DECISION_READ_FAILED');process.exitCode=2;}
}
