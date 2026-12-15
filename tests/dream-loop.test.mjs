import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {deflateSync,crc32} from 'node:zlib';
import {approve,preview,review,status,playtest} from '../scripts/dream-loop.mjs';
import {command} from '../scripts/lib/adapters/codex.mjs';
import {planTeam} from '../scripts/lib/team.mjs';
import {roleDirectives} from '../scripts/task.mjs';

function png(value){
 const chunk=(tag,data)=>{
  const block=Buffer.alloc(data.length+12);
  block.writeUInt32BE(data.length);
  block.write(tag,4);
  data.copy(block,8);
  block.writeUInt32BE(crc32(block.subarray(4,-4)),block.length-4);
  return block;
 };
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',Buffer.from('00000001000000010802000000','hex')),
  chunk('IDAT',deflateSync(Buffer.from([0,value,10,50]))),chunk('IEND',Buffer.alloc(0))]);
}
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
