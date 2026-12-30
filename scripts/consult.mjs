#!/usr/bin/env node
import {validate} from '../tools/validate-data.mjs';
import {inCodex} from './lib/host.mjs';
import {reviewCertificate} from './lib/review-certificate.mjs';
import {blockerSchema,reviewRules,authorities,validBlocker} from './lib/approval-engine.mjs';
import {projectApprovals} from './lib/approval-ledger.mjs';
// 다른 계열 모델을 읽기 전용 전문가로 부른다(v2 3단계). 파일은 고치지 않고 결과를 JSON으로만 돌려받는다.
//
//   review  변경을 다른 계열 모델에게 리뷰받는다. 작성자의 요약·주장은 주지 않고 diff, 바뀐 파일, 검사 결과만 준다.
//   write   글(대사, 로어, 서술)을 작가 모델(기본 Gemini)에게 맡긴다. 결과 글은 리드가 파일로 쓴다.
//   dispose 리뷰 지적마다 리드의 처분(act, consider, noted, dismissed, contract_misread)과 이유를 남긴다.
//           사람이 확인할 수용 기준은 사용자의 확인(AC5=confirmed, "AC5=rejected:이유")을 남긴다.
//   stats   리뷰어별로 쓸모 있는 지적 비율과 쓴 토큰·비용·시간을 본다.
//
// 사용법:
//   공통: [--host claude|codex|agy|gemini] 리드 호스트(없으면 HFGS_HOST, Claude Code는 자동 감지).
//        리뷰의 작성자 기본값과 리뷰어 기본값(작성자와 다른 계열), 글을 따로 맡길지가 여기서 정해진다.
//   node scripts/consult.mjs review --task <task_id> [--reviewer ...] [--author ...] [--model M] [--effort E]
//        task.mjs verify를 통과한 작업 기록에서 저장소·기준 커밋·수용 기준·수용 검사를 읽는다(verify가 이 명령을 출력한다).
//   node scripts/consult.mjs review --base <ref> [--repo DIR] [--reviewer codex|claude|agy] [--author claude|codex|agy|gemini] [--author-model M]
//        [--criteria "AC1: ..."]... [--criteria-file F] [--check "<명령>"]... [--model M] [--effort E]
//   node scripts/consult.mjs write <write-brief.json> [--repo DIR] [--writer agy|gemini-api|gemini|claude|codex] [--model M] [--effort E]
//        gemini는 HFGS_GEMINI_BACKEND를 따른다. gemini-api는 API 키로 직접 호출한다.
//   review·write 공통: [--timeout-minutes N] 전문가 호출의 시간 제한(1~120분, 기본 리뷰 20분·글 30분). 큰 변경이나 긴 글이면 늘린다.
//   node scripts/consult.mjs dispose <report.json> F1=act "F2=dismissed:이유" "AC5=confirmed:확인 내용" ...
//   node scripts/consult.mjs stats
// 보고서는 HFGS_HOME(기본 ~/.hf-game-studio)/reviews/에 남는다. 게임 저장소 안에 쓰지 않는다.
// 종료 코드: review는 pass면 0, 아니면 1. 사용법 오류·실행 실패는 2.
import {sealReview} from './lib/review-receipt.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {ADAPTERS,geminiAdapter} from './lib/adapters/index.mjs';
import {reviewChecks} from './lib/review-checks.mjs';
import {runChecks} from './lib/checks.mjs';
export {runChecks};
import {invoke as invokeCli,readOnlyOrders,INVOKE_TIMEOUT_MS} from './lib/cli.mjs';
import {normalizeUsage,formatCallUsage} from './lib/usage.mjs';
import {assertFresh,registryFile} from './lib/source-registry.mjs';
import {bindPng} from './lib/review-png.mjs';
import {projectBundle,bundleSummary,bundleError} from './lib/review-bundle.mjs';
import {checkSession} from './lib/session-access.mjs';
import {readState,verificationIdentity,loadKinds,docDirectives,docContents,projectTask,homeDir} from './task.mjs';
import {approvedEvidence,evidenceSummary,stageVisual} from './lib/review-evidence.mjs';
import {reusable,reviewAttempt,usage,limitReason} from './lib/review-cycle.mjs';
import {checkSupplement,pairRequest} from './lib/review-pairs.mjs';
import {hostReview,currentGrant,completedTransfer,routeFor,available,permittedEvidence,dispatch} from './lib/review-policy.mjs';
import {cardBudget,approveCardBudget} from './lib/supplement-budget.mjs';
import {callDirectory,contractHash,approvedCalls,matchingReview,planContract,fileHash,reviewScope,followUps} from './lib/execution.mjs';
import {resolveExecutable} from './lib/platform.mjs';
import {unsupportedModel,familyOf,hostFamily,pickReviewer,resolveHost,hostWarning,HOST_MODEL_ENV,hostModel,HOSTS} from './lib/host.mjs';
export {familyOf};

function fail(m){throw Object.assign(Error(m),{usage:true});}
const str=v=>typeof v==='string'&&v.trim().length>0;

// 리뷰 독립성은 모델을 만든 회사(계열)로 판단한다(lib/host.mjs의 familyOf).

// 전문가가 저장소를 바꾸지 않았는지 전후로 비교한다. 각 CLI의 읽기 전용 모드는 보증이 아니다(agy --sandbox는 쓰기 도구를 못 막는다).
// git diff는 추적되지 않은 파일의 내용을 담지 않으므로, 이미 있던 새 파일을 고쳐도 status·diff가 같다. 그 파일들은 내용까지 해시한다.
export function snapshot(repo,{git=gitOut,read=f=>fs.readFileSync(f)}={}){
 const hash=crypto.createHash('sha256');
 hash.update(git(repo,['rev-parse','HEAD']).trim()+'\0'+git(repo,['status','--porcelain=v1','-uall'])+'\0'+git(repo,['diff','--binary','HEAD']));
 for(const f of untrackedFiles(repo,git)){
  let body;
  try{body=read(path.join(repo,f));}catch(e){fail(`작업 트리 비교 중 새 파일을 읽지 못함: ${f} (${e.code??e.message})`);}
  hash.update('\0'+f+'\0').update(body);
 }
 return hash.digest('hex');
}
// -z로 받는다. 기본 설정(core.quotePath)은 한글 같은 비ASCII 파일명을 따옴표와 8진수 이스케이프로 내보내 실제 경로로 쓸 수 없다.
const nulList=text=>text.split('\0').filter(Boolean);
const untrackedFiles=(repo,git)=>nulList(git(repo,['ls-files','-z','--others','--exclude-standard']));
function gitOut(repo,args){
 const r=spawnSync('git',['-C',repo,...args],{encoding:'utf8',maxBuffer:256*1024*1024,windowsHide:true});
 if(r.status!==0)fail(`git ${args.join(' ')} 실패: ${String(r.stderr).trim()}`);
 return r.stdout;
}

const finding={type:'object',properties:{file:{type:'string'},line:{type:'integer',minimum:0},severity:{type:'string',enum:['blocker','major','minor','nit']},issue:{type:'string'},suggestion:{type:'string'}},required:['file','line','severity','issue','suggestion'],additionalProperties:false};
export const REVIEW_SCHEMA={type:'object',properties:{summary:{type:'string'},verdict:{type:'string',enum:['pass','redo','decision']},blocking_criteria:{type:'array',items:blockerSchema},findings:{type:'array',items:finding},confidence:{type:'string',enum:['low','medium','high']}},required:['summary','verdict','blocking_criteria','findings','confidence'],additionalProperties:false};
const WORKSPACE_ORDER='Open every changed file before you judge it. Untracked new files are listed by path and are not in the diff: read them directly.';
const REVIEW_ORDERS=[
 'You are an independent reviewer from a different model family than the author. Find what is wrong or missing in this change against the success criteria.',
 'You get no summary, test claims or risk notes from the author on purpose. Judge only from the diff, the files you read yourself and the check results the controller ran.',
 WORKSPACE_ORDER,
 'verdict: pass only if every success criterion is met by code you read and nothing in scope regresses; redo when the change must be fixed; decision only when a human must choose or confirm a criterion.',
 reviewRules,
 'severity: blocker breaks a success criterion, major is a real bug or risk, minor is worth fixing, nit is style. Ground a redo in a specific blocker or major finding at a real line.',
 // hyperfusion 0.31.0·0.33.0에서 옮김: 리뷰어가 구현만 보고 테스트가 기준을 실제로 검사하는지는 보지 않았고, {text:null}과 키 없음의 차이도 놓쳤다.
 'Check the tests and checks this change adds or relies on against every success criterion: report a criterion no test exercises, an assertion that is always true, and a test that would still pass with a wrong implementation. A passing controller check proves only what that check asserts.',
 'Check the boundaries the change handles: null and undefined (a missing key versus null), empty strings, arrays and objects, zero, negative and limit numbers, every enum value and both booleans, repeated runs, and non-ASCII text. Skip kinds the change does not touch. Report an unhandled boundary that a success criterion depends on.',
 'Report only what you verified by reading. When evidence is thin, say so in summary and lower confidence.',
 'Your FINAL message must be only the JSON object matching result_schema. Write summary, issue and suggestion in Korean.'
];
// agy는 프롬프트를 명령줄로만 받아(Windows 32,767자) diff를 작게 넣는다. 나머지는 파일을 직접 읽게 한다.
const DIFF_MAX={codex:200000,claude:200000,agy:12000};

