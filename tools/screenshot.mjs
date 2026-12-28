#!/usr/bin/env node
// 화면을 실제로 띄워 보고 스크린샷을 남긴다. UI 작업의 수용 검사다.
// 사용법:
//   node tools/hfgs/screenshot.mjs --serve "npm run dev" --url http://localhost:5173 --selector "#contract-board" [--expect-text "계약"]
//   node tools/hfgs/screenshot.mjs --file dist/index.html --selector canvas
//   node tools/hfgs/screenshot.mjs --electron . --selector "#app"
// --ready-selector: 클릭·시나리오 전에 앱의 준비 마커가 나타나기를 기다린다.
// --steps: 같은 페이지에서 click / wait_for / shot을 순서대로 실행하는 JSON 파일.
// --serve: 개발 서버를 이 도구가 직접 띄우고, --url이 응답할 때까지 기다렸다가 찍은 뒤 프로세스 트리째 종료한다.
//   검사는 아무 때나 돌 수 있어야 하므로 떠 있는 서버에 기대지 않는다. 끝날 때 자식 프로세스를 남기지 않는다.
// 실패 조건: 서버가 뜨지 않음, 페이지 오류(uncaught exception), 콘솔 error, 선택자 없음, 기대 문구 없음.
// 스크린샷은 저장소 밖(HFGS_HOME/screenshots, HFGS_SCREENSHOT_DIR로 변경)에 저장한다. 임시 폴더는 정리되면 화면 증거가 사라진다. 저장소 안에 쓰면 verify가 범위 밖 변경으로 본다.
// Playwright가 대상 저장소나 전역에 설치되어 있어야 한다.
import {serverEnv,prepareServer,verifyResponse,proof} from './browser-server.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {fork,spawn,spawnSync} from 'node:child_process';
import {loadPlaywright} from './playwright.mjs';
import {pathToFileURL} from 'node:url';

const sleep=ms=>new Promise(r=>setTimeout(r,ms));

export function parseArgs(argv){
 const o={timeout:15000,serveTimeout:60000};
 const keys={'--url':'url','--file':'file','--electron':'electron','--serve':'serve','--serve-timeout':'serveTimeout','--selector':'selector','--expect-text':'expectText','--name':'name','--timeout':'timeout','--width':'width','--height':'height'};
 Object.assign(keys,{'--layout':'layout','--baseline':'baseline','--max-diff':'maxDiff','--steps':'stepsFile','--ready-selector':'readySelector'});
 for(let i=0;i<argv.length;i++){
  if(argv[i]==='--click'&&argv[i+1]?.trim()){
   (o.clicks??=[]).push(argv[++i]);
   continue;
  }
  const k=keys[argv[i]];
  if(!k||argv[i+1]===undefined)throw Error(`알 수 없는 인자이거나 값이 없음: ${argv[i]}`);
  o[k]=argv[++i];
 }
 for(const k of ['timeout','serveTimeout','width','height'])if(o[k]!==undefined)o[k]=Number(o[k]);
 if([o.timeout,o.serveTimeout].some(value=>!Number.isSafeInteger(value)||value<0))
  throw Error('--timeout과 --serve-timeout은 밀리초 단위 0 이상의 정수');
 if([o.url,o.file,o.electron].filter(Boolean).length!==1)throw Error('--url, --file, --electron 중 하나만 지정');
 if(o.serve&&!o.url)throw Error('--serve에는 서버 주소(--url)가 필요');
 if(!o.selector)throw Error('--selector 필요');
 for(const [key,flag] of [['stepsFile','--steps'],['readySelector','--ready-selector']])
  if(o[key]!==undefined&&!o[key].trim())throw Error(`${flag} 값 필요`);
 if(o.stepsFile&&o.clicks)throw Error('--steps에는 클릭을 JSON에 적을 것');
 for(const k of ['width','height'])if(o[k]!==undefined&&(o.electron||!Number.isSafeInteger(o[k])||o[k]<1))
  throw Error(`--${k}는 웹 전용 양의 정수`);
 if(o.maxDiff!==undefined){
  if(!o.baseline||!o.maxDiff.trim()||!(Number(o.maxDiff)>=0&&Number(o.maxDiff)<=1))throw Error('--max-diff는 기준 이미지와 함께 0~1');
  o.maxDiff=Number(o.maxDiff);
 }
 if(o.baseline!==undefined&&(!o.baseline.trim()||o.electron))throw Error('--baseline은 웹 전용 PNG');
 return o;
}

const nonempty=value=>typeof value==='string'&&Boolean(value.trim());

