import {advance} from './rules/orbit';
const hud=document.querySelector<HTMLOutputElement>('#hud')!;
const toggle=document.querySelector<HTMLButtonElement>('#toggle')!;
let angle=0,paused=false;
function setPaused(value:boolean){
 paused=value;
 toggle.textContent=paused?'Resume':'Pause';
 toggle.dataset.state=paused?'paused':'running';
}
toggle.onclick=()=>setPaused(!paused);
if(location.protocol==='hfgame:'&&!new URLSearchParams(location.search).has('model')){
 const key='orbit-v1';
 const saved=localStorage.getItem(key);
 const value=Number(saved);
 if(saved&&Number.isFinite(value)&&value>=0&&value<2*Math.PI){
  angle=value;
  setPaused(true);
  hud.dataset.restored=saved;
 }
 document.addEventListener('keydown',event=>{
  if(toggle.disabled||event.repeat||event.altKey||event.ctrlKey||event.metaKey)return;
  if(event.code==='Space'){
   event.preventDefault();
   setPaused(!paused);
  }else if(event.code==='KeyS'){
   localStorage.setItem(key,String(angle));
   hud.dataset.saved=String(angle);
  }
 });
}
export function frame(ms:number){
 angle=advance(angle,Math.min(ms,100)/1000,paused);
 return angle;
}
export type FallbackReason='unsupported'|'probe-failed'|'init-failed'|'engine-unsupported'|null;
type RenderInfo={
 engine:'phaser'|'babylon';
 requestedApi:'webgl'|'webgpu';
 actualApi:'webgl1'|'webgl2'|'webgpu';
 fallbackReason:FallbackReason;
 device:string|null;
};
export function ready(renderer:string,info:RenderInfo){
 hud.dataset.renderInfo=JSON.stringify(info);
 hud.textContent='ready / '+renderer;
 toggle.disabled=false;
 hud.dataset.stageReady='true';
}
export function failed(error:unknown){
 console.error(error);
 hud.textContent='Load failed';
 delete hud.dataset.stageReady;
 delete hud.dataset.renderInfo;
 toggle.disabled=true;
}
