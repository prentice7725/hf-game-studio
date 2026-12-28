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
 const pointed=new Set(links(skill.split('## 필요할 때 읽는 문서').at(-1)).filter(l=>l.startsWith('docs/lead/')).map(l=>path.basename(l)));
 assert.deepEqual([...pointed].sort(),leadDocs,'docs/lead의 문서와 "필요할 때 읽는 문서" 표가 같아야 한다');
});

test('docs/lead: 문서마다 읽을 때가 적혀 있고, 안의 상대 링크가 깨지지 않는다',()=>{
 assert.ok(leadDocs.length>0);
 for(const f of leadDocs){
  const text=read(`docs/lead/${f}`);
  assert.ok(Buffer.byteLength(text)<=40*1024,f+' exceeds 40 KiB');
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

const guides=leadDocs.map(name=>'docs/lead/'+name).concat('docs/dream-loop.md');
test('guide sections linked from entry points and other guides exist',()=>{
 const issues=[];
 const slug=s=>s.toLowerCase().trim().replace(/[^\p{L}\p{N}_ -]/gu,'').replaceAll(' ','-');
 for(const file of [...guides,'SKILL.md','README.md','README.en.md','README.ja.md','GLOSSARY.md','docs/reference.md','CHANGELOG.md']){
  for(const [,relative,anchor] of read(file).matchAll(/\]\(([^\s:#)]*?)#([^\s)]+)\)/g)){
   const target=relative?path.join(path.dirname(file),relative):file;
   const headings=[...read(target).matchAll(/^#+ (.+)$/gm)].map(m=>slug(m[1]));
   if(!headings.includes(anchor.toLowerCase()))issues.push(file+' → '+relative+'#'+anchor);
  }
 }
 assert.deepEqual(issues,[]);
});

test('script inventory and release examples follow the distribution',()=>{
 const scripts=fs.readdirSync(path.join(STUDIO_ROOT,'scripts')).filter(f=>f.endsWith('.mjs')).sort();
 const inventory=read('docs/reference.md').split('\nscripts/')[1]?.split('  lib/')[0];
 assert.ok(inventory);
 const listed=[...inventory.matchAll(/^  ([\w-]+\.mjs) +/gm)].map(m=>m[1]);
 assert.deepEqual(listed.sort(),scripts);
 const version=JSON.parse(read('package.json')).version;
 assert.ok(read('CHANGELOG.md').includes('## '+version));
 for(const file of ['README.md','README.en.md','README.ja.md'])assert.ok(read(file).includes('hf-studio-'+version),file);
});

test('PowerShell procedures have matching Bash commands and options',()=>{
 const flags=body=>[...body.matchAll(/(?:--[a-z][\w-]*|\b(?:bind-png|host-hold|host-answer|consent-plan|budget-request|budget-approve|budget-status|approval-request|approval-approve|approval-revoke)\b)/g)].map(m=>m[0]).sort();
 for(const file of guides){
  const doc=read(file).replaceAll('\r\n','\n');
  for(const m of doc.matchAll(/```powershell\n([^]*?)\n```/g)){
   const bash=doc.slice(m.index+m[0].length).match(/^\s*```bash\n([^]*?)\n```/);
   assert.ok(bash,file+' missing Bash counterpart for '+m[1].split('\n')[0]);
   assert.deepEqual(flags(bash[1]),flags(m[1]),file);
  }
 }
});

test('documented experiment mode uses a real card binding and a separate completion result',()=>{
 const doc=read('docs/lead/experiments.md');
 const {execution}=JSON.parse(doc.match(/```json\s+([^]*?)```/)[1]);
 assert.equal(execution.version,1);
 assert.equal(execution.mode,'EXPERIMENT');
 assert.match(execution.experiment,/^design\/experiments\/EXP-\d+.*\.json$/);
 for(const step of ['task.mjs verify','experiment_result','task.mjs finish','experiment.mjs close'])assert.ok(doc.includes(step),step);
});

test('basic review precedes policy details and the policy CLI examples stay current',()=>{
 const doc=read('docs/lead/consult.md'),policy=read('docs/lead/review-policy.md');
 assert.match(doc,/^## 작업 리뷰 시작$/m);
 assert.match(doc,/preflight --task[^]*review --task/);
 assert.match(doc,/\]\(review-policy\.md\)/);
 const usage=read('scripts/review-policy.mjs').match(/Usage: review-policy\.mjs ([^']+)/)[1];
 for(const command of usage.split(' | ')){
  const [name,...args]=command.split(' ');
  const invocations=[...policy.matchAll(/^#? ?node (?:".*?review-policy\.mjs"|"?\$policyCli"?) (.+)$/gm)]
   .map(m=>m[1].trim().split(/\s+/)).filter(([cmd])=>cmd===name);
  assert.ok(invocations.length>=2,name);
  for(const [, ...values] of invocations)assert.equal(values.length,args.length,name);
 }
});
