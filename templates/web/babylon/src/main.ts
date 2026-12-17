import {Engine} from '@babylonjs/core/Engines/engine';
import {WebGPUEngine} from '@babylonjs/core/Engines/webgpuEngine';
import {Scene} from '@babylonjs/core/scene';
import {ArcRotateCamera} from '@babylonjs/core/Cameras/arcRotateCamera';
import {Vector3} from '@babylonjs/core/Maths/math.vector';
import {Color3,Color4} from '@babylonjs/core/Maths/math.color';
import {HemisphericLight} from '@babylonjs/core/Lights/hemisphericLight';
import {MeshBuilder} from '@babylonjs/core/Meshes/meshBuilder';
import {StandardMaterial} from '@babylonjs/core/Materials/standardMaterial';
import {ImportMeshAsync} from '@babylonjs/core/Loading/sceneLoader';
import '@babylonjs/loaders/glTF';
import {frame,ready,failed} from './view';

const stage=document.querySelector('#stage')!;
const query=new URLSearchParams(location.search);
async function start(){
 let canvas=document.createElement('canvas');
 stage.replaceChildren(canvas);
 let engine:Engine|WebGPUEngine|undefined;
 if(query.has('webgpu')&&await WebGPUEngine.IsSupportedAsync){
  try{
   engine=new WebGPUEngine(canvas);
   await engine.initAsync();
  }catch(error){
   console.warn('WebGPU unavailable',error);
   engine?.dispose();
   canvas=document.createElement('canvas');
   stage.replaceChildren(canvas);
   engine=undefined;
  }
 }
 const device=engine??new Engine(canvas,true);
 const scene=new Scene(device);
 scene.clearColor=Color4.FromHexString('#081827ff');
 const camera=new ArcRotateCamera('orbit',-1.2,1.05,9,Vector3.Zero(),scene);
 camera.attachControl(canvas,true);
 new HemisphericLight('sky',new Vector3(-1,1,0),scene);
 let animate=()=>{};
 if(query.has('model')){
  const {meshes}=await ImportMeshAsync('./model.glb',scene);
  if(!meshes.some(m=>m.getTotalVertices()>0))throw Error('Empty model.glb');
  camera.zoomOn(meshes);
 }else{
  const planet=MeshBuilder.CreateSphere('planet',{diameter:2.6},scene);
  const surface=new StandardMaterial('jade',scene);
  surface.diffuseColor=Color3.FromHexString('#8de4d0');
  planet.material=surface;
  MeshBuilder.CreateTorus('ring',{diameter:5,thickness:0.025,tessellation:96},scene);
  const moon=MeshBuilder.CreateSphere('moon',{diameter:0.5},scene);
  const glow=new StandardMaterial('amber',scene);
  glow.emissiveColor=Color3.FromHexString('#ff9944');
  glow.disableLighting=true;
  moon.material=glow;
  animate=()=>{
   const a=frame(device.getDeltaTime());
   moon.position.set(2.5*Math.cos(a),0,2.5*Math.sin(a));
  };
 }
 if(query.has('model')){
  document.querySelector('button')!.hidden=true;
  document.querySelector('h1')!.textContent='Model';
 }
 window.addEventListener('resize',()=>device.resize());
 await scene.whenReadyAsync();
 scene.render();
 ready(engine?'WebGPU':'WebGL');
 device.runRenderLoop(()=>{animate();scene.render();});
}
start().catch(failed);
