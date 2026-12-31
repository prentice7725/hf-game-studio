import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {ERROR_PATTERN} from './godot-check.mjs';

const check=(ok,reason)=>{if(!ok)throw Error(reason);};
const relative=name=>typeof name==='string'&&name.length>0&&!/[:\\\0\r\n]/.test(name)&&!name.startsWith('-')&&
 name.split('/').every(p=>p&&p!=='.'&&p!=='..');
export function dotnetCommands(spec){
 const {project,tests,configurations=['Debug','Release'],test_framework='xunit',regression=[],headless=false,minimum_tests={}}=spec??{};
 check(spec&&Object.keys(spec).every(k=>['project','tests','configurations','test_framework','regression','headless','minimum_tests'].includes(k))&&
  relative(project)&&project.endsWith('.csproj')&&relative(tests)&&test_framework==='xunit'&&typeof headless==='boolean'&&
  Array.isArray(configurations)&&configurations.length&&new Set(configurations).size===configurations.length&&
  configurations.every(c=>['Debug','Release'].includes(c))&&(!headless||configurations.includes('Debug'))&&
  minimum_tests&&typeof minimum_tests==='object'&&!Array.isArray(minimum_tests)&&Object.entries(minimum_tests).every(([k,n])=>configurations.includes(k)&&Number.isSafeInteger(n)&&n>0)&&
  Array.isArray(regression)&&regression.every(f=>relative(f)&&/\.ps1$/i.test(f)),'INVALID_DOTNET_CONFIGURATION');
 const tool=['node','tools/hfgs/godot-dotnet.mjs'];
 const jobs=configurations.flatMap(c=>[[...tool,'build',project,c],[...tool,'test',tests,c,String(minimum_tests[c]??1)]]);
 if(headless)jobs.push([...tool,'headless',project]);
 return [...jobs,...regression.map(f=>['pwsh','-NoProfile','-NonInteractive','-File',f])];
}

