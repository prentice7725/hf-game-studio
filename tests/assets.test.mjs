// 애셋 스크립트 테스트. asset-pipeline MCP 서버를 흉내 내는 stdio JSON-RPC 서버를 띄워 brief → route → generate → inspect 흐름,
// 후보 저장과 규격 검사, 사용자 승인 뒤 pick까지 본다. 실제 asset-pipeline은 부르지 않는다.
import {assetBatch,listAssetRuns} from '../scripts/lib/asset-runs.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {serverCommand,parseJsonc,parseCodexMcpToml,McpClient,generate,pick,target,briefArgs,prepareBrief,status,comparisonSheet,noteFile,PENDING} from '../scripts/assets.mjs';
import {pickProof,receiptCurrent} from '../scripts/lib/asset-receipt.mjs';
import {crc32,deflateSync} from 'node:zlib';
import {decodePng} from '../tools/check-assets.mjs';
import {createHash} from 'node:crypto';
import {start,verify,STUDIO_ROOT} from '../scripts/task.mjs';

const example=name=>JSON.parse(fs.readFileSync(path.join(STUDIO_ROOT,'examples','tasks',name)));

// Real PNG scanlines for both checks and thumbnail rendering.
export function png(width,height,colorType=6,pixel=0){
 const raw=Buffer.alloc((1+width*(colorType===6?4:3))*height);raw[1]=pixel;
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(width,0);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=colorType;
 const chunk=(type,data)=>{const len=Buffer.alloc(4);len.writeUInt32BE(data.length);const body=Buffer.concat([Buffer.from(type),data]);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(body));return Buffer.concat([len,body,crc]);};
 return Buffer.concat([Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
export function wav(seconds,channels=2,rate=44100){
 const byteRate=rate*channels*2,data=Buffer.alloc(Math.round(seconds*byteRate));
 const fmt=Buffer.alloc(16);fmt.writeUInt16LE(1,0);fmt.writeUInt16LE(channels,2);fmt.writeUInt32LE(rate,4);fmt.writeUInt32LE(byteRate,8);fmt.writeUInt16LE(channels*2,12);fmt.writeUInt16LE(16,14);
 const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
 return Buffer.concat([Buffer.from('RIFF'),u32(36+data.length),Buffer.from('WAVEfmt '),u32(16),fmt,Buffer.from('data'),u32(data.length),data]);
}

// 가짜 MCP 서버. 동작은 환경변수로 정한다: FAKE_DIR(출력·호출 기록), FAKE_ROUTE=BLOCKED, FAKE_RUN=FAILED|BLOCKED, FAKE_PENDING=N(끝나기 전 inspect 횟수), FAKE_EXT=.png|.wav
const FAKE=`
import {createHash} from "node:crypto";
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
const project_id='merc-guild';
const dir=process.env.FAKE_DIR,calls=path.join(dir,'calls.jsonl'),runs={};
const saved=path.join(dir,'server-runs.json');
if(process.env.FAKE_PERSIST&&fs.existsSync(saved))Object.assign(runs,JSON.parse(fs.readFileSync(saved)));
const log=(name,args)=>fs.appendFileSync(calls,JSON.stringify({name,args})+'\\n');
const reply=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');
const tool=(id,value,isError=false)=>reply(id,{content:[{type:'text',text:typeof value==='string'?value:JSON.stringify(value)}],...(isError?{isError:true}:{structuredContent:value})});
readline.createInterface({input:process.stdin}).on('line',line=>{
 const msg=JSON.parse(line);
 if(msg.method==='initialize'){
  fs.appendFileSync(path.join(dir,'sessions.txt'),String(process.pid)+'\\n');
  return reply(msg.id,{protocolVersion:'2025-06-18',capabilities:{tools:{}},serverInfo:{name:'fake',version:'0'}});
 }
 if(msg.id===undefined)return;
 if(msg.method!=='tools/call')return reply(msg.id,{});
 const {name,arguments:args}=msg.params;log(name,args);
 if(name==='asset_build_brief'){
  if(!args.request_text)return tool(msg.id,'request_text must not be empty',true);
  return tool(msg.id,{status:'BRIEF_READY',brief:{asset_id:args.asset_id,output_class:args.requested_output_type,prompt:args.request_text,project_id:args.project_id,workflow_preferences:{},
   ...(args.duration_seconds?{audio:{duration_seconds:args.duration_seconds}}:{}),...(args.reference_image?{source:{references:[args.reference_image]}}:{})},review_items:['identity']});
 }
 if(name==='asset_route'){
  if(process.env.FAKE_ROUTE==='BLOCKED')return tool(msg.id,{status:'BLOCKED',selected_workflow:null,missing_requirements:['ComfyUI is not reachable']});
  return tool(msg.id,{status:'ROUTED',selected_workflow:args.brief.workflow_preferences?.id??'anima_base',selected_pipeline:args.brief.output_class,
   ...(process.env.FAKE_EXPERIMENTAL?{workflow_status:'EXPERIMENTAL'}:{}),
   ...(process.env.FAKE_REFERENCE_CAP?{max_reference_images:Number(process.env.FAKE_REFERENCE_CAP)}:{})});
 }
 if(name==='asset_generate'){
  if(process.env.FAKE_RUN==='BLOCKED')return tool(msg.id,{status:'BLOCKED',run_id:null,outputs:[],review_items:['missing provider']});
  const run_id=String(Object.keys(runs).length+1).padStart(32,'0');
  runs[run_id]={left:Number(process.env.FAKE_PENDING??1),seed:args.seed};
  if(process.env.FAKE_PERSIST)fs.writeFileSync(saved,JSON.stringify(runs));
  return tool(msg.id,{run_id,status:'RUNNING',workflow_id:args.brief.workflow_preferences?.id??'anima_base',outputs:[],review_items:[]});
 }
 if(name==='asset_inspect_run'){
  const run=runs[args.run_id];
  if(!run)return tool(msg.id,'Unknown run_id',true);
  const pending=run.left-->0;
  if(process.env.FAKE_PERSIST)fs.writeFileSync(saved,JSON.stringify(runs));
  if(pending)return tool(msg.id,{project_id,run_id:args.run_id,status:run.left%2?'STARTING':'RUNNING',outputs:[]});
  const ext=process.env.FAKE_EXT??'.png',out=path.join(dir,args.run_id+ext),other=path.join(dir,args.run_id+'.flac');
  fs.copyFileSync(path.join(dir,'sample'+ext),out);fs.writeFileSync(other,'x');
  if(process.env.FAKE_RAW){fs.mkdirSync(path.join(dir,'010_generation'),{recursive:true});fs.writeFileSync(path.join(dir,'010_generation','gen_00001_.png'),'raw-'+args.run_id);}
  if(process.env.FAKE_RUN==='FAILED')return tool(msg.id,{project_id,run_id:args.run_id,status:'FAILED',engine_status:'FAILED',outputs:[out],error:'Pixel Gate FAILED: 17951 colors',qa:[{step:'pixel_gate',status:'FAILED'}]});
  const audio=ext==='.wav';
  const engine_status=audio?'AUDIO_CANDIDATE_READY_REVIEW_REQUIRED':'CANDIDATE_READY_REVIEW_REQUIRED';
  const data=fs.readFileSync(out);
  const row={id:'delivery',role:audio?'AUDIO_WAV':'TRANSPARENT_DELIVERY',usage:'CANDIDATE',path:out,
   sha256:createHash('sha256').update(data).digest('hex'),bytes:data.length,bundle_id:null};
  const result_v1={version:1,execution:'COMPLETED',technical_qa:'PASS',engine_status,review:audio?'LISTENING_REQUIRED':'HUMAN_REQUIRED',
   next_actions:[audio?'REQUEST_LISTENING':'REQUEST_HUMAN_REVIEW'],game_ready:false,blocked_reason:null,dispatch:'CONFIRMED',artifacts:[row]};
  return tool(msg.id,{project_id,run_id:args.run_id,status:'REVIEW_REQUIRED',engine_status,result_v1,outputs:[other,out],
   review_items:[engine_status],qa:[],game_ready:false,manifest:path.join(dir,'run_manifest.json')});
 }
 tool(msg.id,'Unknown tool',true);
});
`;

function fake(t,{ext='.png',env={}}={}){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-fake-mcp-'));
 fs.writeFileSync(path.join(dir,'server.mjs'),FAKE);
 fs.writeFileSync(path.join(dir,'sample.png'),png(256,256));
 fs.writeFileSync(path.join(dir,'sample.wav'),wav(1.5));
 const server={command:process.execPath,args:[path.join(dir,'server.mjs')],env:{FAKE_DIR:dir,FAKE_EXT:ext,...env}};
 const calls=()=>fs.existsSync(path.join(dir,'calls.jsonl'))?fs.readFileSync(path.join(dir,'calls.jsonl'),'utf8').trim().split('\n').map(l=>JSON.parse(l)):[];
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 return {dir,server,calls};
}
// 설계 템플릿을 깐 게임 저장소 폴더와 임시 HFGS_HOME.
function repo(t){
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-assets-repo-'));
 fs.cpSync(path.join(STUDIO_ROOT,'templates','design'),path.join(dir,'design'),{recursive:true});
 fs.mkdirSync(path.join(dir,'design','refs'));
 fs.writeFileSync(path.join(dir,'design','refs','merc.png'),png(256,256));
 const env={...process.env,HFGS_HOME:fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-assets-home-'))};
 t.after(()=>{fs.rmSync(dir,{recursive:true,force:true});fs.rmSync(env.HFGS_HOME,{recursive:true,force:true});});
 return {dir,env};
}
async function withClient(server,fn){
 const client=new McpClient(server);
 await client.start();
 try{return await fn(client);}finally{client.close();}
}
const quick={intervalMs:1,sleep:()=>Promise.resolve()};

test('serverCommand: HFGS_ASSET_MCP 최우선, 없으면 현재 호스트 우선으로 Antigravity·Claude·Codex 설정 탐색',t=>{
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-home-'));
 t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
 const cfgDir=path.join(home,'.gemini','config');
 const globalMcp=path.join(cfgDir,'mcp_config.json');
 const pluginsDir=path.join(cfgDir,'plugins');
 fs.mkdirSync(pluginsDir,{recursive:true});

 // 3개 호스트 모두 없으면 통합 안내 오류
 assert.throws(()=>serverCommand({env:{},home}),/\.gemini[\\/]config[\\/]mcp_config\.json.*\.claude\.json.*\.codex[\\/]config\.toml.*asset_pipeline가 없음/);

 // 1) Claude 단독 설정 (~/.claude.json) 탐색
 const claudeFile=path.join(home,'.claude.json');
 fs.writeFileSync(claudeFile,JSON.stringify({mcpServers:{asset_pipeline:{type:'stdio',command:'from-claude',args:['c1'],env:{C:'1'}}}}));
 assert.equal(serverCommand({env:{},home}).command,'from-claude');

 // 2) Codex 단독 설정 (CODEX_HOME/config.toml) 및 리터럴/다중줄/환경변수 파싱
 const codexHome=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-codex-'));
 t.after(()=>fs.rmSync(codexHome,{recursive:true,force:true}));
 fs.writeFileSync(path.join(codexHome,'config.toml'),`
[mcp_servers."asset-pipeline"]
command = 'C:\\tools\\assetpipe.exe' # 주석
args = [
  "--config",
  'C:\\cfg\\adapter.yaml',
]
[mcp_servers."asset-pipeline".env]
TOKEN = "abc"
`);
 assert.equal(serverCommand({env:{HFGS_HOST:'codex',CODEX_HOME:codexHome},home}).command,'C:\\tools\\assetpipe.exe');
 assert.deepEqual(serverCommand({env:{CODEX_HOME:codexHome},home,host:'codex'}).args,['--config','C:\\cfg\\adapter.yaml']);
 assert.deepEqual(serverCommand({env:{CODEX_HOME:codexHome},home,host:'codex'}).env,{TOKEN:'abc'});

 // 3) Antigravity 플러그인 탐색: JSONC + config.json 디렉터리 키 enabled 덮어쓰기
 const disabledByManifest=path.join(pluginsDir,'plugin-off');
 fs.mkdirSync(disabledByManifest);
 fs.writeFileSync(path.join(disabledByManifest,'plugin.json'),`{
  // 주석이고 문자열 안의 "https://example.com//x" 는 살린다
  "name": "other-name",
  "homepage": "https://example.com//docs",
  "disabled": true,
 }`);
 fs.writeFileSync(path.join(disabledByManifest,'mcp_config.json'),JSON.stringify({mcpServers:{asset_pipeline:{command:'from-plugin-off',args:['a']}}}));
 // 비활성 플러그인은 건너뛰고 Claude 설정이 반환된다.
 assert.equal(serverCommand({env:{},home}).command,'from-claude');

 // config.json에서 디렉터리 이름으로 enabled: true를 주면 plugin.json의 disabled: true를 덮어쓴다.
 fs.writeFileSync(path.join(cfgDir,'config.json'),JSON.stringify({plugins:{'plugin-off':{enabled:true}}}));
 const fromOff=serverCommand({env:{},home});
 assert.equal(fromOff.command,'from-plugin-off');
 assert.match(fromOff.source,/plugin-off[\\/]mcp_config\.json mcpServers\.asset_pipeline/);

 // 반대로 plugin.json은 활성이어도 config.json에서 enabled: false하면 건너뛴다.
 const enabledManifest=path.join(pluginsDir,'a-plugin-on');
 fs.mkdirSync(enabledManifest);
 fs.writeFileSync(path.join(enabledManifest,'plugin.json'),'{"name":"ap","disabled":false}');
 fs.writeFileSync(path.join(enabledManifest,'mcp_config.json'),JSON.stringify({mcpServers:{asset_pipeline:{command:'from-plugin-on',args:['b']}}}));
 fs.writeFileSync(path.join(cfgDir,'config.json'),JSON.stringify({plugins:{'a-plugin-on':{enabled:false},'plugin-off':{enabled:true}}}));
 assert.equal(serverCommand({env:{},home}).command,'from-plugin-off');

 // CLAUDECODE=1이면 Antigravity보다 Claude 설정이 우선한다.
 assert.equal(serverCommand({env:{CLAUDECODE:'1'},home}).command,'from-claude');

 // 4) Antigravity 전역 mcp_config.json은 플러그인보다 우선한다.
 fs.writeFileSync(globalMcp,JSON.stringify({mcpServers:{asset_pipeline:{command:'from-global',args:['g']}}}));
 const fromGlobal=serverCommand({env:{},home});
 assert.equal(fromGlobal.command,'from-global');
 assert.match(fromGlobal.source,/mcp_config\.json mcpServers\.asset_pipeline/);

 // 5) HFGS_ASSET_MCP 최우선 및 유효성 검사
 assert.equal(serverCommand({env:{HFGS_ASSET_MCP:'{"command":"x","args":["--config","a.yaml"]}'},home}).args[1],'a.yaml');
 assert.throws(()=>serverCommand({env:{HFGS_ASSET_MCP:'{"command":"x","type":"http"}'},home}),/stdio 서버만/);
 assert.throws(()=>serverCommand({env:{HFGS_ASSET_MCP:'{"command":"x","serverUrl":"https://example.com"}'},home}),/stdio 서버만/);
 assert.throws(()=>serverCommand({env:{HFGS_ASSET_MCP:'nope'},home}),/JSON/);

 // parseJsonc·parseCodexMcpToml 직접 검사
 assert.deepEqual(parseJsonc('{"url":"https://a.b//c", /* comment */ "k": 1,}'),{url:'https://a.b//c',k:1});
 assert.equal(parseCodexMcpToml('[mcp_servers.asset_pipeline]\nenabled = false\ncommand = "x"\n').asset_pipeline.disabled,true);
});

test('McpClient: initialize 뒤 도구를 부르고 structuredContent를 받으며 isError는 예외로',async t=>{
 const {server}=fake(t);
 await withClient(server,async client=>{
  const r=await client.call('asset_build_brief',{request_text:'a sword',requested_output_type:'SFX',asset_id:'x',project_id:'p'});
  assert.equal(r.status,'BRIEF_READY');
  await assert.rejects(client.call('asset_build_brief',{request_text:''}),/asset_build_brief: request_text must not be empty/);
  await assert.rejects(client.call('asset_inspect_run',{run_id:'zz'}),/Unknown run_id/);
 });
});

test('McpClient: 서버를 띄우지 못하거나 서버가 죽으면 기다리는 요청이 모두 실패한다',async()=>{
 const bad=new McpClient({command:path.join(os.tmpdir(),'no-such-mcp-binary-hfgs'),args:[],env:{}});
 await assert.rejects(bad.start(),/MCP 서버를 띄우지 못함/);
 const dies=new McpClient({command:process.execPath,args:['-e','process.stderr.write("boom");process.exit(3)'],env:{}});
 await assert.rejects(dies.start(),/MCP 서버가 끝남\(3\): boom/);
});

test('target·briefArgs·prepareBrief: 매니페스트의 prompt가 brief가 되고 workflow_id·reference_image·duration이 전달된다',t=>{
 const {dir}=repo(t);
 const image=example('merc-portrait-pipeline.json'),sfx=example('sword-swing-sfx.json'),edit=example('merc-portrait-variant.json');
 const ti=target(image,{repo:dir});
 assert.equal(ti.assetId,'merc-ash');assert.equal(ti.ext,'.png');assert.equal(ti.sfx,false);
 const a=briefArgs(image,ti,{repo:dir});
 assert.equal(a.request_text,ti.spec.prompt);assert.equal(a.requested_output_type,'NONPIXEL_IMAGE');assert.equal(a.project_id,'merc-guild');
 assert.ok(!('duration_seconds' in a)&&!('workflow_id' in a)&&!('reference_image' in a));
 const ts=target(sfx,{repo:dir});
 assert.equal(briefArgs(sfx,ts,{repo:dir}).duration_seconds,1.5);
 const te=target(edit,{repo:dir}),ae=briefArgs(edit,te,{repo:dir});
 assert.equal(ae.workflow_id,edit.asset_pipeline.workflow_id);
 assert.equal(ae.reference_image,path.resolve(dir,edit.asset_pipeline.reference_image));
 const b=prepareBrief({workflow_preferences:{preset:'smoke'}},edit,{...te.spec,negative_prompt:'text, watermark'});
 assert.deepEqual(b.workflow_preferences,{preset:'smoke',id:edit.asset_pipeline.workflow_id});
 assert.equal(b.negative_prompt,'text, watermark');
 assert.deepEqual(prepareBrief({workflow_preferences:{}},image,ti.spec).workflow_preferences,{});
 // 매니페스트 규격 → brief constraints(asset-pipeline이 리사이즈·배경 제거·용량 검사에 쓴다). 기존 constraints 항목은 남긴다.
 const base={constraints:{resolution:null,transparency:null,palette:[],silhouette:null,style:null}};
 assert.deepEqual(prepareBrief(base,image,ti.spec).constraints,{resolution:[256,256],transparency:true,max_file_kb:512,palette:[],silhouette:null,style:null});
 assert.deepEqual(prepareBrief(base,image,{...ti.spec,alpha:false,max_kb:undefined}).constraints,{resolution:[256,256],transparency:false,palette:[],silhouette:null,style:null});
 assert.ok(!('constraints' in prepareBrief({},sfx,ts.spec)),'SFX에는 이미지 규격을 넣지 않는다');
 // PIXEL_STATIC은 생성 크기를 주지 않는다(128로 바로 그리면 노이즈). 알파·용량은 그대로 넘긴다.
 const pixel={...image,asset_pipeline:{...image.asset_pipeline,output_class:'PIXEL_STATIC'}};
 assert.deepEqual(prepareBrief(base,pixel,ti.spec).constraints,{resolution:null,transparency:true,max_file_kb:512,palette:[],silhouette:null,style:null});
 assert.equal(prepareBrief({constraints:{resolution:[128,128]}},pixel,ti.spec).constraints.resolution,null);
 pixel.asset_pipeline.workflow_id='krea2_pixel64';
 const native=prepareBrief({...base,workflow_preferences:{allow_experimental:true}},pixel,{...ti.spec,width:128,height:128});
 assert.deepEqual(native.constraints.resolution,[64,64]);
 assert.equal(native.workflow_preferences.allow_experimental,undefined);
});

test('target: prompt 없는 항목, 매니페스트에 없는 파일, 형식이 다른 output_class, 파일 둘은 거절',t=>{
 const {dir}=repo(t);
 const image=example('merc-portrait-pipeline.json'),manifest=path.join(dir,'design','asset-manifest.json');
 const m=JSON.parse(fs.readFileSync(manifest,'utf8'));
 assert.throws(()=>target({...image,scope:{paths:['assets/portraits/nope.png']}},{repo:dir}),/항목이 없음/);
 assert.throws(()=>target({...image,asset_pipeline:{...image.asset_pipeline,output_class:'SFX'}},{repo:dir}),/형식이 맞지 않음/);
 assert.throws(()=>target({...image,scope:{paths:['assets/portraits/merc-ash.png','assets/sfx/sword-swing.wav']}},{repo:dir}),/하나를 만든다/);
 fs.writeFileSync(manifest,JSON.stringify({assets:m.assets.map(({prompt,...rest})=>rest)}));
 assert.throws(()=>target(image,{repo:dir}),/prompt가 없음/);
});

test('generate: 후보 2개를 seed 순서대로 만들고, STARTING·RUNNING을 기다리며, 후보를 HFGS_HOME에 저장하고 규격을 검사한다',async t=>{
 const {dir,env}=repo(t),{server,calls}=fake(t,{env:{FAKE_PENDING:'3'}});
 const task=example('merc-portrait-pipeline.json'),logs=[];
 const {note,file}=await withClient(server,client=>generate(task,{repo:dir,client,candidates:2,seed:7,env,log:m=>logs.push(m),...quick}));
 assert.equal(file,noteFile(task.task_id,env));
 assert.equal(note.candidates.length,2);
 assert.deepEqual(note.candidates.map(c=>c.seed),[7,8]);
 assert.deepEqual(note.candidates.map(c=>c.status),['REVIEW_REQUIRED','REVIEW_REQUIRED']);
 assert.equal(note.candidates[0].engine_status,'CANDIDATE_READY_REVIEW_REQUIRED');
 assert.deepEqual(note.candidates[0].review_items,['CANDIDATE_READY_REVIEW_REQUIRED']);
 assert.equal(note.candidates[0].game_ready,false);
 for(const c of note.candidates){
  assert.ok(fs.existsSync(c.candidate),c.candidate);
  assert.ok(c.candidate.startsWith(path.join(env.HFGS_HOME,'assets',task.task_id)));
  assert.deepEqual(c.spec_errors,[]);
 }
 assert.ok(!fs.existsSync(path.join(dir,'assets')),'게임 저장소에는 쓰지 않는다');
 const seq=calls().map(c=>c.name);
 assert.deepEqual(seq.slice(0,3),['asset_build_brief','asset_route','asset_generate']);
 assert.equal(seq.filter(n=>n==='asset_inspect_run').length,8,'run마다 STARTING/RUNNING 3번 + 완료 1번');
 assert.deepEqual(calls().filter(c=>c.name==='asset_generate').map(c=>c.args.seed),[7,8]);
 const brief=calls().find(c=>c.name==='asset_route').args.brief;
 assert.equal(brief.prompt,JSON.parse(fs.readFileSync(path.join(dir,'design','asset-manifest.json'),'utf8')).assets[0].prompt);
 assert.match(logs.join('\n'),/경로: anima_base/);
 assert.match(logs.join('\n'),/후보 2: REVIEW_REQUIRED.*규격 OK/);
 await assert.rejects(generate(task,{repo:dir,client:{},env}),/재제출 금지/);
 assert.equal(calls().filter(c=>c.name==='asset_generate').length,2);
});

test('generate: SFX는 wav 변환본을 후보로 삼고 매니페스트의 길이·채널 규격을 검사한다',async t=>{
 const {dir,env}=repo(t),{server}=fake(t,{ext:'.wav'});
 const task=example('sword-swing-sfx.json');
 const {note}=await withClient(server,client=>generate(task,{repo:dir,client,env,...quick}));
 assert.match(note.candidates[0].candidate,/\.wav$/);
 assert.deepEqual(note.candidates[0].spec_errors,[]);
 // 규격이 틀린 결과는 저장하되 불일치를 적는다.
 const strict={...task,task_id:'strict'};
 const manifest=path.join(dir,'design','asset-manifest.json'),m=JSON.parse(fs.readFileSync(manifest,'utf8'));
 m.assets.find(a=>a.file===note.file).max_seconds=1;
 fs.writeFileSync(manifest,JSON.stringify(m));
 const {note:n2}=await withClient(server,client=>generate(strict,{repo:dir,client,env,...quick}));
 assert.match(n2.candidates[0].spec_errors.join(),/길이 1\.50초 > 1초/);
});

test('generate: 경로가 차단되면 생성 전에 멈추고, 생성이 차단·실패하면 재시도 없이 멈춘다',async t=>{
 const {dir,env}=repo(t),task=example('merc-portrait-pipeline.json');
 const blocked=fake(t,{env:{FAKE_ROUTE:'BLOCKED'}});
 await assert.rejects(withClient(blocked.server,client=>generate(task,{repo:dir,client,env,...quick})),/asset_route 차단\(BLOCKED\): ComfyUI is not reachable/);
 assert.ok(!blocked.calls().some(c=>c.name==='asset_generate'));
 const noRun=fake(t,{env:{FAKE_RUN:'BLOCKED'}});
 const r1=await withClient(noRun.server,client=>generate(task,{repo:dir,client,env,candidates:3,...quick}));
 assert.equal(r1.note.candidates.length,1);
 assert.equal(r1.note.candidates[0].status,'BLOCKED');
 assert.equal(r1.note.candidates[0].run_id,null);
 assert.match(r1.note.candidates[0].error,/missing provider/);
 const failed=fake(t,{env:{FAKE_RUN:'FAILED'}});
 const r2=await withClient(failed.server,client=>generate({...task,task_id:'other'},{repo:dir,client,env,candidates:3,...quick}));
 assert.equal(r2.note.candidates.length,1,'실패 뒤에는 다음 후보를 만들지 않는다');
 assert.equal(r2.note.candidates[0].status,'FAILED');
 assert.match(r2.note.candidates[0].error,/Pixel Gate/);
 assert.equal(r2.note.candidates[0].candidate,null);
 assert.equal(r2.note.candidates[0].diagnostics.length,1);
 assert.equal(failed.calls().filter(c=>c.name==='asset_generate').length,1);
});

test('generate: 시간 안에 끝나지 않으면 TIMEOUT으로 적고 멈춘다',async t=>{
 const {dir,env}=repo(t),{server}=fake(t,{env:{FAKE_PENDING:'1000'}});
 const task=example('merc-portrait-pipeline.json');
 const {note}=await withClient(server,client=>generate(task,{repo:dir,client,env,candidates:2,timeoutMs:0,...quick}));
 assert.equal(note.candidates.length,1);
 assert.equal(note.candidates[0].status,'TIMEOUT');
 assert.match(note.candidates[0].error,/계속 돌 수 있다/);
});

test('generate: 잘못된 작업 파일·옵션은 plan과 같은 기준으로 거절한다',async t=>{
 const {dir,env}=repo(t),{server,calls}=fake(t);
 const task=example('merc-portrait-pipeline.json');
 await withClient(server,async client=>{
  await assert.rejects(generate(task,{repo:dir,client,env,candidates:0}),/--candidates는 1~8/);
  await assert.rejects(generate(task,{repo:dir,client,env,seed:-1}),/--seed/);
  const {asset_pipeline,...without}=task;
  await assert.rejects(generate(without,{repo:dir,client,env}),/asset_pipeline이 필요함/);
  await assert.rejects(generate(example('merc-data.json'),{repo:dir,client,env}),/asset-pipeline 작업이 아님/);
 });
 assert.equal(calls().length,0);
});

test('PENDING은 task.mjs가 리드에게 기다리라고 하는 상태와 같다',()=>{
 assert.deepEqual(PENDING,['STARTING','RUNNING']);
});

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function harness(t,{audio=false,pixel=false,sharedHome}={}){
 const {dir,env}=repo(t);
 if(sharedHome)env.HFGS_HOME=sharedHome;
 const task=example(audio?'sword-swing-sfx.json':'merc-portrait-pipeline.json');
 if(pixel)Object.assign(task.asset_pipeline,{output_class:'PIXEL_STATIC',workflow_id:'krea2_pixel64'});
 if(pixel){
  const p=path.join(dir,task.assets_manifest),m=JSON.parse(fs.readFileSync(p));
  Object.assign(m.assets[0],{width:64,height:64});
  fs.writeFileSync(p,JSON.stringify(m));
 }
 const spec=target(task,{repo:dir}).spec,dest=path.join(dir,spec.file);
 const file=noteFile(task.task_id,env,dir);
 const id='a'.repeat(32),workflow_id=pixel?'krea2_pixel64':'regular',project_id=task.asset_pipeline.project_id;
 const output=path.join(env.HFGS_HOME,audio?'out.wav':'out.png');
 const bytes=audio?wav(1.5):pixel?png(64,64):png(256,256);
 fs.writeFileSync(output,bytes);
 const sha256=digest(bytes);
 const row={id:'one',role:audio?'AUDIO_WAV':'TRANSPARENT_DELIVERY',usage:'CANDIDATE',path:output,bytes:bytes.length,sha256,bundle_id:null};
 const engine_status=audio?'AUDIO_CANDIDATE_READY_REVIEW_REQUIRED':pixel?'EXPORT_READY_REVIEW_REQUIRED':'CANDIDATE_READY_REVIEW_REQUIRED';
 const answer={run_id:id,project_id,status:'REVIEW_REQUIRED',engine_status,workflow_id,outputs:[output],
  result_v1:{version:1,execution:'COMPLETED',review:audio?'LISTENING_REQUIRED':'HUMAN_REQUIRED',technical_qa:'PASS',
   dispatch:'CONFIRMED',engine_status,game_ready:false,blocked_reason:null,artifacts:[row],
   next_actions:[audio?'REQUEST_LISTENING':'REQUEST_HUMAN_REVIEW']}};
 const read=()=>JSON.parse(fs.readFileSync(file));
 const calls=[],hooks={};
 const client={async call(name,args){
  calls.push(name);
  if(name==='asset_build_brief')return {status:'BRIEF_READY',brief:{asset_id:args.asset_id,output_class:args.requested_output_type,
   workflow_preferences:{allow_experimental:true},project_id}};
  if(name==='asset_route'){
   assert.ok(!args.brief.workflow_preferences.allow_experimental);
   return {status:'ROUTED',selected_pipeline:task.asset_pipeline.output_class,selected_workflow:workflow_id,...hooks.route};
  }
  if(name==='asset_generate'){
   const note=read(),c=note.candidates.at(-1);
   assert.equal(note.project_id,project_id);
   assert.equal(note.file,spec.file);
   assert.equal(c.workflow_id,workflow_id);
   assert.equal(c.status,'UNKNOWN');
   assert.equal(c.seed,args.seed);
   assert.ok(c.intent_id);
   for(const key of ['spec_sha256','task_sha256','brief_sha256'])assert.match(note[key],/^[a-f0-9]{64}$/);
   return hooks.generate?hooks.generate():{status:'RUNNING',run_id:id};
  }
  assert.equal(name,'asset_inspect_run');
  assert.equal(args.run_id,id);
  assert.equal(read().candidates[0].run_id,id);
  return hooks.inspect?hooks.inspect():structuredClone(answer);
 }};
 const options={client,repo:dir,env,...quick};
 const run=overrides=>generate(task,{...options,...overrides});
 const choose=overrides=>pick(task,1,{...options,approved:true,sha256,...overrides});
 const check=(count=1)=>{
  assert.equal(calls.filter(n=>n==='asset_generate').length,count);
  assert.equal(fs.existsSync(dest),false);
 };
 return {run,choose,check,read,file,dest,task,options,hooks,answer,output,sha256,calls,id,dir,env};
}

test('자동 선택된 미지원 워크플로는 생성 전에 차단한다',async t=>{
 const h=harness(t);
 delete h.task.asset_pipeline.workflow_id;
 h.hooks.route={selected_workflow:'grok_imagine'};
 await assert.rejects(h.run({candidates:1}),/BLOCKED.*workflow_id/);
 h.check(0);
});

test('F2 실험 동의가 없는 강등 경로는 차단하며 일반 작업 재시도는 재제출하지 않는다',async t=>{
 const h=harness(t);
 h.task.asset_pipeline.workflow_id='regular';
 h.hooks.route={workflow_status:'EXPERIMENTAL'};
 await assert.rejects(h.run({candidates:3}),/BLOCKED/);
 h.check(0);
});

test('여러 작업이 MCP 세션을 공유하고 다중 참조·실험 동의·비교 시트를 기록한다',t=>{
 const {dir,env}=repo(t);
 const first=example('merc-portrait-variant.json'),second=example('merc-portrait-pipeline.json');
 const {reference_image,...pipeline}=first.asset_pipeline;
 const uniform='design/refs/uniform.png';
 fs.writeFileSync(path.join(dir,uniform),png(128,128));
 first.asset_pipeline={...pipeline,reference_images:[reference_image,uniform]};
 second.asset_pipeline={...second.asset_pipeline,workflow_id:'codex_imagegen'};
 const paths=[first,second].map((task,i)=>{
  const file=path.join(dir,`task${i}.json`);
  fs.writeFileSync(file,JSON.stringify(task));
  return file;
 });
 const run=(server,...extra)=>spawnSync(process.execPath,[
  path.join(STUDIO_ROOT,'scripts','assets.mjs'),'generate',...paths,'--repo',dir,'--interval','0','--json',...extra
 ],{encoding:'utf8',env:{...env,HFGS_ASSET_MCP:JSON.stringify(server)}});

 const legacy=fake(t,{env:{FAKE_PENDING:'0'}});
 const unsupported=run(legacy.server,'--allow-experimental');
 assert.equal(unsupported.status,1,unsupported.stderr);
 assert.match(unsupported.stderr,/max_reference_images/);
 assert.equal(legacy.calls().some(c=>c.name==='asset_generate'),false);

 const adapter=fake(t,{env:{FAKE_PENDING:'0',FAKE_EXPERIMENTAL:'1',FAKE_REFERENCE_CAP:'2'}});
 const declined=run(adapter.server);
 assert.equal(declined.status,1,declined.stderr);
 assert.equal(adapter.calls().some(c=>c.name==='asset_generate'),false);
 const result=run(adapter.server,'--allow-experimental');
 assert.equal(result.status,0,result.stderr);
 assert.equal(fs.readFileSync(path.join(adapter.dir,'sessions.txt'),'utf8').trim().split('\n').length,2);
 const [a,b]=JSON.parse(result.stdout);
 assert.deepEqual([a.candidates[0].run_id,b.candidates[0].run_id].map(id=>Number(id)),[1,2]);
 assert.equal(a.experimental_consent.source,'--allow-experimental');
 assert.equal(a.experimental_consent.workflow_id,pipeline.workflow_id);
 assert.equal(b.experimental_consent.workflow_id,second.asset_pipeline.workflow_id);
 assert.equal(a.reference_sha256.length,2);
 const submitted=adapter.calls().filter(c=>c.name==='asset_generate');
 assert.deepEqual(submitted[0].args.brief.source,{
  type:'REFERENCE_IMAGE',paths:[path.join(dir,reference_image)],references:[path.join(dir,uniform)]
 });
 assert.ok(submitted.every(c=>c.args.brief.workflow_preferences.allow_experimental===true));
 const sheet=fs.readFileSync(a.comparison_sheet,'utf8');
 assert.match(a.comparison_sheet,/\.md$/);
 assert.match(sheet,/!\[후보 비교\]/);
 const {width,rgba}=decodePng(fs.readFileSync(a.comparison_png));
 assert.equal(width,288*3);
 assert.equal(rgba[(width*16+16)*4],43);
 assert.equal(rgba[(width*16+32)*4],66);
 assert.ok(sheet.includes(uniform)&&sheet.includes(a.candidates[0].sha256));
 assert.equal(fs.existsSync(path.join(dir,a.file)),false);
});

test('F3 실패 원본, 구형 응답, 역할·QA·해시·검토 상태 이상은 진단만 허용한다',async t=>{
 for(const mutate of [
  r=>{r.status='FAILED';},r=>{delete r.result_v1;},
  (r,v)=>{v.review='TECHNICAL_REQUIRED';},(r,v)=>{v.technical_qa='UNKNOWN';},
  (r,v)=>{v.execution='BLOCKED';},(r,v)=>{v.blocked_reason={code:'HASH_MISMATCH'};},
  (r,v)=>{v.artifacts[0].role='IMAGE';},(r,v)=>{v.artifacts[0].usage='DIAGNOSTIC';},
  (r,v)=>{v.artifacts.push({...v.artifacts[0],id:'two'});},
  (r,v)=>{v.artifacts[0].sha256='0'.repeat(64);},r=>{r.project_id='other';}
 ]){
  const h=harness(t);
  mutate(h.answer,h.answer.result_v1);
  await h.run({candidates:3});
  assert.equal(h.read().candidates[0].candidate,null);
  await assert.rejects(h.choose());
  await assert.rejects(h.run(),/CONFLICT/);
  h.check();
 }
});

test('F4 타임아웃·연결 종료 후 status는 같은 id만 검사하고 새 요청을 보내지 않는다',async t=>{
 for(const timeout of [true,false]){
  const h=harness(t);
  h.hooks.inspect=()=>{throw Error('disconnected');};
  await h.run({candidates:3,timeoutMs:timeout?0:5000});
  assert.equal(h.read().candidates[0].status,timeout?'TIMEOUT':'UNKNOWN');
  delete h.hooks.inspect;
  const before=h.calls.length;
  await status(h.task,h.options);
  assert.deepEqual(h.calls.slice(before),['asset_inspect_run']);
  assert.equal(h.read().candidates[0].status,'REVIEW_REQUIRED');
  await assert.rejects(h.run(),/재제출/);
  h.check();
 }
});

test('F5 응답 유실 전 의도 기록, 동시 실행·다른 프로젝트·손상 노트 재사용 거절',async t=>{
 const h=harness(t);
 let release;
 const delay=new Promise(resolve=>{release=resolve;});
 let entered;
 const started=new Promise(resolve=>{entered=resolve;});
 h.hooks.generate=async()=>{entered();await delay;throw Error('response lost');};
 const running=h.run({seed:123,candidates:3});
 await started;
 try{await assert.rejects(h.run(),/동시 실행/);}finally{release();}
 await running;
 const c=h.read().candidates[0];
 assert.equal(c.status,'UNKNOWN');assert.equal(c.seed,123);assert.equal(c.run_id,null);
 assert.match(c.error,/수동 대조/);
 const before=h.calls.length;
 await status(h.task,h.options);
 await assert.rejects(h.run(),/재제출/);
 const other=structuredClone(h.task);
 other.asset_pipeline.project_id='other';
 const original=fs.readFileSync(h.file);
 for(const op of [generate,status])await assert.rejects(op(other,h.options),/CONFLICT/);
 assert.deepEqual(fs.readFileSync(h.file),original);
 fs.writeFileSync(h.file,'{');
 await assert.rejects(h.run(),/노트 읽기 실패/);
 assert.equal(fs.readFileSync(h.file,'utf8'),'{');
 assert.equal(h.calls.length,before);
 h.check();
});

test('F5 중단 상태는 어떤 경우에도 다음 후보를 제출하지 않는다',async t=>{
 for(const status of ['FAILED','BLOCKED','UNAVAILABLE','TIMEOUT','UNKNOWN','NEW_STATE']){
  const h=harness(t);
  h.answer.status=status;
  await h.run({candidates:4});
  await assert.rejects(h.choose());
  h.check();
 }
});

test('pick: 사용자 확인과 정확한 해시, 저장본과 같은 실행의 최신 검증이 모두 필요하다',async t=>{
 for(const audio of [false,true]){
  const h=harness(t,{audio});
  await h.run();
  await assert.rejects(h.choose({approved:false}),/--approved/);
  await assert.rejects(h.choose({sha256:undefined}),/--sha256/);
  await assert.rejects(h.choose({sha256:'bad'}),/--sha256/);
  h.check();
  const picked=await pick(h.task,h.id,{...h.options,approved:true,sha256:h.sha256});
  assert.equal(picked.dest,h.dest);
  assert.equal(digest(fs.readFileSync(h.dest)),h.sha256);
  assert.equal(h.read().picked.game_ready,false);
  assert.equal(h.read().picked.review,audio?'listening':'visual');
  await assert.rejects(h.choose(),/이미 반입/);
 }
});

test('pick: Windows에서 하드링크 실패 후 새 파일만 반입한다',{skip:process.platform!=='win32'},async t=>{
 const supported=harness(t),occupied=harness(t);
 await supported.run();
 await occupied.run();
 const originalLink=fs.linkSync;
 t.mock.method(fs,'linkSync',(source,dest)=>{
  if(![supported.dest,occupied.dest].includes(dest))return originalLink(source,dest);
  if(dest===occupied.dest)fs.writeFileSync(dest,'concurrent file',{flag:'wx'});
  throw Object.assign(Error('hard links unsupported'),{code:'EISDIR'});
 });
 const result=await supported.choose();
 assert.equal(digest(fs.readFileSync(result.dest)),supported.sha256);
 assert.equal(supported.read().picked.sha256,supported.sha256);
 await assert.rejects(occupied.choose());
 assert.equal(fs.readFileSync(occupied.dest,'utf8'),'concurrent file');
 assert.equal(occupied.read().picked,undefined);
 for(const {dest} of [supported,occupied])
  assert.deepEqual(fs.readdirSync(path.dirname(dest)),[path.basename(dest)]);
});

test('pick: 생성 후 변경된 해시, 증거, 규격, 경로와 변환 파일을 거절한다',async t=>{
 for(const change of ['candidate','source','fresh','saved','spec','from','destination','link']){
  const h=harness(t);
  await h.run();
  const note=h.read(),args={};
  if(change==='candidate')fs.appendFileSync(note.candidates[0].candidate,'tamper');
  if(change==='source')fs.appendFileSync(h.output,'tamper');
  if(change==='fresh')h.answer.result_v1.technical_qa='FAIL';
  if(change==='saved'){
   note.candidates[0].result_v1.artifacts[0].usage='REVIEW_ONLY';
   fs.writeFileSync(h.file,JSON.stringify(note));
  }
  if(change==='spec'){
   const p=path.join(h.dir,h.task.assets_manifest),m=JSON.parse(fs.readFileSync(p));
   m.assets[0].width=128;fs.writeFileSync(p,JSON.stringify(m));
  }
  if(change==='destination'){
   fs.mkdirSync(path.dirname(h.dest),{recursive:true});fs.writeFileSync(h.dest,'existing');
  }
  if(change==='link')fs.symlinkSync(h.env.HFGS_HOME,path.join(h.dir,'assets'),'junction');
  if(change==='from'){
   args.from=path.join(h.env.HFGS_HOME,'external.png');
   args.conversion=args.from+'.json';
   fs.writeFileSync(args.from,png(128,128));
   fs.writeFileSync(args.conversion,JSON.stringify({operation:'nearest-downscale',run_id:h.id,input_sha256:h.sha256,
    output_sha256:'0'.repeat(64),approved_by_user:true,reviewed_by:'tester'}));
  }
  await assert.rejects(h.choose(args));
  if(change==='destination')assert.equal(fs.readFileSync(h.dest,'utf8'),'existing');
  else h.check();
 }
});

test('Pixel64: 마스터만 승인되거나 투명 승인 해시가 없으면 반입하지 않는다',async t=>{
 const h=harness(t,{pixel:true});
 h.answer.result_v1.review='APPROVED_FOR_SCOPE';
 h.answer.result_v1.next_actions=['CHECK_TARGET_IMPORT'];
 h.answer.result_v1.artifacts[0].usage='APPROVED_FOR_SCOPE';
 await h.run({candidates:2});
 await assert.rejects(h.choose());
 h.check();
});

test('Pixel64: 기술 검토 후 같은 ID로 마스터와 투명 승인 근거를 다시 검사한다',async t=>{
 for(const corrupt of [true,false]){
  const h=harness(t,{pixel:true}),v=h.answer.result_v1;
  v.review='RESOLUTION_REQUIRED';
  await h.run({candidates:3});
  h.check();
  await assert.rejects(h.choose());
  const record=path.join(h.env.HFGS_HOME,'approval_record.json');
  const master=path.join(h.env.HFGS_HOME,'opaque.png');
  fs.writeFileSync(master,png(64,64,2));
  const approval={approved_export:master,approved_export_sha256:digest(fs.readFileSync(master)),reviewed_by:'tester',
   approved_at:'2026-12-12T00:00:00Z',status:'APPROVED_STATIC_MASTER',delivery:{transparent:h.output,transparent_sha256:h.sha256}};
  fs.writeFileSync(record,JSON.stringify(approval));
  h.answer.manifest=path.join(h.env.HFGS_HOME,'run_manifest.json');
  h.answer.static_approval={...approval,record,valid:true,transparent:h.output};
  v.review='APPROVED_FOR_SCOPE';v.next_actions=['CHECK_TARGET_IMPORT'];
  v.artifacts[0].usage='APPROVED_FOR_SCOPE';
  await status(h.task,h.options);
  assert.ok(h.read().candidates[0].eligible);
  h.check();
  if(corrupt){
   approval.delivery.transparent_sha256='0'.repeat(64);
   fs.writeFileSync(record,JSON.stringify(approval));
   await assert.rejects(h.choose(),/투명 승인/);
   h.check();
  }else{
   await h.choose();
   assert.equal(h.read().picked.pixel_approval.master_sha256,approval.approved_export_sha256);
   assert.equal(digest(fs.readFileSync(h.dest)),h.sha256);
  }
 }
});

test('pick --from: 원본과 변환본을 지정해 사용자가 승인한 축소만 허용한다',async t=>{
 const h=harness(t);
 const p=path.join(h.dir,h.task.assets_manifest),m=JSON.parse(fs.readFileSync(p));
 Object.assign(m.assets[0],{width:128,height:128});
 fs.writeFileSync(p,JSON.stringify(m));
 await h.run({candidates:2});
 await assert.rejects(h.choose(),/규격/);
 const from=path.join(h.env.HFGS_HOME,'small.png'),conversion=from+'.json';
 fs.writeFileSync(from,png(128,128));
 const proof={operation:'nearest-downscale',run_id:h.id,input_sha256:h.sha256,output_sha256:digest(fs.readFileSync(from)),
  approved_by_user:true,reviewed_by:'tester'};
 await assert.rejects(h.choose({from}));
 for(const wrong of [{approved_by_user:false},{operation:'paint'},{input_sha256:'0'.repeat(64)},{output_sha256:'f'.repeat(64)}]){
  fs.writeFileSync(conversion,JSON.stringify({...proof,...wrong}));
  await assert.rejects(h.choose({from,conversion}));
  h.check();
 }
 fs.writeFileSync(from,png(128,128,6,255));
 fs.writeFileSync(conversion,JSON.stringify({...proof,output_sha256:digest(fs.readFileSync(from))}));
 await assert.rejects(h.choose({from,conversion}),/ASSET_PICK_PIXEL_MISMATCH/);
 fs.writeFileSync(from,png(128,128));
 fs.writeFileSync(conversion,JSON.stringify(proof));
 await h.choose({from,conversion});
 assert.equal(digest(fs.readFileSync(h.dest)),proof.output_sha256);
 assert.equal(h.read().picked.conversion.input_sha256,h.sha256);
});

test('task_id가 같아도 대상이 바뀌면 생성·상태·반입을 전부 차단한다',async t=>{
 const h=harness(t);
 await h.run();
 const p=path.join(h.dir,h.task.assets_manifest),m=JSON.parse(fs.readFileSync(p));
 const next='assets/new.png';
 m.assets.push({...m.assets[0],file:next});fs.writeFileSync(p,JSON.stringify(m));
 h.task.scope.paths=[next];
 const before=fs.readFileSync(h.file);
 for(const op of [h.run,()=>status(h.task,h.options),h.choose])await assert.rejects(op(),/CONFLICT/);
 assert.deepEqual(fs.readFileSync(h.file),before);
 assert.equal(fs.existsSync(path.join(h.dir,next)),false);
 h.check();
});

function adoptionAnswer(h,review,usage=review==='ADOPTED'?'ADOPTED':'CANDIDATE'){
 const v=h.answer.result_v1;
 Object.assign(v,{review,game_ready:review==='ADOPTED',next_actions:[{CANDIDATE:'DECIDE',ADOPTED:'USE',REJECTED:'FIX_INPUT'}[review]]});
 v.artifacts[0].usage=usage;
}

test('adoption: candidate preview, repeated inspection, explicit approval and exact adopted file',async t=>{
 for(const audio of [false,true]){
  const h=harness(t,{audio});
  adoptionAnswer(h,'CANDIDATE');
  await h.run();
  const candidate=h.read().candidates[0];
  assert.equal(candidate.status,'REVIEW_REQUIRED');
  assert.equal(candidate.previewable,true);
  assert.equal(candidate.eligible,false);
  assert.equal(digest(fs.readFileSync(candidate.candidate)),h.sha256);
  if(!audio){
   const sheet=await comparisonSheet(h.task,{repo:h.dir,env:h.env});
   assert.match(fs.readFileSync(sheet,'utf8'),new RegExp(h.sha256));
  }
  await assert.rejects(h.choose({approved:false}),/--approved/);
  await assert.rejects(h.choose({sha256:'bad'}),/--sha256/);
  await assert.rejects(h.choose(),/채택 대기/);
  h.check();
  assert.equal(h.read().candidates[0].previewable,true);
  const before=h.calls.length;
  await status(h.task,h.options);
  assert.deepEqual(h.calls.slice(before),['asset_inspect_run']);
  adoptionAnswer(h,'ADOPTED');
  await status(h.task,h.options);
  assert.equal(h.read().candidates[0].eligible,true);
  assert.equal(h.read().candidates[0].sha256,candidate.sha256);
  assert.equal(h.read().candidates[0].candidate,candidate.candidate);
  h.check();
  if(!audio)await assert.rejects(h.choose({from:'anything.png'}),/정확한 해시/);
  await h.choose();
  const note=h.read();
  assert.equal(pickProof(h.task,h.dir,h.env.HFGS_HOME).sha256,h.sha256);
  assert.equal(note.picked.pipeline_review,'ADOPTED');
  assert.equal(note.picked.pipeline_artifact_usage,'ADOPTED');
  assert.equal(note.candidates[0].result_v1.review,'ADOPTED');
  assert.equal(note.picked.sha256,h.sha256);
  assert.equal(digest(fs.readFileSync(h.dest)),h.sha256);
  assert.equal(h.calls.filter(n=>n==='asset_generate').length,1);
 }
});

test('adoption: a run-level adoption cannot authorize a different delivery artifact',async t=>{
 const h=harness(t);
 adoptionAnswer(h,'ADOPTED','CANDIDATE');
 const other=path.join(h.env.HFGS_HOME,'other.png'),bytes=png(128,128,2);
 fs.writeFileSync(other,bytes);
 h.answer.result_v1.artifacts.push({id:'other',role:'OPAQUE_MASTER',usage:'ADOPTED',path:other,bytes:bytes.length,sha256:digest(bytes),bundle_id:null});
 await h.run();
 assert.equal(h.read().candidates[0].previewable,true);
 assert.equal(h.read().candidates[0].eligible,false);
 await assert.rejects(h.choose(),/채택 대기/);
 h.check();
 adoptionAnswer(h,'ADOPTED');
 await h.choose();
 assert.equal(digest(fs.readFileSync(h.dest)),h.sha256);
 assert.equal(h.read().picked.artifact_id,'one');
});

test('adoption: recovered blocked note uses the saved run without regenerating; rejected and downgraded decisions cannot be imported',async t=>{
 const h=harness(t);
 adoptionAnswer(h,'CANDIDATE');
 await h.run();
 let note=h.read(),c=note.candidates[0];
 fs.unlinkSync(c.candidate);
 Object.assign(c,{status:'BLOCKED',candidate:null,eligible:false,previewable:false,error:'CONFLICT: 기술·시각·청취 검토 상태 오류'});
 for(const field of ['output','artifact_id','role','sha256','adoption_contract'])delete c[field];
 fs.writeFileSync(h.file,JSON.stringify(note));
 const before=h.calls.length;
 await status(h.task,h.options);
 assert.deepEqual(h.calls.slice(before),['asset_inspect_run']);
 assert.equal(h.read().candidates[0].previewable,true);
 adoptionAnswer(h,'ADOPTED');
 await status(h.task,h.options);
 adoptionAnswer(h,'REJECTED');
 await assert.rejects(h.choose(),/거절/);
 h.check();
 assert.equal(h.read().candidates[0].previewable,false);
 adoptionAnswer(h,'ADOPTED');
 await status(h.task,h.options);
 Object.assign(h.answer.result_v1,{review:'HUMAN_REQUIRED',game_ready:false,next_actions:['REQUEST_HUMAN_REVIEW']});
 h.answer.result_v1.artifacts[0].usage='CANDIDATE';
 await status(h.task,h.options);
 assert.equal(h.read().candidates[0].status,'BLOCKED');
 await assert.rejects(h.choose());
 h.check();
 adoptionAnswer(h,'ADOPTED');
 await status(h.task,h.options);
 await h.choose();
 assert.equal(digest(fs.readFileSync(h.dest)),h.sha256);
});

test('adoption: QA failures can be previewed but cannot bypass QA, hash or role checks',async t=>{
 for(const change of ['qa','id','path','hash','usage','game_ready']){
  const h=harness(t);
  adoptionAnswer(h,'CANDIDATE');
  if(change==='qa')h.answer.result_v1.technical_qa='FAIL';
  await h.run();
  assert.equal(h.read().candidates[0].previewable,true);
  adoptionAnswer(h,'ADOPTED');
  if(change==='id')h.answer.result_v1.artifacts[0].id='another';
  if(change==='path'){
   const file=path.join(h.env.HFGS_HOME,'same-bytes.png');fs.copyFileSync(h.output,file);
   h.answer.result_v1.artifacts[0].path=file;
  }
  if(change==='hash')h.answer.result_v1.artifacts[0].sha256='0'.repeat(64);
  if(change==='usage')h.answer.result_v1.artifacts[0].usage='CANDIDATE';
  if(change==='game_ready')h.answer.result_v1.game_ready=false;
  await assert.rejects(h.choose());
  h.check();
 }
});

test('adoption: Pixel64 still requires the validated master and transparent approval record',async t=>{
 for(const hasProof of [false,true]){
  const h=harness(t,{pixel:true});
  adoptionAnswer(h,'CANDIDATE');
  await h.run();
  assert.equal(h.read().candidates[0].previewable,true);
  adoptionAnswer(h,'ADOPTED');
  if(hasProof){
   const record=path.join(h.env.HFGS_HOME,'approval_record.json'),master=path.join(h.env.HFGS_HOME,'opaque.png');
   fs.writeFileSync(master,png(64,64,2));
   const approval={approved_export:master,approved_export_sha256:digest(fs.readFileSync(master)),reviewed_by:'tester',
    approved_at:'2026-12-12T00:00:00Z',status:'APPROVED_STATIC_MASTER',delivery:{transparent:h.output,transparent_sha256:h.sha256}};
   fs.writeFileSync(record,JSON.stringify(approval));
   h.answer.manifest=path.join(h.env.HFGS_HOME,'run_manifest.json');
   h.answer.static_approval={...approval,record,valid:true,transparent:h.output};
   await h.choose();
   assert.equal(h.read().picked.pixel_approval.master_sha256,approval.approved_export_sha256);
  }else{
   await assert.rejects(h.choose(),/Pixel64 마스터 승인 근거/);
   h.check();
  }
 }
});

test('adoption: a saved legacy preview transitions to the new contract without a new generation',async t=>{
 const h=harness(t);
 await h.run();
 const old=h.read().candidates[0];
 assert.equal(old.eligible,true);
 adoptionAnswer(h,'CANDIDATE');
 await assert.rejects(h.choose(),/채택 대기/);
 const pending=h.read().candidates[0];
 assert.equal(pending.adoption_contract,true);
 assert.equal(pending.eligible,false);
 assert.equal(pending.previewable,true);
 assert.equal(pending.sha256,old.sha256);
 h.check();
 adoptionAnswer(h,'ADOPTED');
 await h.choose();
 assert.equal(digest(fs.readFileSync(h.dest)),h.sha256);
 assert.equal(h.calls.filter(n=>n==='asset_generate').length,1);
});

function batchFixture(t,sharedHome){
 const h=harness(t,{sharedHome}),id='party';
 const file=path.join(h.dir,'unit.json');
 fs.writeFileSync(file,JSON.stringify(h.task));
 const execute=(command,extra={})=>assetBatch(command,id,{...h.options,files:[file],...extra});
 const checkpoint=path.join(h.env.HFGS_HOME,'runs',id,'run.json');
 return {...h,execute,checkpoint,card:file};
}

test('배치 CLI: 새 프로세스에서 기존 run만 조회하고 중단된 후보와 다음 작업을 정확히 한 번 제출한다',t=>{
 const {dir,env}=repo(t);
 const server=fake(t,{env:{FAKE_PENDING:'1',FAKE_PERSIST:'1'}});
 const tasks=['merc-portrait-pipeline.json','merc-portrait-variant.json'];
 for(const file of tasks)fs.writeFileSync(path.join(dir,file),JSON.stringify(example(file)));
 const spec=path.join(dir,'batch.json');
 fs.writeFileSync(spec,JSON.stringify({id:'party',tasks}));
 const run=(...args)=>spawnSync(process.execPath,[path.join(STUDIO_ROOT,'scripts','assets.mjs'),...args,'--repo',dir,'--json','--interval','0'],
  {encoding:'utf8',env:{...env,HFGS_ASSET_MCP:JSON.stringify(server.server)}});
 const first=run('batch',spec,'--candidates','2','--seed','20','--timeout','0');
 assert.equal(first.status,1,first.stderr);
 const partial=JSON.parse(first.stdout);
 assert.deepEqual(partial.tasks.map(t=>t.status),['PENDING','QUEUED']);
 const list=run('progress');
 assert.equal(list.status,0,list.stderr);
 const rows=JSON.parse(list.stdout);
 assert.equal(rows[0].id,'party');
 assert.deepEqual(rows[0].counts,{PENDING:1,QUEUED:1});
 const before=partial.tasks[0].candidates[0];
 assert.ok(before.run_id);
 assert.equal(before.seed,20);
 const result=run('resume','party');
 assert.equal(result.status,0,result.stderr);
 const done=JSON.parse(result.stdout);
 assert.deepEqual(done.tasks.map(t=>t.status),['REVIEW','REVIEW']);
 assert.equal(done.tasks[0].candidates[0].intent_id,before.intent_id);
 assert.deepEqual(server.calls().filter(c=>c.name==='asset_generate').map(c=>c.args.seed),[20,21,20,21]);
 assert.equal(server.calls().filter(c=>c.name==='asset_inspect_run'&&c.args.run_id===before.run_id).length,2);
 const num=server.calls().length;
 assert.equal(run('resume','party').status,0);
 assert.equal(run('progress','party').status,0);
 assert.equal(run('batch',spec).status,1);
 assert.equal(server.calls().length,num);
 const root=path.join(env.HFGS_HOME,'runs','party');
 const md=fs.readFileSync(path.join(root,'progress.md'),'utf8');
 assert.match(md,/comparison-.*\.png/);
 assert.match(md,new RegExp(done.tasks[1].candidates[1].sha256));
 assert.equal(fs.existsSync(path.join(dir,'assets')),false);
 const hash=done.tasks[0].candidates[0].sha256;
 const picked=run('pick',path.join(dir,tasks[0]),'1','--approved','--sha256',hash);
 assert.equal(picked.status,0,picked.stderr);
 const saved=JSON.parse(fs.readFileSync(path.join(root,'run.json')));
 assert.equal(saved.tasks[0].status,'PICKED');
 assert.equal(saved.tasks[0].picked.sha256,hash);
 assert.equal(server.calls().filter(c=>c.name==='asset_generate').length,4);
});

test('배치: 응답 유실 시 run_id 없이 자동 재제출 금지, 노트 유실과 체크포인트 변경도 차단',async t=>{
 const h=batchFixture(t);
 h.hooks.generate=()=>{throw Error('lost response');};
 const first=await h.execute('batch');
 assert.equal(first.run.tasks[0].status,'MANUAL_CHECK');
 assert.equal((await h.execute('resume')).stopped,true);
 h.check();
 fs.unlinkSync(h.file);
 await assert.rejects(h.execute('resume'),/노트 유실/);
 const saved=JSON.parse(fs.readFileSync(h.checkpoint));
 saved.plan.candidates=2;
 fs.writeFileSync(h.checkpoint,JSON.stringify(saved));
 await assert.rejects(h.execute('resume'),/체크포인트/);
 h.check();
});

test('배치: 진행 조회는 로컬 전용이고 원본 해시와 승인, 반입 영수증을 유지한다',async t=>{
 const h=batchFixture(t);
 const {run}=await h.execute('batch');
 const entry=run.tasks[0],calls=h.calls.length;
 await h.execute('progress');
 await h.execute('resume');
 assert.equal(h.calls.length,calls);
 assert.equal(entry.status,'REVIEW');
 const html=await comparisonSheet(h.task,{...h.options,format:'html'});
 assert.match(fs.readFileSync(html,'utf8'),/repeating-conic-gradient/);
 assert.match(fs.readFileSync(entry.comparison_sheet,'utf8'),new RegExp(h.sha256));
 await assert.rejects(h.choose({approved:false}),/--approved/);
 await assert.rejects(h.choose({sha256:'0'.repeat(64)}),/--sha256/);
 const file=h.read().candidates[0].candidate;
 const bytes=fs.readFileSync(file);
 fs.appendFileSync(file,'x');
 await assert.rejects(h.execute('resume'),/해시/);
 fs.writeFileSync(file,bytes);
 h.check();
 await h.choose();
 const result=await h.execute('resume');
 assert.equal(result.run.tasks[0].status,'PICKED');
 assert.equal(result.run.tasks[0].picked.sha256,h.sha256);
 assert.equal(digest(fs.readFileSync(h.dest)),h.sha256);
 assert.equal(h.calls.filter(n=>n==='asset_generate').length,1);
});

test('배치: 실행 중 동시 재개 및 카드 변경 거절, 종료된 프로세스의 잠금 복구',async t=>{
 const h=batchFixture(t);
 let release,entered;
 const barrier=new Promise(resolve=>{entered=resolve;});
 h.hooks.generate=async()=>{entered();await new Promise(resolve=>{release=resolve;});return {status:'RUNNING',run_id:h.id};};
 const active=h.execute('batch');
 await barrier;
 await assert.rejects(h.execute('resume'),/동시 실행/);
 release();await active;
 const exited=spawnSync(process.execPath,['-e',''],{encoding:'utf8'});
 assert.equal(exited.status,0);
 for(const file of [h.file,h.checkpoint])fs.writeFileSync(file+'.lock',JSON.stringify({pid:exited.pid,host:os.hostname()}));
 await h.execute('resume');
 fs.writeFileSync(h.card,JSON.stringify({...h.task,objective:'changed'}));
 await assert.rejects(h.execute('resume'),/변경/);
 h.check();
});

test('16개 작업을 6번째 제출 직후 중단하고 재개해도 후보와 검수 자료는 한 번씩만 생성',async t=>{
 const h=harness(t),manifest=path.join(h.dir,h.task.assets_manifest);
 const m=JSON.parse(fs.readFileSync(manifest)),base=target(h.task,{repo:h.dir}).spec;
 const files=Array.from({length:16},(_,i)=>{
  const file='assets/portraits/unit-'+i+'.png',task_id='unit-'+i;
  m.assets.push({...base,file});
  const card=path.join(h.dir,task_id+'.json');
  fs.writeFileSync(card,JSON.stringify({...h.task,task_id,scope:{paths:[file]}}));
  return card;
 });
 fs.writeFileSync(manifest,JSON.stringify(m));
 const runs=new Map(),submitted=[];
 let interrupted=false;
 const client={async call(name,args){
  if(name==='asset_generate'){
   const run_id=String(runs.size+1).padStart(32,'0');
   submitted.push(args.brief.asset_id);
   runs.set(run_id,{...h.answer,run_id});
   return {run_id,status:'RUNNING'};
  }
  if(name==='asset_inspect_run'){
   if(runs.size===6&&!interrupted){interrupted=true;throw Error('lost connection');}
   return structuredClone(runs.get(args.run_id));
  }
  return h.options.client.call(name,args);
 }};
 const run=cmd=>assetBatch(cmd,'sixteen',{...h.options,files,client});
 const paused=await run('batch');
 assert.equal(paused.stopped,true);
 assert.equal(paused.run.tasks[5].status,'PENDING');
 assert.equal(paused.run.tasks[6].status,'QUEUED');
 const done=await run('resume');
 assert.equal(done.stopped,false);
 assert.equal(done.run.tasks.filter(t=>t.status==='REVIEW').length,16);
 const report=fs.readFileSync(done.report,'utf8');
 const sheet=report.match(/\]\((comparison-\w+\.png)\)/)[1];
 const image=decodePng(fs.readFileSync(path.join(path.dirname(done.report),sheet)));
 assert.deepEqual([image.width,image.height],[4*288,4*304]);
 await run('resume');
 assert.equal(submitted.length,16);
 assert.equal(new Set(submitted).size,16);
 assert.equal(fs.existsSync(path.join(h.dir,'assets')),false);
});

test('배치: 채택 상태가 바뀌면 미리보기 시트를 갱신하고 승인한 원본만 반입한다',async t=>{
 const h=batchFixture(t);
 adoptionAnswer(h,'CANDIDATE');
 const {run}=await h.execute('batch');
 const before=run.tasks[0].comparison_sheet;
 assert.match(fs.readFileSync(before,'utf8'),/VIEW/);
 await assert.rejects(h.choose());
 adoptionAnswer(h,'ADOPTED');
 await status(h.task,h.options);
 const current=await h.execute('progress');
 assert.equal(current.run.tasks[0].candidates[0].review,'ADOPTED');
 assert.notEqual(current.run.tasks[0].comparison_sheet,before);
 assert.match(fs.readFileSync(current.run.tasks[0].comparison_sheet,'utf8'),/채택됨/);
 await assert.rejects(h.choose({approved:false}),/--approved/);
 h.check();
 await h.choose();
 assert.equal(digest(fs.readFileSync(h.dest)),h.sha256);
});

test('배치: 재개 시 brief가 바뀌면 남은 후보를 제출하지 않는다',async t=>{
 const h=batchFixture(t);
 await h.execute('batch',{candidates:2,timeoutMs:0});
 const client={async call(method,args){
  const answer=await h.options.client.call(method,args);
  if(method==='asset_build_brief')answer.brief.prompt='modified';
  return answer;
 }};
 await assert.rejects(h.execute('resume',{client}),/brief/);
 h.check();
 assert.equal(h.read().candidates.length,1);
});

test('PNG 시트는 불투명 RGB와 반투명 픽셀을 구분해 합성한다',async()=>{
 const {renderSheet}=await import('../scripts/lib/asset-sheet.mjs');
 const data=Buffer.from(png(1,1));
 const pos=data.indexOf('IDAT');
 const payload=deflateSync(Buffer.from([0,243,43,43,128]));
 const idat=Buffer.alloc(payload.length+12);
 idat.writeUInt32BE(payload.length);idat.write('IDAT',4);payload.copy(idat,8);
 idat.writeUInt32BE(crc32(idat.subarray(4,-4)),idat.length-4);
 const half=Buffer.concat([data.subarray(0,pos-4),idat,data.subarray(-12)]);
 const tiles=[half,png(1,1,2)].map((bytes,i)=>({badge:'#'+i,load:()=>({data:bytes})}));
 const {width,rgba}=decodePng(await renderSheet(tiles));
 const p=(width*16+16)*4;
 assert.deepEqual([...rgba.subarray(p,p+4)],[143,43,43,255]);
 assert.deepEqual([...rgba.subarray(p+288*4,p+288*4+4)],[0,0,0,255]);
});

test('S3 an unpicked pipeline image cannot satisfy verify even if its PNG checks pass',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'asset-verify-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true,maxRetries:5}));
 const repo=path.join(dir,'game'),env={...process.env,HFGS_HOME:path.join(dir,'home'),HFGS_HOST:'claude',HFGS_HOST_MODEL:'claude-opus-5-6',CODEX_THREAD_ID:'',CLAUDE_CODE_SESSION_ID:''};
 fs.mkdirSync(repo);
 fs.cpSync(path.join(STUDIO_ROOT,'templates/design'),path.join(repo,'design'),{recursive:true});
 fs.cpSync(path.join(STUDIO_ROOT,'tools'),path.join(repo,'tools/hfgs'),{recursive:true});
 for(const args of [['init','-q'],['add','.'],['-c','user.name=T','-c','user.email=t@example.invalid','commit','-qm','init']])
  assert.equal(spawnSync('git',args,{cwd:repo}).status,0);
 const task=example('merc-portrait-pipeline.json'),file=path.join(repo,task.scope.paths[0]);
 start(task,{repo,env});
 fs.mkdirSync(path.dirname(file),{recursive:true});
 fs.writeFileSync(file,png(256,256));
 const r=verify(task,{repo,env});
 assert.equal(r.ok,false);
 assert.match(r.errors.join(' '),/ASSET_PICK/);
});

test('S3 picked image and audio receipts bind task, candidate, run, target and later edits',async t=>{
 for(const audio of [false,true]){
  const h=harness(t,{audio});
  await h.run({candidates:1});
  await h.choose();
  const get=()=>pickProof(h.task,h.dir,h.env.HFGS_HOME);
  const proof=get();
  assert.equal(proof.sha256,h.sha256);
  const note=h.read();
  note.picked.run_id='b'.repeat(32);
  fs.writeFileSync(h.file,JSON.stringify(note));
  assert.equal(receiptCurrent(proof),false);
  assert.throws(get,/ASSET_PICK/);
  note.picked.run_id=h.id;
  fs.writeFileSync(h.file,JSON.stringify(note));
  fs.appendFileSync(h.dest,'changed');
  assert.throws(get,/ASSET_PICK/);
 }
});

test('S43 two games sharing a home can resume the same batch and task ID without sharing picks',async t=>{
 const first=batchFixture(t);
 await first.execute('batch');
 const original=fs.readFileSync(first.file),checkpoint=fs.readFileSync(first.checkpoint);
 const second=batchFixture(t,first.env.HFGS_HOME);
 await second.execute('batch');
 assert.notEqual(first.file,second.file);
 assert.notEqual(first.read().candidates[0].candidate,second.read().candidates[0].candidate);
 await second.execute('resume');
 const runs=listAssetRuns(second.options);
 assert.equal(runs.length,1);
 assert.notEqual(runs[0].file,first.checkpoint);
 second.check();
 await second.choose();
 const receipt=pickProof(second.task,second.dir,first.env.HFGS_HOME);
 assert.equal(receipt.file,second.file);
 assert.equal(receiptCurrent(receipt,second.dir),true);
 assert.equal(receiptCurrent(receipt,first.dir),false);
 assert.throws(()=>pickProof(first.task,first.dir,first.env.HFGS_HOME),/ASSET_PICK/);
 assert.deepEqual(fs.readFileSync(first.file),original);
 assert.deepEqual(fs.readFileSync(first.checkpoint),checkpoint);
 await first.execute('resume');
 first.check();
 await first.choose();
 assert.equal(pickProof(first.task,first.dir,first.env.HFGS_HOME).file,first.file);
 assert.equal(receiptCurrent(receipt,second.dir),true);
});
