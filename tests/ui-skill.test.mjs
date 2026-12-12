import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {uiAction} from '../scripts/ui.mjs';
import {install} from '../scripts/setup.mjs';

function project(t){
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'ui skill '));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 return repo;
}

test('preview는 저장소 없이 작동하고 프로젝트에 파일을 남기지 않는다',t=>{
 const repo=project(t);
 const view=uiAction('preview');
 assert.ok(fs.existsSync(view.file));
 assert.equal(view.source,'bundled');
 assert.deepEqual(uiAction('preview',repo),view);
 assert.throws(()=>uiAction('library'));
 assert.throws(()=>uiAction('unknown',repo));
 assert.deepEqual(fs.readdirSync(repo),[]);
});

test('library와 showcase는 필요한 파일만 추가하고 프로젝트 버전을 우선한다',t=>{
 const repo=project(t);
 assert.deepEqual(uiAction('library',repo).files.sort(),['ui/components.css','ui/components.js','ui/tokens.css']);
 assert.deepEqual(fs.readdirSync(repo),['ui']);
 assert.equal(uiAction('preview',repo).source,'bundled');
 const file=path.join(repo,'ui','components.css');
 fs.writeFileSync(file,'custom');
 assert.deepEqual(uiAction('showcase',repo).files.sort(),['ui/index.html','ui/showcase.css','ui/showcase.js']);
 assert.equal(fs.readFileSync(file,'utf8'),'custom');
 assert.deepEqual(uiAction('preview',repo),{source:'project',file:path.join(repo,'ui','index.html')});
 assert.deepEqual(uiAction('showcase',repo).files,[]);
});

test('Codex 게임 설정은 UI 보조 스킬만 기본 등록한다',t=>{
 const repo=project(t);
 fs.mkdirSync(path.join(repo,'.git'));
 const files=install(repo,{host:'codex',log:()=>{}});
 assert.ok(files.includes('.codex/skills/gs-ui/SKILL.md'));
 assert.ok(files.includes('.codex/skills/gs-ui/agents/openai.yaml'));
 assert.ok(!fs.existsSync(path.join(repo,'ui')));
});
