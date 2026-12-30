import {registrationPreflight} from '../scripts/lib/registration-preflight.mjs';
import {contractHash} from '../scripts/lib/execution.mjs';
import {sha,assertStaged} from '../scripts/lib/publication-proof.mjs';
import {milestoneStatus} from '../scripts/milestone.mjs';
import {sealReview} from '../scripts/lib/review-receipt.mjs';
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {plan,start,verify,check,readState,dirtyPaths,hold,recordEvidence,finish,writeState} from '../scripts/task.mjs';
import {mainRoot,open,land,close,worktreePath} from '../scripts/wave.mjs';
import {redactText} from '../scripts/lib/redaction.mjs';
import {privateInput} from '../scripts/lib/review-png.mjs';
import {changeReport} from '../scripts/lib/change-report.mjs';
import {review,reviewInputFromTask} from '../scripts/consult.mjs';
import {runChecks} from '../scripts/lib/checks.mjs';
import {validate} from '../tools/validate-data.mjs';
import {godot} from '../tools/godot-check.mjs';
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
 delete legacy.tools_sha256;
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
  return {result:{verdict:'pass',summary:'ok',confidence:'high',findings:[],blocking_criteria:[]}};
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


test('S7 concurrent hold wins over a stale verification and stale snapshots cannot overwrite it',()=>{
 const a=setup('hold-race'),x=card('hold-race',true);
 start(x,a);
 const stale=readState(x.task_id,a.env,a.repo);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 let paused=false;
 const checks=(...args)=>{
  if(!paused){hold(x,{...a,reason:'pause now'});paused=true;}
  return runChecks(...args);
 };
 assert.throws(()=>verify(x,{...a,checks}),/TASK_STATE_CHANGED/);
 assert.throws(()=>writeState(stale,a.env),/TASK_STATE_CHANGED/);
 assert.equal(readState(x.task_id,a.env,a.repo).held.reason,'pause now');
 const broken=path.join(a.env.HFGS_HOME,'tasks',x.task_id+'.json');
 assert.ok(fs.existsSync(broken));
 fs.writeFileSync(broken,'{"task_id":');
 assert.throws(()=>readState(x.task_id,a.env,a.repo),e=>e.message.includes('TASK_STATE_INVALID')&&e.message.includes(broken));
 assert.equal(fs.readFileSync(broken,'utf8'),'{"task_id":');
});
test('S7 a verified main task awaiting human approval is not a finished wave dependency',()=>{
 const a=setup('gates'),x=card('pending',true);
 const roadmap=path.join(a.env.HFGS_HOME,'milestones.json');
 fs.writeFileSync(roadmap,JSON.stringify({milestones:[{id:'M1',act:1,status:'READY',task_id:x.task_id}]}));
 x.success_criteria.push('AC2: user approves');
 x.execution.evidence={AC2:['human']};
 start(x,a);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 git(a.repo,'add','src/new.txt');git(a.repo,'commit','-qm','test');
 assert.ok(verify(x,a).ok);
 recordEvidence(x,{...a,record:{type:'self_review',by:'lead',observation:'reviewed',boundaries:'source',risks:'none'}});
 const next=card('dependent');
 next.after=[x.task_id];next.scope.paths=['src/child.txt'];
 const file=path.join(a.env.HFGS_HOME,'child.json');
 fs.writeFileSync(file,JSON.stringify(next));
 assert.equal(finish(x,a).status,'PENDING');
 assert.equal(milestoneStatus({...a,file:roadmap}).milestones[0].reason,'FINISH_REQUIRED');
 assert.throws(()=>open([file],a),/WAVE_DEP_PENDING/);
 recordEvidence(x,{...a,record:{ac:'AC2',type:'human',by:'user',decision:'confirmed',observation:'looks right'}});
 const done=finish(x,{...a,archiveDone:true});
 assert.equal(done.status,'DONE');
 const history=path.join(a.env.HFGS_HOME,'task-history',x.task_id);
 const archived=JSON.parse(fs.readFileSync(path.join(history,fs.readdirSync(history)[0])));
 assert.deepEqual(archived.observations,readState(x.task_id,a.env,a.repo).observations);
 assert.equal(archived.completion.verification_id,done.verification_id);
 const [row]=milestoneStatus({...a,file:roadmap}).milestones;
 assert.equal(row.status,'DONE',row.reason);
 assert.equal(row.verification_id,done.verification_id);
 assert.equal(row.approvals[0].ac,'AC2');
 open([file],a);close([file],{...a,discard:true});
});
test('S8 second copy failure restores exact bytes and allows retry without resetting other changes',()=>{
 const a=setup('wave-fault'),x=card('wave-fault');
 x.scope.paths.push('src/old.txt');
 const file=path.join(a.env.HFGS_HOME,'wave.json');
 fs.writeFileSync(file,JSON.stringify(x));
 open([file],a);
 const repo=worktreePath(a.repo,x.task_id,a.env),b={...a,repo};
 start(x,b);
 for(const f of x.scope.paths)fs.writeFileSync(path.join(repo,f),'ok');
 assert.equal(verify(x,b).ok,true);
 fs.writeFileSync(path.join(a.repo,'user.txt'),'keep');
 const copy=fs.cpSync;
 let calls=0;
 const apply=()=>land([file],{...a,unreviewed:'synthetic test'});
 try{
  fs.cpSync=(src,dst,...args)=>{
   if(src.startsWith(repo+path.sep)&&++calls===2)throw Error('synthetic IO failure');
   return copy(src,dst,...args);
  };
  assert.throws(apply,/synthetic IO failure/);
 }finally{fs.cpSync=copy;}
 assert.equal(calls,2);
 assert.equal(fs.existsSync(path.join(a.repo,'src/new.txt')),false);
 assert.equal(fs.readFileSync(path.join(a.repo,'src/old.txt'),'utf8'),'old');
 assert.equal(fs.readFileSync(path.join(a.repo,'user.txt'),'utf8'),'keep');
 assert.equal(readState(x.task_id,a.env,a.repo).land,undefined);
 const rename=fs.renameSync;
 const targets=x.scope.paths.map(f=>path.join(a.repo,f));
 let published=0;
 try{
  fs.renameSync=(src,dst)=>{
   if(targets.includes(dst)&&++published===2)throw Error('publish failed');
   return rename(src,dst);
  };
  assert.throws(apply,/publish failed/);
 }finally{fs.renameSync=rename;}
 assert.equal(published,2);
 assert.equal(fs.existsSync(targets[0]),false);
 assert.equal(fs.readFileSync(targets[1],'utf8'),'old');
 const crash=`import fs from 'node:fs';
 import {land} from './scripts/wave.mjs';
 const [file,repo,list]=process.argv.slice(1),rename=fs.renameSync;
 fs.renameSync=(src,dst)=>{
  rename(src,dst);
  if(JSON.parse(list).includes(dst))process.exit(79);
 };
 land([file],{repo,host:'claude',unreviewed:'synthetic test'});`;
 assert.throws(()=>execFileSync(process.execPath,['--input-type=module','-e',crash,file,a.repo,JSON.stringify(targets)],{env:a.env,stdio:'pipe'}),{status:79});
 const changed=targets.find(f=>fs.existsSync(f)&&fs.readFileSync(f,'utf8')==='ok');
 assert.ok(changed);
 fs.writeFileSync(changed,'user edit');
 assert.throws(apply,/LAND_CONFLICT/);
 assert.equal(fs.readFileSync(changed,'utf8'),'user edit');
 fs.writeFileSync(changed,'ok');
 const recovered=apply();
 assert.equal(recovered.ok,true,JSON.stringify(recovered.integration));
 for(const target of targets)assert.equal(fs.readFileSync(target,'utf8'),'ok');
 assert.equal(fs.readFileSync(path.join(a.repo,'user.txt'),'utf8'),'keep');
 close([file],a);
});
test('S9 exclusive bounds, unique JSON values and exactly one branch',()=>{
 for(const [schema,data] of [
  [{type:'number',exclusiveMinimum:1},1],[{exclusiveMaximum:2},2],
  [{uniqueItems:true},[2,2]],[{uniqueItems:true},[{a:1,b:[0]},{b:[0],a:1}]],
  [{oneOf:[{type:'boolean'},{type:'string'}]},3],[{oneOf:[{type:'integer'},{type:'number'}]},2]
 ])assert.ok(validate(schema,data).length,JSON.stringify(schema));
 assert.deepEqual(validate({items:{oneOf:[{type:'string'},{type:'number',exclusiveMinimum:1}]}},['ok',2]),[]);
 assert.deepEqual(validate({uniqueItems:true},[1,'1',true,null,[1,2],[2,1]]),[]);
 assert.throws(()=>validate({properties:{nested:{multipleOf:2}}},{}),/UNSUPPORTED_SCHEMA/);
 assert.deepEqual(validate({maxLength:1},'🎮'),[]);
 assert.throws(()=>validate({oneOf:[]},true),/INVALID_SCHEMA/);
 assert.throws(()=>godot('fake',[],{spawn:()=>({error:{code:'EACCES',message:'permission denied'}})}),{usage:true});
});

