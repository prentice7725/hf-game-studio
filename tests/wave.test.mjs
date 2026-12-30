import {dashboard} from '../scripts/dashboard.mjs';
import {sealReview} from '../scripts/lib/review-receipt.mjs';
// 웨이브 테스트. 작업을 웨이브로 나누는 규칙(after, 검사 기준, 범위 겹침, 레인)과,
// 실제 git 저장소에서 워크트리를 열고(open) 작업을 본 트리로 들이고(land) 지우는(close) 흐름을 본다.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {gitOut,waves,strands,writeSet,worktreePath,ignoredDirs,open,land,close,reviewGap} from '../scripts/wave.mjs';
import {recordEvidence,plan,start,verify,readState,STUDIO_ROOT} from '../scripts/task.mjs';

const T=(id,o={})=>({id,after:[],writes:[`${id}.txt`],criteria:[],lanes:[],...o});
const shape=w=>w.map(x=>x.map(t=>t.id));

test('waves: after, 다른 작업이 쓰는 검사 기준, 범위 겹침이 순서를 만든다',()=>{
 assert.deepEqual(shape(waves([T('a'),T('b'),T('c')])),[['a','b','c']]);
 assert.deepEqual(shape(waves([T('a'),T('b',{after:['a']}),T('c',{after:['b']}),T('d')])),[['a','d'],['b'],['c']]);
 // 목록의 순서와 상관없이 기준을 쓰는 작업이 먼저다.
 const w=waves([T('ui',{criteria:['design/x.schema.json']}),T('schema',{writes:['design/x.schema.json']})]);
 assert.deepEqual(shape(w),[['schema'],['ui']]);
 assert.match(w[1][0].waits[0].why,/검사 기준 design\/x\.schema\.json를 schema가 씀/);
 // 겹치면 목록의 앞 작업이 먼저다.
 const o=waves([T('a',{writes:['data/m.json']}),T('b',{writes:['data/m.json','b.txt']})]);
 assert.deepEqual(shape(o),[['a'],['b']]);
 assert.match(o[1][0].waits[0].why,/범위 겹침\(data\/m\.json\)/);
});

test('waves: 이미 순서가 정해진 작업에는 겹침으로 순서를 더하지 않고, 서로 기다리면 거절한다',()=>{
 // u가 x를 거쳐 t 뒤에 온다. u와 t의 범위가 겹쳐도 "t는 u 뒤"를 더하면 안 된다(서로를 기다리게 된다).
 const w=waves([T('u',{after:['x'],writes:['s.txt']}),T('x',{after:['t']}),T('t',{writes:['s.txt']})]);
 assert.deepEqual(shape(w),[['t'],['x'],['u']]);
 assert.throws(()=>waves([T('a',{after:['b']}),T('b',{after:['a']})]),/WAVE_CYCLE: .*a → b → a|WAVE_CYCLE: .*b → a → b/);
 assert.throws(()=>waves([T('a',{after:['gone']})]),/WAVE_DEP_PENDING: a의 after에 있는 gone/);
 assert.deepEqual(shape(waves([T('a',{after:['gone']})],{done:id=>id==='gone'})),[['a']]);
});

test('strands: 레인을 나눠 쓰는 작업은 한 갈래로 묶여 차례로 한다',()=>{
 const s=strands([T('data'),T('p1',{lanes:['asset-pipeline']}),T('ui',{lanes:['local-server']}),T('p2',{lanes:['asset-pipeline']}),T('code')]);
 assert.deepEqual(s.map(x=>x.tasks.map(t=>t.id)),[['data'],['ui'],['p1','p2'],['code']]);
 // 두 레인을 다 쓰는 작업이 끼면 두 묶음이 하나가 된다.
 const m=strands([T('a',{lanes:['x']}),T('b',{lanes:['y']}),T('c',{lanes:['x','y']})]);
 assert.deepEqual(m.map(x=>x.tasks.map(t=>t.id)),[['a','b','c']]);
});

test('writeSet: allow_out_of_scope를 더하고 Godot의 .uid·.import는 원래 파일로 본다',()=>{
 assert.deepEqual(writeSet({scope:['scripts/a.gd','./data/x.json'],allow_out_of_scope:['scripts/a.gd.uid','assets/p.png.import']}),['scripts/a.gd','data/x.json','assets/p.png']);
});

