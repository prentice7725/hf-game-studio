import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {projectBundle,bundleSummary} from '../scripts/lib/review-bundle.mjs';
import {bindPng} from '../scripts/lib/review-png.mjs';
import {planContract} from '../scripts/lib/execution.mjs';

const sha=b=>createHash('sha256').update(b).digest('hex');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
const grant={access:'verified_bundle',key:'project'};
const selection={human:'AC4',technical:'AC1',index:'sheets.json'};
const git=()=>'';
function fixture(t){
 const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'png-binding-')));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true,maxRetries:3}));
 const repo=path.join(home,'repo');
 fs.mkdirSync(repo);
 const plan={success_criteria:['AC1: check','AC4: accepted'],execution:{review:'cross_family',evidence:{AC4:['human']}},acceptance_commands:['test'],acceptance_map:{AC1:['test']}};
 const hashes={},id=sha('verification');
 const state={repo,task_id:'one',plan,contract:{plan_sha256:planContract(plan)},
  observations:[{ac:'AC4',type:'human',by:'user',decision:'confirmed',observation:'accepted sheets',verification_id:id}],
  verify:{ok:true,id,base:'HEAD',changed_hashes:hashes,ac:[{id:'AC1',status:'pass'}],check_results:[{command:'test',exit_code:0}]}};
 function put(name,data){
  const file=path.join(repo,name);
  fs.mkdirSync(path.dirname(file),{recursive:true});
  fs.writeFileSync(file,data);
  hashes[name]=sha(data);
 }
 const sheet=(bytes=png,overrides={})=>{
  put('idle.png',bytes);
  put('sheets.json',JSON.stringify([{path:'idle.png',sha256:sha(bytes),run_id:'a'.repeat(32),...overrides}]));
 };
 const bind=(confirm,g=grant)=>bindPng(state,g,home,git,selection,confirm);
 const bundle=(evidence,env={})=>projectBundle(state,grant,home,git,env,evidence);
 return {sheet,bind,bundle,put,repo,home,state};
}
test('PNG proof requires policy, exact verified provenance, dimensions and a complete, decodable image',t=>{
 const {sheet,bind,repo}=fixture(t);
 sheet();
 assert.throws(()=>bind(undefined,{}),/policy/);
 sheet(png,{run_id:'bogus'});assert.throws(()=>bind(),/provenance/);
 sheet(png,{sha256:sha('wrong')});assert.throws(()=>bind(),/provenance/);
 sheet(png,{height:2});assert.throws(()=>bind(),/dimensions/);
 for(const bytes of [Buffer.from('text pretending to be PNG'),png.subarray(0,40),Buffer.concat([png,png])]){
  sheet(bytes);assert.throws(()=>bind(),/invalid-png/);
 }
 sheet(Buffer.alloc(15000001));assert.throws(()=>bind(),/file-size-limit/);
 sheet();
 fs.linkSync(path.join(repo,'idle.png'),path.join(repo,'alias'));
 assert.throws(()=>bind(),/non-regular/);
});
test('PNG binding is local, immutable and never permits attaching original bytes as screenshots',t=>{
 const {sheet,bind,bundle,home,state}=fixture(t);
 sheet();
 const {id}=bind();
 bind(id);
 assert.equal(bundle().manifest.coverage,'FULL');
 assert.deepEqual(bundle().payload.checks[0].criteria,['AC1']);
 const info=bundleSummary(bundle({frames:[{sha256:sha(png)}]}));
 assert.deepEqual(info.excluded_counts,{'png-original-not-permitted':1});
 assert.equal(info.bundle_ready,false);
 assert.equal(bundle(undefined,{HFGS_DIFF_MAX:'1'}).manifest.coverage,'PARTIAL');
 const dir=path.join(home,'review-png-v1'),file=path.join(dir,fs.readdirSync(dir)[0]);
 const body=fs.readFileSync(file,'utf8');
 fs.writeFileSync(file,body.replace(id,sha('tamper')));
 assert.equal(bundle().manifest.coverage,'PARTIAL');
 assert.throws(()=>bind(id),/CONFLICT/);
 fs.writeFileSync(file,body);
 state.verify.id=sha('different');
 assert.equal(bundle().manifest.coverage,'PARTIAL');
});
test('Missing required text, private paths and unrelated binaries remain blocked and redacted',t=>{
 const {put,bundle,state}=fixture(t);
 put('secretS/save-slot.txt','sensitive');
 put('blob.bin',Buffer.from([0,1,2]));
 put('blob.dat',Buffer.from([255,254]));
 state.verify.changed_hashes['missing.cs']=sha('missing');
 const result=bundle();
 assert.equal(result.manifest.coverage,'PARTIAL');
 assert.doesNotMatch(JSON.stringify(result),/save-slot|sensitive/);
 assert.deepEqual(bundleSummary(result).excluded_counts,{'private-input':1,'binary-file':2,'missing-file':1});
});