test('S9 new verification pins local checkers without rewriting prior evidence',()=>{
 const a=setup('tool-pin'),x=card('tool-pin',true);
 // Keep Git byte-sensitive on every host, independently of the tool digest.
 const rel='tools/hfgs/check-structure.mjs',file=path.join(a.repo,rel);
 fs.writeFileSync(path.join(a.repo,'.gitattributes'),rel+' -text\n');
 const bytes=Buffer.from(fs.readFileSync(file,'utf8').replaceAll('\r\n','\n'));
 fs.writeFileSync(file,bytes);
 git(a.repo,'add','.gitattributes',rel);
 git(a.repo,'commit','-qm','pin fixture line endings');
 x.static_commands=[['node','tools/hfgs/check-structure.mjs','design/structure.json']];
 start(x,a);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 assert.equal(verify(x,a).ok,true);
 recordEvidence(x,{...a,record:{type:'self_review',by:'lead',observation:'checked',boundaries:'code',risks:'none'}});
 const prior=readState(x.task_id,a.env,a.repo);
 assert.equal(finish(x,a).status,'DONE');
 fs.writeFileSync(file,bytes.toString().replace(/\r?\n/g,'\r\n'));
 // The checker still matches, but the changed Git snapshot needs restoration.
 assert.equal(check(x,a).ok,true);
 assert.equal(finish(x,a).done,false);
 fs.appendFileSync(file,'\n// changed');
 assert.throws(()=>verify(x,a),/CHECK_TOOLS_CHANGED/);
 assert.equal(finish(x,a).done,false);
 assert.deepEqual(readState(x.task_id,a.env,a.repo),prior);
 fs.writeFileSync(file,bytes);
 assert.equal(finish(x,a).status,'DONE');
});