// 커밋이 있는 git 저장소에 설계 템플릿과 검사 도구를 깐 것. 상태와 워크트리는 임시 HFGS_HOME에 둔다.
function gameRepo(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-wave-'));
 const git=(...a)=>execFileSync('git',['-C',dir,...a],{stdio:'pipe',encoding:'utf8'});
 git('init','-q');git('config','user.email','t@example.invalid');git('config','user.name','t');
 fs.cpSync(path.join(STUDIO_ROOT,'templates','design'),path.join(dir,'design'),{recursive:true});
 fs.cpSync(path.join(STUDIO_ROOT,'tools'),path.join(dir,'tools','hfgs'),{recursive:true});
 fs.writeFileSync(path.join(dir,'.gitignore'),'node_modules/\n.godot/\n');
 fs.mkdirSync(path.join(dir,'src'));fs.writeFileSync(path.join(dir,'src','old.txt'),'old');
 git('add','.');git('commit','-q','-m','init');
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-home-')),env={...process.env,CLAUDE_CODE_SESSION_ID:'',HFGS_HOST:'claude',HFGS_HOST_MODEL:'claude-opus-5-5',HFGS_HOME:home};
 t.after(()=>{fs.rmSync(dir,{recursive:true,force:true});fs.rmSync(home,{recursive:true,force:true});});
 // 작업 파일은 저장소 밖에 둔다. 수용 검사는 그 파일에 기대하는 글자가 있는지 본다.
 const task=(id,file,text,extra={})=>{
  const input={task_id:id,kind:'code',objective:`write ${file}`,scope:{paths:[file]},success_criteria:[`AC1: ${file} contains ${text}`],
   acceptance_commands:[['node','-e',`process.exit(require('fs').existsSync(${JSON.stringify(file)})&&require('fs').readFileSync(${JSON.stringify(file)},'utf8').includes(${JSON.stringify(text)})?0:1)`]],...extra};
  const f=path.join(home,`${id}.json`);
  fs.writeFileSync(f,JSON.stringify(input));
  return {input,file:f};
 };
 // 워크트리에서 작업 하나를 끝까지: start → 파일 쓰기 → verify.
 const work=(x,text)=>{
  const wt=worktreePath(dir,x.input.task_id,env),file=x.input.scope.paths[0];
  start(x.input,{repo:wt,env,restart:true});
  fs.mkdirSync(path.dirname(path.join(wt,file)),{recursive:true});
  fs.writeFileSync(path.join(wt,file),text);
  const r=verify(x.input,{repo:wt,env});
  assert.equal(r.ok,true,JSON.stringify(r.errors)+JSON.stringify(r.failed)+JSON.stringify(r.static_failed));
  return wt;
 };
 // 리뷰 보고서(consult.mjs review가 남기는 것)를 흉내 낸다.
 let n=0;
 const review=(id,{verdict='pass',findings=[]}={})=>{
  // 리뷰는 그 작업의 마지막 verify 바로 뒤에 한 것으로 적는다(여러 번 부르면 뒤에 부른 것이 더 나중).
  const at=new Date(Date.parse(readState(id,env).verify.at)+(++n)).toISOString();
  fs.mkdirSync(path.join(home,'reviews'),{recursive:true});
  const state=readState(id,env);
  const report={kind:'review',task_id:id,verification_id:state.verify.id,base:state.verify.base,coverage:'FULL',created_at:at,repo:worktreePath(dir,id,env),verdict,findings};
  sealReview(home,report);
  fs.writeFileSync(path.join(home,'reviews',`${at.replace(/[:.]/g,'-')}-review-codex.json`),JSON.stringify(report));
 };
 return {dir,git,env,home,task,work,review};
}

