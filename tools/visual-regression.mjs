#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {decodePng,readPng} from './check-assets.mjs';
import {encodeRgb} from './png-rgb.mjs';

const hash=data=>createHash('sha256').update(data).digest('hex');
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
const label=v=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=160&&!/[\x00-\x1f]/.test(v);
function requireValid(ok,message){if(!ok)throw Error(message);}
function manifest(file,mode,pin){
 const bytes=fs.readFileSync(file),sha256=hash(bytes);
 if(mode==='baseline')requireValid(pin===sha256,'BASELINE_CHANGED');
 const {screens}=JSON.parse(bytes.toString().replace(/^\uFEFF/,''));
 requireValid(Array.isArray(screens)&&(screens.length||mode==='current'),'INVALID_SCREENS');
 const index=new Map(),root=fs.realpathSync(path.dirname(file));
 for(const s of screens){
  const {scene,locale,width,height,file:name,regions=[],allow=[],approval}=s;
  requireValid(label(scene)&&label(locale)&&[width,height].every(n=>Number.isSafeInteger(n)&&n>0)&&
   label(name)&&/\.png$/i.test(name)&&!path.isAbsolute(name)&&!name.split(/[\\/]/).includes('..')&&!name.includes(':'),'INVALID_SCREEN');
  const key=JSON.stringify([scene,locale,width,height]);
  requireValid(!index.has(key),'DUPLICATE_SCREEN '+key);
  if(mode==='current')requireValid(!('allow' in s||'regions' in s||'approval' in s),'BASELINE_POLICY_ONLY');
  if(mode==='baseline'||'sha256' in s)requireValid(digest(s.sha256),'INVALID_SHA256');
  if(approval!==undefined)requireValid(digest(approval.record_sha256)&&digest(approval.verification_id)&&
    digest(approval.image_sha256),'INVALID_APPROVAL_REFERENCE');
  for(const list of [regions,allow]){
   requireValid(Array.isArray(list)&&list.length<=128,'INVALID_REGIONS');
   for(const {name,x,y,w,h} of list)requireValid(label(name)&&[x,y,w,h].every(Number.isSafeInteger)&&
    x>=0&&y>=0&&w>0&&h>0&&x+w<=width&&y+h<=height,'INVALID_REGION');
  }
  index.set(key,{s,root});
 }
 return {index,sha256};
}

function image({s,root}){
 const file=fs.realpathSync(path.join(root,s.file)),rel=path.relative(root,file);
 requireValid(!path.isAbsolute(rel)&&rel.split(path.sep)[0]!=='..','IMAGE_OUTSIDE_ROOT');
 const stat=fs.statSync(file);
 requireValid(stat.isFile()&&stat.size<=32*1024*1024,'INVALID_IMAGE_SIZE');
 const bytes=fs.readFileSync(file),sha256=hash(bytes);
 requireValid((!s.sha256||sha256===s.sha256)&&(!s.approval||s.approval.image_sha256===sha256),'IMAGE_CHANGED '+s.file);
 const {width,height,colorType}=readPng(bytes);
 requireValid(width===s.width&&height===s.height&&[2,6].includes(colorType)&&bytes[24]===8,'INVALID_SCREEN_FORMAT '+s.file);
 for(let i=8;i+12<=bytes.length;i+=12+bytes.readUInt32BE(i)){
  const type=bytes.toString('ascii',i+4,i+8);
  requireValid(!['acTL','fcTL','fdAT'].includes(type),'ANIMATED_PNG');
  if(type==='IEND')requireValid(i+12===bytes.length,'TRAILING_DATA');
 }
 const decoded=decodePng(bytes);
 const mask=s.allow?.length?allowedMask(s):null;
 return {...decoded,sha256,bytes,mask};
}

function allowedMask({width,height,allow}){
 const mask=new Uint8Array(width*height);
 for(const {x,y,w,h} of allow)for(let j=y;j<y+h;j++)mask.fill(1,j*width+x,j*width+x+w);
 requireValid(mask.includes(0),'FULL_SCREEN_MASK');
 return mask;
}

