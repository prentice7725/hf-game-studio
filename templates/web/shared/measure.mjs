import {preview} from 'vite';
import {loadPlaywright} from '../tools/hfgs/playwright.mjs';
import fs from 'node:fs';
const args=process.argv.slice(2);
const flags=args.slice();
let dir='shots';
const pos=flags.indexOf('--session');
if(pos>=0){
 const id=flags[pos+1];
 if(!id||!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(id))throw Error('Invalid session ID');
 flags.splice(pos,2);
 dir+='/'+id;
}
if(flags.some(a=>!['--model','--webgpu','--smoke'].includes(a)))
 throw Error('Use --model, --webgpu, --smoke or one --session <id>');
fs.mkdirSync('shots',{recursive:true});
if(pos>=0)fs.mkdirSync(dir);
let browser,server,stage='launch';
const errors=[];
try{
 const {chromium}=await loadPlaywright();
 browser=await chromium.launch({executablePath:process.env.HFGS_CHROMIUM||undefined});
 stage='preview';
 server=await preview({preview:{port:0,host:'127.0.0.1'}});
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+new URL(r.url()).pathname);});
 page.on('pageerror',e=>errors.push(e.message));
 page.on('console',m=>{if(m.type()==='error')errors.push(m.text());});
 const url=new URL(server.resolvedUrls.local[0]);
 for(const key of ['model','webgpu'])if(args.includes('--'+key))url.searchParams.set(key,'1');
 stage='load';
 await page.goto(url.href);
 const ready=page.locator('#hud[data-stage-ready=true]');
 await page.waitForFunction(()=>{
  const hud=document.querySelector('#hud');
  return hud?.dataset.stageReady==='true'||hud?.textContent==='Load failed';
 },null,{timeout:15000});
 if(!await ready.count())throw Error(errors.join('\n')||'Scene load failed');
 const info=JSON.parse(await ready.getAttribute('data-render-info')||'null');
 if(!info?.actualApi)throw Error('Missing renderer metadata');
 stage='sample';
 if(args.includes('--smoke')&&!args.includes('--model')){
  await page.click('#toggle');
  await page.waitForSelector('#toggle[data-state=paused]');
  await page.click('#toggle');
  await page.waitForSelector('#toggle[data-state=running]');
 }
 const sample=await page.evaluate(async ({count,api})=>{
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
  if(intervals.some(ms=>!Number.isFinite(ms)||ms<=0))throw Error('Invalid frame interval');
  const buffer=[canvas.width,canvas.height];
  if(api!=='webgpu'){
   const gl=canvas.getContext(api==='webgl2'?'webgl2':'webgl');
   if(!gl||gl.isContextLost())throw Error('Missing WebGL context');
   buffer[0]=gl.drawingBufferWidth;
   buffer[1]=gl.drawingBufferHeight;
  }
  return {buffer,intervals,dpr:devicePixelRatio,viewport:[innerWidth,innerHeight]};
 },{count:args.includes('--smoke')?12:300,api:info.actualApi});
 const sorted=sample.intervals.slice().sort((a,b)=>a-b);
 const pct=q=>sorted[Math.ceil(q*sorted.length)-1];
 const report={measurementVersion:1,...info,mode:args.includes('--smoke')?'smoke':'measure',
  timingSource:'requestAnimationFrame',displayFps:null,browser:browser.version(),renderer:await ready.innerText(),args,
  fps:1000*sorted.length/sorted.reduce((a,b)=>a+b),p50:pct(.5),p95:pct(.95),p99:pct(.99),...sample};
 stage='capture';
 await page.screenshot({path:dir+'/frame.png'});
 if(errors.length)throw Error(errors.join('\n'));
 fs.writeFileSync(dir+'/frames.json',JSON.stringify(report,null,2));
 console.log(JSON.stringify({...report,intervals:sorted.length}));
}catch(error){
 if(pos>=0)fs.writeFileSync(dir+'/failure.json',JSON.stringify({stage,args,message:String(error),errors},null,2));
 throw error;
}finally{
 try{await browser?.close();}finally{await server?.close();}
}
