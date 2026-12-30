#!/usr/bin/env node
import {homeDir} from '../tools/storage-paths.mjs';
import {authorities} from './lib/approval-engine.mjs';
import {approvalInputs,approvalHistory,projectApprovals,requestApproval,revokeApproval} from './lib/approval-ledger.mjs';
import {assertFresh} from './lib/source-registry.mjs';
import {cardBudget} from './lib/supplement-budget.mjs';
// v2 작업 컨트롤러. Claude(리드)가 직접 구현하고, 전문가 모델은 consult.mjs로 읽기 전용으로 부른다.
// hyperfusion에서 남긴 장치는 둘이다: red-first(시작 전에 수용 검사가 실패하는지 확인)와
// 검사 기준 파일(스키마·매니페스트·용어집·참조 이미지)은 작업 범위 밖에 두고 바뀌지 않았는지 확인하는 것.
//
//   plan   TASK.json   작업 파일을 검증하고 읽을 문서·규칙·수용 검사 명령을 보여 준다. 상태를 바꾸지 않는다.
//                      plan·start는 게임 저장소의 검사 도구가 스킬과 다르면(옛 버전) 경고한다.
//   start  TASK.json   plan + red-first. 정적 검사(타입·구조)가 손대기 전 트리에서 통과하는지, 수용 검사가 실패하는지 확인하고, 작업 전 상태를 기록한다.
//   check  TASK.json   정적 검사와 수용 검사만 돌린다(작업 도중 확인용).
//   verify TASK.json   정적·수용 검사 통과 + 범위 밖 변경 없음 + 검사 기준 파일 불변을 확인하고, 다른 계열 리뷰 명령을 알려 준다.
//                      --base REV는 리뷰 기준 커밋(기본 start 때의 HEAD)을 바꾼다. 작업 도중 준비 변경을 따로 커밋했을 때 쓴다.
//   hold   TASK.json   막힌 작업을 보류로 남긴다(--reason 필수). 이어서 할 때는 resume.
// 사용법: node scripts/task.mjs <plan|start|check|verify|hold|resume|evidence|finish|reconcile|approval-request|approval-approve|approval-history|approval-revoke> <TASK.json> [--repo DIR] [--host claude|codex|agy|gemini] [--restart] [--base REV] [--reason TEXT] [--json]
//   --host  리드 호스트(없으면 HFGS_HOST, Claude Code는 자동 감지). 리드가 Google 계열이면 글 작업에 작가를 따로 부르지 않는다.
// 상태는 HFGS_HOME(기본 ~/.hf-game-studio)/tasks/<task_id>.json에 남는다. 게임 저장소 안에는 쓰지 않는다.
// 여러 작업을 작업마다 다른 워크트리에서 동시에 돌리는 것은 wave.mjs가 맡는다. 그때 --repo는 그 작업의 워크트리다.
import {projectBundle,bundleSummary,bundleError,validateReviewContext} from './lib/review-bundle.mjs';
import {checkOnlyChange,reuseReview} from './lib/review-reuse.mjs';
import {currentGrant} from './lib/review-policy.mjs';
import {maintain} from './lib/storage-hook.mjs';
import {parityPaths} from '../tools/runtime-parity.mjs';
import {dotnetCommands} from '../tools/godot-dotnet.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {sharedPlan,sharedCheck,assemble} from './lib/shared-files.mjs';
import {processLock} from './lib/process-lock.mjs';
import {checkSession,guardIndependent} from './lib/session-access.mjs';
import {assertStaged,gitForms,fileModes} from './lib/publication-proof.mjs';
import {worktreeStatus,localExcludesDigest} from './lib/git-state.mjs';
import {pickProof,receiptCurrent} from './lib/asset-receipt.mjs';
import {layout as storageLayout} from './lib/storage-layout.mjs';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {runChecks,passed,broken,checkEntry,displayCheck,quote,CHECK_TIMEOUT_MS,visualPaths} from './lib/checks.mjs';
import {checksDuration,formatTaskUsage} from './lib/usage.mjs';
import {unsupportedModel,resolveHost,hostFamily,hostWarning,HOSTS,hostModel,assertDirector,assertLocalDirector} from './lib/host.mjs';
import {planTeam} from './lib/team.mjs';
import {criticalPaths,hybridDispatch} from './lib/hybrid.mjs';
import {evidenceSummary} from './lib/review-evidence.mjs';
import {checkContext,receipt,usage as reviewUsage} from './lib/review-cycle.mjs';
import {callDirectory,executionPlan,unclassified,policyFile,protectedFile,contractHash,planContract,assertContract,normalizeEvidence,decision,matchingReview} from './lib/execution.mjs';
import {assertIntegrated,loadReport,jobs} from './lib/studio-report.mjs';
import {onObservation} from './lib/lesson-flow.mjs';
import {libraryPath} from './lib/reference-graph.mjs';
import {lintExperiment} from './experiment.mjs';
import {isReview} from '../tools/quality-review.mjs';
import {readSteps} from '../tools/screenshot.mjs';
import {changeReport,describeChanges,validChangeProfile,CHANGE_PROFILES} from './lib/change-report.mjs';

const HERE=path.dirname(fileURLToPath(import.meta.url));
export const STUDIO_ROOT=path.resolve(HERE,'..');
// setup.mjs가 게임 저장소에 검사 도구를 복사하는 위치. 수용 명령은 저장소 기준 상대 경로로 돈다.
export const TOOLS_DIR='tools/hfgs';
// 게임 저장소의 검사 도구가 스킬의 tools/와 다른지(옛 버전인지). 줄 끝 문자 차이는 같은 것으로 본다(Windows의 autocrlf).
// 반환: 다르거나 없는 파일의 저장소 기준 경로. 도구 폴더가 아예 없으면 setup 전이라 빈 배열(그때는 수용 검사가 따로 실패한다).
export function toolDrift(repo,{root=STUDIO_ROOT}={}){
 const src=path.join(root,'tools'),dst=path.join(repo,TOOLS_DIR);
 if(!fs.existsSync(dst))return [];
 const norm=f=>fs.readFileSync(f,'utf8').replace(/\r\n/g,'\n');
 const out=[];
 const walk=rel=>{
  for(const e of fs.readdirSync(path.join(src,rel),{withFileTypes:true})){
   const r=rel?`${rel}/${e.name}`:e.name;
   if(e.isDirectory()){walk(r);continue;}
   const target=path.join(dst,r);
   if(!fs.existsSync(target)||norm(target)!==norm(path.join(src,r)))out.push(`${TOOLS_DIR}/${r}`);
  }
 };
 walk('');
 return out;
}
// Bind new checks to their local tool copies, including imported helpers.
// Older task records have no such field and keep their original digest.
function toolDigest(repo){
 const dir=path.join(repo,TOOLS_DIR),files=[];
 function visit(base){
  for(const item of fs.readdirSync(base,{withFileTypes:true})){
   const file=path.join(base,item.name);
   if(item.name==='node_modules')continue;
   if(item.isSymbolicLink())fail('CHECK_TOOLS_CHANGED: '+file);
   if(item.isDirectory())visit(file);
   else if(item.isFile()&&/\.(?:[cm]?js|ps1)$/i.test(file))files.push(slashPath(path.relative(repo,file)));
  }
 }
 if(fs.existsSync(dir))visit(dir);
 // Git may check the same script out with LF or CRLF in another worktree.
 return contractHash(files.sort().map(file=>[file,crypto.createHash('sha256')
  .update(fs.readFileSync(path.join(repo,file),'utf8').replace(/\r\n/g,'\n')).digest('hex')]));
}
function assertTools(repo,digest){
 if(digest&&toolDigest(repo)!==digest)fail('CHECK_TOOLS_CHANGED: tools/hfgs');
}
export const toolDriftWarning=files=>`게임 저장소의 검사 도구 ${files.length}개가 스킬과 다름(옛 버전): ${files.join(', ')}. `
 +`새 마일스톤 준비라면 node ${path.join(STUDIO_ROOT,'scripts','setup.mjs').replace(/\\/g,'/')} <게임 저장소> --force로 갱신하고 커밋한 뒤 start할 것(docs/lead/setup.md "도구 갱신")`;
// 이보다 큰 설계 문서는 통째로 읽지 않는다. Claude Code의 Read는 한 번에 약 2.5만 토큰까지라
// 큰 문서는 읽기가 실패해 나눠 다시 읽고, 작업마다 반복되면 토큰이 크게 늘어난다(원본 템플릿 #64, #136).
export const LARGE_DOC_BYTES=40*1024;
export {homeDir};
// Keep the original path for the first owner. A second checkout gets its own
// record; worktrees sharing a Git common directory belong to one project.
export function ownerKey(repo){
 const root=path.resolve(repo);
 try{
  const git=path.join(root,'.git');
  if(fs.statSync(git).isDirectory())return contractHash(fs.realpathSync.native(git));
  const common=gitOut(root,['rev-parse','--path-format=absolute','--git-common-dir']).trimEnd();
  return contractHash(fs.realpathSync.native(common));
 }catch{return contractHash(root);}
}
export function stateFile(taskId,env=process.env,repo){
 if(!TASK_ID.test(taskId??''))fail('잘못된 task_id');
 const dir=path.join(homeDir(env),'tasks'),first=path.join(dir,taskId+'.json');
 const other=path.join(dir,'projects',taskId);
 if(!fs.existsSync(first)&&!fs.existsSync(other))return first;
 if(!fs.existsSync(first)){
  const file=path.join(other,ownerKey(repo??process.cwd())+'.json');
  if(!repo&&!fs.existsSync(file))fail('AMBIGUOUS_TASK_ID');
  return file;
 }
 if(!repo&&!fs.existsSync(other))return first;
 const state=readSnapshot(first);
 if(!state.repo||path.resolve(state.repo)===path.resolve(repo??process.cwd()))return first;
 const key=ownerKey(repo??process.cwd());
 if((state.project_key??ownerKey(state.repo))===key)return first;
 const file=path.join(other,key+'.json');
 if(!repo&&!fs.existsSync(file))fail('AMBIGUOUS_TASK_ID: run in the project root');
 return file;
}

export function loadKinds(root=STUDIO_ROOT){
 return JSON.parse(fs.readFileSync(path.join(root,'game-kinds.json'),'utf8'));
}

// 역할 파일에서 '- '로 시작하는 줄만 지시문으로 쓴다(머리말과 주석은 사람용).
export function roleDirectives(role,root=STUDIO_ROOT){
 const file=isReview(role)?path.join(root,'skills',role,'SKILL.md'):path.join(root,'roles',`${role}.md`);
 if(!fs.existsSync(file))throw Error(`역할 파일 없음: roles/${role}.md`);
 return fs.readFileSync(file,'utf8').split(/\r?\n/).filter(l=>l.startsWith('- ')).map(l=>l.slice(2).trim());
}

// 경로는 슬래시로 통일한다. Windows도 슬래시 경로를 받고, bash와 PowerShell 어디에 붙여 넣어도 그대로 돈다.
export const slashPath=s=>s.replace(/\\/g,'/');

function fail(m){throw Error(m);}
const TASK_ID=/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/;
const str=v=>typeof v==='string'&&v.trim().length>0;

// 검사 하나의 시간 제한(분). 작업 파일의 check_timeout_minutes로 리드가 작업마다 정한다(없으면 10분).
// 긴 플레이테스트나 내보내기처럼 원래 오래 걸리는 검사는 늘리고, 금방 끝나야 할 검사는 줄여 멈춘 검사를 일찍 드러낸다.
export const CHECK_TIMEOUT_MINUTES={min:1,max:120,default:CHECK_TIMEOUT_MS/60000};
const checkOptions=(p,env,phase)=>({
 ...(env?{activity:{home:homeDir(env),task_id:p.task_id,phase}}:{}),timeoutMs:(p.check_timeout_minutes??CHECK_TIMEOUT_MINUTES.default)*60*1000});

import {sections} from './lib/markdown.mjs';
export {sections};

// 단일 원본 문서를 어떻게 읽을지 정한다. 리드 자신과 consult.mjs write의 작가 모델이 같은 지시를 받는다.
// context_sections에 섹션을 적은 문서는 그 섹션만, 작은 문서는 통째로, 큰 문서는 제목만 보고 필요한 섹션만 읽는다.
export function docDirectives(docs,picked,{repo,warn}){
 const out=[],full=[];
 for(const d of docs){
  const file=path.join(repo,d),text=fs.readFileSync(file,'utf8'),size=Buffer.byteLength(text);
  const want=picked[d];
  if(want){
   const all=sections(text);
   const ranges=want.map(name=>{
    const hit=all.find(x=>x.title===name);
    if(!hit)fail(`context_sections: ${d}에 "${name}" 섹션이 없음 (있는 제목: ${all.map(x=>x.title).join(', ')||'없음'})`);
    return `"${name}" lines ${hit.start}-${hit.end}`;
   });
   out.push(`Read only these sections of ${d}: ${ranges.join(', ')}. Line numbers are as of this plan; if the file changed, find the headings again with grep -n '^#' ${d}. Do not read the rest of the file.`);
  }else if(size>LARGE_DOC_BYTES){
   warn(`${d}는 ${Math.round(size/1024)}KB라 통째로 읽지 않게 했음: context_sections에 필요한 섹션을 적으면 찾는 수고도 줄어듦`);
   out.push(`${d} is large (${Math.round(size/1024)} KB): list its headings with grep -n '^#' ${d} and read only the sections this task needs. Never read the whole file.`);
  }else full.push(d);
 }
 if(full.length)out.unshift(`Read in full: ${full.join(', ')}.`);
 return out;
}

// 파일을 읽지 못하는 작가(모델 API 직접 호출)에게는 읽으라는 지시 대신 본문을 넣어 준다.
// 고르는 규칙은 docDirectives와 같다: context_sections에 적은 문서는 그 섹션만, 작은 문서는 통째로.
// 큰 문서는 작가가 제목을 훑어볼 수 없으므로 섹션을 적어야 한다. 비밀 파일은 밖으로 보내지 않는다.
const SECRET_DOC=/(^|\/)(\.env(\..*)?$|secrets\/)/;
export function docContents(docs,picked,{repo}){
 return docs.map(d=>{
  if(SECRET_DOC.test(d.replaceAll('\\','/')))fail(`비밀 파일은 작가에게 보내지 않음: ${d}`);
  const text=fs.readFileSync(path.join(repo,d),'utf8'),want=picked[d];
  if(want){
   const all=sections(text),lines=text.split(/\r?\n/);
   return {path:d,sections:want.map(name=>{
    const hit=all.find(x=>x.title===name);
    if(!hit)fail(`context_sections: ${d}에 "${name}" 섹션이 없음 (있는 제목: ${all.map(x=>x.title).join(', ')||'없음'})`);
    return {title:name,content:lines.slice(hit.start-1,hit.end).join('\n')};
   })};
  }
  if(Buffer.byteLength(text)>LARGE_DOC_BYTES)fail(`${d}는 ${Math.round(Buffer.byteLength(text)/1024)}KB라 통째로 보내지 않음: 이 작가는 파일을 읽지 못하므로 context_sections에 필요한 섹션을 적을 것`);
  return {path:d,content:text};
 });
}

