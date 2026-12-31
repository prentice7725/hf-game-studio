import {spawnSync} from 'node:child_process';
import {reviewChecks} from './review-checks.mjs';
import {approvedPng,privateInput} from './review-png.mjs';
import {isUtf8} from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {measuredRedaction,redactValue} from './redaction.mjs';
import {sections} from './markdown.mjs';
import {normalize,sha,privateSourcePath} from './source-registry.mjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
const secret=/^(?:\.env(?:\..*)?|secrets|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials(?:\..*)?|.*\.(?:pem|key|p12|pfx))$/i;
const binaryName=/\.(?:png|gif|jpe?g|webp|bmp|ico|tga|dds|ktx2?|wav|mp3|ogg|flac|mp4|webm|ttf|otf|woff2?|pdf|bin|exe|dll|zip|glb|wasm|pak|pck)$/i;
const unsafe=name=>typeof name!=='string'||path.isAbsolute(name)||/[\\:\x00-\x1f]/.test(name)||
 name.split('/').some(p=>!p||p==='.'||p==='..'||secret.test(p)||/^\.(git|claude|codex|agents)$/i.test(p));
export function validateReviewContext(repo,names,writable){
 if(!Array.isArray(names)||!names.length||new Set(names).size!==names.length)throw Error('INVALID_REVIEW_CONTEXT');
 const root=fs.realpathSync(repo),registered=privateSourcePath(repo);
 for(const name of names){
  if(unsafe(name)||/[*?\[\]]/.test(name)||privateInput(name)||registered(name)||
     writable.includes(name)||writable.includes(name.replace(/\.(uid|import)$/,'')))throw Error('INVALID_REVIEW_CONTEXT');
  const file=path.join(root,name),stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat?.isFile()||stat.nlink!==1||fs.realpathSync(file)!==file)throw Error('INVALID_REVIEW_CONTEXT');
 }
}

// Stream large unknown formats through a UTF-8 decoder so an oversized
// text file cannot evade the text limit just by being large.
function binaryInfo(file,known){
 const digest=createHash('sha256'),buffer=Buffer.allocUnsafe(65536);
 const decoder=new TextDecoder('utf-8',{fatal:true});
 let size=0,binary=known;
 const fd=fs.openSync(file,'r');
 try{
  let n;
  while((n=fs.readSync(fd,buffer,0,buffer.length,null))>0){
   const chunk=buffer.subarray(0,n);
   digest.update(chunk);size+=n;
   if(!binary){
    try{if(chunk.includes(0))binary=true;else decoder.decode(chunk,{stream:true});}
    catch{binary=true;}
   }
  }
  if(!binary)try{decoder.decode();}catch{binary=true;}
 }finally{fs.closeSync(fd);}
 return binary?{size,sha256:digest.digest('hex'),content_reviewed:false}:null;
}

function deletedMetadata(repo,base,name){
 // Only inspect a blob at the pinned review base, never a working-tree path.
 if(!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(base))return null;
 const r=spawnSync('git',['-C',repo,'cat-file','blob',base+':'+name],
  {windowsHide:true,maxBuffer:256*1024*1024});
 if(r.error||r.status!==0)return null;
 return {size:r.stdout.length,sha256:hash(r.stdout),content_reviewed:false};
}

function reviewText(raw,stats,field){
 const {text,...metrics}=measuredRedaction(raw);
 stats[field]=metrics;
 return text;
}

// A deleted file has only a patch. Never dilute a masked file with other files.
function heavilyMasked(item){
 const stats=item.redaction?.content??item.redaction?.patch;
 return stats?.masked_characters>=200&&stats.ratio>=0.30;
}

