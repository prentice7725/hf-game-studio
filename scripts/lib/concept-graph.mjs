import fs from 'node:fs';
import {applyLessons,proposeLesson} from './lesson-store.mjs';
import {retrieve,applyResearch,transfers} from './reference-graph.mjs';
export const knowledge=JSON.parse(fs.readFileSync(new URL('./game-knowledge.json',import.meta.url),'utf8'));
const unique=a=>[...new Set(a)];
const fail=message=>{throw Error(message);};
export function validateGraph(k){
 const ids=new Set();
 for(const item of [...k.genres,...k.experiences,...k.mechanics,...k.systems]){
  if(!/^[a-z][a-z0-9-]*$/.test(item.id)||ids.has(item.id)||!item.name)fail('INVALID_NODE: '+item.id);
  ids.add(item.id);
 }
 const mechanics=new Map(k.mechanics.map(m=>[m.id,m]));
 const check=id=>{if(!mechanics.has(id))fail('UNKNOWN_MECHANIC: '+id);};
 const owners=new Set();
 for(const group of k.systems)for(const id of group.members){
  check(id);
  if(owners.has(id))fail('MULTIPLE_SYSTEMS: '+id);
  owners.add(id);
 }
 if(owners.size!==mechanics.size)fail('MISSING_SYSTEM');
 const visited=new Set();
 function visit(id,trail=[]){
  check(id);
  if(trail.includes(id))fail('DEPENDENCY_CYCLE: '+[...trail,id].join(' -> '));
  if(visited.has(id))return;
  const m=mechanics.get(id);
  if(!m.method||!m.check||!Array.isArray(m.terms))fail('INVALID_METHOD: '+id);
  m.requires.forEach(dep=>visit(dep,[...trail,id]));
  visited.add(id);
 }
 for(const m of k.mechanics)visit(m.id);
 for(const g of k.genres){
  g.defaults.forEach(check);
  if(!k.experiences.some(x=>x.id===g.experience)||!g.loop||!g.goal)fail('INVALID_GENRE: '+g.id);
 }
 for(const x of k.experiences)check(x.suggest);
 for(const [a,b] of k.conflicts){check(a);check(b);}
 for(const [when,a,b] of k.conditional){
  if(!['3d','souls'].includes(when))fail('INVALID_CONDITION');
  check(a);check(b);
 }
 return mechanics;
}

// Keep negation inside the current phrase. A bare 비 in 장비 is part of
// the word, while 비전투 is a compound with an attached negative prefix.
function negated(before){
 if(/(?:^|[^\p{L}\p{N}_])비$/u.test(before))return true;
 const words=before.toLowerCase().trimEnd().split(/\s+/).slice(-7).reverse();
 for(const word of words){
  if(/^(?:no|without|exclude|excludes|excluding|avoid|avoids|avoiding|neither|nor)$/.test(word))return true;
  if(!/^[a-z]+(?:-[a-z]+)*$/.test(word)||/^(?:but|with|and|or|yet|while|instead|then|plus|include|includes|featuring|has|using|to|for|that|where)$/.test(word))break;
 }
 return false;
}

// English genre names are tokens, including the inflections previously
// represented by stems. Keep Korean particles attached to the preceding word.
const variants={
 market:'markets?',tycoon:'tycoons?',rpg:'rpgs?',soulslike:'soulslikes?',
 detective:'detectives?',mystery:'myster(?:y|ies)','visual novel':'visual novels?',story:'stor(?:y|ies)',
 mercenar:'mercenar(?:y|ies)',farm:'farm(?:s|er|ers|ing)?',
 deckbuild:'deckbuild(?:er|ers|ing)?','deck.build':'deck[ -]build(?:er|ers|ing)?',
 rogue:'rogue(?:like|lite)?s?',explor:'explor(?:e|es|er|ers|ing|ation)',
 puzzle:'puzzles?',platformer:'platformers?',expedition:'expeditions?'
};
function genreMatch(text,genre){
 const pattern=genre.match.split('|').map(term=>/^[a-z]/i.test(term)
  ?'\\b(?:'+(variants[term]??term)+')\\b':term).join('|');
 return [...text.matchAll(new RegExp(pattern,'gi'))].some(hit=>!negativeHit(text,hit));
}
function negativeHit(text,hit){
 const before=text.slice(0,hit.index),after=text.slice(hit.index+hit[0].length);
 return negated(before)||/^\s*(?:이|가)\s*(?:아닌|아니라)/.test(after)||
  /^\s*(?:은|는|을|를|이|가|도)?\s*(?:없|금지|제외|불가|하지 않|없이|빼|말고|없는|안 함|미지원|금물)/.test(after);
}

