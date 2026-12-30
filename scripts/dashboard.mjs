#!/usr/bin/env node
// A local point-in-time view. Never call commands that join seats, acquire locks or dispatch work.
import fs from 'node:fs';
import path from 'node:path';
import {parseArgs} from 'node:util';
import {pathToFileURL} from 'node:url';
import {homeDir,ownerKey,stateFile,readState,completion,completionCurrent} from './task.mjs';
import {worktreePath,gitOut,mainRoot,reviewGap,finished} from './wave.mjs';
import {actor,boardMember,readBoard} from './lib/board-access.mjs';
import {requireMode} from './lib/persistent-host.mjs';
import {locate} from './lib/session-access.mjs';
import {approvedCalls,contractHash} from './lib/execution.mjs';
import {project,manage} from './lib/review-policy.mjs';
import {usage} from './lib/review-cycle.mjs';
import {activeChecks} from './lib/check-activity.mjs';
import {hostname} from 'node:os';
import {digest,jobs,loadReport} from './lib/studio-report.mjs';

const valid=id=>typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id);
const entries=dir=>fs.existsSync(dir)?fs.readdirSync(dir,{withFileTypes:true}):[];
const done=row=>['DONE','LANDED'].includes(row.status);
const latest=times=>times.filter(t=>typeof t==='string'&&Number.isFinite(Date.parse(t))).sort().at(-1);
const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
const budget=(limit,state,home)=>{
 const {spent,review_attempts}=usage(state,home);
 return {limit:limit??null,spent,reviews:review_attempts,remaining:limit==null?null:Math.max(0,limit-spent)};
};

function disk(dir){
 let bytes=0;
 function visit(folder){
  for(const e of fs.readdirSync(folder,{withFileTypes:true})){
   const file=path.join(folder,e.name);
   if(e.isDirectory())visit(file);
   else if(e.isFile())bytes+=fs.lstatSync(file).size;
  }
 }
 try{
  if(!fs.lstatSync(dir).isDirectory())return null;
  visit(dir);
  return bytes;
 }catch{return null;}
}

function studioStatus(state,file){
 if(state.studio.status!=='running')return state.studio.status;
 const lock=path.join(path.dirname(file),'teams',state.task_id+'-'+digest(state.started_at).slice(0,16)+'.lock');
 try{
  const {pid,host}=read(lock);
  if(host!==hostname()||!Number.isSafeInteger(pid)||pid<=0)return 'unknown';
  process.kill(pid,0);
  return 'running';
 }catch(e){return ['ENOENT','ESRCH'].includes(e.code)?'interrupted':'unknown';}
}

function action(r){
 if(done(r)||r.restricted||r.checks.length||r.studio==='running')return;
 if(r.warning==='VERIFICATION_CHANGED')return 'task.mjs verify TASK.json';
 if(r.held)return 'task.mjs resume TASK.json';
 if(r.mode==='sessions'){
  if(r.status==='BLOCKED')return 'sessions.mjs retry '+r.id;
  if(r.decisions.length)return 'sessions.mjs status';
  if(r.status==='RUNNING')return r.ready?'sessions.mjs next '+r.id:'sessions.mjs status';
  return r.waits.length?'sessions.mjs status':'sessions.mjs next';
 }
 if(r.mode==='board'){
  if(r.status==='BLOCKED')return 'board.mjs resume '+r.id;
  if(r.status==='REPORTED'&&r.ready)return 'board.mjs integrate '+r.id;
  if(r.ready)return 'board.mjs report '+r.id;
  return 'board.mjs status';
 }
 if(['failed','interrupted'].includes(r.studio)&&r.team.every(j=>j.status==='planned'))return 'studio.mjs run '+r.id;
 if(r.studio==='director_required')return 'studio.mjs status '+r.id;
 if(r.mode==='wave'&&r.status==='OPEN')return 'task.mjs start TASK.json';
 if(r.mode==='wave'&&r.ready)return 'wave.mjs land TASK.json';
 if(r.review)return 'consult.mjs preflight --task '+r.id;
 if(r.verified)return 'task.mjs finish TASK.json';
 if(r.status==='PLANNED')return 'studio.mjs plan '+r.id;
 return 'task.mjs verify TASK.json';
}