export function readSteps(file){
 const steps=JSON.parse(fs.readFileSync(file,'utf8'));
 if(!Array.isArray(steps)||!steps.length)throw Error('steps는 비어 있지 않은 배열');
 const names=new Set();
 for(const [i,step] of steps.entries()){
  const keys=Object.keys(step??{});
  const key=keys[0],value=step?.[key];
  const invalid=()=>{throw Error(`steps[${i}]: click, wait_for, shot 중 하나의 올바른 값 필요`);};
  if(keys.length!==1)invalid();
  if(key==='click'&&nonempty(value))continue;
  if(key==='wait_for'&&value&&nonempty(value.selector)&&
     Object.keys(value).every(k=>k==='selector'||k==='text')&&
     (value.text===undefined||nonempty(value.text)))continue;
  if(key==='shot'&&typeof value==='string'&&/^[A-Za-z0-9_-]{1,60}$/.test(value)&&!names.has(value)){
   names.add(value);
   continue;
  }
  invalid();
 }
 return steps;
}

async function waitForVisible(page,selector,text,timeout){
 const locator=page.locator(selector);
 if(text===undefined)return locator.first().waitFor({state:'visible',timeout});
 const end=timeout===0?Infinity:performance.now()+timeout;
 while(performance.now()<end){
  for(const match of await locator.all()){
   const remaining=end-performance.now();
   if(remaining<=0)break;
   if(await match.isVisible()){
    const content=await match.innerText({timeout:timeout===0?0:Math.ceil(remaining)}).catch(()=>'');
    if(content.includes(text))return;
   }
  }
  await sleep(Math.max(0,Math.min(50,end-performance.now())));
 }
 throw Error(`${selector}에서 기대 문구를 찾지 못함: ${JSON.stringify(text)}`);
}

export async function runSteps(page,steps,{timeout,shot}){
 for(const [i,step] of steps.entries()){
  try{
   if(step.click)await page.locator(step.click).click({timeout});
   else if(step.wait_for)await waitForVisible(page,step.wait_for.selector,step.wait_for.text,timeout);
   else await shot(step.shot);
  }catch(e){return `시나리오 단계 ${i+1} 실패 (${Object.keys(step)[0]}): ${e.message}`;}
 }
 return null;
}

// The supervisor owns the shell. IPC closes even when the screenshot runner
// is killed without a signal handler (including a spawnSync timeout).
export function startServer(command,{cwd=process.cwd(),env=process.env}={}){
 const id=randomUUID();
 const child=fork(new URL(import.meta.url),['--server-guard'],{
  cwd:os.tmpdir(),env,execArgv:[],windowsHide:true,detached:true,
  stdio:['ignore','ignore','pipe','ipc']
 });
 child.serverId=id;
 let stderr='';
 child.stderr.on('data',d=>{stderr=(stderr+d).slice(-2000);});
 child.exited=new Promise(resolve=>{
  child.once('exit',resolve);
  child.once('error',e=>{stderr=e.message;resolve(2);});
 });
 child.stderrTail=()=>stderr.trimEnd();
 child.send({command,id,cwd:path.resolve(cwd)},e=>{if(e)stderr=e.message;});
 return child;
}

function supervise(){
 let server,closing=false;
 const close=async()=>{
  if(closing)return;
  closing=true;
  try{if(server?.pid)await killTree(server);}
  catch(e){server?.unref();console.error(e.message);process.exitCode=2;}
  finally{
   server?.stderr.destroy();
   if(process.connected)process.disconnect();
  }
 };
 process.stderr.on('error',close);
 process.once('disconnect',close);
 process.once('SIGTERM',close);
 process.once('SIGINT',close);
 process.once('message',({command,id,cwd})=>{
  if(closing||!process.connected)return;
  server=spawn(command,{cwd,env:serverEnv(process.env.HFGS_CHECK_ROOT??cwd,id),
   windowsHide:true,shell:true,detached:process.platform!=='win32',stdio:['ignore','ignore','pipe']});
  server.stderr.pipe(process.stderr,{end:false});
  server.once('error',e=>{console.error(e.message);close();});
  server.exited=new Promise(resolve=>server.once('exit',resolve));
  server.exited.then(close);
 });
}