export function reviewPrompt({criteria,base,diff,untracked,changed,checks,notes=[],reviewer}){
 const max=DIFF_MAX[reviewer]??50000,cut=diff.length>max;
 return JSON.stringify({task:'review',success_criteria:criteria,base_ref:base,changed_files:changed,untracked_new_files:untracked,
  diff:cut?diff.slice(0,max):diff,...(cut?{diff_truncated:`diff is ${diff.length} chars; only the first ${max} are shown. Read the changed files directly for the rest.`}:{}),
  controller_checks:checks,...(notes.length?{controller_notes:notes}:{}),result_schema:REVIEW_SCHEMA,instructions:[...REVIEW_ORDERS,...readOnlyOrders(ADAPTERS[reviewer].reader)]});
}

// 반려 근거가 없는 redo는 권고로만 본다. 줄 번호 있는 blocker·major 지적이 있어야 고칠 대상이 분명하다.
export function judge(result){
 const grounded=result.findings.some(f=>['blocker','major'].includes(f.severity)&&f.line>=1);
 return {verdict:result.verdict,advisory:result.verdict==='redo'&&!grounded};
}

function changes(repo,base,git){
 const diff=git(repo,['diff','--no-color',base]);
 const changed=nulList(git(repo,['diff','-z','--name-only',base]));
 const untracked=untrackedFiles(repo,git);
 return {diff,changed,untracked};
}

export const reportsDir=(env=process.env)=>path.join(homeDir(env),'reviews');
function saveReport(report,dir=reportsDir()){
 fs.mkdirSync(dir,{recursive:true});
 const file=path.join(dir,`${report.created_at.replace(/[:.]/g,'-')}-${report.kind}-${report.adapter}.json`);
 fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n',{flag:'wx',mode:0o600});
 return file;
}

// 모델 쪽 일시 오류(용량 초과·과부하)는 한 번만 다시 부른다. 마일스톤 2에서 Codex가 'Selected model is at capacity'로
// 실패했고 바로 다시 돌리니 통과했다. 두 번째도 실패하면 다른 리뷰어·작가로 바꾸라고 알린다.
export const TRANSIENT=/at capacity|overloaded|rate limit/i;
// 사용량·요금 한도는 일시 오류가 아니다. 보통 몇 시간 단위로 풀리고 그사이 재시도는 같은 실패를 되풀이한다(hyperfusion 0.32.0에서 옮김).
export const USAGE_LIMIT=/usage[ _-]?limit|insufficient[ _-]?quota|exceeded (?:your|the) (?:current )?quota|quota (?:exceeded|exhausted)|resource[ _-]?exhausted|out of credits|credit balance is too low/i;
export function retrying(run,{log=console.error,other='다른 계열(--reviewer agy 등)'}={}){
 try{return run();}
 catch(e){
  if(e.retryable===false)throw e;
  if(USAGE_LIMIT.test(e.message)){e.message+=` (사용량 한도: 다시 불러도 같다. ${other}로 바꿀 것)`;throw e;}
  if(e.retryable!==true&&!TRANSIENT.test(e.message))throw e;
  log(`일시 오류라 한 번 다시 부름: ${e.message.slice(0,200)}`);
  try{
   const result=run();
   if(!result||typeof result!=='object')return result;
   return {...result,attempt_usage:aggregateAttempts(e,result)};
  }
  catch(e2){
   e2.attempt_usage=aggregateAttempts(e,e2);
   if(TRANSIENT.test(e2.message))e2.message+=` (다시 불러도 일시 오류: 잠시 뒤에 하거나 ${other}로 바꿀 것)`;throw e2;}
 }
}

function aggregateAttempts(...attempts){
 const usage=attempts.map(a=>normalizeUsage(a.usage,a.cost_usd));
 const merged={},missing={};
 for(const field of ['input_tokens','output_tokens','cost_usd']){
  const values=usage.map(u=>u[field]).filter(Number.isFinite);
  merged[field]=values.length?values.reduce((a,b)=>a+b,0):null;
  missing[field]=attempts.length-values.length;
 }
 const durations=attempts.map(a=>a.duration_ms).filter(Number.isFinite);
 return {usage:merged,duration_ms:durations.length?durations.reduce((a,b)=>a+b,0):null,missing,calls:attempts.length};
}

// 전문가 호출을 작업 트리 비교로 감싼다. 바뀌었으면 답을 버리고 실패시킨다.
function guarded(repo,run,{git=gitOut}={}){
 const before=snapshot(repo,{git});
 let failure;
 try{return run();}catch(e){failure=e;throw e;}
 finally{
  if(snapshot(repo,{git})!==before)throw Object.assign(new Error('전문가가 실행되는 동안 저장소가 바뀜: 답을 버림. git status로 바뀐 내용을 확인할 것'+(failure?' (원래 오류: '+failure.message+')':''),{cause:failure}),{code:'REVIEW_SNAPSHOT_CHANGED',retryable:false});
 }
}

// review --task: verify가 남긴 작업 기록에서 리뷰 입력을 읽는다. 수용 검사는 저장된 형태(문자열이나 인자 배열) 그대로 runChecks에 간다.
export function reviewInputFromTask(taskId,{env=process.env,repo}={}){
 if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(taskId??''))fail(`task_id 형식이 아님: ${taskId}`);
 const state=repo===undefined?readState(taskId,env):projectTask(taskId,env,repo);
 if(!state)fail('작업 기록 없음: '+taskId+' (task.mjs start·verify를 먼저)');
 if(!state.verify?.ok)fail(`verify를 통과하지 않은 작업: ${taskId}. task.mjs verify가 통과한 뒤 리뷰할 것`);
 if(state.contract){
  if(state.plan.execution.review==='self')fail('SELF_REVIEW_REQUIRED: 현재 세션에서 관찰을 기록할 것');
  if(!state.verify.id||verificationIdentity(state.repo,state)!==state.verify.id)fail('VERIFICATION_CHANGED');
 }
 // 정적 검사(타입·구조) 결과도 넘겨 리뷰어가 타입 오류를 다시 찾지 않게 한다. 예전 기록에는 static_commands가 없다.
 const notes=[
  ...(state.plan.no_visual_check?[`No visual check was run for this task (the author's stated reason: ${state.plan.no_visual_check}). Judge whether the change really leaves the screen unchanged.`]:[]),
  ...(state.plan.static_off?[`Automatic static checks were turned off for this task (the author's stated reason: ${state.plan.static_off}).`]:[]),
  ...(!state.contract&&state.verify.evidence?.length?[`Visual evidence saved by task.mjs verify (screenshots a human checks; open them if you can read images): ${state.verify.evidence.map(e=>e.file).join(', ')}`]:[])
 ];
 // 작성자는 그 작업을 시작한 리드다. 예전 기록에는 host가 없다.
 // 검사 시간 제한도 작업 파일에서 정한 값을 그대로 쓴다. verify에서 통과한 검사가 리뷰에서 시간 초과로 실패하지 않는다.
 return {repo:state.repo,...(state.contract?{taskState:state}:state.baseline_contract?{legacyState:state}:{}),base:state.verify.base??state.head,criteria:state.plan.success_criteria,checks:[...(state.plan.static_commands??[]),...state.plan.acceptance_commands],notes,...(state.host?{author:state.host}:{}),...(state.host_model?{authorModel:state.host_model}:{}),
  ...(state.plan.check_timeout_minutes?{checkTimeoutMs:state.plan.check_timeout_minutes*60*1000}:{})};
}

