import {dashboard} from '../scripts/dashboard.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {board} from '../scripts/board.mjs';
import {sessions} from '../scripts/sessions.mjs';
import {start,verify,recordEvidence,STUDIO_ROOT} from '../scripts/task.mjs';
import {open,land,close} from '../scripts/wave.mjs';

function fixture(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'m15-'));
 t.after(()=>fs.rmSync(dir,{force:true,recursive:true,maxRetries:3}));
 const repo=path.join(dir,'game');
 fs.mkdirSync(repo);
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:'pipe',encoding:'utf8'});
 const json=(name,data)=>{const file=path.join(dir,name);fs.writeFileSync(file,JSON.stringify(data));return file;};
 git('init','-q');
 fs.cpSync(path.join(STUDIO_ROOT,'templates/design'),path.join(repo,'design'),{recursive:true});
 fs.cpSync(path.join(STUDIO_ROOT,'tools'),path.join(repo,'tools/hfgs'),{recursive:true});
 git('add','.');git('-c','user.name=Test','-c','user.email=t@example.invalid','commit','-qm','base');
 const env=(n,host='claude')=>{
  const claude=host==='claude';
  return {...process.env,HFGS_HOME:path.join(dir,'home'),CLAUDE_CONFIG_DIR:dir,CODEX_HOME:dir,
   HFGS_HOST:host,HFGS_HOST_MODEL:claude?'claude-opus-5-6':'gpt-5-sol',
   CLAUDECODE:claude?'1':'',CLAUDE_CODE_SESSION_ID:claude?'00000000-0000-4000-8000-00000000000'+n:'',
   CODEX_THREAD_ID:claude?'':'00000000-0000-7000-8000-00000000000'+n,GEMINI_CLI:'',AGY_SESSION_ID:'',ANTIGRAVITY_AGENT:'',ANTIGRAVITY_SESSION_ID:''};
 };
 const lead=env(1),writer=env(2),other=env(3),coder=env(4,'codex');
 const inputs=['story','code'].map(role=>{
  const file=role+'.txt',cmd=['node','-e',"process.exit(require('fs').existsSync('"+file+"')?0:1)"];
  return {kind:'code',task_id:'M15-'+role,wave_role:role,objective:'write '+file,scope:{paths:[file]},
   execution:{version:1},success_criteria:['AC1: creates file'],acceptance_commands:[cmd],acceptance_map:{AC1:[cmd]}};
 });
 const cards=inputs.map(x=>json(x.wave_role+'.json',x));
 const spec=json('board.json',{milestone:'alpha',context:['design/gdd.md'],tasks:cards.map((card,i)=>({card,host:i?'codex':'claude'}))});
 const call=(env,...args)=>board(args,{repo,env});
 return {repo,env,lead,writer,other,coder,inputs,cards,spec,call,git};
}

test('M15 Claude and Codex share one wave without persistence, cross-seat writes or automatic integration',async t=>{
 const {repo,lead,writer,other,coder,inputs,cards,spec,call,git}=fixture(t);
 const {digest}=await call(lead,'plan',spec);
 await assert.rejects(call(other,'approve',spec,digest),/APPROVAL_MISMATCH/);
 await call(lead,'approve',spec,digest);
 await assert.rejects(sessions(['status'],{repo,env:writer}),/CODEX_PERSISTENT_REQUIRED/);
 await assert.rejects(call(coder,'join','story'),/BOARD_HOST_OR_ROLE/);
 const joined=await call(writer,'join','story'),a=joined.jobs[0].repo;
 assert.equal(joined.jobs[1].repo,undefined);
 await assert.rejects(call(other,'join','story'),/ROLE_OCCUPIED/);
 const b=(await call(coder,'join','code')).jobs[1].repo;
 assert.throws(()=>open(cards,{repo,env:lead}),/ACTIVE_WAVE_BOARD/);
 assert.throws(()=>close(cards,{repo,env:lead,discard:true}),/ACTIVE_WAVE_BOARD/);
 assert.throws(()=>start(inputs[0],{repo:a,env:other}),/BOARD_NOT_ASSIGNED/);
 assert.throws(()=>start(inputs[0],{repo:b,env:writer}),/BOARD_NOT_ASSIGNED/);
 await call(writer,'note','director','shared helper needs review');
 await call(writer,'block','M15-story','helper');
 assert.throws(()=>start(inputs[0],{repo:a,env:writer}),/BOARD_NOT_ASSIGNED/);
 assert.equal((await call(lead,'status')).notes.length,1);
 assert.equal((await call(coder,'status')).notes.length,0);
 const work=async (i,repo,env)=>{
  const x=inputs[i];
  start(x,{repo,env});
  fs.writeFileSync(path.join(repo,x.scope.paths[0]),'ok');
  await assert.rejects(call(env,'report',x.task_id),/BOARD_FINISH_REQUIRED/);
  assert.ok(verify(x,{repo,env}).ok);
  recordEvidence(x,{repo,env,record:{type:'self_review',by:'lead',observation:'checked file',boundaries:'one file',risks:'none'}});
  await call(env,'report',x.task_id);
 };
 await work(1,b,coder);
 const panel=dashboard({repo,env:lead});
 assert.deepEqual(panel.warnings,[]);
 assert.deepEqual(panel.candidates,['M15-code']);
 assert.equal(panel.rows[0].action,'board.mjs resume M15-story');
 assert.deepEqual(panel.rows[1].scope,inputs[1].scope.paths);
 assert.equal(dashboard({repo,env:writer}).rows[1].restricted,true);
 assert.doesNotMatch(JSON.stringify(panel),/shared helper needs review/);
 assert.throws(()=>land([cards[1]],{repo,env:coder}),/ACTIVE_WAVE_BOARD/);
 await assert.rejects(call(coder,'integrate','M15-code'),/BOARD_DIRECTOR_REQUIRED/);
 await assert.rejects(call(lead,'integrate','M15-story'),/BOARD_REPORT_REQUIRED/);
 assert.throws(()=>verify(inputs[1],{repo:b,env:coder}),/BOARD_NOT_ASSIGNED/);
 await call(lead,'release','story');
 await call(other,'join','story');
 await assert.rejects(call(writer,'resume','M15-story'),/JOIN_REQUIRED/);
 await call(other,'resume','M15-story');
 await work(0,a,other);
 assert.equal(git('status','--porcelain'),'');
 const cli=JSON.parse(execFileSync(process.execPath,[path.join(STUDIO_ROOT,'scripts/board.mjs'),'status'],{cwd:a,env:other,encoding:'utf8'}));
 assert.equal(cli.role,'story');
 await assert.rejects(call(lead,'archive',digest),/BOARD_CLOSE_DENIED/);
 assert.equal((await call(lead,'integrate','M15-story','M15-code')).integration.ok,true);
 assert.equal((await call(lead,'status')).status,'DONE');
 await call(lead,'archive',digest);
 assert.equal((await call(other,'status')).status,'NO_BOARD');
 assert.equal(close(cards,{repo,env:lead}).length,2);
 assert.equal(git('rev-list','--count','HEAD').trim(),'1');
});

