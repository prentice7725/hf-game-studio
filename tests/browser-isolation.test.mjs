import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import {execFileSync} from 'node:child_process';
import {describePlan,strands} from '../scripts/wave.mjs';
import {resources,resourceRoot,acquire,managedCheck} from '../scripts/lib/check-resources.mjs';
import {runChecks} from '../scripts/lib/checks.mjs';
import {checkContext} from '../scripts/lib/review-cycle.mjs';
import {prepareServer,verifyResponse} from '../tools/browser-server.mjs';
import {startServer,waitForUrl,stopServer} from '../tools/screenshot.mjs';

function temp(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs browser '));
 t.after(()=>fs.rmSync(dir,{force:true,recursive:true,maxRetries:5,retryDelay:100}));
 return dir;
}

test('legacy ports serialize but dynamic shots can run alongside Playwright',()=>{
 const plan=(id,cmd)=>describePlan({task_id:id,scope:[id],criteria_files:[],static_commands:[],acceptance_commands:[cmd]});
 const fixed=['node','tools/hfgs/screenshot.mjs','--serve','npm run dev'];
 const dynamic=[...fixed.slice(0,-1),'npm run dev -- --port {HFGS_PORT}'];
 assert.equal(strands([plan('a',fixed),plan('b',fixed)]).length,1);
 assert.equal(strands([plan('a',dynamic),plan('b',dynamic),plan('c','npx playwright test')]).length,3);
 assert.ok(resources('npx playwright test').playwright);
 assert.ok(resources('npm --prefix prototype run e2e').playwright);
 assert.ok(resources('npm --prefix prototype run build').build);
 assert.ok(!resources('npm run test').browser);
});

test('unrelated server never signals readiness, even with HTTP 200',async t=>{
 const other=http.createServer((_,r)=>r.end('other'));
 await new Promise(resolve=>other.listen(0,'127.0.0.1',resolve));
 t.after(()=>other.close());
 const child={exited:new Promise(()=>{}),serverId:'my-run'};
 await assert.rejects(waitForUrl('http://127.0.0.1:'+other.address().port,child,3000),/SERVER_IDENTITY_MISMATCH/);
 for(const status of [302,404,503])assert.throws(()=>verifyResponse(status,'a','a'),/SERVER_HTTP/);
 assert.throws(()=>verifyResponse(200,'old-run','new-run'),/IDENTITY/);
});

test('two simultaneous Node servers prove separate identities and preserve URL routes',async t=>{
 const cwd=temp(t);
 fs.writeFileSync(path.join(cwd,'server.mjs'),"import http from 'node:http';http.createServer((req,res)=>res.end(req.url)).listen(Number(process.argv[2]),'127.0.0.1')");
 const children=[];
 const launch=async()=>{
  const cfg=await prepareServer('node server.mjs {HFGS_PORT}','http://localhost:5173/play?seed=1#hud');
  const child=startServer(cfg.command,{env:cfg.env,cwd});
  children.push(child);
  await waitForUrl(cfg.url,child,15000);
  return {child,url:cfg.url};
 };
 try{
  const [a,b]=await Promise.all([launch(),launch()]);
  assert.notEqual(a.url,b.url);
  assert.equal(await (await fetch(a.url)).text(),'/play?seed=1');
  await assert.rejects(waitForUrl(b.url,a.child,5000),/IDENTITY/);
 }finally{await Promise.all(children.map(stopServer));}
});

