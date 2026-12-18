import Phaser from 'phaser';
import {frame,ready} from './view';

class Orbit extends Phaser.Scene {
 private satellite!:Phaser.GameObjects.Container;
 create(){
  const g=this.add.graphics();
  for(const r of [135,208,260])g.lineStyle(2,0x29495c).strokeCircle(480,300,r);
  g.fillStyle(0x8de4d0).fillCircle(480,300,88);
  g.fillStyle(0x234b60).fillCircle(504,283,75);
  this.satellite=this.add.container(480,300,[
   this.add.circle(208,0,28,0xffb06c,0.16),
   this.add.circle(208,0,16,0xffb06c),
   this.add.circle(208,-34,5,0xffb06c,0.6)
  ]);
  this.game.events.once(Phaser.Core.Events.POST_RENDER,()=>{
   const gl=(this.game.renderer as Phaser.Renderer.WebGL.WebGLRenderer).gl;
   const debug=gl.getExtension('WEBGL_debug_renderer_info');
   const gpu=new URLSearchParams(location.search).has('webgpu');
   ready('Phaser',{
    engine:'phaser',requestedApi:gpu?'webgpu':'webgl',
    actualApi:gl.getParameter(gl.VERSION).startsWith('WebGL 2')?'webgl2':'webgl1',
    fallbackReason:gpu?'engine-unsupported':null,
    device:debug?gl.getParameter(debug.UNMASKED_RENDERER_WEBGL)||null:null
   });
  });
 }
 update(_time:number,delta:number){this.satellite.rotation=frame(delta);}
}
new Phaser.Game({type:Phaser.WEBGL,parent:'stage',width:960,height:600,
 backgroundColor:'#081827',scene:Orbit,scale:{mode:Phaser.Scale.FIT,autoCenter:Phaser.Scale.CENTER_BOTH}});
