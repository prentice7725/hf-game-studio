#!/usr/bin/env node
// 이미지·효과음 애셋이 매니페스트 규격에 맞는지 검사한다. 생성 모델(Grok, asset-pipeline 등)의 결과를 사람이 보기 전에 기계적으로 거른다.
// 사용법: node tools/hfgs/check-assets.mjs <매니페스트.json> [--only <파일 경로> ...]
// 매니페스트 형식:
//   {"assets":[{"file":"assets/merc/idle.png","width":128,"height":128,"alpha":true,"max_kb":256},
//              {"file":"assets/sfx/sword.wav","min_seconds":0.5,"max_seconds":2,"channels":2,"sample_rate":44100,"max_kb":512}]}
// 정적 SVG는 Chromium으로 렌더링한다. PNG는 IHDR 헤더에서 크기를, 색 형식(회색+알파, RGBA) 또는 tRNS 청크로 투명도를 읽는다.
// PNG의 "alpha":true는 투명 정보를 요구하고, "alpha":false는 색 형식 4·6과 tRNS를 FAIL로 막는다. 생략하면 투명도를 보지 않는다.
// WAV는 fmt·data 청크에서 채널·샘플레이트·길이를 읽는다. 소리 품질은 사람이 들어서 확인한다.
import {loadPlaywright} from './playwright.mjs';
import {renderGeometry,inspectSvg} from './geometry.mjs';
import {crc32,inflateSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';

const SIGNATURE=Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]);

export function readPng(buf){
 if(buf.length<33||!buf.subarray(0,8).equals(SIGNATURE))throw Error('PNG 파일이 아님');
 if(buf.toString('latin1',12,16)!=='IHDR')throw Error('IHDR 청크가 없음');
 const width=buf.readUInt32BE(16),height=buf.readUInt32BE(20),colorType=buf[25];
 let alpha=colorType===4||colorType===6;
 // 청크를 훑어 tRNS(팔레트·RGB 투명색)가 있는지 본다.
 for(let at=8;at+8<=buf.length;){
  const len=buf.readUInt32BE(at),type=buf.toString('latin1',at+4,at+8);
  if(type==='tRNS')alpha=true;
  if(type==='IDAT'||type==='IEND')break;
  at+=12+len;
 }
 return {width,height,colorType,alpha};
}

const channelsByType={0:1,2:3,3:1,4:2,6:4};
const depthsByType={0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16]};
const adam7=[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]];

function paeth(left,up,corner){
 const estimate=left+up-corner;
 const a=Math.abs(estimate-left),b=Math.abs(estimate-up),c=Math.abs(estimate-corner);
 return a<=b&&a<=c?left:b<=c?up:corner;
}

function unfilter(row,prior,stride,filter){
 if(filter===0)return;
 if(filter<1||filter>4)throw Error('잘못된 PNG 필터');
 for(let i=0;i<row.length;i++){
  const left=i>=stride?row[i-stride]:0,up=prior[i],corner=i>=stride?prior[i-stride]:0;
  const delta=filter===1?left:filter===2?up:filter===3?(left+up)>>1:paeth(left,up,corner);
  row[i]+=delta;
 }
}

function sample(row,depth,index){
 if(depth===16)return row.readUInt16BE(index*2);
 if(depth===8)return row[index];
 const bit=index*depth;
 return (row[bit>>3]>>(8-depth-(bit&7)))&((1<<depth)-1);
}

