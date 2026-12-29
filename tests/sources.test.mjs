import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {sources} from '../scripts/sources.mjs';
import {resolveRef,inspect,registry,excerpt,sha} from '../scripts/lib/source-registry.mjs';
import {review,reviewInputFromTask} from '../scripts/consult.mjs';
import {open,land} from "../scripts/wave.mjs";
import {STUDIO_ROOT,recordEvidence,start,plan,verify,finish} from '../scripts/task.mjs';

const local={id:'combat',provider:'markdown',file:'rules.md',section:'Combat'};
const drive={id:'game',provider:'drive',file_id:'fixture_123',section:'Combat',max_age_hours:2};
const body='# Private\nNEVER_FORWARD\n# Combat\nUse shields.\n## Timing\nWait.\n# Hidden\nSECRET_TEXT\n';
function fixture(t,entries=[local]){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'m16-')),repo=path.join(dir,'repo');
 t.after(()=>fs.rmSync(dir,{force:true,recursive:true,maxRetries:3}));
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});
 fs.mkdirSync(repo);
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');
 fs.cpSync(path.join(STUDIO_ROOT,'templates/design'),path.join(repo,'design'),{recursive:true});
 fs.cpSync(path.join(STUDIO_ROOT,'tools'),path.join(repo,'tools/hfgs'),{recursive:true});
 const write=(name,s)=>fs.writeFileSync(path.join(repo,name),s);
 write('rules.md',body);
 write('design/sources.json',JSON.stringify({version:1,sources:entries}));
 const commit=()=>{git('add','.');git('commit','-qm','fixture');};
 const env={...process.env,CLAUDE_CODE_SESSION_ID:'',HFGS_HOME:path.join(dir,'home'),HFGS_HOST:'claude',HFGS_HOST_MODEL:'claude-opus-5-6'};
 const run=(...args)=>sources(args,{repo});
 return {dir,repo,git,write,commit,env,run};
}
function task(ref){
 const check=['node','-e',"process.exit(require('fs').existsSync('out.txt')?0:1)"];
 return {task_id:'sot-task',kind:'code',objective:'implement combat',scope:{paths:['out.txt']},
  success_criteria:['AC1: feature'],acceptance_commands:[check],acceptance_map:{AC1:[check]},
  execution:{version:1,review:'cross_family',sources:[ref]}};
}

test('M16 local snapshot is idempotent, scoped, and stale on upstream or excerpt edits',async t=>{
 const {run,repo,write}=fixture(t);
 assert.equal((await run('check')).ok,false);
 assert.equal(resolveRef(repo,{ref:'combat'}).status,'unavailable');
 const [saved]=(await run('sync')).results;
 assert.equal(saved.state,'CURRENT');
 assert.deepEqual((await run('sync')).results[0],saved);
 assert.equal(fs.readFileSync(path.join(repo,saved.path),'utf8'),'# Combat\nUse shields.\n## Timing\nWait.\n');
 assert.throws(()=>resolveRef(repo,{ref:'combat',required:false}),/REQUIRED_SOURCE/);
 assert.throws(()=>resolveRef(repo,{ref:'combat',allow_review:true}),/APPROVAL_CHANGED/);
 const approval={ref:'combat',allow_review:true,version:saved.version,sha256:saved.sha256};
 assert.ok(resolveRef(repo,approval).allow_review);
 write('rules.md',body+'new paragraph');
 assert.equal((await run('check')).results[0].state,'STALE');
 await run('sync');
 assert.throws(()=>resolveRef(repo,approval),/APPROVAL_CHANGED/);
 write(saved.path,'manual change');
 assert.equal((await run('status')).results[0].state,'EXCERPT_CHANGED');
 assert.equal((await run('sync')).ok,false);
 assert.equal(fs.readFileSync(path.join(repo,saved.path),'utf8'),'manual change');
});

test('M16 rejects ambiguous headings, malformed definitions and escaping paths',async t=>{
 assert.throws(()=>excerpt(body+'# Combat\nagain','Combat'),/AMBIGUOUS/);
 assert.throws(()=>excerpt('# Combat\n# Next','Combat'),/EMPTY/);
 assert.throws(()=>excerpt('~~~\n# Combat\n~~~','Combat'),/MISSING/);
 const {repo,write}=fixture(t,[local,local]);
 assert.throws(()=>registry(repo),/INVALID_ENTRY/);
 write('design/sources.json',JSON.stringify({version:1,sources:[{...local,file:'../secret.md'}]}));
 assert.throws(()=>registry(repo),/INVALID_PATH/);
});

