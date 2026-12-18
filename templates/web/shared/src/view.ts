import {advance} from './rules/orbit';
const hud=document.querySelector<HTMLOutputElement>('#hud')!;
const toggle=document.querySelector<HTMLButtonElement>('#toggle')!;
let angle=0,paused=false;
toggle.onclick=()=>{
 paused=!paused;
 toggle.textContent=paused?'Resume':'Pause';
 toggle.dataset.state=paused?'paused':'running';
};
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
