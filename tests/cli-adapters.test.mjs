// codex, agy, claude 어댑터의 명령 인자와 응답 해석 테스트. 실제 CLI는 부르지 않는다.
import test from 'node:test';
import assert from 'node:assert/strict';
import {probe} from '../scripts/lib/cli.mjs';
import {createHash} from 'node:crypto';
import * as codex from '../scripts/lib/adapters/codex.mjs';
import * as agy from '../scripts/lib/adapters/agy.mjs';
import * as claude from '../scripts/lib/adapters/claude.mjs';

const cli={executable:'x',prefix_args:[],supports:{'--ephemeral':true,'--print-timeout':true,'--new-project':true}};
const schema={type:'object',properties:{summary:{type:'string'},tags:{type:'array',items:{type:'object',properties:{a:{type:'string'},b:{type:'string'}},required:['a']}}},required:['summary']};
const arg=(args,flag)=>args[args.indexOf(flag)+1];

test('codex: 읽기 전용 샌드박스, 기본 모델 Sol, 프롬프트는 stdin, 스키마는 모든 키 필수',()=>{
 const r=codex.command({repo:'/r',prompt:'P',schema,cli,dir:'/d'});
 assert.equal(arg(r.args,'--sandbox'),'read-only');
 assert.equal(arg(r.args,'--model'),codex.DEFAULT_MODEL);
 assert.ok(r.args.includes('--ephemeral')&&r.args.includes('features.hooks=false'));
 assert.equal(r.args.at(-1),'-');
 assert.equal(r.stdin,'P');
 const sent=JSON.parse(r.files[0].content);
 assert.deepEqual(sent.required,['summary','tags']);
 assert.deepEqual(sent.properties.tags.items.required,['a','b']);
 assert.throws(()=>codex.command({repo:'/r',prompt:'P',schema,cli,dir:'/d',options:{reasoning_effort:'max'}}),/reasoning_effort/);
});

test('codex: JSONL에서 최종 메시지를 꺼내고 샌드박스 실패는 원인과 함께 실패',()=>{
 const ok=[{type:'thread.started',thread_id:'t1'},{type:'item.completed',item:{type:'agent_message',text:'{"summary":"s"}'}},{type:'turn.completed',usage:{input_tokens:1,output_tokens:2}}].map(JSON.stringify).join('\n');
 assert.deepEqual(codex.parse(ok).result,{summary:'s'});
 assert.equal(codex.parse(ok).session_id,'t1');
 const box=[{type:'item.completed',item:{type:'command_execution',exit_code:1,aggregated_output:'windows sandbox failed: CreateProcessAsUserW failed: 5'}},{type:'item.completed',item:{type:'agent_message',text:'{}'}},{type:'turn.completed'}].map(JSON.stringify).join('\n');
 assert.throws(()=>codex.parse(box),/CODEX_WINDOWS_SANDBOX/);
 assert.throws(()=>codex.parse(JSON.stringify({type:'turn.failed',error:{message:'quota'}})),/턴 실패.*quota/);
 assert.throws(()=>codex.parse(JSON.stringify({type:'thread.started',thread_id:'t'})),/끝나지 않았/);
 assert.match(codex.diagnose('','CreateProcessAsUserW failed: 1312'),/MSIX/);
 assert.equal(codex.diagnose('','CreateProcessAsUserW failed: 2'),null);
});

test('codex: Windows 샌드박스 모드는 운영자 환경변수로만',()=>{
 assert.deepEqual(codex.windowsSandboxArgs({}),[]);
 assert.deepEqual(codex.windowsSandboxArgs({[codex.WINDOWS_SANDBOX_ENV]:'unelevated'}),['-c','windows.sandbox="unelevated"']);
 assert.deepEqual(codex.windowsSandboxArgs({[codex.WINDOWS_SANDBOX_ENV]:'mxc'}),['-c','windows.sandbox="mxc"']);
 assert.throws(()=>codex.windowsSandboxArgs({[codex.WINDOWS_SANDBOX_ENV]:'off'}),/elevated/);
});

