import {patternConfidence} from './pattern-confidence.mjs';
import {lessons} from './lesson-store.mjs';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {randomUUID} from 'node:crypto';
import {lintResearch} from '../experiment.mjs';
import {contractHash} from './execution.mjs';

const read=file=>JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,''));
const catalog=read(new URL('./game-knowledge.json',import.meta.url));
// Transfer an analogous decision without importing a source game's theme.
export const transfers={
 synergy:{mechanic:'deck',name:'능력 조합',method:'단독 효과와 둘을 함께 썼을 때의 추가 효과를 비교해 보여 준다',
  check:'조건을 만족할 때만 조합 효과가 한 번 발생하고 한 요소를 빼면 원래 효과로 돌아간다'},
 capacity:{mechanic:'inventory',name:'한정된 적재 공간',method:'남은 공간과 물건의 가치를 비교하고 보유하거나 내려놓을 것을 고르게 한다',
  check:'용량을 넘는 적재는 기존 물건을 잃지 않고 거절되며 내려놓은 뒤 다시 시도할 수 있다'}
};
const starter=read(new URL('./reference-seed.json',import.meta.url));
const fail=reason=>{throw Error(reason);};
const norm=s=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
const unique=arr=>[...new Set(arr)];
const label=s=>typeof s==='string'&&norm(s)&&s.length<=120&&!/[\x00-\x1f<>]/.test(s);
export const libraryPath=(env=process.env)=>env.HFGS_LESSON_LIBRARY||path.join(env.HFGS_HOME||path.join(os.homedir(),'.hf-game-studio'),'references-v1');

// The note remains compatible with experiment.mjs. Only explicitly bound findings
// become edges. Never join unrelated games simply because they share a note.
export function edges(packet){
 const {note,bindings}=packet;
 const errors=lintResearch(note);
 if(errors.length)fail('INVALID_RESEARCH: '+errors.join('; '));
 if(!Array.isArray(bindings)||!bindings.length||note.refs.length>8)fail('INVALID_BINDINGS');
 const digest=contractHash(packet);
 const refs=new Map(note.refs.map(r=>{
  const url=new URL(r.url);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||/[\s<>]/.test(r.url))fail('INVALID_SOURCE');
  const date=new Date(r.retrieved_at);
  if(!Number.isFinite(+date)||date.toISOString().slice(0,10)!==r.retrieved_at)fail('INVALID_DATE');
  return [r.id,{...r,url:url.href}];
 }));
 return bindings.map(b=>{
  const {game,aliases=[],genre,mechanic,finding}=b;
  if((b.experience!==undefined&&!label(b.experience))||!label(game)||!Array.isArray(aliases)||!aliases.every(label)||
    Object.keys(b).some(k=>!['game','aliases','genre','mechanic','finding','experience','transfer'].includes(k)))fail('INVALID_GAME_BINDING');
  if(b.transfer!==undefined&&(typeof b.transfer!=='string'||!Object.hasOwn(transfers,b.transfer)||transfers[b.transfer].mechanic!==mechanic))fail('INVALID_TRANSFER');
  if(!catalog.genres.some(g=>g.id===genre))fail('UNKNOWN_GENRE: '+genre);
  if(!catalog.mechanics.some(m=>m.id===mechanic))fail('UNKNOWN_MECHANIC: '+mechanic);
  const f=note.findings.find(x=>x.id===finding);
  if(!f||f.kind==='open'||!f.refs.length)fail('UNSUPPORTED_FINDING: '+finding);
  const sources=unique(f.refs).map(id=>refs.get(id));
  const supported=sources.some(r=>r.evidence_kind!=='inferred');
  return {game,aliases,genre,mechanic,...(b.experience?{experience:b.experience}:{}),...(b.transfer?{transfer:b.transfer}:{}),kind:f.kind,statement:f.statement,sources,
   evidence:digest+'#'+note.id+'/'+finding,eligible:supported&&f.kind==='pattern'};
 });
}

export function graph(dir=libraryPath(),extra=[],includeLessons=true){
 const rows=starter.flatMap(edges);
 if(fs.existsSync(dir)){
  for(const file of fs.readdirSync(dir).sort()){
   if(!/^[a-f0-9]{64}\.json$/.test(file))continue;
   const name=path.join(dir,file);
   if(!fs.lstatSync(name).isFile())fail('INVALID_RECORD: '+file);
   const packet=read(name);
   if(contractHash(packet)+'.json'!==file)fail('REFERENCE_HASH_MISMATCH: '+file);
   rows.push(...edges(packet));
  }
 }
 for(const packet of extra)rows.push(...edges(packet));
 const names=new Map(),records=new Map();
 for(const r of rows){
  const key=norm(r.game);
  for(const alias of [r.game,...r.aliases].map(norm)){
   if(names.has(alias)&&names.get(alias)!==key)fail('AMBIGUOUS_GAME: '+alias);
   names.set(alias,key);
  }
  records.set(contractHash([key,r.genre,r.mechanic,r.evidence]),r);
 }
 const relations=[...records.values()];
 const aliases=new Map();
 for(const [alias,key] of names){
  if(!aliases.has(key))aliases.set(key,[]);
  aliases.get(key).push(alias);
 }
 const games=[...aliases].map(([id,names])=>({id,names}));
 const results=includeLessons?lessons(dir):[];
 return {version:1,games,relations,lessons:results,patterns:patternConfidence(results)};
}

