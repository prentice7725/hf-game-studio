#!/usr/bin/env node
// 웨이브: 서로 기다릴 것이 없고 범위가 겹치지 않는 작업을, 작업마다 다른 git 워크트리에서 동시에 돌린다(시험 중).
// 워커를 띄우는 것은 호스트(리드)의 몫이고, 작업 하나하나의 start·verify·review는
// task.mjs와 consult.mjs를 그 작업의 워크트리를 --repo로 해서 그대로 쓴다.
//
//   plan  T1.json T2.json ...  의존(after)·범위 겹침·검사 기준 파일을 보고 웨이브를 나눠 보여 준다. 상태를 바꾸지 않는다.
//   open  T1.json ...          한 웨이브의 작업마다 워크트리를 만든다. 본 트리가 깨끗해야 하고, 작업끼리 기다릴 것이 없어야 한다.
//   land  T1.json ...          verify와 리뷰가 끝난 작업의 변경을 본 트리로 옮기고, 합친 트리에서 모든 작업의 검사를 다시 돌린다.
//                              커밋은 하지 않는다(사용자가 시킬 때만). --unreviewed "이유"는 리뷰 없이 들인다.
//   close T1.json ...          들인 작업의 워크트리를 지운다. --discard는 들이지 않은 작업도 버린다.
//   delegation-plan, delegate, publish, history, revoke  공용 파일과 일반 웨이브 전결은 docs/lead/waves.md 참고
// 사용법: node scripts/wave.mjs <plan|open|land|close> <TASK.json>... [--repo DIR] [--host H] [--unreviewed TEXT] [--discard] [--json]
//
// 워크트리는 HFGS_HOME/worktrees/<저장소 이름>-<경로 해시>/<task_id>에 만든다. 브랜치를 만들지 않고(HEAD를 떼어 놓음) 커밋도 하지 않는다.
// 변경은 파일 복사로 옮긴다: 범위가 겹치지 않는 작업만 한 웨이브에 들어오므로 합칠 것이 없고, 본 트리에는 한 작업씩 할 때와 같은
// "커밋 안 된 변경"이 남는다. 설계와 한계는 docs/design/game-studio-v4-waves.md.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {processLock} from './lib/process-lock.mjs';
import {assertVerifiedForms} from './lib/publication-proof.mjs';
import {prepareLanding,withLanding} from './lib/landing.mjs';
import {checkoutInfo,worktreeStatus} from './lib/git-state.mjs';
import {checkSession,projectDir} from './lib/session-access.mjs';
import {boardFile} from './lib/board-access.mjs';
import {sharedPlan,sharedCheck} from './lib/shared-files.mjs';
import {contractHash} from './lib/execution.mjs';
import {pathToFileURL} from 'node:url';
import {sealed} from './lib/review-receipt.mjs';
import {plan,check,finish,completion,completionCurrent,verificationIdentity,loadKinds,criteriaFiles,readState,writeState,homeDir,dirtyPaths,changedFiles,hashFiles,slashPath,STUDIO_ROOT} from './task.mjs';
import {reportsDir} from './consult.mjs';
import {runChecks,passed,broken,quote} from './lib/checks.mjs';
import {resolveHost,hostWarning} from './lib/host.mjs';

function fail(m){throw Error(m);}
const list=(xs,n=5)=>`${xs.slice(0,n).join(', ')}${xs.length>n?` 외 ${xs.length-n}개`:''}`;
export function gitOut(repo,args){
 const r=spawnSync('git',['-C',repo,...args],{encoding:'utf8',maxBuffer:64*1024*1024,windowsHide:true});
 if(r.status!==0)fail(`git ${args.join(' ')} 실패: ${String(r.stderr).trim()}`);
 return r.stdout;
}
const real=p=>{try{return fs.realpathSync(p);}catch{return path.resolve(p);}};
// Git expands Windows short names and normalizes casing. Compare existing
// directories by native path without changing stored paths or worktree keys.
function same(a,b){
 if(typeof a!=='string'||typeof b!=='string')return false;
 if(real(a)===real(b))return true;
 if(process.platform!=='win32')return false;
 try{return fs.realpathSync.native(a)===fs.realpathSync.native(b);}catch{return false;}
}