test('agy: 모델 기본값은 gemini-4-argon-high, 강도는 모델 ID 접미사로',()=>{
 assert.deepEqual(agy.selectModel(),{model:'gemini-4-argon-high',effort_flag:null});
 assert.deepEqual(agy.selectModel({model:'gemini-4-argon-low'}),{model:'gemini-4-argon-low',effort_flag:null});
 assert.deepEqual(agy.selectModel({model:'gemini-4-argon',reasoning_effort:'medium'}),{model:'gemini-4-argon-medium',effort_flag:null});
 assert.deepEqual(agy.selectModel({model:'gemini-4-neon-xhigh'}),{model:'gemini-4-neon-xhigh',effort_flag:null});
 assert.deepEqual(agy.selectModel({model:'gemini-4-neon',reasoning_effort:'xhigh'}),{model:'gemini-4-neon-xhigh',effort_flag:null});
 assert.deepEqual(agy.selectModel({model:'gemini-4-hydrogen',reasoning_effort:'xhigh'}),{model:'gemini-4-hydrogen-xhigh',effort_flag:null});
 assert.deepEqual(agy.selectModel({model:'claude-opus-5-5',reasoning_effort:'max'}),{model:'claude-opus-5-5',effort_flag:'max'});
 assert.throws(()=>agy.selectModel({model:'gemini-4-argon-low',reasoning_effort:'high'}),/고정/);
 assert.throws(()=>agy.selectModel({model:'gemini-4-argon',reasoning_effort:'xhigh'}),/강도/);
 assert.throws(()=>agy.selectModel({model:'gemini-4-argon',reasoning_effort:'max'}),/강도/);
});

test('agy: 목록에 없는 모델은 실행 전에 막는다(조용히 기본 모델로 도는 것 방지)',()=>{
 const spawn=out=>()=>({status:0,stdout:out});
 assert.equal(agy.checkModel(cli,'gemini-4-argon-high',{spawn:spawn('gemini-4-argon-high\tGemini 4 Argon (High)\n'),env:{}}).status,'listed');
 assert.equal(agy.checkModel(cli,'gemini-4-argon-high',{spawn:spawn('Gemini 4 Argon High\n'),env:{}}).status,'listed');
 assert.throws(()=>agy.checkModel(cli,'gemini-9',{spawn:spawn('gemini-4-argon-high\n'),env:{}}),/MODEL_UNLISTED/);
 assert.equal(agy.checkModel(cli,'gemini-9',{spawn:()=>({status:1}),env:{}}).status,'unverified');
 assert.equal(agy.checkModel(cli,'gemini-9',{spawn:spawn(''),env:{[agy.ALLOW_UNLISTED_ENV]:'1'}}).status,'skipped');
});

test('agy: plan 모드·샌드박스·새 프로젝트, 프롬프트는 -p 마지막',()=>{
 const r=agy.command({repo:'/r',prompt:'P',schema,cli,dir:'/d',options:{timeout_ms:600000}});
 assert.equal(arg(r.args,'--mode'),'plan');
 assert.equal(arg(r.args,'--model'),'gemini-4-argon-high');
 assert.equal(arg(r.args,'--print-timeout'),'570s');
 assert.ok(r.args.includes('--sandbox')&&r.args.includes('--new-project'));
 assert.deepEqual(r.args.slice(-2),['-p','P']);
});

test('agy: 검증된 버전의 장문 요청은 임시 파일과 해시를 사용한다',()=>{
 const prompt='긴 검토 자료'.repeat(30000),version='test-version';
 const request={repo:'/r',prompt,schema,cli:{...cli,version},dir:'/d',options:{payloadMode:'temp-dir',verifiedVersion:version}};
 const result=agy.command(request);
 assert.ok(result.args.at(-1).length<1000);
 assert.equal(result.args.filter(a=>a==='--add-dir').length,2);
 assert.equal(JSON.parse(result.files[1].content).prompt,prompt);
 const manifest=JSON.parse(result.files[2].content);
 assert.equal(manifest.sha256,createHash('sha256').update(result.files[1].content).digest('hex'));
 assert.equal(manifest.bytes,Buffer.byteLength(result.files[1].content));
 assert.throws(()=>agy.command({...request,options:{...request.options,verifiedVersion:'other'}}),/AGY_BUNDLE_UNVERIFIED/);
});
test('agy: structured_output 또는 응답 텍스트의 JSON, 로그아웃 진단',()=>{
 assert.deepEqual(agy.parse(JSON.stringify({conversation_id:'c',structured_output:{a:1}})).result,{a:1});
 assert.deepEqual(agy.parse(JSON.stringify({conversation_id:'c',response:'done {"a":2}'})).result,{a:2});
 assert.throws(()=>agy.parse(JSON.stringify({status:'error'})),/실행 상태/);
 assert.match(agy.diagnose('','Error: not signed in'),/AGY_NOT_SIGNED_IN/);
});