test('open: 본 트리가 깨끗하고 작업끼리 기다릴 것이 없을 때만 작업마다 워크트리를 만든다',t=>{
 const {dir,git,env,task}=gameRepo(t);
 const a=task('W-a','src/a.txt','A'),b=task('W-b','src/b.txt','B'),c=task('W-c','src/c.txt','C',{after:['W-a']});
 fs.writeFileSync(path.join(dir,'note.txt'),'x');
 assert.throws(()=>open([a.file,b.file],{repo:dir,env}),/WAVE_DIRTY: 본 트리에 커밋 안 된 변경 1개\(note\.txt\)/);
 fs.rmSync(path.join(dir,'note.txt'));
 assert.throws(()=>open([a.file,c.file],{repo:dir,env}),/WAVE_NOT_INDEPENDENT: .*W-c는 W-a 뒤\(after\)/);
 assert.throws(()=>open([c.file],{repo:dir,env}),/WAVE_DEP_PENDING/);
 const r=open([a.file,b.file],{repo:dir,env});
 assert.equal(r.head,git('rev-parse','HEAD').trim());
 assert.equal(r.strands.length,2);
 for(const w of r.worktrees){
  assert.equal(w.path,worktreePath(dir,w.task_id,env));
  assert.ok(fs.existsSync(path.join(w.path,'design','gdd.md')),'워크트리에 추적되는 파일이 있다');
  assert.equal(execFileSync('git',['-C',w.path,'rev-parse','HEAD'],{encoding:'utf8'}).trim(),r.head);
  // 브랜치를 만들지 않는다.
  assert.throws(()=>execFileSync('git',['-C',w.path,'symbolic-ref','-q','HEAD'],{stdio:'pipe'}));
  assert.match(w.start_command,/task\.mjs start .*W-[ab]\.json --repo .*W-[ab]$/);
 }
 assert.deepEqual(git('status','--porcelain').trim(),'','본 트리는 그대로다');
 // 다시 열어도 같은 워크트리를 쓴다.
 assert.deepEqual(open([a.file,b.file],{repo:dir,env}).worktrees.map(w=>w.reused),[true,true]);
 // 워크트리 안에서는 웨이브를 열지 않는다.
 assert.throws(()=>open([a.file],{repo:r.worktrees[0].path,env}),/--repo가 워크트리임/);
});

test('ignoredDirs: 워크트리에 따라오지 않는 무시된 폴더와 다시 만드는 명령',t=>{
 const {dir}=gameRepo(t);
 fs.mkdirSync(path.join(dir,'node_modules','x'),{recursive:true});fs.writeFileSync(path.join(dir,'node_modules','x','i.js'),'');
 fs.writeFileSync(path.join(dir,'package.json'),'{}');fs.writeFileSync(path.join(dir,'package-lock.json'),'{}');
 fs.mkdirSync(path.join(dir,'prototype','node_modules'),{recursive:true});fs.writeFileSync(path.join(dir,'prototype','node_modules','i.js'),'');
 fs.writeFileSync(path.join(dir,'prototype','package.json'),'{}');
 fs.mkdirSync(path.join(dir,'.godot'));fs.writeFileSync(path.join(dir,'.godot','cache'),'');
 assert.deepEqual(ignoredDirs(dir).sort((a,b)=>a.dir<b.dir?-1:1),[{dir:'.godot/'},{dir:'node_modules/',restore:'npm ci'},{dir:'prototype/node_modules/',restore:'npm --prefix prototype install'}]);
});

test('land: verify와 리뷰가 끝난 작업을 커밋 없이 본 트리로 옮기고 합친 트리에서 검사를 다시 돌린다',t=>{
 const {dir,git,env,task,work,review}=gameRepo(t);
 const a=task('W-a','src/a.txt','A'),b=task('W-b','src/b.txt','B');
 open([a.file,b.file],{repo:dir,env});
 assert.throws(()=>land([a.file],{repo:dir,env}),/LAND_NOT_STARTED/);
 const wa=work(a,'A'),wb=work(b,'B');
 assert.equal(readState('W-a',env).verify.changed_hashes['src/a.txt'].length,64);
 // 리뷰가 없으면 들이지 않고, 하나라도 걸리면 아무것도 옮기지 않는다.
 review('W-a');
 const panel=dashboard({repo:dir,env,disk:true});
 assert.equal(panel.pending_reviews,1);
 assert.deepEqual(panel.candidates,['W-a']);
 assert.ok(panel.worktree_bytes>0);
 assert.throws(()=>land([a.file,b.file],{repo:dir,env}),/들이지 않음[\s\S]*W-b: LAND_REVIEW: 마지막 verify\(.*\) 뒤에 한 리뷰가 없음/);
 assert.equal(git('status','--porcelain').trim(),'');
 review('W-b');
 const r=land([a.file,b.file],{repo:dir,env});
 assert.equal(r.ok,true);
 assert.deepEqual(r.landed,[{task_id:'W-a',files:['src/a.txt']},{task_id:'W-b',files:['src/b.txt']}]);
 assert.deepEqual(r.integration.map(x=>x.ok),[true,true]);
 assert.equal(fs.readFileSync(path.join(dir,'src','a.txt'),'utf8'),'A');
 // 커밋하지 않는다: 한 작업씩 할 때처럼 커밋 안 된 변경으로 남는다.
 assert.equal(git('rev-parse','HEAD').trim(),r.head);
 assert.deepEqual(git('status','--porcelain','-uall').trim().split('\n').sort(),['?? src/a.txt','?? src/b.txt']);
 assert.equal(readState('W-a',env).land.integration.ok,true);
 // 들인 뒤에야 지운다.
 const closed=close([a.file,b.file],{repo:dir,env});
 assert.deepEqual(closed.map(x=>x.removed),[true,true]);
 assert.ok(!fs.existsSync(wa)&&!fs.existsSync(wb));
 assert.ok(!git('worktree','list').includes('W-a'));
 // 들여서 커밋한 작업은 다음 웨이브의 after를 채운다.
 git('add','.');git('commit','-q','-m','wave 1');
 const c=task('W-c','src/c.txt','C',{after:['W-a']});
 assert.doesNotThrow(()=>open([c.file],{repo:dir,env}));
 assert.throws(()=>open([a.file],{repo:dir,env}),/이미 끝난 작업: W-a/);
});

