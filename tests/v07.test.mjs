import {createHash} from 'node:crypto';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {dotnetCommands,parseTrx,runDotnet} from '../tools/godot-dotnet.mjs';
import {compareParity} from '../tools/runtime-parity.mjs';
import {runSuite} from '../tools/simulation-runner.mjs';
import {plan,STUDIO_ROOT} from '../scripts/task.mjs';
import {displayCheck} from '../scripts/lib/checks.mjs';
import {reviewChecks} from '../scripts/lib/review-checks.mjs';

function fixture(t){
 const repo=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-v07-'));
 t.after(()=>fs.rmSync(repo,{recursive:true,force:true,maxRetries:3}));
 fs.cpSync(path.join(STUDIO_ROOT,'templates/design'),path.join(repo,'design'),{recursive:true});
 const write=(name,data)=>fs.writeFileSync(path.join(repo,name),typeof data==='string'?data:JSON.stringify(data));
 const run=(tool,...args)=>spawnSync(process.execPath,[fileURLToPath(new URL('../tools/'+tool+'.mjs',import.meta.url)),...args],{cwd:repo,encoding:'utf8',windowsHide:true});
 return {repo,write,run};
}
const task={kind:'code',task_id:'m6',objective:'check runtime',scope:{paths:['Battle.cs']},
 success_criteria:['AC1: rules'],acceptance_map:{AC1:['@auto']},execution:{version:1}};
const dotnet={project:'Game.Godot/Game.Godot.csproj',tests:'Game.Tests',configurations:['Debug','Release'],
 test_framework:'xunit',regression:['verify.ps1'],headless:true,minimum_tests:{Release:932}};

test('S25 Condotta commands have fixed configuration labels and no private command output',t=>{
 const {repo,write}=fixture(t);
 write('verify.ps1','exit 0');
 const p=plan({...task,kind:'godot-dotnet',dotnet},{repo,host:'codex'});
 assert.deepEqual(p.acceptance_commands,dotnetCommands(dotnet));
 assert.ok(p.criteria_files.includes('verify.ps1'));
 const results=[...p.static_commands,...p.acceptance_commands].map(c=>({command:displayCheck(c),output_tail:'PRIVATE',exit_code:0}));
 const rows=reviewChecks(p,results).filter(x=>x.type==='acceptance');
 assert.deepEqual(rows.map(x=>x.label),['.NET build Debug','.NET test Debug','.NET build Release','.NET test Release','Godot C# headless','PowerShell script check']);
 assert.ok(rows.every(x=>x.criteria.includes('AC1')));
 assert.doesNotMatch(JSON.stringify(rows),/PRIVATE|Game\.Godot|verify.ps1/);
 for(const invalid of [{tests:'../other'},{regression:['-command']},{configurations:[]},{minimum_tests:{Debug:0}}])
  assert.throws(()=>dotnetCommands({...dotnet,...invalid}),/INVALID_DOTNET/);
});
const trx=(outcome='Passed')=>'<TestRun><Results><UnitTestResult outcome="'+outcome+'"/></Results><ResultSummary outcome="Completed"><Counters total="1" executed="1" passed="'+Number(outcome==='Passed')+'" failed="'+Number(outcome==='Failed')+'"/></ResultSummary></TestRun>';
test('S25 TRX counts actual executions and rejects zero, truncated, fabricated and stale successes',()=>{
 assert.equal(parseTrx(trx()).executed,1);
 assert.equal(parseTrx(trx('Failed')).ok,false);
 for(const bad of [trx().replace('executed="1"','executed="0"'),trx().slice(0,-3),trx().replace('total="1"','total="2"'),'<!DOCTYPE fake>'+trx(),'통과 932개'])
  assert.throws(()=>parseTrx(bad),/TRX|NO_TESTS/);
 const dirs=new Set();
 const run=(write,status=0)=>runDotnet(['test','Game.Tests','Release','932'],(_,args)=>{
  if(args[0]==='--list-sdks')return {status:0,stdout:'8.0.401 [dotnet]'};
  const dir=args[args.indexOf('--results-directory')+1];
  assert.ok(!dirs.has(dir));dirs.add(dir);
  if(write)fs.writeFileSync(path.join(dir,'test.trx'),trx());
  return {status,stdout:'Passed 932 / 성공 932'};
 });
 assert.equal(run(true).ok,false);
 assert.throws(()=>run(false),/TRX_MISSING/);
 assert.throws(()=>run(true,1),/RUNNER_FAILED/);
 assert.ok([...dirs].every(d=>!fs.existsSync(d)));
});

