// 변경 종류 보고(관측 전용): verify가 작업이 들인 구조 변경을 알려 주되 통과 여부는 바꾸지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync,spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {plan,start,verify,stateFile} from '../scripts/task.mjs';
import {classifyChanges,judgeChanges,changeReport,describeChanges,decide,CHANGE_PROFILES,UNVERIFIED} from '../scripts/lib/change-report.mjs';

const cli=fileURLToPath(new URL('../scripts/task.mjs',import.meta.url));
function gameRepo(t,files={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-change-'));
 const git=(...a)=>execFileSync('git',['-C',dir,...a],{stdio:'pipe'});
 git('init','-q');git('config','user.email','t@example.invalid');git('config','user.name','t');
 write(dir,{'src/character.mjs':'export function createCharacter(name){\n  return {name,level:1};\n}\n','package.json':'{"dependencies":{}}\n',...files});
 git('add','.');git('commit','-q','-m','init');
 const env={...process.env,CLAUDE_CODE_SESSION_ID:'',HFGS_HOST:'claude',HFGS_HOST_MODEL:'claude-opus-5-5',HFGS_HOME:fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-home-'))};
 t.after(()=>{fs.rmSync(dir,{recursive:true,force:true});fs.rmSync(env.HFGS_HOME,{recursive:true,force:true});});
 return {dir,git,env};
}
function write(dir,files){for(const [rel,text] of Object.entries(files)){fs.mkdirSync(path.dirname(path.join(dir,rel)),{recursive:true});fs.writeFileSync(path.join(dir,rel),text);}}
const HP_CHECK=`node -e "import('./src/character.mjs').then(m=>process.exit(m.createCharacter('a').hp===10?0:1))"`;
const task=(extra={})=>({task_id:'HP1',kind:'code',objective:'캐릭터에 HP를 넣는다',scope:{paths:['src/character.mjs','src/ecs/world.mjs','src/ecs/component.mjs','package.json']},success_criteria:['AC1: createCharacter가 hp 10을 준다'],context_docs:[],acceptance_commands:[HP_CHECK],...extra});
const MINIMAL={'src/character.mjs':'export function createCharacter(name){\n  return {name,level:1,hp:10};\n}\n'};
// 같은 요청에 범용 ECS와 의존성을 덧붙인 풀이. 검사는 통과한다.
const OVERBUILT={...MINIMAL,'src/ecs/world.mjs':'export class World{}\n','src/ecs/component.mjs':'export class Component{}\n','package.json':'{"dependencies":{"bitecs":"^0.3.0"}}\n'};

test('표는 세 작업 유형이고 PATCH가 가장 좁다',()=>{
 assert.deepEqual(CHANGE_PROFILES,['PATCH','FEATURE','ARCHITECTURE']);
 assert.equal(decide('PATCH','new_dependency'),'blocked');
 assert.equal(decide('FEATURE','new_dependency'),'approval');
 assert.equal(decide('PATCH','new_module'),'conditional');
 for(const p of CHANGE_PROFILES)assert.equal(decide(p,'unrequested_feature'),'blocked');
});

test('기존 코드만 고친 작업: 구조 변경이 없고 verify 출력에도 알림이 없다',t=>{
 const {dir,env}=gameRepo(t);
 start(task(),{repo:dir,env,host:'claude'});
 write(dir,MINIMAL);
 const r=verify(task(),{repo:dir,env});
 assert.equal(r.ok,true,JSON.stringify(r.errors));
 assert.deepEqual(r.structure.changes,[]);
 assert.equal(r.structure.judgement.ok,true);
 assert.equal(r.structure.fits,'PATCH');
 assert.deepEqual(r.structure.unverified,UNVERIFIED);
 assert.deepEqual(describeChanges(r.structure),[]);
});

test('HP 요청에 ECS와 의존성을 덧붙이면 verify는 통과하고, 무엇이 들어왔는지 알려 준다',t=>{
 const {dir,env}=gameRepo(t);
 start(task(),{repo:dir,env,host:'claude'});
 write(dir,OVERBUILT);
 const r=verify(task(),{repo:dir,env});
 assert.equal(r.ok,true,'구조 변경은 통과 여부를 바꾸지 않는다: '+JSON.stringify(r.errors));
 assert.deepEqual(r.structure.changes.map(c=>`${c.type}:${c.path}`).sort(),['new_dependency:package.json','new_source_file:src/ecs/component.mjs','new_source_file:src/ecs/world.mjs']);
 assert.equal(r.structure.judgement.ok,false);
 assert.deepEqual(describeChanges(r.structure),[
  '차단(PATCH): new_dependency package.json (bitecs (dependencies))',
  '조건부(필요를 설명할 것): new_source_file src/ecs/component.mjs',
  '조건부(필요를 설명할 것): new_source_file src/ecs/world.mjs']);
 assert.equal(r.structure.fits,null);
 // 작업 기록에도 남는다.
 const saved=JSON.parse(fs.readFileSync(stateFile('HP1',env),'utf8'));
 assert.equal(saved.verify.structure.judgement.blocked[0].detail,'bitecs (dependencies)');
 // 명령줄 출력: 통과 안내와 함께 알림이 나온다.
 const file=path.join(env.HFGS_HOME,'task.json');
 fs.writeFileSync(file,JSON.stringify(task()));
 const shown=spawnSync(process.execPath,[cli,'verify',file,'--repo',dir],{encoding:'utf8',env});
 assert.equal(shown.status,0,shown.stderr);
 assert.match(shown.stdout,/구조 변경\(알림, 통과 여부와 무관\):\n\s+차단\(PATCH\): new_dependency package\.json/);
 assert.match(shown.stdout,/verify 통과/);
});

test('작업 유형을 적으면 그 표로 본다: FEATURE에서는 의존성이 승인 필요가 되고 새 파일은 허용이다',t=>{
 const {dir,env}=gameRepo(t);
 const feature=task({change_profile:'FEATURE'});
 assert.equal(plan(feature,{repo:dir,host:'claude'}).change_profile,'FEATURE');
 assert.equal('change_profile' in plan(task(),{repo:dir,host:'claude'}),false);
 assert.throws(()=>plan(task({change_profile:'HUGE'}),{repo:dir,host:'claude'}),/change_profile은 PATCH, FEATURE, ARCHITECTURE 중 하나/);
 start(feature,{repo:dir,env,host:'claude'});
 write(dir,OVERBUILT);
 const r=verify(feature,{repo:dir,env});
 assert.equal(r.ok,true);
 assert.equal(r.structure.profile_declared,'FEATURE');
 assert.deepEqual(describeChanges(r.structure),['승인 필요(FEATURE): new_dependency package.json (bitecs (dependencies))']);
});

test('분류: 새 테이블과 내보내기 변경을 찾고, 테스트 경로와 삭제된 파일은 세지 않는다',t=>{
 const {dir,git}=gameRepo(t,{'db/schema.sql':'CREATE TABLE heroes (id INTEGER);\n','src/api.mjs':'export const gone=1;\n'});
 write(dir,{'db/schema.sql':'CREATE TABLE heroes (id INTEGER, hp INTEGER);\nCREATE TABLE hero_history (id INTEGER);\n','src/api.mjs':'export const fresh=1;\n','test/seed.sql':'CREATE TABLE scratch (id INTEGER);\n','scripts/rules/hp.gd':'extends RefCounted\n'});
 fs.rmSync(path.join(dir,'src','character.mjs'));
 const head=String(git('rev-parse','HEAD')).trim();
 const found=classifyChanges(dir,['db/schema.sql','src/api.mjs','test/seed.sql','scripts/rules/hp.gd','src/character.mjs'],{base:head});
 assert.deepEqual(found.changes.map(c=>`${c.type}:${c.detail}`).sort(),['new_source_file:added','new_table:hero_history','public_api_change:export added: fresh','public_api_change:export removed: gone']);
 assert.equal(found.changes.find(c=>c.type==='new_source_file').path,'scripts/rules/hp.gd');
 assert.equal(judgeChanges('PATCH',found).blocked[0].detail,'hero_history');
 assert.equal(changeReport(dir,{changed:['scripts/rules/hp.gd'],base:head}).fits,'PATCH');
});