// 작성자 기본값은 리드 호스트, 리뷰어 기본값은 작성자와 계열이 다른 첫 전문가다(Claude 리드면 Codex, Codex 리드면 Claude).
// 전문가 호출의 시간 제한(분). 리드가 변경 크기를 보고 정한다. 범위를 벗어나면 거절한다.
export const TIMEOUT_MINUTES={min:1,max:120};
export function timeoutMsFrom(minutes){
 if(minutes===undefined)return undefined;
 const n=Number(minutes);
 if(!Number.isInteger(n)||n<TIMEOUT_MINUTES.min||n>TIMEOUT_MINUTES.max)fail(`--timeout-minutes는 ${TIMEOUT_MINUTES.min}~${TIMEOUT_MINUTES.max}의 정수: ${minutes}`);
 return n*60*1000;
}

function taskReviewer(family,env,policy){
 const available=Object.keys(ADAPTERS).filter(name=>{
  const adapter=ADAPTERS[name];
  if(name==='gemini-api')return env.GEMINI_API_KEY?.trim()&&/^gemini-[a-zA-Z0-9._-]+$/.test(env.HFGS_GEMINI_MODEL??'');
  // agy requires explicit authorization. A cross-family review needs an identifiable model.
  if(name==='agy'||(policy==='cross_family'&&!familyOf(null,adapter.DEFAULT_MODEL)))return false;
  try{resolveExecutable(name,adapter.binary(env),{env});return true;}
  catch(err){if(err.message.startsWith('CLI_UNAVAILABLE:'))return false;throw err;}
 });
 return pickReviewer(family,available);
}