// Dream Loop compares the decoded scanlines of normal 8-bit RGB/RGBA screenshots.
// Keep color metadata in the identity; differently color-managed images must be evaluated separately.
export function inspectScreenshotPng(buf){
 const {width,height,colorType}=readPng(buf),channels=channelsByType[colorType];
 const limit=64*1024*1024;
 if(buf.length>32*1024*1024||![2,6].includes(colorType)||buf[24]!==8||buf[26]||buf[27]||buf[28]||
    !width||!height||(width*channels+1)*height>limit)
  return {status:'SKIPPED',reason:'UNSUPPORTED_PNG_ENCODING'};
 const bytes=width*channels,expected=(bytes+1)*height,data=[],colors=[];
 let ended=false;
 for(let at=8;at+12<=buf.length;){
  const len=buf.readUInt32BE(at),end=at+8+len;
  if(end+4>buf.length||crc32(buf.subarray(at+4,end))!==buf.readUInt32BE(end))throw Error('손상된 PNG 청크');
  const type=buf.toString('latin1',at+4,at+8),body=buf.subarray(at+8,end);
  if(['acTL','fcTL','fdAT','tRNS'].includes(type))return {status:'SKIPPED',reason:'UNSUPPORTED_PNG_ENCODING'};
  if(['cHRM','gAMA','iCCP','sRGB','sBIT','cICP','mDCV','cLLI'].includes(type))colors.push([type,body.toString('hex')]);
  if(type==='IDAT')data.push(body);
  if(type==='IEND'){ended=true;break;}
  at=end+4;
 }
 if(!ended||!data.length)throw Error('PNG 이미지 데이터 없음');
 const pixels=inflateSync(Buffer.concat(data),{maxOutputLength:expected});
 if(pixels.length!==expected)throw Error('잘못된 PNG 픽셀 데이터 길이');
 const digest=createHash('sha256').update(JSON.stringify({width,height,colorType,colors:colors.sort((a,b)=>a[0].localeCompare(b[0]))}));
 let transparent=channels===4,black=true,prior=Buffer.alloc(bytes);
 for(let y=0;y<height;y++){
  const offset=y*(bytes+1),row=pixels.subarray(offset+1,offset+1+bytes);
  unfilter(row,prior,channels,pixels[offset]);
  digest.update(row);
  for(let x=0;x<bytes;x+=channels){
   if(channels===4&&row[x+3]!==0)transparent=false;
   if(row[x]||row[x+1]||row[x+2])black=false;
  }
  prior=row;
 }
 return {status:'CHECKED',pixel_sha256:digest.digest('hex'),blank:transparent?'transparent':black?'black':null};
}

// Share the exact same palette, interlacing and color-key handling with review sheets.
export function decodePng(buf){
 const info=readPng(buf),{width,height}=info;
 if(width*height>32*1024*1024)throw Error('비교 시트 PNG 크기 한도 초과');
 const rgba=Buffer.alloc(width*height*4);
 transparentPixelRatio(buf,info,rgba);
 return {width,height,rgba};
}
function transparentPixelRatio(buf,{width,height,colorType},rgba){
 const depth=buf[24],interlace=buf[28],channels=channelsByType[colorType];
 if(!width||!height||!depthsByType[colorType]?.includes(depth)||buf[26]||buf[27]||interlace>1)
  throw Error('지원하지 않는 PNG 헤더');
 const data=[];
 let transparency,palette,ended=false;
 for(let at=8;at+12<=buf.length;){
  const len=buf.readUInt32BE(at),end=at+8+len;
  if(end+4>buf.length||crc32(buf.subarray(at+4,end))!==buf.readUInt32BE(end))
   throw Error('손상된 PNG 청크');
  const type=buf.toString('latin1',at+4,at+8),body=buf.subarray(at+8,end);
  if(type==='tRNS')transparency=body;
  if(type==='PLTE')palette=body;
  if(type==='IDAT')data.push(body);
  if(type==='IEND'){ended=true;break;}
  at=end+4;
 }
 if(!ended||!data.length)throw Error('PNG 이미지 데이터 없음');
 const colors=palette?.length/3;
 if(colorType===3&&(!Number.isInteger(colors)||colors<1||colors>2**depth))
  throw Error('잘못된 PNG 팔레트');
 if(transparency){
  const valid=colorType===3?transparency.length>0&&transparency.length<=colors:
   (colorType===0||colorType===2)&&transparency.length===channels*2;
  if(!valid)throw Error('잘못된 PNG 투명색');
 }
 const colorKey=transparency&&colorType!==3?
  Array.from({length:channels},(_,i)=>transparency.readUInt16BE(i*2)):null;
 const alphaChannel=colorType===4||colorType===6;
 const passes=(interlace?adam7:[[0,0,1,1]]).map(([x,y,dx,dy])=>{
  const columns=Math.ceil((width-x)/dx),rows=Math.ceil((height-y)/dy);
  return {x0:x,y0:y,dx,dy,columns,rows,bytes:Math.ceil(columns*channels*depth/8)};
 }).filter(p=>p.columns>0&&p.rows>0);
 const expected=passes.reduce((total,p)=>total+(p.bytes+1)*p.rows,0);
 if(expected>256*1024*1024)throw Error('PNG 픽셀 데이터가 검사 한도를 초과함');
 const pixels=inflateSync(Buffer.concat(data),{maxOutputLength:expected});
 if(pixels.length!==expected)throw Error('잘못된 PNG 픽셀 데이터 길이');
 let at=0,clear=0;
 const stride=Math.ceil(channels*depth/8);
 for(const {x0,y0,dx,dy,columns,rows,bytes} of passes){
  let prior=Buffer.alloc(bytes);
  for(let y=0;y<rows;y++){
   const row=pixels.subarray(at+1,at+1+bytes);
   unfilter(row,prior,stride,pixels[at]);
   at+=bytes+1;
   for(let x=0;x<columns;x++){
    const pos=x*channels,max=(1<<depth)-1;
    const index=colorType===3?sample(row,depth,x):0;
    if(colorType===3&&index>=colors)throw Error('잘못된 PNG 팔레트 인덱스');
    const alpha=alphaChannel?sample(row,depth,pos+channels-1):
     colorType===3?(transparency?.[index]??255):
     colorKey?.every((value,i)=>sample(row,depth,pos+i)===value)?0:max;
    if(alpha===0)clear++;
    if(rgba){
     const dest=((y0+y*dy)*width+x0+x*dx)*4;
     for(let c=0;c<3;c++)rgba[dest+c]=colorType===3?palette[index*3+c]:
      Math.round(sample(row,depth,pos+(channels<=2?0:c))*255/max);
     rgba[dest+3]=colorType===3?alpha:Math.round(alpha*255/max);
    }
   }
   prior=row;
  }
 }
 return clear/(width*height);
}

