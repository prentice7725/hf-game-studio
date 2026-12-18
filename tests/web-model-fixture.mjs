// Self-contained glTF binary fixture with either one triangle or an empty scene.
export function modelGlb(triangle){
 const doc={asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],nodes:[triangle?{mesh:0}:{}]};
 if(triangle)Object.assign(doc,{
  materials:[{doubleSided:true,emissiveFactor:[0.2,0.8,0.6]}],
  meshes:[{primitives:[{attributes:{POSITION:0},material:0}]}],
  accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[4,4,0]}],
  bufferViews:[{buffer:0,byteLength:36}],buffers:[{byteLength:36}]
 });
 const json=JSON.stringify(doc);
 const length=Math.ceil(json.length/4)*4;
 const bytes=Buffer.alloc(20+length+(triangle?44:0),32);
 const word=(v,i)=>bytes.writeUInt32LE(v,i);
 word(0x46546c67,0);word(2,4);word(bytes.length,8);
 word(length,12);word(0x4e4f534a,16);bytes.write(json,20);
 if(triangle){
  word(36,20+length);word(0x004e4942,24+length);
  [0,0,0,4,0,0,0,4,0].forEach((v,i)=>bytes.writeFloatLE(v,28+length+4*i));
 }
 return bytes;
}