// 생성·조회·반입은 assets.mjs가 맡는다. workflow_id는 실험 동의 근거가 아니다.
const PIPELINE_FIELDS=['project_id','output_class','duration_seconds','workflow_id','reference_image','reference_images'];
export const pipelineReferences=p=>p?.reference_images??(p?.reference_image===undefined?[]:[p.reference_image]);
// asset_generate 직후 상태는 STARTING이고, 생성 중에는 RUNNING이다. 둘 다 끝난 상태가 아니다.
const PIPELINE_PENDING=['STARTING','RUNNING'];
export function pipelineDirectives(p,{classes=[],repo=process.cwd(),scope=[],edit=false}={}){
 if(!p||typeof p!=='object'||Array.isArray(p))fail('asset_pipeline은 {"project_id": "...", "output_class": "..."} 형식');
 const unknown=Object.keys(p).filter(k=>!PIPELINE_FIELDS.includes(k));
 if(unknown.length)fail(`asset_pipeline에 알 수 없는 필드: ${unknown.join(', ')}`);
 if(!/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(p.project_id??''))fail('asset_pipeline.project_id는 영문·숫자로 시작하고 영문·숫자·_-로 64자 이내');
 if(!classes.includes(p.output_class))fail(`asset_pipeline.output_class는 ${classes.join(', ')} 중 하나: ${p.output_class}`);
 const sfx=p.output_class==='SFX';
 if(p.duration_seconds!==undefined){
  if(!sfx)fail('asset_pipeline.duration_seconds는 SFX에만 쓸 수 있음');
  if(typeof p.duration_seconds!=='number'||!(p.duration_seconds>0))fail('asset_pipeline.duration_seconds는 0보다 큰 초 단위 숫자');
 }
 if(p.workflow_id!==undefined&&!/^[a-z0-9][a-z0-9_]{0,63}$/.test(p.workflow_id))fail('asset_pipeline.workflow_id는 소문자·숫자·_로 된 워크플로 ID(예: codex_imagegen)');
 if(unsupportedModel(p.workflow_id))fail('지원하지 않는 asset_pipeline.workflow_id: '+p.workflow_id);
 if(p.reference_image!==undefined&&p.reference_images!==undefined)
  fail('asset_pipeline.reference_image와 reference_images 중 하나만 지정');
 const field=p.reference_images===undefined?'reference_image':'reference_images';
 const refs=pipelineReferences(p);
 if(p.reference_images!==undefined&&(!Array.isArray(p.reference_images)||!refs.length))
  fail('asset_pipeline.reference_images는 비어 있지 않은 상대 경로 배열');
 if(edit&&!refs.length)fail('art-edit 작업은 asset_pipeline.reference_image 또는 reference_images(고칠 원본)가 필요함');
 if(refs.length&&sfx)fail(`asset_pipeline.${field}는 이미지 작업에만 쓸 수 있음`);
 if(refs.length&&!p.workflow_id)fail(`asset_pipeline.${field}에는 workflow_id가 필요`);
 const realPaths=new Set();
 for(const ref of refs){
  if(!str(ref)||path.isAbsolute(ref)||ref.includes(':')||ref.includes('\\')||
     path.posix.normalize(ref)!==ref||ref.startsWith('../'))
   fail(`asset_pipeline.${field}는 게임 저장소 기준 상대 경로`);
  const file=path.resolve(repo,ref);
  if(scope.some(item=>path.resolve(repo,item)===file))
   fail(`asset_pipeline.${field}(${ref})가 scope.paths에 있음: 참조는 범위 밖에 둘 것`);
  if(!fs.statSync(file,{throwIfNoEntry:false})?.isFile())fail(`asset_pipeline.${field}가 없음: ${ref}`);
  const real=fs.realpathSync(file),relative=path.relative(fs.realpathSync(repo),real);
  if(path.isAbsolute(relative)||relative==='..'||relative.startsWith('..'+path.sep)||real!==file)
   fail(`asset_pipeline.${field}는 게임 저장소 안의 일반 파일 경로: ${ref}`);
  const key=process.platform==='win32'?real.toLowerCase():real;
  if(realPaths.has(key))fail(`asset_pipeline.${field}에 중복 참조: ${ref}`);
  realPaths.add(key);
 }
 const args=[`project_id "${p.project_id}"`,`requested_output_type "${p.output_class}"`,
  ...(p.duration_seconds!==undefined?[`duration_seconds ${p.duration_seconds}`]:[]),
  'reference images and design docs as absolute paths'];
 const noun=sfx?'sound effects':'images';
 return [
  `Generate ${noun} via assets.mjs generate TASK.json --repo REPO. The script uses the Asset Pipeline MCP for asset_build_brief (${args.join(', ')}) → finalize brief → asset_route → asset_generate → asset_inspect_run and records the evidence for pick.`,
  ...(p.workflow_id?[`Use workflow_id "${p.workflow_id}" only.`]:[]),
  'Use --allow-experimental only when the user explicitly approves the named workflow for this task. The CLI records the consent with the submission.',
  ...(refs.length?[`The script provides reference_image "${path.resolve(repo,refs[0])}" to asset_build_brief as the edit source. ${refs.length>1?'Additional references are ordered visual guides. ':''}Keep the character’s identity and change only what the objective asks.`]:[]),
  'Use one candidate by default, up to 8 only as explicitly authorized. The script records each intent before submission. Never resubmit on task retry.',
  `Use assets.mjs status TASK.json --repo REPO for stored run_id only. The script polls asset_inspect_run until its status is no longer ${PIPELINE_PENDING.join(' or ')} or the deadline expires. If run_id was lost, stop at UNKNOWN for manual reconciliation.`,
  'On FAILED, BLOCKED, UNAVAILABLE, TIMEOUT, UNKNOWN, unexpected status, integrity error, ambiguous delivery or pending technical review, stop and ask the user. No further submissions or provider changes.',
  `Require result_v1 QA and verified hashes. ${sfx?'Only AUDIO_WAV is eligible. Have the user listen before selection. No --from.':'Require TRANSPARENT_DELIVERY for transparency. Failed raw files are diagnostic only. Legacy results without QA or roles are review only.'}`,
  ...(p.output_class==='NONPIXEL_IMAGE'?['Only proportional nearest-downscale of a nonpixel PNG may use --from FILE --conversion RECORD.json with run_id, both hashes and explicit user confirmation.']:[]),
  ...(p.output_class==='PIXEL_STATIC'?['Keep resolution null unless krea2_pixel64 is explicit ([64,64]). Preserve delivery alpha and max_kb. Require Pixel64 master and applicable transparent approvals. No --from.']:[]),
  'Never copy directly. Only after the user reviews and selects the exact candidate hash, use assets.mjs pick TASK.json N --approved --sha256 HASH --repo REPO. Never auto-approve. Import leaves game_ready=false.'
 ];
}

// 매니페스트 검사 대상: asset_files가 없으면 scope.paths 중 검사 도구가 읽을 수 있는 PNG·WAV.
const assetFiles=input=>input.asset_files??input.scope.paths.filter(p=>/\.(png|wav|svg)$/i.test(p));
const jsonFiles=input=>input.data_files??input.scope.paths.filter(p=>p.endsWith('.json'));
// 자동 수용 검사는 인자 배열이다. 셸도 따옴표도 거치지 않으므로 expect 값에 어떤 글자가 있어도 그대로 검사된다.
const expectArgs=input=>Object.entries(input.expect??{}).flatMap(([p,v])=>{
 if(!p.startsWith('/'))fail(`expect의 경로는 /로 시작해야 함: ${p}`);
 return ['--expect',`${p}=${JSON.stringify(v)}`];
});

export function autoAcceptance(input,kind,{repo=process.cwd()}={}){
 const out=[];
 if(kind.verify==='dotnet')out.push(...dotnetCommands(input.dotnet));
 else if(input.dotnet!==undefined)fail('DOTNET_KIND_REQUIRED');
 if(kind.production)out.push(['npm','--prefix','game','test']);
 const parity=input.runtime_parity===undefined?[]:parityPaths(input.runtime_parity);
 if(parity.length&&!input.simulation)out.push(['node',TOOLS_DIR+'/runtime-parity.mjs',...parity]);
 if(input.simulation!==undefined){
  const {vectors,models}=input.simulation??{};
  if(!str(vectors)||!Array.isArray(models)||!models.length||!models.every(str))fail('simulation.vectors와 models 배열 필요');
  out.push(['node',`${TOOLS_DIR}/simulation-runner.mjs`,...(parity.length?['--parity',...parity]:[]),vectors,...models]);
 }
 if(kind.verify==='schema'&&input.schema){
  const files=jsonFiles(input);
  if(!files.length)fail('schema 검사 대상 JSON이 없음: data_files를 적거나 scope.paths에 .json 파일을 넣을 것');
  out.push(['node',`${TOOLS_DIR}/validate-data.mjs`,input.schema,...files,...expectArgs(input)]);
 }
 // 대사: 스키마 검사가 아니라 변환기의 --check를 돌린다. 스키마·그래프 규칙·용어집 인물 ID·Dialogic 변환까지 한 번에 본다.
 if(kind.verify==='dialogue'&&input.schema){
  const files=jsonFiles(input);
  if(!files.length)fail('대사 검사 대상 JSON이 없음: data_files를 적거나 scope.paths에 .json 파일을 넣을 것');
  if(input.expect!==undefined)fail('expect는 schema 검사 작업(balance-data 등)에만 쓸 수 있음: 대사는 dialogue-to-dtl.mjs --check로 검사한다');
  // dtl_dir가 있으면 그 폴더의 .dtl이 지금 JSON의 변환 결과와 같은지도 본다(변환만 하는 작업의 수용 검사, 낡은 .dtl 잡기).
  if(input.dtl_dir!==undefined&&!str(input.dtl_dir))fail('dtl_dir는 .dtl이 있는 폴더(예: "dialogue")');
  out.push(['node',`${TOOLS_DIR}/dialogue-to-dtl.mjs`,...files,'--schema',input.schema,...(input.glossary?['--glossary',input.glossary]:[]),'--check',...(input.dtl_dir?['--out-dir',input.dtl_dir,'--compare']:[])]);
 }
 if(kind.verify==='assets'&&input.assets_manifest){
  const files=assetFiles(input);
  if(['art-vector','art-procedural'].includes(input.kind)&&(!Array.isArray(files)||!files.length||
    !files.every(f=>/\.svg$/i.test(f)&&input.scope.paths.includes(f))))fail('작업 범위 안의 SVG 파일 필요');
  out.push(['node',`${TOOLS_DIR}/check-assets.mjs`,input.assets_manifest,...(input.kind==='art-procedural'?['--procedural']:[]),...files.flatMap(f=>['--only',f])]);
 }
 // Godot: 문법 + gdUnit4 + 헤드리스 부팅. GODOT_BIN이 있어야 돈다(없으면 검사 도구가 종료 코드 2로 알린다).
 if(kind.verify==='godot'){
  // 장면 작업이 데이터도 고치면 schema(+expect)로 데이터 검사를 자동으로 만든다. 글자 값의 --expect를 손으로 쓰면 따옴표가 셸에서 벗겨진다(마일스톤 3 실측).
  if(input.schema){
   // 범위의 test/ 아래 JSON(플레이테스트 시나리오)은 데이터가 아니다.
   const files=input.data_files??input.scope.paths.filter(p=>p.endsWith('.json')&&!p.startsWith('test/'));
   if(!files.length)fail('schema 검사 대상 JSON이 없음: data_files를 적거나 scope.paths에 .json 파일을 넣을 것');
   out.push(['node',`${TOOLS_DIR}/validate-data.mjs`,input.schema,...files,...expectArgs(input)]);
  }else if(input.expect!==undefined)fail('expect에는 schema가 필요함');
  // godot_tests: 이 작업이 새로 만드는 gdUnit4 테스트. 손대기 전에는 없으므로 godot-check가 --require로 실패해 red-first가 걸린다.
  // 경로는 저장소 기준이고 범위 안이어야 한다. godot_project가 있으면 그 폴더 기준으로 바꿔 넘긴다.
  const tests=input.godot_tests??[];
  if(!Array.isArray(tests)||!tests.every(str))fail('godot_tests는 이 작업이 만드는 테스트 파일 경로의 배열(예: ["test/rules/injury_test.gd"])');
  const projectDir=input.godot_project?input.godot_project.replace(/\\/g,'/').replace(/\/+$/,'')+'/':'';
  const required=tests.map(t=>{
   if(!input.scope.paths.includes(t))fail(`godot_tests의 ${t}가 scope.paths에 없음: 이 작업이 만드는 테스트만 적을 것`);
   const rel=t.startsWith(projectDir)?t.slice(projectDir.length):null;
   if(rel===null||!/^test\/.+\.gd$/.test(rel))fail(`godot_tests는 Godot 프로젝트의 test/ 아래 .gd 파일: ${t}`);
   return rel;
  });
  out.push(['node',`${TOOLS_DIR}/godot-check.mjs`,'all',...(input.godot_project?['--project',input.godot_project]:[]),...required.flatMap(r=>['--require',r])]);
 }
 if(input.kind==='ui-mockup'&&(!input.screenshot||input.no_visual_check!==undefined))
  fail('ui-mockup에는 상호작용을 검증하는 screenshot 필요');
 if(kind.verify==='screenshot'&&input.screenshot!==undefined){
  const shots=Array.isArray(input.screenshot)?input.screenshot:[input.screenshot];
  if(!shots.length||shots.some(s=>!s||typeof s!=='object'))fail('screenshot 설정 필요');
  const plans=shots.map(s=>screenshotCommand(s,input.task_id,repo));
  if(input.kind==='ui-mockup'&&!plans.some(p=>p.checksInteraction))
   fail('ui-mockup에는 click과 결과 expect_text, 또는 클릭 후 wait_for.text가 필요');
  out.push(...plans.map(p=>p.args));
 }
 return out;
}