export function readWav(buf){
 if(buf.length<12||buf.toString('latin1',0,4)!=='RIFF'||buf.toString('latin1',8,12)!=='WAVE')throw Error('WAV 파일이 아님');
 let fmt,dataBytes;
 for(let at=12;at+8<=buf.length;){
  const type=buf.toString('latin1',at,at+4),len=buf.readUInt32LE(at+4);
  if(type==='fmt '&&len>=16)fmt={channels:buf.readUInt16LE(at+10),sampleRate:buf.readUInt32LE(at+12),byteRate:buf.readUInt32LE(at+16)};
  // 길이를 모르고 녹음한 스트림은 data 크기가 0xFFFFFFFF로 남으므로 파일에 실제로 있는 만큼만 센다.
  if(type==='data'){dataBytes=Math.min(len,buf.length-at-8);break;}
  at+=8+len+(len&1);
 }
 if(!fmt)throw Error('fmt 청크가 없음');
 if(dataBytes===undefined)throw Error('data 청크가 없음');
 if(!fmt.byteRate)throw Error('fmt 청크의 byteRate가 0');
 return {channels:fmt.channels,sampleRate:fmt.sampleRate,seconds:dataBytes/fmt.byteRate};
}

function checkPng(spec,buf){
 let png;
 try{png=readPng(buf);}catch(e){return [e.message];}
 const errors=[];
 if(spec.width!==undefined&&png.width!==spec.width)errors.push(`너비 ${png.width}, 기대 ${spec.width}`);
 if(spec.height!==undefined&&png.height!==spec.height)errors.push(`높이 ${png.height}, 기대 ${spec.height}`);
 if(spec.alpha===true&&!png.alpha)errors.push('투명 채널 없음(배경 제거 필요)');
 // alpha:false는 불투명 납품 조건이다. 픽셀이 모두 불투명해도 알파 채널이나 tRNS가 있으면 엔진이 투명 텍스처로 다룰 수 있으니 형식 자체를 막는다.
 if(spec.alpha===false&&png.alpha)errors.push(`불투명이어야 하는데 투명 정보 있음(${png.colorType===4||png.colorType===6?`색 형식 ${png.colorType}`:'tRNS 청크'}, 알파 없이 다시 저장 필요)`);
 if(spec.min_alpha_ratio!==undefined){
  const min=spec.min_alpha_ratio;
  if(!Number.isFinite(min)||min<0||min>1)errors.push('min_alpha_ratio는 0~1 사이의 숫자');
  else try{
   const ratio=transparentPixelRatio(buf,png);
   if(ratio<min)errors.push(`완전 투명 픽셀 비율 ${(ratio*100).toFixed(2)}% < ${min*100}%`);
  }catch(e){errors.push(`PNG 픽셀 검사 실패: ${e.message}`);}
 }
 return errors;
}

