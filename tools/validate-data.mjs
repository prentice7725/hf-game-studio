#!/usr/bin/env node
// 게임 데이터 JSON을 스키마로 검사한다. task.mjs의 수용 검사로 돈다.
// 사용법: node tools/hfgs/validate-data.mjs <스키마.json> <데이터.json> [데이터.json ...] [--expect <경로>=<JSON 값> ...]
// --expect: 경로가 가리키는 값이 모두 그 값과 같아야 한다(하나도 없으면 실패). 데이터가 여러 개면 각 파일에 적용한다.
//   예) --expect '/mercenaries/[id=ash]/hire_cost=120'
//   이미 있는 파일을 고치는 작업은 스키마 검사가 처음부터 통과하므로, 바뀔 값을 이것으로 확인해야
//   task.mjs start의 red-first(시작 전 실패 확인)를 통과한다.
// 의존성 없이 돌도록 JSON Schema의 일부만 구현한다:
//   type, enum, const, required, properties, additionalProperties, items, minItems, maxItems,
//   minimum, maximum, exclusiveMinimum, exclusiveMaximum, uniqueItems, oneOf, minLength, maxLength, pattern, $ref(#/$defs/...)
// 게임 데이터용 확장 키워드:
//   x-uniqueBy: "id"          배열 원소의 해당 필드 값이 겹치면 안 된다
//   x-ref: "/nodes/*/id"      문자열 값이 데이터 문서의 그 경로(*는 배열·객체 전체) 값 중 하나여야 한다
// 경로 문법: "/a/*/b"에서 *는 모든 원소, [키=값]은 그 필드가 값과 같은 원소만 고른다(예: /mercenaries/[id=ash]).
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';

const typeOf=v=>v===null?'null':Array.isArray(v)?'array':Number.isInteger(v)?'integer':typeof v;
const isType=(v,t)=>t==='number'?typeof v==='number'&&Number.isFinite(v):t==='integer'?Number.isInteger(v):typeOf(v)===t;

// "/a/*/b", "/a/[id=x]/b" 형식의 경로로 문서에서 값들을 모은다.
export function collect(doc,pointer){
 let cur=[doc];
 for(const part of pointer.split('/').filter(Boolean)){
  const next=[],filter=/^\[([^=\]]+)=(.*)\]$/.exec(part);
  for(const v of cur){
   if(v===null||typeof v!=='object')continue;
   if(part==='*')next.push(...Object.values(v));
   else if(filter)next.push(...Object.values(v).filter(x=>x!==null&&typeof x==='object'&&String(x[filter[1]])===filter[2]));
   else if(Object.hasOwn(v,part))next.push(v[part]);
  }
  cur=next;
 }
 return cur;
}

// "<경로>=<JSON 값>"을 나눈다. 경로의 [키=값] 안에 있는 =는 구분자로 보지 않는다.
export function parseExpect(spec){
 let depth=0;
 for(let i=0;i<spec.length;i++){
  if(spec[i]==='[')depth++;
  else if(spec[i]===']')depth--;
  else if(spec[i]==='='&&depth===0){
   const pointer=spec.slice(0,i),raw=spec.slice(i+1);
   if(!pointer.startsWith('/'))break;
   try{return {pointer,value:JSON.parse(raw)};}
   catch{throw Error(`--expect 값이 JSON이 아님: ${raw} (문자열은 "..."로 감쌀 것)`);}
  }
 }
 throw Error(`--expect 형식은 /경로=JSON값: ${spec}`);
}

export function checkExpect(data,{pointer,value}){
 const found=collect(data,pointer);
 if(!found.length)return [`${pointer}: 값이 없음`];
 const want=JSON.stringify(value);
 return found.filter(v=>JSON.stringify(v)!==want).map(v=>`${pointer}: ${JSON.stringify(v)}, 기대 ${want}`);
}

// Validate the entire schema, including unused properties and alternatives.
// A broken check must never count as a red-first data failure.
const keywords=new Set(('$schema $id $comment title description default examples deprecated readOnly writeOnly '+
 '$ref $defs definitions type enum const minimum maximum exclusiveMinimum exclusiveMaximum '+
 'minLength maxLength pattern properties required additionalProperties items minItems maxItems uniqueItems oneOf x-ref x-uniqueBy').split(' '));
