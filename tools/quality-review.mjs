// 팀 응답과 단독 검토 기록에 같은 기준을 적용한다. 증거의 내용은 총괄이 확인한다.
import fs from 'node:fs';
import path from 'node:path';
import {playEvidence} from './play-evidence.mjs';
import {pathToFileURL} from 'node:url';

const domains={
 "gs-save-audit": ["migration","recovery","settlement"],
 "gs-data-audit": ["schema","references","constants"],
 "gs-visual-review": [
  "focus",
  "style",
  "readability"
 ],
 "gs-ui-review": [
  "flow",
  "layout",
  "recovery"
 ],
 "gs-playtest": [
  "loop",
  "choice",
  "retry"
 ],
 "gs-consistency": [
  "spec",
  "implementation",
  "boundary"
 ],
 "gs-asset-audit": [
  "format",
  "usage",
  "provenance"
 ]
};
export const isReview=role=>Object.hasOwn(domains,role);
const fields=['id','status','expected','observed','evidence','next'];
const statuses=['pass','fail','unknown'];
const text=value=>typeof value==='string'&&value.trim().length>0;

export function reviewSchema(role,base){
 if(!isReview(role))return base;
 const properties=Object.fromEntries(fields.map(key=>[key,{type:'string'}]));
 properties.id.enum=domains[role];
 properties.status.enum=statuses;
 const checks={type:'array',items:{type:'object',additionalProperties:false,required:fields,properties}};
 return {...base,required:[...base.required,'checks'],properties:{...base.properties,checks}};
}

export function summarize(role,checks){
 if(!isReview(role))throw Error('지원하지 않는 검토 역할');
 const ids=domains[role];
 if(!Array.isArray(checks)||checks.length!==ids.length)throw Error('필수 검토 항목: '+ids.join(', '));
 const failed=[],unknown=[];
 for(const id of ids){
  const row=checks.find(item=>item?.id===id);
  if(!row||!statuses.includes(row.status)||Object.keys(row).some(k=>!fields.includes(k))||
   !fields.every(k=>k==='evidence'&&row.status==='unknown'?typeof row[k]==='string':text(row[k])))
   throw Error('검토 항목 또는 증거 누락: '+id);
  if(row.status==='fail')failed.push(id);
  if(row.status==='unknown')unknown.push(id);
 }
 return {role,status:failed.length?'fail':unknown.length?'unknown':'pass',failed,unknown};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const [role,file]=process.argv.slice(2);
  if(!file)throw Error('quality-review.mjs gs-ROLE REPORT.json');
  const report=JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
  const result=summarize(role,report.checks);
  if(role==='gs-playtest'&&('play_evidence' in report||'required_levels' in report)){
   result.play=playEvidence(report,path.dirname(file));
   if(Object.values(result.play.levels).some(level=>level.status==='FAIL'))result.status='fail';
   else if(!result.play.ok&&result.status==='pass')result.status='unknown';
  }
  console.log(JSON.stringify(result,null,2));
  if(result.status!=='pass')process.exitCode=1;
 }catch(e){console.error(e.message);process.exitCode=2;}
}
