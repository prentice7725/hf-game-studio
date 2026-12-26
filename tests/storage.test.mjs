import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {contractHash} from '../scripts/lib/execution.mjs';
import {worktreePath} from '../scripts/wave.mjs';
import {storage} from '../scripts/storage.mjs';

const day=86400000;
const hash=data=>createHash('sha256').update(data).digest('hex');
function fixture(t){
 const dir=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-storage-')));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}));
 const home=path.join(dir,'studio'),repo=path.join(dir,'repo');
 for(const d of [home,repo])fs.mkdirSync(d);
 const env={...process.env,HFGS_HOME:home};
 const write=(name,data)=>{
  const file=path.join(home,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,typeof data==='string'?data:JSON.stringify(data));
  return file;
 };
 const run=(...args)=>storage(args,{repo,env,now:Date.now()+45*day});
 return {repo,home,env,write,run};
}
function job(t){
 const f=fixture(t),{repo,home,env,write}=f;
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{encoding:'utf8',stdio:'pipe'}).trim();
 git('init','-q');git('config','user.name','fixture');git('config','user.email','fixture@example.invalid');
 git('config','core.autocrlf','false');
 fs.writeFileSync(path.join(repo,'x'),'base');
 git('add','.');git('commit','-qm','base');
 const id='completed',base=git('rev-parse','HEAD'),tree=worktreePath(repo,id,env);
 git('worktree','add','--detach',tree,base);
 fs.writeFileSync(path.join(tree,'x'),'published');
 fs.writeFileSync(path.join(repo,'x'),'published');
 git('commit','-qam','land');
 const head=git('rev-parse','HEAD'),key=contractHash(fs.realpathSync.native(path.join(repo,'.git')));
 const digest=hash('plan'),verification=hash('verified'),files={x:hash('published')};
 const task={task_id:id,repo:tree,head:base,started_at:new Date().toISOString(),campaign:{session:key,digest},
  verify:{id:verification,ok:true,changed_hashes:files},land:{integration:{ok:true},at:new Date().toISOString(),head,repo,files}};
 const session='sessions-v1/'+key;
 const archive={session:key,digest,jobs:[{id,path:tree,status:'DONE'}],completed:[{task_id:id,verification_id:verification,revision:head}]};
 write(session+'/archive-abc.json',archive);
 const state=write('tasks/completed.json',task);
 return {...f,state,tree,session,task,git};
}
function vector(f){
 const id=hash('doc'),v=Array(384).fill(0);
 v[0]=1;
 return f.write('semantic/e5-v1/vectors/'+hash('library')+'/'+id+'.json',{vector:v,hash:hash(id+JSON.stringify(v))});
}

test('M17 inventory and duplicate estimates are read only, including protected and linked data',async t=>{
 const f=fixture(t),{repo,home,write,run}=f;
 const a=write('game/proof.png','same');
 write('game/approved.png','same');
 write('reviews/old.json','protected');write('tmp/unknown.tmp','not managed');
 fs.symlinkSync(repo,path.join(home,'link'),'junction');
 fs.linkSync(a,path.join(home,'hardlink'));
 write('game/other.png','same');
 const before=fs.readdirSync(home);
 const r=await run('status','--duplicates');
 assert.equal(r.duplicate_bytes_by_type['.png'].bytes,4);
 assert.equal(r.skipped.length,3);
 assert.equal(r.estimated_bytes,0);
 assert.equal((await run('auto')).status,'DISABLED');
 await assert.rejects(run('clean'),/DRY_RUN/);
 assert.deepEqual(fs.readdirSync(home),before);
});

test('M17 dry-run hash binds bytes, simultaneous cleaners cannot replay, policy excludes old files',async t=>{
 const f=fixture(t),file=vector(f),{run,home}=f;
 const r=await run('clean','--dry-run');
 assert.equal(r.estimated_bytes,fs.statSync(file).size);
 assert.ok(!fs.existsSync(path.join(home,'storage-v1')));
 await run('enable',r.policy);
 assert.equal((await run('auto')).processed.length,0);
 assert.equal((await run('auto')).status,'NOT_DUE');
 assert.ok(fs.existsSync(file));
 fs.writeFileSync(file,'changed');
 await assert.rejects(run('clean','--apply',r.digest),/PLAN_CHANGED/);
 assert.ok(fs.existsSync(file));
 vector(f);
 const {digest}=await run('status');
 const apply=()=>run('clean','--apply',digest);
 const results=await Promise.allSettled([apply(),apply()]);
 assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
 assert.ok(!fs.existsSync(file));
 assert.ok((await run('history')).some(x=>x.reclaimed_bytes>0));
 await run('disable');
 assert.equal((await run('auto')).status,'DISABLED');
});

test('M17 opt-in expires new regenerable cache only after retention',async t=>{
 const f=fixture(t),{env,repo}=f,now=Date.now();
 const {policy}=await f.run('status');
 await storage(['enable',policy],{env,repo,now:now-1000});
 const file=vector(f);
 const auto=days=>storage(['auto'],{env,repo,now:now+days*day});
 assert.equal((await auto(2)).processed.length,0);
 assert.equal((await auto(4)).processed.length,1);
 assert.ok(!fs.existsSync(file));
});