// 주소가 응답할 때까지 기다린다. 서버가 먼저 죽으면 바로 실패한다.
export async function waitForUrl(url,child,timeout){
 const end=Date.now()+timeout;
 let dead=false;
 child.exited.then(()=>{dead=true;});
 while(Date.now()<end){
  if(dead)throw Error(`서버가 응답 전에 종료됨: ${child.stderrTail().trim().split('\n').pop()??''}`);
  let res;
  try{res=await fetch(url,{redirect:'manual',signal:AbortSignal.timeout(2000)});}
  catch{await sleep(250);continue;}
  await res.body?.cancel();
  verifyResponse(res.status,res.headers.get('x-hfgs-server'),child.serverId);
  return;
 }
 throw Error(`서버가 ${timeout}ms 안에 응답하지 않음: ${url}`);
}

const groupAlive=pid=>{try{process.kill(-pid,0);return true;}catch(e){return e.code==='EPERM';}};

// 서버를 자식·손자 프로세스까지 종료한다. 남은 프로세스가 있으면 다음 검사나 리뷰에 섞인다.
export async function stopServer(child){
 if(!child?.pid)return;
 try{
  if(child.connected)child.disconnect();
  const status=await child.exited;
  if(status!==0)throw Error('SERVER_STOP_FAILED: '+child.stderrTail());
 }
 // 남은 프로세스가 파이프를 붙잡아 이 도구가 끝나지 않는 일이 없게 한다.
 finally{child.stderr?.destroy();}
}

async function killTree(child){
 if(process.platform==='win32'){
  if(child.exitCode!==null||child.signalCode!==null)return;
  const result=spawnSync(path.join(process.env.SystemRoot,'System32','taskkill.exe'),['/PID',String(child.pid),'/T','/F'],{windowsHide:true,stdio:'pipe'});
  if(result.status!==0&&child.exitCode===null)throw Error('SERVER_STOP_FAILED: '+(result.error?.code??result.status));
  let timer;
  try{
   const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('SERVER_STOP_TIMEOUT')),5000);});
   await Promise.race([child.exited,timeout]);
  }finally{clearTimeout(timer);}
  return;
 }
 if(!groupAlive(child.pid))return;
 try{process.kill(-child.pid,'SIGTERM');}catch{}
 for(let i=0;i<50&&groupAlive(child.pid);i++)await sleep(100);
 if(groupAlive(child.pid)){
  try{process.kill(-child.pid,'SIGKILL');}catch{}
  for(let i=0;i<20&&groupAlive(child.pid);i++)await sleep(100);
 }
 if(groupAlive(child.pid))throw Error(`서버 프로세스 그룹(${child.pid})을 종료하지 못함`);
}

async function capture(o){
 // 찍을 파일이 아직 없는 것은 작업 결과가 틀린 것(exit 1)이지 검사를 못 돌린 것(exit 2)이 아니다.
 if(o.file&&!fs.existsSync(o.file))return [`파일 없음: ${o.file}`];
 const pw=await loadPlaywright();
 const problems=[];
 let app,browser,page;
 if(o.electron){
  app=await pw._electron.launch({args:[o.electron]});
  page=await app.firstWindow();
 }else{
  browser=await pw.chromium.launch();
  page=await browser.newPage({viewport:{width:o.width??1280,height:o.height??720}});
 }
 page.on('pageerror',e=>problems.push(`페이지 오류: ${e.message}`));
 page.on('console',m=>{if(m.type()==='error')problems.push(`콘솔 오류: ${m.text()}`);});
 try{
  if(!o.electron){
   const target=o.url??pathToFileURL(path.resolve(o.file)).href;
   const response=await page.goto(target,{waitUntil:'load',timeout:o.timeout});
   if(o.serve){
    if(!response||new URL(response.url()).origin!==new URL(target).origin)throw Error('SERVER_ORIGIN_CHANGED');
    verifyResponse(response.status(),await response.headerValue('x-hfgs-server'),o.serverId);
   }
  }
  if(o.readySelector){
   try{await waitForVisible(page,o.readySelector,undefined,o.timeout);}
   catch{return [...problems,`화면 준비 시간 초과: ${o.readySelector}`];}
  }
  const dir=process.env.HFGS_SCREENSHOT_DIR??path.join(process.env.HFGS_HOME??path.join(os.homedir(),'.hf-game-studio'),'screenshots');
  const name=(o.name??o.selector).replace(/[^\w.-]+/g,'_').slice(0,60)||'screen';
  const runId=`${Date.now()}-${randomUUID().slice(0,8)}`;
  const shot=async(step,baseline=false)=>{
   fs.mkdirSync(dir,{recursive:true});
   const out=path.join(dir,`${name}-${runId}${step?'-step-'+step:''}.png`);
   const image=await page.screenshot({path:out,timeout:o.timeout,fullPage:!o.electron,
    ...(baseline?{animations:'disabled',caret:'hide'}:{})});
   console.log(`스크린샷: ${out}`);
   return image;
  };
  if(o.steps){
   const failure=await runSteps(page,o.steps,{timeout:o.timeout,shot});
   if(failure)return [...problems,failure];
  }
  for(const selector of o.clicks??[]){
   try{await page.locator(selector).click({timeout:o.timeout});}
   catch(e){problems.push(`클릭 실패: ${selector} ${e.message}`);break;}
  }
  try{await waitForVisible(page,o.selector,o.expectText,o.timeout);}
  catch{
   const visible=await page.locator(o.selector).first().isVisible().catch(()=>false);
   problems.push(visible&&o.expectText?`기대 문구 없음: ${JSON.stringify(o.expectText)}`:`선택자가 보이지 않음: ${o.selector}`);
  }
  if(o.layout){
   await page.evaluate(()=>document.fonts.ready.then(()=>true));
   problems.push(...await page.locator(o.layout).evaluateAll(checkLayout));
  }
  const actual=await shot(undefined,Boolean(o.baseline));
  if(o.baseline){
   // 게임이 변경한 DOM과 분리된 빈 페이지에서 두 PNG를 디코딩한다.
   const clean=await browser.newPage();
   const result=await clean.evaluate(compareScreens,[fs.readFileSync(o.baseline),actual].map(b=>b.toString('base64')));
   console.log('화면 비교: '+JSON.stringify(result));
   if(result.error)problems.push(result.error);
   else if(result.ratio>(o.maxDiff??0))problems.push('변경 픽셀 비율 초과: '+result.ratio);
  }
 }finally{
  await (app??browser).close();
 }
 return problems;
}

