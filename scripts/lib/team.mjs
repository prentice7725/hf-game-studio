// 작업 계획은 오프라인에서 만든다. 실제 호출은 studio.mjs run에서만 한다.
import {unsupportedModel} from './host.mjs';
import {planner,critic} from './moonshot.mjs';
export const PROVIDERS=Object.freeze(['codex','claude','gemini']);
const preferred={
 'gameplay-programmer':'codex','ui-programmer':'codex','technical-artist':'codex',
 'systems-designer':'gemini','world-builder':'gemini',writer:'gemini',
 'qa-engineer':'codex','economy-designer':'gemini','quality-deputy':'codex'
};
const related={
 'ui-designer':'ui-programmer','ui-programmer':'ui-designer','art-director':'technical-artist',
 'gameplay-programmer':'systems-designer','systems-designer':'gameplay-programmer',
 writer:'world-builder','world-builder':'writer','technical-artist':'art-director',
 'motion-designer':'ui-programmer','economy-designer':'systems-designer'
};
const text=s=>typeof s==='string'&&s.trim().length>0;
function fields(obj,allowed){
 if(!obj||typeof obj!=='object'||Array.isArray(obj)||Object.keys(obj).some(k=>!allowed.includes(k)))
  throw Error('team 설정 오류. 허용 필드: '+allowed.join(', '));
}

export function planTeam(input,role,lookup){
 const team=input.team===undefined?{}:input.team;
 fields(team,['pool','specialists','deputies','models','context','gemini_backend','efforts']);
 if(team.gemini_backend!==undefined&&!['agy','api'].includes(team.gemini_backend))throw Error('team.gemini_backend는 agy 또는 api');
 const pool=team.pool===undefined?PROVIDERS:team.pool;
 if(!Array.isArray(pool)||!pool.length||!pool.every(p=>PROVIDERS.includes(p))||new Set(pool).size!==pool.length)
  throw Error('team.pool: codex, claude, gemini 중 중복 없이 지정');
 const models=team.models===undefined?{}:team.models;
 fields(models,pool);
 if(Object.values(models).some(unsupportedModel))throw Error('team.models: 지원하지 않는 모델');
 if(!Object.values(models).every(text)||team.context!==undefined&&!text(team.context))throw Error('team.models 또는 context 오류');
 const efforts=team.efforts??{};
 fields(efforts,pool);
 if(!Object.values(efforts).every(e=>['none','low','medium','high','xhigh','max'].includes(e)))throw Error('team.efforts: 지원하는 추론 강도 필요');
 const primary=role||'game-designer';
 const count=input.success_criteria.length;
 const broad=input.difficulty==='hard'||count>=5||input.change_profile==='ARCHITECTURE';
 const roles=[primary];
 if(broad)roles.push(related[primary]??'game-designer');
 if(broad||count>=2||input.difficulty==='medium')roles.push('qa-engineer');
 if(count>=7)roles.push('game-designer','systems-designer');
 const jobs=team.specialists===undefined?[...new Set(roles)].map(role=>({role})):team.specialists;
 if(!Array.isArray(jobs)||!jobs.length)throw Error('team.specialists는 비어 있지 않은 배열');
 const countRole=r=>jobs.filter(j=>j?.role===r).length;
 if(countRole(planner)>1||countRole(critic)>1||(countRole(critic)&&!countRole(planner)))
  throw Error('문샷 기획자와 반론자는 각 한 명까지 배정하며 반론에는 기획자가 필요함');
 const deputies=team.deputies===undefined?(jobs.length>=4?2:jobs.length>=3?1:0):team.deputies;
 if(![0,1,2].includes(deputies))throw Error('team.deputies는 0, 1, 2 중 하나');
 const assign=(job,i,deputy)=>{
  fields(job,['role','provider','assignment']);
  if(!text(job.role)||job.role!=='3d-artist'&&!/^[a-z][a-z0-9-]*$/.test(job.role)||!deputy&&job.role.endsWith('-deputy'))
   throw Error('team.role 오류');
  if(job.provider!==undefined&&!pool.includes(job.provider))throw Error('team.provider가 pool에 없음');
  if(job.assignment!==undefined&&!text(job.assignment))throw Error('team.assignment 오류');
  const first=preferred[job.role]??'claude';
  const candidates=job.provider?[job.provider]:[...pool].sort((a,b)=>Number(b===first)-Number(a===first));
  return {id:(deputy?'D':'S')+(i+1),role:job.role,candidates,
   assignment:job.assignment??(deputy?'Synthesize the specialist reports.':'Produce a concrete deliverable for your role and the relevant criteria.'),
   rules:lookup(job.role)};
 };
 return {models,...(Object.keys(efforts).length?{efforts}:{}),...(team.gemini_backend?{gemini_backend:team.gemini_backend}:{}),context:team.context??'',specialists:jobs.map((j,i)=>assign(j,i,false)),
  deputies:['integration-deputy','quality-deputy'].slice(0,deputies).map((role,i)=>assign({role},i,true))};
}
