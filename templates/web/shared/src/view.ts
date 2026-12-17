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
export function ready(renderer:string){
 hud.textContent='ready / '+renderer;
 hud.dataset.stageReady='true';
 toggle.disabled=false;
}
export function failed(error:unknown){
 console.error(error);
 hud.textContent='Load failed';
 delete hud.dataset.stageReady;
 toggle.disabled=true;
}