const types=new Set(['array','object','null','boolean','string','integer','number']);
const object=x=>x!==null&&typeof x==='object'&&!Array.isArray(x);
function jsonKey(v){
 if(Array.isArray(v))return '['+v.map(jsonKey).join(',')+']';
 if(object(v))return '{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+jsonKey(v[k])).join(',')+'}';
 return JSON.stringify(v);
}
function resolveRef(root,ref){
 if(typeof ref!=='string'||!ref.startsWith('#/'))throw Error('UNSUPPORTED_SCHEMA: $ref '+ref);
 let v=root;
 for(const token of ref.slice(2).split('/')){
  const key=token.replaceAll('~1','/').replaceAll('~0','~');
  if(!v||!Object.hasOwn(v,key))throw Error('INVALID_SCHEMA: $ref '+ref);
  v=v[key];
 }
 return v;
}
function assertSchema(root){
 const checked=new Set();
 function inspect(s,at,chain=new Set()){
  if(typeof s==='boolean')return;
  const invalid=key=>{throw Error('INVALID_SCHEMA: '+at+' '+key);};
  if(!object(s))invalid('schema');
  if(chain.has(s))invalid('circular $ref');
  if(checked.has(s))return;
  const ancestors=new Set(chain).add(s);
  for(const [k,v] of Object.entries(s)){
   if(!keywords.has(k))throw Error('UNSUPPORTED_SCHEMA: '+at+' '+k);
   if(k==='type'&&(![v].flat().length||Array.isArray(v)&&new Set(v).size!==v.length||![v].flat().every(t=>types.has(t))))invalid(k);
   if(['minimum','maximum','exclusiveMinimum','exclusiveMaximum'].includes(k)&&!Number.isFinite(v))invalid(k);
   if(['minItems','maxItems','minLength','maxLength'].includes(k)&&(!Number.isSafeInteger(v)||v<0))invalid(k);
   if(k==='uniqueItems'&&typeof v!=='boolean')invalid(k);
   if(['pattern','x-ref','x-uniqueBy'].includes(k)&&typeof v!=='string')invalid(k);
   if(k==='pattern')new RegExp(v,'u');
   if(k==='required'&&(!Array.isArray(v)||new Set(v).size!==v.length||v.some(x=>typeof x!=='string')))invalid(k);
   if(k==='enum'&&(!Array.isArray(v)||!v.length))invalid(k);
   if(k==='$ref')inspect(resolveRef(root,v),v,ancestors);
   if(k==='oneOf'){
    if(!Array.isArray(v)||!v.length)invalid(k);
    v.forEach((branch,i)=>inspect(branch,at+'.oneOf['+i+']',ancestors));
   }
  }
  checked.add(s);
  for(const k of ['properties','$defs','definitions']){
   if(!Object.hasOwn(s,k))continue;
   if(!object(s[k]))invalid(k);
   for(const [name,sub] of Object.entries(s[k]))inspect(sub,at+'.'+k+'.'+name);
  }
  for(const k of ['items','additionalProperties'])if(Object.hasOwn(s,k))inspect(s[k],at+'.'+k);
 }
 inspect(root,'$');
}

