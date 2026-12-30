import {crc32} from 'node:zlib';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {snapshot,compare} from '../tools/visual-regression.mjs';
import {encodeRgb} from '../tools/png-rgb.mjs';
import {decodePng} from '../tools/check-assets.mjs';

function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-s28-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const file=name=>path.join(dir,name);
 function png(name,points){
  const rows=Buffer.alloc(26);
  for(const x of points)rows[1+x*3]=200;
  const bytes=encodeRgb(4,2,rows);
  fs.writeFileSync(file(name),bytes);
  return createHash('sha256').update(bytes).digest('hex');
 }
 const image_sha256=png('old.png',[]);
 png('new.png',[1,3]);png('animation.png',[3]);
 const approval={verification_id:'1'.repeat(64),record_sha256:'2'.repeat(64),image_sha256};
 const screen={scene:'Camp / Chronicle',locale:'ko',width:4,height:2,file:'old.png'};
 const base={...screen,approval,regions:[{name:'Shortcut label L',x:1,y:0,w:1,h:1}],
  allow:[{name:'Camera',x:3,y:0,w:1,h:2}]};
 function list(name,screens){
  fs.writeFileSync(file(name),JSON.stringify({screens}));
  return file(name);
 }
 const baseline=file('baseline.json');
 const seal=screens=>snapshot(list('input.json',screens),baseline);
 let id=0;
 const run=(pin,screens)=>compare(baseline,pin,list('current.json',screens),file('out'+ ++id));
 return {file,png,screen,base,seal,run,list,baseline};
}

test('Condotta M6.5d 144 screens match, then only 8 require review',t=>{
 const {file,screen,base,seal,run,baseline}=fixture(t);
 const current=Array.from({length:144},(_,i)=>({...screen,scene:'Camp / '+i}));
 const pin=seal(current.map(s=>({...base,...s})));
 const original=fs.readFileSync(baseline);
 const same=run(pin,current);
 assert.equal(same.counts.unchanged,144);
 assert.ok(same.screens.every(s=>s.approval_reference?.record_sha256===base.approval.record_sha256));
 assert.deepEqual(fs.readdirSync(file('out1')).sort(),['report.json','review.md']);
 for(const s of current.slice(0,8))s.file='new.png';
 const report=run(pin,current.reverse());
 assert.deepEqual(report.counts,{total:144,unchanged:136,allowed:0,changed:8,new:0,missing:0});
 assert.equal(report.affected_scenes.length,8);
 const first=report.screens[0];
 assert.equal(first.approval_reference,undefined);
 assert.equal(first.changed_pixels,1);
 assert.equal(first.ignored_pixels,1);
 assert.deepEqual(first.bounds,{x:1,y:0,w:1,h:1});
 assert.deepEqual(first.regions,['Shortcut label L']);
 assert.equal(decodePng(fs.readFileSync(file('out2/1-diff.png'))).rgba.readUInt32BE(4),0xff3065ff);
 assert.equal(fs.readFileSync(file('out2/review.md'),'utf8').match(/^## /gm).length,8);
 assert.deepEqual(fs.readFileSync(baseline),original);
});

test('allowed motion never inherits approval, locale and resolution are independent',t=>{
 const {file,screen,base,seal,run}=fixture(t);
 const pin=seal([base,{...base,locale:'en'}]);
 fs.writeFileSync(file('small.png'),encodeRgb(1,1,Buffer.alloc(4)));
 const report=run(pin,[{...screen,file:'animation.png'},{...screen,width:1,height:1,file:'small.png'}]);
 assert.deepEqual(report.counts,{total:3,unchanged:0,allowed:1,changed:0,new:1,missing:1});
 assert.ok(report.screens.every(s=>!s.approval_reference));
});

test('reject stale references, tampered baselines, policy overrides, malformed input and overwrites',t=>{
 const {file,screen,base,seal,run,png,baseline}=fixture(t);
 assert.throws(()=>seal([{...base,file:'new.png'}]),/IMAGE_CHANGED/);
 assert.throws(()=>seal([{...base,file:'../old.png'}]),/INVALID_SCREEN/);
 assert.throws(()=>seal([{...base,allow:[{...base.allow[0],w:2}]}]),/INVALID_REGION/);
 assert.throws(()=>seal([{...base,allow:[{name:'all',x:0,y:0,w:4,h:2}]}]),/FULL_SCREEN_MASK/);
 const pin=seal([base]);
 assert.throws(()=>seal([base]),/EEXIST/);
 assert.throws(()=>run(pin,[base]),/BASELINE_POLICY_ONLY/);
 assert.throws(()=>run(pin,[screen,screen]),/DUPLICATE/);
 assert.throws(()=>run(pin,[{...screen,file:'missing.png'}]),/ENOENT/);
 assert.throws(()=>run(pin,[{...screen,width:5}]),/INVALID_SCREEN_FORMAT/);
 png('old.png',[2]);
 assert.throws(()=>run(pin,[screen]),/IMAGE_CHANGED/);
 fs.appendFileSync(baseline,' ');
 assert.throws(()=>run(pin,[screen]),/BASELINE_CHANGED/);
 assert.ok(fs.existsSync(file('old.png')));
});

test('CLI distinguishes clean, review needed, and invalid input',t=>{
 const {file,screen,base,seal,list,baseline}=fixture(t);
 const pin=seal([base]);
 const cli=fileURLToPath(new URL('../tools/visual-regression.mjs',import.meta.url));
 for(const [i,screens] of [[0,[screen]],[1,[]],[2,[base]]]){
  const result=spawnSync(process.execPath,[cli,'compare',baseline,pin,list('now.json',screens),file('cli'+i)]);
  assert.equal(result.status,i,result.stderr.toString());
 }
});

test('720p and 1080p re-encoded pixels match without reusing approval',t=>{
 const {file,base,seal,run}=fixture(t);
 const current=[],before=[];
 for(const [width,height] of [[1280,720],[1920,1080]]){
  const png=encodeRgb(width,height,Buffer.alloc((width*3+1)*height));
  const image_sha256=createHash('sha256').update(png).digest('hex');
  const screen={scene:base.scene,locale:'ko',width,height};
  fs.writeFileSync(file(height+'-a.png'),png);
  // Split the compressed stream across two legal IDAT chunks.
  function idat(data){
   const chunk=Buffer.alloc(data.length+12);
   chunk.writeUInt32BE(data.length);chunk.write('IDAT',4);data.copy(chunk,8);
   chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4);
   return chunk;
  }
  fs.writeFileSync(file(height+'-b.png'),Buffer.concat([png.subarray(0,33),
   idat(png.subarray(41,48)),idat(png.subarray(48,-16)),png.subarray(-12)]));
  before.push({...screen,file:height+'-a.png',approval:{...base.approval,image_sha256}});
  current.push({...screen,file:height+'-b.png'});
 }
 const report=run(seal(before),current);
 assert.equal(report.counts.unchanged,2);
 for(const row of report.screens){
  assert.notEqual(row.baseline_sha256,row.current_sha256);
  assert.equal(row.approval_reference,undefined);
 }
});