export function dashboard({repo=process.cwd(),env=process.env,now=Date.now(),history=false,disk:measure=false}={}){
 const home=homeDir(env);
 const {root,key,dir}=locate(repo,home,gitOut,contractHash);
 mainRoot(root,gitOut);
 const file=path.join(dir,'state.json'),session=fs.existsSync(file)?read(file):null;
 const board=readBoard(dir);
 if(session&&board)throw Error('CONFLICTING_BOARDS');
 const rows=[],archived=[],warnings=[],seen=new Set();
 let viewer,members=[],milestone,sessionLimit;
 const tree=id=>worktreePath(root,id,env);
 const treeRoot=path.dirname(tree('probe'));
 const mainChecks=activeChecks(home,root,now);
 function add(id,mode,role,meta={}){
  if(!valid(id)||seen.has(id))throw Error('INVALID_DASHBOARD_TASK');
  seen.add(id);
  const restricted=!!(session||board)&&viewer!=='director'&&viewer!==role;
  const row={id,mode,role,status:meta.status??'OPEN',restricted,waits:meta.waits??[],
   decisions:[],checks:[],team:[],scope:[],last:meta.at};
  rows.push(row);
  if(restricted)return;
  const job=meta.job;
  if(job?.error&&row.status==='BLOCKED')row.reason=/^[A-Z][A-Z0-9_]+(?=:|$)/.exec(job.error)?.[0]??'CHECK_SESSION_STATUS';
  if(job){
   row.budget=budget(approvedCalls(job),{task_id:id,campaign:job.binding},home);
   row.decisions.push(...session.questions.filter(q=>q.task_id===id&&!q.answer).map(q=>'질문 '+q.id));
   if(job.pending_budget)row.decisions.push('추가 예산');
   if(job.publish&&row.status!=='BLOCKED')row.status='INTEGRATING';
  }
  const work=mode==='studio'?root:tree(id);
  if(work!==root&&fs.existsSync(work)){
   if(!fs.lstatSync(work).isDirectory()||path.relative(path.resolve(work),fs.realpathSync.native(work))!=='')throw Error('UNSAFE_WORKTREE');
   if(measure)row.bytes=disk(work);
  }
  row.checks=[...mainChecks,...(work===root?[]:activeChecks(home,work,now))].filter(c=>c.task_id===id);
  row.scope=meta.scope??[];
  if(row.bytes===null)warnings.push('DISK_UNAVAILABLE '+id);
  const state=readState(id,env,root);
  if(!state&&mode==='wave'&&!row.checks.length&&fs.statSync(work).mtimeMs<now-86400000){
   archived.push(row);
   rows.pop();
   return;
  }
  const missing=job?.work??[];
  let requirements=[...missing,...(job?.manual??[])];
  if(state){
   if(state.task_id!==id||state.repo!==work||state.project_key&&state.project_key!==ownerKey(root)||
     (session&&state.campaign?.digest!==session.digest)||(board&&state.board?.digest!==board.digest))
    throw Error('TASK_BINDING_MISMATCH');
   const v=state.verify;
   row.scope=meta.scope??[...state.plan.scope,...(state.plan.allow_out_of_scope??[])];
   row.budget??=budget(state.campaign?.calls??state.plan.execution?.budget?.calls,state,home);
   row.last=latest([row.last,state.started_at,state.held?.at,v?.at,state.land?.integration?.at,
    ...state.observations?.map(o=>o.at)??[],fs.statSync(stateFile(id,env,root)).mtime.toISOString()]);
   row.held=!!state.held;
   row.verified=v?.ok===true;
   if(state.land?.repo===root&&state.land.integration?.ok)row.status='LANDED';
   if(state.studio){
    row.studio=studioStatus(state,stateFile(id,env,root));
    if(state.studio.file)row.team=jobs(loadReport(state)).map(({id,role,status})=>({id,role,status}));
    if(mode==='studio')row.status=row.studio.toUpperCase();
   }
   if(!row.team.length&&state.plan.execution?.mode==='STUDIO'&&state.plan.team)
    row.team=jobs(state.plan.team).map(({id,role})=>({id,role,status:'planned'}));
   if(!session&&!board&&!row.checks.length&&row.studio!=='running'&&
      (done(row)||row.studio==='resolved'||Date.parse(row.last)<now-86400000)){
    archived.push(row);
    rows.pop();
    return;
   }
   if(!done(row)){
    if(mode==='wave'){
     row.role=state.plan.wave_role??state.plan.owner??'worker';
     row.status='STARTED';
    }
    if(row.held)row.status='HELD';
    else if(state.land?.integration?.ok===false)row.status='INTEGRATION_FAILED';
    else if(v?.ok===false&&mode!=='sessions'&&mode!=='board')row.status='VERIFY_FAILED';
    if(row.verified&&state.contract&&!row.held&&fs.existsSync(work)){
     const current=completionCurrent(work,state);
     const {result}=completion(state,current,work,env);
     requirements=result.missing;
     row.ready=result.done;
     if(!current)row.warning='VERIFICATION_CHANGED';
     if(mode==='wave'&&row.status==='STARTED')row.status=current?'VERIFIED':'STALE';
    }else if(row.verified&&!state.contract&&!row.held&&mode==='wave'){
     const current=!!v.id&&completionCurrent(work,state);
     if(row.status==='STARTED')row.status=current?'VERIFIED':'STALE';
     if(!current)row.warning='VERIFICATION_CHANGED';
     else if(reviewGap(state,{env}))requirements=[{type:'review'}];
     else row.ready=true;
    }
   }
   if(!meta.waits)row.waits=(state.plan.after??[]).filter(dep=>!finished(dep,{repo:root,env}));
  }
  row.last=latest([row.last,...row.checks.map(c=>c.started_at)]);
  if(!done(row)){
   row.review=requirements.some(m=>m.type==='review'&&m.reason!=='SELF_REVIEW_MISSING');
   for(const m of requirements)if(m.type==='human'||m.reason==='STRUCTURE_UNKNOWN')
    row.decisions.push([m.ac,m.reason].filter(Boolean).join(' '));
   if(mode==='studio'&&row.ready)row.status='VERIFIED';
   if(row.status==='BLOCKED'&&!row.reason)row.reason=mode==='board'?'CHECK_BOARD_STATUS':'CHECK_SESSION_STATUS';
   row.action=action(row);
  }
 }
 function collect(...args){
  const n=rows.length;
  try{add(...args);}catch{
   if(rows.length===n)throw Error('INVALID_DASHBOARD_TASK');
   Object.assign(rows[n],{warning:'STATE_UNAVAILABLE',ready:false,status:'UNKNOWN'});
   warnings.push(args[0]);
  }
 }
 if(session){
  const thread=requireMode(env);
  const {summary,assignments,context,origin,base,milestone:name,library,delegation}=session;
  if(session.session!==key||summary.repo!==root||contractHash({summary,assignments,context,origin,base,milestone:name,library,
   ...(delegation?{delegation}:{})})!==session.digest)throw Error('STUDIO_REAPPROVAL_REQUIRED');
  viewer=session.members.find(m=>m.thread===thread)?.role;
  members=session.members.map(m=>m.role);
  milestone=name;
  sessionLimit=summary.budget.calls;
  for(const j of session.jobs){
   const p=summary.phases.find(p=>p.task_id===j.id);
   if(!p||assignments[j.id]!==j.binding.role||j.binding.calls!==p.calls||j.binding.digest!==session.digest)
    throw Error('SESSION_BINDING_CHANGED');
   sessionLimit+=approvedCalls(j)-p.calls;
   collect(j.id,'sessions',assignments[j.id],{job:j,status:j.status,scope:[...p.scope,...p.exceptions],
    waits:j.waits.map(w=>w.on),at:session.history?.findLast(e=>e.task_id===j.id)?.at});
  }
 }else if(board){
  if(board.plan.project!==key||board.plan.repo!==root)throw Error('BOARD_PROJECT_CHANGED');
  viewer=boardMember(board,actor(env))?.role;
  members=board.members.map(m=>m.role);
  milestone=board.plan.milestone;
  for(const j of board.plan.jobs)collect(j.id,'board',j.role,{scope:j.scope,status:board.updates[j.id].status,
   at:board.history.findLast(e=>e.target===j.id)?.at});
 }else{
  for(const e of entries(treeRoot))if(e.isDirectory()&&valid(e.name))collect(e.name,'wave','worker');
  const tasks=path.join(home,'tasks');
  const ids=new Set([...entries(tasks).filter(e=>e.isFile()&&e.name.endsWith('.json')).map(e=>e.name.slice(0,-5)),
   ...entries(path.join(tasks,'projects')).map(e=>e.name)]);
  for(const id of ids)if(valid(id)&&!seen.has(id)){
   let state;
   try{state=readState(id,env,root);}catch{warnings.push('TASK_READ_ERROR');continue;}
   if(state?.repo===root&&(state.studio||state.plan?.execution?.mode==='STUDIO'))
    collect(id,'studio','director',{status:'PLANNED'});
  }
 }
 const completed=new Set(rows.filter(done).map(r=>r.id));
 for(const row of rows)row.waits=row.waits.filter(id=>!completed.has(id));
 const candidates=rows.filter(r=>!r.restricted&&!done(r)&&!r.waits.length&&!r.warning&&!r.decisions.length&&
  !r.checks.length&&!r.held&&r.ready&&!['BLOCKED','INTEGRATION_FAILED','INTEGRATING'].includes(r.status)&&
  (r.mode==='board'?r.status==='REPORTED':r.mode==='sessions'?['NEEDS_USER','RUNNING'].includes(r.status):r.mode==='wave')).map(r=>r.id);
 let review_budget=null;
 if(fs.existsSync(path.join(home,'review-policies-v1',key,'ledger.sqlite'))&&
    (!(session||board)||viewer==='director')){
  try{
   const {active,remaining,origin_changed}=manage(project(home,root),'status');
   if(origin_changed)warnings.push('REVIEW_ORIGIN_CHANGED');
   else if(active)review_budget={daily:active.spec.daily,monthly:active.spec.monthly,remaining};
  }catch{warnings.push('REVIEW_LEDGER_UNAVAILABLE');}
 }
 const budgets=rows.map(r=>r.budget).filter(Boolean);
 const spent=budgets.reduce((n,b)=>n+b.spent,0);
 const limit=budgets.length===rows.length&&rows.length&&budgets.every(b=>b.limit!==null)
  ?sessionLimit??budgets.reduce((n,b)=>n+b.limit,0):null;
 return {archive_count:archived.length,...(history?{archived}:{}),review_budget,project:path.basename(root),at:new Date(now).toISOString(),milestone,viewer,members,rows,warnings,candidates,
  completed:completed.size,pending_reviews:rows.filter(r=>r.review).length,decisions:rows.reduce((n,r)=>n+r.decisions.length,0),
  worktree_bytes:measure?rows.reduce((n,r)=>n+(r.bytes??0),0):null,spent,limit,remaining:limit===null?null:Math.max(0,limit-spent)};
}
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const size=n=>n==null?'—':n>=1048576?(n/1048576).toFixed(1)+' MiB':n+' B';
const time=t=>t?new Date(t).toISOString().replace('T',' ').slice(0,19):'—';
const list=items=>items.map(esc).join('<br>')||'—';

