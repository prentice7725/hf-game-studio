// node tools/hfgs/design-tokens.mjs design/visual/tokens.json [출력 폴더]
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';

const groups={
 colors:['text','surface','accent','danger'],
 spacing:['sm','md'],
 typography:['body','title'],
 motion:['hover_ms','activate_ms']
};

export function compileTokens(data){
 const colors=new Map();
 const css=[':root {'],theme=['[gd_resource type="Theme" format=3]','','[resource]'];
 for(const group of Object.keys(data))if(!Object.hasOwn(groups,group))throw Error('Unknown group: '+group);
 for(const [group,required] of Object.entries(groups)){
  const entries=data[group];
  for(const key of required)if(!Object.hasOwn(entries??{},key))throw Error('Missing '+group+'.'+key);
  for(const [key,value] of Object.entries(entries)){
   const color=group==='colors',time=group==='motion';
   const valid=color?typeof value==='string'&&/^#[0-9a-f]{6}$/i.test(value):
    Number.isSafeInteger(value)&&value>=(group==='typography'?1:0);
   if(!/^[a-z][a-z0-9_]*$/.test(key)||!valid||(time&&!key.endsWith('_ms')))
    throw Error('Invalid '+group+'.'+key);
   css.push('  --'+group+'-'+key+': '+value+(color?'':time?'ms':'px')+';');
   if(color){
    const rgb=value.slice(1).match(/../g).map(x=>Number.parseInt(x,16)/255);
    colors.set(key,'Color('+rgb.join(', ')+', 1)');
    theme.push('Studio/colors/'+key+' = '+colors.get(key));
   }else theme.push('Studio/constants/'+group+'_'+key+' = '+value);
  }
 }
 theme.push('default_font_size = '+data.typography.body);
 for(const type of ['Button','Label']){
  for(const [state,key] of Object.entries(type==='Label'?{font_color:'text'}:{font_color:'text',font_hover_color:'accent'}))
   theme.push(type+'/colors/'+state+' = '+colors.get(key));
 }
 return {'tokens.css':[...css,'}',''].join('\n'),'studio.tres':theme.join('\n')+'\n'};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const [source,out]=process.argv.slice(2);
  const files=compileTokens(JSON.parse(fs.readFileSync(source,'utf8')));
  if(out){
   fs.mkdirSync(out,{recursive:true});
   for(const [name,contents] of Object.entries(files))fs.writeFileSync(path.join(out,name),contents);
  }
  console.log('OK');
 }catch(e){console.error(e.message);process.exitCode=1;}
}