export function buildReviewBundle({repo,base,git,changed,untracked,required,reviewContext=[],contextHashes={},criteria,checks,sources=[],verificationId,delegated,limit=200000}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>700000)throw Error('INVALID_DIFF_LIMIT');
 const root=fs.realpathSync(repo),included=[],excluded=[],files=[],excerpts=[];
 let used=0;
 const changedSet=new Set([...changed,...untracked,...required]),context=new Set(reviewContext);
 const requiredSet=new Set([...required,...reviewContext]);
 const priority=file=>/\.(?:js|mjs|ts|tsx|gd|py|cs|cpp|c|h)$/.test(file)?0:/\.json$/.test(file)?2:3;
 const isPrivate=privateSourcePath(repo);
 const names=[...new Set([...changed,...untracked,...required,...reviewContext])].sort((a,b)=>
  Number(requiredSet.has(b))-Number(requiredSet.has(a))||priority(a)-priority(b)||a.localeCompare(b));
 for(const name of names){
  const file=path.resolve(root,name);
  const requiredFile=requiredSet.has(name),omit=(reason,sensitive=false)=>excluded.push({file:sensitive?'excluded-'+hash(name).slice(0,12):name,reason,required:requiredFile});
  if(privateInput(name)){omit('private-input',true);continue;}
  if(isPrivate(name)){omit('source-via-excerpt-only',true);continue;}
  if(unsafe(name)){omit('sensitive-or-invalid-path',true);continue;}
  if(!requiredFile){omit('outside-task-scope');continue;}
  const readOnly=context.has(name);
  if(readOnly&&changedSet.has(name)){omit('context-changed');continue;}
  if(delegated&&delegated.requireAdoption!==false&&/\.png$/i.test(name)){
   if(readOnly){omit('png-read-only-context');continue;}
   const asset=delegated.png?.assets?.get(name);
   if(!asset){omit(delegated.png?.reason??'png-adoption-unbound');continue;}
   if(delegated.frames.has(asset.sha256)){omit('png-original-not-permitted');continue;}
   const entry={file:name,approved_png:asset};
   const encoded=JSON.stringify(entry);
   if(used+encoded.length>limit){omit('bundle-size-limit');continue;}
   used+=encoded.length;
   files.push(entry);
   included.push({file:name,sha256:hash(encoded),required:true,approved_png:asset});
   continue;
  }
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(stat&&(!stat.isFile()||fs.realpathSync(file)!==file||delegated&&stat.nlink!==1)){omit('non-regular-file');continue;}
  const expected=readOnly?contextHashes[name]:delegated?.hashes?.[name];
  if(readOnly&&(!stat||!expected)){omit('context-unverified');continue;}
  const flags=readOnly?{read_only:true}:{};
  const known=binaryName.test(name);
  let binary=null,content=null,bytes=null;
  if(stat){
   if(known||stat.size>limit*4){
    binary=binaryInfo(file,known);
    if(!binary){omit('file-size-limit');continue;}
   }else{
    bytes=fs.readFileSync(file);
    if(bytes.includes(0)||!isUtf8(bytes))binary={size:bytes.length,sha256:hash(bytes),content_reviewed:false};
   }
   if(delegated?.hashes&&(binary?.sha256??hash(bytes))!==expected){omit('file-hash-mismatch');continue;}
  }else if(delegated&&expected!==null){omit('missing-file');continue;}
  const patch=readOnly||binary?'':git(repo,['diff','--no-ext-diff','--no-textconv','--no-color','--no-renames',base,'--',':(literal)'+name]);
  const binaryPatch=/^(?:Binary files .* differ|GIT binary patch)$/m.test(patch);
  if(!stat){
   if(!patch){omit('missing-file');continue;}
   if(binaryPatch||known){
    binary=deletedMetadata(repo,base,name);
    if(!binary){omit('missing-binary');continue;}
   }
  }else if(!binary&&binaryPatch)binary={size:bytes.length,sha256:hash(bytes),content_reviewed:false};
  if(binary){
   const entry={file:name,...flags,...(!stat?{deleted:true}:{}),binary};
   const encoded=JSON.stringify(entry);
   if(used+encoded.length>limit){omit('bundle-size-limit');continue;}
   used+=encoded.length;
   files.push(entry);
   included.push({...entry,sha256:hash(encoded),required:true});
   continue;
  }
  const redaction={};
  if(bytes)content=reviewText(bytes.toString('utf8'),redaction,'content');
  if((content?.length??0)+patch.length>limit*2){omit('bundle-size-limit');continue;}
  const cleanPatch=reviewText(patch,redaction,'patch');
  const count=Array.from(content??'').length+Array.from(cleanPatch).length;
  if(used+count>limit){omit('bundle-size-limit');continue;}
  used+=count;
  const entry={file:name,...(readOnly?flags:{patch:cleanPatch}),...(content===null?{deleted:true}:{content})};
  files.push(entry);
  included.push({file:name,...flags,sha256:hash(JSON.stringify(entry)),required:true,redaction});
 }
 for(const source of sources){
  const name=source.path??'unavailable-source';
  const omit=reason=>excluded.push({file:'source-'+hash(name).slice(0,12),reason,required:source.required});
  if(privateInput(name)){omit('private-input');continue;}
  if(!source.ref&&isPrivate(name))throw Error('SOT_REFERENCE_REQUIRED');
  if(source.status!=='verified'||source.allow_review!==true){omit('source-not-approved');continue;}
  const file=path.resolve(root,name),rel=path.relative(root,file);
  if(!rel||path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep)||name.split('/').some(p=>secret.test(p)||p==='.git')||
     !fs.existsSync(file)||!fs.lstatSync(file).isFile()||fs.realpathSync(file)!==file){omit('source-not-regular');continue;}
  if(fs.statSync(file).size>limit*4){omit('source-size-limit');continue;}
  const text=fs.readFileSync(file,'utf8'),section=sections(text).find(s=>s.title===source.section);
  if(source.ref&&sha(normalize(text))!==source.sha256)throw Error('SOT_APPROVAL_CHANGED');
  if(!section){omit('source-section-missing');continue;}
  const redaction={};
  const content=reviewText(text.split(/\r?\n/).slice(section.start-1,section.end).join('\n'),redaction,'content');
  const count=Array.from(content).length;
  if(used+count>limit){omit('source-size-limit');continue;}
  const entry={file:name,section:source.section,lines:[section.start,section.end],version:source.version,content};
  excerpts.push(entry);included.push({file:name,section:source.section,lines:entry.lines,sha256:hash(JSON.stringify(entry)),required:source.required,redaction});
  used+=count;
 }
 const redaction_count=included.reduce((total,item)=>total+(item.redaction?.content?.count??0)+(item.redaction?.patch?.count??0),0);
 return {payload:{criteria:redactValue(criteria),checks:redactValue(checks),files,...(excerpts.length?{excerpts}:{})},
  manifest:{included,excluded,redaction_count,coverage:excluded.some(e=>e.required)||included.some(heavilyMasked)?'PARTIAL':'FULL',characters:used,...(verificationId?{verification_id:verificationId}:{})}};
}

