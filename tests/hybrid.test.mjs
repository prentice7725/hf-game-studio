import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {executionPlan,decision,normalizeEvidence,planContract} from '../scripts/lib/execution.mjs';
import {hybridDispatch,criticalPaths} from '../scripts/lib/hybrid.mjs';
import {reviewAttempt} from '../scripts/lib/review-cycle.mjs';

function fixture(t){
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-hybrid-'));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 fs.mkdirSync(path.join(repo,'design'));
 const task={kind:'code',objective:'버튼 간격 수정',scope:{paths:['hud.js']},success_criteria:['AC1: align']};
 const route=(changes={},extra={})=>executionPlan({...task,...changes,execution:{version:1,mode:'HYBRID',...extra}},repo);
 return {repo,task,route};
}

test('HYBRID distinguishes direct, delegated and reviewed work with stable contracts',t=>{
 const {route,task}=fixture(t);
 const light=route(),feature=route({change_profile:'FEATURE'});
 assert.deepEqual([light.hybrid.tier,light.hybrid.implementation,light.review,light.additional_model_calls],['FAST','lead','self',0]);
 assert.equal(hybridDispatch({execution:light}).delegate,undefined);
 assert.equal(feature.hybrid.implementation,'subagent');
 assert.equal(feature.review,'self');
 assert.notEqual(planContract({execution:feature}),planContract({execution:light}));
 for(const patch of [{objective:'저장 데이터 이전'},{change_profile:'ARCHITECTURE'},{difficulty:'hard'},
  {scope:{paths:['src/saveGame.ts']}},{kind:'economy-data'},{allow_out_of_scope:['package.json']}]){
  const p=route(patch,{review:'self'});
  assert.equal(p.hybrid.tier,'STUDIO');
  assert.equal(p.review,'cross_family');
  assert.equal(p.budget.calls,2);
 }
 assert.equal(route({objective:'M1 최종 검증'}).budget.calls,3);
 assert.equal(route({},{risk:'release',budget:{calls:1}}).budget.calls,1);
 assert.ok(criticalPaths(['src/SaveManager.ts']));
 const changed=decision({plan:{execution:light},verify:{ok:false,errors:['HYBRID_RISK_CHANGED: src/SaveManager.ts']}},{current:true});
 assert.equal(changed.status,'BLOCKED');
 assert.equal(changed.next,'HYBRID_RISK_CHANGED');
 assert.equal(route({kind:'art-edit',difficulty:'hard'}).hybrid.implementation,'lead');
 assert.equal(hybridDispatch({execution:feature,scope:task.scope.paths}).delegate.action,'spawn_agent');
});

test('HYBRID honors project policy, experiment cards and explicit budget ceilings',t=>{
 const {repo,route,task}=fixture(t);
 fs.writeFileSync(path.join(repo,'experiment.json'),'{}');
 assert.equal(route({},{experiment:'experiment.json'}).mode,'EXPERIMENT');
 assert.equal(route({},{experiment:'experiment.json'}).hybrid.tier,'EXPERIMENT');
 assert.throws(()=>route({},{risk:'low'}),/INVALID_HYBRID_RISK/);
 assert.throws(()=>route({},{risk:'high',budget:{calls:0}}),/BUDGET/);
 assert.throws(()=>route({team:{}}),/TEAM_CONFLICT/);
 fs.writeFileSync(path.join(repo,'design/execution.json'),'{"minimum_review":"cross_family"}');
 assert.equal(route().review,'cross_family');
 assert.equal(route({},{experiment:'experiment.json'}).review,'cross_family');
 assert.throws(()=>executionPlan({...task,execution:{version:1}},repo),/REVIEW_POLICY_REQUIRED/);
});

test('HYBRID cannot substitute self review for delegation or reuse old evidence',t=>{
 const {route,repo}=fixture(t),plan={execution:route({change_profile:'FEATURE'})};
 const state={plan,verify:{id:'v2',ok:true}};
 const record={type:'delegation',by:'lead',observation:'checked',integration:'merged'};
 assert.throws(()=>normalizeEvidence(record,plan,repo),/DELEGATION/);
 const note=normalizeEvidence({...record,agent_id:'a'},plan,repo);
 const finish=id=>decision(state,{current:true,records:[{...note,verification_id:id},{type:'self_review',verification_id:'v2'}]});
 assert.equal(finish('v1').done,false);
 assert.equal(finish('v2').done,true);
 assert.throws(()=>reviewAttempt(state,repo,{},assert.fail),/SELF_REVIEW_REQUIRED/);
});

test('HYBRID standalone external calls stop at approved budget',t=>{
 const {route,repo}=fixture(t);
 const state={task_id:'budget',budget_epoch:'start',plan:{execution:route({},{risk:'high',budget:{calls:1}})}};
 const call=()=>reviewAttempt(state,repo,{},dispatch=>{dispatch();});
 call();
 assert.throws(call,/BUDGET_EXHAUSTED/);
});