const parity={reference:'game.json',candidate:'simulation.json'};
function reports(){
 const cases=Array.from({length:42},(_,seed)=>({
  id:'fight'+seed,seed,rules_version:'v2',feature_flags:{FourDirection:true,EngagementLock:true,DeputySuccession:true,EquipmentRules:'v2'},
  content_hash:'a'.repeat(64),initial_state:{hp:10},input_sequence:[],input:{},metrics:{win:1},
  events:[{turn:1,type:'legal-targets',unit_id:6,targets:[4]}],result_hash:'b'.repeat(64)
 }));
 const game={role:'game',build:'game-1',cases};
 return [game,{...structuredClone(game),role:'simulation',build:'bot-1'}];
}
test('S27 42 unchanged win metrics cannot hide diagonal targeting or rule drift',async()=>{
 const [game,bot]=reports();
 assert.equal(compareParity(game,bot).status,'PASS');
 const suite={cases:game.cases.map(({id,seed,input,metrics})=>({id,seed,input,expected:metrics}))};
 const legacy=await runSuite(suite,()=>({win:1}));
 assert.deepEqual(legacy.failures,[]);
 bot.cases[41].events[0].targets=[];
 const delta=compareParity(game,bot);
 assert.equal(delta.status,'RUNTIME_PARITY_FAILED');
 assert.deepEqual(delta.failures,[{id:'fight41',seed:41,field:'events',index:0,turn:1,unit_id:6,type:'legal-targets'}]);
 bot.cases[41].feature_flags.DeputySuccession=false;
 bot.cases[41].feature_flags.EquipmentRules='v1';
 assert.deepEqual(compareParity(game,bot).failures[0].flags,['DeputySuccession','EquipmentRules']);
 bot.cases[41].seed=55;
 assert.throws(()=>compareParity(game,bot),/UNVERIFIED/);
 assert.throws(()=>compareParity(game,game),/UNVERIFIED/);
});
test('S27 no balance aggregate on mismatched or missing samples; historical runs stay independent',t=>{
 const {write,run,repo}=fixture(t);
 const [game,bot]=reports();
 write('model.mjs','export const simulate=()=>({win:1})');
 bot.model_sha256=createHash('sha256').update(fs.readFileSync(path.join(repo,'model.mjs'))).digest('hex');
 const variants=[{id:'a',input:{}},{id:'b',input:{}}];
 for(const report of [game,bot])report.cases=variants.map(({id})=>({...structuredClone(report.cases[0]),id}));
 write('game.json',game);write('simulation.json',bot);
 write('experiment.json',{start:0,count:1,variants,runtime_parity:parity});
 const sweep=()=>run('balance-sweep','experiment.json','model.mjs');
 assert.equal(sweep().status,0);
 write('model.mjs','export const simulate=()=>({win:1});');
 assert.match(sweep().stderr,/model_sha256/);
 write('model.mjs','export const simulate=()=>({win:1})');
 const p=plan({...task,runtime_parity:parity},{repo,host:'codex'});
 assert.ok(p.criteria_files.includes('game.json')&&p.criteria_files.includes('simulation.json'));
 write('vectors.json',{cases:[{id:'a',seed:0,input:{},expected:{win:1}}]});
 bot.cases[0].metrics.win=0;write('simulation.json',bot);
 assert.match(sweep().stderr,/UNVERIFIED/);
 bot.cases[0].events[0].targets=[];write('simulation.json',bot);
 const failure=sweep();
 assert.equal(failure.status,1);
 assert.equal(failure.stdout,'');
 assert.match(failure.stderr,/RUNTIME_PARITY_FAILED/);
 assert.equal(run('simulation-runner','vectors.json','model.mjs').status,0);
 assert.equal(run('simulation-runner','--parity','game.json','simulation.json','vectors.json','model.mjs').status,1);
 assert.equal(run('runtime-parity','game.json','simulation.json').status,1);
});

test('S38 nested parity pins the game trace and protects it from writable aliases',t=>{
 const {repo,write}=fixture(t);
 const input={...task,simulation:{vectors:'vectors.json',models:['model.mjs']}};
 write('vectors.json',{runtime_parity:parity,cases:[]});
 write('game.json',{rules_version:2});
 write('simulation.json',{rules_version:1});
 const make=extra=>plan({...input,...extra},{repo,host:'codex'});
 const fixed=make({}).criteria_files;
 for(const file of ['vectors.json','game.json','simulation.json'])assert.ok(fixed.includes(file));
 assert.throws(()=>make({runtime_parity:parity}),/DUPLICATE_RUNTIME_PARITY/);
 for(const file of ['game.json','./game.json'])assert.throws(()=>make({scope:{paths:[file,'model.mjs']}}),/PARITY_SCOPE_CONFLICT/);
 assert.throws(()=>make({allow_out_of_scope:['game.json']}),/PARITY_SCOPE_CONFLICT/);
 const generated=make({scope:{paths:['simulation.json','model.mjs']}}).criteria_files;
 assert.ok(generated.includes('game.json')&&!generated.includes('simulation.json'));
});

test('S42 TRX checks optional counters per file before merging Debug and Release results',()=>{
 const extra=(xml,attrs)=>xml.replace('<Counters ','<Counters '+attrs+' ');
 const skipped=extra(trx().replace('</Results>','<UnitTestResult outcome="NotExecuted"/></Results>').replace('total="1"','total="2"'),'notExecuted="1"');
 assert.equal(parseTrx(skipped).skipped,1);
 for(const attr of ['notExecuted','passedButRunAborted','warning','error','inProgress','pending'])
  assert.throws(()=>parseTrx(extra(trx(),attr+'="1"')),/INVALID_TRX/);
 assert.equal(parseTrx(trx('Failed')).ok,false);
 for(const config of ['Debug','Release']){
  const run=second=>runDotnet(['test','Game.Tests',config,'2'],(_,args)=>{
   if(args[0]==='--list-sdks')return {status:0,stdout:'8.0.401 [dotnet]'};
   const dir=args[args.indexOf('--results-directory')+1];
   fs.writeFileSync(path.join(dir,'a.trx'),skipped);
   fs.writeFileSync(path.join(dir,'b.trx'),second);
   return {status:0};
  });
  const r=run(trx());
  assert.deepEqual([r.ok,r.executed,r.skipped,r.total],[true,2,1,3]);
  assert.throws(()=>run(extra(trx(),'notExecuted="1" passedButRunAborted="1"')),/INVALID_TRX/);
 }
});
