import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {gzipSync} from 'node:zlib';
import {spawnSync} from 'node:child_process';
import {sources} from '../scripts/sources.mjs';
import {decisions} from '../scripts/decisions.mjs';
import {audit} from '../tools/game-audit.mjs';

function fixture(t){
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'studio-audit-'));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true}));
 fs.mkdirSync(path.join(repo,'design'));
 function save(name,value){
  const file=path.join(repo,name);
  const raw=typeof value==='string'?value:JSON.stringify(value);
  fs.writeFileSync(file,name.endsWith('.gz')?gzipSync(raw):raw);
  return file;
 }
 return {repo,save};
}
const cli=(...args)=>spawnSync(process.execPath,args,{encoding:'utf8'});

test('Condotta DEC-0042 retired shooter command, stale bot, changed translation and supersession',async t=>{
 const {repo,save}=fixture(t);
 save('design/sources.json',{version:1,sources:[{id:'commands',provider:'markdown',file:'rules.md',section:'Commands'}]});
 save('rules.md','# Commands\nFour orders\n');
 assert.ok((await sources(['sync','commands'],{repo})).ok);
 const d={id:'DEC-0042',title:'사수 명령 폐기',state:'retired',source:{ref:'commands'},
  impacts:['Runtime','Tutorial','Bot','Localization'].map(area=>({area,file:area+'.txt',excludes:['AimOrder']}))};
 const plan=(...decisions)=>save('design/decisions.json',{version:1,decisions});
 for(const item of d.impacts)save(item.file,'four');
 plan(d);
 const [first]=decisions({repo}).decisions;
 assert.equal(first.status,'REVIEW_REQUIRED');
 const {sha256,version}=first.design;
 Object.assign(d.source,{sha256,version});
 d.impacts.forEach((item,i)=>item.sha256=first.impacts[i].sha256);
 plan(d);
 assert.equal(decisions({repo}).ok,true);
 save('Bot.txt','AimOrder');
 save('Localization.txt','네 개');
 assert.deepEqual(decisions({repo}).decisions[0].impacts.map(i=>i.status),['UPDATED','UPDATED','OUTDATED','REVIEW_REQUIRED']);
 assert.equal(cli('scripts/decisions.mjs','check','--repo',repo).status,1);
 save('rules.md','# Commands\nNew rules\n');
 assert.equal(decisions({repo}).decisions[0].design.status,'STALE');
 const next={...d,id:'DEC-0043',supersedes:d.id,state:'deferred'};
 plan(d,next);
 assert.equal(decisions({repo,id:d.id}).decisions[0].replaced_by,next.id);
 plan(next);
 assert.throws(()=>decisions({repo}),/INVALID_PREDECESSOR/);
 plan(d,d);
 assert.throws(()=>decisions({repo}),/INVALID_DECISION/);
 plan({...d,impacts:[{area:'bot',file:'../outside'}]});
 assert.throws(()=>decisions({repo}),/INVALID_PATH/);
});

test('Condotta 44G salary, cross-table references and duplicate IDs',t=>{
 const {save}=fixture(t);
 save('schema.json',{type:'object',required:['rows'],properties:{rows:{type:'array',items:{
  type:'object',required:['id'],properties:{salary:{type:'integer',minimum:0}}}}}});
 const tables=['units','contracts'].map(name=>({name,file:name+'.json',schema:'schema.json',rows:'/rows',id:'id'}));
 const file=save('audit.json',{version:1,tables,references:[{from:'contracts',values:'/rows/*/unit',to:'units'}],
  forbidden:[{file:'Bot.cs',literal:'salary = 44'}]});
 save('units.json',{rows:[{id:'u',salary:44}]});
 save('contracts.json',{rows:[{id:'c',unit:'u'}]});
 save('Bot.cs','salary = config.salary');
 assert.ok(audit('data',file).ok);
 save('units.json',{rows:[{id:'a',salary:-1},{id:'a'}]});
 save('Bot.cs','salary = 44');
 assert.deepEqual(audit('data',file).issues.map(i=>i.code),['SCHEMA','DUPLICATE_ID','DANGLING_REFERENCE','HARDCODED_LITERAL']);
 assert.equal(cli('tools/game-audit.mjs','data',file).status,1);
});

