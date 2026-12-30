import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {milestoneStatus} from '../scripts/milestone.mjs';
import {contractHash} from '../scripts/lib/execution.mjs';
import {ownerKey} from '../scripts/task.mjs';

function fixture(t){
 const home=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'s29-')));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:4}));
 const repo=path.join(home,'game'),env={...process.env,HFGS_HOME:home};
 fs.mkdirSync(path.join(repo,'design'),{recursive:true});
 const git=(...args)=>execFileSync('git',args,{cwd:repo,encoding:'utf8',stdio:'pipe'}).trim();
 git('init','-q');git('config','user.name','Test');git('config','user.email','test@example.invalid');
 git('commit','-qm','base','--allow-empty');
 const file=path.join(repo,'design','milestones.json');
 const plan=milestones=>fs.writeFileSync(file,JSON.stringify({milestones}));
 const scan=()=>milestoneStatus({repo,env});
 function add(task_id,change={}){
  const base=git('rev-parse','HEAD'),name=task_id+'.txt';
  fs.writeFileSync(path.join(repo,name),task_id);
  git('add',name);git('commit','-qm','update');
  const commit=git('rev-parse','HEAD'),id=contractHash(task_id);
  const state={task_id,repo,project_key:ownerKey(repo),
   verify:{base,head:base,ok:true,id,changed_hashes:{[name]:createHash('sha256').update(task_id).digest('hex')}},
   completion:{task_id,status:'DONE',done:true,verify_ok:true,verification_id:id,gates:[],missing:[]}};
  Object.assign(state,change);
  const dir=path.join(home,'task-history',task_id);
  fs.mkdirSync(dir,{recursive:true});
  const receipt=contractHash(state),record=path.join(dir,receipt+'.json');
  fs.writeFileSync(record,JSON.stringify(state));
  return {commit,receipt,record};
 }
 const cli=(...args)=>execFileSync(process.execPath,['scripts/milestone.mjs',...args,'--repo',repo],{env,encoding:'utf8'});
 return {add,plan,scan,cli,file,git};
}

test('Condotta M6.5a–d reconcile four receipts and resolve dependencies before filtering by act',t=>{
 const {add,plan,cli,file,git}=fixture(t);
 const milestones=[...'abcd'].map(letter=>({id:'M6.5'+letter,act:1,task_id:'task-'+letter,status:'PLANNED'}));
 const records=milestones.map(m=>add(m.task_id));
 milestones.push({id:'M6.6a',act:1,depends_on:['M6.5d'],status:'READY'},
  {id:'M6.6b',act:1,depends_on:['M6.6a'],status:'PLANNED'},
  {id:'Next',act:2,depends_on:['M6.5a'],status:'READY'});
 plan(milestones);
 const original=fs.readFileSync(file),status=git('status','--porcelain');
 const result=JSON.parse(cli('reconcile','--act','1'));
 assert.equal(result.drift,4);
 assert.deepEqual(result.milestones.map(r=>r.status),['DONE','DONE','DONE','DONE','READY','PLANNED']);
 assert.deepEqual(result.proposals.map(p=>p.commit),records.map(r=>r.commit));
 assert.deepEqual(result.proposals.map(p=>p.receipt),records.map(r=>r.receipt));
 assert.match(cli('report','--act','2'),/Next READY/);
 assert.deepEqual(fs.readFileSync(file),original);
 assert.equal(git('status','--porcelain'),status);
});

test('foreign projects, mismatched commits, tampered receipts and unverified dependencies cannot grant DONE',t=>{
 const {add,plan,scan}=fixture(t);
 const a=add('first'),b=add('other',{project_key:'1'.repeat(64)});
 const row={id:'one',act:1,status:'DONE',task_id:'first'};
 plan([{...row,commit:b.commit},{...row,id:'two',task_id:'other'},{id:'three',act:1,status:'READY',depends_on:['one']}]);
 assert.deepEqual(scan().milestones.map(m=>m.reason??m.status),['COMMIT_NOT_VERIFIED','RECEIPT_MISSING','PLANNED']);
 fs.writeFileSync(a.record,fs.readFileSync(a.record,'utf8').replace('"ok":true','"ok":false'));
 assert.equal(scan().milestones[0].reason,'RECEIPT_CHANGED');
 plan([{...row,depends_on:['one']}]);
 assert.throws(scan,/INVALID_DEPENDENCY/);
 plan([row,row]);
 assert.throws(scan,/INVALID_MILESTONE/);
});
