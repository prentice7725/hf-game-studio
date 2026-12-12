import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {effect} from '../scripts/effects.mjs';
import {install} from '../scripts/setup.mjs';
import {plan,STUDIO_ROOT} from '../scripts/task.mjs';

function game(t){
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'hf fx '));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 fs.mkdirSync(path.join(repo,'.git'));
 return repo;
}

test('보조 스킬은 설치하지만 게임 리소스는 자동 설치하지 않는다',t=>{
 const repo=game(t);
 const files=install(repo,{host:'all',log:()=>{}});
 for(const kind of ['shader','motion','vfx','simulation']){
  assert.equal(files.filter(f=>f.endsWith('/gs-'+kind+'/SKILL.md')).length,4);
  assert.ok(files.includes('.codex/skills/gs-'+kind+'/agents/openai.yaml'));
 }
 assert.ok(!fs.existsSync(path.join(repo,'effects')));
});

test('적용은 지정한 효과 하나만 생성하고 변경된 리소스를 보존한다',t=>{
 const repo=game(t);
 assert.throws(()=>effect('apply','shader',repo),/project.godot/);
 fs.writeFileSync(path.join(repo,'project.godot'),'config_version=5');
 assert.throws(()=>effect('apply','unknown',repo));
 for(const [kind,file] of Object.entries({motion:'slide.gd',vfx:'burst.gd',shader:'shimmer.gdshader'})){
  const result=effect('apply',kind,repo);
  assert.equal(result.target,path.join(fs.realpathSync(repo),'effects',file));
  assert.ok(result.created);
  assert.equal(effect('apply',kind,repo).created,false);
  fs.writeFileSync(result.target,'user edit');
  assert.throws(()=>effect('apply',kind,repo),/기존 파일/);
  assert.equal(fs.readFileSync(result.target,'utf8'),'user edit');
 }
 assert.equal(fs.readdirSync(path.join(repo,'effects')).length,3);
});

test('게임 효과는 화면 검사와 Godot 자동 검사를 함께 요구한다',t=>{
 const repo=game(t);
 for(const kind of ['shader','vfx','motion']){
  const task={kind,task_id:'t-'+kind,objective:'effect',scope:{paths:['scenes/main.tscn']},success_criteria:['AC1: visible']};
  assert.throws(()=>plan(task,{repo}),/VISUAL_CHECK_REQUIRED/);
  const p=plan({...task,acceptance_commands:[['node','tools/hfgs/godot-check.mjs','shot']]},{repo});
  assert.ok(p.acceptance_commands.some(c=>c.includes('all')));
 }
});

test('시뮬레이션 요약은 실패 ID와 시드를 보존하고 단일 재실행은 다른 케이스를 제외한다',t=>{
 const repo=game(t);
 const runner=path.join(STUDIO_ROOT,'tools/simulation-runner.mjs');
 const vectors=path.join(STUDIO_ROOT,'examples/simulation/vectors.json');
 const outputs=path.join(repo,'results.json');
 fs.writeFileSync(outputs,JSON.stringify({full:{stored:0,overflow:0},zero:{stored:0,overflow:0},overflow:{stored:8,overflow:1.5}}));
 const run=(...args)=>spawnSync(process.execPath,[runner,...args,vectors,outputs],{encoding:'utf8'});
 const all=run('--summary');
 assert.equal(all.status,1);
 const summary=JSON.parse(all.stdout);
 assert.equal(summary.failedCases,1);
 assert.equal(summary.cases,3);
 assert.equal(summary.failures[0].id,'full');
 assert.equal(summary.failures[0].seed,17);
 assert.equal(run('--case','zero').status,0);
 assert.equal(run('--case','missing').status,2);
 const single=run('--case','full');
 assert.equal(single.status,1);
 assert.deepEqual(Object.keys(JSON.parse(single.stdout).results),['full']);
});
