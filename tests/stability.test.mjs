import {sealReview} from '../scripts/lib/review-receipt.mjs';
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {start,verify,readState,dirtyPaths} from '../scripts/task.mjs';
import {open,land,close,worktreePath} from '../scripts/wave.mjs';
import {redactText} from '../scripts/lib/redaction.mjs';
import {privateInput} from '../scripts/lib/review-png.mjs';
import {changeReport} from '../scripts/lib/change-report.mjs';
import {review,reviewInputFromTask} from '../scripts/consult.mjs';
const tmp=fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-audit-')));
const git=(dir,...args)=>execFileSync('git',['-C',dir,...args],{stdio:'pipe',encoding:'utf8'}).trim();
function setup(name){
 const repo=path.join(tmp,name),env={...process.env,HFGS_HOME:path.join(tmp,'home'+name),HFGS_HOST:'claude',HFGS_HOST_MODEL:'claude-opus-5-6',CODEX_THREAD_ID:'',CLAUDE_CODE_SESSION_ID:'',CLAUDECODE:'1'};
 fs.mkdirSync(repo);
 fs.mkdirSync(env.HFGS_HOME);
 git(repo,'init','-q');
 git(repo,'config','user.email','test@example.invalid');
 git(repo,'config','user.name','Test');
 fs.cpSync('templates/design',path.join(repo,'design'),{recursive:true});
 fs.cpSync('tools',path.join(repo,'tools/hfgs'),{recursive:true});
 fs.mkdirSync(path.join(repo,'src'));
 fs.writeFileSync(path.join(repo,'src/old.txt'),'old');
 git(repo,'add','.');
 git(repo,'commit','-qm','base');return {repo,env,host:'claude'};}
function card(id,contract=false){
 const cmd=['node','-e',"process.exit(require('fs').existsSync('src/new.txt')?0:1)"];return {task_id:id,kind:'code',objective:'add text',scope:{paths:['src/new.txt']},success_criteria:['AC1: add text'],acceptance_commands:[cmd],acceptance_map:{AC1:[cmd]},...(contract?{execution:{version:1,review:'self'}}:{})}}

after(()=>fs.rmSync(tmp,{recursive:true,force:true,maxRetries:4}));