function screenshotCommand(s,id,repo){
  const args=['node',`${TOOLS_DIR}/screenshot.mjs`];
  const target=['url','file','electron'].filter(k=>s[k]!==undefined);
  if(target.length!==1||!str(s[target[0]]))fail('screenshot에는 url, file, electron 중 하나만 적을 것');
  if(!str(s.selector))fail('screenshot.selector 필요');
  // 검사는 서버가 떠 있는 동안이 아니라 아무 때나 돌 수 있어야 한다. 서버 주소를 찍으려면 검사 도구가 직접 띄우고 끄게 serve를 적는다.
  if(s.serve!==undefined){
   if(!str(s.serve))fail('screenshot.serve는 서버를 띄우는 명령(예: "npm run dev")');
   if(!s.url)fail('screenshot.serve에는 url이 필요');
   args.push('--serve',s.serve);
  }else if(s.url&&/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?:[:/]|$)/.test(s.url))
   fail('screenshot.url이 로컬 서버인데 serve가 없음: 검사 도구가 서버를 띄우고 끄도록 서버 실행 명령을 serve에 적을 것');
  args.push(`--${target[0]}`,s[target[0]],'--selector',s.selector);
  if(s.expect_text!==undefined&&!str(s.expect_text))fail('screenshot.expect_text 문구 필요');
  if(s.expect_text)args.push('--expect-text',s.expect_text);
  if(s.ready_selector!==undefined){
   if(!str(s.ready_selector))fail('screenshot.ready_selector 선택자 필요');
   args.push('--ready-selector',s.ready_selector);
  }
  let steps=[];
  if(s.steps!==undefined){
   if(!str(s.steps)||path.isAbsolute(s.steps)||s.steps.includes(':')||s.steps.includes('\\')||
      path.posix.normalize(s.steps)!==s.steps||s.steps.startsWith('../')||!s.steps.endsWith('.json'))
    fail('screenshot.steps는 게임 저장소 기준 상대 JSON 경로');
   if(s.click!==undefined)fail('screenshot.steps에는 클릭을 JSON에 적을 것');
   steps=readSteps(path.join(repo,s.steps));
   args.push('--steps',s.steps);
  }
  for(const k of ['width','height'])if(s[k]!==undefined){
   if(s.electron||!Number.isSafeInteger(s[k])||s[k]<1)fail(`screenshot.${k}는 웹 전용 양의 정수`);
   args.push('--'+k,String(s[k]));
  }
  if(s.click!==undefined){
   const clicks=Array.isArray(s.click)?s.click:[s.click];
   if(!clicks.length||!clicks.every(str))fail('screenshot.click 선택자 필요');
   for(const selector of clicks)args.push('--click',selector);
  }
  if(s.layout!==undefined){
   if(!str(s.layout))fail('screenshot.layout 선택자 필요');
   args.push('--layout',s.layout);
  }
  if(s.baseline!==undefined){
   if(!str(s.baseline)||s.electron||!s.baseline.endsWith('.png'))fail('screenshot.baseline은 웹 전용 PNG');
   args.push('--baseline',s.baseline);
  }
  if(s.max_diff!==undefined){
   if(!s.baseline||!Number.isFinite(s.max_diff)||s.max_diff<0||s.max_diff>1)fail('screenshot.max_diff는 baseline과 함께 0~1');
   args.push('--max-diff',String(s.max_diff));
  }
  args.push('--name',s.name??id);
  const clickAt=steps.findIndex(step=>step.click);
  return {args,checksInteraction:(s.click!==undefined&&str(s.expect_text))||
   (clickAt>=0&&(str(s.expect_text)||steps.slice(clickAt+1).some(step=>step.wait_for?.text)))};
}

// 정적 검사: 작업과 상관없이 언제나 통과해야 하는 검사(타입 검사, 구조 검사). 수용 검사와 반대로 start 때 통과해야 한다.
// 작업 종류의 static에 적힌 이름만 조건이 맞을 때 자동으로 만든다. config는 그 검사의 설정 파일로, 검사 기준 파일이 된다
// (엄격도나 구조 규칙을 느슨하게 고쳐 통과시키는 길을 막는다).
const readJson=file=>{try{return JSON.parse(fs.readFileSync(file,'utf8'));}catch{return null;}};
export const AUTO_STATIC={
 gameCheck:{when:()=>true,command:['npm','--prefix','game','run','build'],
  config:['game/tsconfig.json','game/vite.config.ts','game/package.json']},
 typecheck:{when:repo=>typeof readJson(path.join(repo,'prototype','package.json'))?.scripts?.typecheck==='string',
  command:['npm','--prefix','prototype','run','typecheck'],config:['prototype/tsconfig.json']},
 structure:{when:repo=>fs.existsSync(path.join(repo,'design','structure.json')),
  command:['node',`${TOOLS_DIR}/check-structure.mjs`,'design/structure.json'],config:['design/structure.json']}
};

// 작업 파일의 static_commands·static_config·static_off와 자동 정적 검사를 합친다.
// static_commands가 없으면 자동 검사만, 있으면 적은 것 + 자동 검사, []이면 자동 검사를 끈다(static_off에 이유 필수).
export function staticPlan(input,kind,{repo=process.cwd()}={}){
 if(input.static_commands!==undefined&&!Array.isArray(input.static_commands))fail('static_commands는 배열');
 let own;
 try{own=(input.static_commands??[]).map(checkEntry);}catch(e){fail(`static_commands: ${e.message}`);}
 const off=Array.isArray(input.static_commands)&&!input.static_commands.length;
 if(off&&!str(input.static_off))fail('"static_commands": []로 자동 정적 검사를 끄려면 static_off에 이유를 적을 것(예: "템플릿을 아직 깔지 않은 저장소")');
 if(input.static_off!==undefined&&!off)fail('static_off는 "static_commands": []와 함께만 쓴다');
 if(input.static_config!==undefined&&(!Array.isArray(input.static_config)||!input.static_config.every(f=>str(f)&&!path.isAbsolute(f))))
  fail('static_config는 저장소 기준 상대 경로 배열');
 const auto=off?[]:(kind.static??[]).map(name=>{
  const a=AUTO_STATIC[name];
  if(!a)fail(`game-kinds.json의 알 수 없는 static: ${name}`);
  return a.when(repo)?a:null;
 }).filter(Boolean);
 const seen=new Set(),commands=[...own,...auto.map(a=>a.command)].filter(c=>{const d=displayCheck(c);return !seen.has(d)&&seen.add(d);});
 if(commands.length>10)fail('static_commands는 10개까지');
 const config=[...new Set([...(input.static_config??[]),...auto.flatMap(a=>a.config.filter(f=>fs.existsSync(path.join(repo,f))))])];
 return {commands,config,...(off?{off:input.static_off.trim()}:{})};
}

// 화면 검사 명령인지. 화면 증거(스크린샷 경로)도 이 검사들의 출력에서 모은다.
export const isVisualCheck=c=>/screenshot\.mjs|godot-(?:playtest|capture)\.mjs|godot-check\.mjs\S*\s+shot\b/.test(displayCheck(c));

// 화면을 바꾸는 작업은 화면 검사 없이 시작하지 못한다. 화면이 바뀌지 않으면(규칙 함수만 고침) no_visual_check에 이유를 적는다.
function visualRule(input,kind,commands){
 if(input.no_visual_check!==undefined){
  if(!kind.visual_check)fail(`no_visual_check는 화면 검사가 필요한 작업(web-prototype·godot-scene·ui-component)에만 쓴다: ${input.kind}`);
  if(!str(input.no_visual_check))fail('no_visual_check에는 화면을 띄우지 않아도 되는 이유를 적을 것');
 }
 if(!kind.visual_check||input.no_visual_check!==undefined)return;
 const has=kind.visual_check==='screenshot'?input.screenshot!==undefined:commands.some(isVisualCheck);
 if(!has)fail(kind.visual_check==='screenshot'
  ?`VISUAL_CHECK_REQUIRED: ${input.kind} 작업은 screenshot(작업이 새로 그리는 글자를 expect_text로)이 필요함. 화면이 바뀌지 않는 작업이면 no_visual_check에 이유를 적을 것`
  :`VISUAL_CHECK_REQUIRED: ${input.kind} 작업은 acceptance_commands에 화면 검사(node ${TOOLS_DIR}/godot-capture.mjs CONFIG.json 또는 node ${TOOLS_DIR}/godot-check.mjs shot)가 필요함. 화면이 바뀌지 않는 작업이면 no_visual_check에 이유를 적을 것`);
}

// 검사 기준 파일. 작업 범위 밖에 있어야 하고 verify에서 바뀌지 않았어야 한다. extra는 정적 검사의 설정 파일.
export function criteriaFiles(input,kind,extra=[],repo){
 let spec=input.runtime_parity;
 const vectors=input.simulation?.vectors;
 if(repo&&vectors){
  const file=protectedFile(repo,vectors);
  const nested=JSON.parse(fs.readFileSync(path.join(repo,file),'utf8'))?.runtime_parity;
  if(nested!==undefined){
   if(spec!==undefined)fail('DUPLICATE_RUNTIME_PARITY');
   spec=nested;
  }
 }
 const parity=spec===undefined?[]:parityPaths(spec);
 if(repo&&parity.length){
  const [reference,candidate]=parity;
  const key=file=>{
   const absolute=path.resolve(repo,file);
   return process.platform==='win32'?absolute.toLowerCase():absolute;
  };
  const outputs=[...input.scope.paths,...(input.allow_out_of_scope??[])];
  if(outputs.some(f=>key(f)===key(reference))||key(candidate)===key(reference)||
     vectors&&[reference,candidate].some(f=>key(f)===key(vectors)))fail('RUNTIME_PARITY_SCOPE_CONFLICT');
  for(const f of parity)if(fs.existsSync(path.join(repo,f)))protectedFile(repo,f);
 }
 const files=[...parity.filter((f,i)=>i===0||!input.scope.paths.includes(f)),...(input.dotnet?.regression??[]),input.schema,input.simulation?.vectors,input.assets_manifest,...pipelineReferences(input.asset_pipeline),...extra];
 if(kind.verify==='screenshot')for(const shot of [input.screenshot].flat())files.push(shot?.baseline,shot?.steps);
 if(kind.verify==='dialogue')files.push(input.glossary??'design/glossary.md');
 return [...new Set(files.filter(Boolean))];
}

