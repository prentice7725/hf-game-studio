// A deterministic plan is part of the approval digest. Never inspect installed
// providers or invoke a model while classifying a task.
const release=/출시|배포|최종\s*(검증|통합|빌드)|마일스톤\s*(종료|통합)|\b(release|deploy|shipping|milestone integration)\b/i;
const sensitive=/저장\s*(슬롯|파일|데이터|호환|시스템|복구|로드|불러오기|구조|포맷|버전)|세이브|마이그레이션|결제|인증|경제|재화|네트워크|멀티플레이|데이터\s*손실|(?:^|[^a-z])(saves?|savegame|savefile|savesystem|serializ\w*|persist\w*|migration\w*|economy|currency|payment\w*|auth\w*|network\w*|multiplayer|security|inventory|ai)(?![a-z])/i;
const normalize=s=>s.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]/g,' ');
const assetKinds=new Set(['art-image','art-edit','sfx']);
export function criticalPaths(paths){
 return paths.some(p=>sensitive.test(normalize(p))||/(?:^|[\\/])(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|npm-shrinkwrap\.json|project\.godot|\.github[\\/]workflows[\\/])/i.test(p));
}

export function hybridRoute(input,minimum){
 const e=input.execution;
 const paths=[...input.scope.paths,...(input.allow_out_of_scope??[])];
 const criteria=input.success_criteria;
 const objective=normalize(input.objective);
 const reasons=[];
 const final=release.test(objective)||criteria.some(c=>release.test(normalize(c)))||e.risk==='release';
 const high=e.risk==='high'||input.change_profile==='ARCHITECTURE'||input.kind==='economy-data'||
  criticalPaths(paths)||sensitive.test([objective,...criteria.map(normalize)].join(' '));
 const broad=paths.length>=4||criteria.length>=5||input.difficulty==='hard'||paths.some(p=>p.includes('**'));
 const feature=/신규|기능 추가|기능 구현|새로운|\b(?:implement|introduce|feature)\b/i.test(objective)||input.change_profile==='FEATURE'||input.difficulty==='medium'||paths.length>1||criteria.length>1;
 if(e.risk!==undefined&&!['high','release'].includes(e.risk))throw Error('INVALID_HYBRID_RISK');
 if(final)reasons.push('릴리스 또는 최종 통합 검증');
 if(high)reasons.push('핵심 시스템·구조·의존성 변경 또는 고위험 지정');
 if(broad)reasons.push('넓은 범위 또는 높은 난도');
 if(e.experiment!==undefined)reasons.push('실험 카드');
 const tier=final?'RELEASE':high?'STUDIO':e.experiment!==undefined?'EXPERIMENT':broad?'STUDIO':feature?'STANDARD':'FAST';
 if(!reasons.length)reasons.push(feature?'일반 기능 변경':'좁은 범위의 단일 기준');
 const delegate=!assetKinds.has(input.kind)&&!e.experiment&&tier!=='FAST';
 const review=final||high||tier==='STUDIO'||minimum==='cross_family'||e.review==='cross_family'?'cross_family':
  minimum==='independent'||e.review==='independent'?'independent':'self';
 if(minimum&&minimum!=='self')reasons.push('프로젝트 최소 검토 '+minimum);
 if(e.review&&e.review!=='self')reasons.push('작업 최소 검토 '+e.review);
 if(!delegate&&assetKinds.has(input.kind))reasons.push('에셋 승인·반입은 총괄 담당');
 const suggested=review==='self'?0:final?3:tier==='STUDIO'?2:1;
 const calls=e.budget===undefined?suggested:e.budget?.calls;
 if(!Number.isSafeInteger(calls)||calls<(suggested?1:0)||calls>suggested||
   e.budget!==undefined&&Object.keys(e.budget).some(k=>k!=='calls'))throw Error('INVALID_HYBRID_BUDGET: '+suggested);
 return {tier,implementation:delegate?'subagent':'lead',review,calls,reasons,
  mode:e.experiment!==undefined?'EXPERIMENT':tier==='FAST'?'DIRECT':'STANDARD'};
}

export function hybridDispatch(plan){
 const route=plan.execution?.hybrid;
 if(!route)return {};
 const worker=route.implementation==='subagent';
 return {hybrid:route,...(worker?{delegate:{action:'spawn_agent',task_id:plan.task_id,objective:plan.objective,
  ...(plan.design_context?{design_context:plan.design_context}:{}),
  paths:plan.scope,criteria:plan.success_criteria,restrictions:['scope_only','no_external_calls','no_commit','return_changes_and_tests']}}:{})};
}
