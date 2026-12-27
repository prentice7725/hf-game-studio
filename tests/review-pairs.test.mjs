import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {approvedEvidence,evidenceSummary,stageVisual} from '../scripts/lib/review-evidence.mjs';
import {pairRequest,checkSupplement} from '../scripts/lib/review-pairs.mjs';
import {decision} from '../scripts/lib/execution.mjs';
import * as claude from '../scripts/lib/adapters/claude.mjs';

const hash=b=>createHash('sha256').update(b).digest('hex');
const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==','base64');
const id=hash('version');
const plan={execution:{review:'cross_family',evidence:{AC3:['visual'],AC4:['human']}}};
const files=['adopted','current'].map((role,i)=>({path:'screenshots/hidden-'+i+'.png',sha256:hash(bytes),
 role,pair:2,scene:'transition',viewport:[1,1],ac:['AC3','AC4']}));
function fixture(t){
 const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'pair-test-')));
 t.after(()=>fs.rmSync(root,{recursive:true,force:true,maxRetries:3}));
 const repo=path.join(root,'repo'),file=path.join(root,'manifest.json');
 fs.mkdirSync(repo);fs.mkdirSync(path.join(root,'screenshots'));
 for(const item of files)fs.writeFileSync(path.join(root,item.path),bytes);
 const state={repo,plan,verify:{ok:true,id,check_results:[]},observations:[]};
 const store=rows=>{
  fs.writeFileSync(file,JSON.stringify({verification_id:id,reviewer:'claude',sanitized:true,files:rows}));
  return hash(fs.readFileSync(file));
 };
 const options={};
 const read=approval=>approvedEvidence(file,approval,state,'claude',options,{});
 return {root,store,read,options,state};
}
test('Two captures with identical bytes retain separate frame IDs, labels and coordinates without local text',t=>{
 const {store,read,options,state}=fixture(t);
 const proof=read(store(files));
 assert.equal(proof.frames[0].sha256,proof.frames[1].sha256);
 assert.deepEqual(proof.frames.map(f=>f.id),['frame-1','frame-2']);
 assert.deepEqual(evidenceSummary(state,'claude','model',proof,true).external.frames,proof.frames);
 const req=claude.command({options,prompt:'ok',schema:{}});
 assert.match(req.stdin,/frame-1 P2 adopted transition 1x1 AC3 AC4/);
 assert.match(req.stdin,/frame-2 P2 current transition 1x1 AC3 AC4/);
 assert.doesNotMatch(req.stdin+JSON.stringify(proof),/hidden-/);
});
test('Automatic staging retains independently captured identical files',t=>{
 const {state,root}=fixture(t);
 state.observations=files.map(item=>({type:'visual',ac:'AC3',by:'lead',sanitized:true,
  decision:'confirmed',verification_id:id,sha256:item.sha256,file:path.join(root,item.path)}));
 const dir=path.join(root,'stage');fs.mkdirSync(dir);
 const staged=JSON.parse(fs.readFileSync(stageVisual(state,'claude',dir)));
 assert.equal(staged.files.length,2);
 assert.notEqual(staged.files[0].path,staged.files[1].path);
});

test('Approval binds ordering, file inventory, dimensions, AC, role, scene and bytes',t=>{
 const {root,store,read}=fixture(t);
 const approval=store(files);
 assert.throws(()=>read(),/APPROVAL_REQUIRED/);
 for(const patch of [{role:'current'},{scene:'arbitrary user input'},{pair:0},{ac:'AC9'},{viewport:[2,1]},{note:'hidden'}]){
  const changed=store([{...files[0],...patch},files[1]]);
  assert.throws(()=>read(approval),/APPROVAL_MISMATCH/);
  assert.throws(()=>read(changed),/PAIR/);
 }
 const reversed=store([...files].reverse());
 assert.throws(()=>read(reversed),/PAIR_ORDER/);
 store([...files,{path:'screenshots/hidden-3.png',sha256:hash(bytes)}]);
 assert.throws(()=>read(approval),/APPROVAL_MISMATCH/);
 store(files);
 fs.appendFileSync(path.join(root,files[1].path),'x');
 assert.throws(()=>read(approval),/EVIDENCE_CHANGED/);
});
test('Only requested pairs may be supplemented, preserving the original current frame',()=>{
 const frames=files.map(({path,...f})=>f);
 const report={verification_id:id,verdict:'decision',blocking_criteria:['AC3: PAIR_EVIDENCE_REQUIRED P2','AC4: PAIR_EVIDENCE_REQUIRED P2'],review_evidence:{frames}};
 const request=pairRequest(report,plan),evidence={frames,file_count:2,metrics:[]};
 checkSupplement(report,request,evidence);
 for(const patch of [{pair:3},{scene:'menu'},{sha256:hash('other')}]){
  assert.throws(()=>checkSupplement(report,request,{...evidence,frames:frames.map(f=>({...f,...patch}))}),/PAIR/);
 }
 assert.throws(()=>checkSupplement(report,request,{...evidence,metrics:[{}]}),/PAIR_IMAGES_ONLY/);
 assert.throws(()=>checkSupplement(report,request,{...evidence,frames:[{...frames[0],role:'reference'},frames[1]]}),/OUTSIDE_REQUEST/);
});
test('Condotta M4.4h legacy missing originals remain blocked, and human approval cannot clear a mixed defect, redo or unresolved major',()=>{
 const blockers=['AC3: 승인된 C안 원본 픽셀이 제공되지 않아 전환 화면과의 대조를 확인할 수 없습니다.',
  'AC4: 채택된 C안과 전환 안내의 유지 여부도 같은 원본 확인이 필요합니다.'];
 const state={task_id:'one',plan,verify:{ok:true,id,check_results:[]}};
 const report={verification_id:id,verdict:'decision',blocking_criteria:blockers,findings:[],confirmations:{AC3:{by:'user',status:'confirmed',note:'yes'}}};
 const result=extra=>decision(state,{current:true,review:{...report,...extra},records:[{verification_id:id,ac:'AC4',type:'human',by:'user',decision:'confirmed',observation:'yes'}]});
 assert.equal(result({}).status,'BLOCKED');
 for(const extra of [{blocking_criteria:[...blockers,'AC3: crash']},{verdict:'redo'},
  {blocking_criteria:[blockers[0]+' crash',blockers[1]]},{verification_id:'other'},{findings:[{id:'F1',severity:'major'}]}])
  assert.equal(result(extra).status,'FAILED');
});