export function review(input,deps={}){
 let staging;
 try{
  return runReview(input,deps,()=>staging=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-review-frames-')));
 }finally{
  if(staging)fs.rmSync(staging,{recursive:true,force:true,maxRetries:3});
 }
}
function supplementContext(state,home,grant,parent){
 const original=matchingReview(state,path.join(home,'reviews'));
 const request=pairRequest(original,state.plan);
 if(!request||parent!==request.parent||original.project_grant!==grant.id||!completedTransfer(grant,original))
  fail('SUPPLEMENT_PARENT_MISMATCH');
 if(request.needs.some(n=>original.confirmations?.[n.ac]?.status==='rejected'))fail('SUPPLEMENT_USER_REJECTED');
 if(original.findings.some(f=>['blocker','major','critical'].includes(f.severity)&&
   (!['dismissed','contract_misread'].includes(f.disposition)||!f.reason?.trim())))fail('SUPPLEMENT_TECHNICAL_BLOCKER');
 return {original,request:{...request,reviewer:original.adapter,model:original.model}};
}

// This command never constructs a provider request or approves a manifest.
export function supplementBudget(cmd,task,parent,id,env=process.env,project){
 if(!['budget-request','budget-approve','budget-status'].includes(cmd)||!task||!parent)fail('SUPPLEMENT_PARENT_REQUIRED');
 const {taskState:state,repo}=reviewInputFromTask(task,{env,repo:project});
 if(!state||state.campaign||state.board||state.held||!state.verify?.ok||
    state.contract.plan_sha256!==planContract(state.plan))fail('STANDALONE_CARD_REQUIRED');
 const home=homeDir(env),grant=currentGrant(home,repo);
 if(!grant?.spec.screenshots)fail('SUPPLEMENT_APPROVAL_REQUIRED');
 const {request}=supplementContext(state,home,grant,parent);
 if(!Number.isSafeInteger(state.plan.execution.budget?.calls)){
  if(cmd!=='budget-status')fail('SUPPLEMENT_EXTENSION_UNAVAILABLE');
  const route=routeFor(grant,state,request.reviewer,request.model,env);
  return {remaining:available(grant,state,route,false,parent),transfer_approved:false};
 }
 const dir=callDirectory(state,home);
 const read=()=>cardBudget(state,dir,grant.id,request);
 const budget=read();
 if(cmd==='budget-status')return budget;
 if(budget.conflict||budget.approval)fail('SUPPLEMENT_ALREADY_APPROVED');
 if(!budget.request)fail('SUPPLEMENT_EXTENSION_UNAVAILABLE');
 const route=routeFor(grant,state,request.reviewer,request.model,env);
 const remaining=available(grant,state,route,false,parent);
 if(cmd==='budget-request')return {...budget,remaining,transfer_approved:false};
 if(!id||id!==budget.id)fail('SUPPLEMENT_BUDGET_MISMATCH');
 const live=readState(task,env,repo);
 if(contractHash(live)!==contractHash(state)||verificationIdentity(repo,live)!==state.verify.id||
   currentGrant(home,repo)?.id!==grant.id)fail('SUPPLEMENT_BUDGET_MISMATCH');
 supplementContext(live,home,grant,parent);
 approveCardBudget(dir,read(),id);
 return {...read(),status:'APPROVED',transfer_approved:false};
}

function runReview({repo,base,reviewer,author,authorModel,criteria=[],checks:commands=[],notes=[],model,effort,host,timeoutMs,checkTimeoutMs,taskState,legacyState,evidenceFile,evidenceApproval,parent,automatic=false,preflight=false,certificateId},{invoke=invokeCli,git=gitOut,spawn=spawnSync,dir,env=process.env},stage){
 host??=resolveHost({env}).host;
 const home=homeDir(env);
 const grant=currentGrant(home,repo,{requireExplicit:!!taskState&&(!reviewer||reviewer==='auto')});
 const scopedState=taskState??legacyState;
 if(scopedState){
  const {static_commands=[],acceptance_commands=[]}=scopedState.plan;
  if(contractHash(commands)!==contractHash([...static_commands,...acceptance_commands]))fail('REVIEW_CHECK_MISMATCH');
 }
 if(legacyState&&(!legacyState.verify.id||legacyState.held||verificationIdentity(repo,legacyState,git)!==legacyState.verify.id))fail('VERIFICATION_CHANGED');
 const explicitManifest=evidenceApproval;
 if(certificateId!==undefined&&(!grant||!taskState||preflight||!/^[a-f0-9]{64}$/.test(certificateId)))fail('INVALID_REVIEW_CERTIFICATE');
 if(taskState?.verify.review_reuse&&!grant)fail('PROJECT_REVIEW_REVOKED');
 if(grant&&!taskState)fail('PROJECT_REVIEW_REQUIRES_VERIFIED_TASK');
 if(automatic&&!grant?.spec.on_verify)fail('REVIEW_AUTORUN_DISABLED');
 let route,remaining,source,localManifest,original,request,card,session;
 if(parent){
  if(!taskState||!grant||automatic||!evidenceFile||(!preflight&&!evidenceApproval))fail('SUPPLEMENT_APPROVAL_REQUIRED');
  ({original,request}=supplementContext(taskState,home,grant,parent));
  if(reviewer&&reviewer!=='auto'&&reviewer!==original.adapter||model&&model!==original.model)fail('SUPPLEMENT_ROUTE_CHANGED');
  reviewer=original.adapter;
  model=original.model;

 }
 if(taskState){
  assertFresh(repo,taskState.plan.execution.sources);
  if(taskState.board)checkSession(taskState,homeDir(env),env,{working:true});
  if(grant){
   if(!taskState.verify?.ok||!taskState.verify.id||taskState.held||taskState.plan.execution.review==='self'||
      taskState.contract?.plan_sha256!==planContract(taskState.plan)||taskState.repo!==repo)fail('PROJECT_REVIEW_REQUIRES_VERIFIED_TASK');
   session=taskState.campaign?.session&&checkSession(taskState,home,env,{working:true});
   const reused=taskState.verify.review_reuse;
   if(reused&&(!reviewer||reviewer==='auto')&&!model){
    reviewer=reused.reviewer;
    model=reused.model;
   }
   route=routeFor(grant,taskState,reviewer,model,env,session?.policy?.review);
   ({reviewer,model}=route);
   if(!parent){
    const prior=matchingReview(taskState,reportsDir(env));
    if(automatic&&prior)fail('REVIEW_ALREADY_COMPLETED');
    if(pairRequest(prior,taskState.plan))fail('PAIR_SUPPLEMENT_ONLY');
   }
   if(parent){
    const counts=usage(taskState,home),reason=limitReason(taskState,counts);
    const limit=session?approvedCalls(session.job):taskState.campaign?.calls??taskState.plan.execution.budget?.calls;
    if(reason)fail(reason);
    if(!taskState.campaign&&!taskState.board&&Number.isSafeInteger(limit))
     card=cardBudget(taskState,callDirectory(taskState,home),grant.id,request);
    if(Number.isSafeInteger(limit)?(card?card.card_remaining<1:counts.spent>=limit):(taskState.campaign||taskState.board))fail('STUDIO_BUDGET_EXHAUSTED');
   }
   remaining=available(grant,taskState,route,automatic,parent);
   if(reused&&(reused.grant!==grant.id||reused.reviewer!==reviewer||reused.model!==model))fail('REVIEW_REUSE_ROUTE_CHANGED');
   const standard=path.join(home,'review-evidence',taskState.task_id,taskState.verify.id,'manifest.json');
   if(!evidenceFile&&fs.existsSync(standard))evidenceFile=standard;
   if(evidenceFile)localManifest=path.resolve(evidenceFile);
   if(!evidenceFile&&!evidenceApproval&&reused?.source){
    source=reused.source;
    evidenceFile=source.file;
    evidenceApproval=source.sha256;
   }
   if(!evidenceFile&&!evidenceApproval&&grant.spec.screenshots&&Object.values(taskState.plan.execution.evidence??{}).some(types=>types.includes('visual')))
    evidenceFile=stageVisual(taskState,reviewer,stage());
   if(evidenceFile&&!parent)evidenceApproval??=fileHash(evidenceFile);
  }
  if(!reviewer)fail('REVIEWER_REQUIRED: 실행 계약에서 승인한 별도 검토 경로를 명시할 것');
  if(authorModel!==taskState.host_model||author!==taskState.host||
     (taskState.plan.execution.review==='cross_family'&&!familyOf(null,authorModel)))fail('REVIEW_AUTHOR_UNVERIFIED');
  if(verificationIdentity(repo,taskState,git)!==taskState.verify.id)fail('VERIFICATION_CHANGED');
 }
 author??=host;
 if(author===host)authorModel??=hostModel(host,env);
 if(unsupportedModel(author)||unsupportedModel(authorModel))fail('지원하지 않는 작성자 또는 모델');
 if(reviewer==='auto'){
  if(!taskState||model)fail('AUTO_REVIEW_REQUIRES_TASK: --reviewer auto requires a verified task and no --model');
  reviewer=taskReviewer(familyOf(author,authorModel),env,taskState.plan.execution.review);
  if(!reviewer)fail('REVIEWER_REQUIRED: no eligible reviewer available');
 }
 if(!reviewer){
  const family=familyOf(author,authorModel);
  reviewer=pickReviewer(family,Object.keys(ADAPTERS).filter(n=>ADAPTERS[n].reader!=='inline'));
  if(!reviewer)fail(`작성자(${author}${authorModel?' '+authorModel:''})와 계열이 다른 리뷰어를 고르지 못함: --reviewer로 정할 것`);
 }
 const adapter=ADAPTERS[reviewer];
 if(!adapter)fail(`알 수 없는 리뷰어: ${reviewer} (가능: ${Object.keys(ADAPTERS).join(', ')})`);
 // Inline review requires the verified task bundle.
 if(adapter.reader==='inline'&&!taskState)fail(`${reviewer}는 파일을 읽지 못해 리뷰를 맡길 수 없음(글쓰기 전용): codex, claude, agy 중에서 고를 것`);
 if(taskState&&reviewer==='gemini-api')model??=env.HFGS_GEMINI_MODEL;
 if(reviewer==='claude'&&!model&&env.HFGS_CLAUDE_MODEL){
  if(familyOf(null,env.HFGS_CLAUDE_MODEL)!=='anthropic')fail('INVALID_CLAUDE_REVIEW_MODEL');
  model=env.HFGS_CLAUDE_MODEL;
 }
 if(!criteria.length)fail('성공 기준이 필요함: --criteria "AC1: ..." 또는 --criteria-file');
 const noId=criteria.find(c=>!/^AC\d+:/.test(c));
 if(noId)fail(`성공 기준은 "AC1: ..."처럼 ID로 시작해야 함: ${noId}`);
 const options={...(model?{model}:{}),...(effort?{reasoning_effort:effort}:{}),...(timeoutMs?{timeout_ms:timeoutMs}:{})};
 if(taskState&&reviewer==='agy'&&env.HFGS_AGY_BUNDLE_VERIFIED_VERSION){
  options.payloadMode='temp-dir';options.verifiedVersion=env.HFGS_AGY_BUNDLE_VERIFIED_VERSION;
 }
 if(scopedState){
  options.delegated=true;
  if(parent)options.supplementOf=parent;
  if(reviewer==='claude')options.visionOnly=true;
  if(grant&&reviewer==='agy'&&adapter.selectModel(options).model!==model)fail('PROJECT_REVIEW_MODEL_NOT_PINNED');
 }
 if(unsupportedModel(model))fail('지원하지 않는 리뷰 모델');
 const reviewerModel=model??adapter.DEFAULT_MODEL??null;
 const reviewerFamily=taskState?(familyOf(null,reviewerModel)??'unknown'):familyOf(reviewer,reviewerModel);
 if(taskState?.plan.execution.review==='cross_family'&&reviewerFamily==='unknown')fail('REVIEW_MODEL_UNVERIFIED');
 // agy는 Gemini도 Claude도 돌릴 수 있어 CLI 이름만으로는 작성자 계열을 알 수 없다.
 if(author==='agy'&&!authorModel)fail(`작성자가 agy면 작성한 모델을 적을 것(agy는 Gemini와 Claude를 모두 돌린다): --author-model <모델>${author===host?`, 리드가 agy면 ${HOST_MODEL_ENV}=<모델>을 환경에 둬도 됨`:''}`);
 const authorFamily=taskState&&taskState.plan.execution.review==='independent'?(familyOf(null,authorModel)??'unknown'):familyOf(author,authorModel);
 if(!authorFamily)fail(`작성자 계열을 알 수 없음: ${author}${authorModel?' '+authorModel:''}`);
 if(authorFamily===reviewerFamily&&taskState?.plan.execution.review!=='independent')fail(`리뷰어(${reviewer}${reviewerModel?' '+reviewerModel:''})가 작성자(${author}${authorModel?' '+authorModel:''})와 같은 계열: 다른 계열을 고를 것`);
 if(preflight&&!scopedState)fail('PREFLIGHT_REQUIRES_VERIFIED_TASK');
 const hash=preflight&&evidenceFile&&!evidenceApproval?fileHash(evidenceFile):evidenceApproval;
 const evidence=approvedEvidence(evidenceFile,hash,taskState,reviewer,options,env,source);
 if(grant)permittedEvidence(grant,evidence);
 if(parent)checkSupplement(original,request,evidence);
 const prepare=state=>projectBundle(state,grant,home,git,env,evidence);
 const verified=scopedState?prepare(scopedState):null;
 const readiness=()=>{
  if(legacyState){
   const info=bundleSummary(verified);
   return {...info,verification_id:legacyState.verify.id,reviewer,model:reviewerModel,
    external:{checks:verified.payload.checks.length,passed:verified.payload.checks.filter(c=>c.exit_code===0).length,
     check_map:verified.payload.checks,files:0,images:0,frames:[],bytes:0,manifest_sha256:null,transfer_approved:false},
    missing:info.bundle_ready?[]:[bundleError(info)],ready:info.bundle_ready};
  }
  const review=matchingReview(taskState,reportsDir(env));
  const summary=evidenceSummary(taskState,reviewer,reviewerModel,evidence,!!evidenceApproval,!!parent,
   {review,approvals:projectApprovals(taskState,home)});
  if(parent)summary.supplement_of=parent;
  if(card)Object.assign(summary,{card_remaining:card.card_remaining,card_spent:card.card_spent,card_limit:card.card_limit,approval:card.approval});
  if(!verified)return summary;
  if(!grant){
   const info=bundleSummary(verified);
   if(!info.bundle_ready)summary.missing.push(bundleError(info));
   return {...summary,...info,ready:summary.ready&&info.bundle_ready};
  }
  const info=bundleSummary(verified);
  const evidence_ready=summary.ready;
  if(!info.bundle_ready)summary.missing.push(bundleError(info));
  const result={...summary,...info,evidence_ready,ready:evidence_ready&&info.bundle_ready,project_grant:grant.id,remaining,transfer_consent:parent?'explicit':'project',reused_from:taskState.verify.review_reuse?.from};
  if(result.ready){
   const counts=usage(taskState,home);
   const limit=session?approvedCalls(session.job):taskState.campaign?.calls??taskState.plan.execution.budget?.calls;
   const budget=card??(limit?{card_limit:limit,card_spent:counts.spent,card_remaining:Math.max(0,limit-counts.spent)}:null);
   if(budget)Object.assign(result,{card_limit:budget.card_limit,card_spent:budget.card_spent,card_remaining:budget.card_remaining});
   const reason=limitReason(taskState,counts)??(budget?.card_remaining===0?'STUDIO_BUDGET_EXHAUSTED':null);
   if(reason){result.ready=false;result.missing.push(reason);return result;}
   result.approval_certificate=reviewCertificate({state:taskState,grant,route,evidence,bundle:verified,
    remaining,card:budget,parent,automatic,approval:explicitManifest,local:summary.local});
   const hostDecision=hostReview(grant,result.approval_certificate);
   if(hostDecision){
    result.host_review=hostDecision;
    if(hostDecision.status==='HOST_REPLY_RECORDED'){
     result.approval_certificate.justification='담당자가 기록한 이번 1회 사용자 답변 참조 '+hostDecision.reply_ref+
      ' ('+hostDecision.answered_at+'). 호스트 재심사 필요. '+result.approval_certificate.justification;
    }else{
     result.ready=false;
     result.missing.push(hostDecision.status);
    }
   }
  }
  return result;
 };
 if(preflight)return readiness();
 function requireReady(){
  if(!taskState){if(verified&&!bundleSummary(verified).bundle_ready)fail(bundleError(bundleSummary(verified)));return;}
  const summary=readiness();
  if(summary.bundle_ready===false)fail(bundleError(summary));
  if(!summary.ready)fail('REVIEW_EVIDENCE_REQUIRED: '+summary.missing.join(', '));
  if(certificateId!==undefined&&summary.approval_certificate?.id!==certificateId)fail('REVIEW_CERTIFICATE_MISMATCH');
  return summary;
 }
 const initialReadiness=requireReady();
 const before=scopedState?{}:changes(repo,base,git);
 if(!scopedState&&!before.diff.trim()&&!before.untracked.length)fail(`${base} 이후 바뀐 것이 없음`);
 const reused=reusable(taskState,commands,env);
 const checks=reused?taskState.verify.check_results:runChecks(repo,commands,{spawn,...(checkTimeoutMs?{timeoutMs:checkTimeoutMs}:{})});
 if(scopedState&&!reused&&(checks.some(r=>r.exit_code!==0)||verificationIdentity(repo,scopedState,git)!==scopedState.verify.id))fail('VERIFICATION_CHANGED: 검토 전 검사 실패 또는 검증본 변경');
 // 검사가 파일을 만들거나 고칠 수 있으므로 diff와 목록은 검사가 끝난 뒤의 상태로 다시 받는다. 리뷰어가 보는 것과 작업 트리 비교의 기준이 같아진다.
 const {diff,changed,untracked}=!scopedState&&commands.length&&!reused?changes(repo,base,git):before;
 // Keep local screenshot paths, raw logs and free-form inputs out of external checks.
 const sharedChecks=scopedState?reviewChecks(scopedState.plan,checks):checks;
 if(scopedState&&contractHash(sharedChecks)!==contractHash(verified.payload.checks))fail('REVIEW_CHECK_MISMATCH');
 const isolated=!!scopedState;
 const bundle=verified;
 const sources=taskState?.plan.execution.sources??[];
 const sourceNotes=sources.filter(s=>s.status==='verified'&&s.allow_review).map(s=>'Approved source excerpt: '+s.path+' (version '+s.version+', section '+s.section+'). Read only this section.');
 const sourceMissing=sources.some(s=>s.required&&(s.status!=='verified'||!s.allow_review));
 const controllerNotes=[
  ...(scopedState?.plan.no_visual_check?['No visual check was run. Verify whether this affects acceptance.']:[]),
  ...(scopedState?.plan.static_off?['Automatic static checks were disabled. Account for missing coverage.']:[])
 ];
 const basePrompt=bundle?JSON.stringify({instructions:REVIEW_ORDERS.map(line=>line===WORKSPACE_ORDER?'Inspect every supplied file and patch. Do not access the workspace. controller_checks.criteria lists the exact AC IDs assigned to each acceptance check. An empty list is not AC evidence. Labels describe the tool only. command_sha256 identifies the local command. A zero exit code confirms execution success, not assertion coverage. Commands and raw output are intentionally private.':line),
  ...(controllerNotes.length?{controller_notes:controllerNotes}:{}),task:'Review only the supplied bundle. Cite files and lines. Local execution and file access are unavailable. read_only entries are unchanged context, not edits. binary entries contain metadata only. Their contents were NOT reviewed. approved_png is integration metadata only. Original pixels were NOT provided. Never infer art quality from metadata. Request a decision if original inspection is required.',...bundle.payload,controller_checks:sharedChecks,manifest:bundle.manifest,result_schema:REVIEW_SCHEMA}):reviewPrompt({criteria,base,diff,untracked,changed,checks:sharedChecks,notes:[...notes,...sourceNotes],reviewer});
 const pairTask='Map frames in order by id, pair, role, scene, viewport and ac. Reference is an alternative only. Compare current to adopted. Check whether the adopted content, labels and interaction guidance remain visible in current. If comparison evidence is missing use decision and EVIDENCE_MISSING for the affected AC and pair.';
 const scoped=parent?{parent,needs:request.needs,manifest_sha256:evidence.manifest_sha256,frames:evidence.frames}:null;
 const rawPrompt=parent?JSON.stringify({task:'Reassess only the requested comparisons. Return pass only if every comparison is resolved. '+pairTask,
  parent,needs:request.needs,review_evidence:evidence,result_schema:REVIEW_SCHEMA}):evidence?.frames.some(f=>f.pair)?
  JSON.stringify({...JSON.parse(basePrompt),comparison:pairTask,review_evidence:evidence}):evidence?JSON.stringify({...JSON.parse(basePrompt),review_evidence:evidence}):basePrompt;
 // Local notes, file selections, paths and receipts stay private.
 const prompt=JSON.stringify({...JSON.parse(rawPrompt),decision_rules:reviewRules,
  ...(taskState&&!parent?{authorities:authorities(taskState.plan),
   local_decisions:initialReadiness.local.filter(r=>r.type==='human').map(({ac,status})=>({ac,status}))}:{})});
 // A supplemental approval covers one attempt, including transient failures.
 const invokeOnce=parent||certificateId?(run=>run()):retrying;
 // Build and persist the report inside both budget scopes. An unusable
 // response still costs a call but must not count as a completed review.
 function publish(r){
  const actualFamily=r.model_version?familyOf(null,r.model_version):null;
  const {verdict,advisory}=judge(r.result);
  const report={review_format:2,...(legacyState?{task_id:legacyState.task_id,verification_id:legacyState.verify.id,coverage:bundle.manifest.coverage,bundle_manifest:bundle.manifest}:{}),...(certificateId?{approval_certificate_id:certificateId}:{}),kind:parent?'review-supplement':'review',...(grant?{project_grant:grant.id,local_manifest:localManifest,reused_from:taskState.verify.review_reuse?.from}:{}),...(taskState?{task_id:taskState.task_id,verification_id:taskState.verify.id,coverage:bundle?.manifest.coverage??(sourceMissing||reviewer==='agy'&&diff.length>DIFF_MAX.agy?'PARTIAL':'FULL'),...(bundle?{bundle_manifest:bundle.manifest}:{}),author_family:authorFamily,reviewer_family:actualFamily??reviewerFamily}:{}),created_at:new Date().toISOString(),repo,base,head:git(repo,['rev-parse','HEAD']).trim(),adapter:reviewer,model:reviewerModel,...(r.model_version?{model_version:r.model_version}:{}),author,author_model:authorModel??null,
   ...(evidence?{review_evidence:evidence}:{}),criteria,checks,checks_reused:reused,verdict,advisory,summary:r.result.summary,confidence:r.result.confidence,blocking_criteria:r.result.blocking_criteria,
   findings:r.result.findings.map((f,i)=>({id:`F${i+1}`,...f})),session_id:r.session_id??null,redacted:r.redacted,...metered(r)};
  if(parent)Object.assign(report,{parent,budget_approval:card?.approval,bundle_manifest:scoped,coverage:'PAIR_ONLY',criteria:[],checks:[]});
  const unreviewed=report.bundle_manifest?.included?.filter(x=>x.binary||x.approved_png).map(x=>x.file);
  if(unreviewed?.length)report.binary_notice={status:'내용 미검토',files:unreviewed};
  report.backlog=followUps(report);
  if(scopedState?.review_receipts&&!parent)sealReview(home,report);
  return {report,file:saveReport(report,dir??reportsDir(env)),warnings:r.warnings??[]};
 }
 let previousFailure;
 const r=invokeOnce(()=>reviewAttempt(taskState,home,env,reserve=>{
  let ticket;
  try{
   const checked=guarded(repo,()=>{
    const beforeDispatch=()=>{
     requireReady();
     if(taskState){
      assertFresh(repo,taskState.plan.execution.sources);
      if(verificationIdentity(repo,taskState,git)!==taskState.verify.id)fail('VERIFICATION_CHANGED');
      approvedEvidence(evidenceFile,evidenceApproval,taskState,reviewer,{...options},env,source);
     }
     if(!grant){
      if(scopedState&&(verificationIdentity(repo,scopedState,git)!==scopedState.verify.id||
        JSON.stringify(prepare(scopedState))!==JSON.stringify(verified)))fail('VERIFICATION_CHANGED');
      return reserve();
     }
     if(currentGrant(home,repo)?.id!==grant.id)fail('PROJECT_REVIEW_REVOKED');
     const live=readState(taskState.task_id,env,repo);
     if(!live||live.held||!live.verify?.ok||live.verify.id!==taskState.verify.id||
        JSON.stringify(live.verify.review_reuse)!==JSON.stringify(taskState.verify.review_reuse)||
        live.repo!==repo||planContract(live.plan)!==taskState.contract.plan_sha256||
        JSON.stringify(live.observations)!==JSON.stringify(taskState.observations))fail('PROJECT_REVIEW_STATE_CHANGED');
     const fresh=prepare(live),info=bundleSummary(fresh);
     if(!info.bundle_ready)fail(bundleError(info));
     if(JSON.stringify(fresh)!==JSON.stringify(verified))fail('PROJECT_REVIEW_BUNDLE_CHANGED');
     if(parent&&JSON.stringify(matchingReview(live,reportsDir(env)))!==JSON.stringify(original))fail('SUPPLEMENT_PARENT_MISMATCH');
     ticket=dispatch(grant,taskState,route,evidence,scoped??bundle.manifest,automatic,reserve,certificateId?initialReadiness.approval_certificate:undefined,initialReadiness.approval_certificate);
     return ticket.cancel;
    };
    if(taskState&&verificationIdentity(repo,taskState,git)!==taskState.verify.id)fail('VERIFICATION_CHANGED');
     if(invoke!==invokeCli)beforeDispatch();
     const isolatedDir=isolated?fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-source-review-')):null;
     let response;
     try{
      if(isolatedDir&&reviewer==='codex')gitOut(isolatedDir,['init','-q']);
      response=invoke(adapter,{repo:isolatedDir??repo,prompt,schema:REVIEW_SCHEMA,options,beforeDispatch,timeoutMs:timeoutMs??INVOKE_TIMEOUT_MS});
     }finally{if(isolatedDir)fs.rmSync(isolatedDir,{recursive:true,force:true});}
     const actual=response.model_version?familyOf(null,response.model_version):null;
     if(taskState&&actual&&reviewerFamily!=='unknown'&&actual!==reviewerFamily)fail('REVIEW_MODEL_MISMATCH');
     if(taskState&&taskState.plan.execution.review==='independent'&&adapter.reader!=='inline'&&!response.session_id)fail('INDEPENDENT_SESSION_UNVERIFIED');
     if(grant&&response.model_version&&response.model_version!==model)fail('PROJECT_REVIEW_MODEL_MISMATCH');
     const blockers=response.result?.blocking_criteria;
     if(!Array.isArray(blockers)||!blockers.every(validBlocker))fail('INVALID_REVIEW_BLOCKERS');
     if(validate(REVIEW_SCHEMA,response.result).length)fail('INVALID_REVIEW_RESULT');
     if(scopedState&&verificationIdentity(repo,scopedState,git)!==scopedState.verify.id)fail('VERIFICATION_CHANGED');
     return response;
   },{git});
   try{
    const published=publish(previousFailure?{...checked,attempt_usage:aggregateAttempts(previousFailure,checked)}:checked);
    ticket?.finish('completed',checked.result);
    return {...checked,published};
   }catch(error){
    // A local storage error must never trigger another external request.
    error.retryable=false;
    throw error;
   }
  }catch(e){previousFailure=e;ticket?.finish('failed');throw e;}
 },card?.approval?{standalone:request,approval:card.approval,reviewer,model:reviewerModel,manifest_sha256:evidence.manifest_sha256}:
  taskState?.campaign?.session?reviewScope(taskState,reviewer,reviewerModel,evidence?.manifest_sha256):undefined,grant?.id));
 return r.published;
}

// 보고서에 남기는 사용량. 재지 못한 값은 null이다(lib/usage.mjs).
const metered=r=>({usage:r.attempt_usage?.usage??normalizeUsage(r.usage,r.cost_usd),duration_ms:r.attempt_usage?.duration_ms??(typeof r.duration_ms==='number'?r.duration_ms:null),...(r.attempt_usage?{attempt_usage:r.attempt_usage}:{})});

export const WRITE_SCHEMA={type:'object',properties:{content:{type:'string'},new_terms:{type:'array',items:{type:'object',properties:{term:{type:'string'},definition:{type:'string'}},required:['term','definition'],additionalProperties:false}},notes:{type:'string'}},required:['content','new_terms','notes'],additionalProperties:false};
const WRITE_ORDERS=[
 'You are the writer for this game. Write the piece described in task, in the language given in language, with vivid, natural prose that fits the world and characters in the design docs.',
 'success_criteria are the acceptance criteria the lead will check your piece against (e.g. which choices or branches it must offer). Meet every one of them; if one cannot be met, say which and why in notes.',
 'Use only names, places and terms defined in the glossary and world docs. If the piece needs a new proper noun, use it and list it in new_terms with a one-line definition; never invent one silently.',
 'Put the complete text in content, ready to save as-is: no summary, no outline, no commentary around it. When format is json, content must be a JSON document as a string that follows the given structure.',
 'Use notes for anything the lead should know: assumptions, conflicts with the design docs, open questions. Write notes in Korean.',
 'Your FINAL message must be only the JSON object matching result_schema.'
];

export function checkWriteBrief(b){
 if(!b||typeof b!=='object')fail('write brief가 객체가 아님');
 if(b.gemini_backend!==undefined&&!['agy','api'].includes(b.gemini_backend))fail('gemini_backend는 agy 또는 api');
 if(b.gemini_model!==undefined&&!str(b.gemini_model))fail('gemini_model은 모델 ID');
 if(!str(b.task))fail('write brief에 task 필요');
 if(b.format!==undefined&&!['markdown','json'].includes(b.format))fail('format은 markdown 또는 json');
 if(b.success_criteria!==undefined&&(!Array.isArray(b.success_criteria)||!b.success_criteria.every(str)))fail('success_criteria는 문자열 배열');
 if(b.context_sections!==undefined&&(typeof b.context_sections!=='object'||Array.isArray(b.context_sections)))fail('context_sections는 {"문서 경로": ["섹션 제목", ...]} 형식');
}

// 기본 Gemini 작가 경로는 HFGS_GEMINI_BACKEND로 지정한다. 리드가 이미 Google 계열이면 같은 모델을 한 번 더 부를 이유가 없으므로 리드가 직접 쓴다.
export function write(brief,{repo,writer,model,effort,host,timeoutMs},{invoke=invokeCli,git=gitOut,dir,root,warn=()=>{},env=process.env}={}){
 checkWriteBrief(brief);
 host??=resolveHost({env}).host;
 if(!writer){
  if(hostFamily(host,env)==='google')fail(`리드(${HOSTS[host].label})가 Google 계열이라 글은 리드가 직접 씀. 다른 모델의 글이 필요하면 --writer claude|codex으로 정할 것`);
  writer='gemini';
 }
 if(writer==='gemini'){
  writer=geminiAdapter(brief.gemini_backend,env);
  model??=brief.gemini_model;
 }
 if(writer==='gemini-api')model??=env.HFGS_GEMINI_MODEL;
 if(unsupportedModel(model))fail('지원하지 않는 작가 모델');
 const adapter=ADAPTERS[writer];
 if(!adapter)fail(`알 수 없는 작가: ${writer} (가능: ${Object.keys(ADAPTERS).join(', ')})`);
 const picked=brief.context_sections??{};
 const docs=[...new Set([...(brief.context_docs??loadKinds(root).context_docs),...Object.keys(picked)])].filter(d=>{
  const ok=fs.existsSync(path.join(repo,d));
  if(!ok)warn(`문서 없음(건너뜀): ${d}`);
  return ok;
 });
 // 파일을 읽는 작가에게는 읽을 곳을, 읽지 못하는 작가에게는 본문을 준다.
 const reading=!docs.length?[]:adapter.reader==='inline'?docContents(docs,picked,{repo}):docDirectives(docs,picked,{repo,warn});
 // 수용 기준을 작가에게도 보인다. 없으면 작가가 거절 분기 같은 필수 요소를 모르고 쓴다(마일스톤 1 실측).
 const prompt=JSON.stringify({task:'write',brief:{task:brief.task,...(brief.success_criteria?.length?{success_criteria:brief.success_criteria}:{}),kind:brief.kind??'prose',language:brief.language??'ko',format:brief.format??'markdown',
  ...(brief.length?{length:brief.length}:{}),...(brief.style?{style:brief.style}:{}),...(brief.structure?{structure:brief.structure}:{})},
  design_docs:reading,result_schema:WRITE_SCHEMA,instructions:[...WRITE_ORDERS,...readOnlyOrders(adapter.reader)]});
 const options={...(model?{model}:{}),...(effort?{reasoning_effort:effort}:{}),timeout_ms:timeoutMs??30*60*1000};
 const r=guarded(repo,()=>retrying(()=>invoke(adapter,{repo,prompt,schema:WRITE_SCHEMA,options,timeoutMs:options.timeout_ms}),{other:'다른 작가(--writer codex 등)'}),{git});
 if((brief.format??'markdown')==='json'){try{JSON.parse(r.result.content);}catch(e){fail(`작가가 낸 content가 JSON이 아님: ${e.message}`);}}
 const report={kind:'write',created_at:new Date().toISOString(),repo,adapter:writer,model:model??adapter.DEFAULT_MODEL??process.env[adapter.MODEL_ENV??'']??null,brief,...r.result,session_id:r.session_id??null,redacted:r.redacted,...metered(r)};
 return {report,file:saveReport(report,dir??reportsDir(env)),warnings:r.warnings??[]};
}

// 리드가 지적마다 처분을 남긴다. 기각과 계약 오독에는 이유가 필요하다.
export const DISPOSITIONS=['act','consider','noted','dismissed','contract_misread'];
// 사람이 확인할 수용 기준(소리, 보이는 모양)은 리뷰어가 판정하지 못해 verdict가 decision으로 끝난다.
// 사용자가 확인한 결과는 "AC5=confirmed:들어 봄"이나 "AC5=rejected:이유"로 같은 보고서에 남긴다.
export const CONFIRMATIONS=['confirmed','rejected'];
export function dispose(report,entries,{now=()=>new Date().toISOString()}={}){
 if(report.kind!=='review')fail('리뷰 보고서가 아님');
 const byId=new Map(report.findings.map(f=>[f.id,f]));
 for(const entry of entries){
  const ac=/^(AC\d+)=([a-z_]+)(?::(.*))?$/s.exec(entry);
  if(ac){
   const [,id,status,note]=ac;
   if(!(report.criteria??[]).some(c=>c.startsWith(id+':')))fail(`보고서의 수용 기준에 없는 기준: ${id}`);
   if(!CONFIRMATIONS.includes(status))fail(`수용 기준의 사용자 확인은 ${CONFIRMATIONS.join(', ')} 중 하나: ${status}`);
   if(status==='rejected'&&!str(note))fail(`${id}: rejected에는 이유가 필요함`);
   report.confirmations={...(report.confirmations??{}),[id]:{status,by:'user',at:now(),...(str(note)?{note:note.trim()}:{})}};
   continue;
  }
  const m=/^(F\d+)=([a-z_]+)(?::(.*))?$/s.exec(entry);
  if(!m)fail(`처분은 F1=act, "F2=dismissed:이유", "AC5=confirmed:확인 내용" 형식: ${entry}`);
  const [,id,disposition,reason]=m,f=byId.get(id);
  if(!f)fail(`보고서에 없는 지적: ${id}`);
  if(!DISPOSITIONS.includes(disposition))fail(`처분은 ${DISPOSITIONS.join(', ')} 중 하나: ${disposition}`);
  if(['dismissed','contract_misread'].includes(disposition)&&!str(reason))fail(`${id}: ${disposition}에는 이유가 필요함`);
  if(['blocker','critical','major'].includes(f.severity)&&['consider','noted'].includes(disposition))fail('REVIEW_REQUIRED: '+id);
  delete f.reason;
  f.disposition=disposition;
  if(str(reason))f.reason=reason.trim();
 }
 report.backlog=followUps(report);
 return report;
}

// 리뷰어(어댑터·모델)별: 보고서 수, 지적 수, 처분한 지적 중 act·consider 비율, 쓴 토큰·비용·시간.
// 사용량은 잰 보고서의 합이다. metered는 토큰을 잰 보고서 수이고, 하나도 재지 못한 항목은 null이다.
export function stats(reports){
 const rows=new Map();
 for(const r of reports.filter(r=>['review','review-supplement'].includes(r.kind))){
  const key=`${r.adapter} ${r.model??'(기본)'}`;
  const row=rows.get(key)??{reviewer:key,reports:0,findings:0,disposed:0,actionable:0,metered:0,tokens:null,cost_usd:null,minutes:null};
  row.reports++;row.findings+=r.findings.length;
  const add=(k,v)=>{if(typeof v==='number')row[k]=(row[k]??0)+v;};
  if(typeof r.usage?.input_tokens==='number'||typeof r.usage?.output_tokens==='number'){row.metered++;add('tokens',r.usage.input_tokens);add('tokens',r.usage.output_tokens);}
  add('cost_usd',r.usage?.cost_usd);add('minutes',typeof r.duration_ms==='number'?r.duration_ms/60000:null);
  for(const f of r.findings){if(!f.disposition)continue;row.disposed++;if(['act','consider'].includes(f.disposition))row.actionable++;}
  rows.set(key,row);
 }
 const round=(v,p)=>v===null?null:Math.round(v*p)/p;
 return [...rows.values()].map(r=>({...r,cost_usd:round(r.cost_usd,10000),minutes:round(r.minutes,10),actionable_rate:r.disposed?Math.round(r.actionable/r.disposed*100)/100:null}));
}

function print(report,file,warnings=[]){
 for(const w of warnings)console.error('경고: '+w);
 if(['review','review-supplement'].includes(report.kind)){
  console.log(`판정: ${report.verdict}${report.advisory?' (근거가 부족해도 redo는 완료를 차단함)':''}, 확신: ${report.confidence}`);
  if(report.binary_notice)console.log('바이너리 내용 미검토',report.binary_notice.files.join(', '));
  console.log(report.summary);
  for(const b of report.blocking_criteria??[])if(validBlocker(b))
   console.log(b.criterion+' ['+b.category+(b.pair?' P'+b.pair:'')+'] '+b.description);
  for(const f of report.findings)console.log(`${f.id} [${f.severity}] ${f.file}:${f.line} ${f.issue}\n   → ${f.suggestion}`);
 }else{
  console.log(report.content);
  if(report.new_terms.length)console.error('새 용어: '+report.new_terms.map(t=>`${t.term}(${t.definition})`).join(', '));
  if(str(report.notes))console.error('작가 메모: '+report.notes);
 }
 // 예전 보고서와 대역 호출에는 사용량이 없다. 그때는 줄을 내지 않는다.
 if(report.usage||typeof report.duration_ms==='number')console.error(formatCallUsage(report.adapter,report.usage,report.duration_ms));
 console.error(`보고서: ${file}`);
}

function parseArgs(args){
 const out={_:[],criteria:[],check:[]};
 for(let i=0;i<args.length;i++){
  const a=args[i];
  if(!a.startsWith('--')){out._.push(a);continue;}
  const k=a.slice(2).replace(/-/g,'_'),v=args[++i];
  if(v===undefined)fail(`${a}에 값이 필요함`);
  if(k==='criteria'||k==='check')out[k].push(v);else out[k]=v;
 }
 return out;
}

async function main(){
 const [cmd,...rest]=process.argv.slice(2),a=parseArgs(rest),repo=path.resolve(a.repo??process.cwd());
 const resolved=resolveHost({flag:a.host}),host=resolved.host;
 if(hostWarning(resolved)&&(cmd==='review'||cmd==='write'))console.error('경고: '+hostWarning(resolved));
 const timeoutMs=cmd==='review'||cmd==='write'?timeoutMsFrom(a.timeout_minutes):undefined;
 if(cmd==='prepare'||cmd==='send'){
  const send=cmd==='send',dir=path.join(homeDir(),'prepared-reviews-v1');
  const keys=send?['certificate']:['task','reviewer','model','evidence','approve_evidence'];
  if(a._.length||a.criteria.length||a.check.length||Object.keys(a).some(k=>!['_','criteria','check','repo',...keys].includes(k)))fail('INVALID_PREPARED_REVIEW');
  if(send&&!/^[a-f0-9]{64}$/.test(a.certificate??''))fail('INVALID_REVIEW_CERTIFICATE');
  const file=id=>path.join(dir,id+'.json');
  // Only replay the local selectors. The live grant and a newly calculated
  // certificate must still match before an adapter can be invoked.
  const spec=send?JSON.parse(fs.readFileSync(file(a.certificate),'utf8')):
   {task:a.task,reviewer:a.reviewer,model:a.model,evidence:a.evidence&&path.resolve(a.evidence),approval:a.approve_evidence};
  const input=reviewInputFromTask(spec.task,{repo});
  if(!input.taskState||!currentGrant(homeDir(),input.repo))fail('PROJECT_REVIEW_REQUIRED: use preflight and explicit review without a grant');
  const outcome=review({...input,host,reviewer:spec.reviewer,model:spec.model,evidenceFile:spec.evidence,
   evidenceApproval:spec.approval,preflight:!send,certificateId:send?a.certificate:undefined});
  if(send){
   console.log(JSON.stringify({status:'REVIEWED',file:outcome.file,verdict:outcome.report.verdict}));
   return 0;
  }
  if(outcome.ready&&outcome.approval_certificate){
   const id=outcome.approval_certificate.id;
   fs.mkdirSync(dir,{recursive:true,mode:0o700});
   try{fs.writeFileSync(file(id),JSON.stringify(spec),{flag:'wx',mode:0o600});}
   catch(e){
    if(e.code!=='EEXIST'||fs.readFileSync(file(id),'utf8')!==JSON.stringify(spec))throw Error('PREPARED_REVIEW_CONFLICT');
   }
   outcome.resume_args=['send','--certificate',id];
  }
  console.log(JSON.stringify(outcome));
  return outcome.resume_args?0:2;
 }
 if(['budget-request','budget-approve','budget-status'].includes(cmd)){
  if(a._.length||Object.keys(a).some(key=>!['_','criteria','check','repo','task','supplement_of','approve_budget'].includes(key))||
    a.criteria.length||a.check.length||Boolean(a.approve_budget)!==(cmd==='budget-approve'))fail('INVALID_SUPPLEMENT_BUDGET_ARGUMENTS');
  console.log(JSON.stringify(supplementBudget(cmd,a.task,a.supplement_of,a.approve_budget,process.env,repo),null,2));
  return 0;
 }
 if(cmd==='bind-png'){
  if(!a.task||!a.index||!a.human||!a.technical)fail('bind-png --task ID --index PATH --human ACn --technical ACn [--confirm-integration DIGEST]');
  const {taskState:state}=reviewInputFromTask(a.task,{repo});
  if(!state)fail('EXECUTION_REQUIRED');
  const home=homeDir(),grant=currentGrant(home,state.repo);
  checkSession(state,home,process.env,{working:true});
  const result=bindPng(state,grant,home,gitOut,a,a.confirm_integration);
  console.log(JSON.stringify(result,null,2));
  return 0;
 }
 if(cmd==='supplement'&&!a.supplement_of||a.supplement_of!==undefined&&(!a.supplement_of||!['supplement','preflight'].includes(cmd)))fail('SUPPLEMENT_PARENT_REQUIRED');
 if(cmd==='review'||cmd==='preflight'||cmd==='auto-review'||cmd==='supplement'){
  if(cmd==='auto-review'&&!a.task)fail('TASK_REQUIRED');
  let input;
  if(a.task!==undefined){
   if(a.base||a.criteria.length||a.criteria_file||a.check.length)fail('--task는 저장소·기준 커밋·수용 기준·검사를 작업 기록에서 읽으므로 --base·--criteria·--check와 함께 쓰지 않음');
   input=reviewInputFromTask(a.task,{repo});
   if(!input.taskState&&!input.legacyState)fail('REVERIFY_REQUIRED');
   if(cmd==='auto-review'&&(!input.taskState||a.verification_id!==input.taskState.verify.id||
      !a.project_grant||a.project_grant!==currentGrant(homeDir(),input.repo)?.id))fail('PROJECT_REVIEW_BINDING_CHANGED');
  }else{
   if(!a.base)fail('--task <task_id>나 --base <ref>가 필요(예: main)');
   const criteria=[...a.criteria,...(a.criteria_file?fs.readFileSync(a.criteria_file,'utf8').split(/\r?\n/).filter(l=>/^AC\d+:/.test(l.trim())).map(l=>l.trim()):[])];
   input={repo,base:a.base,criteria,checks:a.check};
  }
  const prepareOnly=cmd!=='preflight'&&a.certificate===undefined&&input.taskState&&inCodex(process.env)&&currentGrant(homeDir(),input.repo);
  const outcome=review({...input,certificateId:a.certificate,parent:a.supplement_of,automatic:cmd==='auto-review',preflight:cmd==='preflight'||!!prepareOnly,evidenceFile:a.evidence,evidenceApproval:a.approve_evidence,reviewer:a.reviewer,author:a.author??input.author,authorModel:a.author_model??input.authorModel,model:a.model,effort:a.effort,host,timeoutMs});
  if(prepareOnly){
   const cert=outcome.approval_certificate;
   const prepared=cert&&!outcome.ready?{...outcome.host_review,approval_certificate:cert}:
    cert?{status:'AWAITING_HOST_REVIEW',...(outcome.host_review?{host_review:outcome.host_review}:{}),approval_certificate:cert,
    resume_args:[cmd,...rest,'--certificate',cert.id]}:{status:'HELD',reason:outcome.missing.join(', '),remaining:outcome.remaining,card_remaining:outcome.card_remaining};
   console.log(JSON.stringify(prepared));
   return cmd==='auto-review'?0:2;
  }
  if(cmd==='preflight'){
   console.log(JSON.stringify(outcome,null,2));
   return outcome.ready?0:1;
  }
  const {report,file,warnings}=outcome;
  if(cmd==='auto-review'){
   console.log(JSON.stringify({status:'REVIEWED',verdict:report.verdict,file}));
   return 0;
  }
  print(report,file,warnings);
  return report.verdict==='pass'?0:1;
 }
 if(cmd==='write'){
  if(!a._[0])fail('사용법: consult.mjs write <write-brief.json>');
  const {report,file,warnings}=write(JSON.parse(fs.readFileSync(a._[0],'utf8')),{repo,writer:a.writer,model:a.model,effort:a.effort,host,timeoutMs},{warn:m=>console.error('경고: '+m)});
  print(report,file,warnings);
  return 0;
 }
 if(cmd==='dispose'){
  const [file,...entries]=a._;
  if(!file||!entries.length)fail('사용법: consult.mjs dispose <report.json> F1=act "F2=dismissed:이유" ...');
  const original=JSON.parse(fs.readFileSync(file,'utf8'));
  if(original.task_id){
   const state=readState(original.task_id,process.env,original.repo);
   if(state?.board){
    checkSession(state,homeDir(),process.env,{working:true});
    if(original.verification_id!==state.verify?.id||original.repo!==state.repo)fail('VERIFICATION_CHANGED');
   }
  }
  const report=dispose(original,entries);
  fs.writeFileSync(file,JSON.stringify(report,null,2)+'\n');
  console.log(`처분 기록: ${entries.length}건 (${file})`);
  return 0;
 }
 if(cmd==='stats'){
  const dir=reportsDir();
  const reports=fs.existsSync(dir)?fs.readdirSync(dir).filter(f=>f.endsWith('.json')).map(f=>JSON.parse(fs.readFileSync(path.join(dir,f),'utf8'))):[];
  console.table(stats(reports));
  return 0;
 }
 fail('사용법: consult.mjs preflight|budget-request|budget-approve|budget-status|bind-png|supplement|review|write|dispose|stats ...');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href)
 main().then(code=>process.exit(code),e=>{console.error('오류: '+e.message);process.exit(2);});
