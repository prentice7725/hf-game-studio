import {reviewCertificate} from '../scripts/lib/review-certificate.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {projectBundle,bundleSummary,bundleError} from '../scripts/lib/review-bundle.mjs';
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
test('Missing text and private paths remain blocked while verified binaries use metadata',t=>{
 const {put,bundle,state}=fixture(t);
 put('secretS/save-slot.txt','sensitive');
 put('blob.bin',Buffer.from([0,1,2]));
 put('blob.dat',Buffer.from([255,254]));
 state.verify.changed_hashes['missing.cs']=sha('missing');
 const result=bundle();
 assert.equal(result.manifest.coverage,'PARTIAL');
 assert.doesNotMatch(JSON.stringify(result),/save-slot|sensitive/);
 assert.equal(bundleSummary(result).binary_metadata,2);
 assert.deepEqual(bundleSummary(result).excluded_counts,{'private-input':1,'missing-file':1});
});

test('S20 manual PNG and binary review sends only verified metadata',t=>{
 const {put,state,home}=fixture(t);
 put('shot.png',png);put('model.glb',Buffer.from('NO_RAW_PAYLOAD'));
 const result=projectBundle(state,null,home,git,{});
 assert.equal(result.manifest.coverage,'FULL');
 assert.doesNotMatch(JSON.stringify(result),/NO_RAW_PAYLOAD|iVBORw0KGgo/);
 for(const entry of result.payload.files){
  assert.equal(entry.binary.sha256,state.verify.changed_hashes[entry.file]);
  assert.equal(entry.binary.size,entry.file.endsWith('.png')?png.length:14);
  assert.equal(entry.binary.content_reviewed,false);
  assert.equal(entry.patch,undefined);
  assert.equal(entry.content,undefined);
 }
 fs.writeFileSync(path.join(state.repo,'shot.png'),'tamper');
 assert.equal(projectBundle(state,null,home,git,{}).manifest.coverage,'PARTIAL');
});

test('S20 delegated inventory distinguishes read-only text, binary metadata and changed source',t=>{
 const {state,put,home,bundle}=fixture(t);
 put('src.js','new');
 put('asset.bin',Buffer.from([0,2,3]));
 put('reference.md','unchanged context');
 state.plan.review_context=['reference.md'];
 state.criteria_before={'reference.md':state.verify.changed_hashes['reference.md']};
 delete state.verify.changed_hashes['reference.md'];
 state.contract.plan_sha256=planContract(state.plan);
 const b=bundle();
 assert.equal(b.manifest.coverage,'FULL');
 const cert=reviewCertificate({state,grant:{...grant,spec:{}},route:{reviewer:'claude',model:'test'},bundle:b,
  remaining:{daily:1,monthly:1,task:1},local:[]});
 assert.equal(cert.scope.files.find(f=>f.file==='src.js').kind,'text_and_patch');
 const ctx=cert.scope.files.find(f=>f.file==='reference.md');
 assert.equal(ctx.kind,'read_only_text');
 assert.equal(ctx.verified_sha256,sha('unchanged context'));
 assert.doesNotMatch(JSON.stringify(cert),/unchanged context/);
 const binary=cert.scope.files.find(f=>f.file==='asset.bin');
 assert.equal(binary.kind,'binary_metadata');
 assert.equal(binary.content_reviewed,false);
 assert.equal(binary.verified_sha256,sha(Buffer.from([0,2,3])));
 assert.equal(binary.size,3);
 assert.equal(b.payload.files.find(f=>f.read_only).content,'unchanged context');
 state.plan.review_context=['.env'];
 const blocked=projectBundle(state,null,home,git,{});
 assert.equal(blocked.manifest.coverage,'PARTIAL');
 assert.doesNotMatch(JSON.stringify(blocked),/\.env/);
});

test('S21 singular log, profile and secret directories admit source only',t=>{
 const {put,bundle}=fixture(t);
 for(const name of ['log/event.gd','src/profile/ui.ts','secret/story.cs'])put(name,'public code');
 const clean=bundle();
 assert.equal(clean.manifest.coverage,'FULL');
 assert.equal(clean.payload.files.length,3);
 for(const name of ['log/debug.txt','profile/player.json','secret/info.dat','secrets/story.cs','secret/credentials.ts','profile/id_rsa','log/.env','secret/server.pem','private/log/main.js'])put(name,'not for review');
 const blocked=bundle();
 assert.equal(blocked.manifest.coverage,'PARTIAL');
 assert.equal(blocked.payload.files.length,3);
 assert.doesNotMatch(JSON.stringify(blocked),/not for review|server\.pem|id_rsa/);
});

test('S21 oversized bundles explain HFGS_DIFF_MAX in the preflight error',t=>{
 const {put,bundle}=fixture(t);
 put('main.js','12345678901');
 const info=bundleSummary(bundle(undefined,{HFGS_DIFF_MAX:'10'}));
 assert.equal(info.excluded_counts['bundle-size-limit'],1);
 assert.match(bundleError(info),/HFGS_DIFF_MAX/);
});
test('verified bundle keeps the default cap and allows up to 700000 characters only on explicit opt-in',t=>{
 const {put,bundle}=fixture(t);
 const check=(size,env,coverage)=>{
  put('Game.cs','x; '.repeat(Math.floor(size/3))+' '.repeat(size%3));
  const {manifest}=bundle(undefined,env);
  assert.equal(manifest.coverage,coverage);
  if(coverage==='FULL')assert.equal(manifest.characters,size);
  else assert.equal(manifest.excluded[0].reason,'bundle-size-limit');
 };
 check(200000,{},'FULL');
 check(200001,{},'PARTIAL');
 check(500001,{HFGS_DIFF_MAX:'500000'},'PARTIAL');
 check(700000,{HFGS_DIFF_MAX:'700000'},'FULL');
 check(700001,{HFGS_DIFF_MAX:'700000'},'PARTIAL');
 for(const value of ['700001','700000.1','0','-1','NaN']){
  assert.throws(()=>bundle(undefined,{HFGS_DIFF_MAX:value}),/INVALID_DIFF_LIMIT/);
 }
});
