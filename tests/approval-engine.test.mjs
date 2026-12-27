import test from 'node:test';
import assert from 'node:assert/strict';
import {decision,executionPlan} from '../scripts/lib/execution.mjs';
import {pairRequest} from '../scripts/lib/review-pairs.mjs';
import {evidenceSummary} from '../scripts/lib/review-evidence.mjs';
import {authorities} from '../scripts/lib/approval-engine.mjs';
import {REVIEW_SCHEMA} from '../scripts/consult.mjs';
import {validate} from '../tools/validate-data.mjs';

const item=(category,criterion='AC4',pair=0)=>({criterion,category,pair,description:'설명은 상태를 바꾸지 않는다.'});
const confirmed={status:'confirmed',by:'user',note:'approved',verification_id:'current'};
function fixture(){
 const plan={success_criteria:['AC1: code','AC4: user'],acceptance_map:{AC1:['check']},
  execution:{review:'cross_family',evidence:{AC4:['human']}}};
 const state={plan,verify:{id:'current',ok:true},observations:[]};
 const report={verdict:'decision',verification_id:'current',summary:'ok',confidence:'high',findings:[],
  blocking_criteria:[item('HUMAN_CONFIRMATION')],confirmations:{AC4:confirmed}};
 const check=(changes={})=>decision(state,{current:true,records:state.observations,review:{...report,...changes}});
 return {state,report,check};
}
test('M19 structured contract preserves Condotta M3.7.1a user-only completion with no findings',()=>{
 const {state,report,check}=fixture();
 const {verification_id,confirmations,...response}=report;
 assert.deepEqual(validate(REVIEW_SCHEMA,response),[]);
 assert.ok(validate(REVIEW_SCHEMA,{...response,blocking_criteria:['AC4']}).length);
 assert.equal(authorities(state.plan)[0].checks,true);
 assert.equal(check().status,'DONE');
 state.verify.check_results=[{exit_code:1}];
 assert.equal(check().status,'FAILED');
 state.verify.check_results=[];
 assert.equal(check({review_format:2,blocking_criteria:['AC4: HUMAN_CONFIRMATION_REQUIRED']}).status,'FAILED');
 assert.equal(check({confirmations:{}}).status,'PENDING');
 assert.equal(check({confirmations:{AC4:{...confirmed,verification_id:'old'}}}).status,'PENDING');
 assert.equal(check({confirmations:{AC4:{...confirmed,status:'rejected'}}}).status,'FAILED');
 assert.equal(evidenceSummary(state,null,null,null,false,false,{review:report}).ready,true);
 assert.equal(check({blocking_criteria:['AC4: 사용자 확인 필요']}).status,'DONE');
 assert.equal(check({blocking_criteria:['AC4: 사용자 확인 필요. 결함 있음']}).status,'FAILED');
 for(const changes of [{verdict:'redo'},{verdict:'pass'},{verification_id:'old'},
  {findings:[{id:'F1',severity:'major'}]},{blocking_criteria:[]},
  {blocking_criteria:[item('HUMAN_CONFIRMATION','AC1')]},{blocking_criteria:[item('IDENTITY_CHECK')]},
  {blocking_criteria:[item('HUMAN_CONFIRMATION'),item('TECHNICAL_DEFECT')]},
  {blocking_criteria:[{...item('HUMAN_CONFIRMATION'),technical_defect:true}]},
  {blocking_criteria:[item('HUMAN_CONFIRMATION'),'AC4']}]){
  assert.equal(check(changes).status,'FAILED',JSON.stringify(changes));
 }
 for(const kind of ['UNKNOWN','ADVISORY','EVIDENCE_MISSING'])
  assert.equal(check({blocking_criteria:[item(kind)]}).status,'BLOCKED');
});
test('M19 Condotta M4.4h routes only requested, mapped pairs to supplements',()=>{
 const {state,report,check}=fixture();
 const blockers=[item('EVIDENCE_MISSING','AC4',2)];
 const review_evidence={frames:[{role:'current',ac:['AC4'],pair:2}]};
 const extra={blocking_criteria:blockers,review_evidence};
 assert.equal(check(extra).next,'PAIR_EVIDENCE_REQUIRED');
 assert.deepEqual(pairRequest({...report,...extra},state.plan).needs,[{ac:'AC4',pair:2}]);
 assert.equal(check({blocking_criteria:blockers}).next,'REVIEW_EVIDENCE_MISSING');
 assert.equal(check({...extra,blocking_criteria:[...blockers,item('TECHNICAL_DEFECT')]}).status,'FAILED');
 assert.equal(check({...extra,blocking_criteria:[...blockers,item('UNKNOWN')]}).status,'BLOCKED');
});
test('M19 reusable approval requires human authority and explicit screen context',()=>{
 const {state:{plan}}=fixture();
 const target={kind:'screen',files:['screen.png'],scope:'battle',context:['layout.js']};
 const build=t=>executionPlan({...plan,execution:{...plan.execution,version:1,approvals:{AC4:t}}},process.cwd());
 assert.equal(build(target).approvals.AC4.kind,'screen');
 for(const bad of [{context:[]},{files:['../external']},{files:['C:/external']},{files:[]},{scope:''},{transfer:true}])
  assert.throws(()=>build({...target,...bad}),/INVALID_APPROVAL_TARGET/);
 plan.execution.evidence.AC4=['visual'];
 assert.throws(()=>build(target),/INVALID_APPROVAL_TARGET/);
});