test('synthetic M01 saves preserve roster, reload gzip, recover and pay only once',t=>{
 const {save}=fixture(t);
 const c={id:'M01',from:1,original:'old.json',migrated:'new.json',reloaded:'reload.json.gz',
  recovered:'backup.json',settled:'once.json',replayed:'twice.json',expected:{'/gold':144}};
 const plan={version:1,version_path:'/version',target:2,preserve:['/roster','/gold'],settlement:['/gold'],cases:[c]};
 const file=save('audit.json',plan);
 const data={version:2,roster:['silva','roman'],gold:100};
 const original=save(c.original,{...data,version:1});
 const bytes=fs.readFileSync(original);
 for(const key of ['migrated','reloaded','recovered'])save(c[key],data);
 for(const key of ['settled','replayed'])save(c[key],{...data,gold:144});
 assert.equal(cli('tools/game-audit.mjs','save',file).status,0);
 for(const key of ['settled','replayed'])save(c[key],{...data,gold:144,roster:[]});
 assert.equal(audit('save',file).ok,true); // old plans only checked the balance
 save('audit.json',{...plan,unchanged_on_settlement:['/roster']});
 assert.deepEqual(audit('save',file).issues.map(i=>i.code),['SETTLEMENT_CHANGED']);
 for(const key of ['settled','replayed'])save(c[key],{...data,gold:144});
 assert.equal(audit('save',file).ok,true);
 save(c.migrated,{...data,roster:['roman']});
 save(c.recovered,{...data,version:1});
 save(c.replayed,{...data,gold:188});
 assert.deepEqual(audit('save',file).issues.map(i=>i.code),['TARGET_VERSION','MIGRATION_LOSS','ROUNDTRIP_CHANGED','RECOVERY_CHANGED','REPLAY_CHANGED']);
 fs.writeFileSync(path.join(path.dirname(file),c.reloaded),'PRIVATE_CORRUPT');
 const bad=cli('tools/game-audit.mjs','save',file);
 assert.equal(bad.status,2);
 assert.doesNotMatch(bad.stdout+bad.stderr,/PRIVATE_CORRUPT/);
 assert.deepEqual(fs.readFileSync(original),bytes);
});

test('decision CSV preserves external IDs and multiline text, flags source changes without guessing adoption',async t=>{
 const {repo,save}=fixture(t);
 const head='점검번호,문서,과제,Google 제안 판정,결정 기준,원문\n';
 const row='D1-1,Manual,Bot,거절,"4개, 유지\n""지휘""",PRIVATE_URL\n';
 save('design/log.csv',head+row);
 const args=['scripts/decisions.mjs','import','--repo',repo,'--csv','design/log.csv'];
 const result=cli(...args);
 assert.equal(result.status,0);
 assert.doesNotMatch(result.stdout,/PRIVATE_URL|retired/);
 const [entry]=JSON.parse(result.stdout).rows;
 assert.equal(entry.title,'4개, 유지\n"지휘"');
 save('rules.md','# Battle\n4개\n');
 save('design/sources.json',{version:1,sources:[{id:'battle',provider:'markdown',file:'rules.md',section:'Battle'}]});
 const {results:[info]}=await sources(['sync','battle'],{repo});
 save('design/decisions.json',{version:1,csv:'design/log.csv',decisions:[{id:'DEC-0001',state:'deferred',
  csv_id:entry.csv_id,csv_sha256:entry.csv_sha256,source:{ref:'battle',version:info.version,sha256:info.sha256},
  impacts:[{area:'manual',file:'rules.md',sha256:info.version}]}]});
 assert.equal(decisions({repo}).ok,true);
 save('design/log.csv',head+row.replace('4개','8개'));
 assert.equal(decisions({repo}).decisions[0].csv_changed,true);
 assert.equal(decisions({repo}).ok,false);
 save('design/log.csv',head+row+row);
 assert.equal(cli(...args).status,2);
});

test('S40 adjacent 64-bit IDs remain distinct through gzip and settlement',t=>{
 const {save}=fixture(t);
 const c={id:'wide',from:1,original:'old.json',migrated:'new.json',reloaded:'reload.json.gz',
  recovered:'backup.json',settled:'once.json',replayed:'twice.json',expected:{'/gold':144}};
 const file=save('audit.json',{version:1,version_path:'/version',target:2,preserve:['/roster'],settlement:['/gold'],unchanged_on_settlement:['/roster'],cases:[c]});
 function snapshot(k,id){
  const settled=['settled','replayed'].includes(k);
  save(c[k],JSON.stringify({version:k==='original'?1:2,gold:settled?144:100,roster:['ID']}).replace('"ID"',id));
 }
 for(const id of [9007199254740992n,-9223372036854775808n]){
  for(const k of ['original','migrated','reloaded','recovered','settled','replayed'])snapshot(k,String(id));
  assert.equal(audit('save',file).ok,true);
  snapshot('settled',String(id+1n));
  assert.deepEqual(audit('save',file).issues.map(x=>x.code),['SETTLEMENT_CHANGED','REPLAY_CHANGED']);
  snapshot('replayed',String(id+1n));
  assert.deepEqual(audit('save',file).issues.map(x=>x.code),['SETTLEMENT_CHANGED']);
  assert.equal(cli('tools/game-audit.mjs','save',file).status,1);
 }
});
