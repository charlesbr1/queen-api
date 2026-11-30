import {crc32,inflateSync} from 'node:zlib';
import {readEncodedImageDimensions} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import {isBodyCut} from '../../../../packages/queen-client/src/body/body-foundation.mjs';
const need=(value,message)=>{if(!value)throw Error('Body master: '+message);};

/** Validate the accepted PNG subset before any inference or encoding. This
 * checks dimensions, complete chunks, CRCs and bounded filtered scanlines. */
export function validateBodyMaster(bytes,rect,role){
 const {width,height}=readEncodedImageDimensions(bytes,'image/png');
 need(width===rect[2]&&height===rect[3]&&width<=1536&&height<=1536,'unregistered PNG dimensions');
 const type=bytes[25],mask=isBodyCut(role)||role==='skinMask';
 need(bytes[24]===8&&([2,6].includes(type)||(mask&&type===0)),'8-bit RGB/RGBA PNG or grayscale mask required');
 need(bytes[26]===0&&bytes[27]===0&&bytes[28]<=1,'PNG compression/filter/interlace');
 const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength),data=[];let pos=8,ended=false;
 while(pos<bytes.length){
  need(pos+12<=bytes.length,'truncated PNG chunk');const length=view.getUint32(pos),end=pos+12+length;
  need(end<=bytes.length,'truncated PNG data');const name=String.fromCharCode(...bytes.subarray(pos+4,pos+8));
  need(crc32(bytes.subarray(pos+4,pos+8+length))===view.getUint32(pos+8+length),'PNG CRC mismatch');
  need(name!=='IHDR'||pos===8,'duplicate PNG header');
  if(name==='IDAT')data.push(bytes.subarray(pos+8,pos+8+length));
  pos=end;if(name==='IEND'){need(length===0&&pos===bytes.length,'PNG end / trailing data');ended=true;break;}
 }
 need(ended&&data.length>0,'incomplete PNG');
 const channels=type===6?4:type===2?3:1,passes=bytes[28]?[[0,0,8,8],[4,0,8,8],[0,4,4,8],[2,0,4,4],[0,2,2,4],[1,0,2,2],[0,1,1,2]]:[[0,0,1,1]];
 const rows=passes.map(([x,y,dx,dy])=>{const w=Math.max(0,Math.ceil((width-x)/dx)),h=Math.max(0,Math.ceil((height-y)/dy));return{bytes:1+w*channels,count:w?h:0};});
 const expected=rows.reduce((n,r)=>n+r.bytes*r.count,0);let filtered;
 try{filtered=inflateSync(Buffer.concat(data),{maxOutputLength:expected});}catch(error){throw new Error('Body master: invalid PNG scanline stream',{cause:error});}
 need(filtered.length===expected,'PNG scanline length');let offset=0;
 for(const row of rows)for(let y=0;y<row.count;y++){need(filtered[offset]<=4,'PNG scanline filter');offset+=row.bytes;}
 return {width,height};
}
