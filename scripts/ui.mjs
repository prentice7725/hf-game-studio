// Skill entry point. Preview never prepares a repository or writes any files.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {installUI} from './setup.mjs';
import {STUDIO_ROOT} from './task.mjs';

export function uiAction(mode,repo){
 const dir=repo&&path.resolve(repo);
 if(mode==='preview'){
  const local=dir&&path.join(dir,'ui','index.html');
  if(local&&fs.statSync(local,{throwIfNoEntry:false})?.isFile())return {source:'project',file:local};
  return {source:'bundled',file:path.join(STUDIO_ROOT,'templates','ui','index.html')};
 }
 if(!['library','showcase'].includes(mode)||!dir||!fs.statSync(dir,{throwIfNoEntry:false})?.isDirectory())
  throw Error('ui.mjs preview [REPO] | library REPO | showcase REPO');
 if(fs.realpathSync(dir)===fs.realpathSync(STUDIO_ROOT))throw Error('게임 프로젝트를 지정하세요.');
 const files=installUI(dir,{libraryOnly:mode==='library',log:()=>{}});
 return {mode,files};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  if(process.argv.length>4)throw Error('대상 경로는 하나만 지정하세요.');
  console.log(JSON.stringify(uiAction(...process.argv.slice(2))));
 }catch(e){console.error(e.message);process.exitCode=2;}
}
