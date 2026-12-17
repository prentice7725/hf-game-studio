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
});
