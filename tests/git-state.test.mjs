import test from 'node:test';
import assert from 'node:assert/strict';
import {worktreeStatus,checkoutInfo} from '../scripts/lib/git-state.mjs';
import {classifyChanges} from '../scripts/lib/change-report.mjs';
import {verificationIdentity} from '../scripts/task.mjs';
import {contractHash} from '../scripts/lib/execution.mjs';

const head='a'.repeat(40);
const status=(entries=[],branch='main',oid=head)=>[
 '# branch.oid '+oid,'# branch.head '+branch,'# branch.upstream origin/main',
 '# branch.ab +? -?',...entries,''
].join('\0');

test('Git snapshots read branch, HEAD and untracked paths in one operation, including unusual filenames',()=>{
 const files=['한 글.txt','two\nlines',' # heading'];
 const calls=[];
 const result=worktreeStatus('.',(_,args)=>{
  calls.push(args);
  return status(files.map(name=>'? '+name));
 });
 assert.deepEqual(calls,[['status','--porcelain=v2','--branch','--no-ahead-behind','--no-renames','-uall','-z']]);
 assert.deepEqual(result,{head,branch:'refs/heads/main',tracked:false,untracked:files,dirty:true});
 const detached=worktreeStatus('.',()=>status([],'(detached)','b'.repeat(64)));
 assert.equal(detached.branch,null);
 assert.equal(detached.dirty,false);
 assert.throws(()=>worktreeStatus('.',()=>status([],'main','(initial)')),/INVALID_WORKTREE_STATUS/);
 assert.throws(()=>worktreeStatus('.',()=>''),/INVALID_WORKTREE_STATUS/);
});

test('Git snapshots keep committed changes, staging and pre-existing paths bound to the original verification',()=>{
 const base='b'.repeat(40);
 const files={'deleted.txt':null,'prior.txt':null,'untracked.txt':null};
 const state={head:base,verify:{base},contract:{plan_sha256:'plan'},dirty_before:{'prior.txt':'old'},plan:{criteria_files:[]}};
 for(const [oid,tracked] of [[head,[]],[base,['1 D. N... 100644 000000 000000 '+head+' '+'0'.repeat(40)+' deleted.txt']]]){
  const calls=[];
  const id=verificationIdentity('nonexistent-fixture',state,(_,args)=>{
   calls.push(args);
   if(args[0]==='status')return status([...tracked,'? untracked.txt'],'main',oid);
   assert.deepEqual(args,['diff','--name-only','--no-renames','-z',base,'--']);
   return 'deleted.txt\0';
  });
  assert.equal(id,contractHash({head:oid,base,plan:'plan',files,criteria:{}}));
  assert.deepEqual(calls.map(c=>c[0]),['status','diff']);
 }
 let probes=0;
 verificationIdentity('nonexistent-fixture',state,()=>{probes++;return status([],'main',base);});
 assert.equal(probes,1);
 classifyChanges('.',[],{git:()=>assert.fail('an empty change set does not need a tree listing')});
});

test('Checkout identity is read together, including linked worktree metadata',()=>{
 let calls=0;
 const result=checkoutInfo('.',(_,args)=>{
  calls++;
  assert.deepEqual(args,['rev-parse','--show-toplevel','--absolute-git-dir','--git-common-dir','HEAD']);
  return ['/a game','/project/.git/worktrees/a game','/project/.git',head,''].join('\r\n');
 });
 assert.equal(calls,1);
 assert.deepEqual(result,{top:'/a game',gitDir:'/project/.git/worktrees/a game',common:'/project/.git',head});
 assert.throws(()=>checkoutInfo('.',()=>'/project\n'),/INVALID_CHECKOUT/);
});
