// Windows real-frame verification. Never fall back to the interactive desktop.
import {godotBinary} from './godot-bin.mjs';
import {captureDir} from './storage-paths.mjs';
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {inspectScreenshotPng,readPng} from './check-assets.mjs';

export function checkCapture(dir,{resolution,count,markers},focus){
 if(!focus?.desktop_verified||focus.foreground_hits!==0||!Number.isSafeInteger(focus.samples)||focus.samples<1)
  throw Error('ISOLATION_NOT_CONFIRMED');
 const lines=new Set(fs.readFileSync(path.join(dir,'engine.log'),'utf8').split(/\r?\n/));
 const missing=markers.filter(m=>!lines.has(m));
 if(missing.length)throw Error('MISSING_MARKERS '+missing.join(', '));
 const images=fs.readdirSync(dir,{withFileTypes:true}).filter(f=>f.isFile()&&/\.png$/i.test(f.name));
 if(images.length!==count)throw Error('CAPTURE_COUNT '+images.length+' expected '+count);
 for(const f of images){
  const data=fs.readFileSync(path.join(dir,f.name)),{width,height}=readPng(data);
  if(width+'x'+height!==resolution)throw Error('INVALID_CAPTURE '+f.name+' '+width+'x'+height+' expected '+resolution);
  const info=inspectScreenshotPng(data);
  if(info.status==='SKIPPED')throw Error('INVALID_CAPTURE '+f.name+' '+info.reason);
 }
 return {resolution,count:images.length,markers,focus};
}

export function capture(config,{bin=godotBinary({fallback:'godot.exe'}),root=process.cwd(),boot=false}={}){
 if(process.platform!=='win32')throw Error('WINDOWS_DESKTOP_REQUIRED');
 const {project,resolution,count,markers,outputEnv='HFGS_CAPTURE_DIR'}=config;
 if(typeof project!=='string'||!project||!/^([1-9]\d{1,4})x([1-9]\d{1,4})$/.test(resolution)||
    !Number.isSafeInteger(count)||count<1||!Array.isArray(markers)||(!boot&&!markers.length)||
    !markers.every(m=>typeof m==='string'&&m.trim()&&!/[\r\n]/.test(m))||
    outputEnv!=='HFGS_CAPTURE_DIR'&&!/^[A-Z][A-Z0-9_]*_(SCREEN_OUT|CAPTURE_DIR)$/.test(outputEnv))
  throw Error('INVALID_CAPTURE_CONFIG');
 const repo=fs.realpathSync(path.resolve(root,project));
 if(!fs.statSync(path.join(repo,'project.godot')).isFile())throw Error('GODOT_PROJECT_REQUIRED');
 const parent=path.resolve(captureDir('captures'));
 fs.mkdirSync(parent,{recursive:true});
 const dir=fs.mkdtempSync(path.join(parent,'run-'));
 const env={...process.env,HFGS_CAPTURE_PROJECT:repo,HFGS_CAPTURE_BIN:bin,HFGS_CAPTURE_SIZE:resolution,
  HFGS_CAPTURE_DIR:dir,HFGS_CAPTURE_MODE:boot?'boot':'playtest',[outputEnv]:dir};
 for(const key of ['APPDATA','LOCALAPPDATA','USERPROFILE','HOME','TEMP','TMP']){
  env[key]=path.join(dir,key);
  fs.mkdirSync(env[key]);
 }
 const script=fileURLToPath(new URL('./godot-desktop.ps1',import.meta.url));
 const shell=path.join(process.env.SystemRoot,'System32','WindowsPowerShell','v1.0','powershell.exe');
 const result=spawnSync(shell,['-NoProfile','-NonInteractive','-File',script],{env,windowsHide:true,encoding:'utf8'});
 if(result.error||result.status!==0)throw Error('ISOLATED_CAPTURE_FAILED '+dir+' '+(result.error?.message??result.stderr.trim()));
 // Movie Maker records the project viewport, which can differ from the window size.
 let expected=config;
 if(boot){
  const {width,height}=readPng(fs.readFileSync(path.join(dir,'boot00000000.png')));
  expected={...config,resolution:width+'x'+height};
 }
 const report=checkCapture(dir,expected,JSON.parse(result.stdout));
 if(boot)report.window_resolution=resolution;
 fs.writeFileSync(path.join(dir,'capture.json'),JSON.stringify(report,null,2),{flag:'wx'});
 return {dir,...report};
}

if(process.argv[1]&&pathToFileURL(fs.realpathSync(process.argv[1])).href===import.meta.url){
 try{
  const file=path.resolve(process.argv[2]);
  const result=capture(JSON.parse(fs.readFileSync(file,'utf8').replace(/^\uFEFF/,'')),{root:path.dirname(file)});
  console.log(JSON.stringify(result,null,2));
  for(const name of fs.readdirSync(result.dir).filter(f=>/\.png$/i.test(f)))console.log('프레임: '+path.join(result.dir,name));
 }catch(e){console.error(e.message);process.exitCode=1;}
}
