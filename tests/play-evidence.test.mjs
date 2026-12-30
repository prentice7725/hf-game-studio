import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {playEvidence} from '../tools/play-evidence.mjs';

const context={build:'M6.5d',scope:'ACT 1'};
const replay={kind:'input_replay',start:'beginning',end:'completion',state_injected:false,
 channel:'game_input',input_count:340,device:'keyboard',observed:'credits'};
const human={kind:'human_play',start:'beginning',end:'completion',state_injected:false,
 by:'user',direct_play:true,physical_device:true,confirmed:true,device:'controller',observed:'credits'};
function setup(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'play-evidence-'));
 t.after(()=>fs.rmSync(dir,{force:true,recursive:true}));
 let n=0;
 function save(run){
  const file=++n+'.json',bytes=JSON.stringify({...context,status:'pass',...run});
  fs.writeFileSync(path.join(dir,file),bytes);
  return {file,sha256:createHash('sha256').update(bytes).digest('hex')};
 }
 const assess=(...runs)=>playEvidence({...context,play_evidence:runs.map(save)},dir);
 return {dir,save,assess};
}

test('Condotta ACT 1 three simulated paths and 144 matching captures stop at E3',t=>{
 const {assess}=setup(t);
 const report=assess({kind:'unit',executed:932},{kind:'simulation',executed:3},
  {kind:'preset',scene:'camp',observed:'144 matches',level:'E5'});
 assert.deepEqual(Object.values(report.levels).map(r=>r.status),['PASS','PASS','PASS','PENDING','PENDING']);
 assert.equal(report.highest_verified,'E3');
 assert.equal(assess().highest_verified,null);
});

test('E4 needs continuous real game inputs and E5 needs explicit direct device play',t=>{
 const {assess}=setup(t);
 for(const field of [{start:'save'},{state_injected:true},{end:'partial'},{input_count:0},{channel:'service'}])
  assert.equal(assess({...replay,...field}).highest_verified,null);
 for(const field of [{confirmed:false},{by:'agent'},{physical_device:false},{direct_play:false},{device:''}])
  assert.equal(assess(replay,{...human,...field}).highest_verified,'E4');
 const r=assess(human);
 assert.equal(r.highest_verified,'E5');
 assert.equal(r.levels.E4.status,'PENDING');
 assert.equal(assess(replay,{...replay,status:'unknown'}).levels.E4.status,'PENDING');
 const fail=assess(replay,{...replay,status:'fail'},human);
 assert.equal(fail.levels.E4.status,'FAIL');
 assert.equal(fail.ok,false);
});

test('different builds, scopes, duplicate, tampered and out-of-root records are refused',t=>{
 const {dir,save,assess}=setup(t);
 for(const field of [{scope:'ACT 2'},{build:'previous'}])
  assert.throws(()=>assess({...human,...field}),/PLAY_CONTEXT_MISMATCH/);
 assert.throws(()=>assess(replay,replay),/DUPLICATE_PLAY_RUN/);
 const ref=save(human);
 const run=r=>playEvidence({...context,play_evidence:[r]},dir);
 assert.throws(()=>run({...ref,file:'../other.json'}),/INVALID_PLAY_REFERENCE/);
 fs.appendFileSync(path.join(dir,ref.file),' ');
 assert.throws(()=>run(ref),/PLAY_EVIDENCE_CHANGED/);
});

test('legacy gs-playtest remains unchanged, required grades block missing evidence and failures win',t=>{
 const {dir,save}=setup(t);
 const checks=['loop','choice','retry'].map(id=>({id,status:'pass',expected:'goal',observed:'goal',evidence:'run.log',next:'repeat'}));
 function run(data,code,standalone=false){
  const file=path.join(dir,'report.json'),body=JSON.stringify({checks,...data});
  fs.writeFileSync(file,body);
  const args=standalone?['tools/play-evidence.mjs']:['tools/quality-review.mjs','gs-playtest'];
  const r=spawnSync(process.execPath,[...args,file],{encoding:'utf8'});
  assert.equal(r.status,code,r.stderr);
  assert.equal(fs.readFileSync(file,'utf8'),body);
  if(code!==2)return JSON.parse(r.stdout);
 }
 assert.deepEqual(run({},0),{role:'gs-playtest',status:'pass',failed:[],unknown:[]});
 const report={...context,play_evidence:[save(replay)],required_levels:['E4','E5']};
 assert.equal(run(report,1).status,'unknown');
 assert.deepEqual(run(report,1,true).unmet_required,['E5']);
 report.play_evidence.push(save(human));
 assert.equal(run(report,0).play.highest_verified,'E5');
 report.play_evidence.push(save({kind:'integration',status:'fail'}));
 assert.equal(run(report,1).status,'fail');
 run({...report,required_levels:['E6']},2);
});