function card(r){
 const tone=done(r)?'ok':r.warning||r.decisions.length||/BLOCK|FAIL|HELD/.test(r.status)?'alert':'';
 const checks=r.checks.map(c=>(c.phase==='static'?'정적 검사':'수용 검사')+' '+c.index+'/'+c.total+' · '+Math.floor(c.elapsed_ms/1000)+'s');
 const detail=[r.reason,...r.decisions,...r.waits.map(id=>'← '+id),r.review?'검토 대기':'',r.warning].filter(Boolean);
 const team=r.team.map(j=>j.id+' '+j.role+' · '+j.status);
 const b=r.budget;
 return `<tr><td><small>${esc(r.mode)}</small><strong>${esc(r.role)}</strong>${esc(r.id)}</td>
 <td><b class="${tone}">${esc(r.status)}</b>${r.verified?'<small>검증 통과 기록</small>':''}
 ${r.studio?'<small>Studio · '+esc(r.studio)+'</small>':''}${team.length?list(team):''}</td>
 <td>${list(detail)}${r.action?'<code>node '+esc(r.action)+'</code>':''}</td>
 <td>${r.restricted?'담당자 전용':'<details><summary>범위 '+r.scope.length+'건</summary>'+list(r.scope)+'</details>'}<small>${size(r.bytes)}</small></td>
 <td>${list(checks)}<small>${time(r.last)}</small></td>
 <td>${b?esc(b.spent+' / '+(b.limit??'—'))+'<small>검토 '+b.reviews+'회 · 잔여 '+(b.remaining??'—')+'</small>':'—'}</td></tr>`;
}

