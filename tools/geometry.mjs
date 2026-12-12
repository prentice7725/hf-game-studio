// node tools/hfgs/geometry.mjs design/asset-manifest.json assets/dial.svg
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';

export function renderGeometry({size,count,color,stroke=2,inner=0.75,shape='ticks'}){
 if(!Number.isInteger(size)||size<8||size>4096||!Number.isInteger(count)||count<3||count>1024||
  typeof color!=='string'||!/^#[\da-f]{6}$/i.test(color)||!Number.isFinite(stroke)||stroke<=0||stroke>=size/2||
  !Number.isFinite(inner)||inner<=0||inner>=1||!['ticks','polygon','star'].includes(shape))throw Error('잘못된 geometry 규격');
 const c=size/2,r=c-stroke;
 const point=(i,scale=1)=>{
  const angle=2*Math.PI*i/count-Math.PI/2;
  return [Math.cos(angle),Math.sin(angle)].map(n=>+(c+r*scale*n).toFixed(4)).join(' ');
 };
 const segments=Array.from({length:count},(_,i)=>shape==='ticks'?'M'+point(i,inner)+'L'+point(i):
  (i?'L':'M')+point(i)+(shape==='star'?'L'+point(i+0.5,inner):''));
 const d=segments.join('')+(shape==='ticks'?'':'Z');
 return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">\n  <path d="${d}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linejoin="round"/>\n</svg>\n`;
}

// Playwright의 빈 페이지에서 XML을 검사하고 이미지로만 디코딩한다.
export async function inspectSvg({source,spec}){
 if(/<!DOCTYPE|<\?xml-stylesheet/i.test(source))return ['외부 문서 선언 금지'];
 const doc=new DOMParser().parseFromString(source,'image/svg+xml'),svg=doc.documentElement;
 if(doc.querySelector('parsererror')||!(svg instanceof SVGSVGElement))return ['SVG XML 오류'];
 const tags='svg g path circle ellipse rect polygon polyline line defs clipPath linearGradient radialGradient stop title desc'.split(' ');
 for(const el of doc.querySelectorAll('*')){
  if(!tags.includes(el.localName)||el.namespaceURI!==svg.namespaceURI)return ['지원하지 않는 요소: '+el.localName];
  for(const attr of el.attributes)if(/^on|^style$|^href$/i.test(attr.localName)||/url\s*\(\s*[^#]/i.test(attr.value))
   return ['이벤트·스타일·외부 참조 금지: '+attr.name];
 }
 const errors=[],vb=svg.viewBox.baseVal;
 if(!(vb.width>0&&vb.height>0))errors.push('viewBox 필요');
 for(const key of ['width','height']){
  const value=Number(svg.getAttribute(key));
  if(!Number.isInteger(value)||value<1||value>4096||spec[key]!==undefined&&spec[key]!==value)errors.push(key+' 규격 불일치');
 }
 if(errors.length)return errors;
 const image=new Image();
 image.src='data:image/svg+xml;charset=utf-8,'+encodeURIComponent(source);
 try{await image.decode();}catch{return ['SVG 디코딩 실패'];}
 const canvas=document.createElement('canvas');
 canvas.width=image.width;canvas.height=image.height;
 const ctx=canvas.getContext('2d');
 ctx.drawImage(image,0,0);
 const pixels=ctx.getImageData(0,0,image.width,image.height).data;
 let painted=false,transparent=false;
 for(let i=3;i<pixels.length;i+=4){
  painted||=pixels[i]>0;transparent||=pixels[i]<255;
  if(painted&&transparent)break;
 }
 if(!painted)errors.push('빈 SVG');
 if(spec.alpha===true&&!transparent)errors.push('투명 픽셀 없음');
 return errors;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 try{
  const [manifest,file]=process.argv.slice(2);
  const spec=JSON.parse(fs.readFileSync(manifest,'utf8')).assets.find(a=>a.file===file);
  if(!spec?.geometry||!file.endsWith('.svg'))throw Error('매니페스트의 geometry와 대상 .svg 필요');
  fs.writeFileSync(file,renderGeometry(spec.geometry));
 }catch(e){console.error(e.message);process.exitCode=2;}
}