// All three callers inspect the same verified paths, never unrelated changes.
export function projectBundle(state,grant,home,git,env,evidence){
 const {plan,verify:v}=state,hashes=v.changed_hashes,required=Object.keys(hashes);
 const png=grant&&required.some(n=>/\.png$/i.test(n))?approvedPng(state,grant,home,git):null;
 return buildReviewBundle({repo:state.repo,base:v.base,git,changed:[],untracked:[],required,reviewContext:plan.review_context,contextHashes:state.criteria_before,
  criteria:plan.success_criteria??[],checks:reviewChecks(plan,v.check_results),
  sources:plan.execution?.sources??[],verificationId:v.id,
  delegated:{requireAdoption:!!grant,png,hashes,frames:new Set(evidence?.frames.map(f=>f.sha256))},
  limit:env.HFGS_DIFF_MAX===undefined?200000:Number(env.HFGS_DIFF_MAX)});
}
export function bundleSummary(bundle){
 const reasons={},actions=new Set();
 for(const {reason,required} of bundle.manifest.excluded){
  if(!required)continue;
  reasons[reason]=(reasons[reason]??0)+1;
  actions.add(reason==='png-read-only-context'?'remove PNG from review_context in a new plan and use separately approved gameplay evidence':
   reason==='png-adoption-unbound'?'consult.mjs bind-png':
   reason==='png-original-not-permitted'?'use gameplay screenshots only':
   reason.includes('size-limit')?'reduce bundle size or adjust HFGS_DIFF_MAX (default 200000, max 700000)':
   reason.includes('png')?'check adoption, run ID, PNG and technical AC':
   reason==='missing-file'?'restore verified file':'check scope and protected inputs');
 }
 const heavy=bundle.manifest.included.filter(heavilyMasked);
 if(heavy.length){
  reasons['excessive-redaction']=heavy.length;
  actions.add('inspect local masking and separate sensitive data from reviewable code before verifying again');
 }
 return {redaction_count:bundle.manifest.redaction_count,redaction_files:bundle.manifest.included.filter(x=>x.redaction).map(({file,redaction})=>({file,...redaction})),bundle_ready:bundle.manifest.coverage==='FULL',excluded_counts:reasons,
  binary_metadata:bundle.manifest.included.filter(x=>x.binary).length,read_only_files:bundle.manifest.included.filter(x=>x.read_only).length,
  png_metadata:bundle.manifest.included.filter(x=>x.approved_png).length,next_actions:[...actions]};
}
export function bundleError(info){
 return (info.excluded_counts['private-input']?'PROJECT_REVIEW_PRIVATE_INPUT':'PROJECT_REVIEW_INCOMPLETE_BUNDLE')+
  ' '+JSON.stringify(info.excluded_counts)+' '+info.next_actions.join(', ');
}
