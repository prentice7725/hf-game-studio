import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {redactValue} from './redaction.mjs';

export const digest=data=>createHash('sha256').update(data).digest('hex');
export const jobs=report=>[...report.specialists,...report.deputies];

export function loadReport(state){
 const link=state.studio;
 if(!link?.file)throw Error('STUDIO_REPORT_REQUIRED: 팀 실행 기록 확인 필요');
 const data=fs.readFileSync(link.file);
 if(digest(data)!==link.digest)throw Error('STUDIO_REPORT_CHANGED: 보고서 변경 감지');
 const report=JSON.parse(data);
 if(report.task_id!==state.task_id||report.started_at!==state.started_at)throw Error('STUDIO_TASK_CHANGED');
 return report;
}

export function resolveReport(report,args){
 const decisions={};
 for(const arg of args){
  const match=/^([SD]\d+)=(accept|revise|reject|handled):(.+)$/s.exec(arg);
  if(!match||!match[3].trim()||decisions[match[1]])throw Error('역할별 결정과 이유 필요 (예: S1=accept:경계값 반영)');
  decisions[match[1]]={action:match[2],reason:match[3].trim()};
 }
 const rows=jobs(report);
 if(rows.some(j=>j.review&&j.review.status!=='pass'&&decisions[j.id]?.action==='accept'))
  throw Error('실패·미확인 검토는 revise로 수정 및 재검사 결과, reject로 반증을 기록할 것');
 if(rows.length!==args.length||rows.some(j=>!decisions[j.id]||
  (decisions[j.id].action==='handled')!==(j.status==='director_required')))
  throw Error('모든 제출에는 accept/revise/reject, 실패에는 handled로 직접 처리한 근거 필요');
 return {at:new Date().toISOString(),decisions:redactValue(decisions)};
}

export function assertIntegrated(state){
 if(!state.studio)return;
 const report=loadReport(state);
 const decisions=state.studio.resolution?.decisions;
 if(!decisions)throw Error('STUDIO_UNRESOLVED: studio.mjs resolve로 팀 결과 처리 필요');
 resolveReport(report,Object.entries(decisions).map(([id,d])=>id+'='+d.action+':'+(d.reason??'')));
}

export function totals(attempts){
 const summary={calls:attempts.length,missing:{}};
 for(const field of ['input_tokens','output_tokens','cost_usd','duration_ms']){
  const values=attempts.map(a=>a[field]).filter(Number.isFinite);
  summary[field]=values.length?values.reduce((a,b)=>a+b,0):null;
  summary.missing[field]=attempts.length-values.length;
 }
 return summary;
}
