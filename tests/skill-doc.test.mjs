// 리드 스킬 문서 테스트. SKILL.md는 언제나 필요한 것만 담고, 상황별 상세는 docs/lead/로 가리킨다.
// 문서가 다시 불어나거나, 가리키는 문서가 없어지거나, 어디서도 가리키지 않는 문서가 생기는 것을 막는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {STUDIO_ROOT,loadKinds} from '../scripts/task.mjs';

const read=f=>fs.readFileSync(path.join(STUDIO_ROOT,f),'utf8');
const links=text=>[...text.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map(m=>m[1]).filter(l=>!/^[a-z]+:/i.test(l));
const skill=read('SKILL.md');
const leadDocs=fs.readdirSync(path.join(STUDIO_ROOT,'docs','lead')).filter(f=>f.endsWith('.md')).sort();

test('SKILL.md: 언제나 읽는 문서는 12KB를 넘지 않는다',()=>{
 // 상세를 여기에 다시 적지 않는다. 특정 상황에만 필요한 내용은 docs/lead/에 두고 "필요할 때 읽는 문서" 표에 줄을 더한다.
 assert.ok(Buffer.byteLength(skill)<=12*1024,`SKILL.md가 ${Buffer.byteLength(skill)}바이트: 상세는 docs/lead/로 옮길 것`);
});

test('SKILL.md: 가리키는 문서가 모두 있고, docs/lead의 문서는 모두 표에 있다',()=>{
 for(const l of links(skill))assert.ok(fs.existsSync(path.join(STUDIO_ROOT,l)),`없는 문서를 가리킴: ${l}`);
 const pointed=new Set(links(skill).filter(l=>l.startsWith('docs/lead/')).map(l=>path.basename(l)));
 assert.deepEqual([...pointed].sort(),leadDocs,'docs/lead의 문서와 "필요할 때 읽는 문서" 표가 같아야 한다');
});

test('docs/lead: 문서마다 읽을 때가 적혀 있고, 안의 상대 링크가 깨지지 않는다',()=>{
 assert.ok(leadDocs.length>0);
 for(const f of leadDocs){
  const text=read(`docs/lead/${f}`);
  assert.match(text,/^# .+\r?\n/,f);
  assert.match(text,/^\*\*읽을 때:\*\* .+/m,`${f}: 읽을 때가 없음`);
  for(const l of links(text))assert.ok(fs.existsSync(path.join(STUDIO_ROOT,'docs','lead',l)),`${f}: 없는 문서를 가리킴: ${l}`);
 }
});

test('SKILL.md: 경계와 작업 흐름의 명령, 모든 작업 종류가 남아 있다',()=>{
 // 줄이면서 빠지면 안 되는 것: 리드가 지킬 경계와 작업마다 부르는 명령.
 for(const kept of [/커밋·푸시는 사용자가 시킬 때만/,/검사 기준 파일은 고치지 않는다/,/`scope\.paths` 안에서만/,/--sha256 HASH --approved`는 사용자의 승인/,/전문가는 읽기 전용/,/통째로 읽지 않는다/,/요청이 설계 문서와 어긋나면 사용자가 정한다/,/HFGS_HOST=codex\|agy\|gemini/,
  /setup\.mjs \$REPO/,/task\.mjs start TASK\.json/,/task\.mjs verify TASK\.json/,/task\.mjs check/,/task\.mjs hold/,/consult\.mjs write/,/consult\.mjs review --task/,/consult\.mjs dispose/,/assets\.mjs generate/])
  assert.match(skill,kept);
 for(const kind of Object.keys(loadKinds().kinds))assert.match(skill,new RegExp(`^\\| ${kind} \\|`,'m'),`작업 종류 표에 ${kind}가 없음`);
});
