import {reviewChecks} from './review-checks.mjs';
import {approvedPng,privateInput} from './review-png.mjs';
import {isUtf8} from 'node:buffer';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {redactText,redactValue} from './redaction.mjs';
import {sections} from './markdown.mjs';
import {normalize,sha,privateSourcePath} from './source-registry.mjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
const secret=/^(?:\.env(?:\..*)?|secrets|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials(?:\..*)?|.*\.(?:pem|key|p12|pfx))$/i;
export function buildReviewBundle({repo,base,git,changed,untracked,required,criteria,checks,sources=[],verificationId,delegated,limit=200000}){
 if(!Number.isSafeInteger(limit)||limit<1||limit>500000)throw Error('INVALID_DIFF_LIMIT');
 const root=fs.realpathSync(repo),included=[],excluded=[],files=[],excerpts=[];
 let used=0;
 const requiredSet=new Set(required);
 const priority=file=>/\.(?:js|mjs|ts|tsx|gd|py|cs|cpp|c|h)$/.test(file)?0:/\.json$/.test(file)?2:3;
 const isPrivate=privateSourcePath(repo);
 const names=[...new Set([...changed,...untracked,...required])].sort((a,b)=>
  Number(requiredSet.has(b))-Number(requiredSet.has(a))||priority(a)-priority(b)||a.localeCompare(b));
 for(const name of names){
  const parts=name.split('/'),file=path.resolve(root,name);
  const requiredFile=requiredSet.has(name),omit=(reason,sensitive=false)=>excluded.push({file:sensitive?'excluded-'+hash(name).slice(0,12):name,reason,required:requiredFile});
  if(privateInput(name)){omit('private-input',true);continue;}
  if(isPrivate(name)){omit('source-via-excerpt-only',true);continue;}
  if(path.isAbsolute(name)||parts.some(p=>p==='..'||secret.test(p))||parts.includes('.git')){omit('sensitive-or-invalid-path',true);continue;}
  if(!requiredFile){omit('outside-task-scope');continue;}
  if(delegated&&/\.png$/i.test(name)){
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
  if(delegated&&/\.(?:bin|exe|dll|zip|glb|wasm|pak|pck)$/i.test(name)){omit('binary-file');continue;}
  const patch=git(repo,['diff','--no-ext-diff','--no-textconv','--no-color','--no-renames',base,'--',name]);
  if(patch.includes('Binary files ')||patch.includes('GIT binary patch')){omit('binary-file');continue;}
  let content=null;
  if(fs.existsSync(file)){
   const stat=fs.lstatSync(file);
   if(!stat.isFile()||fs.realpathSync(file)!==file||delegated&&stat.nlink!==1){omit('non-regular-file');continue;}
   if(stat.size>limit*4){omit('file-size-limit');continue;}
   const bytes=fs.readFileSync(file);
   if(bytes.includes(0)||!isUtf8(bytes)){omit('binary-file');continue;}
   if(delegated?.hashes&&hash(bytes)!==delegated.hashes[name]){omit('file-hash-mismatch');continue;}
   content=redactText(bytes.toString('utf8'));
  }else if(!patch||delegated&&delegated.hashes[name]!==null){omit('missing-file');continue;}
  if((content?.length??0)+patch.length>limit*2){omit('bundle-size-limit');continue;}
  const cleanPatch=redactText(patch);
  const count=Array.from(content??'').length+Array.from(cleanPatch).length;
  if(used+count>limit){omit('bundle-size-limit');continue;}
  used+=count;
  const entry={file:name,patch:cleanPatch,...(content===null?{deleted:true}:{content})};
  files.push(entry);
  included.push({file:name,sha256:hash(JSON.stringify(entry)),required:true});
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
  const content=redactText(text.split(/\r?\n/).slice(section.start-1,section.end).join('\n'));
  const count=Array.from(content).length;
  if(used+count>limit){omit('source-size-limit');continue;}
  const entry={file:name,section:source.section,lines:[section.start,section.end],version:source.version,content};
  excerpts.push(entry);included.push({file:name,section:source.section,lines:entry.lines,sha256:hash(JSON.stringify(entry)),required:source.required});
  used+=count;
 }
 return {payload:{criteria:redactValue(criteria),checks:redactValue(checks),files,...(excerpts.length?{excerpts}:{})},
  manifest:{included,excluded,coverage:excluded.some(e=>e.required)?'PARTIAL':'FULL',characters:used,...(verificationId?{verification_id:verificationId}:{})}};
}

// All three callers inspect the same verified paths, never unrelated changes.
export function projectBundle(state,grant,home,git,env,evidence){
 const {plan,verify:v}=state,hashes=v.changed_hashes,required=Object.keys(hashes);
 const png=grant&&required.some(n=>/\.png$/i.test(n))?approvedPng(state,grant,home,git):null;
 return buildReviewBundle({repo:state.repo,base:v.base,git,changed:[],untracked:[],required,
  criteria:plan.success_criteria??[],checks:reviewChecks(plan,v.check_results),
  sources:plan.execution?.sources??[],verificationId:v.id,
  delegated:{png,hashes,frames:new Set(evidence?.frames.map(f=>f.sha256))},
  limit:env.HFGS_DIFF_MAX===undefined?200000:Number(env.HFGS_DIFF_MAX)});
}
export function bundleSummary(bundle){
 const reasons={},actions=new Set();
 for(const {reason,required} of bundle.manifest.excluded){
  if(!required)continue;
  reasons[reason]=(reasons[reason]??0)+1;
  actions.add(reason==='png-adoption-unbound'?'consult.mjs bind-png':
   reason==='png-original-not-permitted'?'use gameplay screenshots only':
   reason.includes('size-limit')?'reduce bundle size':
   reason.includes('png')?'check adoption, run ID, PNG and technical AC':
   reason==='missing-file'?'restore verified file':'check scope and protected inputs');
 }
 return {bundle_ready:bundle.manifest.coverage==='FULL',excluded_counts:reasons,
  png_metadata:bundle.manifest.included.filter(x=>x.approved_png).length,next_actions:[...actions]};
}
export function bundleError(info){
 return (info.excluded_counts['private-input']?'PROJECT_REVIEW_PRIVATE_INPUT':'PROJECT_REVIEW_INCOMPLETE_BUNDLE')+
  ' '+JSON.stringify(info.excluded_counts)+' '+info.next_actions.join(', ');
}
