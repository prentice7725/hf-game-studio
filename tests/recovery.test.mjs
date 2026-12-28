import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {execFileSync,spawn} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {processLock} from '../scripts/lib/process-lock.mjs';
import {acquire} from '../scripts/lib/check-resources.mjs';
import {withIntegrationTree} from '../scripts/lib/integration-tree.mjs';
import {freePort} from '../tools/browser-server.mjs';

function temp(t){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-recovery-')));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:10}));
 return dir;
}
const git=(dir,args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:'pipe'});
const moduleUrl=name=>new URL('../scripts/lib/'+name+'.mjs',import.meta.url).href;
async function interrupt(t,source,args=[],cwd=process.cwd()){
 const child=spawn(process.execPath,['--input-type=module','-e',source,...args],
  {cwd,windowsHide:true,stdio:['ignore','ignore','inherit','ipc']});
 const exit=once(child,'exit');
 t.after(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGKILL');});
 const [msg]=await Promise.race([once(child,'message',{signal:AbortSignal.timeout(20000)}),
  exit.then(()=>{throw Error('worker stopped before checkpoint');})]);
 assert.equal(msg,'ready');
 child.kill('SIGKILL');
 await exit;
 return child.pid;
}

test('S4 dead owners release all five lock shapes, but live, foreign and unreadable locks stay held',async t=>{
 const dir=temp(t),file=name=>path.join(dir,name);
 const pid=await interrupt(t,"import {processLock} from '"+moduleUrl('process-lock')+"';processLock(process.argv[1]);process.send('ready');setInterval(()=>{},1000)",[file('build-0.lock')]);
 const free=acquire(dir,'build',1,Date.now()+1000);
 assert.throws(()=>acquire(dir,'build',1,Date.now()),/RESOURCE_WAIT_TIMEOUT/);
 free();
 for(const [name,data] of [['lock',pid],['task-epoch.lock',pid],['review.lock',pid],['browser-0.lock',{pid,start:1}]]){
  fs.writeFileSync(file(name),JSON.stringify(data));
  const release=processLock(file(name));
  assert.throws(()=>processLock(file(name)),{code:'EEXIST'});
  release();
  assert.equal(fs.existsSync(file(name)),false);
 }
 for(const data of [String(process.pid),'bad','0',JSON.stringify({pid,host:'other-host'})]){
  fs.writeFileSync(file('lock'),data);
  assert.throws(()=>processLock(file('lock')),{code:'EEXIST'});
  assert.equal(fs.readFileSync(file('lock'),'utf8'),data);
 }
 const old=processLock(file('token'));
 fs.writeFileSync(file('token'),'replacement');
 old();
 assert.equal(fs.readFileSync(file('token'),'utf8'),'replacement');
});

test('S4 concurrent reclaimers cannot both claim a dead lock',async t=>{
 const file=path.join(temp(t),'review.lock');
 const pid=await interrupt(t,"process.send('ready');setInterval(()=>{},1000)");
 fs.writeFileSync(file,String(pid));
 const script=[
  "import {processLock} from '"+moduleUrl('process-lock')+"';",
  "process.once('message',()=>{",
  "try{const release=processLock(process.argv[1]);process.on('disconnect',release);process.on('message',()=>{});process.send('owned');}",
  "catch(e){process.send(e.code);}});"
 ].join('');
 const children=[0,1].map(()=>spawn(process.execPath,['--input-type=module','-e',script,file],
  {windowsHide:true,stdio:['ignore','ignore','inherit','ipc']}));
 const exits=children.map(child=>once(child,'exit'));
 try{
  const replies=children.map(child=>once(child,'message',{signal:AbortSignal.timeout(20000)}));
  children.forEach(child=>child.send('go'));
  assert.deepEqual((await Promise.all(replies)).map(([message])=>message).sort(),['EEXIST','owned']);
  assert.throws(()=>processLock(file),{code:'EEXIST'});
 }finally{
  children.forEach(child=>{if(child.connected)child.disconnect();});
  await Promise.all(exits);
 }
 assert.ok(!fs.existsSync(file));
});

test('S4 interrupted integration keeps uncommitted bytes and recovers the same path without touching main',async t=>{
 const dir=temp(t),repo=path.join(dir,'repo');
 git(dir,['init','-q',repo]);
 git(repo,['-c','user.email=t@example.invalid','-c','user.name=Test','commit','--allow-empty','-qm','base']);
 const head=git(repo,['rev-parse','HEAD']).trim(),digest='e'.repeat(64);
 const ctx={repo,dir,state:{session:true,digest,head}};
 const tree=path.join(dir,'integration-'+digest);
 await interrupt(t,[
  "import {withIntegrationTree} from '"+moduleUrl('integration-tree')+"';",
  "import {execFileSync} from 'node:child_process';import fs from 'node:fs';",
  "const git=(dir,args)=>execFileSync('git',['-C',dir,...args],{encoding:'utf8',stdio:'pipe'});",
  "withIntegrationTree(JSON.parse(process.argv[1]),git,false,tree=>{",
  "fs.writeFileSync(tree+'/unsaved','keep');process.send('ready');Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,30000);});"
 ].join(''),[JSON.stringify(ctx)]);
 assert.equal(fs.readFileSync(path.join(tree,'unsaved'),'utf8'),'keep');
 withIntegrationTree(ctx,git,false,root=>{
  assert.equal(root,tree);
  assert.equal(git(root,['status','--porcelain']),'');
  assert.throws(()=>withIntegrationTree(ctx,git,true,assert.fail),{code:'EEXIST'});
 });
 const saved=fs.readdirSync(dir).find(f=>f.startsWith('integration-'+digest+'-preserved-'));
 assert.equal(fs.readFileSync(path.join(dir,saved,'unsaved'),'utf8'),'keep');
 assert.equal(git(path.join(dir,saved),['rev-parse','HEAD']).trim(),head);
 assert.equal(git(repo,['rev-parse','HEAD']).trim(),head);
 assert.equal(git(repo,['status','--porcelain']),'');
 assert.equal(fs.existsSync(tree),false);
 // Pre-S4 interrupted probes had no sidecar and no checked-out files.
 git(repo,['worktree','add','--detach','--no-checkout',tree,head]);
 withIntegrationTree(ctx,git,true,root=>assert.equal(root,tree));
 assert.ok(!fs.existsSync(tree));
 git(dir,['init','-q',tree]);
 assert.throws(()=>withIntegrationTree(ctx,git,false,assert.fail),/UNOWNED|PROJECT_MISMATCH/);
 assert.ok(fs.existsSync(path.join(tree,'.git')));
});

test('S4 killing the screenshot CLI during readiness releases its port and leaves an unrelated listener alone',async t=>{
 const peer=net.createServer().listen(0,'127.0.0.1');
 await once(peer,'listening');
 t.after(()=>peer.close());
 const dir=temp(t),port=await freePort();
 fs.writeFileSync(path.join(dir,'serve.mjs'),[
  "import http from 'node:http';import fs from 'node:fs';",
  "http.createServer(()=>fs.writeFileSync('requested','ok')).listen("+port+",'127.0.0.1');",
  "setTimeout(()=>process.exit(1),45000);"
 ].join(''));
 const cli=path.resolve('tools/screenshot.mjs');
 const child=spawn(process.execPath,[cli,'--serve','node serve.mjs','--url','http://127.0.0.1:'+port,'--selector','#test'],
  {cwd:dir,windowsHide:true,stdio:['ignore','ignore','inherit']});
 const exit=once(child,'exit');
 try{
  for(let i=0;i<200&&!fs.existsSync(path.join(dir,'requested'))&&child.exitCode===null;i++)await delay(75);
  assert.ok(fs.existsSync(path.join(dir,'requested')));
 }finally{child.kill('SIGKILL');await exit;}
 for(let i=0;i<120;i++){
  const server=net.createServer();
  try{server.listen(port,'127.0.0.1');await once(server,'listening');server.close();assert.ok(peer.listening);return;}
  catch(e){if(e.code!=='EADDRINUSE')throw e;await delay(100);}
 }
 assert.fail('owned server still listening after parent death');
});