test('S1 legacy tasks pin input and verification, isolated across projects',()=>{
 const a=setup('a'),b=setup('b'),x=card('same');
 const old=start(x,a);
 const cmd=['node','-e','0'];
 assert.throws(()=>verify({...x,acceptance_commands:[cmd],acceptance_map:{AC1:[cmd]}},a),/PLAN_CHANGED/);
 assert.throws(()=>verify({...x,scope:{paths:['other']}},a),/PLAN_CHANGED/);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 assert.match(verify(x,a).verification_id,/^[0-9a-f]{64}$/);
 const saved=fs.readFileSync(old.file);
 const tampered=JSON.parse(saved);
 tampered.verify.changed_hashes={};
 fs.writeFileSync(old.file,JSON.stringify(tampered));
 assert.throws(()=>review(reviewInputFromTask(x.task_id,a),{env:a.env,invoke:assert.fail}),/VERIFICATION_CHANGED/);
 fs.writeFileSync(old.file,saved);
 b.env.HFGS_HOME=a.env.HFGS_HOME;
 const next=start(x,{...b,restart:true});
 assert.notEqual(old.file,next.file);
 assert.deepEqual(fs.readFileSync(old.file),saved);
 assert.equal(readState(x.task_id,a.env,a.repo).repo,a.repo);
 assert.equal(readState(x.task_id,b.env,b.repo).repo,b.repo);
 // An old project has no new fields or receipt directory. A read must not migrate it.
 const legacy=JSON.parse(saved);
 for(const key of ['project_key','review_receipts','baseline_contract'])delete legacy[key];
 delete legacy.verify.id;
 const bytes=JSON.stringify(legacy);
 fs.writeFileSync(old.file,bytes);
 assert.deepEqual(readState(x.task_id,a.env,a.repo),legacy);
 assert.equal(fs.readFileSync(old.file,'utf8'),bytes);
 assert.throws(()=>verify({...x,scope:{paths:['other']}},a),/PLAN_CHANGED/);
 assert.equal(verify(x,a).ok,true);
 const history=path.join(a.env.HFGS_HOME,'task-history',x.task_id);
 assert.ok(fs.readdirSync(history).some(file=>JSON.stringify(JSON.parse(fs.readFileSync(path.join(history,file))))===bytes));
});
test('S1 committed foreign edits and unsupported globs fail, model minimum applies to both modes',()=>{
 const a=setup('scope'),x=card('limits');
 const low={...a,env:{...a.env,HFGS_HOST_MODEL:'claude-sonnet-5-6'}};
 for(const execution of [true,false])assert.throws(()=>start(card('low',execution),low),/LEAD_MODEL_BELOW_MINIMUM/);
 assert.throws(()=>start({...x,scope:{paths:['src/**']}},a),/scope|SCOPE/);
 start(x,a);
 fs.writeFileSync(path.join(a.repo,'outside'),'change');
 git(a.repo,'add','outside');git(a.repo,'commit','-qm','outside');
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 assert.equal(verify(x,a).ok,false);
});
test('S1 staged rename is a deletion and addition through wave close',()=>{
 const b=setup('wave'),x=card('rename');
 x.scope.paths.push('src/old.txt');
 const f=path.join(b.env.HFGS_HOME,'rename.json');
 fs.writeFileSync(f,JSON.stringify(x));
 open([f],b);
 const repo=worktreePath(b.repo,x.task_id,b.env),opts={...b,repo};
 start(x,opts);
 git(repo,'mv','src/old.txt','src/new.txt');
 assert.deepEqual(dirtyPaths(repo).sort(),['src/new.txt','src/old.txt']);
 const r=verify(x,opts);
 assert.equal(r.ok,true);
 const state=readState(x.task_id,b.env),at=new Date(Date.parse(state.verify.at)+1).toISOString();
 const d=path.join(b.env.HFGS_HOME,'reviews');
 fs.mkdirSync(d,{recursive:true});
 fs.writeFileSync(path.join(d,'mock.json'),JSON.stringify({kind:'review',created_at:at,repo,verdict:'pass',findings:[],task_id:x.task_id,verification_id:r.verification_id,base:state.head,coverage:'FULL'}));
 assert.throws(()=>land([f],b),/LAND_REVIEW/);
 sealReview(b.env.HFGS_HOME,JSON.parse(fs.readFileSync(path.join(d,'mock.json'))));
 land([f],b);close([f],b);
 assert.deepEqual(fs.readdirSync(path.join(b.repo,'src')),['new.txt']);
});
for(const contract of [true,false])test('S2 no partial base, no unrelated edits in a manual task review '+contract,()=>{
 const a=setup('review'+contract),x=card('review',contract);
 if(contract)x.execution.review='cross_family';
 fs.appendFileSync(path.join(a.repo,'src/old.txt'),'SYNTHETIC_PRIVATE');
 start(x,a);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'MARKER');
 git(a.repo,'add','src/new.txt');git(a.repo,'commit','-qm','work');
 assert.throws(()=>verify(x,{...a,base:'HEAD'}),/BASE/);
 assert.equal(verify(x,a).ok,true);
 const z=reviewInputFromTask(x.task_id,a);
 let seen;
 review({...z,host:'claude',reviewer:'codex',model:'gpt-6.1-sol'},{env:a.env,dir:path.join(a.env.HFGS_HOME,'reviews'),invoke:(_,{prompt})=>{
  assert.ok(JSON.parse(prompt).instructions.some(s=>s.includes('Check the boundaries')));
  seen=prompt;
  return {result:{verdict:'pass',summary:'ok',findings:[],blocking_criteria:[]}};
 }});
 assert.ok(seen.includes('MARKER')&&!seen.includes('SYNTHETIC_PRIVATE'));
});
test('S1/S2 avoid SQL, private path and typed token false positives',()=>{
 const a=setup('classify'),f='src/new.js';
 fs.writeFileSync(path.join(a.repo,f),'// Create trigger zone for the boss door');
 assert.equal(changeReport(a.repo,{changed:[f],profile:'PATCH'}).judgement.blocked.length,0);
 for(const name of ['scripts/save.gd','src/save/slot.ts','ui/profile.tscn','src/log.gd','rooms/secret.gd'])assert.equal(privateInput(name),false,name);
 for(const name of ['data/items.db','saves/user.json','private/key.ts','.env','secrets/api.js'])assert.ok(privateInput(name),name);
 fs.writeFileSync(path.join(a.repo,f),'const message="Create trigger zone for the boss door"; // Create table note');
 assert.equal(changeReport(a.repo,{changed:[f],profile:'PATCH'}).judgement.blocked.length,0);
 assert.doesNotMatch(redactText('sk_live_abcdefghijklmnopqrst'),/abcdefghijkl/);
 const code='func place_token(token: Token) -> void:';
 assert.equal(redactText(code),code);
});

