import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync,spawnSync} from 'node:child_process';
import {dashboard,render} from '../scripts/dashboard.mjs';
import {runChecks} from '../scripts/lib/checks.mjs';
import {activeChecks,trackCheck} from '../scripts/lib/check-activity.mjs';
import {project,manage} from '../scripts/lib/review-policy.mjs';
import {digest} from '../scripts/lib/studio-report.mjs';

function fixture(t){
 const home=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'s30-')));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:4}));
 const repo=path.join(home,'game'),env={...process.env,HFGS_HOME:home};
 const git=(...args)=>execFileSync('git',args,{cwd:repo,stdio:'pipe'});
 fs.mkdirSync(repo);git('init','-q');git('-c','user.name=test','-c','user.email=a@example.invalid','commit','--allow-empty','-qm','base');
 const dir=path.join(home,'tasks');
 fs.mkdirSync(dir);
 const file=path.join(dir,'combat.json');
 const state={repo,task_id:'combat',started_at:new Date().toISOString(),plan:{scope:['hud/<img src=x>.cs'],
  execution:{mode:'STUDIO',budget:{calls:8}}},studio:{status:'running'}};
 function save(){fs.writeFileSync(file,JSON.stringify(state));}
 save();
 return {home,repo,env,file,state,save};
}

test('interrupted studio, sealed team summary, project review budget and read-only escaped HTML',t=>{
 const {repo,env,home,state,save,file}=fixture(t);
 const p=project(home,repo);
 const spec={routes:[{reviewer:'claude',model:'claude-opus-5-6'}],daily:4,monthly:20,per_task:2};
 const {id}=manage(p,'plan',{spec});
 manage(p,'grant',{spec,id});
 const first=dashboard({repo,env});
 assert.equal(first.rows[0].status,'INTERRUPTED');
 assert.equal(first.rows[0].action,'studio.mjs run combat');
 assert.equal(first.remaining,8);
 assert.equal(first.review_budget.remaining.daily,4);
 const data=JSON.stringify({task_id:state.task_id,started_at:state.started_at,
  specialists:[{id:'S1',role:'ui',status:'submitted',result:'PRIVATE RESULT'}],deputies:[]});
 const report=path.join(home,'report.json');
 fs.writeFileSync(report,data);
 state.studio={file:report,digest:digest(data),status:'integration_required'};
 save();
 const before=fs.readFileSync(file);
 const snapshot=dashboard({repo,env});
 assert.equal(snapshot.rows[0].team[0].role,'ui');
 const html=render(snapshot);
 assert.match(html,/&lt;img src=x&gt;/);
 assert.doesNotMatch(html,/<img|<script|PRIVATE RESULT|claude-opus|https?:/i);
 assert.deepEqual(fs.readFileSync(file),before);
 fs.appendFileSync(report,' ');
 assert.equal(dashboard({repo,env}).rows[0].status,'UNKNOWN');
});

test('active check exposes only timing and ordinal and disappears after exit or timeout',t=>{
 const {home,repo,env}=fixture(t);
 const activity={home,task_id:'combat',phase:'acceptance'};
 let during;
 const result=runChecks(repo,[['node','-e','secret-argument']],{activity,env,spawn:()=>{
  during=dashboard({repo,env,now:Date.now()+2000});
  return {status:0,stdout:'PRIVATE',stderr:''};
 }});
 assert.equal(result[0].exit_code,0);
 const [check]=during.rows[0].checks;
 assert.equal(check.phase,'acceptance');
 assert.equal(check.index,1);
 assert.ok(check.elapsed_ms>=2000);
 assert.doesNotMatch(JSON.stringify(during),/PRIVATE|secret-argument/);
 assert.deepEqual(activeChecks(home,repo,Date.now()),[]);
 assert.throws(()=>trackCheck(repo,activity,1,1,100,()=>{
  assert.deepEqual(activeChecks(home,repo,Date.now()+10000),[]);
  throw Error('stopped');
 }),/stopped/);
 assert.deepEqual(activeChecks(home,repo,Date.now()),[]);
});

test('CLI isolates other projects and does not overwrite an existing output',t=>{
 const {home,repo,env,state}=fixture(t);
 fs.writeFileSync(path.join(home,'tasks','other.json'),JSON.stringify({...state,repo:home,task_id:'other'}));
 const out=path.join(home,'snapshot.html');
 const run=()=>spawnSync(process.execPath,['scripts/dashboard.mjs','--repo',repo,'--out',out],{env,encoding:'utf8'});
 const first=run();
 assert.equal(first.status,0,first.stderr);
 const html=fs.readFileSync(out,'utf8');
 assert.match(html,/combat/);
 assert.doesNotMatch(html,/other/);
 assert.equal(run().status,2);
 assert.equal(fs.readFileSync(out,'utf8'),html);
});

test('history and disk scans are opt-in, resolved studio rows stay separate',t=>{
 const {repo,env,state,save}=fixture(t);
 state.studio={status:'resolved'};save();
 const panel=dashboard({repo,env});
 assert.equal(panel.worktree_bytes,null);
 assert.equal(panel.archive_count,1);
 assert.equal(panel.rows.length,0);
 assert.equal(panel.archived,undefined);
 const all=dashboard({repo,env,history:true,disk:true});
 assert.equal(all.archived[0].id,'combat');
 assert.equal(all.worktree_bytes,0);
 assert.match(render(all),/combat/);
});
