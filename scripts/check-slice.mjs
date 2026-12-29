// Executed only by the approved task runner, in the game checkout.
import {godotBinary} from '../tools/godot-bin.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export function checkSlice([engine,root,key,...dependencies],spawn=spawnSync){
 const keys=[...dependencies,key];
 if(!['godot','web'].includes(engine)||!/^prototype\/[a-z][a-z0-9-]{0,39}$/.test(root)||
  !keys.every(k=>/^[a-z]+$/.test(k))||new Set(keys).size!==keys.length)throw Error('INVALID_SLICE');
 const godot=engine==='godot',ext=godot?'gd':'mjs';
 const required=keys.flatMap(k=>[k+'.'+ext,k+'.test.'+ext]);
 if(godot)required.push('project.godot');
 if(key==='main')required.push(godot?'main.tscn':'index.html');
 for(const name of required){
  const file=path.resolve(root,name),stat=fs.lstatSync(file,{throwIfNoEntry:false});
  if(!stat?.isFile()||!stat.size||fs.realpathSync(file)!==file){console.error('Missing slice file: '+name);return 1;}
 }
 const env={...process.env};
 delete env.NODE_TEST_CONTEXT;
 for(const k of keys){
  const test=k+'.test.'+ext;
  const r=spawn(godot?godotBinary({env,fallback:'godot'}):process.execPath,
   godot?['--headless','--path',root,'--script','res://'+test]:['--test','--test-reporter=tap',root+'/'+test],
   {env,encoding:'utf8',windowsHide:true,timeout:60000});
  if(r.error||r.status===null)throw r.error??Error('TEST_UNAVAILABLE');
  const out=r.stdout+'\n'+r.stderr;
  if(r.status!==0||(godot?!/^HFGS_PASS$/m.test(out)||/SCRIPT ERROR:|ERROR:/.test(out):!/^# pass [1-9]\d*$/m.test(out))){
   console.error(test+'\n'+out.slice(-1600));return 1;
  }
  console.log('PASS '+test);
 }
 return 0;
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{process.exitCode=checkSlice(process.argv.slice(2));}
 catch(e){console.error(e.message);process.exitCode=2;}
}