function difference(a,b,{width,height,regions=[]}){
 const hits=new Set();
 const stride=1+3*width,rows=Buffer.alloc(height*stride);
 let changed=0,ignored=0,left=width,right=-1,top=height,bottom=-1;
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const i=y*width+x,p=i*4,q=y*stride+1+x*3;
  if(a.rgba.readUInt32BE(p)!==b.rgba.readUInt32BE(p)){
   if(a.mask?.[i])ignored++;
   else{
    changed++;
    left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=y;
    for(const r of regions)if(x>=r.x&&x<r.x+r.w&&y>=r.y&&y<r.y+r.h)hits.add(r.name);
    rows.writeUIntBE(0xff3065,q,3);
    continue;
   }
  }
  for(let c=0;c<3;c++)rows[q+c]=b.rgba[p+c]>>1;
 }
 return {changed_pixels:changed,ignored_pixels:ignored,regions:[...hits],
  bounds:changed?{x:left,y:top,w:right-left+1,h:bottom-top+1}:null,
  overlay:changed?encodeRgb(width,height,rows):null};
}

export function snapshot(file,out){
 requireValid(path.resolve(path.dirname(file))===path.resolve(path.dirname(out)),'KEEP_BASELINE_BESIDE_INPUT');
 const screens=[];
 for(const entry of manifest(file,'snapshot').index.values()){
  const {sha256}=image(entry);
  screens.push({...entry.s,sha256});
 }
 const bytes=JSON.stringify({screens},null,2)+'\n';
 fs.writeFileSync(out,bytes,{flag:'wx',mode:0o600});
 return hash(bytes);
}

export function compare(file,pin,current,out){
 const base=manifest(file,'baseline',pin),now=manifest(current,'current');
 const keys=new Set([...base.index.keys(),...now.index.keys()]);
 const counts={total:keys.size,unchanged:0,allowed:0,changed:0,new:0,missing:0};
 const screens=[],affected=new Set(),lines=['# 화면 변경 검수',''];
 fs.mkdirSync(out,{mode:0o700});
 function write(name,data){fs.writeFileSync(path.join(out,name),data,{flag:'wx',mode:0o600});}
 for(const key of keys){
  const before=base.index.get(key),after=now.index.get(key);
  const a=before&&image(before),b=after&&image(after);
  const {scene,locale,width,height}=(before??after).s;
  const row={scene,locale,width,height,baseline_sha256:a?.sha256,current_sha256:b?.sha256};
  let overlay;
  if(!a)row.status='new';
  else if(!b)row.status='missing';
  else if(a.sha256===b.sha256){
   row.status='unchanged';
   const ref=before.s.approval;
   if(ref)row.approval_reference={verification_id:ref.verification_id,record_sha256:ref.record_sha256,image_sha256:a.sha256};
  }else{
   const {overlay:diff,...stats}=difference(a,b,before.s);
   overlay=diff;
   Object.assign(row,stats);
   row.status=stats.changed_pixels?'changed':stats.ignored_pixels?'allowed':'unchanged';
  }
  screens.push(row);
  counts[row.status]++;
  if(['unchanged','allowed'].includes(row.status))continue;
  affected.add(scene);
  const escape=s=>s.replace(/[^\p{L}\p{N} .:/-]/gu,c=>'&#'+c.codePointAt(0)+';');
  lines.push('## '+row.status+' · '+escape(scene)+' · '+escape(locale)+' · '+width+'×'+height,'');
  if(row.bounds)lines.push(escape(row.regions.join(', '))+' '+JSON.stringify(row.bounds),'');
  for(const [kind,data] of [['before',a?.bytes],['after',b?.bytes],['diff',overlay]]){
   if(!data)continue;
   const name=screens.length+'-'+kind+'.png';
   write(name,data);
   lines.push('!['+kind+']('+name+')','');
  }
 }
 const report={baseline_sha256:base.sha256,current_manifest_sha256:now.sha256,counts,affected_scenes:[...affected],screens};
 lines.splice(2,0,JSON.stringify(counts),'');
 write('review.md',lines.join('\n'));
 write('report.json',JSON.stringify(report,null,2)+'\n');
 return report;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const [op,...args]=process.argv.slice(2);
  if(op==='snapshot'&&args.length===2)console.log(snapshot(...args));
  else if(op==='compare'&&args.length===4){
   const {counts,affected_scenes}=compare(...args);
   console.log(JSON.stringify({counts,affected_scenes}));
   if(affected_scenes.length)process.exitCode=1;
  }else throw Error('사용법: snapshot INPUT BASELINE | compare BASELINE SHA256 CURRENT NEW_DIR');
 }catch(e){console.error(e.message);process.exitCode=2;}
}