const selfReview={type:'self_review',by:'lead',observation:'checked',boundaries:'files',risks:'none'};
test('S10 finish recognizes one exact publication while new evidence stays bound to the original HEAD',()=>{
 const a=setup('post-commit'),x=card('post-commit',true);
 x.success_criteria.push('AC2: user confirms');
 x.execution.evidence={AC2:['human']};
 const {file}=start(x,a);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 const id=verify(x,a).verification_id;
 recordEvidence(x,{...a,record:selfReview});
 recordEvidence(x,{...a,record:{type:'human',ac:'AC2',by:'user',decision:'confirmed',observation:'approved'}});
 assert.equal(finish(x,a).status,'DONE');
 const saved=fs.readFileSync(file);
 git(a.repo,'add','src/new.txt');git(a.repo,'commit','-qm','publish');
 const result=finish(x,{...a,archiveDone:true});
 assert.equal(result.status,'DONE');
 assert.equal(result.verification_id,id);
 assert.equal(result.publication.head,git(a.repo,'rev-parse','HEAD'));
 assert.deepEqual(fs.readFileSync(file),saved);
 assert.throws(()=>recordEvidence(x,{...a,record:selfReview}),/VERIFICATION_CHANGED/);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'edited');
 assert.equal(finish(x,a).done,false);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 git(a.repo,'commit','--allow-empty','-qm','another commit');
 assert.equal(finish(x,a).done,false);
});
test('S10 resume preserves in-progress work, original baseline and approvals, rejects plan edits',()=>{
 const a=setup('resume'),x=card('resume',true);
 const {state}=start(x,a);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 hold(x,{...a,reason:'waiting'});
 const resume=()=>execFileSync(process.execPath,['scripts/task.mjs','resume',file,'--repo',a.repo,'--json'],{env:a.env,encoding:'utf8',stdio:'pipe'});
 const file=path.join(a.env.HFGS_HOME,'resume.json');
 fs.writeFileSync(file,JSON.stringify({...x,objective:'modified'}));
 assert.throws(resume,/PLAN_CHANGED/);
 assert.equal(readState(x.task_id,a.env,a.repo).held.reason,'waiting');
 fs.writeFileSync(file,JSON.stringify(x));
 assert.equal(JSON.parse(resume()).task_id,x.task_id);
 assert.throws(resume,/TASK_NOT_HELD/);
 assert.equal(verify(x,a).ok,true);
 recordEvidence(x,{...a,record:selfReview});
 const before=readState(x.task_id,a.env,a.repo);
 hold(x,{...a,reason:'again'});
 assert.equal(finish(x,a).done,false);
 resume();
 const now=readState(x.task_id,a.env,a.repo);
 assert.equal(now.started_at,state.started_at);
 assert.deepEqual(now.contract,state.contract);
 assert.deepEqual(now.verify,before.verify);
 assert.deepEqual(now.observations,before.observations);
 assert.deepEqual(now.hold_history.map(h=>h.reason),['waiting','again']);
 assert.equal(finish(x,a).status,'DONE');
});

