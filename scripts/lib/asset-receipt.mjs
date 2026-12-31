import {ownerKey} from './git-state.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {decodePng} from '../../tools/check-assets.mjs';

const sha=data=>createHash('sha256').update(data).digest('hex');
const hash=value=>sha(JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?
 Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v));
function ensure(condition){if(!condition)throw Error('ASSET_PICK_INVALID');}
function read(file){
 ensure(fs.lstatSync(file).isFile()&&fs.realpathSync(file)===path.resolve(file));
 return fs.readFileSync(file);
}
export function nearest(input,output){
 const a=decodePng(input),b=decodePng(output);
 ensure(b.width<a.width&&b.height<a.height&&a.width*b.height===a.height*b.width);
 // Accept only a consistent sampling convention across the whole image.
 const matches=offset=>{
  for(let y=0;y<b.height;y++)for(let x=0;x<b.width;x++){
   const i=4*(Math.floor((y+offset)*a.height/b.height)*a.width+Math.floor((x+offset)*a.width/b.width));
   const j=4*(y*b.width+x);
   if(a.rgba.readUInt32LE(i)!==b.rgba.readUInt32LE(j))return false;
  }
  return true;
 };
 if(!matches(0.5)&&!matches(0))throw Error('ASSET_PICK_PIXEL_MISMATCH');
}
function selection({n,run_id,intent_id,artifact_id,role,output,sha256,result_v1,qa,adoption_contract,pixel_approval}){
 return {n,run_id,intent_id,artifact_id,role,output,sha256,result_v1,qa,adoption_contract,pixel_approval};
}
function fingerprint({task_id,repo,task_sha256,project_id,output_class,file,spec_sha256,picked,candidates}){
 return hash({task_id,repo,task_sha256,project_id,output_class,file,spec_sha256,picked,candidate:selection(candidates[picked.n-1])});
}
// Preserve the first project's historical location. A later project gets
// a separate namespace only when the existing record identifies its owner.
export function assetBase(home,area,id,repo){
 const root=path.resolve(home,area);
 if(!repo)return root;
 const key=ownerKey(repo),scoped=path.join(root,'.projects',key);
 const record=base=>area==='runs'?path.join(base,id,'run.json'):path.join(base,id+'.json');
 const stat=file=>fs.lstatSync(file,{throwIfNoEntry:false});
 const local=record(scoped);
 if(stat(local)||stat(path.join(scoped,id))||stat(local+'.lock'))return scoped;
 const first=record(root);
 if(!stat(first))return root;
 let note;
 try{note=JSON.parse(read(first));}
 catch{throw Error('CONFLICT: 노트 읽기 실패 또는 체크포인트 오류');}
 const owner=area==='runs'?note?.plan?.repo:note?.repo;
 if(!owner||!path.isAbsolute(owner))throw Error('CONFLICT: 기록의 저장소 확인 필요');
 return owner===repo||ownerKey(owner)===key?root:scoped;
}

export function pickProof(task,repo,home){
 const file=path.join(assetBase(home,'assets',task.task_id,fs.realpathSync(repo)),task.task_id+'.json');
 if(!fs.existsSync(file))throw Error('ASSET_PICK_REQUIRED');
 const bytes=read(file),note=JSON.parse(bytes),p=note.picked;
 const names=task.asset_files??task.scope.paths.filter(n=>/\.(png|wav)$/i.test(n));
 ensure(names.length===1&&p?.approved_by_user===true&&note.repo===fs.realpathSync(repo)&&
  note.task_id===task.task_id&&note.task_sha256===hash(task)&&note.project_id===task.asset_pipeline.project_id&&
  note.output_class===task.asset_pipeline.output_class&&note.file===names[0]&&p.destination===note.file);
 const specs=JSON.parse(read(path.resolve(repo,task.assets_manifest))).assets.filter(x=>x.file===note.file);
 ensure(specs.length===1&&hash(specs[0])===note.spec_sha256);
 const c=note.candidates[p.n-1];
 ensure(c&&!(c.qa??[]).some(q=>['FAILED','FAIL','BLOCKED','NEEDS_REVIEW'].includes(q.status))&&c.n===p.n&&/^[a-f0-9]{32}$/.test(c.run_id)&&/^[a-f0-9-]{36}$/.test(c.intent_id)&&
  ['run_id','intent_id','artifact_id','role'].every(k=>c[k]&&c[k]===p[k])&&p.source===c.output&&
  c.sha256===p.candidate_sha256&&c.result_v1?.technical_qa==='PASS'&&c.result_v1.execution==='COMPLETED');
 const artifact=c.result_v1.artifacts.find(a=>a.id===p.artifact_id);
 ensure(artifact&&artifact.sha256===c.sha256&&artifact.role===c.role&&artifact.path===c.output);
 if(c.adoption_contract||p.pipeline_review)ensure(p.pipeline_review==='ADOPTED'&&p.pipeline_artifact_usage==='ADOPTED'&&c.result_v1.review==='ADOPTED'&&artifact.usage==='ADOPTED'&&!p.conversion);
 const ext=path.extname(note.file);
 ensure(p.review===(ext.toLowerCase()==='.wav'?'listening':'visual'));
 const input=read(path.join(path.dirname(file),task.task_id,c.intent_id+ext));
 const dest=read(path.resolve(repo,note.file));
 ensure(sha(input)===c.sha256&&sha(dest)===p.sha256);
 if(p.conversion){
  const v=p.conversion;
  ensure(v.operation==='nearest-downscale'&&v.approved_by_user===true&&v.reviewed_by?.trim()&&
   v.input_sha256===c.sha256&&v.output_sha256===p.sha256);
  nearest(input,dest);
 }else ensure(p.sha256===c.sha256);
 return {file,digest:fingerprint(note),destination:note.file,sha256:p.sha256,run_id:p.run_id};
}
export function receiptCurrent(proof,repo){
 try{
  const note=JSON.parse(read(proof.file));
  if(fingerprint(note)!==proof.digest)return false;
  if(!repo)return true;
  return note.repo===fs.realpathSync(repo)&&proof.destination===note.file&&proof.sha256===note.picked.sha256&&
   sha(read(path.resolve(repo,note.file)))===note.picked.sha256;}catch{return false;}
}
