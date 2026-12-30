import {crc32,deflateSync} from 'node:zlib';
function chunk(type,data){
 const out=Buffer.alloc(12+data.length);
 out.writeUInt32BE(data.length);
 out.write(type,4);
 data.copy(out,8);
 out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);
 return out;
}
export function encodeRgb(width,height,rows){
 const header=Buffer.alloc(13);
 header.writeUInt32BE(width);header.writeUInt32BE(height,4);header[8]=8;header[9]=2;
 return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),
  chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}
