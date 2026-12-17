import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {plan} from '../scripts/task.mjs';

function project(t){
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'web-game-'));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 fs.mkdirSync(path.join(repo,'.git'));
 const setup=(...args)=>spawnSync(process.execPath,['scripts/setup.mjs',repo,...args],{encoding:'utf8'});
 return {repo,setup};
}
for(const engine of ['phaser','babylon'])test('game template '+engine,t=>{
 const {repo,setup}=project(t);
 const flag='--game='+engine;
 const result=setup('--phaser',flag);
 assert.equal(result.status,0,result.stderr);
 const read=f=>fs.readFileSync(path.join(repo,f),'utf8');
 const pkg=JSON.parse(read('game/package.json'));
 assert.ok(pkg.dependencies[engine==='phaser'?'phaser':'@babylonjs/core']);
 assert.ok(read('prototype/package.json').includes('game-prototype'));
 fs.writeFileSync(path.join(repo,'game/src/main.ts'),'custom');
 assert.equal(setup(flag).status,0);
 assert.notEqual(setup('--game='+(engine==='phaser'?'babylon':'phaser')).status,0);
 assert.equal(read('game/src/main.ts'),'custom');
});
test('invalid selections do not write files',t=>{
 const {repo,setup}=project(t);
 for(const flags of [['--game=x'],['--game=phaser','--godot'],['--game=phaser','--phaser=game'],['--game=phaser','--game=babylon']])
  assert.notEqual(setup(...flags).status,0);
 assert.deepEqual(fs.readdirSync(repo),['.git']);
});
test('production tasks check game, web effects use web screenshots',t=>{
 const {repo,setup}=project(t);
 assert.equal(setup('--game=phaser','--phaser').status,0);
 const task={task_id:'web',objective:'check',scope:{paths:['game/src/main.ts']},success_criteria:['AC1: check']};
 const run=opts=>plan({...task,...opts},{repo});
 const screenshot={file:'game/index.html',selector:'canvas'};
 for(const kind of ['web-scene','shader','vfx','motion']){
  const opts={kind,...(kind==='web-scene'?{}:{target:'web'})};
  assert.throws(()=>run(opts),/VISUAL_CHECK_REQUIRED/);
  const p=JSON.stringify(run({...opts,screenshot}));
  assert.match(p,/screenshot.mjs/);
  assert.doesNotMatch(p,/godot-check|prototype\/tsconfig/);
 }
 const p=JSON.stringify(run({kind:'web-code'}));
 assert.match(p,/game\/tsconfig/);
 assert.match(p,/build/);
 assert.match(p,/test/);
});
test('unrelated games stay untouched and invalid effect targets fail',t=>{
 const {repo,setup}=project(t);
 fs.mkdirSync(path.join(repo,'game'));
 fs.writeFileSync(path.join(repo,'game','index.html'),'existing');
 assert.notEqual(setup('--game=phaser').status,0);
 assert.deepEqual(fs.readdirSync(path.join(repo,'game')),['index.html']);
 assert.throws(()=>plan({kind:'motion',target:'wrong'},{repo}),/target/);
});
