// Opt-in Windows smoke and soak checks for the packaged Orbit starters.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {performance} from 'node:perf_hooks';
const {_electron}=createRequire(import.meta.url)('playwright');
const [exe,output,seconds='120']=process.argv.slice(2);
assert.ok(exe&&output&&Number(seconds)>=0&&Number.isFinite(Number(seconds)));
const executablePath=path.resolve(exe);
const profile=fs.mkdtempSync(path.join(os.tmpdir(),'orbit-profile-'));
fs.mkdirSync(output,{recursive:true});
const result={at:new Date(),os:os.release(),runs:[]};
async function launch(mode,fn){
 const start=performance.now();
 const app=await _electron.launch({executablePath,args:['--hfgs-check','--user-data-dir='+profile,...(mode==='model'?['--model']:[])]});
 try{
  const page=await app.firstWindow();
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.on('requestfailed',r=>errors.push(r.url()));
  page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
  await page.waitForFunction(()=>document.querySelector('#hud')?.dataset.stageReady==='true'||document.querySelector('#hud')?.textContent==='Load failed',null,{timeout:20000,polling:100})
   .catch(e=>{throw Error(JSON.stringify(errors)+' '+e.message)});
  const readyMs=performance.now()-start;
  const hud=page.locator('#hud');
  assert.equal(await hud.getAttribute('data-stage-ready'),'true',JSON.stringify(errors));
  const info=JSON.parse(await hud.getAttribute('data-render-info'));
  const status=await app.evaluate(({BrowserWindow,app})=>{
   const w=BrowserWindow.getAllWindows()[0];
   const {sandbox,contextIsolation,nodeIntegration}=w.webContents.getLastWebPreferences();
   return {sandbox,contextIsolation,nodeIntegration,visible:w.isVisible(),packaged:app.isPackaged,electron:process.versions.electron};
  });
  assert.ok(status.packaged&&!status.visible&&status.sandbox&&status.contextIsolation&&!status.nodeIntegration);
  assert.ok(page.url().startsWith('hfgame://local/'));
  const resources=await page.evaluate(()=>performance.getEntriesByType('resource').map(e=>e.name));
  assert.ok(resources.every(u=>/^(hfgame:\/\/local\/|data:|blob:)/.test(u)));
  if(mode==='model')assert.ok(page.url().includes('?model'),page.url());
  const run={mode,readyMs,info,status,resources};
  console.log(mode,info.engine,info.actualApi,info.device,Math.round(readyMs));
  result.runs.push(run);
  await fn(page,app,run);
  run.audit=await app.evaluate(({app})=>app.hfgsAudit);
  assert.deepEqual(run.audit.failed,[]);
  assert.deepEqual(run.audit.blocked,[]);
  assert.ok(run.audit.loaded.includes('index.html'));
  if(mode==='model')assert.ok(run.audit.loaded.includes('model.glb'));
  assert.deepEqual(errors,[]);
  run.errors=errors.slice();
  if(mode==='start'){
   const probe='https://offline.invalid/hfgs-probe';
   const denied=await page.evaluate(url=>fetch(url).then(()=>false,()=>true),probe);
   const blocked=await app.evaluate(({app})=>app.hfgsAudit.blocked);
   assert.ok(denied&&blocked.includes(probe),'External request was not blocked by the app');
   run.externalProbeBlocked=true;
  }
  const png=await page.screenshot({path:path.join(output,mode+'.png')});
  if(mode==='model'){
   // Ignore the HUD and compare the central area with the Orbit clear color.
   run.visiblePixels=await app.evaluate(({nativeImage},base64)=>{
    const image=nativeImage.createFromBuffer(Buffer.from(base64,'base64'));
    const {width,height}=image.getSize();
    const pixels=image.toBitmap();
    let count=0;
    for(let y=Math.floor(height*.3);y<height*.7;y++)for(let x=Math.floor(width*.3);x<width*.7;x++){
     const i=(y*width+x)*4;
     if(Math.abs(pixels[i]-39)+Math.abs(pixels[i+1]-24)+Math.abs(pixels[i+2]-8)>60)count++;
    }
    return count;
   },png.toString('base64'));
   assert.ok(run.visiblePixels>100,'No visible GLB geometry in central crop');
  }
 }finally{await app.close()}
}
const state=p=>p.locator('#toggle').getAttribute('data-state');
async function save(p){
 await p.keyboard.press('KeyS');
 const value=await p.locator('#hud').getAttribute('data-saved');
 assert.ok(value&&Number(value)>0);
 return value;
}
let saved;
await launch('start',async(p,app,run)=>{
 await p.waitForTimeout(2000);
 await p.keyboard.press('Space');
 assert.equal(await state(p),'paused');
 run.saved=saved=await save(p);
 await p.waitForTimeout(150);
 assert.equal(await save(p),saved);
 run.sizes=[];
 for(const [w,h] of [[960,600],[1280,800]]){
  await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setContentSize(...size),[w,h]);
  await p.waitForTimeout(500);
  await p.waitForFunction(([w,h])=>innerWidth===w&&innerHeight===h&&document.querySelector('canvas').clientWidth===w&&document.querySelector('canvas').clientHeight===h,[w,h],{polling:100,timeout:5000});
  run.sizes.push(await p.evaluate(()=>{const c=document.querySelector('canvas');return [innerWidth,innerHeight,c.width,c.height]}));
 }
});
if(result.runs[0].info.engine==='babylon')await launch('model',async p=>{
 assert.equal(await p.locator('h1').textContent(),'Model');
});
await launch('restart',async(p,app,run)=>{
 run.restored=await p.locator('#hud').getAttribute('data-restored');
 assert.equal(run.restored,saved);
 assert.equal(await state(p),'paused');
 assert.equal(await save(p),saved);
 await p.keyboard.press('Space');
 assert.equal(await state(p),'running');
 const start=performance.now();
 run.samples=[];
 do{
  await p.waitForTimeout(2000);
  const value=await save(p);
  assert.notEqual(value,saved);
  saved=value;
  run.samples.push({ms:performance.now()-start,angle:Number(value)});
  if(run.samples.length%15===0)console.log(run.samples.length,run.samples.at(-1).ms);
 }while(performance.now()-start<Number(seconds)*1000);
 await p.keyboard.press('Space');
 assert.equal(await state(p),'paused');
});
fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(result,null,2));
console.log('PASS',result.runs[0].info.engine);