// baselineWarning: red-first 경고는 시작 전(plan·start)에만 뜻이 있다. check·verify는 끈다.
export function plan(input,{repo=process.cwd(),root=STUDIO_ROOT,warn=()=>{},baselineWarning=true,host=resolveHost().host}={}){
 const table=loadKinds(root);
 if(!input||typeof input!=='object')fail('작업 파일이 객체가 아님');
 let kind=table.kinds[input.kind];
 if(['shader','vfx','motion'].includes(input.kind)&&input.target!==undefined){
  if(!['web','godot'].includes(input.target))fail('효과 target은 web 또는 godot');
  if(input.target==='web')kind={...kind,production:true,static:['gameCheck','structure'],verify:'screenshot',visual_check:'screenshot'};
 }
 if(!kind)fail(`알 수 없는 kind: ${input.kind} (가능: ${Object.keys(table.kinds).join(', ')})`);
 if(!TASK_ID.test(input.task_id??''))fail('task_id는 영문·숫자·_-로 80자 이내');
 if(!str(input.objective))fail('objective 필요');
 if(!Array.isArray(input.scope?.paths)||!input.scope.paths.length)fail('scope.paths 필요');
 if([...input.scope.paths,...(Array.isArray(input.allow_out_of_scope)?input.allow_out_of_scope:[])].some(f=>typeof f!=='string'||/[*?\[\]]/.test(f)))fail('INVALID_SCOPE: scope.paths requires exact file names');
 if(!Array.isArray(input.success_criteria)||!input.success_criteria.length)fail('success_criteria 필요');
 const noId=input.success_criteria.find(c=>!/^AC\d+:/.test(c));
 if(noId)fail(`수용 기준은 "AC1: ..."처럼 ID로 시작해야 함: ${noId}`);
 for(const k of kind.require??[])if(!str(input[k]))fail(`${input.kind} 작업에는 ${k}가 필요함`);
 // 글을 새로 쓰지 않는 작업(이미 있는 대사를 변환만 하는 등)은 writer: "none"으로 작가 brief를 뺀다.
 // 작업 유형(lib/change-report.mjs): 이 작업이 들일 수 있는 변경의 종류. 지금은 verify가 알려 주는 데만 쓰고, 없으면 PATCH로 본다.
 if(!validChangeProfile(input.change_profile))fail(`change_profile은 ${CHANGE_PROFILES.join(', ')} 중 하나`);
 const limit=input.check_timeout_minutes;
 if(limit!==undefined&&(!Number.isInteger(limit)||limit<CHECK_TIMEOUT_MINUTES.min||limit>CHECK_TIMEOUT_MINUTES.max))
  fail(`check_timeout_minutes는 ${CHECK_TIMEOUT_MINUTES.min}~${CHECK_TIMEOUT_MINUTES.max}의 정수(검사 하나의 시간 제한, 기본 ${CHECK_TIMEOUT_MINUTES.default}분)`);
 if(input.writer!==undefined&&input.writer!=='none')fail('작업 파일의 writer는 "none"만 쓸 수 있음(작가를 부르지 않는 글 작업)');
 // after: 이 작업보다 먼저 끝나 커밋돼 있어야 하는 작업. wave.mjs가 웨이브를 나눌 때 읽고, 한 작업씩 할 때는 순서를 알려 주는 기록일 뿐이다.
 const after=input.after;
 if(after!==undefined&&(!Array.isArray(after)||!after.every(a=>typeof a==='string'&&TASK_ID.test(a))||after.includes(input.task_id)||new Set(after).size!==after.length))
  fail('after는 먼저 끝나야 하는 다른 작업의 task_id 배열(예: ["M1-T1-merc-data"])');
 // 작가(Gemini Argon)는 리드와 다른 모델일 때만 따로 부른다. 리드가 Google 계열이면 리드가 직접 쓴다.
 const execution=executionPlan(input,repo);
 const leadWrites=!!kind.writer&&input.writer!=='none'&&(execution!==undefined||hostFamily(host)==='google');
 const writer=input.writer==='none'||leadWrites?null:kind.writer;
 let pipeline=[];
 if(input.asset_pipeline!==undefined){
  if(!kind.pipeline){
   const ok=Object.entries(table.kinds).filter(([,k])=>k.pipeline).map(([n])=>n);
   fail(`asset_pipeline은 ${ok.join('·')} 작업에만 쓸 수 있음: ${input.kind}`);
  }
  pipeline=pipelineDirectives(input.asset_pipeline,{classes:kind.pipeline.output_classes,repo,scope:input.scope.paths,edit:kind.pipeline.edit===true});
  // asset-pipeline(PR 43 이후)의 PIXEL_STATIC은 32색 양자화 뒤 Pixel Gate를 돈다. 그런데 규격 검사와 Pixel Gate는 크기·알파·용량·색 수만 봐서
  // 캐릭터가 아닌 색 덩어리도 통과한다(마일스톤 3 실측). 매니페스트 크기는 생성 크기로 넘기지 않는다(assets.mjs prepareBrief).
  if(input.asset_pipeline.output_class==='PIXEL_STATIC')
   warn('PIXEL_STATIC 후보는 규격 OK·Pixel Gate PASS여도 엉터리 그림일 수 있음: 실패 원본은 진단 전용. 사용자 시각 검토와 Pixel64 마스터·해당 투명본 승인 근거 필요. --from 금지');
 }else if(kind.pipeline?.required)fail(`${input.kind} 작업은 asset_pipeline이 필요함: Claude는 ${kind.pipeline.output_classes.includes('SFX')?'소리를 합성':'그림을 그릴'} 수 없어 asset-pipeline MCP로만 만든다`);
 // 검사 기준 파일을 작업 범위에 넣으면 기준을 느슨하게 고쳐 통과시킬 수 있다. 새 인물·새 규격은 사용자와 상의해 따로 고친다.
 const st=staticPlan(input,kind,{repo});
 if(execution&&kind.pipeline&&!Object.values(execution.evidence).some(types=>types.includes('human')))fail('HUMAN_EVIDENCE_REQUIRED: 애셋 채택은 사용자 확인 필요');
 const criteria=criteriaFiles(input,kind,st.config,repo);
 if(input.review_context!==undefined){
  validateReviewContext(repo,input.review_context,[...input.scope.paths,...(input.allow_out_of_scope??[])]);
  for(const name of input.review_context)if(!criteria.includes(name))criteria.push(name);
 }
 const shared=sharedPlan(repo,input);
 if(shared)for(const file of shared.criteria)if(!criteria.includes(file))criteria.push(file);
 if(execution?.sources){
  for(const source of execution.sources)for(const name of source.criteria??[])if(!criteria.includes(name))criteria.push(name);
  for(const source of execution.sources.filter(s=>s.path)){
   if(!criteria.includes(source.path))criteria.push(source.path);
   if(source.status==='verified'&&!sections(fs.readFileSync(path.join(repo,source.path),'utf8')).some(s=>s.title===source.section))fail('SOT_SECTION_MISSING: '+source.path);
  }
 }
 if(execution?.parallel_write)criteria.push(...execution.parallel_write.interface_files);
 if(execution?.experiment){
  const cardFile=path.join(repo,execution.experiment);
  const card=JSON.parse(fs.readFileSync(cardFile,'utf8'));
  const issues=lintExperiment(card,{repo,file:cardFile,warn});
  if(issues.length)fail('INVALID_EXPERIMENT_CARD: '+issues.join(' ; '));
  if(card.verdict)fail('EXPERIMENT_CARD_CLOSED');
  if([...input.scope.paths,...(input.allow_out_of_scope??[])].some(f=>!card.scope.paths.includes(f)))fail('EXPERIMENT_SCOPE_CONFLICT');
  criteria.push(execution.experiment,...Object.keys(card.sot_anchor).map(f=>protectedFile(repo,f)),...(card.invariants??[]).filter(f=>fs.existsSync(path.join(repo,f))).map(f=>protectedFile(repo,f)));
  execution.experiment_measures=card.measures.map(({id,type})=>({id,type}));
 }
 if(execution&&fs.existsSync(path.join(repo,policyFile)))criteria.push(policyFile);
 const inScope=criteria.filter(f=>[...input.scope.paths,...(execution?(input.allow_out_of_scope??[]):[])].includes(f));
 if(inScope.length)fail(`검사 기준 파일(${inScope.join(', ')})이 scope.paths에 있음: 기준은 범위 밖에 두고 바꾸지 않은 채 작업할 것`);

 const role=input.role===undefined?kind.role:input.role;
 const picked=input.context_sections??{};
 if(typeof picked!=='object'||Array.isArray(picked)||!Object.values(picked).every(v=>Array.isArray(v)&&v.length&&v.every(str)))
  fail('context_sections는 {"문서 경로": ["섹션 제목", ...]} 형식');
 for(const d of Object.keys(picked))if(!fs.existsSync(path.join(repo,d)))fail(`context_sections의 문서가 없음: ${d}`);
 // 섹션을 고른 문서는 context_docs에 없어도 읽을 문서로 넣는다.
 const docs=[...new Set([...(input.context_docs??table.context_docs),...Object.keys(picked)])].filter(d=>{
  const ok=fs.existsSync(path.join(repo,d));
  if(!ok)warn(`단일 원본 문서 없음(건너뜀): ${d}`);
  return ok;
 });
 const reading=docs.length?docDirectives(docs,picked,{repo,warn}):[];
 const rules=[...(kind.rules??[]),...(role?roleDirectives(role,root):[]),...pipeline,...(input.rules??[]),
  ...(leadWrites?['You are the writer for this task: write directly in the lead session. Use only names and terms from the glossary and world docs; list any new proper noun for the user to approve.']:[])];

 const auto=autoAcceptance(input,kind,{repo});
 // red-first: start는 손대기 전 트리에서 수용 검사가 모두 통과하면 거절한다(맞는 결과와 엉터리 결과를 가르지 못하는 검사).
 // 이미 있는 파일을 형식 검사만으로 고치는 작업은 처음부터 통과하므로 미리 알린다.
 if(baselineWarning&&auto.length&&!input.acceptance_commands?.length&&input.baseline_green===undefined){
  const checked=(kind.verify==='schema'&&!input.expect)||kind.verify==='dialogue'?jsonFiles(input):kind.verify==='assets'?assetFiles(input):[];
  const existing=checked.filter(f=>fs.existsSync(path.join(repo,f)));
  if(existing.length)warn(`이미 있는 파일(${existing.join(', ')})은 형식 검사가 처음부터 통과해 start가 ACCEPTANCE_ALREADY_GREEN으로 거절할 수 있음: `
   +(kind.verify==='schema'?'expect에 바뀔 값을 적거나 ':'')+'바뀐 내용을 확인하는 검사를 acceptance_commands에 넣을 것');
 }
 // Godot의 자동 검사(godot-check all)는 이미 통과하는 트리에 새 테스트를 더하는 작업에서 손대기 전에도 통과한다(마일스톤 5 실측).
 if(baselineWarning&&kind.verify==='godot'&&!input.godot_tests?.length&&!input.acceptance_commands?.length&&input.baseline_green===undefined)
  warn('godot-check all은 손대기 전 트리에서도 통과하기 쉬워 start가 ACCEPTANCE_ALREADY_GREEN으로 거절할 수 있음: 이 작업이 만드는 테스트 파일을 godot_tests에 적을 것(파일이 생겨야 통과한다)');
 if(input.godot_tests!==undefined&&kind.verify!=='godot')fail(`godot_tests는 godot-code·godot-scene 작업에만 쓸 수 있음: ${input.kind}`);
 // 직접 적은 검사는 문자열이나 인자 배열. 같은 검사는 표시 문자열로 가려 한 번만 돈다.
 if(input.acceptance_commands!==undefined&&!Array.isArray(input.acceptance_commands))fail('acceptance_commands는 배열');
 let own;
 try{own=(input.acceptance_commands??[]).map(checkEntry);}catch(e){fail(`acceptance_commands: ${e.message}`);}
 const seen=new Set(),commands=[...own,...auto].filter(c=>{const d=displayCheck(c);return !seen.has(d)&&seen.add(d);});
 if(commands.length>10)fail('acceptance_commands는 10개까지');
 if(!commands.length)warn('수용 명령이 없음: verify가 기계적으로 확인할 것이 없다. 가능하면 schema·assets_manifest·screenshot이나 테스트 명령을 적을 것');
 // 정적 검사는 시작 전에 통과해야 하고 수용 검사는 실패해야 하므로, 같은 검사가 양쪽에 있으면 start를 통과할 수 없다.
 const staticNames=new Set(st.commands.map(displayCheck)),both=commands.map(displayCheck).filter(c=>staticNames.has(c));
 if(both.length)fail(`같은 검사가 정적 검사와 수용 검사에 모두 있음: ${both.join(' ; ')} (언제나 통과해야 하면 static_commands에만, 작업이 바꾸는 것을 확인하면 acceptance_commands에만)`);
 visualRule(input,kind,commands);

 // acceptance_map은 검사를 표시 문자열로 가리킨다(배열로 적은 검사는 배열 그대로 적어도 된다). "@auto"는 자동으로 만든 수용 명령 전부다.
 let map;
 if(input.acceptance_map){
  const names=commands.map(displayCheck);
  map=Object.fromEntries(Object.entries(input.acceptance_map).map(([ac,cmds])=>[ac,[...new Set(cmds.flatMap(c=>c==='@auto'?auto.map(displayCheck):[displayCheck(c)]))]]));
  for(const [ac,cmds] of Object.entries(map)){
   if(!input.success_criteria.some(c=>c.startsWith(ac+':')))fail(`acceptance_map의 ${ac}가 success_criteria에 없음`);
   const unknown=cmds.find(c=>!names.includes(c));
   if(unknown)fail(`acceptance_map의 명령이 acceptance_commands에 없음: ${unknown}`);
   if(!cmds.length)fail(`acceptance_map의 ${ac}에 명령이 없음("@auto"인데 자동 수용 명령이 만들어지지 않음)`);
  }
 }

 // 글은 선택된 작가 모델이 쓴다. consult.mjs write에 바로 넘길 수 있는 brief를 함께 만든다.
 // 수용 기준도 넘긴다. 마일스톤 1 실측에서 brief에 기준이 없어 작가가 "accept and refuse choices"를 못 보고 거절 분기 없는 대사를 썼다.
 let write;
 if(writer){
  const json=kind.verify==='dialogue';
  write={task:input.objective,
   ...(input.team?.gemini_backend?{gemini_backend:input.team.gemini_backend}:{}),
   ...(input.team?.models?.gemini?{gemini_model:input.team.models.gemini}:{}),
   success_criteria:input.success_criteria,kind:input.kind,language:input.language??'ko',format:json?'json':'markdown',
   ...(json?{structure:`Follow the JSON schema at ${input.schema} exactly; characters must be glossary IDs.`}:{}),
   ...(role?{style:roleDirectives(role,root).join(' ')}:{}),
   context_docs:docs,...(Object.keys(picked).length?{context_sections:picked}:{})};
 }
 // 예전 표기(owner: claude)는 리드를 뜻한다.
 const planned={...(input.design_context?{design_context:input.design_context}:{}),...(shared?{shared}:{}),...(input.wave_role?{wave_role:input.wave_role}:{}),task_id:input.task_id,kind:input.kind,...(execution?{execution,...(execution.mode==='STUDIO'?{team:planTeam(input,role,r=>roleDirectives(r,root))}:{})}:{team:planTeam(input,role,r=>roleDirectives(r,root))}),owner:!kind.owner||kind.owner==='claude'?'lead':kind.owner,...(writer?{writer}:{}),...(leadWrites?{lead_writes:true}:{}),host,objective:input.objective,
  ...(input.review_context?{review_context:input.review_context}:{}),
  scope:input.scope.paths,allow_out_of_scope:input.allow_out_of_scope??[],success_criteria:input.success_criteria,criteria_files:criteria,
  reading,rules,static_commands:st.commands,...(st.off?{static_off:st.off}:{}),acceptance_commands:commands,...(map?{acceptance_map:map}:{}),
  ...(input.change_profile?{change_profile:input.change_profile}:{}),...(after?.length?{after}:{}),...(limit!==undefined?{check_timeout_minutes:limit}:{}),...(str(input.no_visual_check)?{no_visual_check:input.no_visual_check.trim()}:{}),...(write?{write_brief:write}:{})};
 if(execution){
  planned.authorities=authorities(planned);
  planned.unclassified=unclassified(planned);
  if(planned.unclassified.length)warn('증거 유형 또는 수용 검사 연결 필요: '+planned.unclassified.join(', '));
 }
 return planned;
}

// ── 작업 전후 비교 ──
function gitOut(repo,args){
 const r=spawnSync('git',['-C',repo,...args],{encoding:'utf8',maxBuffer:64*1024*1024,windowsHide:true});
 if(r.status!==0)fail(`git ${args.join(' ')} 실패: ${String(r.stderr).trim()}`);
 return r.stdout;
}
// 작업 트리에서 HEAD와 다른 경로(수정·추가·삭제·추적되지 않은 파일). -z로 받아 한글 이름도 그대로 쓴다.
export function dirtyPaths(repo,{git=gitOut}={}){
 const parts=git(repo,['status','--porcelain=v1','--no-renames','-uall','-z']).split('\0').filter(Boolean),out=[];
 for(let i=0;i<parts.length;i++){
  const entry=parts[i];
  out.push(entry.slice(3));
  // 이름 바꾸기·복사는 다음 토큰이 원래 이름이다.
  if(/^R/.test(entry))out.push(parts[++i]);else if(/^C/.test(entry))i++;
 }
 return out;
}
// Godot이 파일 곁에 만드는 .uid(스크립트·대사·리소스)와 .import(애셋)는 원래 파일이 범위 안이면 같이 범위로 본다.
export function inScope(file,allowed){
 return allowed.includes(file)||(/\.(uid|import)$/.test(file)&&allowed.includes(file.replace(/\.(uid|import)$/,'')));
}
export function hashFiles(repo,paths){
 return Object.fromEntries(paths.map(p=>{
  let file=repo;
  const parts=p.split(/[\\/]/);
  for(const part of parts.slice(0,-1)){
   file=path.join(file,part);
   if(!fs.lstatSync(file,{throwIfNoEntry:false})?.isDirectory())return [p,null];
  }
  file=path.join(file,parts.at(-1));
  const stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat||stat.isDirectory())return [p,null];
  if(stat.isSymbolicLink())return [p,crypto.createHash('sha256').update(fs.readlinkSync(file,{encoding:'buffer'})).digest('hex')];
  return [p,crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')];
 }));
}
const head=(repo,git)=>git(repo,['rev-parse','HEAD']).trim();