export function validate(schema,data){
 assertSchema(schema);
 return validatedData(schema,data);
}
function validatedData(schema,data){
 const errors=[];
 const walk=(s,v,at)=>{
  if(s===true)return;
  if(s===false){errors.push(at+': false schema');return;}
  if(s.$ref)walk(resolveRef(schema,s.$ref),v,at);
  if(s.oneOf){
   let matches=0;
   for(const branch of s.oneOf){
    const before=errors.length;
    walk(branch,v,at);
    if(before===errors.length)matches++;
    errors.length=before;
   }
   if(matches!==1)errors.push(at+': oneOf 조건은 정확히 하나만 일치해야 함 ('+matches+'개)');
  }
  if(s.type!==undefined){
   const types=[s.type].flat();
   if(!types.some(t=>isType(v,t))){errors.push(`${at}: ${types.join('|')} 이어야 하는데 ${typeOf(v)}`);return;}
  }
  if(s.enum&&!s.enum.some(x=>jsonKey(x)===jsonKey(v)))errors.push(`${at}: 허용 값(${s.enum.join(', ')})이 아님: ${JSON.stringify(v)}`);
  if(s.const!==undefined&&jsonKey(s.const)!==jsonKey(v))errors.push(`${at}: ${JSON.stringify(s.const)} 이어야 함`);
  if(typeof v==='number'){
   if(s.exclusiveMinimum!==undefined&&v<=s.exclusiveMinimum)errors.push(at+': exclusiveMinimum '+s.exclusiveMinimum);
   if(s.exclusiveMaximum!==undefined&&v>=s.exclusiveMaximum)errors.push(at+': exclusiveMaximum '+s.exclusiveMaximum);
   if(s.minimum!==undefined&&v<s.minimum)errors.push(`${at}: ${v} < 최솟값 ${s.minimum}`);
   if(s.maximum!==undefined&&v>s.maximum)errors.push(`${at}: ${v} > 최댓값 ${s.maximum}`);
  }
  if(typeof v==='string'){
   const length=[...v].length;
   if(s.minLength!==undefined&&length<s.minLength)errors.push(`${at}: 길이 ${length} < ${s.minLength}`);
   if(s.maxLength!==undefined&&length>s.maxLength)errors.push(`${at}: 길이 ${length} > ${s.maxLength}`);
   if(s.pattern!==undefined&&!new RegExp(s.pattern,'u').test(v))errors.push(`${at}: 패턴 ${s.pattern}과 맞지 않음: ${JSON.stringify(v)}`);
   if(s['x-ref']!==undefined&&!collect(data,s['x-ref']).includes(v))errors.push(`${at}: ${JSON.stringify(v)}는 ${s['x-ref']}에 없는 값`);
  }
  if(Array.isArray(v)){
   if(s.minItems!==undefined&&v.length<s.minItems)errors.push(`${at}: 원소 ${v.length}개 < ${s.minItems}`);
   if(s.maxItems!==undefined&&v.length>s.maxItems)errors.push(`${at}: 원소 ${v.length}개 > ${s.maxItems}`);
   if(s.uniqueItems&&new Set(v.map(jsonKey)).size!==v.length)errors.push(at+': uniqueItems 중복');
   if(s.items!==undefined)v.forEach((x,i)=>walk(s.items,x,`${at}[${i}]`));
   if(s['x-uniqueBy']){
    const key=s['x-uniqueBy'],seen=new Set();
    for(const x of v){
     const k=x?.[key];
     if(k===undefined)continue;
     if(seen.has(k))errors.push(`${at}: ${key} 중복: ${JSON.stringify(k)}`);
     seen.add(k);
    }
   }
  }
  if(v&&typeof v==='object'&&!Array.isArray(v)){
   for(const k of s.required??[])if(!Object.hasOwn(v,k))errors.push(`${at}: 필수 필드 없음: ${k}`);
   for(const [k,x] of Object.entries(v)){
    if(s.properties&&Object.hasOwn(s.properties,k))walk(s.properties[k],x,`${at}.${k}`);
    else if(object(s.additionalProperties))walk(s.additionalProperties,x,at+'.'+k);
    else if(s.additionalProperties===false)errors.push(`${at}: 정의되지 않은 필드: ${k}`);
   }
  }
 };
 walk(schema,data,'$');
 return errors;
}

function readJson(file){
 try{return JSON.parse(fs.readFileSync(file,'utf8'));}
 catch(e){throw Error(e.code==='ENOENT'?`파일 없음: ${file}`:`JSON을 읽을 수 없음: ${file}: ${e.message}`);}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 const args=process.argv.slice(2),positional=[],expects=[];
 try{
  for(let i=0;i<args.length;i++){
   if(args[i]==='--expect'){if(args[i+1]===undefined)throw Error('--expect에 값이 없음');expects.push(parseExpect(args[++i]));}
   else positional.push(args[i]);
  }
 }catch(e){console.error(e.message);process.exit(2);}
 const [schemaFile,...files]=positional;
 if(!schemaFile||!files.length){console.error('사용법: validate-data.mjs <스키마.json> <데이터.json> [...] [--expect /경로=JSON값]');process.exit(2);}
 let failed=false;
 try{
  const schema=readJson(schemaFile);
  assertSchema(schema);
  for(const f of files){
   let errors;
   try{const data=readJson(f);errors=[...validatedData(schema,data),...expects.flatMap(x=>checkExpect(data,x))];}catch(e){errors=[e.message];}
   if(errors.length){failed=true;console.error(`FAIL ${f}`);for(const e of errors.slice(0,50))console.error('  '+e);if(errors.length>50)console.error(`  ... 외 ${errors.length-50}건`);}
   else console.log(`OK ${f}`);
  }
 }catch(e){console.error(e.message);process.exit(2);}
 process.exit(failed?1:0);
}
