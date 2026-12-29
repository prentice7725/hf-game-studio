import {godotBinary} from '../tools/godot-bin.mjs';
import {homeDir} from '../tools/storage-paths.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {godot} from '../tools/godot-check.mjs';
import {STUDIO_ROOT} from './task.mjs';

const assets={iris:'iris.gdshader',ripple:'ripple.gd',pop:'pop.gd',shader:'shimmer.gdshader',vfx:'burst.gd',motion:'slide.gd'};
const template=path.join(STUDIO_ROOT,'templates','effects');

export function effect(mode,kind,project){
 if(!Object.hasOwn(assets,kind)||!['check','preview','apply'].includes(mode)||
    (mode==='apply'?!project:project!==undefined))
  throw Error('effects.mjs check|preview shader|vfx|motion|iris|ripple|pop 또는 apply shader|vfx|motion|iris|ripple|pop GODOT_PROJECT');
 const file=assets[kind],source=path.join(template,file);
 if(mode==='apply'){
  const root=fs.realpathSync(project);
  if(!fs.statSync(path.join(root,'project.godot'),{throwIfNoEntry:false})?.isFile())
   throw Error('project.godot가 있는 게임 루트 필요');
  const dir=path.join(root,'effects');
  if(!fs.existsSync(dir))fs.mkdirSync(dir);
  if(fs.realpathSync(dir)!==dir)throw Error('effects 경로가 다른 폴더를 가리킴');
  const target=path.join(dir,file);
  if(fs.existsSync(target)){
   if(!fs.readFileSync(target).equals(fs.readFileSync(source)))throw Error('기존 파일 유지: '+target);
   return {kind,target,created:false};
  }
  fs.copyFileSync(source,target,fs.constants.COPYFILE_EXCL);
  return {kind,target,created:true};
 }
 const check=mode==='check';
 const base=check?os.tmpdir():path.join(homeDir(),'effects');
 fs.mkdirSync(base,{recursive:true});
 const dir=fs.mkdtempSync(path.join(base,kind+'-'));
 try{
  for(const f of [file,'preview.gd'])fs.copyFileSync(path.join(template,f),path.join(dir,f));
  fs.writeFileSync(path.join(dir,'project.godot'),`config_version=5
[display]
window/size/viewport_width=1000
window/size/viewport_height=240
[rendering]
renderer/rendering_method="gl_compatibility"
`);
  const args=[...(check?['--headless']:[]),'--path',dir,'--log-file',path.join(dir,'render.log'),
   '--quit-after','60','--script','preview.gd','--',kind,mode];
  const result=godot(godotBinary({fallback:'godot'}),args,{project:dir,timeoutMs:30000});
  const log=path.join(dir,'render.log');
  const output=result.output+(fs.existsSync(log)?fs.readFileSync(log,'utf8'):'');
  if(result.status!==0||!output.includes('HF_EFFECT_OK '+kind)||/ERROR:/.test(output))
   throw Error('Godot '+mode+' 실패: '+output.slice(-1600));
  if(check)return {kind,checked:true,rendered:false};
  const image=path.join(dir,'preview.png');
  if(!fs.statSync(image).size)throw Error('미리보기 이미지가 비어 있음');
  return {kind,rendered:true,image};
 }finally{
  if(check)fs.rmSync(dir,{recursive:true,force:true});
 }
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  if(process.argv.length>5)throw Error('인자가 너무 많음');
  console.log(JSON.stringify(effect(...process.argv.slice(2))));
 }catch(e){console.error(e.message);process.exitCode=2;}
}