export function ingest(note,bindings,dir=libraryPath()){
 const packet={note,bindings};
 const hash=contractHash(packet);
 const file=path.join(dir,hash+'.json');
 const snapshot=graph(dir,[packet],false);
 if(fs.existsSync(file))return {hash,added:false};
 fs.mkdirSync(dir,{recursive:true,mode:0o700});
 const tmp=file+'.'+randomUUID()+'.tmp';
 try{
  fs.writeFileSync(tmp,JSON.stringify(packet,null,2)+'\n',{flag:'wx',mode:0o600});
  fs.renameSync(tmp,file);
 }finally{fs.rmSync(tmp,{force:true});}
 return {hash,added:true,games:snapshot.games.length,relations:snapshot.relations.length};
}

export function lookup(index,{game,genre,mechanic}={}){
 const id=game&&index.games.find(g=>g.names.includes(norm(game)))?.id;
 return index.relations.filter(r=>(!game||id===norm(r.game))&&(!genre||r.genre===genre)&&(!mechanic||r.mechanic===mechanic));
}

// Retrieve by title first, otherwise by genre. A title can supply a missing
// genre but cannot replace an explicit genre list or a recognized concept.
export function retrieve(index,spec,genres){
 const titles=spec.references??[];
 const text=norm(spec.concept);
 const named=index.games.filter(g=>g.names.some(n=>titles.some(t=>norm(t)===n)||
  (/^[a-z0-9 ]+$/.test(n)?(' '+text.replace(/[^a-z0-9 ]/g,' ')+' ').includes(' '+n+' '):text.includes(n))));
 const unknown=titles.filter(t=>!named.some(g=>g.names.includes(norm(t))));
 const matches=index.relations.filter(r=>named.some(g=>g.id===norm(r.game)));
 const inferred=!genres.length&&spec.genres===undefined?unique(matches.filter(r=>r.eligible).map(r=>r.genre)).slice(0,1):[];
 const ids=[...genres,...inferred];
 const rows=named.length?matches:titles.length?[]:index.relations.filter(r=>ids.includes(r.genre));
 const hit=!titles.length&&!named.length&&index.semantic?.reason==='candidate'?index.semantic.results[0]:null;
 if(hit&&!rows.includes(hit.row))rows.unshift(hit.row);
 return {inferred,unknown,rows,hit,direct:named.length>0,
  cross:named.length||titles.length?[]:index.relations.filter(r=>!ids.includes(r.genre))};
}

// Prefer independent corroboration. Repeated imports and multiple findings
// from the same game do not count as extra games.
export function applyResearch(query,selected,add,links,warnings,required,slotUsed=false){
 // Cross-genre retrieval may explain an existing mechanic, never expand scope.
 const cross=new Set(query.cross.filter(r=>r!==query.hit?.row&&required.has(r.mechanic)&&selected.has(r.mechanic)));
 const groups=new Map();
 const rowsByKey=new Map();
 for(const r of [...query.rows,...cross]){
  if(!rowsByKey.has(r.mechanic))rowsByKey.set(r.mechanic,[]);
  rowsByKey.get(r.mechanic).push(r);
  if(!groups.has(r.mechanic))groups.set(r.mechanic,new Set());
  if(r.eligible)groups.get(r.mechanic).add(norm(r.game));
 }
 const preferred=query.hit?.row.mechanic;
 const ranked=[...groups].sort(([a,x],[b,y])=>Number(b===preferred)-Number(a===preferred)||y.size-x.size||(a<b?-1:a>b?1:0));
 let remaining=slotUsed?0:query.direct?2:1;
 const used=[];
 for(const [key,support] of ranked){
  const rows=rowsByKey.get(key);
  if(key===preferred)rows.sort((a,b)=>Number(b===query.hit.row)-Number(a===query.hit.row));
  const caution=rows.some(r=>r.kind==='anti-pattern');
  const existing=selected.has(key);
  if(!existing&&support.size&&!caution&&remaining){
   add(key,'reference:'+rows.find(r=>r.eligible).evidence,false);
   if(selected.has(key))remaining--;
  }
  const shortlist=[...rows.filter(r=>r.kind==='anti-pattern').slice(0,1),
   ...rows.filter(r=>r.eligible).slice(0,3),...rows.filter(r=>r.kind==='pattern'&&!r.eligible).slice(0,1)];
  for(const r of shortlist){
   if(!selected.has(key)&&!caution)continue;
   const status=r.kind==='anti-pattern'?'caution':!r.eligible?'inferred':!selected.has(key)?'held':existing?'context':'suggested';
   const semantic=r===query.hit?.row;
   used.push({...r,status,...(semantic?{similarity:query.hit.score}:{}),match:semantic?'semantic':query.direct?'title':cross.has(r)?'mechanic':'genre'});
   const node='game:'+norm(r.game);
   links.push({from:node,relation:'classified_as',to:r.genre,evidence:r.evidence},
    {from:node,relation:status==='caution'?'cautions':r.eligible?'uses':'hypothesis',to:key,evidence:r.evidence});
  }
  if(caution)warnings.push(key+' 관련 반례가 있다. 조사 근거를 검토한다.');
 }
 for(const game of query.unknown)warnings.push('조사 기록 없음 — '+game);
 return used;
}