for(const approved of [true,false])test('M16 verified source review, allow_review='+approved,async t=>{
 const {repo,write,commit,env,run}=fixture(t);
 const [{version,sha256,path:excerptPath}]=(await run('sync')).results;
 commit();
 const input=task(approved?{ref:'combat',allow_review:true,version,sha256}:{ref:'combat'});
 const opts={repo,env};
 const p=plan(input,{repo,host:'claude'});
 for(const f of ['rules.md','design/sources.json','design/sources/combat.lock.json',excerptPath])assert.ok(p.criteria_files.includes(f));
 start(input,opts);
 write('out.txt','working');
 assert.ok(verify(input,opts).ok);
 let seen=0;
 const invoke=(adapter,request)=>{
  seen++;
  assert.notEqual(request.repo,repo);
  assert.ok(!fs.existsSync(path.join(request.repo,'rules.md')));
  assert.equal(request.prompt.includes('Use shields.'),approved);
  assert.doesNotMatch(request.prompt,/NEVER_FORWARD|SECRET_TEXT/);
  return {session_id:'mock',result:{summary:'ok',confidence:'high',verdict:'pass',blocking_criteria:[],findings:[]}};
 };
 const args={...reviewInputFromTask(input.task_id,{env}),reviewer:'codex'};
 if(approved)assert.equal(review(args,{invoke,env}).report.coverage,'FULL');
 else assert.throws(()=>review(args,{invoke,env}),/source-not-approved/);
 write('rules.md',body+'version changed');
 assert.equal(finish(input,opts).status,'BLOCKED');
 assert.throws(()=>review(args,{invoke,env}),/SOT_/);
 assert.equal(seen,approved?1:0);
});

test('M16 opt-in Drive export checks both versions and shares newer observations across Git worktrees',async t=>{
 const {repo,dir,commit,git,run}=fixture(t,[drive]);
 const token='mock-test-token',calls=[];
 let version='9007199254740993',change=false;
 const fetchImpl=async(url,options)=>{
  assert.equal(options.headers.Authorization,'Bearer '+token);
  assert.equal(options.redirect,'error');
  assert.ok(url.startsWith('https://www.googleapis.com/drive/v3/files/fixture_123'));
  calls.push(url);
  if(url.includes('/export?')){
   if(change)version=String(BigInt(version)+1n);
   return new Response(body);
  }
  return Response.json({id:drive.file_id,mimeType:'application/vnd.google-apps.document',version,trashed:false});
 };
 const remote=cmd=>sources([cmd,'game','--drive'],{repo,fetchImpl,readToken:()=>token});
 assert.equal((await run('sync','game')).ok,false);
 assert.equal(calls.length,0);
 const saved=(await remote('sync')).results[0];
 assert.equal(saved.state,'CURRENT',JSON.stringify(saved));
 assert.equal(calls.length,3);
 assert.doesNotMatch(JSON.stringify(saved),/mock-test-token/);
 assert.equal(inspect(repo,registry(repo)[0],Date.now()+3*3600000).state,'EXPIRED');
 commit();
 const tree=path.join(dir,'tree');
 git('worktree','add','--detach',tree,'HEAD');
 assert.equal(resolveRef(tree,{ref:'game'}).status,'verified');
 version=String(BigInt(version)+1n);
 assert.equal((await remote('check')).results[0].state,'STALE');
 assert.equal(resolveRef(tree,{ref:'game'}).state,'STALE');
 change=true;
 assert.equal((await remote('sync')).results[0].reason,'SOT_VERSION_CHANGED_DURING_EXPORT');
 assert.equal((await run('status')).results[0].version,saved.version);
 change=false;
 assert.equal((await remote('sync')).results[0].version,version);
 assert.equal(resolveRef(tree,{ref:'game'}).state,'STALE');
 assert.equal(sha(fs.readFileSync(path.join(repo,saved.path),'utf8')),saved.sha256);
});

test('M16 optional missing documents are unavailable and legacy paths cannot bypass approval',async t=>{
 const {repo,run}=fixture(t,[{...local,required:false}]);
 const [saved]=(await run('sync')).results;
 for(const file of [saved.path,local.file]){
  const alias={path:file,source:'legacy',section:local.section,version:'v1',checked_at:'now',required:true,status:'verified',allow_review:true};
  assert.throws(()=>plan(task(alias),{repo,host:'claude'}),/SOT_REFERENCE_REQUIRED/);
 }
 fs.unlinkSync(path.join(repo,local.file));
 assert.equal(resolveRef(repo,{ref:'combat'}).state,'UNAVAILABLE');
 assert.equal((await run('check')).ok,true);
});

test('M16 remote error responses never leak credentials or create snapshots',async t=>{
 const {repo,run}=fixture(t,[drive]);
 const args=['sync','game','--drive'];
 await assert.rejects(sources(args,{repo,readToken:()=>''}),/TOKEN_STDIN_REQUIRED/);
 const result=await sources(args,{repo,readToken:()=>'mock-token',fetchImpl:async()=>new Response('mock-token',{status:403})});
 assert.equal(result.ok,false);
 assert.equal(result.results[0].reason,'SOT_DRIVE_HTTP_403');
 assert.doesNotMatch(JSON.stringify(result),/mock-token/);
 assert.equal((await run('status')).results[0].state,'MISSING');
});

