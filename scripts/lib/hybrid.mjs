import catalog from './game-knowledge.json' with {type:'json'};
// A deterministic plan is part of the approval digest. Never inspect installed
// providers or invoke a model while classifying a task.
const release=/출시|배포|최종\s*(검증|통합|빌드)|마일스톤\s*(종료|통합)|\b(release|deploy|shipping|milestone integration)\b/i;
const sensitive=/저장\s*(슬롯|파일|데이터|호환|시스템|복구|로드|불러오기|구조|포맷|버전)|세이브|마이그레이션|결제|인증|경제|재화|네트워크|멀티플레이|데이터\s*손실|(?:^|[^a-z])(saves?|savegame|savefile|savesystem|serializ\w*|persist\w*|migration\w*|economy|currency|payment\w*|auth\w*|network\w*|multiplayer|security|inventory|ai)(?![a-z])/i;
const normalize=s=>s.replace(/([a-z])([A-Z])/g,'$1 $2').replace(/[_-]/g,' ');
const assetKinds=new Set(['art-image','art-edit','sfx']);
// Only the generator's v2 rule cards own these two isolated files. Unmarked
// plans retain their original classification, budget and approval digest.
function prototypeRule(input){
 const context=input?.design_context;
 if(context?.routing_version!==2||input.kind!=='code'||input.change_profile!=='FEATURE')return;
 const paths=input.scope?.paths;
 if(paths?.length!==2)return;
 const match=/^prototype\/([a-z][a-z0-9-]{0,39})\/([a-z]+)\.(gd|mjs)$/.exec(paths[0]);
 if(!match)return;
 const [,id,key,ext]=match;
 if(input.task_id!==id+'-'+key||!Array.isArray(context.modules)||!context.modules.includes(key)||
    paths[1]!=='prototype/'+id+'/'+key+'.test.'+ext||
    (ext==='gd'?'godot':'web')!==context.engine)return;
 const [check]=input.acceptance_commands??[];
 const mechanic=catalog.mechanics.find(m=>m.id===key);
 if(!mechanic||input.acceptance_commands?.length!==1||check?.length!==5||
    check[0]!=='node'||!/[\\/]check-slice\.mjs$/.test(check[1])||
    check[2]!==context.engine||check[3]!=='prototype/'+id||check[4]!==key)return;
 return {id,key,ext,paths,mechanic};
}

function riskText(input){
 const rule=prototypeRule(input);
 let text=input.objective;
 if(rule){
  // Keep actual requirements and acceptance criteria in the risk scan.
  const {mechanic,id,ext}=rule;
  const title=mechanic.name+' — ';
  if(rule.key==='trade'&&text.startsWith(title+mechanic.method+'. '))text=text.slice(title.length);
  if(mechanic.requires.includes('inventory')&&input.after?.includes(id+'-inventory')){
   const deps=' 선행 모듈: '+mechanic.requires.map(key=>'prototype/'+id+'/'+key+'.'+ext).join(', ');
   text=text.replace(deps,deps.replace('/inventory.','/module.'));
  }
 }
 return text;
}
export function criticalPaths(paths,input){
 const rule=prototypeRule(input);
 return paths.some(file=>{
  const p=rule?.key==='inventory'&&rule.paths.includes(file)?file.replace('/inventory.','/module.'):file;
  return sensitive.test(normalize(p))||/(?:^|[\\/])(?:package(?:-lock)?\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|npm-shrinkwrap\.json|project\.godot|\.github[\\/]workflows[\\/])/i.test(p);
 });
}

export function hybridRoute(input,minimum){
 const e=input.execution;
 const paths=[...input.scope.paths,...(input.allow_out_of_scope??[])];
 const criteria=input.success_criteria;
 const objective=normalize(input.objective);
 const reasons=[];
 const final=release.test(objective)||criteria.some(c=>release.test(normalize(c)))||e.risk==='release';
 const high=e.risk==='high'||input.change_profile==='ARCHITECTURE'||input.kind==='economy-data'||
  criticalPaths(paths,input)||sensitive.test([normalize(riskText(input)),...criteria.map(normalize)].join(' '));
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