test('land: verify 뒤에 바뀐 워크트리, 본 트리와 부딪히는 파일, 끝나지 않은 리뷰는 거절한다',t=>{
 const {dir,git,env,task,work,review}=gameRepo(t);
 const a=task('W-a','src/a.txt','A');
 open([a.file],{repo:dir,env});
 const wa=work(a,'A');
 review('W-a');
 // verify 뒤에 내용이 바뀌거나 파일이 늘면 검사하지 않은 것을 들이게 된다.
 fs.writeFileSync(path.join(wa,'src','a.txt'),'A!');
 assert.throws(()=>land([a.file],{repo:dir,env}),/W-a: LAND_STALE/);
 fs.writeFileSync(path.join(wa,'src','a.txt'),'A');
 fs.writeFileSync(path.join(wa,'extra.txt'),'x');
 assert.throws(()=>land([a.file],{repo:dir,env}),/W-a: LAND_STALE/);
 fs.rmSync(path.join(wa,'extra.txt'));
 // 본 트리에 같은 파일이 커밋 안 된 채 있거나, 시작 커밋 뒤에 커밋됐으면 덮어쓰지 않는다.
 fs.writeFileSync(path.join(dir,'src','a.txt'),'lead');
 assert.throws(()=>land([a.file],{repo:dir,env}),/LAND_CONFLICT: src\/a\.txt가 본 트리에서 커밋 안 된 채/);
 git('add','.');git('commit','-q','-m','lead edit');
 assert.throws(()=>land([a.file],{repo:dir,env}),/LAND_CONFLICT: src\/a\.txt가 이 작업의 시작 커밋\([0-9a-f]{7}\) 뒤에 본 트리에서 바뀜/);
 assert.equal(fs.readFileSync(path.join(dir,'src','a.txt'),'utf8'),'lead');
 // 다른 파일만 바뀐 커밋은 부딪히지 않는다.
 git('rm','-q','src/a.txt');fs.writeFileSync(path.join(dir,'other.txt'),'o');git('add','.');git('commit','-q','-m','other');
 assert.equal(land([a.file],{repo:dir,env}).ok,true);
});

