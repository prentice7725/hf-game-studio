import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {deflateSync,crc32} from 'node:zlib';
import {approve,preview,review,status,playtest,judge} from '../scripts/dream-loop.mjs';
import {command} from '../scripts/lib/adapters/codex.mjs';
import {planTeam} from '../scripts/lib/team.mjs';
import {roleDirectives} from '../scripts/task.mjs';

function png(value,{level=6,black=false,transparent=false}={}){
 const chunk=(tag,data)=>{
  const block=Buffer.alloc(data.length+12);
  block.writeUInt32BE(data.length);
  block.write(tag,4);
  data.copy(block,8);
  block.writeUInt32BE(crc32(block.subarray(4,-4)),block.length-4);
  return block;
 };
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.from(transparent?'00000001000000010806000000':'00000001000000010802000000','hex')),
  chunk('IDAT',deflateSync(Buffer.from(transparent?[0,value,10,50,0]:black?[0,0,0,0]:[0,value,10,50]),{level})),chunk('IEND',Buffer.alloc(0))]);
}
test('Claude critic binds approval, sends only ordered PNGs in a tool-free stream and refuses changed bytes',t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'dream-claude-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const dir=path.join(base,'history'),file=path.join(base,'spec.json');
 const put=spec=>{fs.writeFileSync(file,JSON.stringify(spec));return file;};
 for(let i=0;i<3;i++)fs.writeFileSync(path.join(base,i+'.png'),png(i));
 const evaluator={backend:'claude',model:'claude-opus-5-6',rubric:1,allow_external:false};
 const spec={goal:'cup',max_rounds:3,threshold:9,min_fps:60,evaluator,views:[{id:'cup',camera:'a',png:'0.png'}]};
 assert.throws(()=>preview(put(spec)),/동의/);
 evaluator.allow_external=true;
 const {approval_sha256}=preview(put(spec));
 assert.throws(()=>approve(dir,file,approval_sha256,{visionBackend:'codex'}),/SHA/);
 approve(dir,file,approval_sha256);
 let calls=0,last;
 const critic=input=>judge(last=input,(adapter,request)=>{
  calls++;
  assert.equal(adapter.name,'claude');
  const {args,stdin}=adapter.command(request);
  assert.equal(args[args.indexOf('--tools')+1],'');
  assert.ok(args.includes('--no-session-persistence'));
  const parts=JSON.parse(stdin).message.content;
  assert.deepEqual(parts.filter(p=>p.type==='text').slice(0,-1).map(p=>p.text),
   calls===1?['target cup','current cup']:['target cup','previous cup','current cup']);
  assert.deepEqual(parts.filter(p=>p.type==='image').map(p=>p.source.data),
   Array.from({length:calls+1},(_,i)=>png(i).toString('base64')));
  return {result:{...good().result,composition:1,fixes:['center cup'],regression_detected:calls===1?null:false,discrepancies:[]}};
 });
 for(let n=1;n<=2;n++)review(dir,put({approval_sha256,build:'r'+n,change:'light',fps:60,
  views:[{...spec.views[0],png:n+'.png'}]}),critic);
 assert.equal(calls,2);
 fs.writeFileSync(last.files[0],png(5));
 assert.throws(()=>critic(last),/보관 이미지 변경/);
 assert.equal(calls,2);
});

function fixture(t,max_rounds=2){
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'dream test '));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const dir=path.join(base,'history'),file=path.join(base,'spec.json');
 const put=obj=>{fs.writeFileSync(file,JSON.stringify(obj));return file;};
 for(let i=0;i<6;i++)fs.writeFileSync(path.join(base,i+'.png'),png(i));
 const views=[{id:'desk',camera:'a',png:'0.png'},{id:'lift',camera:'b',png:'1.png'}];
 put({goal:'cup',max_rounds,threshold:8,min_fps:60,views});
 const {approval_sha256}=preview(file);
 assert.throws(()=>approve(dir,file,'guessed'),/SHA/);
 approve(dir,file,approval_sha256);
 const capture={approval_sha256,change:'light',build:'v1',fps:60,views:views.map((row,i)=>({...row,png:i+2+'.png'}))};
 return {dir,put,capture,file};
}
const good=()=>({model:'fixture',result:{composition:3,lighting:3,materials:3,details:1,observed:'rim',blocker:false,fixes:[]}});

