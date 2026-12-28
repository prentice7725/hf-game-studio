// A local cross-check against accidentally copied or edited reports, not authentication.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

function receipt(home,report){
 const {confirmations,backlog,findings,...body}=report;
 const immutable={...body,findings:findings.map(({reason,disposition,...finding})=>finding)};
 const id=createHash('sha256').update(JSON.stringify(immutable)).digest('hex');
 return {id,file:path.join(home,'review-receipts-v1',id+'.json')};
}
export function sealReview(home,report){
 const {id,file}=receipt(home,report);
 fs.mkdirSync(path.dirname(file),{recursive:true});
 try{fs.writeFileSync(file,JSON.stringify({id,verification_id:report.verification_id}),{flag:'wx'});}
 catch(error){if(error.code!=='EEXIST'||!sealed(home,report))throw error;}
}
export function sealed(home,report){
 try{
  const {id,file}=receipt(home,report);
  const saved=JSON.parse(fs.readFileSync(file,'utf8'));
  return saved.id===id&&saved.verification_id===report.verification_id;
 }catch{return false;}
}