test('reviewGap·--unreviewed: 통과했거나 지적을 모두 처분한 리뷰가 있어야 하고, 없이 들이려면 이유를 남긴다',t=>{
 const {dir,env,task,work,review}=gameRepo(t);
 const a=task('W-a','src/a.txt','A');
 open([a.file],{repo:dir,env});
 const wa=work(a,'A');
 const gap=()=>reviewGap(readState('W-a',env),{env});
 assert.match(gap(),/뒤에 한 리뷰가 없음: .*consult\.mjs review --task W-a/);
 review('W-a',{verdict:'redo',findings:[{id:'F1'},{id:'F2',disposition:'dismissed'}]});
 assert.match(gap(),/지적 F1에 처분이 없음/);
 review('W-a',{verdict:'redo',findings:[{id:'F1',disposition:'act'},{id:'F2',disposition:'noted'}]});
 assert.match(gap(),/act로 처분한 지적 F1이 남음/);
 assert.throws(()=>land([a.file],{repo:dir,env}),/LAND_REVIEW/);
 assert.throws(()=>land([a.file],{repo:dir,env,unreviewed:' '}),/이유를 적을 것/);
 // 사람이 정할 일로 끝난 리뷰(decision)도 지적을 모두 처분했으면 들인다.
 review('W-a',{verdict:'decision',findings:[{id:'F1',disposition:'consider'}]});
 assert.equal(gap(),null);
 // 다시 verify하면 그 전의 리뷰는 세지 않는다.
 fs.writeFileSync(path.join(wa,'src','a.txt'),'A2');
 assert.equal(verify(a.input,{repo:wa,env}).ok,true);
 assert.match(gap(),/뒤에 한 리뷰가 없음/);
 const r=land([a.file],{repo:dir,env,unreviewed:'리뷰어 CLI 사용량 한도'});
 assert.equal(r.ok,true);
 assert.equal(readState('W-a',env).land.unreviewed,'리뷰어 CLI 사용량 한도');
});

test('land: 통합 검사가 실패하면 알리고, 워크트리에서 고친 작업은 다시 들일 수 있다',t=>{
 const {dir,env,task,work,review}=gameRepo(t);
 const a=task('W-a','src/a.txt','A'),b=task('W-b','src/b.txt','B',{allow_out_of_scope:['src/b2.txt']});
 open([a.file,b.file],{repo:dir,env});
 work(a,'A');const wb=work(b,'B');
 fs.writeFileSync(path.join(wb,'src','b2.txt'),'side');
 assert.equal(verify(b.input,{repo:wb,env}).ok,true);
 review('W-a');review('W-b');
 // 합친 트리에서만 깨지는 검사를 흉내 낸다.
 const failing=(repo,commands)=>commands.map(c=>({command:String(c),exit_code:1,duration_ms:1,output_tail:'합치니 깨짐'}));
 const r=land([a.file,b.file],{repo:dir,env,checks:failing});
 assert.equal(r.ok,false);
 assert.equal(readState('W-b',env).land.integration.ok,false);
 assert.ok(fs.existsSync(path.join(dir,'src','b2.txt')));
 // 들인 뒤에 더 바뀐 워크트리는 그냥 지우지 않는다.
 fs.rmSync(path.join(wb,'src','b2.txt'));fs.writeFileSync(path.join(wb,'src','b.txt'),'B fixed');
 assert.throws(()=>close([b.file],{repo:dir,env}),/WAVE_UNLANDED_CHANGES/);
 assert.equal(verify(b.input,{repo:wb,env}).ok,true);
 review('W-b');
 // 다시 들이면 지난번에 들인 내용을 덮어쓰고, 이제 이 작업의 변경이 아닌 파일은 되돌린다.
 const again=land([b.file],{repo:dir,env});
 assert.equal(again.ok,true);
 assert.equal(fs.readFileSync(path.join(dir,'src','b.txt'),'utf8'),'B fixed');
 assert.ok(!fs.existsSync(path.join(dir,'src','b2.txt')));
 // 지난번에 들인 파일을 본 트리에서 누가 고쳤으면 덮어쓰지 않는다.
 fs.writeFileSync(path.join(dir,'src','b.txt'),'lead touched');
 assert.throws(()=>land([b.file],{repo:dir,env}),/LAND_CONFLICT: src\/b\.txt가 본 트리에서 커밋 안 된 채/);
});

test('land: 워크트리에서 지운 파일은 본 트리에서도 지우고, 고친 파일은 덮어쓴다',t=>{
 const {dir,git,env,task,review}=gameRepo(t);
 const a=task('W-a','src/new.txt','N',{scope:{paths:['src/new.txt','src/old.txt','design/world.md']}});
 open([a.file],{repo:dir,env});
 const wa=worktreePath(dir,'W-a',env);
 start(a.input,{repo:wa,env});
 fs.rmSync(path.join(wa,'src','old.txt'));
 fs.writeFileSync(path.join(wa,'src','new.txt'),'N');
 fs.appendFileSync(path.join(wa,'design','world.md'),'\n덧붙임\n');
 assert.equal(verify(a.input,{repo:wa,env}).ok,true);
 review('W-a');
 const r=land([a.file],{repo:dir,env});
 assert.deepEqual(r.landed[0].files.sort(),['design/world.md','src/new.txt','src/old.txt']);
 assert.ok(!fs.existsSync(path.join(dir,'src','old.txt')));
 assert.match(fs.readFileSync(path.join(dir,'design','world.md'),'utf8'),/덧붙임/);
 assert.deepEqual(git('status','--porcelain','-uall').trim().split('\n').map(l=>l.trim()).sort(),['?? src/new.txt','D src/old.txt','M design/world.md']);
});

