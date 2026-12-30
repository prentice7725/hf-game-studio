import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {assertStaged,gitForms,matchesLfsPointer} from '../scripts/lib/publication-proof.mjs';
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
 return {add,plan,scan,cli,file,git,home,repo};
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

test('Condotta archived mixed EOL requires original, exact scope, original bytes and safe text',t=>{
 const {plan,scan,cli,git,repo,home}=fixture(t);
 git('config','core.autocrlf','false');
 const base=git('rev-parse','HEAD'),id=contractHash('v1');
 const out=path.join(home,'link.json'),dir=path.join(home,'task-history','old');
 fs.mkdirSync(dir,{recursive:true});
 const archived=path.join(home,'archive');fs.mkdirSync(archived);
 const originals={'lf.cs':'a\n','crlf.cs':'a\r\n','mix.cs':'x\r\ny\n'};
 const files={};
 for(const [name,raw] of Object.entries(originals)){
  fs.writeFileSync(path.join(repo,name),raw.replaceAll('\r\n','\n'));
  fs.writeFileSync(path.join(archived,name),raw);
  files[name]=createHash('sha256').update(raw).digest('hex');
 }
 git('add','.');git('commit','-qm','publish');
 const state={task_id:'old',project_key:ownerKey(repo),repo:archived,
  verify:{base,id,ok:true,changed_hashes:files},
  completion:{task_id:'old',status:'DONE',done:true,verify_ok:true,verification_id:id,gates:[],missing:[]}};
 const save=()=>{
  const receipt=contractHash(state);
  fs.writeFileSync(path.join(dir,receipt+'.json'),JSON.stringify(state));
  plan([{id:'M6.5a',act:1,status:'PLANNED',task_id:'old',receipt}]);
 };
 save();
 assert.deepEqual(scan().milestones[0].link.eol.sort(),['crlf.cs','mix.cs']);
 cli('report','--proof',out);
 assert.equal(JSON.parse(fs.readFileSync(out)).milestones[0].link.method,'archived_eol');
 for(const raw of ['x\r\ny','z\r\ny\n','x\0\r\ny\n']){
  fs.writeFileSync(path.join(archived,'mix.cs'),raw);
  files['mix.cs']=createHash('sha256').update(raw).digest('hex');save();
  assert.equal(scan().milestones[0].status,'BLOCKED');
 }
 fs.writeFileSync(path.join(archived,'mix.cs'),originals['mix.cs']);
 assert.equal(scan().milestones[0].status,'BLOCKED');
 fs.unlinkSync(path.join(archived,'mix.cs'));
 assert.equal(scan().milestones[0].status,'BLOCKED');
});

test('new receipt binds clean blob and mode, rejects staged edits, cannot normalize binary data',t=>{
 const {repo,git}=fixture(t);
 fs.writeFileSync(path.join(repo,'.gitattributes'),'*.cs text eol=lf\n*.bin -text\n');
 git('add','.gitattributes');git('commit','-qm','attrs');
 const data={'code.cs':'abc\r\ndef\n','file.bin':'abc\r\ndef\n'};
 const files={};
 for(const [name,raw] of Object.entries(data)){
  fs.writeFileSync(path.join(repo,name),raw);
  files[name]=createHash('sha256').update(raw).digest('hex');
 }
 const v={changed_hashes:files,git_forms:gitForms(repo,files)};
 assert.equal(v.git_forms['code.cs'].eol,true);
 assert.equal(v.git_forms['file.bin'].eol,false);
 git('add','.');assertStaged(repo,v);
 git('commit','-qm','release');assertStaged(repo,v,'HEAD');
 git('update-index','--chmod=+x','code.cs');
 assert.throws(()=>assertStaged(repo,v),/PUBLICATION_OBJECT_CHANGED/);
 git('update-index','--chmod=-x','code.cs');
 fs.writeFileSync(path.join(repo,'file.bin'),'abc\ndef\n');
 git('add','file.bin');
 assert.throws(()=>assertStaged(repo,v),/PUBLICATION_OBJECT_CHANGED/);
});

test('gitForms isolates a failed clean process without discarding other hashes',t=>{
 const {repo,git}=fixture(t);
 fs.writeFileSync(path.join(repo,'.gitattributes'),'*.bad filter=broken\n');
 git('config','filter.broken.clean','exit 1');
 git('config','filter.broken.required','true');
 const inputs={'ok.txt':'ok','broken.bad':'x'};
 for(const [name,data] of Object.entries(inputs))fs.writeFileSync(path.join(repo,name),data);
 const files=Object.fromEntries(Object.entries(inputs).map(([name,data])=>[name,createHash('sha256').update(data).digest('hex')]));
 const forms=gitForms(repo,files);
 assert.ok(forms['ok.txt'].id);
 assert.deepEqual(forms['broken.bad'],{unverified:true,reason:'GIT_FORM_FAILED'});
});

test('LFS pointer must match both original SHA-256 and byte count',t=>{
 const {repo,git}=fixture(t);
 const digest=createHash('sha256').update('pixels').digest('hex');
 fs.writeFileSync(path.join(repo,'pointer'),'version https://git-lfs.github.com/spec/v1\noid sha256:'+digest+'\nsize 6\n');
 const id=git('hash-object','--no-filters','pointer');
 assert.equal(matchesLfsPointer(id,digest,6),true);
 assert.equal(matchesLfsPointer(id,digest,7),false);
 assert.equal(matchesLfsPointer(id,'a'.repeat(64),6),false);
});
