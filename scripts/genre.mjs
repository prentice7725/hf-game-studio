import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {sweep} from '../tools/balance-sweep.mjs';

const base=fileURLToPath(new URL('../templates/genres/',import.meta.url));
export const genres=['expedition','market','combo'];
export async function genre(mode,name,repo){
 if(!genres.includes(name)||!['apply','compare'].includes(mode)||(mode==='apply'?!repo:repo!==undefined))
  throw Error('genre.mjs compare NAME | apply NAME REPO (expedition, market, combo)');
 const source=path.join(base,name,'rules.js'),shared=path.join(base,'shared');
 if(mode==='compare'){
  const {default:create}=await import(pathToFileURL(path.join(shared,'engine.js')));
  const {default:rules}=await import(pathToFileURL(source));
  const config=JSON.parse(fs.readFileSync(path.join(shared,'experiment.json'),'utf8'));
  return sweep(config,({strategy},seed)=>create(rules,seed).auto(strategy));
 }
 const root=fs.realpathSync(repo);
 const dir=path.join(root,'prototype-'+name);
 fs.mkdirSync(dir);
 for(const file of [...fs.readdirSync(shared),'rules.js'])
  fs.copyFileSync(file==='rules.js'?source:path.join(shared,file),path.join(dir,file),fs.constants.COPYFILE_EXCL);
 return {dir,preview:path.join(dir,'index.html')};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  if(process.argv.length>5)throw Error('인자 초과');
  console.log(JSON.stringify(await genre(...process.argv.slice(2)),null,2));
 }catch(e){console.error(e.message);process.exitCode=2;}
}