function mentions(text,m){
 const hits=[];
 for(const term of m.terms){
  const pattern=/^[a-z]/.test(term)?'\\b'+term+'\\b':term;
  for(const hit of text.matchAll(new RegExp(pattern,'gi'))){
   hits.push({term,negative:negativeHit(text,hit)});
  }
 }
 return hits;
}

export function infer(spec,k=knowledge,index=null){
 const byId=validateGraph(k);
 if(!spec||typeof spec.concept!=='string'||!spec.concept.trim()||spec.concept.length>4000)fail('INVALID_CONCEPT');
 for(const key of Object.keys(spec))if(!['concept','title','id','engine','dimension','genres','experiences','required','forbidden','loop','goal','references'].includes(key))fail('UNKNOWN_FIELD: '+key);
 for(const key of ['title','loop','goal'])if(spec[key]!==undefined&&(typeof spec[key]!=='string'||!spec[key].trim()))fail('INVALID_'+key);
 for(const key of ['genres','experiences','required','forbidden','references']){
  if(spec[key]!==undefined&&(!Array.isArray(spec[key])||!spec[key].every(v=>typeof v==='string'&&v.trim())))fail('INVALID_LIST: '+key);
 }
 const text=spec.concept.trim(),issues=[],warnings=[],assumptions=[];
 const pick=(list,key)=>spec[key]===undefined?list.filter(x=>key==='genres'?genreMatch(text,x):new RegExp(x.match,'i').test(text))
  :unique(spec[key]).map(id=>list.find(x=>x.id===id)??fail('UNKNOWN_'+key+': '+id));
 const genres=pick(k.genres,'genres');
 const query=index&&retrieve(index,spec,genres.map(g=>g.id));
 for(const id of query?.inferred??[]){
  const genre=k.genres.find(g=>g.id===id);
  genres.push(genre);
  assumptions.push('레퍼런스에서 '+genre.name+' 장르를 제안했다.');
 }
 const experiences=pick(k.experiences,'experiences');
 if(!experiences.length&&spec.experiences===undefined){
  for(const id of unique(genres.map(g=>g.experience)))experiences.push(k.experiences.find(x=>x.id===id));
  if(experiences.length)assumptions.push('경험 목표는 장르에서 제안했다.');
 }
 const dimension=spec.dimension??(/3d|3차원|삼차원/i.test(text)?'3d':'2d');
 const engine=spec.engine??(/\bgodot(?:[34])?\b|고도 엔진/i.test(text)?'godot':/웹|\b(?:browser|phaser(?:3)?|web)\b/i.test(text)?'web':dimension==='3d'?'godot':'web');
 if(!['2d','3d'].includes(dimension)||!['web','godot'].includes(engine))fail('UNSUPPORTED_TARGET');
 if(!spec.engine&&/\b(?:unity(?:3d)?|unreal(?:[45])?|ue[45])\b|유니티|언리얼/i.test(text))issues.push('지원 엔진은 web과 godot이다. 대상 변경 여부를 결정한다.');
 if(!spec.engine)assumptions.push('제안 실행 환경은 '+engine+'이다.');
 if(!spec.dimension&&!/[23]d|[23]차원/i.test(text))assumptions.push('화면 차원은 '+dimension+'로 가정했다.');
 const forbidden=new Set(spec.forbidden??[]),required=new Set(spec.required??[]);
 for(const id of [...required,...forbidden])if(!byId.has(id))fail('UNKNOWN_MECHANIC: '+id);
 const explicit=new Set([...required,...forbidden]);
 for(const m of k.mechanics){
  if(explicit.has(m.id))continue;
  if(m.id==='craft'&&/제작\s*(?:은|을|이)?\s*(?:없|금지|제외|불가)/.test(text))forbidden.add(m.id);
  const hits=mentions(m.id==='combat'?text.replace(/자동\s*전투|전투는 자동|auto\s*battle/gi,' '):text,m);
  if(hits.some(h=>h.negative))forbidden.add(m.id);
  if(hits.some(h=>!h.negative))required.add(m.id);
 }
 const selected=new Map(),links=[],omitted=[];
 const conditions=[dimension,...(/soulslike|소울라이크/i.test(text)?['souls']:[])];
 function add(id,source,mandatory,trail=[]){
  const pending=new Map(),edges=[];
  function expand(key,chain){
   if(forbidden.has(key))return [...chain,key].join(' → ');
   if(chain.includes(key))fail('DEPENDENCY_CYCLE: '+key);
   if(selected.has(key)||pending.has(key))return;
   const m=byId.get(key);
   const deps=[...m.requires,...k.conditional.filter(([c,a])=>conditions.includes(c)&&a===key).map(r=>r[2])];
   for(const dep of unique(deps)){
    const conflict=expand(dep,[...chain,key]);
    if(conflict)return conflict;
    edges.push({from:key,relation:m.requires.includes(dep)?'requires':'requires_if',to:dep});
   }
   pending.set(key,{...m,requires:unique(deps)});
  }
  const problem=expand(id,trail);
  if(problem){
   (mandatory?issues:omitted).push(source+' → '+problem+' (금지 조건)');
   return;
  }
  for(const [key,value] of pending)selected.set(key,value);
  links.push({from:source,relation:mandatory?'requires':'suggests',to:id},...edges);
 }
 for(const id of ['state','input','feedback',...required])add(id,'concept',true);
 const hasAction=[...selected.keys()].some(id=>!['state','input','feedback'].includes(id));
 for(const g of genres)for(const id of g.defaults)add(id,g.id,false);
 for(const x of experiences)add(x.suggest,x.id,false);
 const proposed=proposeLesson(index,query,selected,add);
 const research=query?applyResearch(query,selected,add,links,warnings,required,proposed):[];
 const {lessons,patterns}=applyLessons(index,{genres:genres.map(g=>g.id),required,selected,links,warnings,research});
 const lessonMatch=lessons.some(r=>r.match==='semantic');
 if(lessonMatch)assumptions.push('과거 실험의 유사한 가설을 찾았다. 이번 게임에서 별도로 재검증한다.');
 if(research.some(r=>r.status==='suggested'))assumptions.push('조사에서 제안한 행동은 첫 구간에서 검증할 가설이다.');
 for(const [a,b,note] of k.conflicts)if(selected.has(a)&&selected.has(b)){
  warnings.push(note);links.push({from:a,relation:'conflicts_with',to:b});
 }
 const semanticMatch=research.find(r=>r.match==='semantic'&&['context','suggested'].includes(r.status));
 if(semanticMatch?.status==='suggested'&&semanticMatch.transfer){
  const {mechanic,...method}=transfers[semanticMatch.transfer];
  selected.set(mechanic,{...selected.get(mechanic),...method});
 }
 if(semanticMatch)assumptions.push('플레이 경험 유사도로 찾은 사례다. 소재와 표현은 이 게임에 맞게 설계한다.');
 if(selected.size<=3||(!genres.length&&!hasAction&&!semanticMatch&&!lessonMatch))issues.push('플레이어의 핵심 행동이 불분명하다. required에 메커닉을 지정한다.');
 const viable=genres.filter(g=>g.defaults.every(id=>selected.has(id)));
 const actions=[...selected.values()].filter(m=>!['state','input','feedback'].includes(m.id));
 if(!viable.length&&actions.length)assumptions.push('선택된 행동을 연결한 임시 루프다. 성공 조건을 확인한다.');
 const loop=spec.loop??(viable.length?viable.map(g=>g.loop).join(' / '):actions.map(m=>m.name).join(' → '));
 const goal=spec.goal??(viable.length?viable.map(g=>g.goal).join(' / '):actions.length?'한 회차에서 '+actions.map(m=>m.name).join(', ')+' 행동을 완료하고 결과를 확인한다.':undefined);
 const trials=research.filter(r=>r.status==='suggested'||
  (r.status==='context'&&['title','semantic'].includes(r.match)&&!research.some(x=>x.mechanic===r.mechanic&&x.status==='caution')));
 const probes=unique(trials.map(r=>r.mechanic)).map(id=>({
  mechanic:id,question:selected.get(id).name+' 전후의 결과 차이와 다음 선택의 이유를 플레이어가 설명할 수 있는가?',
  evidence:unique(trials.filter(r=>r.mechanic===id).map(r=>r.evidence))
 }));
 const systems=k.systems.map(s=>({...s,members:s.members.filter(id=>selected.has(id))})).filter(s=>s.members.length);
 for(const s of systems)for(const id of s.members)links.push({from:s.id,relation:'contains',to:id});
 for(const g of genres)if(experiences.some(x=>x.id===g.experience))links.push({from:g.id,relation:'targets',to:g.experience});
 return {version:3,...(lessons.length?{lessons,patterns}:{}),...(semanticMatch||lessonMatch?{semantic:{model:index.semantic.model,revision:index.semantic.revision,
   threshold:index.semantic.threshold,margin:index.semantic.margin}}:{}),...(research.length?{research,probes}:{}),systems,title:spec.title??text.slice(0,64),concept:text,references:spec.references??[],engine,dimension,
  genres:genres.map(g=>g.id),experiences,required:[...required],forbidden:[...forbidden],mechanics:[...selected.values()],
  links,loop,goal,issues,warnings,assumptions,omitted};
}
