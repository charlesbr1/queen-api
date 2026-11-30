import {validateNeckRig} from './neck-mesh.mjs';
import {validateCervicalVolume} from './cervical-volume.mjs';
import {validateSkinKey,validateBodyLighting} from './body-lighting.mjs';
import {validateHairRibbon} from './hair-ribbon.mjs';
import {validateNeckSkinContact} from './neck-skin-contact.mjs';
const need=(v,m)=>{if(!v)throw new RangeError('Queen body foundation: '+m);};
const exact=(o,keys)=>need(o&&typeof o==='object'&&!Array.isArray(o)&&Object.keys(o).sort().join(',')===keys.slice().sort().join(','),'fields');
export const isBodyCut=name=>name==='cut'||name==='alternateCut';
export function validateBodyFoundation(d){
 const hasNeckContact=d!=null&&Object.hasOwn(d,'neckSkinContact');
 exact(d,['schema','version','id','portraitRgbSha256','size','rig','anatomy','skinKey','lighting','guideModel','images','provenance',...(d?.version===2?['hair']:[]),...(hasNeckContact?['neckSkinContact']:[])]);
 need(d.schema==='queen.body.foundation'&&[1,2].includes(d.version),'format');need(/^[a-z0-9][a-z0-9._-]{0,95}$/.test(d.id),'identity');
 need(/^[a-f0-9]{64}$/.test(d.portraitRgbSha256),'portrait binding');
 need(Array.isArray(d.size)&&d.size.length===2&&d.size.every(x=>Number.isInteger(x)&&x>=768&&x<=1536),'chart');
 validateNeckRig(d.rig);validateCervicalVolume(d.anatomy);validateSkinKey(d.skinKey);validateBodyLighting(d.lighting);
 if(hasNeckContact)validateNeckSkinContact(d.neckSkinContact);
 need(d.rig.profile[0][0]>=640&&d.rig.profile.at(-1)[0]<=d.size[1]&&d.rig.profile.every(p=>p[2]<=d.size[0]),'neck bounds');
 need(d.anatomy.profile[0][0]<=d.rig.profile[0][0]&&d.anatomy.profile.at(-1)[0]>=d.rig.profile.at(-1)[0],'anatomy coverage');
 const hair=d.version===2?d.hair:[];need(Array.isArray(hair)&&hair.length>=(d.version===2?1:0)&&hair.length<=8,'hair count');const hairNames=new Set(),hairIds=new Set();
 for(const h of hair){validateHairRibbon(h);need(!hairNames.has(h.image)&&!hairIds.has(h.id),'duplicate hair');hairNames.add(h.image);hairIds.add(h.id);}
 const alternate=d.images?.alternateCut!==undefined?['alternateCut','alternateSkinGuide']:[];
 need(d.guideModel==='skin-unmix-v1','guide');exact(d.images,['neck','cut','skinGuide',...alternate,...hairNames]);const ids=new Set();let pixels=0;
 for(const [name,p]of Object.entries(d.images)){
  exact(p,['chunk','rect','encoding']);need(Number.isSafeInteger(p.chunk)&&p.chunk>0&&!ids.has(p.chunk),'image binding');ids.add(p.chunk);
  need(Array.isArray(p.rect)&&p.rect.length===4&&p.rect.every(Number.isInteger),'rectangle');const[x,y,w,h]=p.rect;
  need(x>=0&&y>=640&&w>0&&h>0&&x+w<=d.size[0]&&y+h<=d.size[1],'face exclusion / bounds');
  need(p.encoding===(isBodyCut(name)?'premultiplied-rgba8-rle':'webp90'),'encoding');
  if(hairNames.has(name))need(y<=740&&x+w<=768,'hair root chart');
  else if(name!=='neck')need(x+w<=768&&y+h<=768,'native chart');
  else need(d.rig.profile.every(([row,l,r])=>row>=y&&row<=y+h&&l>=x&&r<=x+w),'skin coverage');pixels+=w*h;
 }
 for(const [name,original] of [['alternateCut','cut'],['alternateSkinGuide','skinGuide']]){
  if(d.images[name])need(d.images[name].rect.every((v,i)=>v===d.images[original].rect[i]),'alternate photo registration');
 }
 need(pixels<=1024*1024,'pixel budget');exact(d.provenance,['recipeSha256']);need(/^[a-f0-9]{64}$/.test(d.provenance.recipeSha256),'provenance');return d;
}
/** Exact planar runs for numeric mask fields. These bytes are not photographs. */
export function encodeBodyMask(pixels){
 need(pixels instanceof Uint8Array&&pixels.length>0&&pixels.length%4===0,'mask pixels');const count=pixels.length/4,out=[];
 for(let channel=0;channel<4;channel++){let i=0;while(i<count){const value=pixels[4*i+channel];let n=1;while(i+n<count&&n<65535&&pixels[4*(i+n)+channel]===value)n++;out.push(n&255,n>>8,value);i+=n;}}
 return Uint8Array.from(out);
}
export function decodeBodyMask(bytes,width,height,{validateOnly=false}={}){
 need(bytes instanceof Uint8Array&&bytes.length%3===0&&Number.isSafeInteger(width)&&Number.isSafeInteger(height)&&width>0&&height>0&&width*height<=1024*1024,'mask size');
 const count=width*height,out=validateOnly?undefined:new Uint8Array(count*4);
 let cursor=0;
 for(let channel=0;channel<4;channel++){
  let i=0;
  while(i<count){
   need(cursor+3<=bytes.length,'truncated mask');
   const n=bytes[cursor]+256*bytes[cursor+1],v=bytes[cursor+2];
   cursor+=3;
   need(n>0&&i+n<=count,'mask run');
   if(out)for(let j=0;j<n;j++)out[4*(i+j)+channel]=v;
   i+=n;
  }
 }
 need(cursor===bytes.length,'trailing mask');
 return out;
}