test('codex: 설정의 서버는 enabled=false, 플러그인 서버는 꺼진 가짜로 덮고, 끈 뒤 다시 확인한다',()=>{
 const config='[mcp_servers.asset_pipeline]\ncommand="x"\n[mcp_servers."godot-ai"]\ncommand="y"\n[mcp_servers.asset_pipeline.env]\n';
 assert.deepEqual([...codex.configServerNames(config)],['asset_pipeline','godot-ai']);
 const all=JSON.stringify([{name:'asset_pipeline',enabled:true},{name:'godot-ai',enabled:true},{name:'cua_repl',enabled:true},{name:'off',enabled:false}]);
 const calls=[];
 const spawn=(exe,args)=>{calls.push(args);return {status:0,stdout:args.includes('-c')?JSON.stringify([{name:'asset_pipeline',enabled:false}]):all};};
 const args=codex.mcpOffArgs(cli,{spawn,env:{},readConfig:()=>config});
 assert.deepEqual(args,['-c','mcp_servers.asset_pipeline.enabled=false','-c','mcp_servers.godot-ai.enabled=false','-c','mcp_servers.cua_repl={command="hfgs-disabled",enabled=false}']);
 assert.equal(calls.length,2,'끈 뒤 목록을 다시 받는다');
 const r=codex.command({repo:'/r',prompt:'P',schema,cli:{...cli,mcp_off_args:args},dir:'/d'});
 assert.ok(r.args.includes('mcp_servers.cua_repl={command="hfgs-disabled",enabled=false}'));
 // 끈 뒤에도 켜진 서버가 남거나, 목록을 못 얻거나, -c로 쓸 수 없는 이름이면 막는다.
 assert.throws(()=>codex.mcpOffArgs(cli,{spawn:()=>({status:0,stdout:all}),env:{},readConfig:()=>config}),/끄지 못함: asset_pipeline, godot-ai, cua_repl/);
 assert.throws(()=>codex.mcpOffArgs(cli,{spawn:()=>({status:1,stdout:'',stderr:'invalid transport'}),env:{},readConfig:()=>''}),/mcp list --json 실패\(invalid transport\)/);
 assert.throws(()=>codex.mcpOffArgs(cli,{spawn:()=>({status:0,stdout:JSON.stringify([{name:'a.b',enabled:true}])}),env:{},readConfig:()=>''}),/끌 수 없음/);
 assert.deepEqual(codex.mcpOffArgs(cli,{spawn:()=>{throw Error('불리면 안 됨');},env:{[codex.ALLOW_MCP_ENV]:'1'}}),[]);
});

test('codex: MCP 목록 조회가 시간 초과면 제한 시간을 알리고 실행을 막는다',()=>{
 const timedOut={status:null,signal:'SIGTERM',stdout:'',stderr:'',error:Object.assign(Error('spawnSync codex ETIMEDOUT'),{code:'ETIMEDOUT'})};
 const expected=/CLI_UNAVAILABLE: codex mcp list --json 실패\(시간 초과: 제한 90초\)\. MCP 서버를 끌 수 없어 실행하지 않음/;
 const timeouts=[];
 assert.throws(()=>codex.mcpOffArgs(cli,{spawn:(exe,args,opts)=>{timeouts.push(opts.timeout);return timedOut;},env:{},readConfig:()=>''}),expected);
 assert.deepEqual(timeouts,[90000]);
 const configured=[];
 assert.throws(()=>codex.mcpOffArgs(cli,{env:{HFGS_PROBE_TIMEOUT_SECONDS:'45'},readConfig:()=>'',
  spawn:(exe,args,opts)=>{
   configured.push(opts.timeout);
   return configured.length===1?{status:0,stdout:'[{"name":"plugin","enabled":true}]'}:timedOut;
  }}),/시간 초과: 제한 45초/);
 assert.deepEqual(configured,[45000,45000]);
 assert.throws(()=>codex.mcpOffArgs(cli,{env:{HFGS_PROBE_TIMEOUT_SECONDS:'61'}}),/INVALID_PROBE_TIMEOUT/);
 // 목록이 다 찍힌 뒤 시간 초과로 죽었어도, 끈 뒤 재확인에서 시간 초과가 나도 막는다.
 assert.throws(()=>codex.mcpOffArgs(cli,{spawn:()=>({...timedOut,stdout:'[]'}),env:{},readConfig:()=>''}),expected);
 const on=JSON.stringify([{name:'cua_repl',enabled:true}]);
 assert.throws(()=>codex.mcpOffArgs(cli,{spawn:(exe,args)=>args.includes('-c')?timedOut:{status:0,stdout:on},env:{},readConfig:()=>''}),expected);
});