// Optimistic concurrency keeps slow checks outside the lock. The snapshot
// belongs to this read only; no revision field or migration of older files.
const snapshots=new WeakMap();
function readSnapshot(file){
 const bytes=fs.readFileSync(file,'utf8');
 let state;
 try{state=JSON.parse(bytes);}catch{fail('TASK_STATE_INVALID: '+file+' — 원본을 보존하고 task-history에서 이전 기록을 확인하세요.');}
 snapshots.set(state,bytes);
 return state;
}
export function readState(taskId,env=process.env,repo){
 const file=stateFile(taskId,env,repo);
 return fs.existsSync(file)?readSnapshot(file):null;
}
// A CLI selection always names a project, even when the ID has no duplicates.
export function projectTask(taskId,env,repo){
 const state=readState(taskId,env,repo);
 if(!state)fail('작업 기록 없음: '+taskId+' (게임 루트에서 실행하거나 --repo 지정)');
 const key=ownerKey(repo);
 if(!state.repo||state.task_id!==taskId||ownerKey(state.repo)!==key||state.project_key&&state.project_key!==key)
  fail('TASK_PROJECT_MISMATCH: '+taskId);
 return state;
}
export function writeState(state,env=process.env,{integration=false,create=false,previous=state}={}){
 const file=stateFile(state.task_id,env,state.repo);
 fs.mkdirSync(path.dirname(file),{recursive:true});
 let unlock;
 try{unlock=processLock(file+'.lock');}
 catch(e){if(e.code==='EEXIST')fail('TASK_STATE_BUSY: '+state.task_id);throw e;}
 try{
  checkSession(state,homeDir(env),env,{integration});
  if(create?fs.existsSync(file):!snapshots.has(previous)||!fs.existsSync(file)||fs.readFileSync(file,'utf8')!==snapshots.get(previous))
   fail('TASK_STATE_CHANGED: '+state.task_id+' — 현재 상태와 보류 사유를 확인한 뒤 재시도하세요.');
  const bytes=JSON.stringify(state,null,2)+'\n',tmp=file+'.'+crypto.randomUUID()+'.tmp';
  fs.writeFileSync(tmp,bytes,{flag:'wx',mode:0o600});
  try{fs.renameSync(tmp,file);}finally{fs.rmSync(tmp,{force:true});}
  snapshots.set(state,bytes);
  return file;
 }finally{unlock();}
}

function archive(state,env){
 const file=path.join(homeDir(env),'task-history',state.task_id,contractHash(state)+'.json');
 fs.mkdirSync(path.dirname(file),{recursive:true});
 try{fs.writeFileSync(file,JSON.stringify(state,null,2)+'\n',{flag:'wx'});}catch(e){if(e.code!=='EEXIST')throw e;}
}

// Shared by real starts and isolated registration checks.
export function baselineChecks({repo,input,p,env,checks=runChecks,git=gitOut,dirty=[],dirtyBefore={},criteriaBefore,warn=()=>{}}){
 const list=xs=>xs.slice(0,5).join(", ");
 const staticBase=checks(repo,p.static_commands,checkOptions(p,env,'static'));
 const tail=r=>r.output_tail.split('\n').slice(-5).join('\n    ');
 const staticBad=staticBase.filter(broken);
 if(staticBad.length)fail(`STATIC_BROKEN: 정적 검사를 돌릴 수 없음(exit 0·1이 아님). 인자·경로·도구를 고칠 것\n${staticBad.map(r=>`  [exit ${r.exit_code}] ${r.command}\n    ${tail(r)}`).join('\n')}`);
 const staticRed=staticBase.filter(r=>!passed(r));
 if(staticRed.length)fail(`STATIC_BASELINE_FAILING: 정적 검사가 손대기 전에 실패함. 원래 있던 위반을 먼저 고치는 작업을 따로 하거나, 검사 대상을 통과하는 폴더로 좁힐 것\n${staticRed.map(r=>`  ${r.command}\n    ${tail(r)}`).join('\n')}`);
 // --fix 같은 자동 수정 명령은 검사가 아니다. 돌리기 전후의 작업 트리가 달라졌으면 거절한다.
 if(p.static_commands.length){
  const after=dirtyPaths(repo,{git}),afterHash=hashFiles(repo,after);
  const touched=[...new Set([...after,...dirty])].filter(f=>(dirtyBefore[f]??undefined)!==(afterHash[f]??undefined));
  if(touched.length)fail(`STATIC_DIRTY: 정적 검사가 파일을 바꿈(${list(touched)}). 자동 수정(--fix 등)이 아니라 확인만 하는 명령을 적을 것`);
 }
 const baseline=checks(repo,p.acceptance_commands,checkOptions(p,env,'acceptance'));
 // 돌릴 수 없는 검사(exit 2 등)는 작업 결과와 상관없이 실패하므로 red가 아니다. 작업 전에 고칠 것.
 const bad=baseline.filter(broken);
 if(bad.length)fail(`ACCEPTANCE_BROKEN: 수용 검사를 돌릴 수 없음(exit 0·1이 아님). 인자·경로·도구를 고칠 것\n${bad.map(r=>`  [exit ${r.exit_code}] ${r.command}\n    ${r.output_tail.split('\n').slice(-3).join('\n    ')}`).join('\n')}`);
 const red=baseline.filter(r=>!passed(r)).map(r=>r.command);
 if(p.acceptance_commands.length&&!red.length){
  if(!str(input.baseline_green))throw Object.assign(Error('ACCEPTANCE_ALREADY_GREEN: 수용 검사가 손대기 전에 모두 통과함. 바뀔 내용을 확인하는 검사(expect, 테스트, Godot은 새 테스트 파일을 적은 godot_tests)를 넣거나, 처음부터 통과하는 게 맞으면(리팩터 등) baseline_green에 이유를 적을 것'),{baseline});
  warn(`수용 검사가 처음부터 통과함(baseline_green: ${input.baseline_green}). verify는 검사 기준 파일 불변과 범위만 본다`);
 }
 if(criteriaBefore&&contractHash(criteriaBefore)!==contractHash(hashFiles(repo,p.criteria_files)))fail('PLAN_CHANGED: 기준선 검사 중 검사 기준 파일 변경');
 const green=baseline.filter(passed).map(r=>r.command);
 if(red.length&&green.length)warn(`처음부터 통과하는 검사 ${green.length}개는 작업 결과를 가르지 못함: ${green.join(' ; ')}`);
 return {staticBase,baseline,red,green};
}

function contractDirector(model,host,env){
 assertLocalDirector(model,host,env);
 return assertDirector(model,host);
}

// start: red-first와 작업 전 기록. 손대기 전 트리에서 수용 검사를 돌려 적어도 하나는 실패해야 한다.
// 모두 통과하면 그 검사는 맞는 결과와 엉터리 결과를 가르지 못하므로 거절한다(baseline_green에 이유를 적으면 예외).
export function start(input,{repo=process.cwd(),root=STUDIO_ROOT,warn=()=>{},restart=false,campaign,approvedPlan,workerBase,env=process.env,checks=runChecks,git=gitOut,host=resolveHost({env}).host}={}){
 const board=campaign?.session?null:guardIndependent(repo,homeDir(env),git,contractHash,{env,input,host});
 if(board){
  if(campaign)fail('ACTIVE_WAVE_BOARD');
  workerBase=board.base;
 }
 const model=hostModel(host,env);
 const p=plan(input,{repo,root,warn,host});
 if(approvedPlan&&planContract(p)!==approvedPlan)fail("CAMPAIGN_PLAN_CHANGED");
 if(p.execution){
  const lead=contractDirector(model,host,env);
  if(p.execution.hybrid&&p.execution.review==='cross_family'&&!lead.family)fail('REVIEW_AUTHOR_UNVERIFIED: HFGS_HOST_MODEL에 실제 작성 모델 필요');
  if(p.unclassified.length)fail('UNCLASSIFIED_CRITERIA: '+p.unclassified.join(', '));
 }else assertDirector(model,host);
 const old=readState(p.task_id,env,repo);
 if(old?.campaign?.session)throw Error('SESSION_RESTART_FORBIDDEN');
 if(old?.contract)assertContract(old,input,p);
 if(p.execution?.hybrid?.calls&&!campaign&&!old?.campaign&&!input.execution.budget)fail('HYBRID_BUDGET_APPROVAL_REQUIRED: execution.budget.calls 또는 승인된 캠페인 필요');
 if(old?.contract&&!p.execution)fail('PLAN_CHANGED: 실행 계약 제거 불가');
 if(old?.held&&!restart)fail(`보류한 작업(${old.held.reason}, ${old.held.at}): 이어서 하려면 task.mjs resume`);
 if(old&&!old.verify?.ok&&!restart)fail(`이미 시작한 작업: ${stateFile(p.task_id,env,repo)}. 이어서 하려면 check·verify를, 처음부터 다시 하려면 --restart`);
 if(old?.verify?.ok&&old.contract&&!restart)fail('이미 검증한 작업: task.mjs finish로 완료 조건을 확인하세요.');
 if(old?.verify?.ok&&!restart)fail(`이미 끝난 작업(verify 통과): ${stateFile(p.task_id,env,repo)}. 다시 열려면 --restart`);
 const initial=verificationSnapshot(repo,{},git);
 if(p.review_context){
  const tracked=new Set(git(repo,['ls-files','-z','--',...p.review_context.map(f=>':(literal)'+f)]).split('\0'));
  if(p.review_context.some(f=>!tracked.has(f)||initial.paths.includes(f)))fail('REVIEW_CONTEXT_NOT_CLEAN');
 }
 if(old?.contract&&restart)assertLocalExcludes(old,initial.local_excludes_sha256,repo,git,initial.untracked);
 if(workerBase&&(initial?.head!==workerBase||initial.branch!==null))fail('WORKER_BASE_CHANGED');
 if(workerBase&&initial.dirty)fail('WORKER_DIRTY_BEFORE_START');
 const dirty=initial?.paths??dirtyPaths(repo,{git});
 const list=xs=>`${xs.slice(0,5).join(', ')}${xs.length>5?' ...':''}`;
 // 리뷰는 시작 커밋과 diff를 보므로, 범위 밖의 커밋 안 된 변경(준비 단계 애드온 등)이 리뷰 대상에 섞인다.
 const foreign=dirty.filter(f=>!inScope(f,[...p.scope,...p.allow_out_of_scope]));
 if(foreign.length)warn(`범위 밖의 커밋 안 된 변경 ${foreign.length}개가 있음: 리뷰 diff에 섞이니 이 작업과 무관하면 먼저 커밋할 것 (${list(foreign)})`);
 else if(dirty.length)warn(`작업 전에 바뀐 파일 ${dirty.length}개가 있음(내용을 기록해 두고 verify에서 더 바뀌었는지만 봄): ${list(dirty)}`);
 const dirtyBefore=hashFiles(repo,dirty);
 let structureBefore=null;
 if(p.execution&&(p.change_profile??'PATCH')==='PATCH'){
  try{structureBefore=changeReport(repo,{changed:dirty,profile:p.change_profile,base:initial.head,git});}
  catch(e){structureBefore={error:String(e.message)};}
 }
 const usesTools=[...p.static_commands,...p.acceptance_commands].some(c=>slashPath(displayCheck(c)).includes(TOOLS_DIR+'/'));
 const tools_sha256=usesTools?toolDigest(repo):undefined;
 const criteriaBefore=hashFiles(repo,p.criteria_files);
 if(old?.contract&&restart&&(old.head!==initial.head||contractHash(old.dirty_before)!==contractHash(dirtyBefore)||contractHash(old.criteria_before)!==contractHash(criteriaBefore)))
  fail('PLAN_CHANGED: v1 재시작은 기존 기준선과 파일 상태를 복원한 뒤 가능. 새 기준이 필요하면 사유를 기록하고 새 task_id로 시작');
 // 정적 검사는 수용 검사보다 먼저, 손대기 전 트리에서 모두 통과해야 한다. 원래 있던 위반을 눈감아 주는 기준선은 두지 않는다.
 const {staticBase,baseline,red,green}=baselineChecks({repo,input,p,env,checks,git,dirty,dirtyBefore,criteriaBefore,warn});
 // host: 누가 리드였는지. 리뷰가 작성자 계열을 여기서 읽는다.
 const binding=old?.campaign??campaign;
 const final=workerBase?worktreeStatus(repo,git):null;
 if(workerBase&&(final.head!==workerBase||final.branch!==null))fail('WORKER_BASE_CHANGED');
 if(final?.dirty)fail('WORKER_DIRTY_BEFORE_START');
 assertTools(repo,tools_sha256);
 const state={...(tools_sha256?{tools_sha256}:{}),review_receipts:1,project_key:ownerKey(repo),...(!p.execution?{baseline_contract:{input_sha256:contractHash(input),plan_sha256:planContract(p)}}:{}),...(board?{board}:{}),...(binding?{campaign:binding}:{}),
  ...(binding?.completionPolicy?{phase_started_at:old?.phase_started_at??old?.started_at??new Date().toISOString()}:{}),task_id:p.task_id,kind:p.kind,host:p.host,host_model:p.execution?(model||'unknown'):model,repo:path.resolve(repo),started_at:new Date().toISOString(),head:final?.head??head(repo,git),
  baseline:{red,green,results:baseline,...(str(input.baseline_green)?{green_reason:input.baseline_green}:{})},
  local_excludes_version:2,local_excludes_sha256:initial.local_excludes_sha256,
  static_baseline:staticBase,dirty_before:p.execution?dirtyBefore:hashFiles(repo,dirty),criteria_before:criteriaBefore??hashFiles(repo,p.criteria_files),plan:p,
  ...(p.execution?{contract:{input_sha256:contractHash(input),plan_sha256:planContract(p)},...(structureBefore?{structure_before:structureBefore}:{}),...(p.execution.budget?{budget_epoch:old?.budget_epoch??old?.started_at??new Date().toISOString()}:{} )}:{})};
 if(p.shared?.outputs.length){
  if(dirty.length||dirtyPaths(repo,{git}).length)fail('SHARED_OUTPUT_DIRTY');
  for(const {output} of p.shared.outputs){
   if(fs.existsSync(path.join(repo,output))&&!git(repo,['--literal-pathspecs','ls-files','--',output]).trim())
    fail('SHARED_OUTPUT_UNTRACKED: '+output);
  }
  assemble(repo,p.shared,dirty);
 }
 if(old)archive(old,env);
 return {plan:p,state,file:writeState(state,env,{create:!old,previous:old})};
}

