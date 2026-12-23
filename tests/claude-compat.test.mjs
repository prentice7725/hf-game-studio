import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {hostModel,assertDirector,assertLocalDirector,familyOf} from '../scripts/lib/host.mjs';
import {start,verify} from '../scripts/task.mjs';
import {serverCommand} from '../scripts/assets.mjs';
import {sessions} from '../scripts/sessions.mjs';
import {campaign} from '../scripts/persistent.mjs';

function fixture(t){
 const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'claude-studio-')));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const repo=path.join(home,'game'),root=path.join(home,'.claude');
 const id='10000000-0000-4000-8000-000000000001';
 const env={CLAUDECODE:'1',CLAUDE_CODE_SESSION_ID:id,CLAUDE_CONFIG_DIR:root,HFGS_HOME:path.join(home,'state')};
 const file=path.join(root,'projects','game',id+'.jsonl');
 fs.mkdirSync(path.dirname(file),{recursive:true});fs.mkdirSync(repo);
 const turn=(model,fields={})=>JSON.stringify({type:'assistant',sessionId:id,message:{role:'assistant',model},...fields})+'\n';
 return {env,home,repo,file,turn,id};
}

test('Claude main transcript uses the current assistant only and checks an explicit override',t=>{
 const {env,file,turn}=fixture(t);
 const detect=extra=>hostModel('claude',{...env,...extra});
 assert.equal(detect(),undefined);
 assert.equal(detect({HFGS_HOST_MODEL:'claude-opus-5-6'}),'claude-opus-5-6');
 fs.writeFileSync(file,turn('claude-opus-5-6'));
 assert.equal(detect(),'claude-opus-5-6');
 fs.appendFileSync(file,turn('claude-sonnet-5-6')+turn('claude-opus-5-6',{isSidechain:true})+
  JSON.stringify({type:'user',message:{model:'claude-opus-5-6',text:'x'.repeat(300000)}})+'\n');
 assert.equal(detect(),'claude-sonnet-5-6');
 assert.throws(()=>detect({HFGS_HOST_MODEL:'claude-opus-5-6'}),/DIRECTOR_CHANGED/);
 fs.appendFileSync(file,turn('claude-opus-5-6',{sessionId:'other'}));
 assert.equal(detect(),undefined);
 fs.writeFileSync(file,turn('claude-opus-5-6')+'{"type":');
 assert.equal(detect(),undefined);
 assert.equal(detect({CLAUDE_CODE_SESSION_ID:'../other'}),undefined);
 const copy=path.join(path.dirname(file),'..','copy');
 fs.mkdirSync(copy);fs.copyFileSync(file,path.join(copy,path.basename(file)));
 assert.throws(()=>detect(),/AMBIGUOUS_CLAUDE_SESSION/);
});

test('provider wrappers preserve family, strict lead tiers and exact local allowlists',()=>{
 for(const id of ['claude-opus-5-6[1m]','us.anthropic.claude-opus-5-6-v1:0','global.anthropic.claude-opus-5-6-v1','claude-opus-5-6@20260101']){
  assert.equal(assertDirector(id,'claude').base,'claude-opus-5-6');
  assert.equal(familyOf(null,id),'anthropic');
  assert.throws(()=>assertDirector(id,'codex'),/LEAD_HOST_MISMATCH/);
  assert.throws(()=>assertLocalDirector(id,'claude',{HFGS_DIRECTOR_ALLOWLIST:'claude-opus-5-6'}),/DIRECTOR_NOT_ALLOWED/);
 }
 for(const id of ['claude-sonnet-5-6[1m]','us.anthropic.claude-sonnet-4-6-v1:0','x.claude-opus-5-6','claude-opus-5-6[2m]','claude-opus-5-6-v1:0-x']){
  assert.throws(()=>assertDirector(id,'claude'),/LEAD_MODEL_BELOW_MINIMUM/);
 }
});

test('real Git start and verify use session metadata and keep Codex-only gates',async t=>{
 const {repo,env,turn,file}=fixture(t);
 const git=(...args)=>execFileSync('git',['-C',repo,...args],{stdio:'pipe'});
 git('init','-q');git('-c','user.name=t','-c','user.email=t@example.invalid','commit','--allow-empty','-qm','base');
 const cmd=['node','-e',"process.exit(require('fs').existsSync('item.txt')?0:1)"];
 const input={task_id:'item',kind:'code',objective:'item',scope:{paths:['item.txt']},success_criteria:['AC1: item'],
  acceptance_commands:[cmd],acceptance_map:{AC1:[cmd]}};
 const high={...input,task_id:'risk',execution:{version:1,mode:'HYBRID',risk:'high',budget:{calls:1}}};
 const opts={repo,env};
 assert.throws(()=>start(input,opts),/LEAD_MODEL_BELOW_MINIMUM/);
 assert.throws(()=>start(high,opts),/REVIEW_AUTHOR_UNVERIFIED/);
 fs.writeFileSync(file,turn('us.anthropic.claude-opus-5-6-v1:0'));
 assert.equal(start(input,opts).state.host,'claude');
 assert.equal(start(high,opts).plan.execution.review,'cross_family');
 fs.writeFileSync(path.join(repo,'item.txt'),'item');
 assert.equal(verify(input,opts).ok,true);
 fs.appendFileSync(file,turn('claude-sonnet-5-6'));
 assert.throws(()=>verify(input,opts),/LEAD_MODEL_BELOW_MINIMUM/);
 assert.throws(()=>campaign('absent',opts),/CODEX_PERSISTENT_REQUIRED/);
 await assert.rejects(sessions(['status'],opts),/CODEX_PERSISTENT_REQUIRED/);
});

test('Claude MCP resolves only the matching project, with approval and pinned shared configuration',t=>{
 const {home,repo}=fixture(t);
 const env={CLAUDECODE:'1'},opts={env,repo,home};
 const entry=command=>({asset_pipeline:{command,args:['serve']}});
 const local={mcpServers:entry('local')};
 const file=path.join(home,'.claude.json'),shared=path.join(repo,'.mcp.json');
 const save=()=>fs.writeFileSync(file,JSON.stringify({projects:{[repo]:local,[home]:{mcpServers:entry('other')}},mcpServers:entry('user')}));
 save();
 const get=()=>serverCommand(opts).command;
 assert.equal(get(),'local');
 assert.equal(serverCommand(opts).cwd,fs.realpathSync.native(repo));
 delete local.mcpServers;save();assert.equal(get(),'user');
 const bytes=JSON.stringify({mcpServers:entry('project'),enabledMcpjsonServers:['asset_pipeline']});
 fs.writeFileSync(shared,bytes);
 assert.throws(get,/APPROVAL_REQUIRED/);
 local.enabledMcpjsonServers=['asset_pipeline'];save();
 assert.throws(get,/HASH_APPROVAL_REQUIRED/);
 env.HFGS_CLAUDE_MCP_SHA256=createHash('sha256').update(bytes).digest('hex');
 assert.equal(get(),'project');
 assert.equal(serverCommand(opts).cwd,fs.realpathSync.native(repo));
 local.disabledMcpjsonServers=['asset_pipeline'];save();
 assert.throws(get,/DISABLED/);
 delete local.disabledMcpjsonServers;save();
 fs.appendFileSync(shared,' ');
 assert.throws(get,/HASH_APPROVAL_REQUIRED/);
 local.mcpServers=entry('local');save();assert.equal(get(),'local');
 local.disabledMcpServers=['asset_pipeline'];save();
 assert.throws(get,/DISABLED/);
});