test('S10 publication cannot supply missing approvals or absorb another path',()=>{
 const a=setup('pending-publication'),x=card('pending-publication',true);
 x.success_criteria.push('AC2: user confirms');
 x.execution.evidence={AC2:['human']};
 const {file}=start(x,a);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 verify(x,a);
 recordEvidence(x,{...a,record:selfReview});
 const legacy=JSON.parse(fs.readFileSync(file));
 delete legacy.verify.head;
 fs.writeFileSync(file,JSON.stringify(legacy));
 git(a.repo,'add','src/new.txt');git(a.repo,'commit','-qm','publish');
 const pending=finish(x,a);
 assert.equal(pending.status,'PENDING');
 assert.ok(pending.missing.some(m=>m.ac==='AC2'));
 fs.writeFileSync(path.join(a.repo,'other.txt'),'foreign');
 git(a.repo,'add','other.txt');git(a.repo,'commit','--amend','-qm','extra path');
 assert.equal(finish(x,a).status,'BLOCKED');
 assert.deepEqual(JSON.parse(fs.readFileSync(file)),legacy);
});

test('S12 Windows Git root aliases keep the recorded path but reject child directories',{skip:process.platform!=='win32'},()=>{
 const {repo}=setup('root-alias');
 const alias=path.join(tmp,'ROOT-ALIAS');
 const query=(cwd,args)=>git(cwd,...args);
 assert.equal(mainRoot(alias,query).root,alias);
 assert.throws(()=>mainRoot(path.join(repo,'design'),query),/루트여야/);
});

for(const contract of [true,false])test('S16 hidden index edits block verification without rewriting state, execution='+contract,()=>{
 const a=setup('index-'+contract),x=card('index-'+contract,contract);
 const old=path.join(a.repo,'src/old.txt');
 const {file}=start(x,a);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 const saved=fs.readFileSync(file);
 for(const flag of ['skip-worktree','assume-unchanged']){
  git(a.repo,'update-index','--'+flag,'src/old.txt');
  fs.writeFileSync(old,'bad');
  assert.equal(git(a.repo,'status','--porcelain','--','src/old.txt'),'');
  assert.throws(()=>verify(x,a),/GIT_INDEX_VISIBILITY/);
  assert.deepEqual(fs.readFileSync(file),saved);
  assert.equal(fs.readFileSync(old,'utf8'),'bad');
  assert.match(git(a.repo,'ls-files','-v','src/old.txt'),/^[Sh] /);
  fs.writeFileSync(old,'old');
  git(a.repo,'update-index','--no-'+flag,'src/old.txt');
 }
 assert.ok(verify(x,a).ok);
});

test('S16 local exclusions cannot hide edits or additions, restored bytes retain approval and verification',()=>{
 const a=setup('excluded'),x=card('excluded',true);
 x.success_criteria.push('AC2: user confirms');
 x.execution.evidence={AC2:['human']};
 const hidden=path.join(a.repo,'private-local.txt'),extra=path.join(a.repo,'private-extra.txt');
 fs.writeFileSync(path.join(a.repo,'.gitignore'),'cache/\n');
 git(a.repo,'add','.gitignore');git(a.repo,'commit','-qm','ignore cache');
 fs.appendFileSync(path.join(a.repo,'.git/info/exclude'),'\nprivate-*.txt\n');
 fs.writeFileSync(hidden,'sensitive value');
 const {file}=start(x,a);
 fs.mkdirSync(path.join(a.repo,'cache'));
 fs.writeFileSync(path.join(a.repo,'cache/debug.txt'),'build');
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 fs.writeFileSync(extra,'outside');
 assert.doesNotMatch(git(a.repo,'status','--porcelain'),/private/);
 assert.throws(()=>verify(x,a),/LOCAL_EXCLUDES_CHANGED/);
 fs.unlinkSync(extra);
 const id=verify(x,a).verification_id;
 recordEvidence(x,{...a,record:selfReview});
 recordEvidence(x,{...a,record:{type:'human',ac:'AC2',by:'user',decision:'confirmed',observation:'approved'}});
 const saved=fs.readFileSync(file);
 assert.doesNotMatch(saved.toString(),/private-local|sensitive value/);
 fs.writeFileSync(hidden,'sensitive other');
 assert.match(finish(x,a).next,/LOCAL_EXCLUDES_CHANGED/);
 fs.unlinkSync(hidden);
 assert.match(finish(x,a).next,/LOCAL_EXCLUDES_CHANGED/);
 fs.writeFileSync(hidden,'sensitive value');
 const done=finish(x,a);
 assert.equal(done.status,'DONE');
 assert.equal(done.verification_id,id);
 assert.deepEqual(fs.readFileSync(file),saved);
});