// hold: 막힌 작업(외부 도구 고장, 사용자 결정 대기)을 내려놓는다. 시작 기록에 보류 이유를 남기고, 범위 안 변경은 건드리지 않는다.
// 보류한 작업은 verify를 거절하고 resume으로 원래 기준선을 이어 쓴다.
export function hold(input,{reason,env=process.env,repo}={}){
 if(!str(reason))fail('hold에는 --reason "이유"가 필요함');
 const state=readState(input?.task_id,env,repo);
 if(!state)fail(`시작 기록이 없음: ${stateFile(input?.task_id,env,repo)} (시작하지 않은 작업은 보류할 것이 없다)`);
 if(state.verify?.ok&&!state.contract)fail('이미 verify를 통과한 작업이라 보류할 수 없음');
 if(state.held)archive(state,env);
 state.held={at:new Date().toISOString(),reason:reason.trim()};
 return {state,file:writeState(state,env)};
}

function assertTaskDirector(state,env){
 const currentModel=hostModel(state.host,env);
 if(state.contract){
  const lead=contractDirector(currentModel,state.host,env);
  if(state.host_model!=='unknown'&&lead.base!==contractDirector(state.host_model,state.host,env).base)fail('DIRECTOR_CHANGED: 시작한 총괄 모델과 다름');
 }else{
  const lead=assertDirector(currentModel,state.host);
  if(lead.base!==assertDirector(state.host_model,state.host).base)fail('DIRECTOR_CHANGED: 시작한 총괄 모델과 다름');
 }
}

export function resume(input,{env=process.env,repo=process.cwd(),root=STUDIO_ROOT,host=resolveHost({env}).host}={}){
 const state=readState(input?.task_id,env,repo);
 if(!state?.held)fail('TASK_NOT_HELD');
 if(state.repo!==path.resolve(repo))fail('TASK_REPO_CHANGED');
 checkSession(state,homeDir(env),env,{working:true});
 if(state.host!==host)fail('DIRECTOR_CHANGED');
 assertTaskDirector(state,env);
 assertContract(state,input);
 const p=plan(input,{repo,root,host,baselineWarning:false});
 assertContract(state,input,p);
 assertTools(repo,state.tools_sha256);
 if(contractHash(hashFiles(repo,p.criteria_files))!==contractHash(state.criteria_before))
  fail('PLAN_CHANGED: 검사 기준 파일 변경');
 archive(state,env);
 state.hold_history=[...(state.hold_history??[]),{...state.held,resumed_at:new Date().toISOString()}];
 delete state.held;
 writeState(state,env);
 return {task_id:state.task_id,status:'RESUMED',verification_id:state.verify?.id??null};
}

export function check(input,{repo=process.cwd(),integrationPreview=false,root=STUDIO_ROOT,warn=()=>{},checks=runChecks,env=process.env,host=resolveHost({env}).host}={}){
 const state=TASK_ID.test(input?.task_id??'')?readState(input.task_id,env,repo):null;
 const integrating=state?.board&&state.repo!==path.resolve(repo);
 checkSession(state,homeDir(env),env,{working:true,integration:!!integrating});
 if(state?.campaign?.session&&!integrationPreview&&state.repo!==path.resolve(repo))fail('SESSION_WORKTREE_REQUIRED');
 // Legacy callers can still use check before start.
 if(state?.contract||state?.baseline_contract)assertContract(state,input);
 const p=plan(input,{repo,root,warn,baselineWarning:false,host:state?.contract?state.host:host});
 if(state?.contract||state?.baseline_contract)assertContract(state,input,p);
 sharedCheck(repo,p.shared);
 // 정적 검사가 실패해도 수용 검사는 돌려 결과를 함께 보여 준다.
 assertTools(repo,state?.tools_sha256);
 const static_results=checks(repo,p.static_commands,checkOptions(p,env,'static')),results=checks(repo,p.acceptance_commands,checkOptions(p,env,'acceptance'));
 assertTools(repo,state?.tools_sha256);
 return {plan:p,static_results,results,usage:{checks_ms:checksDuration([...static_results,...results])},ok:static_results.every(passed)&&results.every(passed)};
}

