import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {gzipSync,gunzipSync} from 'node:zlib';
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

test('M20 legacy audit separates measured savings from executable plans',async t=>{
 const {run,write,home}=fixture(t);
 const data='x,y\n'.repeat(10000);
 const csv=write('repo/m1/a/test.csv',data);
 write('repo/m1/b/approval/test.csv',data);
 write('repo/m1/a/bin/x.dll','same');
 write('repo/m1/b/bin/y.dll','same');
 write('repo/m1/b/bin/z.dll','else');
 write('repo/m1/b/proof/x.png','proof');
 write('other-project/m1/b/test.csv',data);
 const a=await run('audit');
 assert.equal(a.estimated_bytes,0);
 assert.equal(a.legacy.by_type.build_copy.potential_bytes,4);
 assert.equal(a.legacy.by_type.csv_gzip.files,1);
 assert.ok(a.legacy.potential_bytes>30000);
 assert.equal(a.legacy.protected_bytes,data.length+5);
 assert.equal(a.project_usage.bytes,2*data.length+17);
 assert.equal(a.skipped.length,0);
 assert.equal(a.legacy.status,'REVIEW_ONLY');
 assert.ok(!fs.existsSync(path.join(home,'storage-v1')));
 await run('clean','--apply',a.digest);
 assert.equal(fs.readFileSync(csv,'utf8'),data);
 assert.ok(!fs.existsSync(csv+'.gz'));
});
test('M20 shared package layout, immutable captures and compressed CSV retain inputs',async t=>{
 const {run,write,task,home}=job(t);
 const live={...task,land:undefined};
 write('tasks/completed.json',live);
 write('tasks/second.json',{...live,task_id:'second',repo:task.land.repo});
 const a=(await run('workspace','completed')).env,b=(await run('workspace','second')).env;
 assert.equal(a.NUGET_PACKAGES,b.NUGET_PACKAGES);
 assert.notEqual(a.HFGS_BUILD_DIR,b.HFGS_BUILD_DIR);
 const csv=write('tmp/test.csv','a,b\n'.repeat(5000));
 const r=await run('store','completed','simulation',csv);
 assert.equal(r.physical_lines,5000);
 assert.ok(r.stored_bytes<r.bytes);
 assert.deepEqual(gunzipSync(fs.readFileSync(path.join(home,r.name))),fs.readFileSync(csv));
 const png=write('tmp/input.png','');
 fs.writeFileSync(png,Buffer.from('89504e470d0a1a0a','hex'));
 const capture=()=>run('store','completed','capture',png);
 const first=await capture();
 assert.equal(first.reused,false);
 assert.equal((await capture()).reused,true);
 fs.writeFileSync(path.join(home,first.name),'changed');
 await assert.rejects(capture(),/ARCHIVE_FAILED/);
 await assert.rejects(run('workspace','../completed'),/UNKNOWN_TASK/);
 write('tasks/completed.json',task);
 await assert.rejects(capture(),/NOT_ACTIVE_TASK/);
});
test('M20 builds require completed integration, fresh generation, no references and specific opt-in',async t=>{
 const {repo,home,env,session,task,run,write}=job(t);
 write('tasks/completed.json',{...task,land:undefined});
 const root=(await run('workspace','completed')).env.HFGS_BUILD_DIR;
 const rel=path.relative(home,root).split(path.sep).join('/');
 const dll=write(rel+'/bin/debug/Game.dll','build');
 const keep=write(rel+'/proof/Game.dll','proof');
 const note=write(rel+'/bin/debug/manifest.json','{}');
 const evidence=write(rel+'/bin/debug/Other.exe','referenced');
 write('runs/external.json',{evidence});
 write('tasks/completed.json',task);
 const active=write(session+'/state.json',{});
 const held=await run('status');
 assert.equal(held.candidates.length,0);
 fs.unlinkSync(active);
 const plan=await run('clean','--dry-run');
 assert.deepEqual(plan.candidates.filter(c=>c.kind==='build').map(c=>c.name),[rel+'/bin/debug/Game.dll']);
 fs.writeFileSync(dll,'other');
 await assert.rejects(run('clean','--apply',plan.digest),/PLAN_CHANGED/);
 const enable=(...flags)=>storage(['enable',plan.policy,...flags],{repo,env,now:Date.now()-day});
 await enable();
 assert.equal((await run('auto')).processed.length,0);
 await enable('--include-builds');
 const result=await run('auto');
 assert.deepEqual(result.processed,[rel+'/bin/debug/Game.dll']);
 assert.ok(!fs.existsSync(dll)&&[keep,note,evidence].every(x=>fs.existsSync(x)));
});
test('M20 storage limit warns without enabling deletion and reports project growth',async t=>{
 const {repo,env,write,run}=fixture(t);
 await run('limit','1');
 const now=Date.now();
 const first=await run('status');
 assert.equal(first.project_usage.limit_bytes,2**30);
 assert.equal(first.automatic,null);
 await storage(['clean','--apply',first.digest],{repo,env,now});
 write('repo/m1/active.log','growth');
 const next=await storage(['status'],{repo,env,now:now+day});
 assert.equal(next.project_usage.bytes_per_day,6);
 assert.equal(next.project_usage.delta_bytes,6);
 await assert.rejects(run('limit','-1'));
});

