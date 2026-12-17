// Run after build. Sample presentation intervals, not GPU execution time.
import {preview} from 'vite';
import {loadPlaywright} from '../tools/hfgs/playwright.mjs';
import fs from 'node:fs';
const args=process.argv.slice(2);
if(args.some(a=>!['--model','--webgpu','--smoke'].includes(a)))throw Error('Use --model, --webgpu or --smoke');
const {chromium}=await loadPlaywright();
const browser=await chromium.launch({executablePath:process.env.HFGS_CHROMIUM||undefined});
let server;
try{
 server=await preview({preview:{port:0,host:'127.0.0.1'}});
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 const errors=[];
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 const url=new URL(server.resolvedUrls.local[0]);
 for(const key of ['model','webgpu'])if(args.includes('--'+key))url.searchParams.set(key,'1');
 await page.goto(url.href);
 const ready=page.locator('#hud[data-stage-ready=true]');
 await ready.waitFor({timeout:15000}).catch(e=>{throw Error(errors.join('\n')||e.message);});
 if(args.includes('--smoke')&&!args.includes('--model')){
  await page.click('#toggle');
  await page.waitForSelector('#toggle[data-state=paused]');
  await page.click('#toggle');
  await page.waitForSelector('#toggle[data-state=running]');
 }
 const sample=await page.evaluate(async count=>{
  const canvas=document.querySelector('canvas');
  if(!canvas?.width||!canvas.height)throw Error('Missing drawing buffer');
  const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  for(let i=0;i<15;i++)await tick();
  const intervals=[];
  let start=await tick();
  for(let i=0;i<count;i++){
   const now=await tick();
   intervals.push(now-start);
   start=now;
  }
  return {buffer:[canvas.width,canvas.height],intervals};
 },args.includes('--smoke')?12:300);
 const sorted=sample.intervals.slice().sort((a,b)=>a-b);
 const pct=q=>sorted[Math.ceil(q*sorted.length)-1];
 const report={browser:browser.version(),renderer:await ready.innerText(),args,
  fps:1000*sorted.length/sorted.reduce((a,b)=>a+b),p50:pct(.5),p95:pct(.95),p99:pct(.99),...sample};
 await page.screenshot({path:'shots/frame.png'});
 if(errors.length)throw Error(errors.join('\n'));
 fs.writeFileSync('shots/frames.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify({...report,intervals:sorted.length}));
}finally{
 await browser.close();
 await server?.close();
}