// 화면 증거: 통과한 화면 검사가 출력한 스크린샷·프레임 경로와 SHA-256. 스크린샷은 저장소 밖(또는 검사 도구가 정한 곳)에 그대로 둔다.
export function visualEvidence(results,{repo=process.cwd()}={}){
 const out=[];
 for(const r of results.filter(r=>passed(r)&&isVisualCheck(r.command))){
  for(const shot of r.visual_paths??visualPaths(r.output_tail)){
   const file=path.resolve(repo,shot);
   if(!fs.existsSync(file))continue;
   out.push({command:r.command,file:slashPath(file),sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')});
  }
 }
 return out;
}

// 수용 기준별 판정. 명령이 걸린 기준은 그 명령이 모두 통과해야 pass, 걸리지 않은 기준은 리드와 리뷰어가 직접 본다(manual).
export function acTable(p,results){
 const status=new Map(results.map(r=>[r.command,passed(r)]));
 return p.success_criteria.map(c=>{
  const id=/^AC\d+/.exec(c)[0],cmds=p.acceptance_map?.[id];
  return {id,criterion:c,status:!cmds?'manual':cmds.every(x=>status.get(x))?'pass':'fail'};
 });
}

// 다른 계열 리뷰 명령. 리뷰어는 작성자의 주장 없이 diff와 이 검사 결과만 본다.
// 저장소·기준 커밋·수용 기준·수용 검사는 consult.mjs가 작업 기록(verify가 남긴 plan과 base)에서 직접 읽는다.
// 예전에는 이것들을 --criteria·--check 인자로 풀어 붙여 넣게 해, 셸이 따옴표·$·백틱을 다시 해석했다.
export function reviewCommand(taskId,{studio=STUDIO_ROOT}={}){
 return ['node',slashPath(path.join(studio,'scripts','consult.mjs')),'review','--task',taskId].map(quote).join(' ');
}

export function verify(input,{repo=process.cwd(),root=STUDIO_ROOT,warn=()=>{},env=process.env,checks=runChecks,git=gitOut,base,host=resolveHost({env}).host}={}){
 // 작업을 시작한 호스트가 기록돼 있으면 그것을 쓴다. 검증을 다른 셸에서 돌려도 계획(작가를 따로 부르는지)이 달라지지 않는다.
 let started=null;try{started=readState(input?.task_id,env,repo);}catch{/* task_id 형식 오류는 아래 plan이 알린다 */}
 checkSession(started,homeDir(env),env,{working:true});
 assertContract(started,input);
 const p=plan(input,{repo,root,warn,baselineWarning:false,host:started?.host??host});
 assertContract(started,input,p);
 const state=readState(p.task_id,env,repo);
 if(!state)fail(`시작 기록이 없음: 먼저 task.mjs start로 red-first 기준선을 남길 것 (${stateFile(p.task_id,env,repo)})`);
 if(path.resolve(repo)!==state.repo)fail(`시작한 저장소(${state.repo})와 다름: ${path.resolve(repo)}`);
 assertTaskDirector(state,env);
 assertIntegrated(state);
 if(state.held)fail(`보류한 작업(${state.held.reason}): 이어서 하려면 task.mjs resume`);
 // 리뷰 기준 커밋은 start 때의 HEAD에서 이어진 커밋이어야 한다(엉뚱한 커밋이면 리뷰 diff가 작업과 무관해진다).
 if(base!==undefined){
  base=git(repo,['rev-parse','--verify','--end-of-options',`${base}^{commit}`]).trim();
  try{git(repo,['merge-base','--is-ancestor',state.head,base]);}
  catch{fail(`--base ${base}가 시작 커밋(${state.head.slice(0,7)})에서 이어진 커밋이 아님`);}
 }
 if(base&&base!==state.head){
  git(repo,['merge-base','--is-ancestor',base,'HEAD']);
  const skipped=git(repo,['diff','--name-only','--no-renames','-z',state.head,base,'--']).split('\0').filter(Boolean);
  if(skipped.some(f=>inScope(f,[...p.scope,...p.allow_out_of_scope,...p.criteria_files])))fail('REVIEW_BASE_EXCLUDES_TASK_CHANGE');
 }
 if(state.contract&&Object.entries(hashFiles(repo,p.criteria_files)).some(([f,d])=>d!==(state.criteria_before[f]??null)))fail('PLAN_CHANGED: 검사 기준 파일 변경');
 const reuse=state.contract&&p.execution.review!=='self'&&checks===runChecks;
 const targets=p.execution?.approvals;
 const pinned=targets&&contractHash(approvalInputs(repo,targets));
 const context=reuse?checkContext(repo,env):null;
 const before=verificationInputs(repo,state,git,base??state.head);
 assertTools(repo,state?.tools_sha256);
 const static_results=checks(repo,p.static_commands,checkOptions(p,env,'static')),results=checks(repo,p.acceptance_commands,checkOptions(p,env,'acceptance'));
 assertTools(repo,state?.tools_sha256);
 if(targets&&contractHash(approvalInputs(repo,targets))!==pinned)fail('APPROVAL_INPUT_CHANGED_DURING_CHECKS');
 const static_failed=static_results.filter(r=>!passed(r)).map(r=>r.command);
 const failed=results.filter(r=>!passed(r)).map(r=>r.command);
 const errors=[];
 // 검사 기준 파일이 바뀌었으면 검사 통과는 의미가 없다.
 try{sharedCheck(repo,p.shared);}catch(e){errors.push(e.message);}
 const after=verificationInputs(repo,state,git,base??state.head);
 if(before.digest!==after.digest)fail('VERIFICATION_INPUT_CHANGED: 검사 도중 작업 파일이나 기준이 변경됨. 변경을 확인한 뒤 verify를 다시 실행하세요.');
 const {snapshot,changed,nowHash,criteria:criteriaNow,modes}=after;
 const criteriaChanged=p.criteria_files.filter(f=>criteriaNow[f]!==(state.criteria_before[f]??null));
 if(criteriaChanged.length)errors.push(`검사 기준 파일이 바뀜: ${criteriaChanged.join(', ')} (되돌리고, 기준을 고쳐야 하면 별도 작업으로)`);
 // 범위: 작업 전부터 바뀌어 있던 파일은 내용이 더 바뀌었을 때만 이 작업의 변경으로 본다.
 const allowed=[...p.scope,...p.allow_out_of_scope];
 if(p.execution?.hybrid&&p.execution.review!=='cross_family'&&criticalPaths(changed,input))errors.push('HYBRID_RISK_CHANGED: 고위험 파일 변경, 새 계획과 교차 검토 필요');
 const outOfScope=changed.filter(f=>!inScope(f,allowed));
 if(outOfScope.length)errors.push(`범위 밖 변경: ${outOfScope.join(', ')} (scope.paths에 넣을 것이면 작업 파일을 고치고, 아니면 되돌릴 것)`);
 let assetProof;
 if(input.asset_pipeline){
  try{
   assetProof=pickProof(input,repo,homeDir(env));
   if(nowHash[assetProof.destination]!==undefined&&nowHash[assetProof.destination]!==assetProof.sha256)errors.push('ASSET_PICK_CHANGED');
  }catch(e){errors.push(e.message.startsWith('ASSET_PICK_')?e.message:'ASSET_PICK_INVALID');}
 }
 const ac=acTable(p,results);
 const ok=!static_failed.length&&!failed.length&&!errors.length;
 // 변경 종류 보고(관측 전용): 새 의존성·테이블·소스 파일 같은 구조 변경을 알려 준다. 통과 여부는 바꾸지 않고, 실패해도 verify는 그대로다.
 let structure=null;
 try{
  // At an unchanged, initially clean base, an untracked-only status already
  // tells us every changed path is new. Otherwise inspect the original tree.
  const onlyNew=snapshot&&snapshot.head===(base??state.head)&&!snapshot.tracked&&!Object.keys(state.dirty_before).length;
  structure=changeReport(repo,{changed,profile:p.change_profile,base:base??state.head,git,
   tracked:onlyNew?new Set():undefined,beforeChanges:state.structure_before?.changes??[]});
 }
 catch(e){structure={mode:'observe-only',error:String(e.message).slice(0,200)};}
 if(state.contract&&(p.change_profile??'PATCH')==='PATCH'){
  const uncertain=Boolean(structure.error||structure.truncated||structure.unknown?.length||state.structure_before?.error||state.structure_before?.truncated||state.structure_before?.unknown?.length||
   (!state.structure_before&&changed.some(f=>Object.hasOwn(state.dirty_before,f))));
  structure.enforcement={status:uncertain?'UNKNOWN':'CHECKED',blocked:(structure.judgement?.blocked??[]).filter(c=>['new_dependency','new_table','new_procedure'].includes(c.type))};
 }
 const evidence=ok?visualEvidence(results,{repo}):[];
 const review=state.contract&&p.execution.review==='self'?null:reviewCommand(p.task_id)+(p.execution?.hybrid?' --reviewer auto':'');
 // 리뷰는 이 plan(지금 작업 파일 기준)과 base를 읽는다. start 뒤에 작업 파일의 기준·검사를 고쳤어도 리뷰가 verify와 같은 것을 본다.
 // base는 기본으로 start 때의 HEAD다. 작업 도중 준비 변경(도구 갱신 등)을 따로 커밋했으면 verify --base로 그 커밋을 준다.
 // Checks may outlive a Drive snapshot or overlap a newer remote observation.
 assertFresh(repo,p.execution?.sources?.filter(s=>s.status==='verified'));
 if(state.verify)archive(state,env);
 if(!state.contract)state.baseline_contract??={input_sha256:contractHash(input),plan_sha256:planContract(p)};
 // 사용량(알림 전용): 검사 실행에 든 시간과 start부터 지금까지의 경과. 통과 여부와 무관하고, 재지 못한 값은 null이다.
 const at=new Date(),since=at.getTime()-Date.parse(state.started_at);
 const usage={checks_ms:checksDuration([...static_results,...results]),since_start_ms:Number.isFinite(since)&&since>=0?since:null};
 // changed_hashes: wave.mjs land가 verify 뒤에 워크트리가 더 바뀌지 않았는지 볼 때 쓴다.
 const previous=state.verify?.ok?state.verify:state.last_review_verification;
 state.verify={head:snapshot.head,...(assetProof?{asset_receipt:assetProof}:{}),at:at.toISOString(),ok,static_failed,failed,errors,changed,changed_hashes:Object.fromEntries(changed.map(f=>[f,nowHash[f]??null])),ac,evidence,structure,usage,base:base??state.head,review_command:review};
 if(modes)state.verify.file_modes=modes;
 if(ok&&git===gitOut)state.verify.git_forms=gitForms(repo,state.verify.changed_hashes);
 state.verify.check_results=[...static_results,...results];
 state.verify.id=verificationDigest(state,snapshot.head,nowHash,criteriaNow);
 if(state.contract){
  if(!ok&&previous?.id)state.last_review_verification=previous;
  if(ok){
   delete state.last_review_verification;
   if(previous?.id===state.verify.id&&previous.review_reuse)state.verify.review_reuse=previous.review_reuse;
   else if(reuse&&previous?.id&&
     checkOnlyChange(state,previous,nowHash,files=>verificationDigest(state,snapshot.head,files,criteriaNow))){
    try{reuseReview(state,previous,homeDir(env),git,env);}
    catch(e){state.verify.reuse_held=/^[A-Z_]+$/.test(e.message)?e.message:'REVIEW_REUSE_UNAVAILABLE';}
   }
  }
  if(ok&&reuse&&context&&context===checkContext(repo,env))state.verify.receipt=receipt(state,context);
 }
 const preflight=review&&state.contract&&ok?{
  ...(state.verify.review_reuse?{review_reuse:{from:state.verify.review_reuse.from,observations:state.verify.review_reuse.observations,png_count:state.verify.review_reuse.png_count??0}}:{}),
  ...(state.verify.reuse_held?{reuse_held:state.verify.reuse_held}:{}),
  preflight_command:review.replace(' review --task ',' preflight --task ')+(p.execution.hybrid?'':' --reviewer auto'),
  preflight:evidenceSummary(state,null,null,null,false,false,{approvals:projectApprovals(state,homeDir(env)),review:matchingReview(state,path.join(homeDir(env),'reviews'))})
 }:{};
 if(review&&ok&&!state.contract)preflight.preflight_command=review.replace(' review --task ',' preflight --task ');
 if(preflight.preflight)Object.assign(state.verify,{preflight_command:preflight.preflight_command,preflight:preflight.preflight});
 writeState(state,env);
 return {...preflight,plan:p,static_results,results,ac,static_failed,failed,errors,changed,evidence,structure,usage,ok,review_command:review,verification_id:state.verify.id};
}

// Include commits since start, deletions, untracked files and user changes present at start.
export function changedFiles(repo,state,git=gitOut,snapshot=verificationSnapshot(repo,state,git)){
 const nowHash=hashFiles(repo,snapshot.paths);
 const changed=snapshot.paths.filter(f=>snapshot.prepared?.has(f)
  ?snapshot.afterPrep.has(f)
  :!Object.hasOwn(state.dirty_before??{},f)||state.dirty_before[f]!==nowHash[f]);
 return {changed,nowHash};
}
function assertLocalExcludes(state,digest,repo,git,untracked){
 if(!state.local_excludes_version&&state.local_excludes_sha256&&state.local_excludes_sha256!==digest&&
    state.local_excludes_sha256===localExcludesDigest(repo,git,untracked,{legacy:true}))return;
 if((state.local_excludes_sha256??null)!==digest)
  fail('LOCAL_EXCLUDES_CHANGED: 로컬 제외 파일이 시작 시점과 다릅니다. 제외 규칙과 파일을 확인한 뒤 원상복구하고 재시도하세요.');
}
function verificationSnapshot(repo,state,git,reviewBase=state.verify?.base){
 const current=worktreeStatus(repo,git);
 const local_excludes_sha256=localExcludesDigest(repo,git,current.untracked);
 if(state.head)assertLocalExcludes(state,local_excludes_sha256,repo,git,current.untracked);
 const base=reviewBase??state.head??current.head;
 // The verified review base may include out-of-scope preparation commits.
 // Compare later edits to those files against the prep commit, even if they
 // restore bytes that were dirty at start. Keep all paths in the digest.
 const tracked=current.tracked||base!==current.head
  ?git(repo,['diff','--name-only','--no-renames','-z',base,'--']).split('\0').filter(Boolean):[];
 const prior=Object.keys(state.dirty_before??{});
 const paths=[...new Set([...tracked,...current.untracked,...prior])].sort();
 const snapshot={...current,local_excludes_sha256,paths};
 if(prior.length&&state.head&&base!==state.head){
  snapshot.prepared=new Set(git(repo,['diff','--name-only','--no-renames','-z',state.head,base,'--']).split('\0').filter(Boolean));
  snapshot.afterPrep=new Set([...tracked,...current.untracked]);
 }
 return snapshot;
}
function verificationInputs(repo,state,git,base){
 const snapshot=verificationSnapshot(repo,state,git,base);
 const {changed,nowHash}=changedFiles(repo,state,git,snapshot);
 const criteria=hashFiles(repo,state.plan.criteria_files);
 const modes=git===gitOut?fileModes(repo,nowHash):undefined;
 const digest=contractHash({head:snapshot.head,branch:snapshot.branch,changed,nowHash,criteria,modes});
 return {snapshot,changed,nowHash,criteria,modes,digest};
}

function verificationDigest(state,head,files,criteria){
 const targets=state.plan.execution?.approvals;
 const inputs=targets?approvalInputs(state.repo,targets):undefined;
 return contractHash({head,...(state.verify.file_modes?{file_modes:state.verify.file_modes}:{}),...(state.tools_sha256?{tools:state.tools_sha256}:{}),...(state.verify.asset_receipt?{asset:state.verify.asset_receipt.digest}:{}),base:state.verify.base,plan:(state.contract??state.baseline_contract).plan_sha256,files,criteria,...(targets?{inputs}:{})});
}
// Only completion may recognize the immediate publication of a verified tree.
// Calls, evidence registration and integration permissions keep strict HEAD binding.
export function completionCurrent(repo,state,git=gitOut){
 return !!state.verify?.id&&identity(repo,state,git,{})===state.verify.id;
}
function singlePublication(repo,state,current,verifiedHead,git){
 if(!state.contract||state.board||state.campaign||state.land||!current.branch||!state.verify.ok||!state.verify.changed_hashes||current.dirty||
    Object.keys(state.dirty_before??{}).length||!state.verify.changed?.length)return false;
 if(git(repo,['rev-list','--parents','-1',current.head]).trim()!==current.head+' '+verifiedHead)return false;
 const raw=git(repo,['diff','--raw','--no-renames','-z',verifiedHead,current.head,'--']).split('\0');
 if(raw.length<3||raw.length%2!==1)return false;
 for(let i=0;i<raw.length-1;i+=2){
  const [oldMode,newMode]=raw[i].slice(1).split(' ');
  const name=raw[i+1];
  if(!Object.hasOwn(state.verify.changed_hashes,name))return false;
  if(state.verify.git_forms&&git===gitOut&&['100644','100755','120000','000000'].includes(oldMode))continue;
  if(!['100644','100755','000000'].includes(oldMode)||
     !(newMode===oldMode||newMode==='000000'||oldMode==='000000'&&newMode==='100644'))return false;
 }
 if(state.verify.git_forms&&git===gitOut){
  try{assertStaged(repo,state.verify,current.head);}catch{return false;}
 }
 return true;
}
export function verificationIdentity(repo,state,git=gitOut){
 return identity(repo,state,git);
}
function identity(repo,state,git,publication){
 if(state.tools_sha256&&toolDigest(repo)!==state.tools_sha256)return null;
 if(state.verify?.asset_receipt&&!receiptCurrent(state.verify.asset_receipt,repo))return null;
 const current=verificationSnapshot(repo,state,git);
 const {changed,nowHash}=changedFiles(repo,state,git,current);
 // Keep the original digest for prior receipts, checking any recorded modes in place.
 if(state.verify.file_modes){
  if(contractHash(fileModes(repo,nowHash))!==contractHash(state.verify.file_modes))return null;
 }else if(state.verify.git_forms){
  const modes=fileModes(repo,nowHash);
  if(Object.entries(state.verify.git_forms).some(([name,form])=>form?.mode&&form.mode!==modes[name]))return null;
 }
 if(state.review_receipts&&state.verify.id){
  const hashes=Object.fromEntries(changed.map(f=>[f,nowHash[f]??null]));
  if(contractHash(hashes)!==contractHash(state.verify.changed_hashes)||
     planContract(state.plan)!==(state.contract??state.baseline_contract).plan_sha256)return null;
 }
 const criteria=hashFiles(repo,state.plan.criteria_files);
 const id=verificationDigest(state,current.head,nowHash,criteria);
 const verifiedHead=state.verify.head??state.head;
 if(publication&&state.verify.id&&id!==state.verify.id&&verifiedHead!==current.head&&
    verificationDigest(state,verifiedHead,nowHash,criteria)===state.verify.id&&
    singlePublication(repo,state,current,verifiedHead,git)){
  Object.assign(publication,{head:current.head,verified_head:verifiedHead});
  return state.verify.id;
 }
 return id;
}
export function executionState(input,{repo,env,root,host,git=gitOut},publication){
 if(!TASK_ID.test(input?.task_id??''))fail('잘못된 task_id');
 const state=readState(input.task_id,env,repo);
 if(!state?.contract||state.repo!==path.resolve(repo))fail('EXECUTION_REQUIRED: 실행 계약이 있는 시작 기록 필요');
 assertContract(state,input,plan(input,{repo,root,baselineWarning:false,host:state.host??host}));
 return {state,current:!!state.verify?.id&&identity(repo,state,git,publication)===state.verify.id};
}
export function recordEvidence(input,{repo=process.cwd(),root=STUDIO_ROOT,env=process.env,host=resolveHost({env}).host,git=gitOut,record}={}){
 const {state,current}=executionState(input,{repo,env,root,host,git});
 if(!current||!state.verify.ok||state.held)fail('VERIFICATION_CHANGED: 현재 검증본이 필요함');
 checkSession(state,homeDir(env),env,{working:true});
 const normalized=normalizeEvidence(record,state.plan,repo);
 const item={...normalized,verification_id:state.verify.id,at:new Date().toISOString()};
 if(state.observations?.some(r=>r.verification_id===item.verification_id&&r.ac===item.ac&&r.type===item.type))archive(state,env);
 state.observations=[...(state.observations??[]).filter(r=>r.verification_id!==item.verification_id||r.ac!==item.ac||r.type!==item.type),item];
 writeState(state,env);
 if(input.learning&&['human','playtest','experiment_result'].includes(item.type)){
  try{
   const library=libraryPath(env);
   if(input.learning_library_sha256&&contractHash(path.resolve(library))!==input.learning_library_sha256)
    throw Error('SET_HFGS_LESSON_LIBRARY');
   return {...item,learning:onObservation(input,state,normalized,library)};
  }catch(e){
   // Keep the actual task evidence even if the separate library needs repair.
   return {...item,learning:{status:'ERROR',error:e.message}};
  }
 }
 return item;
}
export function approvalCommand(cmd,input,{repo=process.cwd(),root=STUDIO_ROOT,env=process.env,host=resolveHost({env}).host,git=gitOut,ac,id,reason}={}){
 const home=homeDir(env);
 if(cmd==='approval-history')return approvalHistory(repo,home);
 if(cmd==='approval-revoke')return revokeApproval(repo,home,id,reason);
 if(!['approval-request','approval-approve'].includes(cmd)||cmd==='approval-approve'&&!id)fail('APPROVAL_REQUEST_REQUIRED');
 const {state,current}=executionState(input,{repo,env,root,host,git});
 if(!current||!state.verify.ok||state.held)fail('VERIFICATION_CHANGED');
 checkSession(state,home,env,{working:true});
 const review=matchingReview(state,path.join(home,'reviews'));
 if(review?.confirmations?.[ac]?.status==='rejected'||state.observations?.some(r=>
    r.ac===ac&&r.type==='human'&&r.verification_id===state.verify.id&&r.decision==='rejected'))fail('OBSERVATION_REJECTED');
 return requestApproval(state,home,ac,cmd==='approval-approve'?id:undefined,reason);
}

// Evaluate the same gates for main-tree dependencies without requiring
// the original task JSON to be available in another worker's session.
export function completion(state,current,repo,env){
  const review=state.verify?.id?matchingReview(state,path.join(homeDir(env),'reviews')):undefined;
  let studioError;
  if(state.plan.execution.mode==='STUDIO'){
   try{
    const report=loadReport(state);
    const planned=jobs(state.plan.team).map(j=>j.id).sort();
    const received=jobs(report).map(j=>j.id).sort();
    if(JSON.stringify(planned)!==JSON.stringify(received))fail('STUDIO_ASSIGNMENT_MISSING');
    assertIntegrated(state);
   }catch(e){studioError=e.message;}
  }
  const approvals=current&&state.verify.ok?projectApprovals(state,homeDir(env)):{};
  const result=decision(state,{current,review,records:state.observations,studioError,approvals});
  return {result,review,approvals};
}
export function finish(input,{reconcile=false,archiveDone=false,repo=process.cwd(),root=STUDIO_ROOT,env=process.env,host=resolveHost({env}).host,git=gitOut}={}){
 try{
  const publication={};
  const {state,current}=executionState(input,{repo,env,root,host,git},publication);
  const {result,review,approvals}=completion(state,current,repo,env);
  result.verification_id=state.verify?.id;
  if(!state.held&&current&&result.missing.some(m=>m.reason==='DELEGATION_MISSING'))
   result.delegate=hybridDispatch(state.plan).delegate;
  if(!state.held&&!state.studio?.file&&result.missing.some(m=>m.reason.startsWith('STUDIO_REPORT_REQUIRED')))
   result.studio_command='node '+quote(slashPath(path.join(root,'scripts','studio.mjs')))+' run '+state.task_id;
  if(publication.head)result.publication=publication;
  if(reconcile)result.reconciliation={
   verification_id:state.verify?.id,current,plan_sha256:state.contract.plan_sha256,
   review_sha256:review?contractHash(review):null,original_verdict:review?.verdict??null,
   blocker_format:review?.blocking_criteria?.length?(review.blocking_criteria.every(e=>typeof e==='string')?'legacy':'structured'):null,
   approvals:Object.entries(approvals).filter(([,v])=>v.id).map(([ac,v])=>({ac,id:v.id,from:v.verification_id})),
   assessment:!current||!state.verify.ok?'STALE_OR_FAILED':!review?'NO_EXTERNAL_REPORT':
    result.missing.some(m=>m.type==='review')?'REVIEW_UNRESOLVED':
    result.done?'SATISFIED':'OTHER_REQUIREMENTS_PENDING',
   evidence:result.gates.map(({ac,type,status,identity,approval})=>({ac,type,status,identity,approval})),
   findings:(review?.findings??[]).map(({id,severity,disposition})=>({id,severity,disposition})),
   remaining:result.missing,read_only:true
  };
  if(result.supplement&&!state.campaign?.session){
   const limit=state.campaign?.calls??state.plan.execution.budget?.calls;
   if(Number.isSafeInteger(limit)){
    const home=homeDir(env);
    if(state.campaign||state.board)result.supplement.card_remaining=Math.max(0,limit-reviewUsage(state,home).spent);
    else{
     const grant=current&&currentGrant(home,repo);
     const scope={...result.supplement,reviewer:review.adapter,model:review.model};
     const budget=cardBudget(state,callDirectory(state,home),grant?.id===review.project_grant?grant?.id:null,scope);
     const {card_limit,card_spent,card_remaining,approval}=budget;
     Object.assign(result.supplement,{card_limit,card_spent,card_remaining,approval});
    }
   }
  }
  if(current&&state.verify.ok&&result.missing.some(m=>m.reason==='INDEPENDENT_REVIEW_UNAVAILABLE')){
   try{
    const home=homeDir(env),grant=currentGrant(home,repo);
    if(grant){
     result.review_bundle=bundleSummary(projectBundle(state,grant,home,git,env));
     if(!result.review_bundle.bundle_ready)result.next=bundleError(result.review_bundle);
    }
   }catch{result.review_bundle={bundle_ready:null,next_actions:['consult.mjs preflight']};}
  }
  if(archiveDone&&!reconcile&&result.done){
   const file=stateFile(state.task_id,env,repo);
   const release=processLock(file+'.lock');
   try{
    if(fs.readFileSync(file,'utf8')!==snapshots.get(state))fail('TASK_STATE_CHANGED: '+state.task_id);
    archive({...state,completion:result},env);
   }finally{release();}
  }
  return result;
 }catch(e){return {task_id:input.task_id,verify_ok:false,done:false,status:'BLOCKED',missing:[{type:'contract',reason:e.message}],next:e.message};}
}

// ── CLI ──
function printPlan(p){
 console.log(`작업 ${p.task_id} (${p.kind}, 담당: ${p.owner}${p.writer?`, 글: ${p.writer}`:p.lead_writes?', 글: 리드가 직접':''}, 리드 호스트: ${HOSTS[p.host]?.label??p.host})`);
 console.log(`목표: ${p.objective}`);
 if(p.execution)console.log('실행 모드: '+p.execution.mode+' · 검토: '+p.execution.review+' · 허용 추가 호출: '+p.execution.additional_model_calls);
 if(p.execution?.hybrid)console.log('하이브리드 실행 '+JSON.stringify(hybridDispatch(p)));
 if(p.execution?.mode==='STUDIO'&&p.team)console.log('총괄 아래 배정 계획: '+[...p.team.specialists,...p.team.deputies].map(j=>j.id+' '+j.role+' ('+j.candidates.join(' → ')+')').join(', '));
 console.log(`범위: ${p.scope.join(', ')}`);
 if(p.criteria_files.length)console.log(`검사 기준(바꾸지 않을 것): ${p.criteria_files.join(', ')}`);
 if(p.reading.length){console.log('읽기:');for(const r of p.reading)console.log('  - '+r);}
 if(p.rules.length){console.log('규칙:');for(const r of p.rules)console.log('  - '+r);}
 console.log('수용 기준:');for(const c of p.success_criteria)console.log('  - '+c);
 if(p.static_commands.length){console.log('정적 검사(언제나 통과해야 함):');for(const c of p.static_commands)console.log('  $ '+displayCheck(c));}
 else if(p.static_off)console.log(`정적 검사: 끔(${p.static_off})`);
 console.log(p.acceptance_commands.length?'수용 검사:':'수용 검사: (없음)');for(const c of p.acceptance_commands)console.log('  $ '+displayCheck(c));
 if(p.check_timeout_minutes)console.log(`검사 시간 제한: 검사마다 ${p.check_timeout_minutes}분`);
 if(p.no_visual_check)console.log(`화면 검사 없음: ${p.no_visual_check}`);
 if(p.write_brief)console.log(`작가 brief(consult.mjs write에 넘길 것):\n${JSON.stringify(p.write_brief,null,2)}`);
}
function printResults(results,title){
 if(title){
  if(!results.length&&title==='정적 검사')return;
  console.log(`${title} ${results.filter(passed).length}/${results.length} 통과:`);
 }
 for(const r of results)console.log(`  ${passed(r)?'OK  ':broken(r)?`ERR(${r.exit_code})`:'FAIL'} ${r.command}${passed(r)?'':`\n       ${r.output_tail.split('\n').slice(-3).join('\n       ')}`}`);
}

function parseArgs(args){
 const o={_:[]};
 for(let i=0;i<args.length;i++){
  const a=args[i];
  if(a==='--repo'){o.repo=args[++i];if(o.repo===undefined)fail('--repo에 값이 필요함');}
  else if(a==='--ac'||a==='--id'||a==='--base'||a==='--reason'||a==='--host'||a==='--record'){o[a.slice(2)]=args[++i];if(o[a.slice(2)]===undefined)fail(`${a}에 값이 필요함`);}
  else if(a==='--local-only')o.localOnly=true;
  else if(a==='--restart')o.restart=true;
  else if(a==='--json')o.json=true;
  else if(a.startsWith('--'))fail(`알 수 없는 인자: ${a}`);
  else o._.push(a);
 }
 return o;
}

// Only CLI commands start new reviews. finish archives DONE locally. Reconcile, preflight and status remain read-only.
function autoReview(repo,id,env=process.env){
 if(!fs.existsSync(path.join(homeDir(env),'review-policies-v1')))return;
 try{
  const state=readState(id,env,repo);
  if(!state?.contract||!state.verify?.ok||state.plan.execution.review==='self'||state.held)return;
  const grant=currentGrant(homeDir(env),repo);
  if(!grant?.spec.on_verify)return;
  const prior=matchingReview(state,path.join(homeDir(env),'reviews'));
  if(prior)return {status:'EXISTING',verdict:prior.verdict};
  const args=[path.join(HERE,'consult.mjs'),'auto-review','--task',id,'--project-grant',grant.id,'--verification-id',state.verify.id];
  const child=spawnSync(process.execPath,args,{cwd:repo,encoding:'utf8',env,windowsHide:true,maxBuffer:1024*1024});
  if(child.status!==0)return {status:'HELD',reason:(child.stderr||child.error?.code||'REVIEW_FAILED').trim().slice(-500)};
  return JSON.parse(child.stdout);
 }catch(e){return {status:'HELD',reason:e.message};}
}
function withReview(data,repo,id,localOnly){
 if(localOnly){
  const state=readState(id,process.env,repo);
  const needsReview=state?.contract&&state.plan.execution.review!=='self';
  let delegated=false;
  // Failure to read a policy cannot turn a successful local check into a failed review.
  if(needsReview)try{delegated=!!currentGrant(homeDir(process.env),repo);}catch{}
  data.project_review={status:'LOCAL_ONLY',...(needsReview?{preflight_args:['preflight','--task',id],
   ...(delegated?{prepare_args:['prepare','--task',id]}:{})}:{})};
  return data;
 }
 const auto=autoReview(repo,id);
 if(auto){
  data.project_review=auto;
  console.error('[project review] '+JSON.stringify(auto));
  if(auto.status!=='HELD')data.review_command=null;
 }
 return data;
}

function main(){
 const [cmd,file]=process.argv.slice(2),a=parseArgs(process.argv.slice(4));
 if(!['plan','start','check','verify','hold','resume','evidence','finish','reconcile','approval-request','approval-approve','approval-history','approval-revoke'].includes(cmd)||!file)fail('사용법: task.mjs <plan|start|check|verify|hold|resume|evidence|finish|reconcile|approval-request|approval-approve|approval-history|approval-revoke> <TASK.json> [--repo DIR] [--host H] [--restart] [--base REV] [--reason TEXT] [--json]');
 if(a.localOnly&&!['verify','evidence'].includes(cmd))fail('LOCAL_ONLY_REQUIRES_VERIFY_OR_EVIDENCE');
 const repo=path.resolve(a.repo??process.cwd()),input=JSON.parse(fs.readFileSync(file,'utf8')),warn=m=>console.error('경고: '+m);
 const resolved=resolveHost({flag:a.host}),host=resolved.host;
 if(hostWarning(resolved)&&(cmd==='plan'||cmd==='start'))warn(hostWarning(resolved));
 if(cmd==='plan'||cmd==='start'){const drift=toolDrift(repo);if(drift.length)warn(toolDriftWarning(drift));}
 if(cmd==='plan'){
  const p=plan(input,{repo,warn,host});
  if(a.json)console.log(JSON.stringify(p,null,2));else printPlan(p);
  return 0;
 }
 if(cmd==='start'){
  const {plan:p,state,file:f}=start(input,{repo,warn,restart:a.restart,host});
  maintain(repo);
  if(a.json){
   let storage;
   try{
    const common=fs.realpathSync.native(gitOut(repo,['rev-parse','--path-format=absolute','--git-common-dir']).trimEnd());
    storage=storageLayout(homeDir(),contractHash(common),state,path.dirname(f)!==path.join(homeDir(),'tasks'));
   }catch{warn('저장 경로를 확인할 수 없습니다. storage.mjs workspace로 확인하세요.');}
   console.log(JSON.stringify({plan:p,state,storage,...hybridDispatch(p)},null,2));return 0;
  }
  printPlan(p);
  const sb=state.static_baseline??[];
  if(sb.length)console.log(`\n정적 검사 기준선: ${sb.length}/${sb.length} 통과`);
  console.log(`${sb.length?'':'\n'}red-first: 손대기 전 트리에서 ${state.baseline.red.length}개 실패, ${state.baseline.green.length}개 통과 (기록: ${f})`);
  if(p.execution?.mode==='STUDIO'&&p.team)console.log(`전문가 위임: node "${path.join(STUDIO_ROOT,'scripts','studio.mjs')}" run ${p.task_id} — 승인된 예산 안에서 외부 모델을 호출한다. 총괄이 결과를 검토하고 통합한다.`);
  if(hybridDispatch(p).delegate)console.log('다음: 호스트가 delegate 지시로 서브에이전트를 실행하고, 총괄이 통합·검증 뒤 delegation 증거를 기록한다.');
  else console.log(p.write_brief?'다음: 위 작가 brief로 consult.mjs write를 돌린 뒤 결과를 검수해 범위 안 파일로 쓸 것. 끝나면 task.mjs verify.'
   :p.owner==='lead'?'다음: 총괄이 결과를 통합하고 task.mjs verify로 확인할 것.':`다음: 담당(${p.owner})의 절차대로 만들 것. 끝나면 task.mjs verify.`);
  return 0;
 }
 if(cmd==='check'){
  const {static_results,results,usage,ok}=check(input,{repo,warn,host});
  printResults(static_results,'정적 검사');printResults(results,'수용 검사');
  console.log(formatTaskUsage(usage));
  return ok?0:1;
 }
 if(cmd==='resume'){
  const resumed=resume(input,{repo,host});
  console.log(a.json?JSON.stringify(resumed):'재개: '+resumed.task_id+' (기존 기준선 유지)');
  return 0;
 }
 if(cmd==='hold'){
  const {state,file:f}=hold(input,{reason:a.reason,repo});
  console.log(`보류: ${state.task_id} (${state.held.reason}). 기록: ${f}\n범위 안 변경은 그대로다. 이어서 하려면 task.mjs resume을 사용한다.`);
  return 0;
 }
 if(cmd==='evidence'){
  if(!a.record)fail('evidence에는 --record JSON 파일 필요');
  const item=recordEvidence(input,{repo,record:JSON.parse(fs.readFileSync(a.record,'utf8'))});
  console.log(JSON.stringify(withReview(item,repo,input.task_id,a.localOnly),null,2));
  return 0;
 }
 if(cmd.startsWith('approval-')){
  console.log(JSON.stringify(approvalCommand(cmd,input,{repo,host,ac:a.ac,id:a.id,reason:a.reason}),null,2));
  return 0;
 }
 if(cmd==='finish'||cmd==='reconcile'){
  const result=finish(input,{repo,host,reconcile:cmd==='reconcile',archiveDone:cmd==='finish'});
  console.log(JSON.stringify(result,null,2));
  return {DONE:0,FAILED:1,BLOCKED:2,PENDING:3}[result.status];
 }
 const r=verify(input,{repo,warn,base:a.base,host});
 if(r.ok&&r.review_command)withReview(r,repo,input.task_id,a.localOnly);
 if(a.json){console.log(JSON.stringify(r,null,2));return r.ok?0:1;}
 printResults(r.static_results,'정적 검사');printResults(r.results,'수용 검사');
 console.log('수용 기준:');for(const x of r.ac)console.log(`  ${x.status==='pass'?'PASS  ':x.status==='fail'?'FAIL  ':'직접 확인'} ${x.criterion}`);
 console.log(`변경 파일: ${r.changed.length?r.changed.join(', '):'(없음)'}`);
 for(const e of r.errors)console.log('FAIL '+e);
 // 구조 변경은 알려 주기만 한다(통과 여부와 무관). 아키텍처 변경·무관한 리팩터링·요청하지 않은 기능은 기계로 보지 못한다.
 const structural=r.structure?.judgement?describeChanges(r.structure):[];
 if(structural.length){console.log(r.plan.execution?'구조 변경(PATCH 계약의 차단 항목은 finish에서 확인):':'구조 변경(알림, 통과 여부와 무관):');for(const line of structural)console.log('  '+line);}
 console.log(formatTaskUsage(r.usage));
 if(r.ok){
  console.log(r.plan.execution?'\nverify 통과. task.mjs evidence 및 finish로 완료 판정을 확인하세요.':'\nverify 통과. 다음은 다른 계열 리뷰(직접 확인 항목은 리뷰어에게도 보인다):');
  if(r.preflight_command)console.log('검토 자료 사전 확인',r.preflight_command,r.preflight?.missing??[]);
  if(r.review_command)console.log('  $ '+r.review_command);
  // 보이는 모양은 사람이 확인한다. 그 파일을 바로 열 수 있게 경로를 보여 준다(리뷰어에게 이미지는 넘기지 않는다).
  if(r.evidence.length){console.log('화면 증거(보이는 모양은 사람이 확인):');for(const e of r.evidence)console.log(`  ${e.file}`);}
 }else console.log(`\nverify 실패${r.static_failed.length?`(정적 검사 ${r.static_failed.length}개 실패)`:''}. 위 항목을 고친 뒤 다시 verify.`);
 return r.ok?0:1;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{process.exit(main());}catch(e){console.error('오류: '+e.message);process.exit(2);}
}
