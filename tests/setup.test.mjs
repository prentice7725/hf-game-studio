// 설치 스크립트 테스트.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {compileTokens} from '../tools/design-tokens.mjs';
import {install,installPhaser,installUI} from '../scripts/setup.mjs';

function gitRepo(){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-setup-'));
 fs.mkdirSync(path.join(dir,'.git'));
 return dir;
}

test('Git 저장소가 아니면 거절',()=>{
 assert.throws(()=>install(fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-'))),/Git 저장소가 아님/);
});

test('처음 설치는 도구·문서·스킬을 깔고 hyperfusion 설정은 만들지 않는다',()=>{
 const repo=gitRepo(),done=install(repo,{log:()=>{}});
 for(const f of ['tools/hfgs/validate-data.mjs','tools/hfgs/check-assets.mjs','tools/hfgs/dialogue-to-dtl.mjs','tools/hfgs/screenshot.mjs',
  'tools/hfgs/visual-regression.mjs','tools/hfgs/png-rgb.mjs',
  'tools/hfgs/geometry.mjs','tools/hfgs/playwright.mjs','tools/hfgs/simulation-runner.mjs','tools/hfgs/design-tokens.mjs',
  '.claude/skills/gs-art-direction/SKILL.md','design/visual/tokens.json','tools/hfgs/check-structure.mjs','design/structure.json','design/glossary.md','design/schemas/dialogue.schema.json','design/asset-manifest.json','.claude/skills/gs-balance-check/SKILL.md'])
  assert.ok(done.includes(f),f);
 assert.ok(!fs.existsSync(path.join(repo,'hyperfusion.config.json')));
});

test('있는 파일은 덮어쓰지 않고, --force도 문서는 건드리지 않으며, 남은 v1 설정은 알려만 준다',()=>{
 const repo=gitRepo(),logs=[];
 install(repo,{log:()=>{}});
 fs.writeFileSync(path.join(repo,'hyperfusion.config.json'),'{"mine":true}');
 fs.writeFileSync(path.join(repo,'design','gdd.md'),'내 GDD');
 fs.writeFileSync(path.join(repo,'tools','hfgs','validate-data.mjs'),'old');
 assert.deepEqual(install(repo,{log:m=>logs.push(m)}),[]);
 assert.ok(logs.some(l=>l.includes('hyperfusion.config.json은 v2에서 쓰지 않음')));
 const env={HFGS_HOME:path.join(repo,'.git','test-home')};
 const forced=install(repo,{force:true,log:()=>{},env});
 const backups=path.join(env.HFGS_HOME,'backups','setup');
 const [id]=fs.readdirSync(backups);
 assert.equal(fs.readFileSync(path.join(backups,id,'tools/hfgs/validate-data.mjs'),'utf8'),'old');
 assert.ok(forced.includes('tools/hfgs/validate-data.mjs'));
 assert.equal(fs.readFileSync(path.join(repo,'hyperfusion.config.json'),'utf8'),'{"mine":true}','지우지 않는다');
 assert.equal(fs.readFileSync(path.join(repo,'design','gdd.md'),'utf8'),'내 GDD');
});

test('--phaser: 템플릿을 prototype/에 깔고, 있는 파일은 절대 덮어쓰지 않는다',()=>{
 const repo=gitRepo(),done=installPhaser(repo,{log:()=>{}});
 for(const f of ['prototype/package.json','prototype/vite.config.ts','prototype/index.html','prototype/src/main.ts','prototype/src/rules/contract.ts','prototype/src/rules/contract.test.ts','prototype/src/dialogue/player.ts'])
  assert.ok(done.includes(f),f);
 fs.writeFileSync(path.join(repo,'prototype','src','main.ts'),'mine');
 assert.deepEqual(installPhaser(repo,{log:()=>{}}),[]);
 assert.equal(fs.readFileSync(path.join(repo,'prototype','src','main.ts'),'utf8'),'mine');
 assert.ok(installPhaser(repo,{dir:'web',log:()=>{}}).includes('web/package.json'),'다른 폴더 이름');
 assert.throws(()=>installPhaser(repo,{dir:'../x'}),/폴더 이름/);
 // 템플릿 package.json은 Phaser 4.2.x에 고정이고, 스크린샷 도구 경로는 저장소의 tools/hfgs를 가리킨다.
 const pkg=JSON.parse(fs.readFileSync(path.join(repo,'prototype','package.json'),'utf8'));
 assert.match(pkg.dependencies.phaser,/^4\.2\./);
 assert.match(pkg.scripts.shot,/\.\.\/tools\/hfgs\/screenshot\.mjs/);
});

test('--ui: 프로젝트 토큰으로 생성하고 사용자 변경을 보존한다',t=>{
 const repo=gitRepo(),log=()=>{};
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 install(repo,{log});
 const css=path.join(repo,'ui','tokens.css');
 assert.equal(fs.existsSync(css),false);
 const file=path.join(repo,'design','visual','tokens.json');
 const tokens=JSON.parse(fs.readFileSync(file,'utf8'));
 const sample=fs.readFileSync(new URL('../templates/ui/tokens.css',import.meta.url),'utf8');
 assert.equal(sample.replaceAll('\r\n','\n'),compileTokens(tokens)['tokens.css']);
 tokens.colors.accent='#ABCDEF';
 fs.writeFileSync(file,JSON.stringify(tokens));
 const done=installUI(repo,{log});
 for(const f of ['index.html','showcase.css','showcase.js','components.css','components.js','tokens.css'])
  assert.ok(done.includes('ui/'+f));
 assert.match(fs.readFileSync(css,'utf8'),/--colors-accent: #ABCDEF/);
 fs.writeFileSync(css,'custom');
 install(repo,{log,force:true});
 assert.deepEqual(installUI(repo,{log}),[]);
 assert.equal(fs.readFileSync(css,'utf8'),'custom');
});

test('--godot: installGodot은 godot-tools.test.mjs에서 본다. 여기서는 plan()이 templates/godot을 기본 설치에 넣지 않는지만 확인',()=>{
 const repo=gitRepo(),done=install(repo,{log:()=>{}});
 assert.ok(!done.some(f=>f==='project.godot'||f.startsWith('scenes/')));
 assert.ok(done.includes('tools/hfgs/godot-bin.mjs')&&done.includes('tools/hfgs/godot-check.mjs')&&done.includes('tools/hfgs/godot-addons.mjs'),'검사 도구는 기본 설치');
});

test('toolDrift: setup 직후에는 없고, 옛 도구·빠진 도구는 알리며, 줄 끝 문자 차이는 같은 것으로 본다',async()=>{
 const {toolDrift,toolDriftWarning}=await import('../scripts/task.mjs');
 const repo=gitRepo();
 assert.deepEqual(toolDrift(repo),[],'도구 폴더가 없으면(setup 전) 알리지 않는다');
 install(repo,{log:()=>{}});
 assert.deepEqual(toolDrift(repo),[]);
 const f=path.join(repo,'tools','hfgs','validate-data.mjs');
 fs.writeFileSync(f,fs.readFileSync(f,'utf8').replace(/\r?\n/g,'\r\n'));
 assert.deepEqual(toolDrift(repo),[],'CRLF로만 다르면 같다');
 fs.writeFileSync(f,'old');
 fs.rmSync(path.join(repo,'tools','hfgs','screenshot.mjs'));
 const drift=toolDrift(repo);
 assert.deepEqual(drift.sort(),['tools/hfgs/screenshot.mjs','tools/hfgs/validate-data.mjs']);
 assert.match(toolDriftWarning(drift),/2개가 스킬과 다름.*setup\.mjs <게임 저장소> --force/);
 install(repo,{force:true,log:()=>{}});
 assert.deepEqual(toolDrift(repo),[],'--force로 갱신하면 사라진다');
});

test('nextSteps: task.mjs는 스킬의 절대 경로와 --repo로 안내하고, --force면 커밋부터 안내한다',async()=>{
 const {nextSteps}=await import('../scripts/setup.mjs');
 const first=nextSteps('C:\\games\\merc',{root:'C:\\skills\\hfgs'});
 assert.match(first,/design\/ 문서를 채우고.*node C:\/skills\/hfgs\/scripts\/task\.mjs start <작업 파일> --repo C:\/games\/merc/);
 const forced=nextSteps('/games/merc',{force:true,root:'/skills/hfgs'});
 assert.match(forced,/커밋하고.*node \/skills\/hfgs\/scripts\/task\.mjs start <작업 파일> --repo \/games\/merc/);
 assert.doesNotMatch(forced,/design\/ 문서를 채우고/);
});