test('M17 requires a fully archived job, rejects active, held, evidence, ignored or edited trees',async t=>{
 const {tree,state,run,session,write,task}=job(t);
 const preview=async()=> (await run('clean','--dry-run'));
 assert.equal((await preview()).held[0]?.reason,undefined);
 const active=write(session+'/state.json',{});
 assert.equal((await preview()).held[0].reason,'ACTIVE_PROJECT');
 fs.unlinkSync(active);
 for(const change of [{held:true},{observations:[{file:'x'}]},{verify:{...task.verify,evidence:[{file:'x'}]}}]){
  fs.writeFileSync(state,JSON.stringify({...task,...change}));
  assert.equal((await preview()).estimated_bytes,0);
 }
 fs.writeFileSync(state,JSON.stringify(task));
 const proof=write('tasks/other.json',{repo:tree,observations:[{file:path.join(tree,'x')}]});
 assert.equal((await preview()).held[0].reason,'REFERENCED');
 fs.unlinkSync(proof);
 const ignore=path.join(task.land.repo,'.git','info','exclude');
 fs.appendFileSync(ignore,'\nprivate.log\n');
 fs.writeFileSync(path.join(tree,'private.log'),'kept');
 assert.equal((await preview()).held[0].reason,'STAGED_OR_IGNORED');
 fs.unlinkSync(path.join(tree,'private.log'));
 fs.writeFileSync(path.join(tree,'extra'),'keep');
 assert.equal((await preview()).estimated_bytes,0);
 fs.unlinkSync(path.join(tree,'extra'));
 const plan=await preview();
 assert.ok(plan.estimated_bytes>0);
 fs.writeFileSync(path.join(tree,'x'),'new');
 await assert.rejects(run('clean','--apply',plan.digest),/PLAN_CHANGED/);
 assert.equal(fs.readFileSync(path.join(tree,'x'),'utf8'),'new');
});
test('M17 removes only the archived integrated worktree, keeps task, session and main checkout',async t=>{
 const {tree,repo,state,session,home,run,git}=job(t);
 const plan=await run('clean','--dry-run');
 assert.equal(plan.candidates.length,1,JSON.stringify(plan.held));
 const r=await run('clean','--apply',plan.digest);
 assert.equal(r.status,'DONE',JSON.stringify(r));
 assert.ok(!fs.existsSync(tree));
 assert.ok(fs.existsSync(state)&&fs.existsSync(path.join(home,session,'archive-abc.json')));
 assert.equal(fs.readFileSync(path.join(repo,'x'),'utf8'),'published');
 assert.equal(git('status','--porcelain'),'');
});
test('M17 managed scratch gzip is lossless, duplicate capture keeps one, unknown and referenced files survive',async t=>{
 const {write,run,task,state}=job(t);
 const csv=write('scratch-v1/completed/simulation/data.csv','abc,'.repeat(1000));
 const a=write('scratch-v1/completed/capture/a.png','duplicate'),b=write('scratch-v1/completed/capture/b.png','duplicate');
 const note=write('scratch-v1/completed/capture/approval.png','duplicate');
 const other=write('scratch-v1/completed/unknown/file.tmp','unknown');
 fs.writeFileSync(state,JSON.stringify({...task,observations:[{file:note}]}));
 const p=await run('status');
 assert.equal(p.candidates.length,2,JSON.stringify(p.held));
 const r=await run('clean','--apply',p.digest);
 assert.equal(r.status,'DONE',JSON.stringify(r));
 assert.equal(gunzipSync(fs.readFileSync(csv+'.gz')).toString(),'abc,'.repeat(1000));
 assert.ok(fs.existsSync(a)&&!fs.existsSync(b)&&fs.existsSync(note)&&fs.existsSync(other));
});

test('M17 automatic removal of verified landed changes needs specific opt-in and a new job',async t=>{
 const {env,repo,tree,run}=job(t);
 const {policy}=await run('status');
 const enable=(...args)=>storage(['enable',policy,...args],{env,repo,now:Date.now()-day});
 await enable();
 assert.equal((await run('auto')).processed.length,0);
 assert.ok(fs.existsSync(tree));
 await enable('--include-landed');
 const r=await run('auto');
 assert.equal(r.processed.length,1,JSON.stringify(r));
 assert.ok(!fs.existsSync(tree));
});

test('M17 CLI hook is opt-in, respects the daily interval and reruns at milestone end',async t=>{
 const {env,repo,home}=fixture(t);
 const hook=new URL('../scripts/lib/storage-hook.mjs',import.meta.url).href;
 const launch=milestone=>execFileSync(process.execPath,['--input-type=module','-e',
  'import {maintain} from '+JSON.stringify(hook)+';maintain(process.cwd(),'+milestone+')'],{env,cwd:repo});
 const cli=(...args)=>storage(args,{env,repo});
 launch(false);
 assert.ok(!fs.existsSync(path.join(home,'storage-v1')));
 const {policy}=await cli('status');
 await assert.rejects(cli('enable',hash('wrong')),/DRY_RUN/);
 await cli('enable',policy);
 launch(false);
 launch(false);
 launch(true);
 assert.equal((await cli('history')).filter(x=>x.cmd==='auto').length,2);
 await cli('disable');
 launch(true);
 assert.equal((await cli('history')).at(-1).cmd,'disable');
});