test('M16 CLI sync, wave integration rechecks the main checkout and recovers with exact bytes',t=>{
 const {repo,env,dir,git,commit,write}=fixture(t);
 git('config','core.autocrlf','false');
 const cli=cmd=>JSON.parse(execFileSync(process.execPath,[path.join(STUDIO_ROOT,'scripts/sources.mjs'),cmd],{cwd:repo,encoding:'utf8'}));
 assert.equal(cli('status').ok,false);
 assert.equal(cli('sync').ok,true);
 assert.equal(cli('check').ok,true);
 commit();
 const input=task({ref:'combat'});
 input.execution.review='self';
 const file=path.join(dir,'card.json');
 fs.writeFileSync(file,JSON.stringify(input));
 const tree=open([file],{repo,env}).worktrees[0].path;
 const opts={repo:tree,env};
 start(input,opts);
 fs.writeFileSync(path.join(tree,'out.txt'),'working');
 assert.ok(verify(input,opts).ok);
 recordEvidence(input,{...opts,record:{type:'self_review',by:'lead',observation:'checked file',boundaries:'one file',risks:'none'}});
 assert.ok(finish(input,opts).done);
 write('rules.md',body+'changed');
 assert.throws(()=>land([file],{repo,env}),/SOT_REVALIDATION_REQUIRED/);
 assert.ok(!fs.existsSync(path.join(repo,'out.txt')));
 write('rules.md',body);
 assert.ok(land([file],{repo,env}).ok);
});

for(const approved of [false,true])test('S18 Drive expiry pauses the same verification without replacing approvals, pinned='+approved,async t=>{
 const {repo,write,commit,env}=fixture(t,[drive]);
 let version='77';
 const fetchImpl=async url=>url.includes('/export?')?new Response(body):
  Response.json({id:drive.file_id,mimeType:'application/vnd.google-apps.document',version,trashed:false});
 const remote=cmd=>sources([cmd,'game','--drive'],{repo,fetchImpl,readToken:()=>'fixture'});
 const [saved]=(await remote('sync')).results;
 commit();
 const input=task(approved?{ref:'game',allow_review:true,version,sha256:saved.sha256}:{ref:'game'});
 input.execution.review='self';
 input.success_criteria.push('AC2: confirm');
 input.execution.evidence={AC2:['human']};
 const opts={repo,env};
 const {file}=start(input,opts);
 write('out.txt','working');
 const id=verify(input,opts).verification_id;
 recordEvidence(input,{...opts,record:{type:'self_review',by:'lead',observation:'checked',boundaries:'code',risks:'none'}});
 recordEvidence(input,{...opts,record:{type:'human',ac:'AC2',by:'user',decision:'confirmed',observation:'approved'}});
 assert.equal(finish(input,opts).status,'DONE');
 const before=fs.readFileSync(file);
 const excerptFile=path.join(repo,saved.path),original=fs.readFileSync(excerptFile);
 const now=Date.now();
 t.mock.timers.enable({apis:['Date'],now});
 const expire=()=>t.mock.timers.tick(3*3600000);
 expire();
 const paused=finish(input,opts);
 assert.equal(paused.status,'BLOCKED');
 assert.match(paused.next,/SOT_REVALIDATION_REQUIRED: game.*EXPIRED/);
 assert.throws(()=>verify(input,opts),/SOT_REVALIDATION_REQUIRED/);
 assert.deepEqual(fs.readFileSync(file),before);
 if(approved){
  assert.throws(()=>resolveRef(repo,{...input.execution.sources[0],sha256:'0'.repeat(64)}),/SOT_APPROVAL_CHANGED/);
  fs.appendFileSync(excerptFile,'changed');
  assert.match(finish(input,opts).next,/SOT_APPROVAL_CHANGED/);
  fs.writeFileSync(excerptFile,original);
  const denied=await sources(['check','game','--drive'],{repo,fetchImpl:async()=>new Response('',{status:403}),readToken:()=>'fixture'});
  assert.equal(denied.ok,false);
  assert.match(finish(input,opts).next,/SOT_REVALIDATION_REQUIRED/);
 }
 // Keep the clock advanced. Only a successful version check should recover.
 assert.equal((await sources(['check','game'],{repo})).results[0].state,'EXPIRED');
 assert.equal((await remote('check')).results[0].state,'CURRENT');
 const resumed=finish(input,opts);
 assert.equal(resumed.status,'DONE');
 assert.equal(resumed.verification_id,id);
 assert.deepEqual(fs.readFileSync(file),before);
 if(!approved){
  const checks=(_repo,commands)=>{
   expire();
   return commands.map(command=>({command,exit_code:0,stdout:'',stderr:'',duration_ms:1}));
  };
  assert.throws(()=>verify(input,{...opts,checks}),/SOT_REVALIDATION_REQUIRED: game.*EXPIRED/);
  assert.deepEqual(fs.readFileSync(file),before);
 }
 version='78';
 assert.equal((await remote('check')).results[0].state,'STALE');
 const changed=finish(input,opts);
 assert.equal(changed.status,'BLOCKED');
 assert.match(changed.next,approved?/SOT_APPROVAL_CHANGED/:/PLAN_CHANGED/);
 assert.deepEqual(fs.readFileSync(file),before);
});
