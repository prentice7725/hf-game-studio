import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {redactText,redactValue} from './redaction.mjs';
import {sections} from './markdown.mjs';
import {normalize,sha,privateSourcePath} from './source-registry.mjs';

const hash=text=>createHash('sha256').update(text).digest('hex');
const secret=/^(?:\.env(?:\..*)?|secrets|\.npmrc|\.netrc|id_rsa|id_ed25519|credentials(?:\..*)?|.*\.(?:pem|key|p12|pfx))$/i;
export function buildReviewBundle({repo,base,git,changed,untracked,required,criteria,checks,sources=[],verificationId,limit=200000}){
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
  if(isPrivate(name)){omit('source-via-excerpt-only',true);continue;}
  if(path.isAbsolute(name)||parts.some(p=>p==='..'||secret.test(p))||parts.includes('.git')){omit('sensitive-or-invalid-path',true);continue;}
  if(!requiredFile){omit('outside-task-scope');continue;}
  const patch=git(repo,['diff','--no-color','--no-renames',base,'--',name]);
  if(patch.includes('Binary files ')||patch.includes('GIT binary patch')){omit('binary-file');continue;}
  let content=null;
  if(fs.existsSync(file)){
   const stat=fs.lstatSync(file);
   if(!stat.isFile()||fs.realpathSync(file)!==file){omit('non-regular-file');continue;}
   if(stat.size>limit*4){omit('file-size-limit');continue;}
   const bytes=fs.readFileSync(file);
   if(bytes.includes(0)){omit('binary-file');continue;}
   content=redactText(bytes.toString('utf8'));
  }else if(!patch){omit('missing-file');continue;}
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