test('미승인·카메라 불일치·누락·복제 캡처는 외부 호출 전에 거절',t=>{
 const {dir,put,capture:c}=fixture(t);
 let calls=0;
 for(const v of [{approval_sha256:'bad'},{views:c.views.slice(0,1)},{views:[c.views[0],{...c.views[1],camera:'c'}]},
  {views:[c.views[0],{...c.views[1],png:'1.png'}]},{fps:-1}]){
  assert.throws(()=>review(dir,put({...c,...v}),()=>calls++));
 }
 assert.equal(calls,0);
});
test('화면별 최저점과 차단 사유를 지키고 다음 회차에 직전 캡처와 평가를 전달',t=>{
 const {dir,put,capture:c}=fixture(t);
 const first=review(dir,put(c),({files,view})=>{
  assert.equal(files.length,2);
  const r=good();
  if(view==='lift')Object.assign(r.result,{blocker:true,fixes:['fix occlusion']});
  return r;
 });
 assert.equal(first.state,'REVISE');
 assert.throws(()=>review(dir,put(c),good),/동일/);
 c.views[1].png='5.png';
 const last=review(dir,put(c),({files,prior})=>{
  assert.equal(files.length,3);
  assert.equal(prior.observed,'rim');
  return good();
 });
 assert.equal(last.state,'PLAYTEST_REQUIRED');
 assert.throws(()=>review(dir,put(c),good),/PLAYTEST_REQUIRED/);
 const saved=path.join(dir,last.record.views[1].sha256+'.png');
 fs.writeFileSync(saved,png(2));
 assert.throws(()=>status(dir),/변경/);
});
test('저성능 또는 미달 점수에서 한도를 지키고 실패한 비평을 통과시키지 않는다',t=>{
 const {dir,put,capture:c}=fixture(t,1);
 assert.throws(()=>review(dir,put(c),()=>{throw Error('offline');}),/offline/);
 assert.throws(()=>review(dir,put(c),()=>{const x=good();x.result.details=2;return x;}),/점수/);
 assert.equal(status(dir).rounds.length,0);
 const result=review(dir,put({...c,fps:59}),good);
 assert.equal(result.state,'BUDGET_REACHED');
 assert.throws(()=>review(dir,put(c),good),/BUDGET/);
});
test('Codex 이미지 순서를 유지하며 지원이 없으면 막고 일곱 역할을 편성한다',()=>{
 const options={images:['target.png','live.png','prior.png']};
 const input={repo:'.',dir:'.',prompt:'p',schema:{},options,cli:{supports:{}}};
 assert.throws(()=>command(input),/--image/);
 input.cli.supports['--image']=true;
 const {args}=command(input);
 assert.deepEqual(args.flatMap((k,i)=>k==='--image'?[args[i+1]]:[]),options.images);
 const specialists=['visual-director','3d-artist','material-artist','lighting-artist','environment-artist','visual-critic','asset-optimizer'].map(role=>({role}));
 const team=planTeam({success_criteria:['test'],team:{specialists}},null,roleDirectives);
 assert.ok(team.specialists.every(s=>s.rules.length>0));
});

test('플레이테스트는 통과한 빌드와 근거를 요구하고 미측정 비용을 유지한다',t=>{
 const {dir,put,capture:c}=fixture(t);
 assert.throws(()=>playtest(dir,put(c)),/통과/);
 review(dir,put(c),good);
 const data={build:'v2',minutes:5,cost_usd:null,total:4,reused:1,observations:[{action:'lift',observed:'ring',source:'test'}]};
 assert.throws(()=>playtest(dir,put(data)),/빌드/);
 data.build=c.build;
 const log=playtest(dir,put(data));
 assert.equal(log.cost_usd,null);
 assert.equal(log.reuse_ratio,0.25);
 assert.equal(status(dir).state,'PLAYTEST_REQUIRED');
});

test('Dream Loop vNext: 순서 고정, 중복 화면 재사용과 중대 회귀 차단',t=>{
 const base=fs.mkdtempSync(path.join(os.tmpdir(),'dream-vnext-'));
 t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
 const dir=path.join(base,'history'),file=path.join(base,'spec.json');
 const put=input=>{fs.writeFileSync(file,JSON.stringify(input));return file;};
 for(let n=0;n<6;n++)fs.writeFileSync(path.join(base,n+'.png'),png(n));
 fs.writeFileSync(path.join(base,'reencoded.png'),png(2,{level:0}));
 fs.writeFileSync(path.join(base,'copied-target.png'),png(0,{level:0}));
 fs.writeFileSync(path.join(base,'black.png'),png(0,{black:true}));
 fs.writeFileSync(path.join(base,'transparent.png'),png(4,{transparent:true}));
 const views=[{id:'desk',camera:'a',png:'0.png'},{id:'lift',camera:'b',png:'1.png'}];
 put({goal:'cup',max_rounds:3,threshold:8,min_fps:60,views,evaluator:{backend:'gemini-api',model:'gemini-test',rubric:1,allow_external:true}});
 const approval=preview(file);
 approve(dir,file,approval.approval_sha256);
 let c={approval_sha256:approval.approval_sha256,build:'r1',change:'light',fps:60,views:views.map((v,i)=>({...v,png:i+2+'.png'}))};
 let calls=0;
 for(const name of ['copied-target.png','black.png','transparent.png']){
  assert.throws(()=>review(dir,put({...c,views:[{...c.views[0],png:name},c.views[1]]}),()=>calls++),/목표 이미지|CAPTURE_RECHECK_REQUIRED/);
 }
 assert.equal(calls,0);
 const first=review(dir,put(c),({roles,view})=>{
  calls++;assert.deepEqual(roles,['target','current']);
  const value=good();Object.assign(value.result,{regression_detected:null,discrepancies:[]});
  if(view==='lift')Object.assign(value.result,{blocker:true,fixes:['fix']});
  return value;
 });
 assert.equal(first.state,'REVISE');
 assert.throws(()=>review(dir,put({...c,views:[{...c.views[0],png:'reencoded.png'},c.views[1]]}),()=>calls++),/동일/);
 c={...c,build:'r2',views:[{...c.views[0],png:'reencoded.png'},{...c.views[1],png:'5.png'}]};
 const next=review(dir,put(c),({roles})=>{
  calls++;assert.deepEqual(roles,['target','previous','current']);
  const value=good();Object.assign(value.result,{regression_detected:true,discrepancies:[{region:'hud',category:'readability',severity:'major',evidence:'occlusion',fix_hint:'restore'}],fixes:['restore']});return value;
 });
 assert.equal(calls,3);
 assert.equal(next.record.views[0].reused_from,1);
 assert.equal(next.record.views[0].pixel_check.status,'CHECKED');
 assert.deepEqual(next.record.views[1].reasons,['MAJOR_REGRESSION']);
 assert.equal(next.state,'REVISE');
});
