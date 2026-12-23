// Explicit one-time installation. The search path never runs npm or fetch.
import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {runtime,modelDir,model,revision,engine,hashes,digest,encoder} from './lib/semantic-model.mjs';

async function install(){
 fs.mkdirSync(runtime,{recursive:true});
 const dependency='@huggingface/transformers@'+engine;
 const args=['install','--prefix',runtime,'--no-save','--no-audit','--no-fund','--ignore-scripts',dependency];
 const npm=path.join(path.dirname(process.execPath),'node_modules/npm/bin/npm-cli.js');
 if(fs.existsSync(npm))execFileSync(process.execPath,[npm,...args],{stdio:'inherit'});
 else execFileSync('npm',args,{stdio:'inherit'});
 for(const [file,expected] of Object.entries(hashes)){
  const dest=path.join(modelDir,file);
  if(fs.existsSync(dest)&&digest(fs.readFileSync(dest))===expected)continue;
  const response=await fetch('https://huggingface.co/'+model+'/resolve/'+revision+'/'+file,{signal:AbortSignal.timeout(300000)});
  if(!response.ok)throw Error(file+' HTTP '+response.status);
  const bytes=Buffer.from(await response.arrayBuffer());
  if(digest(bytes)!==expected)throw Error('SEMANTIC_DOWNLOAD_HASH: '+file);
  fs.mkdirSync(path.dirname(dest),{recursive:true});
  const tmp=dest+'.'+randomUUID()+'.tmp';
  try{
   fs.writeFileSync(tmp,bytes,{flag:'wx'});
   fs.renameSync(tmp,dest);
  }finally{fs.rmSync(tmp,{force:true});}
 }
 const embed=await encoder();
 const [v]=await embed(['query: 준비 확인']);
 if(v.length!==384||!v.every(Number.isFinite))throw Error('SEMANTIC_SMOKE_TEST_FAILED');
 console.log(model+' ready: '+runtime);
}
try{await install();}catch(e){console.error(e.message);process.exitCode=2;}