test('codex: 성공한 명령의 출력에 샌드박스 오류 문구가 있어도 실패로 보지 않는다',()=>{
 const ev=exit=>[{type:'item.completed',item:{type:'command_execution',exit_code:exit,aggregated_output:'// (CreateProcessAsUserW failed: 5 등) 주석'}},{type:'item.completed',item:{type:'agent_message',text:'{"summary":"s"}'}},{type:'turn.completed'}].map(JSON.stringify).join('\n');
 assert.deepEqual(codex.parse(ev(0)).result,{summary:'s'});
 assert.throws(()=>codex.parse(ev(1)),/CODEX_WINDOWS_SANDBOX/);
});

test('agy: 켜진 MCP 서버 이름을 표에서 읽는다',()=>{
 const out='NAME             TYPE   STATUS   COMMAND/URL\nasset_pipeline   stdio  enabled  c:/x.exe\nold   http  disabled  http://x\n';
 assert.deepEqual(agy.enabledMcpServers(cli,{spawn:()=>({status:0,stdout:out})}),['asset_pipeline']);
 for(const failure of [{status:1,stderr:'sensitive'},{status:null,error:{code:'ETIMEDOUT'}},{status:0,stdout:''},
  {status:0,stdout:'unexpected output'},{status:0,stdout:out+'other http unknown url'}]){
  for(const strict of [false,true])assert.throws(()=>agy.enabledMcpServers(cli,{strict,spawn:()=>failure}),
   e=>e.message.includes(strict?'AGY_DELEGATION_UNVERIFIED':'AGY_MCP_UNVERIFIED')&&!e.message.includes('sensitive'));
 }
 assert.deepEqual(agy.enabledMcpServers(cli,{strict:true,spawn:()=>({status:0,stdout:'No MCP servers configured.\r\n'})}),[]);
 assert.throws(()=>agy.enabledMcpServers(cli,{spawn:()=>{throw Error('sensitive');}}),/AGY_MCP_UNVERIFIED/);
 assert.deepEqual(agy.enabledMcpServers(cli,{strict:true,spawn:()=>({status:0,stdout:out.split('\n')[0]+'\n'})}),[]);
});

test('claude: CLI가 알려 준 비용이 있을 때만 cost_usd를 남긴다',()=>{
 const c={type:'result',subtype:'success',is_error:false,session_id:'s1',structured_output:{summary:'s'},usage:{input_tokens:1}};
 assert.equal(claude.parse(JSON.stringify({...c,total_cost_usd:0.0421}),{session:'s1'}).cost_usd,0.0421);
 assert.equal('cost_usd' in claude.parse(JSON.stringify(c),{session:'s1'}),false);
 assert.equal('cost_usd' in claude.parse(JSON.stringify({...c,total_cost_usd:'0.04'}),{session:'s1'}),false);
});

test('Codex 셸 실패를 제출 성공으로 오인하지 않고 복구한 명령은 인정한다',()=>{
 const command=exit_code=>JSON.stringify({type:'item.completed',item:{type:'command_execution',exit_code}});
 const done=[{type:'item.completed',item:{type:'agent_message',text:'{}'}},{type:'turn.completed'}].map(JSON.stringify);
 assert.throws(()=>codex.parse([command(1),...done].join('\n')),/CODEX_SHELL_UNVERIFIED/);
 assert.deepEqual(codex.parse([command(1),command(0),...done].join('\n')).result,{});
});

test('버전 조회 시간 초과만 한 번 복구한다',()=>{
 const seen=[];
 const spawn=(_,args)=>{
  seen.push(args.at(-1));
  return seen.length===1||args.at(-1)==='--help'?{error:{code:'ETIMEDOUT'}}:{stdout:'version'};
 };
 assert.throws(()=>probe('Node',process.execPath,[],[],{spawn}),/시간 초과/);
 assert.deepEqual(seen,['--version','--version','--help']);
});