test('agy verify resumes the original contract with normalized effort and retains raw model restrictions',()=>{
 const a=setup('agy-resume'),input=card('agy-resume',true);
 const model='gemini-4-neon-high';
 const options=(value,allow)=>({repo:a.repo,host:'agy',env:{...a.env,CLAUDECODE:'',HFGS_HOST:'agy',
  HFGS_HOST_MODEL:value,HFGS_DIRECTOR_ALLOWLIST:allow}});
 const {file}=start(input,options(model));
 const original=fs.readFileSync(file,'utf8'),saved=JSON.parse(original);
 assert.equal(saved.host_model,model);
 assert.ok(saved.contract);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 assert.throws(()=>verify(input,options('gemini-4-carbon-high')),/DIRECTOR_CHANGED/);
 assert.throws(()=>verify(input,options('gemini-4-argon-high')),/LEAD_MODEL_BELOW_MINIMUM/);
 assert.throws(()=>verify(input,options('gemini-4-neon',model)),/DIRECTOR_NOT_ALLOWED/);
 assert.throws(()=>verify(input,options('gemini-4-neon','gemini-4-neon')),/DIRECTOR_NOT_ALLOWED/);
 assert.equal(fs.readFileSync(file,'utf8'),original);
 const result=verify(input,options(model,model));
 assert.equal(result.ok,true);
 assert.match(result.verification_id,/^[0-9a-f]{64}$/);
 for(const value of ['gemini-4-neon','gemini-4-neon (high)','gemini-4-neon-medium']){
  assert.equal(verify(input,options(value)).verification_id,result.verification_id);
 }
 const after=JSON.parse(fs.readFileSync(file,'utf8'));
 for(const key of ['host_model','started_at','contract','head'])assert.deepEqual(after[key],saved[key]);
});

test('start suggests a paid studio run only for an explicit STUDIO contract',()=>{
 const {repo,env}=setup('start-guidance');
 const run=input=>{
  const file=path.join(tmp,input.task_id+'.json');
  fs.writeFileSync(file,JSON.stringify(input));
  return execFileSync(process.execPath,['scripts/task.mjs','start',file,'--repo',repo],{env,encoding:'utf8'});
 };
 for(const input of [card('legacy-start'),card('standard-start',true)]){
  const output=run(input);
  assert.doesNotMatch(output,/studio\.mjs.* run /);
  assert.match(output,/task\.mjs verify/);
 }
 const studio={...card('team-start'),team:{pool:['codex'],specialists:[{role:'systems-designer'}]},
  execution:{version:1,mode:'STUDIO',budget:{calls:3}}};
 assert.match(run(studio),/studio\.mjs.* run team-start/);
});
