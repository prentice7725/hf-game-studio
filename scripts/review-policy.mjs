// Project-level authority for verified task reviews only.
import fs from 'node:fs';
import {project,manage} from './lib/review-policy.mjs';
import {homeDir} from './task.mjs';

try{
 const [cmd,...args]=process.argv.slice(2);
 const arity={plan:1,grant:2,status:0,revoke:1,history:0};
 if(!Object.hasOwn(arity,cmd)||arity[cmd]!==args.length)
  throw Error('Usage: review-policy.mjs plan FILE | grant FILE ID | status | history | revoke ID');
 const spec=['plan','grant'].includes(cmd)?JSON.parse(fs.readFileSync(args[0],'utf8').replace(/^\uFEFF/,'')):undefined;
 const p=project(homeDir(),process.cwd());
 const result=manage(p,cmd,{spec,id:args.at(-1)});
 console.log(JSON.stringify(result,null,2));
}catch(e){
 console.error(e instanceof SyntaxError?'INVALID_REVIEW_POLICY':e.message);
 process.exitCode=1;
}