test('S20 global excludes ignore only host noise and still guard hidden sources',()=>{
 const a=setup('global'),x=card('global',true);
 const home=path.join(tmp,'global-home');
 fs.mkdirSync(home);
 fs.writeFileSync(path.join(home,'.gitconfig'),'[core]\n excludesFile = ~/.ignore\n');
 fs.writeFileSync(path.join(home,'.ignore'),'.DS_Store\n.claude/settings.local.json\n*.gd\n');
 const prior={HOME:process.env.HOME,GIT_CONFIG_GLOBAL:process.env.GIT_CONFIG_GLOBAL};
 try{
  process.env.HOME=home;
  process.env.GIT_CONFIG_GLOBAL=path.join(home,'.gitconfig');
  fs.mkdirSync(path.join(a.repo,'.claude'));
  const config=path.join(a.repo,'.claude/settings.local.json');
  fs.writeFileSync(config,'{}');
  start(x,a);
  fs.writeFileSync(config,'{"enabled":true}');
  fs.writeFileSync(path.join(a.repo,'src/.DS_Store'),'host');
  assert.equal(git(a.repo,'status','--porcelain'),'');
  fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
  assert.ok(verify(x,a).ok);
  fs.writeFileSync(path.join(a.repo,'src/hidden.gd'),'changed');
  assert.throws(()=>verify(x,a),/LOCAL_EXCLUDES_CHANGED/);
 }finally{for(const [k,v] of Object.entries(prior))if(v===undefined)delete process.env[k];else process.env[k]=v;}
});

for(const contract of [true,false])test('S20 prep base, pinned read-only context and preflight '+contract,()=>{
 const a=setup('prep'+contract),x=card('prep'+contract,contract);
 if(contract)x.execution.review='cross_family';
 x.review_context=['src/old.txt'];
 x.scope.paths.push('deleted.bin','large.dat');
 fs.writeFileSync(path.join(a.repo,'deleted.bin'),Buffer.from([0,1,2]));
 git(a.repo,'add','deleted.bin');git(a.repo,'commit','-qm','binary');
 fs.writeFileSync(path.join(a.repo,'prep.md'),'initial draft');
 const {file}=start(x,a);
 fs.writeFileSync(path.join(a.repo,'prep.md'),'PREP_ONLY');
 git(a.repo,'add','prep.md');git(a.repo,'commit','-qm','prep');
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'new');
 fs.unlinkSync(path.join(a.repo,'deleted.bin'));
 fs.writeFileSync(path.join(a.repo,'large.dat'),Buffer.alloc(900000));
 const v=verify(x,{...a,base:'HEAD'});
 assert.ok(v.ok,JSON.stringify(v.errors));
 assert.deepEqual(JSON.parse(fs.readFileSync(file)).verify.changed,['deleted.bin','large.dat','src/new.txt']);
 const z={...reviewInputFromTask(x.task_id,a),host:'claude',reviewer:'codex',model:'gpt-6.1-sol'};
 const opts={env:a.env,dir:path.join(a.env.HFGS_HOME,'reviews'),invoke:assert.fail};
 const before=fs.readFileSync(file);
 const summary=review({...z,preflight:true},opts);
 assert.equal(summary.ready,true);
 assert.equal(summary.external.check_map.length,z.checks.length);
 assert.equal(summary.external.passed,z.checks.length);
 assert.equal(summary.binary_metadata,2);
 assert.equal(summary.read_only_files,1);
 assert.deepEqual(fs.readFileSync(file),before);
 const {report}=review(z,{...opts,invoke:(_,{prompt})=>{
  const ctx=JSON.parse(prompt).files.find(f=>f.file==='src/old.txt');
  assert.equal(ctx.read_only,true);
  assert.equal(ctx.content,'old');
  assert.equal(ctx.patch,undefined);
  assert.doesNotMatch(prompt,/PREP_ONLY/);
  return {result:{verdict:'pass',summary:'ok',confidence:'high',findings:[],blocking_criteria:[]}};
 }});
 assert.ok(report.bundle_manifest.included.some(i=>i.read_only));
 assert.equal(report.binary_notice.status,'내용 미검토');
 assert.deepEqual(report.binary_notice.files.sort(),['deleted.bin','large.dat']);
 assert.equal(report.bundle_manifest.included.find(i=>i.deleted).binary.size,3);
 assert.equal(report.coverage,'FULL');
 fs.writeFileSync(path.join(a.repo,'src/old.txt'),'tamper');
 assert.throws(()=>review({...z,preflight:true},opts),/VERIFICATION_CHANGED/);
 fs.writeFileSync(path.join(a.repo,'src/old.txt'),'old');
 fs.writeFileSync(path.join(a.repo,'prep.md'),'initial draft');
 const late=verify(x,{...a,base:'HEAD'});
 assert.equal(late.ok,false);
 assert.ok(late.errors.some(e=>e.includes('prep.md')));
});

test('S20 context rejects private, escaping, changed and writable paths',()=>{
 const a=setup('private-context'),x=card('private-context');
 for(const name of ['.env','src/new.txt'])fs.writeFileSync(path.join(a.repo,name),'private');
 for(const name of ['.env','../outside','src/new.txt','src/*.gd'])
  assert.throws(()=>start({...x,review_context:[name]},a),/REVIEW_CONTEXT/);
 fs.writeFileSync(path.join(a.repo,'src/old.txt'),'dirty');
 assert.throws(()=>start({...x,review_context:['src/old.txt']},a),/REVIEW_CONTEXT/);
});

