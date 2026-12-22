// Local review copies only. A sheet is never a source for pick().
import {crc32,deflateSync} from 'node:zlib';
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {decodePng} from '../../tools/check-assets.mjs';
import {loadPlaywright} from '../../tools/playwright.mjs';

function chunk(type,data){
 const out=Buffer.alloc(12+data.length);
 out.writeUInt32BE(data.length);
 out.write(type,4);
 data.copy(out,8);
 out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);
 return out;
}
function encodeRgb(width,height,rows){
 const header=Buffer.alloc(13);
 header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
  chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}

// Compact 3x5 numerals and labels keep the PNG path independent of system fonts.
const glyphs={
 0:'75557',1:'26227',2:'71747',3:'71717',4:'55711',5:'74717',6:'74757',7:'71111',8:'75757',9:'75717',
 A:'25755',C:'74447',E:'74647',I:'72227',K:'55655',O:'75557',P:'75744',Q:'75573',
 R:'75655',S:'74717',V:'55552',W:'55577',X:'55255','#':[10,31,10,31,10],'!':'22202','-':'00700'
};
const tile=288,frame=256,gap=16;
function canvas(count){
 const columns=Math.min(count,4),width=columns*tile,height=Math.ceil(count/columns)*304;
 const stride=width*3+1,pixels=Buffer.alloc(stride*height,24);
 for(let y=0;y<height;y++)pixels[y*stride]=0;
 function text(x,y,label,color){
  for(const char of label){
   const rows=glyphs[char],cols=Array.isArray(rows)?5:3;
   if(rows)for(let j=0;j<15;j++)for(let i=0;i<cols*3;i++)
    if(rows[Math.floor(j/3)]&(1<<(cols-1-Math.floor(i/3))))pixels.writeUIntBE(color,(y+j)*stride+(x+i)*3+1,3);
   x+=(cols+1)*3;
  }
 }
 function draw(i,{width:w,height:h,rgba},label,color){
  const left=i%columns*tile+gap,top=Math.floor(i/columns)*304+gap;
  const scale=Math.min(frame/w,frame/h),dw=Math.max(1,Math.round(w*scale)),dh=Math.max(1,Math.round(h*scale));
  const ox=Math.floor((frame-dw)/2),oy=Math.floor((frame-dh)/2);
  for(let y=0;y<frame;y++)for(let x=0;x<frame;x++){
   const bg=((x>>4)^(y>>4))&1?66:43;
   const dest=(top+y)*stride+(left+x)*3+1;
   const inside=x>=ox&&x<ox+dw&&y>=oy&&y<oy+dh;
   const src=inside?(Math.floor((y-oy+.5)*h/dh)*w+Math.floor((x-ox+.5)*w/dw))*4:0;
   const a=inside?rgba[src+3]:0;
   for(let c=0;c<3;c++)pixels[dest+c]=Math.round((rgba[src+c]*a+bg*(255-a))/255);
  }
  text(left,top+frame+9,label,color);
  const size=w+'X'+h;
  text(left+frame-12*size.length,top+frame+9,size,0xcbd5e1);
 }
 return {draw,png:()=>encodeRgb(width,height,pixels)};
}

export const escapeMd=s=>String(s).replace(/[\r\n]+/g,' ').replace(/([\\`*_{}\[\]()<>|!#&])/g,'\\$1');
export const link=(dir,file)=>path.dirname(file)===dir?encodeURIComponent(path.basename(file)):
 pathToFileURL(file).href.replaceAll('(','%28').replaceAll(')','%29');

// JPEG/WebP references can use the existing optional browser, never a network URL.
async function decodeReference(bytes,mime){
 let browser;
 try{browser=await (await loadPlaywright()).chromium.launch();}
 catch{return null;}
 try{
  const page=await browser.newPage();
  const image=await page.evaluate(async url=>{
   const img=new Image();img.src=url;await img.decode();
   const canvas=document.createElement('canvas');
   if(img.width*img.height>32*1024*1024)throw Error('비교 시트 참조 크기 한도 초과');
   canvas.width=img.width;canvas.height=img.height;
   canvas.getContext('2d').drawImage(img,0,0);
   return canvas.toDataURL().split(',')[1];
  },'data:image/'+mime+';base64,'+bytes.toString('base64'));
  return decodePng(Buffer.from(image,'base64'));
 }finally{await browser.close();}
}

export async function renderSheet(items){
 if(!items.length||items.length>32)throw Error('비교 시트는 1~32장만 지원');
 const sheet=canvas(items.length);
 for(const [i,item] of items.entries()){
  const image=item.reference??decodePng(item.load().data);
  sheet.draw(i,image,item.badge,item.failed?0xff9b88:item.preview?0xffda83:0x99e6d2);
 }
 return sheet.png();
}

export async function writeSheet(dir,stem,title,items){
 const png=path.join(dir,stem+'.png'),md=path.join(dir,stem+'.md');
 const lines=['# '+escapeMd(title),'','![후보 비교]('+link(dir,png)+')','',
  '원본을 열어 후보 번호와 SHA-256을 확인한 후 승인하세요. 체크무늬는 검수용입니다.',''];
 const tiles=[];
 for(const item of items){
  // A JPEG/WebP reference remains accessible even without a local browser.
  if(!/\.png$/i.test(item.file)){
   const {data,mime}=item.load();
   const reference=await decodeReference(data,mime);
   if(reference)tiles.push({...item,reference});
   else lines.push('PNG 합성에서 제외된 참조입니다. 원본을 확인하세요.','',
    '!['+item.badge+']('+link(dir,item.file)+')','');
  }else tiles.push(item);
  lines.push('## '+item.badge+' · '+escapeMd(item.label),'',
   '[원본 보기]('+link(dir,item.file)+') · SHA-256 `'+item.hash+'`','');
  for(const error of item.errors??[])lines.push('- '+escapeMd(error));
  lines.push('');
 }
 const bytes=await renderSheet(tiles);
 fs.writeFileSync(png,bytes,{flag:'wx',mode:0o600});
 fs.writeFileSync(md,lines.join('\n'),{flag:'wx',mode:0o600});
 return md;
}