// Strict subset of VSTest TRX. Reject DTDs and unbalanced/ambiguous summaries.
// Never infer test counts from localized console messages.
export function parseTrx(xml){
 const valid=ok=>check(ok,'INVALID_TRX');
 valid(typeof xml==='string'&&xml.length<=32*1024*1024&&!/<!DOCTYPE|<!ENTITY/i.test(xml));
 const stack=[],results=[];
 let counters,summary,root=false,last=0;
 for(const token of xml.matchAll(/<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?xml\s[^>]*\?>|<(?:"[^"]*"|'[^']*'|[^"'<>])*>/g)){
  const gap=xml.slice(last,token.index);
  valid(!gap.includes('<')&&(stack.length||!gap.trim()));
  last=token.index+token[0].length;
  if(/^<[!?]/.test(token[0]))continue;
  const m=/^<(\/?)([\w:.-]+)([\s\S]*?)(\/?)>$/.exec(token[0]);
  valid(m);
  const [,closing,name,attrs,empty]=m;
  if(closing){valid(!attrs.trim()&&!empty&&stack.pop()===name);continue;}
  if(!stack.length){valid(!root&&name==='TestRun');root=true;}
  const key=[...stack,name].join('/');
  const values=Object.create(null);
  const rest=attrs.replace(/\s+([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,(_,k,a,b)=>{
   valid(!Object.hasOwn(values,k));values[k]=a??b;return '';
  });
  valid(!rest.trim());
  if(key==='TestRun/ResultSummary'){valid(!summary);summary=values;}
  if(key==='TestRun/ResultSummary/Counters'){valid(!counters);counters=values;}
  if(key==='TestRun/Results/UnitTestResult')results.push(values.outcome);
  if(!empty)stack.push(name);
  valid(stack.length<128);
 }
 valid(!xml.slice(last).trim()&&root&&!stack.length&&counters&&summary);
 const number=k=>{valid(/^\d+$/.test(counters[k])&&Number.isSafeInteger(Number(counters[k])));return Number(counters[k]);};
 const total=number('total'),executed=number('executed'),passed=number('passed'),failed=number('failed');
 const counts=new Map();
 for(const outcome of results){
  valid(typeof outcome==='string'&&outcome.length>0);
  const key=outcome[0].toLowerCase()+outcome.slice(1);
  counts.set(key,(counts.get(key)??0)+1);
 }
 const skipped=counts.get('notExecuted')??0;
 valid(total===results.length&&executed===total-skipped);
 for(const key of ['passed','failed','notExecuted','passedButRunAborted','error','timeout','aborted','inconclusive',
  'notRunnable','disconnected','warning','completed','inProgress','pending']){
  if(Object.hasOwn(counters,key))valid(number(key)===(counts.get(key)??0));
 }
 check(executed>0,'DOTNET_NO_TESTS');
 const ok=['Completed','Passed'].includes(summary.outcome)&&passed===executed&&!failed&&
  results.every(x=>x==='Passed'||x==='NotExecuted');
 return {total,executed,passed,failed,skipped,ok};
}

export function runDotnet([action,target,configuration,minimum,...extra],spawn=spawnSync){
 check(relative(target)&&!extra.length&&['build','test','headless'].includes(action),'INVALID_DOTNET_ARGUMENTS');
 const call=(bin,args)=>{
  const r=spawn(bin,args,{encoding:'utf8',windowsHide:true,shell:false,maxBuffer:16*1024*1024});
  check(!r.error&&Number.isInteger(r.status),'DOTNET_TOOL_UNAVAILABLE');
  return {status:r.status,output:(r.stdout??'')+'\n'+(r.stderr??'')};
 };
 const sdk=call('dotnet',['--list-sdks']);
 check(!sdk.status&&/^\d+\.\d+\./m.test(sdk.output),'DOTNET_SDK_REQUIRED');
 if(action==='headless'){
  const bin=process.env.GODOT_BIN||process.env.HFGS_GODOT_BIN||'godot';
  const version=call(bin,['--version']);
  check(!version.status&&/\bmono\b/i.test(version.output)&&/Godot\.NET\.Sdk\//i.test(fs.readFileSync(target,'utf8')),'GODOT_DOTNET_REQUIRED');
  const r=call(bin,['--headless','--path',path.dirname(target),'--quit-after','30']);
  return {action,ok:r.status===0&&!ERROR_PATTERN.test(r.output)&&/^HFGS_READY\s*$/m.test(r.output)};
 }
 check(['Debug','Release'].includes(configuration),'INVALID_DOTNET_CONFIGURATION');
 const args=[action,target,'--configuration',configuration,'--no-restore','--nologo'];
 if(action==='build'){
  const r=call('dotnet',args);
  if(r.status)throw Error('DOTNET_BUILD_FAILED\n'+r.output.slice(-1600));
  return {action,configuration,ok:true};
 }
 check(/^[1-9]\d*$/.test(minimum),'INVALID_TEST_MINIMUM');
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'hfgs-trx-'));
 try{
  const r=call('dotnet',[...args,'--results-directory',dir,'--logger','trx;LogFilePrefix=studio']);
  const files=fs.readdirSync(dir).filter(f=>f.endsWith('.trx'));
  check(files.length,'DOTNET_TRX_MISSING');
  const rows=files.map(f=>parseTrx(fs.readFileSync(path.join(dir,f),'utf8')));
  const counts=Object.fromEntries(['total','executed','passed','failed','skipped'].map(k=>[k,rows.reduce((n,x)=>n+x[k],0)]));
  check(!r.status||counts.failed>0,'DOTNET_TEST_RUNNER_FAILED');
  return {action,configuration,...counts,minimum:Number(minimum),ok:r.status===0&&counts.executed>=Number(minimum)&&rows.every(x=>x.ok)};
 }finally{fs.rmSync(dir,{force:true,recursive:true});}
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const report=runDotnet(process.argv.slice(2));
  console.log(JSON.stringify(report));
  if(!report.ok)process.exitCode=1;
 }catch(e){console.error(e.message);process.exitCode=2;}
}