// Verify the persisted receipt, not just the in-memory Git conversion helper.
function publicationCase(a,names,write){
 const x=card('publish-'+path.basename(a.repo),true);
 x.scope.paths.push(...names);
 const file=path.join(a.env.HFGS_HOME,'roadmap.json');
 fs.writeFileSync(file,JSON.stringify({milestones:[{id:'M1',act:1,status:'PLANNED',task_id:x.task_id}]}));
 start(x,a);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 write();
 const result=verify(x,a);
 assert.ok(result.ok,JSON.stringify(result.errors));
 const v=readState(x.task_id,a.env,a.repo).verify;
 assert.equal(v.id,result.verification_id);
 recordEvidence(x,{...a,record:{type:'self_review',by:'lead',observation:'reviewed',boundaries:'files',risks:'none'}});
 const done=finish(x,{...a,archiveDone:true});
 assert.equal(done.status,'DONE',JSON.stringify(done));
 git(a.repo,'add','src');
 const publish=()=>{
  git(a.repo,'commit','-qm','publish');
  if(!Object.values(v.git_forms).some(form=>form?.unverified))assert.equal(finish(x,a).status,'DONE');
  return milestoneStatus({...a,file}).milestones[0];
 };
 return {v,publish};
}

test('publication matches real LFS objects, Godot text and index executable bit through milestone',()=>{
 const a=setup('conversion'),{repo}=a;
 git(repo,'lfs','install','--local','--skip-repo');
 git(repo,'config','core.autocrlf','true');
 git(repo,'config','core.fileMode','false');
 fs.writeFileSync(path.join(repo,'.gitattributes'),'*.ogg filter=lfs -text\n*.png filter=lfs -text\n');
 git(repo,'add','.gitattributes');
 git(repo,'update-index','--chmod=+x','src/old.txt');
 git(repo,'commit','-qm','attributes');
 const media=['src/a.ogg','src/b.png'],text=['src/c.svg','src/c.uid','src/c.import'];
 const {v,publish}=publicationCase(a,[...media,...text,'src/old.txt'],()=>{
  fs.writeFileSync(path.join(repo,'src/old.txt'),'edited',{mode:0o644});
  for(const name of text)fs.writeFileSync(path.join(repo,name),'α\r\nβ\r\n');
  for(const name of media)fs.writeFileSync(path.join(repo,name),Buffer.from(name+'\0\r\n'));
 });
 for(const name of media){
  assert.equal(v.git_forms[name].lfs,true,JSON.stringify(v.git_forms));
  const bytes=fs.readFileSync(path.join(repo,name));
  assert.equal(v.changed_hashes[name],sha(bytes));
  assert.equal(git(repo,'show',':'+name),'version https://git-lfs.github.com/spec/v1\noid sha256:'+sha(bytes)+'\nsize '+bytes.length);
 }
 for(const name of text)assert.equal(v.git_forms[name].eol,true);
 assert.equal(v.git_forms['src/old.txt'].mode,'100755');
 assertStaged(repo,v);
 const row=publish();
 assert.equal(row.status,'DONE',row.reason);
 assert.deepEqual(row.link.eol.sort(),text.sort());
 assertStaged(repo,v,'HEAD');
});

test('publication binds dangling symlink target without reading its destination',t=>{
 const a=setup('link'),name='src/link',file=path.join(a.repo,name);
 git(a.repo,'config','core.symlinks','true');
 try{fs.symlinkSync('absent',file,'file');}
 catch(e){if(process.platform==='win32'&&e.code==='EPERM')return t.skip('Windows symlink privilege unavailable');throw e;}
 fs.unlinkSync(file);
 const {v,publish}=publicationCase(a,[name],()=>fs.symlinkSync('absent',file,'file'));
 assert.equal(v.changed_hashes[name],sha('absent'));
 assert.equal(v.git_forms[name].mode,'120000');
 assertStaged(a.repo,v);
 assert.equal(publish().status,'DONE');
 fs.unlinkSync(file);
 fs.symlinkSync('different',file,'file');
 git(a.repo,'add',name);
 assert.throws(()=>assertStaged(a.repo,v),/PUBLICATION_OBJECT_CHANGED/);
});

