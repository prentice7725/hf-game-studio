import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {genre,genres} from '../scripts/genre.mjs';
import {sweep} from '../tools/balance-sweep.mjs';
import {effect} from '../scripts/effects.mjs';

function repo(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hf production '));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return dir;
}
test('균형 비교는 같은 시드의 차이와 목표 이탈, 재현 결과를 돌려준다',async()=>{
 const config={count:5,variants:[{id:'a',input:{n:1}},{id:'b',input:{n:2}}],targets:{score:[2,4]}};
 const run=({n},seed)=>({score:seed*n});
 const r=await sweep(config,run);
 assert.equal(r.results[0].metrics.score.p50,3);
 assert.deepEqual(r.results[1].metrics.score.paired,{mean:3,higher:5,lower:0,max_abs_seed:5,delta:5});
 assert.deepEqual(r.failures.map(v=>v.id),['b']);
 const one=await sweep(config,run,5);
 assert.equal(one.results[1].sample.score,10);
 assert.deepEqual(one.failures,[]);
 let n=0;
 await assert.rejects(sweep(config,()=>({score:n++})),/seed=1/);
 await assert.rejects(sweep(config,run,6),/시드/);
 await assert.rejects(sweep(config,x=>({[x.n]:1})),/목표|불일치/);
 await assert.rejects(sweep({...config,count:0},run));
 await assert.rejects(sweep(config,()=>({score:NaN})));
});

test('장르 설치본과 내장 모델은 같은 시드에서 일치하고 기존 작업을 보존한다',async t=>{
 const root=repo(t);
 for(const name of genres){
  const {dir,preview}=await genre('apply',name,root);
  assert.ok(fs.existsSync(preview));
  const {simulate}=await import(pathToFileURL(path.join(dir,'model.mjs')));
  const config=JSON.parse(fs.readFileSync(path.join(dir,'experiment.json')));
  const stats=await sweep(config,simulate);
  assert.deepEqual(stats,await genre('compare',name));
  assert.deepEqual(stats.failures,[]);
  assert.notEqual(stats.results[0].metrics.win.mean,stats.results[1].metrics.win.mean);
  fs.writeFileSync(preview,'custom');
  await assert.rejects(genre('apply',name,root),/EEXIST/);
  assert.equal(fs.readFileSync(preview,'utf8'),'custom');
 }
 await assert.rejects(genre('apply','../x',root));
});

test('Godot 추가 효과는 요청한 리소스만 설치하고 수정본을 보존한다',t=>{
 const dir=repo(t);
 fs.writeFileSync(path.join(dir,'project.godot'),'config_version=5');
 for(const name of ['iris','pop','ripple']){
  const {target}=effect('apply',name,dir);
  assert.ok(fs.existsSync(target));
  fs.writeFileSync(target,'custom');
  assert.throws(()=>effect('apply',name,dir),/기존 파일/);
 }
});