export function render(d){
 const count=d.rows.length,limited=d.rows.some(r=>r.restricted);
 const policy=d.review_budget;
 const stats=[['완료 카드',d.completed+' / '+count],['검토 대기',d.pending_reviews],['사람 판단',d.decisions],
  ['호출 사용 / 한도',d.spent+' / '+(d.limit??'—')],['잔여 호출',d.remaining??'—'],['작업트리',size(d.worktree_bytes)]];
 return `<!doctype html><html lang="ko"><head><meta charset="utf-8">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
 <meta name="viewport" content="width=device-width,initial-scale=1">
 <title>${esc(d.project)} · Studio</title><style>
 *{box-sizing:border-box}body{margin:0;background:#10151e;color:#e9eef9;font:15px/1.6 system-ui,sans-serif}
 main{max-width:1440px;margin:auto;padding:4vw}header,section{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap}
 h1{font-size:32px;line-height:1.3;margin:8px 0}h2{font-size:17px;margin:28px 0 10px}p,small,th{color:#acbcd0}small,strong,code{display:block}
 section{margin:25px 0}article{background:#1b2433;flex:1 0 145px;padding:14px 18px;border-radius:10px}
 article strong{font-size:24px;font-variant-numeric:tabular-nums}progress{width:100%;height:8px;accent-color:#6de5c2}
 div{overflow:auto}table{width:100%;min-width:940px;border-collapse:collapse;text-align:left}
 td,th{padding:14px 12px;vertical-align:top;border-bottom:1px solid #324155;overflow-wrap:anywhere;max-width:310px}
 th{font-size:13px;background:#1b2433}b,summary{color:#95c6ff}summary{cursor:pointer}code{margin-top:6px;font-size:13px;color:#bfd2ec}
 .ok{color:#6de5c2}.alert{color:#ffbd78}footer{margin-top:30px;color:#acbcd0;font-size:13px}
 </style></head><body><main><header><div><small>HF GAME STUDIO · LOCAL SNAPSHOT</small><h1>${esc(d.project)} · ${esc(d.milestone??'작업 현황')}</h1></div>
 <small>${time(d.at)} UTC · ${esc(d.viewer??'조회')}</small></header>
 ${d.members.length?'<p>참여 역할 · '+esc(d.members.join(' / '))+'</p>':''}
 ${limited?'<p class="alert">다른 역할의 상세 정보는 숨김 처리했습니다. 예산·검토·판단·용량은 조회 가능한 범위만 집계합니다.</p>':''}
 ${d.warnings.length?'<p class="alert">일부 기록 확인 불가 · '+esc(d.warnings.join(', '))+'</p>':''}
 ${policy?'<p>프로젝트 외부 검토 잔여 · 오늘 '+esc(policy.remaining.daily)+' / '+esc(policy.daily)+' · 이번 달 '+esc(policy.remaining.monthly)+' / '+esc(policy.monthly)+' (UTC)</p>':''}
 <section>${stats.map(([k,v])=>'<article><small>'+k+'</small><strong>'+esc(v)+'</strong></article>').join('')}</section>
 <progress max="${count||1}" value="${d.completed}"></progress>
 <h2>통합 재확인 순서 · ${esc(d.candidates.join(' → ')||'후보 없음')}</h2>
 <div><table><thead><tr><th>역할 / 카드</th><th>기록 상태</th><th>대기 사유 / 다음 명령</th><th>파일 / 용량</th><th>실행 검사 / 최근 기록 UTC</th><th>호출 / 한도</th></tr></thead>
 <tbody>${d.rows.map(card).join('')}</tbody></table></div>
 ${count?'':'<p>표시할 작업이 없습니다.</p>'}
  ${d.archive_count?'<details><summary>완료·장기 미활동 '+d.archive_count+'건'+(d.archived?'':' · --history로 조회')+'</summary>'+(d.archived?'<div><table><tbody>'+d.archived.map(card).join('')+'</tbody></table></div>':'')+'</details>':''}
 <footer>생성 시점의 기록입니다. 파일 범위는 작업 계획 기준이며 통합 전 실제 검증과 승인이 필요합니다. 명령은 해당 역할과 작업 폴더에서 실행하세요. TASK.json은 실제 작업 파일로 바꾸세요.</footer>
 </main></body></html>`;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const {values}=parseArgs({options:{history:{type:'boolean'},disk:{type:'boolean'},repo:{type:'string'},out:{type:'string'},json:{type:'boolean'}}});
  const data=dashboard(values);
  const body=values.json?JSON.stringify(data,null,2):render(data);
  if(values.out)fs.writeFileSync(values.out,body+'\n',{flag:'wx',mode:0o600});
  else console.log(body);
 }catch(e){console.error(e.message);process.exitCode=2;}
}