test('publication keeps local verification when a filter cannot be verified, blocks staging and milestone',()=>{
 const a=setup('unknown'),name='src/file.custom';
 fs.writeFileSync(path.join(a.repo,'.gitattributes'),'*.custom filter=example\n');
 git(a.repo,'config','filter.example.clean','sed s/hello/goodbye/');
 git(a.repo,'add','.gitattributes');git(a.repo,'commit','-qm','attrs');
 const {v,publish}=publicationCase(a,[name],()=>fs.writeFileSync(path.join(a.repo,name),'hello\n'));
 assert.equal(v.changed_hashes[name],sha('hello\n'));
 assert.deepEqual(v.git_forms[name],{unverified:true,reason:'UNVERIFIED_GIT_CONVERSION'});
 assert.ok(v.git_forms['src/new.txt'].id);
 assert.throws(()=>assertStaged(a.repo,v),/GIT_FORM_UNVERIFIED/);
 const row=publish();
 assert.equal(row.reason,'GIT_FORM_UNVERIFIED');
 assert.deepEqual(row.unverified,[{path:name,reason:'UNVERIFIED_GIT_CONVERSION'}]);
});

test('S35 a later passing check cannot certify bytes it rewrote after the first check',()=>{
 for(const contract of [false,true]){
  const a=setup('late'+contract),x=card('late'+contract,contract);
  const target=path.join(a.repo,'src/new.txt');
  const commands=[
   ['node','-e',"process.exit(require('fs').readFileSync('src/new.txt','utf8')==='ok'?0:1)"],
   ['node','-e',"if(require('fs').existsSync('src/new.txt'))require('fs').writeFileSync('src/new.txt','bad')"]
  ];
  x.acceptance_commands=commands;
  x.acceptance_map={AC1:commands};
  const {file}=start(x,a);
  fs.writeFileSync(target,'ok');
  const prior=fs.readFileSync(file);
  assert.throws(()=>verify(x,a),/VERIFICATION_INPUT_CHANGED/);
  assert.equal(fs.readFileSync(target,'utf8'),'bad');
  assert.deepEqual(fs.readFileSync(file),prior);
  assert.equal(readState(x.task_id,a.env,a.repo).verify?.ok,undefined);
 }
});

test('S36 executable index changes invalidate approval and v0.8.0 records remain readable',()=>{
 const a=setup('mode-binding'),x=card('mode-binding',true);
 git(a.repo,'config','core.fileMode','false');
 x.success_criteria.push('AC2: user confirms');
 x.execution.evidence={AC2:['human']};
 const {file}=start(x,a);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 const id=verify(x,a).verification_id;
 recordEvidence(x,{...a,record:selfReview});
 recordEvidence(x,{...a,record:{type:'human',ac:'AC2',by:'user',decision:'confirmed',observation:'approved'}});
 const saved=fs.readFileSync(file),state=JSON.parse(saved);
 assert.equal(state.verify.file_modes['src/new.txt'],'100644');
 assert.equal(finish(x,a).status,'DONE');
 // Restore a synthetic pre-mode receipt and its corresponding evidence IDs.
 delete state.verify.file_modes;
 const v=state.verify;
 const oldId=contractHash({head:v.head,tools:state.tools_sha256,base:v.base,plan:state.contract.plan_sha256,files:v.changed_hashes,criteria:state.criteria_before});
 const legacy=JSON.stringify(state).replaceAll(id,oldId);
 fs.writeFileSync(file,legacy);
 assert.equal(finish(x,a).status,'DONE');
 assert.equal(fs.readFileSync(file,'utf8'),legacy);
 git(a.repo,'add','src/new.txt');
 git(a.repo,'update-index','--chmod=+x','src/new.txt');
 assert.equal(finish(x,a).done,false);
 fs.writeFileSync(file,saved);
 assert.equal(finish(x,a).done,false);
 const next=verify(x,a);
 assert.equal(next.ok,true);
 assert.notEqual(next.verification_id,id);
 assert.equal(finish(x,a).done,false);
});

test('S36 unverified Git conversion permits local finish but never a plain wave copy',()=>{
 const a=setup('filter-wave'),x=card('filter-wave',true);
 fs.writeFileSync(path.join(a.repo,'.gitattributes'),'src/new.txt filter=demo\n');
 git(a.repo,'config','filter.demo.clean','sed s/hello/goodbye/');
 git(a.repo,'add','.gitattributes');
 git(a.repo,'commit','-qm','attributes');
 const file=path.join(a.env.HFGS_HOME,'filter.json');
 fs.writeFileSync(file,JSON.stringify(x));
 open([file],a);
 const b={...a,repo:worktreePath(a.repo,x.task_id,a.env)};
 start(x,b);
 fs.writeFileSync(path.join(b.repo,'src/new.txt'),'hello\n');
 assert.equal(verify(x,b).ok,true);
 assert.equal(readState(x.task_id,a.env,b.repo).verify.git_forms['src/new.txt'].unverified,true);
 recordEvidence(x,{...b,record:selfReview});
 assert.equal(finish(x,b).status,'DONE');
 assert.throws(()=>land([file],a),/GIT_FORM_UNVERIFIED/);
 assert.equal(fs.existsSync(path.join(a.repo,'src/new.txt')),false);
});

