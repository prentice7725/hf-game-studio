// Build a portable directory from the local optional Electron installation.
import fs from 'node:fs';
import path from 'node:path';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {parseArgs} from 'node:util';

const {values:{id}}=parseArgs({options:{id:{type:'string'}}});
if(!id||!/^[a-z][a-z0-9-]{1,47}$/.test(id)||/^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/.test(id))
 throw Error('Use --id with a unique lowercase game name (2-48 letters, digits or hyphens)');
if(process.platform!=='win32'||process.arch!=='x64')throw Error('Windows x64 Node required');
const require=createRequire(import.meta.url);
const root=path.dirname(fileURLToPath(import.meta.url));
const {version,hfEngine}=require('./package.json');
const dist=path.join(root,'dist');
fs.accessSync(path.join(dist,'index.html'));
const entries=fs.readdirSync(dist,{recursive:true});
const files=entries.filter(name=>{
 const s=fs.lstatSync(path.join(dist,name));
 if(s.isSymbolicLink())throw Error('Unexpected link in dist: '+name);
 return s.isFile();
});
const exe=require('electron');
const runtime=path.dirname(exe);
const release=path.join(root,'release');
fs.mkdirSync(release,{recursive:true});
const out=path.join(release,id);
fs.mkdirSync(out); // Never replace an existing build.
const app=path.join(out,'resources','app');
fs.mkdirSync(app,{recursive:true});
for(const name of fs.readdirSync(runtime)){
 if(name==='resources'||name.endsWith('.exe'))continue;
 fs.cpSync(path.join(runtime,name),path.join(out,name),{recursive:true});
}
fs.copyFileSync(exe,path.join(out,id+'.exe'));
fs.copyFileSync(path.join(root,'desktop.cjs'),path.join(app,'desktop.cjs'));
fs.cpSync(dist,path.join(app,'dist'),{recursive:true});
fs.writeFileSync(path.join(app,'package.json'),JSON.stringify({
 name:id,version,hfEngine,main:'desktop.cjs',assets:files.map(n=>n.split(path.sep).join('/'))
},null,2));
const engine=hfEngine==='phaser'?'phaser':'@babylonjs/core';
for(const pkg of engine==='phaser'?[engine]:[engine,'@babylonjs/loaders']){
 const lib=path.join(root,'node_modules',pkg);
 for(const name of fs.readdirSync(lib).filter(f=>/^(license|notice)(\.|$)/i.test(f)))
  fs.copyFileSync(path.join(lib,name),path.join(out,pkg.replace('/','-')+'-'+name));
}
console.log('Portable Windows x64:',out);
