// Historical folders have no reliable task/ownership boundary. This projection
// is intentionally disjoint from executable cleanup plans, even for duplicates.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';

const protectedPath=/(?:^|\/)(?:\.git|[^/]*(?:approv|consent|receipt|review|evidence|proof|manifest|verified|checkpoint|adopt|acceptance|decision|handoff|signoff|승인|검증)[^/]*)(?:\/|$)/i;
const generated=/(?:^|\/)(?:bin|obj|nuget_packages|\.nuget|packages|\.godot|publish|export|artifacts|runtime[s]?)(?:\/|$)/i;
const bucket=()=>({files:0,bytes:0,potential_bytes:0});
function credit(row,bytes,saved){
 row.files++;
 row.bytes+=bytes;
 row.potential_bytes+=saved;
}
export function legacyAudit(root,safe){
 const rows=new Map(),types=new Map(),sizes=new Map();
 let protected_bytes=0,other_bytes=0,unreadable=0;
 function add(name,kind,bytes,saved){
  const folder=name.split('/').slice(0,-1).slice(0,3).join('/');
  const key=folder+'/'+kind;
  if(!rows.has(key))rows.set(key,{folder,kind,...bucket()});
  if(!types.has(kind))types.set(kind,bucket());
  credit(rows.get(key),bytes,saved);
  credit(types.get(kind),bytes,saved);
 }
 function observe(name,stat){
  const bytes=stat.size;
  if(protectedPath.test(name)){protected_bytes+=bytes;return;}
  const ext=path.extname(name).toLowerCase();
  if(!bytes||bytes>256*2**20){other_bytes+=bytes;return;}
  const kind=ext==='.csv'?'csv_gzip':ext==='.tar'?'tar_gzip':ext==='.png'?'png_copy':
   /^(?:\.dll|\.xml|\.exe|\.nupkg|\.pdb|\.so|\.dylib)$/.test(ext)&&generated.test(name)?'build_copy':null;
  if(!kind){other_bytes+=bytes;return;}
  const key=kind+'/'+bytes;
  if(!sizes.has(key))sizes.set(key,[]);
  sizes.get(key).push({name,mtime:stat.mtimeMs});
 }
 function report(){
  for(const [key,items] of sizes){
   const [kind,size]=key.split('/'),bytes=Number(size),seen=new Set();
   const compress=kind.endsWith('_gzip');
   for(const {name,mtime} of items){
    if(!compress&&items.length===1){add(name,kind,bytes,0);continue;}
    try{
     const file=safe(root,name);
     const data=fs.readFileSync(file);
     if(data.length!==bytes||fs.statSync(file).mtimeMs!==mtime)throw Error('CHANGED');
     if(compress)add(name,kind,bytes,Math.max(0,bytes-gzipSync(data,{level:1}).length));
     else{
      const id=createHash('sha256').update(data).digest('hex');
      add(name,kind,bytes,seen.has(id)?bytes:0);
      seen.add(id);
     }
    }catch{unreadable++;}
   }
  }
  return {status:'REVIEW_ONLY',protected_bytes,other_bytes,unreadable,
   potential_bytes:[...types.values()].reduce((n,r)=>n+r.potential_bytes,0),
   by_type:Object.fromEntries(types),groups:[...rows.values()].sort((a,b)=>b.potential_bytes-a.potential_bytes)};
 }
 return {observe,report};
}