test('S11 compressed simulation duplicates require manual review and a surviving verified archive',async t=>{
 const {write,run,task,env,repo,home}=job(t);
 const directory='scratch-v1/completed/simulation/';
 const csv='id,score\n'.repeat(500);
 write('tasks/completed.json',{...task,land:undefined});
 const stored=await run('store','completed','simulation',write('input.csv',csv));
 write('tasks/completed.json',task);
 const keep=path.join(home,stored.name);
 const copy=write(directory+'copy.csv.gz','');
 fs.writeFileSync(copy,gzipSync(csv,{level:9}));
 const broken=write(directory+'invalid.csv.gz','bad');
 const unique=write(directory+'unique.csv.gz','');
 fs.writeFileSync(unique,gzipSync('unique'));
 const status=await run('status','--duplicates');
 const items=status.candidates.filter(r=>r.kind==='simulation');
 assert.equal(items.length,1);
 assert.equal(items[0].keep,stored.name);
 assert.equal(items[0].bytes,fs.statSync(copy).size);
 assert.ok(status.held.some(h=>h.name.endsWith('invalid.csv.gz')&&h.reason==='INVALID_ARCHIVE'));
 await storage(['enable',status.policy],{env,repo,now:Date.now()-day});
 await run('auto');
 assert.ok(fs.existsSync(copy));
 const plan=await run('clean','--dry-run');
 fs.writeFileSync(keep,'changed');
 await assert.rejects(run('clean','--apply',plan.digest),/STORAGE_PLAN_CHANGED/);
 assert.ok(fs.existsSync(copy));
 fs.writeFileSync(keep,gzipSync(csv,{level:1}));
 const fresh=await run('clean','--dry-run');
 const applied=await run('clean','--apply',fresh.digest);
 assert.equal(applied.status,'DONE');
 assert.equal(fs.existsSync(copy),false);
 assert.equal(gunzipSync(fs.readFileSync(keep)).toString(),csv);
 assert.ok(fs.existsSync(unique)&&fs.existsSync(broken));
});
test('S11 references in archived task history protect scratch files even after preview',async t=>{
 const {write,run}=job(t);
 const file=write('scratch-v1/completed/temp/trace.tmp','retain');
 const plan=await run('clean','--dry-run');
 assert.ok(plan.candidates.some(c=>c.name.endsWith('trace.tmp')));
 write('task-history/past/old.json',{observations:[{file}]});
 await assert.rejects(run('clean','--apply',plan.digest),/STORAGE_PLAN_CHANGED/);
 assert.equal(fs.readFileSync(file,'utf8'),'retain');
});

test('S11 same task ID in another project keeps its own scratch, capture root and usage',async t=>{
 const {task,write,run,home,repo,env}=job(t);
 const key=task.campaign.session;
 write('tasks/completed.json',{task_id:task.task_id,repo:path.join(home,'another')});
 write('tasks/projects/completed/'+key+'.json',{...task,project_key:key,land:undefined});
 const ws=await run('workspace','completed');
 assert.equal(ws.scratch,'scratch-v1/completed/projects/'+key);
 assert.equal(ws.env.HFGS_CAPTURE_DIR,undefined);
 const {captureDir}=await import('../tools/storage-paths.mjs');
 const fromWorkspace={...env,...ws.env,HFGS_CAPTURE_DIR:path.join(repo,'not-evidence')};
 for(const kind of ['screenshots','playtest','captures']){
  const output=captureDir(kind,fromWorkspace);
  assert.equal(output,path.join(ws.env.HFGS_CAPTURE_ROOT,kind));
  assert.ok(output.startsWith(path.join(home,'captures-v1',key)+path.sep));
 }
 assert.equal(captureDir('screenshots',{...fromWorkspace,HFGS_SCREENSHOT_DIR:home}),home);
 const before=await run('status');
 const png=write(path.relative(home,path.join(ws.env.HFGS_CAPTURE_ROOT,'screenshots','proof.png')),'evidence');
 const data=await run('store','completed','simulation',write('input.csv','counter\n1\n'));
 assert.ok(data.name.startsWith(ws.scratch+'/simulation/'));
 const status=await run('status');
 assert.equal(status.project_usage.bytes-before.project_usage.bytes,data.stored_bytes+8);
 assert.ok(!status.candidates.some(c=>c.name===data.name||c.name.includes('proof.png')));
 assert.equal(fs.readFileSync(png,'utf8'),'evidence');
});
test('S11 empty storage overrides never select the current project',async()=>{
 const {homeDir,captureDir}=await import('../tools/storage-paths.mjs');
 const {reportsDir}=await import('../scripts/consult.mjs');
 const {libraryPath}=await import('../scripts/lib/reference-graph.mjs');
 const base=path.join(os.homedir(),'.hf-game-studio');
 for(const HFGS_HOME of ['','   ']){
  const env={HFGS_HOME,HFGS_SCREENSHOT_DIR:' ',HFGS_CAPTURE_ROOT:''};
  assert.equal(homeDir(env),base);
  assert.equal(reportsDir(env),path.join(base,'reviews'));
  assert.equal(libraryPath(env),path.join(base,'references-v1'));
  assert.equal(captureDir('screenshots',env),path.join(base,'screenshots'));
 }
});

test('S43 worktree preview checks the matching project archive only and keeps both task records intact',async t=>{
 const {task,write,run,state,tree}=job(t);
 const other=job(t);
 const key=task.campaign.session;
 write('tasks/completed.json',other.task);
 const scoped=write('tasks/projects/completed/'+key+'.json',{...task,project_key:key});
 const bytes=[state,scoped].map(f=>fs.readFileSync(f));
 const preview=await run('clean','--dry-run');
 assert.ok(preview.estimated_bytes>0,JSON.stringify(preview.held));
 assert.ok(fs.existsSync(tree));
 assert.deepEqual([state,scoped].map(f=>fs.readFileSync(f)),bytes);
 write('tasks/projects/completed/'+key+'.json',{...task,project_key:other.task.campaign.session});
 assert.equal((await run('clean','--dry-run')).estimated_bytes,0);
});