// Playwright가 브라우저에서 실행한다. 겹치면 안 되는 동등한 UI 요소만 지정한다.
export function checkLayout(nodes,width=innerWidth,height=innerHeight){
 if(!nodes.length)return ['레이아웃 검사 대상 없음'];
 const errors=[],boxes=[];
 for(const [i,node] of nodes.entries()){
  const r=node.getBoundingClientRect(),name=node.id||`요소[${i}]`;
  if(!r.width||!r.height||r.left<0||r.top<0||r.right>width||r.bottom>height)
   errors.push(`화면 이탈 또는 크기 없음: ${name}`);
  if(node.scrollWidth>node.clientWidth||node.scrollHeight>node.clientHeight)
   errors.push(`내용 넘침: ${name}`);
  for(const [other,b] of boxes)if(r.left<b.right&&r.right>b.left&&r.top<b.bottom&&r.bottom>b.top)
   errors.push(`겹침: ${other}, ${name}`);
  boxes.push([name,r]);
 }
 return errors;
}

async function compareScreens(images){
 const read=async data=>{
  const image=new Image();
  image.src='data:image/png;base64,'+data;
  await image.decode();
  const canvas=document.createElement('canvas');
  canvas.width=image.width;canvas.height=image.height;
  const ctx=canvas.getContext('2d');
  ctx.drawImage(image,0,0);
  return ctx.getImageData(0,0,image.width,image.height);
 };
 const [a,b]=await Promise.all(images.map(read));
 const {width,height}=a;
 if(width!==b.width||height!==b.height)return {error:`크기 불일치: ${width}×${height} → ${b.width}×${b.height}`};
 const before=new Uint32Array(a.data.buffer),after=new Uint32Array(b.data.buffer);
 let changed=0,left=width,top=height,right=0,bottom=0;
 for(let i=0;i<before.length;i++)if(before[i]!==after[i]){
  const x=i%width,y=Math.floor(i/width);
  changed++;left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=y;
 }
 return {changed,ratio:changed/before.length,bounds:changed?{left,top,right,bottom}:null};
}

async function main(){
 const o=parseArgs(process.argv.slice(2));
 if(o.stepsFile)o.steps=readSteps(o.stepsFile);
 let server,problems;
 try{
  if(o.serve){
   const prepared=await prepareServer(o.serve,o.url);
   o.url=prepared.url;
   server=startServer(prepared.command,{env:prepared.env});
   o.serverId=server.serverId;
   await waitForUrl(o.url,server,o.serveTimeout);
   proof(process.env.HFGS_RUN_ID);
  }
  problems=await capture(o);
 }finally{
  await stopServer(server);
 }
 if(problems.length){for(const p of problems)console.error('FAIL '+p);process.exit(1);}
 console.log('OK');
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 if(process.send&&process.argv[2]==='--server-guard')supervise();
 else main().catch(e=>{console.error(e.message);process.exit(2);});
}