test('S36 identical bytes cannot replace a verified link with a regular file',t=>{
 const a=setup('mode-link'),x=card('mode-link',true);
 git(a.repo,'config','core.symlinks','true');
 const name='src/link',file=path.join(a.repo,name);
 x.scope.paths.push(name);
 start(x,a);
 fs.writeFileSync(path.join(a.repo,'src/new.txt'),'ok');
 try{fs.symlinkSync('absent',file,'file');}
 catch(e){if(process.platform==='win32'&&e.code==='EPERM')return t.skip('Windows symlink privilege unavailable');throw e;}
 const original=verify(x,a);
 assert.equal(original.ok,true);
 recordEvidence(x,{...a,record:selfReview});
 assert.equal(finish(x,a).done,true);
 fs.unlinkSync(file);
 fs.writeFileSync(file,'absent');
 assert.equal(finish(x,a).done,false);
 const next=verify(x,a);
 assert.equal(next.ok,true);
 assert.notEqual(next.verification_id,original.verification_id);
 assert.equal(finish(x,a).done,false);
});

test('S39 offline registration checks real LFS bytes or holds the card without touching the checkout',()=>{
 const {repo,env,host}=setup('lfs-start');
 git(repo,'lfs','install','--local','--skip-repo');
 fs.writeFileSync(path.join(repo,'.gitattributes'),'*.ogg filter=lfs -text\n');
 const name='src/music.ogg',file=path.join(repo,name),data=Buffer.from('sound\0test');
 fs.writeFileSync(file,data);
 git(repo,'add','.gitattributes',name);
 git(repo,'commit','-qm','lfs');
 const pointer=git(repo,'show',':'+name)+'\n';
 const oid=sha(data),cache=path.join(repo,'.git','lfs','objects',oid.slice(0,2),oid.slice(2,4),oid);
 const input=card('offline',true);
 const cmd=['node','-e',"process.exit(require('fs').statSync('src/music.ogg').size===10?0:1)"];
 input.acceptance_commands=[cmd];input.acceptance_map={AC1:[cmd]};
 const base=git(repo,'rev-parse','HEAD');
 const run=()=>registrationPreflight({root:repo,env,base,all:true,rows:[{input,p:plan(input,{repo,host})}]}).cards[0];
 assert.equal(run().reason,'ACCEPTANCE_ALREADY_GREEN');
 assert.throws(()=>start(input,{repo,env,host}),/ACCEPTANCE_ALREADY_GREEN/);
 input.baseline_green='original audio exists';
 assert.equal(run().status,'PASS');
 assert.deepEqual(fs.readFileSync(file),data);
 fs.writeFileSync(file,Buffer.alloc(data.length));
 assert.equal(run().reason,'LFS_SOURCE_MISMATCH');
 fs.writeFileSync(file,pointer);
 assert.equal(run().reason,'LFS_POINTER_ONLY');
 fs.writeFileSync(file,data);
 fs.writeFileSync(cache,Buffer.alloc(data.length));
 assert.equal(run().reason,'LFS_CACHE_MISMATCH');
 fs.unlinkSync(cache);
 assert.equal(run().reason,'LFS_CACHE_MISSING');
 assert.equal(fs.existsSync(cache),false);
 assert.deepEqual(fs.readFileSync(file),data);
 assert.equal(readState(input.task_id,env,repo),null);
});

test('S38 changing only the game trace cannot turn a red vector into an approved result',()=>{
 const a=setup('vectors-pin'),x=card('vectors-pin',true);
 const write=(file,doc)=>fs.writeFileSync(path.join(a.repo,file),JSON.stringify(doc));
 x.simulation={vectors:'suite.json',models:['src/model.mjs']};
 x.scope.paths.push('src/model.mjs');
 x.acceptance_map.AC1.push('@auto');
 write('suite.json',{runtime_parity:{reference:'game.json',candidate:'bot.json'},cases:[{id:'a',seed:1,input:{},expected:{win:1}}]});
 write('game.json',{rules_version:2});
 write('bot.json',{rules_version:1});
 git(a.repo,'add','.');
 git(a.repo,'commit','-qm','recorded traces');
 // Stand in for a failing simulator. Changed criteria must stop verify before it runs.
 const checks=(_repo,commands,options)=>commands.map(command=>({command:String(command),exit_code:options.activity.phase==='static'?0:1,output_tail:''}));
 const {file}=start(x,{...a,checks});
 const saved=fs.readFileSync(file);
 write('game.json',{rules_version:1});
 assert.throws(()=>verify(x,{...a,checks:assert.fail}),/PLAN_CHANGED/);
 assert.deepEqual(fs.readFileSync(file),saved);
});