function checkWav(spec,buf){
 let wav;
 try{wav=readWav(buf);}catch(e){return [e.message];}
 const errors=[];
 if(spec.min_seconds!==undefined&&wav.seconds<spec.min_seconds)errors.push(`길이 ${wav.seconds.toFixed(2)}초 < ${spec.min_seconds}초`);
 if(spec.max_seconds!==undefined&&wav.seconds>spec.max_seconds)errors.push(`길이 ${wav.seconds.toFixed(2)}초 > ${spec.max_seconds}초`);
 if(spec.channels!==undefined&&wav.channels!==spec.channels)errors.push(`채널 ${wav.channels}, 기대 ${spec.channels}`);
 if(spec.sample_rate!==undefined&&wav.sampleRate!==spec.sample_rate)errors.push(`샘플레이트 ${wav.sampleRate}, 기대 ${spec.sample_rate}`);
 return errors;
}

export function checkAsset(spec,read=f=>fs.readFileSync(f)){
 if(spec.min_alpha_ratio!==undefined&&!/\.png$/i.test(spec.file))return ['min_alpha_ratio는 PNG 전용'];
 let buf;
 try{buf=read(spec.file);}catch(e){return [e.code==='ENOENT'?'파일 없음':e.message];}
 const errors=spec.file.toLowerCase().endsWith('.wav')?checkWav(spec,buf):checkPng(spec,buf);
 if(spec.max_kb!==undefined&&buf.length>spec.max_kb*1024)errors.push(`용량 ${Math.ceil(buf.length/1024)}KB > ${spec.max_kb}KB`);
 return errors;
}

if(process.argv[1]&&import.meta.url===pathToFileURL(fs.realpathSync(process.argv[1])).href){
 const args=process.argv.slice(2),manifestFile=args[0],only=[];
 const procedural=args[1]==='--procedural';
 if(procedural)args.splice(1,1);
 for(let i=1;i<args.length;i++){if(args[i]==='--only'&&args[i+1])only.push(args[++i]);else{console.error(`알 수 없는 인자: ${args[i]}`);process.exit(2);}}
 if(!manifestFile){console.error('사용법: check-assets.mjs <매니페스트.json> [--only <파일>]');process.exit(2);}
 let manifest;
 try{manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));}catch(e){console.error(`매니페스트를 읽을 수 없음: ${e.message}`);process.exit(2);}
 if(!Array.isArray(manifest.assets)){console.error('매니페스트에 assets 배열이 없음');process.exit(2);}
 const targets=only.length?manifest.assets.filter(a=>only.includes(a.file)):manifest.assets;
 const missing=only.filter(f=>!manifest.assets.some(a=>a.file===f));
 if(missing.length){console.error(`매니페스트에 없는 파일: ${missing.join(', ')}`);process.exit(2);}
 let failed=false,browser,page;
 try{
 for(const spec of targets){
  let errors=[];
  if(/\.svg$/i.test(spec.file)){
   if(spec.min_alpha_ratio!==undefined)errors.push('min_alpha_ratio는 PNG 전용');
   else if(!fs.existsSync(spec.file))errors.push('파일 없음');
   else{
    const buf=fs.readFileSync(spec.file),source=buf.toString('utf8');
    if(spec.max_kb!==undefined&&buf.length>spec.max_kb*1024)errors.push('SVG 용량 초과');
    if(procedural||spec.geometry){
     if(!spec.geometry)throw Error('geometry 규격 없음: '+spec.file);
     if(source.replaceAll('\r\n','\n')!==renderGeometry(spec.geometry))errors.push('생성 결과 불일치');
    }
    if(!page){
     browser=await (await loadPlaywright()).chromium.launch();
     page=await browser.newPage();
    }
    errors.push(...await page.evaluate(inspectSvg,{source,spec}));
   }
  }else errors=checkAsset(spec);
  if(errors.length){failed=true;console.error(`FAIL ${spec.file}: ${errors.join('; ')}`);}
  else console.log(`OK ${spec.file}`);
 }
 }catch(e){console.error(e.message);process.exitCode=2;}
 finally{await browser?.close();}
 if(!process.exitCode)process.exitCode=failed?1:0;
}