test('close: 들이지 않은 작업은 --discard가 있어야 버리고, 본 트리에서 한 작업은 들이기를 거절한다',t=>{
 const {dir,env,task,work}=gameRepo(t);
 const a=task('W-a','src/a.txt','A'),s=task('W-s','src/s.txt','S');
 open([a.file],{repo:dir,env});
 const wa=work(a,'A');
 assert.throws(()=>close([a.file],{repo:dir,env}),/WAVE_NOT_LANDED/);
 assert.deepEqual(close([a.file],{repo:dir,env,discard:true}).map(x=>x.removed),[true]);
 assert.ok(!fs.existsSync(wa));
 assert.deepEqual(close([a.file],{repo:dir,env}).map(x=>x.removed),[false]);
 // 본 트리에서 시작한 작업은 웨이브 작업이 아니다.
 start(s.input,{repo:dir,env});
 assert.throws(()=>land([s.file],{repo:dir,env}),/LAND_NOT_WAVE/);
});

test('after: task.mjs plan이 형식을 보고, 예시 마일스톤은 데이터 → 화면 순서로 나뉜다',()=>{
 const base={task_id:'X-1',kind:'code',objective:'o',scope:{paths:['a.txt']},success_criteria:['AC1: a'],acceptance_commands:['node -e 0']};
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-plan-'));
 assert.deepEqual(plan({...base,after:['X-0']},{repo}).after,['X-0']);
 assert.equal(plan(base,{repo}).after,undefined);
 for(const bad of ['X-0',['X-1'],['X-0','X-0'],[1],['bad id']])assert.throws(()=>plan({...base,after:bad},{repo}),/after는 먼저 끝나야 하는/,JSON.stringify(bad));
 fs.rmSync(repo,{recursive:true,force:true});
 const ex=f=>JSON.parse(fs.readFileSync(path.join(STUDIO_ROOT,'examples','tasks',f),'utf8'));
 assert.deepEqual(ex('contract-data.json').after,['M1-T1-merc-data']);
 assert.deepEqual(ex('contract-board-ui.json').after,['M1-T1-merc-data','M1-T1b-contract-data']);
});

test('vNext parallel write protects the interface, isolates changes and integrates both checks',async t=>{
 const {dir,git,env,task}=gameRepo(t);
 fs.writeFileSync(path.join(dir,'src','interface.md'),'# Fixed interface');
 git('add','src/interface.md');git('commit','-qm','interface');
 const build=(id,file,value)=>{
  const spec=task(id,file,value,{execution:{version:1,parallel_write:{interface_files:['src/interface.md']}}});
  spec.input.acceptance_map={AC1:spec.input.acceptance_commands};
  fs.writeFileSync(spec.file,JSON.stringify(spec.input));
  return spec;
 };
 const left=build('parallel-left','src/left.txt','left'),right=build('parallel-right','src/right.txt','right');
 const shared=build('shared-settings','project.godot','settings');
 assert.throws(()=>open([left.file,shared.file],{repo:dir,env}),/PARALLEL_WRITE_LEAD_ONLY/);
 assert.throws(()=>open([left.file],{repo:dir,env,approvedTaskHash:'stale'}),/TASK_CHANGED/);
 const opened=open([left.file,right.file],{repo:dir,env});
 const paths=opened.worktrees.map(w=>w.path);
 assert.notEqual(paths[0],paths[1]);
 const specs=[left,right];
 for(let i=0;i<2;i++)start(specs[i].input,{repo:paths[i],env});
 await Promise.all(specs.map((s,i)=>fs.promises.writeFile(path.join(paths[i],s.input.scope.paths[0]),i===0?'left':'right')));
 assert.equal(fs.existsSync(path.join(paths[0],'src/right.txt')),false);
 assert.equal(fs.existsSync(path.join(paths[1],'src/left.txt')),false);
 for(let i=0;i<2;i++){
  const v=verify(specs[i].input,{repo:paths[i],env});assert.equal(v.ok,true);
  recordEvidence(specs[i].input,{repo:paths[i],env,record:{type:'self_review',by:'lead',observation:'only one file',boundaries:'fixed interface',risks:'none'}});
 }
 assert.throws(()=>land([left.file],{repo:dir,env,approvedTaskHash:'stale'}),/TASK_CHANGED/);
 // New paths at an unchanged base must not incur a pair of rev-parses per file.
 const commands=[];
 const result=land([left.file,right.file],{repo:dir,env,git:(cwd,args)=>{
  commands.push(args);
  return gitOut(cwd,args);
 }});
 assert.equal(commands.filter(a=>a[0]==='rev-parse'&&a.some(v=>v.includes(':src/'))).length,0);
 assert.equal(commands.filter(a=>a[0]==='diff'&&a.includes(opened.head)).length,0);
 assert.equal(result.ok,true);
 assert.equal(fs.readFileSync(path.join(dir,'src/left.txt'),'utf8'),'left');
 assert.equal(fs.readFileSync(path.join(dir,'src/right.txt'),'utf8'),'right');
});