// ── 웨이브 나누기 ──
// Godot이 파일 곁에 만드는 .uid·.import는 원래 파일과 같은 것으로 본다(task.mjs inScope와 같은 규칙).
const norm=f=>slashPath(f).replace(/^\.\//,'').replace(/\.(uid|import)$/,'');
// 작업이 쓸 수 있는 파일. 두 작업의 이 집합이 겹치면 한 웨이브에 넣지 않는다.
export const writeSet=p=>[...new Set([...p.scope,...(p.allow_out_of_scope??[])].map(norm))];

// 레인: 동시에 둘이 쓸 수 없는 것. 같은 레인의 작업은 한 웨이브 안에서도 차례로 한다.
export const LANES={
 'asset-pipeline':'GPU가 하나이고 후보는 사용자가 보고 듣고 고른다. 리드가 차례로 한다',
 'godot-editor':'플레이테스트는 godot-ai와 함께 띄운 에디터 하나를 쓴다. 에디터로 그 작업의 워크트리를 열어 차례로 한다',
 'local-server':'스크린샷 검사가 같은 포트로 개발 서버를 띄운다'
};
const lanesFrom=({owner,commands})=>[
 ...(owner==='asset-pipeline'?['asset-pipeline']:[]),
 ...(commands.some(c=>/godot-playtest\.mjs/.test(c))?['godot-editor']:[]),
 ...(commands.some(c=>/screenshot\.mjs.*\s--serve\s/.test(c)&&!c.includes('{HFGS_PORT}'))?['local-server']:[])
];
const shown=c=>Array.isArray(c)?c.join(' '):String(c);

function readTask(file,approvedTaskHash){
 const input=JSON.parse(fs.readFileSync(file,'utf8'));
 if(approvedTaskHash!==undefined&&contractHash(input)!==approvedTaskHash)fail('TASK_CHANGED');
 return input;
}

export function describePlan(p){
 return {id:p.task_id,kind:p.kind,after:p.after??[],writes:writeSet(p),criteria:p.criteria_files.map(norm),
   lanes:lanesFrom({owner:p.owner,commands:[...p.static_commands,...p.acceptance_commands].map(shown)})};
}

// 작업 파일 하나를 웨이브 계산에 쓸 모양으로 바꾼다. 가능하면 task.mjs plan을 그대로 쓴다.
// strict가 아니면(plan 명령) plan이 거절해도 계속한다: 마일스톤 전체를 미리 나눌 때는 앞 작업이 만들 파일(참조 이미지 등)이 아직 없다.
function describe(file,{repo,host,warn,strict,approvedTaskHash}){
 let input;
 try{input=readTask(file,approvedTaskHash);}catch(e){fail(`작업 파일을 읽지 못함: ${file} (${e.message})`);}
 const base={file:path.resolve(file),input};
 try{
  const p=plan(input,{repo,warn:m=>warn(`${input?.task_id??file}: ${m}`),baselineWarning:false,host});
  return {...base,...describePlan(p)};
 }catch(e){
  if(strict)fail(`${input?.task_id??file}: ${e.message}`);
  const kind=loadKinds().kinds[input?.kind];
  if(!kind||typeof input.task_id!=='string'||!Array.isArray(input.scope?.paths)||(input.after!==undefined&&!Array.isArray(input.after)))fail(`${input?.task_id??file}: ${e.message}`);
  warn(`${input.task_id}: 지금 트리에서는 plan을 통과하지 못함(앞 작업이 만드는 파일을 기다리는 것이면 그 웨이브 뒤에 통과한다): ${e.message}`);
  return {...base,id:input.task_id,kind:input.kind,after:input.after??[],writes:writeSet({scope:input.scope.paths,allow_out_of_scope:input.allow_out_of_scope}),
   criteria:criteriaFiles(input,kind).map(norm),pending:true,
   lanes:lanesFrom({owner:kind.owner,commands:[...(input.static_commands??[]).map(shown),...(input.acceptance_commands??[]).map(shown),
    ...[input.screenshot].flat().filter(x=>x?.serve).map(x=>'screenshot.mjs --serve '+x.serve)]})};
 }
}
export function loadTasks(files,opts){
 if(!files.length)fail('작업 파일이 하나 이상 필요함');
 const tasks=files.map(f=>describe(f,opts));
 const dup=tasks.map(t=>t.id).find((id,i,all)=>all.indexOf(id)!==i);
 if(dup)fail(`같은 task_id가 두 번 들어옴: ${dup}`);
 return tasks;
}

// 작업을 웨이브로 나눈다. 앞 웨이브가 본 트리에 들어와 커밋된 뒤에야 다음 웨이브를 연다.
// 기다리는 이유는 셋: 작업 파일의 after, 다른 작업이 쓰는 파일이 이 작업의 검사 기준인 경우, 쓰는 파일이 겹치는 경우(목록의 앞 작업이 먼저).
// done(id): 목록에 없는 after가 이미 끝났는지. 반환은 웨이브의 배열이고 각 작업에 waits(누구를 왜 기다리는지)가 붙는다.
export function waves(tasks,{done=()=>false}={}){
 const byId=new Map(tasks.map(t=>[t.id,t]));
 const waits=new Map(tasks.map(t=>[t.id,[]]));
 const add=(t,u,why)=>{if(!waits.get(t.id).some(w=>w.on===u.id))waits.get(t.id).push({on:u.id,why});};
 const shared=(a,b)=>a.filter(f=>b.includes(f));
 for(const t of tasks)for(const a of t.after){
  if(byId.has(a))add(t,byId.get(a),'after');
  else if(!done(a))fail(`WAVE_DEP_PENDING: ${t.id}의 after에 있는 ${a}가 목록에 없고, 끝나서 본 트리에 들어온 기록도 없음`);
 }
 for(const t of tasks)for(const u of tasks){
  const f=u===t?[]:shared(u.writes,t.criteria);
  if(f.length)add(t,u,`검사 기준 ${f[0]}를 ${u.id}가 씀`);
 }
 // 이미 순서가 정해진 두 작업(직접이든 다른 작업을 거쳐서든)에는 겹침 때문에 순서를 더하지 않는다.
 const reaches=(from,to,seen=new Set())=>from===to||(!seen.has(from)&&(seen.add(from),waits.get(from).some(w=>reaches(w.on,to,seen))));
 tasks.forEach((t,i)=>{
  for(const u of tasks.slice(0,i)){
   const f=shared(u.writes,t.writes);
   if(f.length&&!reaches(t.id,u.id)&&!reaches(u.id,t.id))add(t,u,`범위 겹침(${f[0]})`);
  }
 });
 const level=new Map(),stack=[];
 const depth=id=>{
  if(level.has(id))return level.get(id);
  if(stack.includes(id))fail(`WAVE_CYCLE: 작업이 서로를 기다림: ${[...stack.slice(stack.indexOf(id)),id].join(' → ')}`);
  stack.push(id);
  const d=1+Math.max(0,...waits.get(id).map(w=>depth(w.on)));
  stack.pop();level.set(id,d);
  return d;
 };
 const out=[];
 for(const t of tasks)(out[depth(t.id)-1]??=[]).push({...t,waits:waits.get(t.id)});
 return out;
}

// 한 웨이브 안의 갈래. 레인이 없는 작업은 혼자 한 갈래, 레인을 나눠 쓰는 작업들은 차례로 하는 한 갈래다.
export function strands(wave){
 const out=[];
 for(const t of wave){
  if(!t.lanes.length){out.push({lanes:[],tasks:[t]});continue;}
  const hit=out.filter(s=>s.lanes.some(l=>t.lanes.includes(l)));
  const merged={lanes:[...new Set([...hit.flatMap(s=>s.lanes),...t.lanes])],tasks:[...hit.flatMap(s=>s.tasks),t]};
  out.splice(0,out.length,...out.filter(s=>!hit.includes(s)),merged);
 }
 return out;
}

// ── 워크트리 ──
export function worktreePath(repo,taskId,env=process.env){
 const root=real(repo);
 return path.join(homeDir(env),'worktrees',`${path.basename(root).replace(/[^\w.-]/g,'_')}-${crypto.createHash('sha256').update(root).digest('hex').slice(0,8)}`,taskId);
}
// --repo는 본 저장소의 루트여야 한다. 워크트리 안에서 웨이브를 다시 열면 들일 곳이 어긋난다.
export function mainRoot(repo,git){
 const {top,gitDir,common,head}=checkoutInfo(repo,git);
 if(!same(top,repo))fail(`--repo는 게임 저장소의 루트여야 함: ${top}`);
 const shared=path.resolve(repo,common);
 if(!same(gitDir,shared))fail('--repo가 워크트리임: 웨이브는 본 저장소에서 연다');
 return {root:path.resolve(repo),shared,head};
}
// 작업표와 전결 통합은 본 트리 통합 검사까지 요구한다.
export const finished=(id,{repo,env,landedOnly=false})=>{
 const s=readState(id,env,repo);
 if(!s||s.held)return false;
 if(same(s.land?.repo,repo))return s.land.integration?.ok===true;
 if(landedOnly||!s.verify?.ok||!same(s.repo,repo))return false;
 if(!s.contract)return true;
 const current=completionCurrent(repo,s);
 return completion(s,current,repo,env).result.done;
};
// git이 무시해서 워크트리에 따라오지 않는 폴더(node_modules, .godot 등). 검사에 필요하면 워커가 워크트리 안에서 다시 만든다.
// 링크로 나눠 쓰지 않는다: 폴더만 무시하는 규칙(node_modules/)은 링크를 추적 안 된 파일로 보고, Windows의 정션은 지울 때 원본까지 따라갈 수 있다.
export function ignoredDirs(repo,{git=gitOut}={}){
 return git(repo,['ls-files','-z','--others','--ignored','--exclude-standard','--directory']).split('\0').filter(f=>f.endsWith('/')).map(f=>{
  const dir=f.slice(0,-1),parent=path.posix.dirname(dir);
  if(path.posix.basename(dir)!=='node_modules'||!fs.existsSync(path.join(repo,parent,'package.json')))return {dir:f};
  const lock=fs.existsSync(path.join(repo,parent,'package-lock.json'));
  return {dir:f,restore:`npm${parent==='.'?'':` --prefix ${quote(parent)}`} ${lock?'ci':'install'}`};
 });
}
const startCommand=(file,dir)=>['node',slashPath(path.join(STUDIO_ROOT,'scripts','task.mjs')),'start',slashPath(file),'--repo',slashPath(dir)].map(quote).join(' ');

function hasBoard(shared,env){
 const home=homeDir(env);
 if(!fs.existsSync(path.join(home,'sessions-v1')))return false;
 const key=contractHash(fs.realpathSync.native(shared));
 return fs.existsSync(boardFile(projectDir(home,key)));
}
// Serialize admission per Git common directory, including older runs that
// predate the guard. No new claim survives the owner process.
export function admitRun(repo,env,mode,run,{git=gitOut,campaignDigest}={}){
 const {root,shared}=mainRoot(repo,git);
 const home=homeDir(env),key=contractHash(fs.realpathSync.native(shared)),dir=projectDir(home,key);
 const locks=path.join(home,'admission-v1');
 fs.mkdirSync(locks,{recursive:true,mode:0o700});
 const release=processLock(path.join(locks,key+'.lock'));
 const read=file=>JSON.parse(fs.readFileSync(file,'utf8'));
 try{
  if(fs.existsSync(boardFile(dir)))fail('ACTIVE_WAVE_BOARD');
  const session=path.join(dir,'state.json');
  if(fs.existsSync(session)&&mode!=='sessions'&&(!campaignDigest||read(session).digest!==campaignDigest))
   fail('ACTIVE_MULTI_SESSION_STUDIO');
  const campaigns=path.join(home,'campaigns');
  if(fs.existsSync(campaigns))for(const entry of fs.readdirSync(campaigns,{withFileTypes:true})){
   if(!entry.isDirectory())continue;
   const file=path.join(campaigns,entry.name,'state.json');
   if(!fs.existsSync(file))continue;
   const active=read(file);
   if(!same(active.summary?.repo,root)||active.completed?.length===active.summary.phases.length)continue;
   if(!campaignDigest||active.digest!==campaignDigest)fail('ACTIVE_CAMPAIGN: '+entry.name);
  }
  if(mode!=='wave'){
   const folder=path.dirname(worktreePath(root,'probe',env));
   if(fs.existsSync(folder))for(const item of fs.readdirSync(folder,{withFileTypes:true})){
    if(!item.isDirectory())continue;
    const prior=readState(item.name,env,root);
    if(prior?.land?.integration?.ok&&same(prior.land.repo,root))continue;
    fail('ACTIVE_WAVE: '+item.name);
   }
  }
  return run();
 }finally{release();}
}

export function open(files,options={}){
 const {repo=process.cwd(),env=process.env,boardOpening=false}=options;
 return admitRun(repo,env,boardOpening?'board':'wave',()=>{
  const workers=openLocked(files,options);
  return boardOpening?options.registerBoard(workers):workers;
 },options);
}
function openLocked(files,{parallel=false,expectedHead,expectedBranch,approvedTaskHash,repo=process.cwd(),env=process.env,git=gitOut,warn=()=>{},host=resolveHost({env}).host}={}){
 const {root,head,shared}=mainRoot(repo,git);
 if(hasBoard(shared,env))fail('ACTIVE_WAVE_BOARD');
 if(expectedHead&&expectedHead!==head)fail('PARALLEL_BASE_CHANGED');
 const tasks=loadTasks(files,{repo:root,host,warn,strict:true,approvedTaskHash});
 if(parallel||tasks.some(t=>t.input.execution?.parallel_write)){
  const sharedSettings=/(?:^|\/)(?:project\.godot|project\.settings|package\.json|package-lock\.json|pnpm-lock\.yaml|yarn\.lock|Cargo\.lock|Gemfile\.lock|tsconfig(?:\.[^/]+)?\.json|vite\.config\.[^/]+|\.env(?:\.[^/]+)?)$|\.(?:tscn|scn|unity|uproject|lock)$/i;
  for(const t of tasks){
   if(!parallel&&!t.input.execution?.parallel_write)fail('PARALLEL_WRITE_CONTRACT_REQUIRED: '+t.id);
   const shared=t.writes.find(f=>sharedSettings.test(f)||(fs.existsSync(path.join(root,f))&&fs.statSync(path.join(root,f)).isDirectory()));
   if(shared)fail('PARALLEL_WRITE_LEAD_ONLY: '+shared);
  }
 }
 const ended=tasks.filter(t=>finished(t.id,{repo:root,env})).map(t=>t.id);
 if(ended.length)fail(`이미 끝난 작업: ${ended.join(', ')} (다시 할 것이면 본 트리에서 task.mjs start --restart)`);
 // 워크트리는 HEAD에서 만들어진다. 커밋 안 된 변경(준비 변경, 앞 웨이브가 들인 것)은 워크트리에 없으므로 먼저 커밋돼 있어야 한다.
 if(expectedBranch!==undefined){
  const live=worktreeStatus(root,git);
  if(live.branch!==expectedBranch||live.head!==head)fail('PARALLEL_BASE_CHANGED');
  if(live.dirty)fail('PARALLEL_MAIN_DIRTY');
 }else{
  const dirty=dirtyPaths(root,{git});
  if(dirty.length)fail(`WAVE_DIRTY: 본 트리에 커밋 안 된 변경 ${dirty.length}개(${list(dirty)}). 워크트리는 마지막 커밋에서 만들어져 이 변경이 빠진다. 사용자에게 커밋을 물은 뒤 다시 open`);
 }
 const w=waves(tasks,{done:id=>finished(id,{repo:root,env})});
 if(w.length>1)fail(`WAVE_NOT_INDEPENDENT: 한 웨이브에 넣을 수 없음: ${w.slice(1).flat().map(t=>`${t.id}는 ${t.waits.map(x=>`${x.on} 뒤(${x.why})`).join(', ')}`).join('; ')}. wave.mjs plan이 나눈 대로 앞 웨이브를 들이고 커밋한 뒤 열 것`);
 let known;
 const knownTrees=()=>known??=new Set(git(root,['worktree','list','--porcelain']).split('\n').filter(l=>l.startsWith('worktree ')).map(l=>real(l.slice(9))));
 const todo=tasks.map(t=>{
  const dir=worktreePath(root,t.id,env);
  if(!fs.existsSync(dir))return {t,dir,reused:false};
  if(!knownTrees().has(real(dir)))fail(`WAVE_PATH_TAKEN: ${dir}가 이미 있는데 이 저장소의 워크트리가 아님. 확인하고 지운 뒤 다시 open`);
  const at=git(dir,['rev-parse','HEAD']).trim();
  if(at!==head)fail(`WAVE_STALE_WORKTREE: ${t.id}의 워크트리가 옛 커밋(${at.slice(0,7)})에 있음. 들일 것이 없으면 wave.mjs close --discard로 버리고 다시 open`);
  return {t,dir,reused:true};
 });
 for(const {dir,reused} of todo){
  if(reused)continue;
  fs.mkdirSync(path.dirname(dir),{recursive:true});
  git(root,['worktree','add','--detach',dir,head]);
 }
 return {repo:root,head,strands:strands(w[0]),missing:ignoredDirs(root,{git}),
  worktrees:todo.map(({t,dir,reused})=>({task_id:t.id,kind:t.kind,lanes:t.lanes,path:dir,reused,start_command:startCommand(t.file,dir)}))};
}

// ── 들이기 ──
// 워크트리에서 이 작업이 바꾼 파일과 해시(task.mjs verify와 같은 규칙).
function changedIn(dir,state,git){
 const {changed:files,nowHash:hash}=changedFiles(dir,state,git);
 return Object.fromEntries(files.map(f=>[f,hash[f]??null]));
}
const sameFiles=(a,b)=>Object.keys(a).length===Object.keys(b).length&&Object.keys(a).every(f=>f in b&&a[f]===b[f]);
// verify 뒤에 한 리뷰가 있고, 통과했거나 지적을 모두 처분했는지. 문제가 있으면 그 이유를 돌려준다.
// act로 처분한 지적은 고쳐서 다시 verify·review를 해야 하므로(그러면 새 리뷰가 생긴다) 남아 있으면 들이지 않는다.
export function reviewGap(state,{env=process.env}={}){
 const dir=reportsDir(env);
 const reports=(fs.existsSync(dir)?fs.readdirSync(dir):[]).filter(f=>f.endsWith('.json')).map(f=>{try{return JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'));}catch{return null;}})
  .filter(r=>r?.kind==='review'&&(!state.review_receipts||r.task_id===state.task_id&&r.verification_id===state.verify.id&&r.coverage==='FULL'&&r.base===state.verify.base&&sealed(homeDir(env),r))&&same(r.repo,state.repo)&&r.created_at>state.verify.at).sort((a,b)=>a.created_at<b.created_at?-1:1);
 const last=reports.at(-1);
 if(!last)return `마지막 verify(${state.verify.at}) 뒤에 한 리뷰가 없음: ${state.verify.review_command}`;
 if(last.verdict==='pass')return null;
 const ids=found=>found.map(f=>f.id).join(', ');
 const open=last.findings.filter(f=>!f.disposition),act=last.findings.filter(f=>f.disposition==='act');
 if(open.length)return `리뷰(${last.verdict}) 지적 ${ids(open)}에 처분이 없음: consult.mjs dispose로 남길 것`;
 if(act.length)return `act로 처분한 지적 ${ids(act)}이 남음: 고쳐서 다시 verify와 review를 할 것`;
 return null;
}
// 여러 작업을 한꺼번에 들인다. 하나라도 조건에 안 맞으면 아무것도 옮기지 않는다.
// 옮긴 뒤에는 합친 트리에서 모든 작업의 정적·수용 검사를 다시 돌린다(작업끼리 서로를 깨뜨렸는지는 여기서만 드러난다).
export function land(files,options={}){
 const {repo=process.cwd(),env=process.env,git=gitOut,previewRoot}=options;
 const source=mainRoot(repo,git);
 return withLanding(homeDir(env),previewRoot??source.root,dir=>landLocked(files,source,dir,options));
}
function landLocked(files,{root:sourceRoot,shared,head:sourceHead},landingDir,{repo=process.cwd(),env=process.env,git=gitOut,warn=()=>{},host=resolveHost({env}).host,checks=runChecks,unreviewed,previewRoot,approvedTaskHash,approvedTaskHashes,boardDigest}={}){
 const root=previewRoot??sourceRoot;
 const boarded=hasBoard(shared,env);
 if(previewRoot){
  const info=checkoutInfo(root,git);
  if(same(root,sourceRoot)||!same(info.top,root)||!same(path.resolve(root,info.common),shared)||
     info.head!==sourceHead)fail('INVALID_INTEGRATION_TREE');
 }
 if(unreviewed!==undefined&&!(typeof unreviewed==='string'&&unreviewed.trim()))fail('--unreviewed에는 리뷰 없이 들이는 이유를 적을 것');
 if(!files.length)fail('작업 파일이 하나 이상 필요함');
 const problems=[],owner=new Map();
 if(approvedTaskHashes!==undefined&&(!previewRoot||approvedTaskHash!==undefined||
    !Array.isArray(approvedTaskHashes)||approvedTaskHashes.length!==files.length))fail('INVALID_TASK_HASHES');
 const tasks=files.map((file,index)=>{
  if(approvedTaskHashes&&typeof approvedTaskHashes[index]!=='string')fail('INVALID_TASK_HASHES');
  const input=readTask(file,approvedTaskHashes?approvedTaskHashes[index]:approvedTaskHash),id=input?.task_id;
  const state=typeof id==='string'&&/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id)?readState(id,env,sourceRoot):fail(`task_id가 없거나 형식이 틀림: ${file}`);
  const dir=worktreePath(sourceRoot,id,env);
  if(!state)fail(`LAND_NOT_STARTED: ${id}의 시작 기록이 없음`);
  if(boarded&&(!state.board||state.board.digest!==boardDigest||previewRoot||unreviewed!==undefined))fail('ACTIVE_WAVE_BOARD');
  if(state.board){
   checkSession(state,homeDir(env),env,{integration:true});
   if(!sameFiles(hashFiles(root,state.plan.criteria_files),state.criteria_before))fail('BOARD_CRITERIA_CHANGED');
  }
  if(!same(state.repo,dir))fail(`LAND_NOT_WAVE: ${id}는 웨이브 워크트리(${dir})에서 한 작업이 아님(기록된 저장소: ${state.repo})`);
  if(!fs.existsSync(dir))fail(`LAND_NO_WORKTREE: ${id}의 워크트리가 없음: ${dir}`);
  if(state.held)problems.push(`${id}: 보류한 작업(${state.held.reason})`);
  else if(!state.verify?.ok)problems.push(`${id}: verify를 통과하지 않음`);
 else if(state.contract&&!finish(input,{repo:dir,env,host,git}).done)problems.push(`${id}: LAND_INCOMPLETE: finish 미완료`);
  else{
   const now=changedIn(dir,state,git);
   if(state.baseline_contract&&verificationIdentity(dir,state,git)!==state.verify.id||!state.verify.changed_hashes||!sameFiles(now,state.verify.changed_hashes))problems.push(`${id}: LAND_STALE: verify 뒤에 워크트리가 바뀜. 다시 verify와 review를 할 것`);
   else if(!state.contract&&unreviewed===undefined){const gap=reviewGap(state,{env});if(gap)problems.push(`${id}: LAND_REVIEW: ${gap}`);}
   for(const f of Object.keys(now)){
    if(owner.has(f))problems.push(`LAND_OVERLAP: ${f}를 ${owner.get(f)}와 ${id}가 모두 바꿈`);
    owner.set(f,id);
   }
   return {input,id,state,dir,files:now};
  }
  return {input,id,state,dir,files:{}};
 });
 if(new Set(tasks.map(t=>t.id)).size!==tasks.length)fail('같은 task_id가 두 번 들어옴');
 // 본 트리 쪽: 이 작업이 바꾼 파일을 본 트리에서도 누가 바꿨으면(커밋했든 안 했든) 덮어쓰지 않는다.
 // 같은 작업을 다시 들이는 경우(통합 검사 실패 뒤 고침)는 지난번에 들인 내용 그대로일 때만 덮어쓴다.
 const preview=previewRoot?worktreeStatus(root,git):null;
 if(preview&&(preview.dirty||preview.branch!==null))fail('INVALID_INTEGRATION_TREE');
 const mainDirty=preview?[]:dirtyPaths(root,{git}),mainHash=hashFiles(root,mainDirty);
 const head=preview?.head??git(root,['rev-parse','HEAD']).trim();
 if(head!==sourceHead)fail('LAND_BASE_CHANGED');
 // Compare the two trees once per starting revision, even for large asset batches.
 if(problems.length)fail('들이지 않음(본 트리는 그대로):\n'+problems.join('\n'));
 for(const task of tasks)assertVerifiedForms(task.state.verify.git_forms);
 const transaction=prepareLanding(landingDir,root,head,tasks,git);
 const differences=new Map([[head,new Set()]]);
 for(const t of tasks){
  if(!differences.has(t.state.head)){
   const changed=git(root,['diff','--no-renames','--name-only','-z',t.state.head,head,'--']);
   differences.set(t.state.head,new Set(changed.split('\0').filter(Boolean)));
  }
 }
 for(const t of tasks){
  const prev=same(t.state.land?.repo,root)?t.state.land.files:{};
  for(const f of new Set([...Object.keys(t.files),...Object.keys(prev)])){
   if(transaction.entries.get(f)?.resumed)continue;
   if(mainDirty.includes(f)){if(!(f in prev)||prev[f]!==(mainHash[f]??null))problems.push(`${t.id}: LAND_CONFLICT: ${f}가 본 트리에서 커밋 안 된 채 바뀌어 있음`);}
   else if(differences.get(t.state.head).has(f))problems.push(`${t.id}: LAND_CONFLICT: ${f}가 이 작업의 시작 커밋(${t.state.head.slice(0,7)}) 뒤에 본 트리에서 바뀜`);
  }
 }
 if(problems.length)fail(`들이지 않음(본 트리는 그대로):\n${problems.map(p=>'  '+p).join('\n')}`);
 const overlay=new Map(tasks.flatMap(t=>Object.keys(t.files).map(f=>[f,t.dir])));
 for(const t of tasks){
  if(t.state.plan?.execution?.sources?.some(s=>s.ref)&&!sameFiles(hashFiles(root,t.state.plan.criteria_files),t.state.criteria_before))
   fail('SOT_REVALIDATION_REQUIRED: '+t.id);
  const shared=sharedPlan(root,t.input);
  if(!shared&&!t.state.plan?.shared)continue;
  if(contractHash(shared??null)!==contractHash(t.state.plan?.shared??null)||
     Object.entries(hashFiles(root,shared.criteria)).some(([name,hash])=>hash!==t.state.criteria_before[name]))
   fail('SHARED_PLAN_CHANGED: '+t.id);
  sharedCheck(root,shared,overlay);
 }
 const at=new Date().toISOString();
 transaction.apply(()=>{
  if(previewRoot)return;
  const saved=[];
  try{
   for(const t of tasks){
    const previous=t.state.land;
    t.state.land={at,repo:root,head,files:t.files,...(unreviewed!==undefined?{unreviewed:unreviewed.trim()}:{})};
    writeState(t.state,env,{integration:true});
    saved.push({t,previous});
   }
  }catch(error){
   for(const {t,previous} of saved.reverse()){
    t.state.land=previous;
    writeState(t.state,env,{integration:true});
   }
   throw error;
  }
 });
 const integration=tasks.map(t=>{
  // 합친 트리에서 작업 파일이 plan을 통과하지 못하는 것도 통합 실패다(이미 옮긴 뒤라 던지지 않고 결과로 남긴다).
  let r;
  try{r=check(t.input,{repo:root,integrationPreview:!!previewRoot,env,warn:m=>warn(`${t.id}: ${m}`),checks,host:t.state.host??host});}
  catch(e){r={ok:false,static_results:[],results:[],error:e.message};}
  if(!previewRoot){
   t.state.land.integration={at:new Date().toISOString(),ok:r.ok};
   writeState(t.state,env,{integration:true});
  }
  return {task_id:t.id,ok:r.ok,static_results:r.static_results,results:r.results,...(r.error?{error:r.error}:{})};
 });
 return {repo:root,head,landed:tasks.map(t=>({task_id:t.id,files:Object.keys(t.files)})),integration,ok:integration.every(r=>r.ok)};
}

// 들인 작업의 워크트리를 지운다. 들이지 않았거나 들인 뒤에 더 바뀐 워크트리는 그 변경을 잃으므로 --discard 없이는 지우지 않는다.
export function close(files,{repo=process.cwd(),env=process.env,git=gitOut,discard=false}={}){
 const {root,shared}=mainRoot(repo,git);
 if(!files.length)fail('작업 파일이 하나 이상 필요함');
 if(hasBoard(shared,env))fail('ACTIVE_WAVE_BOARD');
 const todo=files.map(file=>{
  const id=JSON.parse(fs.readFileSync(file,'utf8'))?.task_id;
  if(typeof id!=='string'||!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(id))fail(`task_id가 없거나 형식이 틀림: ${file}`);
  const dir=worktreePath(root,id,env),state=readState(id,env,root);
  if(fs.existsSync(dir)&&!discard){
   if(!same(state?.land?.repo,root))fail(`WAVE_NOT_LANDED: ${id}를 본 트리에 들이지 않았음. land 하거나, 버릴 것이면 --discard`);
   if(!sameFiles(changedIn(dir,state,git),state.land.files))fail(`WAVE_UNLANDED_CHANGES: ${id}의 워크트리가 들인 뒤에 더 바뀜. 다시 verify·review·land 하거나, 버릴 것이면 --discard`);
  }
  return {id,dir};
 });
 const out=todo.map(({id,dir})=>{
  const there=fs.existsSync(dir);
  if(there)git(root,['worktree','remove','--force',dir]);
  return {task_id:id,path:dir,removed:there};
 });
 git(root,['worktree','prune']);
 return out;
}

// Keep an invalid card and its dependents out of the first wave.
// Never split overlapping paths into separate concurrent "open" calls.
export function openIndependent(files,{repo=process.cwd(),env=process.env,host=resolveHost({env}).host,warn=()=>{}}={}){
 const tasks=loadTasks(files,{repo,host,warn,strict:false});
 const done=id=>finished(id,{repo,env});
 const remaining=tasks.filter(t=>!done(t.id));
 const held=[];
 // Represent invalid cards in the graph so their consumers still wait.
 for(const task of remaining){
  if(task.pending){
   try{describe(task.file,{repo,host,warn,strict:true});}
   catch(e){held.push({task_id:task.id,reason:e.message});}
  }
  for(const dep of task.after)if(!remaining.some(t=>t.id===dep)&&!done(dep)){
   held.push({task_id:task.id,reason:'WAVE_DEP_PENDING: '+dep});
  }
 }
 const levels=waves(remaining,{done:()=>true});
 const first=(levels[0]??[]).filter(t=>!held.some(h=>h.task_id===t.id));
 const waiting=levels.slice(1).flat().filter(t=>!held.some(h=>h.task_id===t.id))
  .map(t=>({task_id:t.id,waits:t.waits}));
 const result=first.length?open(first.map(t=>t.file),{repo,host,env,warn}):{worktrees:[],strands:[],missing:[]};
 return {...result,held,waiting};
}

// ── CLI ──
function parseArgs(args){
 const o={files:[]};
 for(let i=0;i<args.length;i++){
  const a=args[i];
  if(a==='--repo'||a==='--host'||a==='--unreviewed'){o[a.slice(2)]=args[++i];if(o[a.slice(2)]===undefined)fail(`${a}에 값이 필요함`);}
  else if(a==='--independent')o.independent=true;
  else if(a==='--discard')o.discard=true;
  else if(a==='--json')o.json=true;
  else if(a.startsWith('--'))fail(`알 수 없는 인자: ${a}`);
  else o.files.push(a);
 }
 return o;
}
const waitNote=t=>t.waits.length?` ← ${t.waits.map(w=>`${w.on} 뒤(${w.why})`).join(', ')}`:'';
function printStrands(ss,indent='  '){
 for(const s of ss){
  if(!s.lanes.length)console.log(`${indent}${s.tasks[0].id} (${s.tasks[0].kind})${waitNote(s.tasks[0])}`);
  else{
   console.log(`${indent}[차례로: ${s.lanes.join(', ')}] ${s.tasks.map(t=>`${t.id} (${t.kind})${waitNote(t)}`).join(' → ')}`);
   for(const l of s.lanes)console.log(`${indent}  ${l}: ${LANES[l]}`);
  }
 }
}
const self=()=>slashPath(path.join(STUDIO_ROOT,'scripts','wave.mjs'));

async function main(){
 const [cmd,...rest]=process.argv.slice(2),a=parseArgs(rest);
 if(a.independent&&cmd!=='open')fail('--independent requires open');
 if(['delegation-plan','delegate','publish','history','revoke'].includes(cmd)){
  if(a.unreviewed!==undefined||a.discard||a.host)fail('INVALID_WAVE_ARGUMENTS');
  const {waveAuthority}=await import('./lib/wave-authority.mjs');
  const result=await waveAuthority(cmd,a.files,{repo:path.resolve(a.repo??process.cwd())});
  console.log(JSON.stringify(result,null,2));
  return result.ok===false?1:0;
 }
 if(!['plan','open','land','close'].includes(cmd))fail('사용법: wave.mjs <plan|open|land|close|delegation-plan|delegate|publish|history|revoke> <TASK.json>... [--repo DIR] [--host H] [--unreviewed TEXT] [--discard] [--json]');
 const repo=path.resolve(a.repo??process.cwd()),warn=m=>console.error('경고: '+m);
 const resolved=resolveHost({flag:a.host}),host=resolved.host;
 if(hostWarning(resolved)&&cmd!=='close')warn(hostWarning(resolved));
 if(cmd==='plan'){
  const all=loadTasks(a.files,{repo,host,warn,strict:false});
  const ended=all.filter(t=>finished(t.id,{repo,env:process.env}));
  const w=waves(all.filter(t=>!ended.includes(t)),{done:id=>ended.some(t=>t.id===id)||finished(id,{repo,env:process.env})});
  if(a.json){console.log(JSON.stringify({finished:ended.map(t=>t.id),waves:w.map(x=>strands(x).map(s=>({lanes:s.lanes,tasks:s.tasks.map(t=>({task_id:t.id,kind:t.kind,file:t.file,waits:t.waits}))})))},null,2));return 0;}
  if(ended.length)console.log(`이미 끝남: ${ended.map(t=>t.id).join(', ')}`);
  w.forEach((x,i)=>{
   const ss=strands(x);
   console.log(`웨이브 ${i+1}: 작업 ${x.length}개, 동시에 ${ss.length}갈래`);
   printStrands(ss);
  });
  if(w.length){
   console.log(`\n웨이브 1을 열려면(본 트리가 깨끗해야 함):\n  $ ${['node',self(),'open',...w[0].map(t=>slashPath(t.file)),'--repo',slashPath(repo)].map(quote).join(' ')}`);
   if(w.length>1&&w.every(x=>x.length===1))console.log('모든 작업이 차례로 이어져 동시에 돌릴 것이 없음: 웨이브 없이 본 트리에서 한 작업씩 하는 편이 낫다');
  }
  return 0;
 }
 if(cmd==='open'){
  if(a.independent){
   const result=openIndependent(a.files,{repo,warn,host});
   console.log(JSON.stringify(result,null,2));
   return !result.worktrees.length&&result.held.length?1:0;
  }
  const r=open(a.files,{repo,warn,host});
  if(a.json){console.log(JSON.stringify(r,null,2));return 0;}
  console.log(`웨이브를 열었음(기준 커밋 ${r.head.slice(0,7)}). 작업마다 워크트리 하나, 동시에 ${r.strands.length}갈래:`);
  for(const w of r.worktrees)console.log(`  ${w.task_id} (${w.kind})${w.reused?' [이미 열려 있음]':''}\n    ${slashPath(w.path)}\n    $ ${w.start_command}`);
  const serial=r.strands.filter(s=>s.lanes.length);
  if(serial.length){console.log('차례로 할 것(동시에 돌리지 않는다):');printStrands(serial);}
  if(r.missing.length){
   console.log(`워크트리에 없는 것(git이 무시하는 폴더라 따라오지 않음): ${list(r.missing.map(m=>m.dir),8)}`);
   const cmds=r.missing.filter(m=>m.restore).map(m=>m.restore);
   if(cmds.length)console.log(`  검사에 필요하면 start 전에 워크트리 안에서 다시 만들 것: ${cmds.join(' ; ')}`);
  }
  console.log('다음: 갈래마다 워커 하나가 자기 워크트리에서 start → 구현 → verify → review → dispose를 한다(docs/lead/waves.md "워커에게 줄 지시").\n'
   +`모두 끝나면: $ ${['node',self(),'land',...a.files.map(f=>slashPath(path.resolve(f))),'--repo',slashPath(repo)].map(quote).join(' ')}`);
  return 0;
 }
 if(cmd==='land'){
  const r=land(a.files,{repo,warn,host,unreviewed:a.unreviewed});
  if(a.json){console.log(JSON.stringify(r,null,2));return r.ok?0:1;}
  console.log('본 트리로 들였음(커밋하지 않음):');
  for(const t of r.landed)console.log(`  ${t.task_id}: ${t.files.length?t.files.join(', '):'(바뀐 파일 없음)'}`);
  console.log('합친 트리에서 다시 돌린 검사:');
  for(const t of r.integration){
   const all=[...t.static_results,...t.results],bad=all.filter(x=>!passed(x));
   console.log(`  ${t.ok?'OK  ':'FAIL'} ${t.task_id} (${all.length-bad.length}/${all.length})${t.error?`\n       ${t.error}`:''}`);
   for(const x of bad)console.log(`       ${broken(x)?`ERR(${x.exit_code})`:'FAIL'} ${x.command}\n         ${x.output_tail.split('\n').slice(-3).join('\n         ')}`);
  }
  console.log(r.ok?`\n통합 검사 통과. 사용자에게 커밋을 묻고, 커밋한 뒤 워크트리를 지울 것:\n  $ ${['node',self(),'close',...a.files.map(f=>slashPath(path.resolve(f))),'--repo',slashPath(repo)].map(quote).join(' ')}`
   :'\n통합 검사 실패: 따로는 통과한 작업이 합치니 깨졌다. 커밋하지 말고, 원인 작업을 그 워크트리에서 고쳐 다시 verify·review·land 할 것(docs/lead/waves.md "통합 검사가 실패하면")');
  return r.ok?0:1;
 }
 const r=close(a.files,{repo,discard:a.discard});
 if(a.json){console.log(JSON.stringify(r,null,2));return 0;}
 for(const w of r)console.log(`${w.removed?'지웠음':'없음  '} ${w.task_id}: ${slashPath(w.path)}`);
 return 0;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 main().then(code=>{process.exitCode=code;},e=>{console.error('오류: '+e.message);process.exitCode=2;});
}