test('M15 rejects absent identities, model changes and stale approvals',async t=>{
 const {lead,writer,call,spec,cards}=fixture(t);
 await assert.rejects(call({...writer,CLAUDE_CODE_SESSION_ID:''},'status'),/BOARD_SESSION_REQUIRED/);
 await assert.rejects(call({...writer,HFGS_HOST_MODEL:'claude-sonnet-4'},'status'),/LEAD_MODEL/);
 const {digest}=await call(lead,'plan',spec);
 await call(lead,'approve',spec,digest);
 await call(writer,'join','story');
 await assert.rejects(call({...writer,HFGS_HOST_MODEL:'claude-opus-5-5'},'status'),/BOARD_MODEL_CHANGED/);
 fs.writeFileSync(cards[0],'{}');
 await assert.rejects(call(writer,'join','story'),/BOARD_REAPPROVAL_REQUIRED/);
 await assert.rejects(call(writer,'cancel',digest),/BOARD_CLOSE_DENIED/);
 const next={...lead,CLAUDE_CODE_SESSION_ID:'00000000-0000-4000-8000-000000000009'};
 const {id}=await call(next,'takeover-plan');
 await assert.rejects(call(next,'takeover','bad'),/HANDOFF_CHANGED/);
 await call(next,'takeover',id);
 await assert.rejects(call(lead,'cancel',digest),/BOARD_CLOSE_DENIED/);
 await call(next,'cancel',digest);
});

test('S8 a board cannot adopt worktrees of an open ordinary wave',async t=>{
 const {repo,lead,cards,spec,call}=fixture(t);
 const {digest}=await call(lead,'plan',spec);
 const opts={repo,env:lead,host:'claude'};
 open([cards[0]],opts);
 await assert.rejects(call(lead,'approve',spec,digest),/ACTIVE_WAVE/);
 close([cards[0]],{...opts,discard:true});
 assert.equal((await call(lead,'approve',spec,digest)).status,'ACTIVE');
});

test('S26 independent board preflight runs static and acceptance baselines without registering',async t=>{
 const {spec,lead,call,cards,inputs,git}=fixture(t);
 const before=await call(lead,'status');
 const planned=await call(lead,'preflight',spec);
 assert.equal(planned.executed,false);
 const green=['node','-e','process.exit(0)'];
 fs.writeFileSync(cards[0],JSON.stringify({...inputs[0],acceptance_commands:[green],acceptance_map:{AC1:[green]}}));
 fs.writeFileSync(cards[1],JSON.stringify({...inputs[1],static_commands:[['node','--check','missing.js']]}));
 const check=await call(lead,'preflight',spec,'--all');
 assert.equal(check.blocked,2,JSON.stringify(check));
 assert.equal(check.cards[0].reason,'ACCEPTANCE_ALREADY_GREEN',JSON.stringify(check));
 assert.equal(check.cards[0].criteria[0].status,'pass');
 assert.match(check.cards[1].reason,/STATIC_/);
 assert.deepEqual(await call(lead,'status'),before);
 assert.equal(git('status','--porcelain'),'');
});
