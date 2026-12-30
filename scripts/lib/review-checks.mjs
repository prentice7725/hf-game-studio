import {createHash} from 'node:crypto';
import {displayCheck,splitCommand} from './checks.mjs';

// Only fixed labels leave the controller. Never use argument text, filenames,
// environment values or excerpts from a check's output as a description.
function label(entry,type){
 const args=Array.isArray(entry)?entry:splitCommand(entry)?.argv??[];
 const [bin,sub,what]=args;
 const tool=bin?.split(/[\\/]/).at(-1).toLowerCase().replace(/\.(exe|cmd)$/,'');
 if(tool==='dotnet'&&sub==='test')return '.NET test';
 if(tool==='dotnet'&&sub==='build')return '.NET build';
 if(['powershell','pwsh'].includes(tool)&&args.some(a=>a.toLowerCase()==='-file'))return 'PowerShell script check';
 if(tool==='node'){
  if(sub==='--test')return 'Node.js test';
  if(sub==='--check')return 'JavaScript syntax check';
  const file=sub?.replaceAll('\\','/');
  if(file==='tools/hfgs/runtime-parity.mjs'||file==='tools/hfgs/simulation-runner.mjs'&&what==='--parity')return 'Runtime parity';
  if(file==='tools/hfgs/godot-dotnet.mjs'){
   if(what==='headless')return 'Godot C# headless';
   if(['build','test'].includes(what)&&['Debug','Release'].includes(args[4]))return '.NET '+what+' '+args[4];
  }
  if(file==='tools/hfgs/godot-check.mjs'&&what==='all')return 'Godot regression test';
  if(file==='tools/hfgs/screenshot.mjs')return 'Screenshot check';
  if(file==='tools/hfgs/check-assets.mjs')return 'Asset check';
  if(file==='tools/hfgs/validate-data.mjs')return 'Data validation';
 }
 if(['npm','pnpm','yarn'].includes(tool)){
  const i=sub==='--prefix'?3:1;
  const task=args[i]==='run'?args[i+1]:args[i];
  if(task==='test')return 'Package test';
  if(task==='typecheck')return 'Type check';
  if(task==='build')return 'Package build';
 }
 return type==='static'?'Static check':'Acceptance check';
}

// Verification stores static results first. A static command with the same
// spelling as an acceptance command cannot satisfy that command's ACs.
export function reviewChecks(plan,results=[]){
 const statics=plan.static_commands??[];
 const commands=[...statics,...(plan.acceptance_commands??[])];
 const links=Object.entries(plan.acceptance_map??{});
 if(commands.length!==results.length)throw Error('REVIEW_CHECK_MISMATCH');
 return commands.map((entry,i)=>{
  const command=displayCheck(entry),result=results[i];
  if(!result||result.command!==command||!Number.isInteger(result.exit_code))throw Error('REVIEW_CHECK_MISMATCH');
  const type=i<statics.length?'static':'acceptance';
  const criteria=type==='static'?[]:links.filter(([ac,list])=>/^AC[0-9]+$/.test(ac)&&list.includes(command)).map(([ac])=>ac);
  return {check:i+1,type,criteria,label:label(entry,type),
   command_sha256:createHash('sha256').update(command).digest('hex'),exit_code:result.exit_code};
 });
}