import {waveAuthority} from '../scripts/lib/wave-authority.mjs';
import {openIndependent} from '../scripts/wave.mjs';
import {sharedPlan,sharedCheck,assemble} from '../scripts/lib/shared-files.mjs';

test('M14 one wave grant holds conflicting cards and publishes only verified, approved work',async t=>{
 const {dir,git,env,home,task,work}=gameRepo(t);
 const opts={repo:dir,env};
 const call=(command,...args)=>waveAuthority(command,args,opts);
 const a='src/a.json',b='src/b.json',out='src/all.json';
 const policy={owners:{[a]:'writer',[b]:'writer',[out]:'director','STATUS.md':'director'},bundles:{[out]:[a,b]}};
 fs.writeFileSync(path.join(dir,'design/wave.json'),JSON.stringify(policy));
 fs.writeFileSync(path.join(dir,'src/base.json'),'{}');
 fs.writeFileSync(path.join(dir,'.gitattributes'),'src/all.json text eol=crlf\n');
 git('add','.');git('commit','-qm','rules');
 const base=git('rev-parse','HEAD').trim();
 const card=(id,name,role='writer',more={})=>{
  const x=task(id,name,'value',{wave_role:role,execution:{version:1},change_profile:'FEATURE',...more});
  x.input.acceptance_map={AC1:x.input.acceptance_commands};
  fs.writeFileSync(x.file,JSON.stringify(x.input));
  return x;
 };
 const first=card('First',a),second=card('Second',b),blocked=card('Wrong','STATUS.md');
 const dep=card('Depends','src/dep.txt','writer',{after:['Wrong']});
 const other=card('Other','src/ok.txt','writer',{execution:{version:1,evidence:{AC1:['human']}}});
 const unapproved=card('Outside','other.txt');
 const aggregate=card('Combined',out,'director');
 const authorized=[first,second,other,aggregate];
 const spec=path.join(home,'wave.json');
 fs.writeFileSync(spec,JSON.stringify({tasks:authorized.map(x=>x.file),context:['src/old.txt'],paths:{writer:['src/'],director:[out]}}));
 const cli=(...args)=>JSON.parse(execFileSync(process.execPath,[path.join(STUDIO_ROOT,'scripts/wave.mjs'),...args,'--repo',dir],{env,encoding:'utf8',stdio:'pipe'}));
 const {id}=cli('delegation-plan',spec);
 await assert.rejects(call('delegate',spec,'wrong'),/APPROVAL_MISMATCH/);
 assert.equal(cli('delegate',spec,id).status,'DELEGATED');
 assert.equal(cli('history').active,id);
 const opened=openIndependent([blocked,dep,first,second,other,aggregate].map(x=>x.file),opts);
 assert.deepEqual(opened.worktrees.map(x=>x.task_id),['First','Second','Other']);
 assert.match(opened.held[0].reason,/SHARED_OWNER_REQUIRED/);
 assert.deepEqual(opened.waiting.map(x=>x.task_id).sort(),['Combined','Depends']);
 const evidence=(x,repo)=>recordEvidence(x.input,{repo,env,record:{type:'self_review',by:'lead',observation:'verified',boundaries:'scope',risks:'none'}});
 for(const x of [first,second,other])evidence(x,work(x,'{"value":1}'));
 const altered=card('Altered','src/new.txt','writer',{static_commands:['node --version']});
 assert.match((await call('publish',altered.file)).results[0].reason,/WAVE_CONTRACT_CHANGED/);
 const r=await call('publish',unapproved.file,first.file,second.file,other.file);
 assert.deepEqual(r.results.map(i=>i.status),['HELD','PUBLISHED','HELD','HELD'],JSON.stringify(r));
 assert.match(r.results[0].reason,/WAVE_ROLE_OR_PATH/);
 assert.match(r.results[2].reason,/SHARED_DUPLICATE_KEY/);
 assert.match(r.results[3].reason,/LAND_INCOMPLETE/);
 assert.equal(git('rev-list','--count',base+'..HEAD').trim(),'1');
 assert.equal(fs.existsSync(path.join(dir,b)),false);
 const wt=worktreePath(dir,other.input.task_id,env);
 recordEvidence(other.input,{repo:wt,env,record:{type:'human',ac:'AC1',decision:'confirmed',by:'user',observation:'confirmed this version'}});
 const results=(await call('publish',first.file,other.file)).results;
 assert.deepEqual(results.map(i=>i.status),['ALREADY_PUBLISHED','PUBLISHED'],JSON.stringify(results));
 const secondDir=worktreePath(dir,second.input.task_id,env);
 fs.writeFileSync(path.join(secondDir,b),'{"valueB":2}');
 assert.match((await call('publish',second.file)).results[0].reason,/LAND_INCOMPLETE/);
 assert.equal(verify(second.input,{repo:secondDir,env}).ok,true);
 evidence(second,secondDir);
 const fixed=await call('publish',second.file);
 assert.equal(fixed.ok,true,JSON.stringify(fixed));
 const merged=open([aggregate.file],opts).worktrees[0].path;
 start(aggregate.input,{repo:merged,env});
 assert.deepEqual(JSON.parse(fs.readFileSync(path.join(merged,out))),{value:1,valueB:2});
 assert.equal(verify(aggregate.input,{repo:merged,env}).ok,true);
 evidence(aggregate,merged);
 assert.ok(fs.readFileSync(path.join(merged,out),'utf8').includes('\r\n'));
 const final=await call('publish',aggregate.file);
 assert.equal(final.ok,true,JSON.stringify(final));
 assert.equal(git('status','--porcelain').trim(),'');
 assert.equal((await call('history')).events.filter(e=>e.action==='wave-published').length,4);
 fs.writeFileSync(path.join(dir,'src/old.txt'),'changed context');
 git('add','src/old.txt');git('commit','-qm','context change');
 assert.match((await call('publish',other.file)).results[0].reason,/DELEGATION_CONTEXT_CHANGED/);
 await call('revoke',id);
 await assert.rejects(call('publish',other.file),/WAVE_DELEGATION_REQUIRED/);
 await assert.rejects(call('delegate',spec,id),/APPROVAL_MISMATCH/);
});

