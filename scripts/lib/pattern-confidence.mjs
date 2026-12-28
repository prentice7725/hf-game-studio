import {contractHash} from './execution.mjs';

// Rebuild from verified lessons on every read. Do not introduce a second
// writable score store or count semantic similarity as experimental support.
const hypothesisOf=row=>row.hypothesis.normalize('NFC').trim().replace(/ +/g,' ');
export const patternId=row=>contractHash([row.genre,row.mechanic,hypothesisOf(row)]);

export const integrationHypothesis='시작부터 목표 달성과 재시작까지 진행할 수 있다.';
export const experienceHypothesis='사용자 플레이에서 의도한 경험이 확인된다.';
export function genericHypothesis(row){
 const text=hypothesisOf(row);
 return text.endsWith('의 사전 기대 조건을 만족한다.')||[integrationHypothesis,experienceHypothesis].some(t=>text===t||text.endsWith(' · '+t));
}

const guidance={
 replicated:'기존 설계를 기준안으로 삼고 새 조건에서도 효과가 유지되는지 확인한다.',
 tentative:'작은 사례에서 먼저 재현하고 적용 전후의 차이를 기록한다.',
 mixed:'지지와 반례가 나온 조건을 나눠 같은 초기 상태에서 두 결과를 비교한다.',
 refuted:'기각된 조건을 회귀 사례로 남기고 대안과 비교한다.',
 unknown:'측정 기준을 먼저 정하고 결론을 내리기 전에 다시 측정한다.',
 transfer:'다른 장르의 사례이므로 이번 게임에서도 같은 효과가 있는지 별도로 검증한다.'
};
export const advice=action=>guidance[action];

// Projects sharing a proof form one voting unit, including transitive copies.
// An experiment ID alone is local to its project (e.g. EXP-001).
function units(rows){
 const parent=new Map(),owner=new Map();
 function root(p){
  if(!parent.has(p))parent.set(p,p);
  while(parent.get(p)!==p){
   parent.set(p,parent.get(parent.get(p)));
   p=parent.get(p);
  }
  return p;
 }
 for(const r of rows){
  if(owner.has(r.proof))parent.set(root(r.project),root(owner.get(r.proof)));
  owner.set(r.proof,r.project);
 }
 const groups=new Map();
 for(const r of rows){
  const key=root(r.project);
  if(!groups.has(key))groups.set(key,new Set());
  groups.get(key).add(r.outcome);
 }
 return groups.values();
}

function summarize(id,rows){
 const {genre,mechanic}=rows[0],hypothesis=hypothesisOf(rows[0]);
 const votes={supported:0,refuted:0,mixed:0,inconclusive:0};
 for(const outcomes of units(rows)){
  const yes=outcomes.has('supported'),no=outcomes.has('refuted');
  votes[yes&&no?'mixed':yes?'supported':no?'refuted':'inconclusive']++;
 }
 const {supported:s,refuted:f,mixed:m}=votes;
 const n=s+f+m;
 // Laplace smoothing, mixed units split one vote. This is directional
 // support, not the probability that a player will enjoy the next game.
 const generic=genericHypothesis(rows[0]);
 const criteria=new Set(rows.map(r=>r.falsified_if?.normalize('NFC').trim()).filter(Boolean));
 const score=n&&!generic&&criteria.size<=1?Math.round(100*(1+s+m/2)/(2+n)):null;
 const played=rows.some(r=>r.outcome==='supported'&&r.kind!=='sim');
 const limits=[];
 if(s<3)limits.push('지지 묶음 3개 미만');
 if(!played)limits.push('시뮬레이션 외 지지 없음');
 if(criteria.size>1)limits.push('반증 조건이 서로 다름');
 if(generic)limits.push('포괄적 기본 가설');
 if(rows.some(r=>r.outcome==='inconclusive'))limits.push('판단 유보 기록 있음');
 let level=limits.length?'tentative':'replicated';
 if(!n)level='unknown';
 else if(m||(s&&f))level='mixed';
 else if(f)level='refuted';
 return {id,genre,mechanic,hypothesis,level,score,votes,played,generic,
  ...(level==='tentative'?{limits}:{}),
  playtest:rows.some(r=>['playtest','prototype','godot'].includes(r.kind)),
  human:rows.some(r=>r.kind.startsWith('human')),records:rows.length,evidence:rows.map(r=>r.id).sort()};
}

export function patternConfidence(rows){
 const groups=new Map();
 for(const row of rows){
  const id=patternId(row);
  if(!groups.has(id))groups.set(id,[]);
  groups.get(id).push(row);
 }
 return [...groups].map(([id,group])=>summarize(id,group)).sort((a,b)=>a.id.localeCompare(b.id));
}

export function planPatterns(patterns,genres){
 return patterns.map(p=>{
  const transfer=!genres.includes(p.genre);
  const action=transfer&&p.level==='replicated'?'transfer':p.level;
  return {...p,transfer,action};
 });
}
