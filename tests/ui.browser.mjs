// Optional integration suite. Run with node --test tests/ui.browser.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import {loadPlaywright} from '../tools/playwright.mjs';
import {checkLayout} from '../tools/screenshot.mjs';

test('Showcase 화면과 조작',async t=>{
 const browser=await (await loadPlaywright()).chromium.launch();
 t.after(()=>browser.close());
 const page=await browser.newPage({reducedMotion:'reduce'});
 page.setDefaultTimeout(3000);
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 await page.goto(new URL('../templates/ui/index.html',import.meta.url).href);
 const $=s=>page.locator(s);
 const state=s=>$('#states [data-state="'+s+'"]').click();
 for(const [width,height] of [[1280,720],[1366,768],[1920,1080],[2560,1440],[3440,1440],[768,1024],[360,740],[320,640]]){
  await page.setViewportSize({width,height});
  assert.equal(await $('article').count(),12);
  for(const mode of ['default','hover','selected','disabled','error','success','running']){
   await state(mode);
   assert.equal(await $('.hf-ui[data-state="'+mode+'"]').count(),12);
   assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),width+' '+mode);
   if(width>=1280)assert.deepEqual(await $('article').evaluateAll(checkLayout),[],width+' '+mode);
   assert.equal(await $('.hf-button button').isDisabled(),['disabled','running'].includes(mode));
  }
 }
 await page.setViewportSize({width:1280,height:720});
 await $('#reset').click();
 await $('.hf-button button').click();
 assert.match(await $('#event').textContent(),/실행됨/);
 await $('.hf-dial input').press('ArrowRight');
 assert.equal(await $('.hf-dial strong').textContent(),'66%');
 const rect=await $('.hf-dial input').boundingBox();
 await page.mouse.move(rect.x+rect.width/2,rect.y+50);
 await page.mouse.down();
 await page.mouse.move(rect.x+rect.width-1,rect.y+50,{steps:5});
 await page.mouse.up();
 assert.equal(await $('.hf-dial input').inputValue(),'100');
 for(const kind of ['socket','connector']){
  const b=$('.hf-'+kind+' button');
  await b.click();
  assert.equal(await b.getAttribute('aria-pressed'),'true');
  await b.press('Enter');
  assert.equal(await b.getAttribute('aria-pressed'),'false');
 }
 await $('summary').press('Enter');
 assert.equal(await $('details').getAttribute('open'),null);
 await $('.hf-tooltip button').focus();
 assert.equal(await $('[role=tooltip]').isVisible(),true);
 await page.keyboard.press('Escape');
 assert.equal(await $('[role=tooltip]').isVisible(),false);
 for(const kind of ['inventory','choice']){
  const buttons=$('.hf-'+kind+' button');
  await buttons.first().press('ArrowRight');
  await page.keyboard.press('Enter');
  assert.equal(await buttons.nth(1).getAttribute('aria-pressed'),'true');
  assert.equal(await buttons.first().getAttribute('aria-pressed'),'false');
 }
 const down=$('.hf-quantity button').first();
 await down.click();await down.click();
 assert.equal(await down.isDisabled(),true);
 assert.equal(await $('.hf-quantity output').textContent(),'1');
 await $('#compare').click();
 assert.equal(await $('article').count(),84);
 assert.equal(await page.evaluate(()=>new Set([...document.querySelectorAll('[id]')].map(e=>e.id)).size===document.querySelectorAll('[id]').length),true);
 await $('#reset').click();
 assert.equal(await $('.hf-dial input').inputValue(),'65');
 assert.deepEqual(errors,[]);
});