test('two Git worktrees share job limits, release slots on exceptions and invalidate cached checks',t=>{
 const repo=temp(t),worktree=path.join(repo,'other');
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});
 git('init','-q');
 git('-c','user.name=Test','-c','user.email=test@example.invalid','commit','--allow-empty','-qm','root');
 git('worktree','add','--detach',worktree,'HEAD');
 const root=resourceRoot(repo);
 assert.equal(resourceRoot(worktree),root);
 const before=checkContext(repo,{});
 fs.writeFileSync(path.join(repo,'hfgs.resources.json'),'{"maxBrowserJobs":1}');
 assert.notEqual(checkContext(repo,{}),before);
 const free=acquire(root,'browser',1,Date.now());
 const ok=()=>({exit_code:0});
 try{
  assert.match(managedCheck(repo,'node screenshot.mjs',{},30,ok).output_tail,/RESOURCE_WAIT_TIMEOUT/);
  assert.equal(managedCheck(worktree,'npm run build',{},30,ok).exit_code,0);
 }finally{free();}
 assert.equal(managedCheck(repo,'node screenshot.mjs',{},100,()=>{throw Error('interrupted')}).exit_code,2);
 assert.equal(managedCheck(repo,'node screenshot.mjs',{},100,ok).exit_code,0);
 fs.writeFileSync(path.join(repo,'hfgs.resources.json'),'{"maxBrowserJobs":0}');
 assert.match(managedCheck(repo,'node screenshot.mjs',{},100,ok).output_tail,/INVALID_RESOURCE_LIMIT/);
});

test('a runner reporting success without server proof cannot pass or count as a red baseline',t=>{
 const repo=temp(t);
 for(const status of [0,1]){
  const [r]=runChecks(repo,[['node','-e','process.exit('+status+')','playwright','test']]);
  assert.equal(r.exit_code,2);
  assert.match(r.output_tail,/SERVER_PROOF_MISSING/);
 }
});

test('custom Playwright wrapper needs both setup and browser document proof from its own server',t=>{
 const repo=temp(t);
 fs.writeFileSync(path.join(repo,'hfgs.resources.json'),JSON.stringify({maxPlaywrightWorkers:2,
  commands:{'node runner.mjs':'playwright','node runner.mjs probe':'playwright','node runner.mjs missing':'playwright'}}));
 fs.writeFileSync(path.join(repo,'server.mjs'),"import http from 'node:http';const server=http.createServer((req,res)=>{if(req.url==='/missing')res.statusCode=404;if(req.headers['sec-fetch-dest']==='document')res.once('finish',()=>process.send('served'));res.end('game')});process.once('message',()=>server.close(()=>process.disconnect()));server.listen(Number(process.argv[2]),'127.0.0.1',()=>process.send('ready'));");
 const helper=new URL('../tools/browser-server.mjs',import.meta.url).href;
 const setup=new URL('../tools/playwright-setup.mjs',import.meta.url).href;
 fs.writeFileSync(path.join(repo,'runner.mjs'),[
  "import {fork} from 'node:child_process';import {once} from 'node:events';import http from 'node:http';import assert from 'node:assert/strict';",
  "import {studioPlaywright} from '"+helper+"';import setup from '"+setup+"';",
  "const cfg=studioPlaywright('node server.mjs {HFGS_PORT}');",
  "assert.equal(cfg.workers,2);assert.equal(cfg.webServer.reuseExistingServer,false);",
  "const child=fork('server.mjs',[cfg.webServer.command.split(' ').at(-1)],{env:cfg.webServer.env});",
  "try{await Promise.race([once(child,'message'),once(child,'exit').then(()=>{throw Error('server exited')})]);",
  "await setup({workers:cfg.workers,projects:[{use:cfg.use}]});",
  "if(process.argv[2]!=='probe'){const served=once(child,'message',{signal:AbortSignal.timeout(10000)});await Promise.all([served,new Promise((resolve,reject)=>http.get(new URL(process.argv[2]||'/',cfg.use.baseURL),{headers:{'Sec-Fetch-Dest':'document'}},res=>res.resume().on('end',resolve)).on('error',reject))]);}",
  // Let the server finish the document response and write its proof before shutdown.
  "}finally{if(child.connected){const exited=once(child,'exit');child.send('close');await exited;}}"
 ].join('\n'));
 const [good,onlyProbe,missing]=runChecks(repo,[['node','runner.mjs'],['node','runner.mjs','probe'],['node','runner.mjs','missing']]);
 assert.equal(good.exit_code,0,good.output_tail);
 assert.equal(missing.exit_code,2);
 assert.match(missing.output_tail,/SERVER_PROOF_MISSING/);
 assert.equal(onlyProbe.exit_code,2);
 assert.match(onlyProbe.output_tail,/SERVER_PROOF_MISSING/);
});
