import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {loadPlaywright} from '../tools/playwright.mjs';
import {genre,genres} from '../scripts/genre.mjs';

test('프로토타입의 실제 입력과 자동 전략 결과가 일치한다',async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hf genre '));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const browser=await (await loadPlaywright()).chromium.launch();
 t.after(()=>browser.close());
 const page=await browser.newPage({viewport:{width:320,height:720}});
 page.setDefaultTimeout(3000);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 for(const name of genres){
  const installed=await genre('apply',name,dir);
  const load=async file=>(await import(pathToFileURL(path.join(installed.dir,file)))).default;
  const rules=await load('rules.js'),create=await load('engine.js');
  await page.goto(pathToFileURL(installed.preview).href);
  for(const strategy of ['steady','bold']){
   const indices=[];
   const model=create({...rules,select(...args){
    const i=rules.select(...args);indices.push(i);return i;
   }},42);
   const result=model.auto(strategy);
   await page.fill('#seed','42');
   await page.click('#restart');
   for(const i of indices)await page.locator('#actions button').nth(i).click();
   assert.equal(await page.textContent('#score'),'현재 점수 '+result.score);
   assert.equal(await page.locator('li').count(),result.turns);
   assert.equal(await page.locator('#actions button').count(),0);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  }
 }
 assert.deepEqual(errors,[]);
});
