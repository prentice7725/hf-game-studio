// Project-level authority for verified task reviews only.
import fs from 'node:fs';
import {project,manage,transfer} from './lib/review-policy.mjs';
import {homeDir} from './task.mjs';

try{
 const [cmd,...args]=process.argv.slice(2);
 const arity={plan:1,grant:2,status:0,revoke:1,history:0,'consent-plan':1,consent:3,'host-hold':1,'host-answer':2};
 if(!Object.hasOwn(arity,cmd)||arity[cmd]!==args.length)
  throw Error('Usage: review-policy.mjs plan FILE | grant FILE ID | status | history | revoke ID | consent-plan EXPIRY | consent EXPIRY SCOPE_HASH REPLY_UUID | host-hold FILE | host-answer FILE REPLY_UUID');

 const p=project(homeDir(),process.cwd());
 const read=()=>JSON.parse(fs.readFileSync(args[0],'utf8').replace(/^\uFEFF/,''));
 let result;
 if(cmd.startsWith('consent')){
  result=transfer(p,cmd,{expires:args[0],id:args[1],reply:args[2]});
 }else if(cmd.startsWith('host-')){
  const data=read();
  result=transfer(p,cmd,{certificate:(data.project_review??data).approval_certificate,reply:args[1]});
 }else{
  result=manage(p,cmd,{spec:['plan','grant'].includes(cmd)?read():undefined,id:args.at(-1)});
 }
 console.log(JSON.stringify(result,null,2));
}catch(e){
 console.error(e instanceof SyntaxError?'INVALID_REVIEW_POLICY':e.message);
 process.exitCode=1;
}