test('M14 JSON fragments reject duplicate keys, unsafe paths, aliases and hand-edited outputs',t=>{
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'wave-json-'));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 fs.mkdirSync(path.join(repo,'design'));
 const write=(name,text)=>fs.writeFileSync(path.join(repo,name),text);
 const rules={owners:{'a.json':'a','b.json':'b','all.json':'director'},bundles:{'all.json':['b.json','a.json']}};
 write('design/wave.json',JSON.stringify(rules));
 const task={wave_role:'director',execution:{version:1},scope:{paths:['all.json']}};
 const shared=sharedPlan(repo,task);
 write('a.json','{"z":true}');write('b.json','{"a":{"x":1,"\\u0078":2}}');
 assert.throws(()=>assemble(repo,shared,[]),/DUPLICATE_KEY/);
 write('b.json','{"a":1}');
 assemble(repo,shared,[]);
 assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(path.join(repo,'all.json')))),['a','z']);
 write('all.json','{}');
 assert.throws(()=>sharedCheck(repo,shared),/OUTPUT_CHANGED/);
 assert.throws(()=>assemble(repo,shared,['all.json']),/DIRTY/);
 assert.throws(()=>sharedPlan(repo,{...task,scope:{paths:['A.json']}}),/OWNER_REQUIRED/);
 assert.throws(()=>sharedPlan(repo,{...task,scope:{paths:['../a.json']}}),/INVALID_SHARED_PATH/);
});
