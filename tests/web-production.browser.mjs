// Run in the existing Playwright job with NODE_PATH pointing at its installation.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {install,installGame} from '../scripts/setup.mjs';

for(const engine of ['phaser','babylon'])test('built web game: '+engine,t=>{
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'web-build-'));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 fs.mkdirSync(path.join(repo,'.git'));
 const log=()=>{};
 install(repo,{log});
 installGame(repo,engine,{log});
 const cwd=path.join(repo,'game');
 const npm=(...args)=>execFileSync(process.platform==='win32'?'npm.cmd':'npm',args,
  {cwd,timeout:180000,shell:process.platform==='win32'});
 npm('install','--no-audit','--no-fund');
 npm('run','check');
 npm('run','measure','--','--smoke');
 const report=JSON.parse(fs.readFileSync(path.join(cwd,'shots','frames.json'),'utf8'));
 assert.equal(report.renderer,engine==='phaser'?'ready / Phaser':'ready / WebGL');
 assert.equal(report.intervals.length,12);
 assert.ok(fs.statSync(path.join(cwd,'shots','frame.png')).size>0);

 const shots=path.join(cwd,'shots');
 const read=(id,file='frames.json')=>JSON.parse(fs.readFileSync(path.join(shots,id,file),'utf8'));
 const measure=(...args)=>execFileSync(process.execPath,['measure.mjs',...args],{cwd,timeout:60000,stdio:'pipe'});
 function verify(r,mode){
  assert.equal(r.measurementVersion,1);
  assert.equal(r.engine,engine);
  assert.equal(r.mode,mode);
  assert.equal(r.timingSource,'requestAnimationFrame');
  assert.equal(r.displayFps,null);
  assert.ok(r.device===null||typeof r.device==='string');
  assert.deepEqual(r.viewport,[1280,800]);
  assert.equal(r.dpr,1);
  assert.equal(r.intervals.length,mode==='smoke'?12:300);
  const sorted=r.intervals.slice().sort((a,b)=>a-b);
  for(const q of [50,95,99])assert.equal(r['p'+q],sorted[Math.ceil(q*sorted.length/100)-1]);
 }
 verify(report,'smoke');
 assert.equal(report.requestedApi,'webgl');
 assert.match(report.actualApi,/^webgl[12]$/);
 assert.equal(report.fallbackReason,null);
 if(engine==='phaser')assert.deepEqual(report.buffer,[960,600]);
 measure('--session','gl-01');
 const gl=read('gl-01');
 verify(gl,'measure');
 measure('--webgpu','--smoke','--session','gpu-01');
 const gpu=read('gpu-01');
 verify(gpu,'smoke');
 assert.equal(gpu.requestedApi,'webgpu');
 console.log(engine,gpu.actualApi,gpu.device,gpu.fallbackReason);
 if(engine==='phaser')assert.equal(gpu.fallbackReason,'engine-unsupported');
 else if(gpu.actualApi==='webgpu'){
  assert.equal(gpu.fallbackReason,null);
  assert.equal(gpu.renderer,'ready / WebGPU');
 }else{
  assert.match(gpu.actualApi,/^webgl[12]$/);
  assert.ok(['unsupported','probe-failed','init-failed'].includes(gpu.fallbackReason));
  t.diagnostic('WebGPU hardware success unverified');
 }
 for(const args of [['gl-01'],['../escape'],[],['a','--session','b'],['x'.repeat(65)]])
  assert.throws(()=>measure('--session',...args),/Invalid session|EEXIST|one --session/);
 assert.deepEqual(read('gl-01'),gl);
 assert.deepEqual(read(''),report);
 if(engine!=='babylon')return;

 // Inject only into the temporary built page, before the module executes.
 const entry=path.join(cwd,'dist','index.html');
 const html=fs.readFileSync(entry,'utf8');
 function inject(js){
  fs.writeFileSync(entry,html.replace('<head>','<head><script>'+js+'</script>'));
 }
 for(const [reason,probe] of [
  ['unsupported','undefined'],
  ['probe-failed','{requestAdapter(){throw Error("probe")}}'],
  ['init-failed','{requestAdapter:async()=>({})}']
 ]){
  inject("Object.defineProperty(navigator,'gpu',{value:"+probe+"})");
  measure('--webgpu','--smoke','--session',reason);
  const r=read(reason);
  assert.equal(r.fallbackReason,reason);
  assert.match(r.actualApi,/^webgl[12]$/);
 }
 function failed(id,...args){
  assert.throws(()=>measure('--session',id,'--smoke',...args));
  assert.equal(read(id,'failure.json').stage,'load');
  assert.ok(!fs.existsSync(path.join(shots,id,'frames.json')));
 }
 inject("Object.defineProperty(navigator,'gpu',{value:undefined});const get=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type,...args){return type.includes('webgl')?null:get.call(this,type,...args)}");
 failed('no-api','--webgpu');
 fs.writeFileSync(entry,html);
 failed('missing','--model');
 const model=path.join(cwd,'dist','model.glb');
 fs.writeFileSync(model,modelGlb(false));
 failed('empty','--model');
 fs.writeFileSync(model,modelGlb(true));
 measure('--session','triangle','--smoke','--model');
 verify(read('triangle'),'smoke');
 assert.ok(fs.statSync(path.join(shots,'triangle','frame.png')).size>0);
});

// Self-contained glTF binary fixture with either one triangle or an empty scene.
function modelGlb(triangle){
 const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[triangle?{mesh:0}:{}]};
 if(triangle)Object.assign(doc,{
  meshes:[{primitives:[{attributes:{POSITION:0}}]}],
  accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,1,0]}],
  bufferViews:[{buffer:0,byteLength:36}],buffers:[{byteLength:36}]
 });
 const json=JSON.stringify(doc);
 const length=Math.ceil(json.length/4)*4;
 const bytes=Buffer.alloc(20+length+(triangle?44:0),32);
 const word=(v,i)=>bytes.writeUInt32LE(v,i);
 word(0x46546c67,0);word(2,4);word(bytes.length,8);
 word(length,12);word(0x4e4f534a,16);bytes.write(json,20);
 if(triangle){
  word(36,20+length);word(0x004e4942,24+length);
  [0,0,0,1,0,0,0,1,0].forEach((v,i)=>bytes.writeFloatLE(v,28+length+4*i));
 }
 return bytes;
}
