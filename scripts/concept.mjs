import {advice,genericHypothesis} from './lib/pattern-confidence.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {infer,knowledge,validateGraph} from './lib/concept-graph.mjs';
import {graph,retrieve} from './lib/reference-graph.mjs';
import {installed,encoder,model,revision} from './lib/semantic-model.mjs';
import {search} from './lib/semantic-search.mjs';
import {decompose} from './lib/concept-plan.mjs';
import {contractHash} from './lib/execution.mjs';

const json=v=>JSON.stringify(v,null,2)+'\n';
const safe=value=>String(value).replace(/[\r\n]+/g,' ').replace(/[<>\[\]|]/g,x=>'&#'+x.charCodeAt(0)+';');
const clean=s=>safe(s).replace(/[!_*~\\`]/g,c=>'&#'+c.charCodeAt(0)+';');
const list=a=>a.length?a.map(v=>'- '+safe(v)).join('\n'):'- 없음';
export function render(d,project){
 const label=id=>d.mechanics.find(m=>m.id===id)?.name??knowledge.mechanics.find(m=>m.id===id)?.name??id;
 const groups=d.genres.map(id=>knowledge.genres.find(g=>g.id===id).name);
 const groupsText=groups.join(' + ')||'장르 미지정';
 const lines=['# '+safe(d.title),'','> '+safe(d.concept),'',
  '## 1. 제작 범위',groupsText+' · '+d.engine+' · '+d.dimension+' · 첫 플레이 가능한 구간',
  '참고 작품은 디자인 의도를 파악하는 데만 사용한다. '+d.references.map(safe).join(', '),
  '명시·감지한 요구 — '+(d.required.map(label).join(', ')||'별도 지정 없음'),
  '금지 — '+(d.forbidden.map(label).join(', ')||'명시 없음'),
  '## 2. 플레이 루프와 종료 조건',safe(d.loop||'결정 필요'),'첫 목표 — '+safe(d.goal??'결정 필요'),
  '시작 → 행동 선택 → 결과 확인 → 목표 판정 → 재시작. 거부된 입력은 상태를 보존하고 이유를 표시한다.',
  '## 3. 경험 가설과 검증',list(d.experiences.map(x=>x.name+' — '+x.behavior+'. '+x.measure+'.')),
  '## 4. 메커닉과 시스템 계약',...d.systems.map(s=>'- '+s.name+' — '+s.members.map(label).join(', ')),
  ...d.mechanics.map(m=>'### '+m.name+' ('+m.id+')\n'+m.method+'.\n\n선행 요소 — '+
   (m.requires.map(label).join(', ')||'없음')+'\n\n검사 — '+m.check+'.'),
  ...researchSection(d,label),...lessonSection(d,label),...patternSection(d,label),
  '## 5. 구현과 화면',d.engine==='web'?'브라우저 ES 모듈과 node:test. index.html에서 실행하고 터치 또는 키보드로 조작한다.':
  'Godot 4 독립 프로젝트. main.tscn을 실행한다. 각 테스트는 SceneTree 스크립트로 작성하고 성공 시 HFGS_PASS 한 줄을 출력한 뒤 종료한다.',
  d.dimension==='3d'?'카메라 가림, 대상 선택 거리, 충돌 경계를 플레이로 확인한다.':'상태 표시와 조작 영역이 겹치지 않도록 화면 크기별로 확인한다.',
  '## 6. 판단이 필요한 사항','### 계획 차단',list(d.issues),'### 잠재적 충돌',list(d.warnings),'### 금지 조건으로 제외한 제안',list(d.omitted),'### 설계 가정',list(d.assumptions),
  '## 7. 작업 순서'];
 if(project)lines.push(project.tasks[0].design_context.contract,'대상 '+project.root+' · 외부 호출 상한 '+project.serial.budget.calls+'회',
  ...(project.tasks.at(-1).learning?['통합 작업의 검증된 플레이 결과를 로컬 지식 그래프에 자동 요약한다. 별도 판단이 필요한 기록은 검토 전까지 제외한다.']:[]),
  ...project.levels.map((ids,i)=>'**'+(i+1)+'차** '+ids.join(' · ')),
  ...project.steps.map(s=>'- '+s.task_id+' / '+s.route.tier+' / '+s.route.implementation+' / '+s.route.review+' / '+s.route.calls+'회'),
  '순차 또는 병렬 계획 하나만 승인한다. 병렬 계획에는 로컬 커밋이 포함된다. 핵심 동작 테스트와 실제 입력·화면 증거를 확인하고 경험 가설은 사용자가 판정한다.');
 else lines.push('차단 조건을 해결하고 계획을 다시 생성한다.');
 return lines.join('\n\n')+'\n';
}

function patternSection(d,label){
 if(!d.patterns?.length)return [];
 const levels={replicated:'반복 재현',tentative:'잠정 지지',mixed:'결과 상충',refuted:'반례 있음',unknown:'판단 유보'};
 return ['### 설계 패턴 신뢰도','지지 점수는 프로젝트와 중복 증거를 묶어 계산한다. 새 게임의 성공 확률을 뜻하지 않는다.',
  ...d.patterns.map(p=>{
   const v=p.votes;
   return '- **'+label(p.mechanic)+' · '+p.genre+' · '+levels[p.level]+'** — '+clean(p.hypothesis)+
    '\n  - 지지 점수 '+(p.score===null?'미정':p.score+'/100')+' · 기록 '+p.records+'건 · 묶음별 지지 '+v.supported+' / 반례 '+v.refuted+' / 상충 '+v.mixed+' / 유보 '+v.inconclusive+
    (p.limits?'\n  - 잠정 사유 — '+p.limits.join(', '):'')+
    '\n  - '+(p.transfer?'장르 일치 미확인. ':'')+advice(p.action);
  })];
}

function lessonSection(d,label){
 if(!d.lessons?.length)return [];
 const outcome={supported:'지지',refuted:'기각',inconclusive:'판단 유보'};
 return ['### 이전 프로젝트의 설계 검증','기록은 과거 조건에서의 결과다. 각 판정의 대표 사례와 이번에 다시 확인할 내용을 표시한다.',
  ...d.lessons.map(r=>'- **'+label(r.mechanic)+' · '+outcome[r.outcome]+' '+r.count+'건** — '+r.project+' / '+r.genre+' / '+r.kind+
   (r.match==='semantic'?' · 유사도 '+r.similarity:'')+' · '+r.id.slice(0,12)+'\n  - 가설 — '+clean(r.hypothesis)+(r.falsified_if?'\n  - 반증 조건 — '+clean(r.falsified_if):'')+
   '\n  - 관찰 — '+clean(r.summary)+'\n  - 재검증 — '+clean(r.retest))];
}

function researchSection(d,label){
 if(!d.research?.length)return [];
 const match={semantic:'플레이 경험 유사',title:'작품 지정',genre:'장르 일치',mechanic:'타 장르 사례'};
 const status={context:'기존 설계 참고',suggested:'추가 제안',held:'보류',inferred:'추론',caution:'반례'};
 return ['### 레퍼런스와 검증할 가설','조사한 선택 구조만 참고한다. 우리 게임에서의 효과는 아직 검증하지 않았다.',
  ...d.research.map(r=>{
   const sources=r.sources.map(s=>'['+s.source_type+' · '+s.evidence_kind+' · '+s.retrieved_at+'](<'+s.url+'>)').join(' ');
   const detail=r.match==='semantic'?' · 코사인 유사도 '+r.similarity+' · 경험 가설 — '+clean(r.experience??r.statement):'';
   return '- **'+label(r.mechanic)+'** ('+match[r.match]+' · '+status[r.status]+') — '+clean(r.game)+' / '+r.genre+' · '+clean(r.statement)+detail+' '+sources;
  }),...(d.probes.length?['### 첫 구간 플레이테스트 질문',list(d.probes.map(p=>p.question))]:[])];
}

// Keep the synchronous M6 API available for callers that never load a model.
export async function draftSemantic(input,options={}){
 const {research=true,library,semantic='auto'}=options;
 if(!research||semantic==='off'||(semantic==='auto'&&!installed()))return draft(input,options);
 const spec=typeof input==='string'?{concept:input}:input;
 const index=graph(library,[],options.lessons!==false);
 const base=infer(spec,knowledge,index);
 if(spec.references?.length||retrieve(index,spec,base.genres).direct)return draft(input,{...options,index});
 const text=[spec.concept,spec.loop,spec.goal,...(spec.experiences?base.experiences.map(x=>x.behavior):[])].filter(Boolean).join(' ');
 const settings={library,encode:options.encode??await encoder(),cacheRoot:options.cacheRoot};
 index.semantic=await search(index,text,settings);
 const specific=index.lessons.filter(r=>!genericHypothesis(r));
 if(specific.length){
  // Search hypotheses separately so failure records cannot masquerade as endorsements.
  const relations=specific.map(r=>({...r,statement:r.hypothesis,evidence:r.id,eligible:true}));
  const ranked=await search({relations},text,settings);
  if(ranked.reason==='candidate')index.lessonHit=ranked.results[0];
 }
 const result=draft(input,{...options,index});
 result.semantic_status=result.design.semantic?'matched':index.semantic.reason==='candidate'?'excluded':index.semantic.reason;
 return result;
}

export function draft(input,{repo=process.cwd(),library,research=true,index,lessons=true,learn=true}={}){
 const spec=typeof input==='string'?{concept:input}:input;
 const d=infer(spec,knowledge,research?(index??graph(library,[],lessons)):null);
 const id=spec.id??'game-'+contractHash(spec).slice(0,12);
 if(typeof id!=='string'||!/^[a-z][a-z0-9-]{0,39}$/.test(id))throw Error('INVALID_PROJECT_ID');
 if(fs.existsSync(path.join(repo,'prototype',id)))d.issues.push('기존 prototype/'+id+' 경로를 보호하려면 새 id를 선택한다.');
 const project=d.issues.length?null:decompose(d,id,repo,{learn,library:library??process.env.HFGS_LESSON_LIBRARY});
 return {id,status:project?'PROPOSED':'BLOCKED',design:d,project,markdown:render(d,project)};
}
export function emit(result,out,repo=process.cwd()){
 const target=path.resolve(out);
 const parent=fs.realpathSync(path.dirname(target));
 const rel=path.relative(fs.realpathSync(repo),path.join(parent,path.basename(target)));
 if(!rel||!(path.isAbsolute(rel)||rel==='..'||rel.startsWith('..'+path.sep)))throw Error('PLAN_OUTSIDE_GAME_REPO_REQUIRED');
 fs.mkdirSync(target,{mode:0o700});
 const put=(name,value)=>fs.writeFileSync(path.join(target,name),typeof value==='string'?value:json(value),{flag:'wx',mode:0o600});
 put('GDD.md',result.markdown);put('design.json',result.design);
 const p=result.project;
 if(!p)return;
 fs.mkdirSync(path.join(target,'tasks'));
 for(const task of p.tasks)put('tasks/'+task.task_id+'.json',task);
 put('plan.json',{...(result.retrieval?{retrieval:result.retrieval}:{}),id:result.id,status:result.status,root:p.root,hierarchy:p.hierarchy,design_sha256:p.design_sha256,steps:p.steps,levels:p.levels,budget:p.serial.budget});
 put('run.json',p.serial);put('parallel.json',p.parallel);
}
async function main(args){
 if(args.length===1&&args[0]==='--catalog'){validateGraph(knowledge);console.log(json(knowledge));return;}
 const options={};
 let research=true,lessons=true,learn=true,semantic='auto';
 let concept;
 for(let i=0;i<args.length;i++){
  const k=args[i];
  if((k==='--semantic'||k==='--no-semantic')&&semantic==='auto'){
   semantic=k==='--semantic'?'required':'off';continue;
  }
  if(k==='--no-learning'&&learn){learn=false;continue;}
  if(k==='--no-lessons'&&lessons){lessons=false;continue;}
  if(k==='--no-research'&&research){research=false;continue;}
  if(!k.startsWith('--')&&concept===undefined){concept=k;continue;}
  if(!['--input','--out','--repo','--library'].includes(k)||options[k]||!args[i+1]||args[i+1].startsWith('--'))throw Error('INVALID_OPTION '+k);
  options[k]=args[++i];
 }
 if(Boolean(concept)===Boolean(options['--input']))throw Error('concept.mjs "컨셉" | --input brief.json [--repo GAME] [--out NEW_DIRECTORY] [--library DIR | --no-research] [--no-lessons] [--no-learning] [--semantic | --no-semantic]');
 const input=concept??JSON.parse(fs.readFileSync(options['--input'],'utf8'));
 const repo=fs.realpathSync(options['--repo']??process.cwd());
 if(!research&&options['--library'])throw Error('CONFLICTING_LIBRARY_OPTIONS');
 if(!research&&semantic==='required')throw Error('CONFLICTING_SEARCH_OPTIONS');
 const result=await draftSemantic(input,{repo,research,lessons,learn,semantic,library:options['--library']});
 // Diagnostic metadata stays outside the approved cards and execution plans.
 const status=result.semantic_status??(!research?'research_disabled':semantic==='off'?'disabled':
  semantic==='auto'&&!installed()?'model_not_installed':'direct_reference');
 result.retrieval={mode:semantic,status,...(result.semantic_status?{model,revision}:{})};
 const out=path.resolve(options['--out']??path.join(repo,'..',result.id+'-plan'));
 emit(result,out,repo);
 console.log(json({out,status:result.status,id:result.id,issues:result.design.issues,warnings:result.design.warnings,
  lessons:result.design.lessons?.length??0,semantic:status,retrieval:result.retrieval,research:result.design.research?.length??0,tasks:result.project?.tasks.length??0,budget:result.project?.serial.budget,levels:result.project?.levels}));
 if(!result.project)process.exitCode=1;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{await main(process.argv.slice(2));}catch(e){console.error(e.message);if(e.message.includes('SEMANTIC_MODEL'))console.error('node scripts/setup-semantic.mjs | --no-semantic');process.exitCode=2;}
}
