import {rgbaChart} from './makeup-texture.mjs';

/** A rigid photographed object, with independently sampled lip/skin beneath
 * it. The two payloads are side by side in the first half of an atlas tile. */
export const NATIVE_LABIAL_ATTACHMENT='photographic-labial-attachment-v2';
export const LABIAL_ATTACHMENT_UNIFORMS=['labialEntry','labialBand','labialMotionGain'];

export function withNativeLabialAttachment(source){
 const replace=(from,to)=>{
  if(source.split(from).length!==2)throw Error('Native labial attachment shader hook differs: '+from);
  source=source.replace(from,to);
 };
 const start=source.indexOf('float labialMask(vec2 q)');
 const maskEnd=source.indexOf('\n}',start)+2;
 if(start<0||maskEnd<2)throw Error('Missing native labial attachment material hook');
 const legacy='if(labialAttachmentEnabled&&!top){float clear=1.-smoothstep(.024,.050,abs(lipX-labialPath[0].x));vec4 neighbors=.5*(material(lipX-.070,(64.5+63.*tissue)/256.)+material(lipX+.070,(64.5+63.*tissue)/256.));lip=mix(lip,neighbors,clear);}';
 source=source.slice(0,start)+`uniform vec2 labialEntry; // penetration point on the posed reference surface
uniform vec2 labialBand; // reference atlas abscissa and depth within the lower vermilion
uniform float labialMotionGain;
vec2 labialChartUV(vec2 p){return vec2(dot(labialUVX.xy,p)+labialUVX.z,dot(labialUVY.xy,p)+labialUVY.z);}
vec4 labialObject(vec2 uv,bool clean){
 if(any(lessThan(uv,vec2(0.)))||any(greaterThan(uv,vec2(1.))))return vec4(0.);
 return texture(tiles,vec3(.5*uv+vec2(clean?.5:0.,0.),float(labialTexture)));
}
`+source.slice(maskEnd);
 replace('if(labialAttachmentEnabled){float oldMask=labialMask(q);vec4 clearPhoto=.5*(texture(restImage,sourceUV(q+vec2(.055,0.)))+texture(restImage,sourceUV(q-vec2(.055,0.))));photo=mix(photo,clearPhoto,oldMask);}', '');
 replace(legacy,'');
 const body=source.indexOf(' if(labialAttachmentEnabled){\n  // A photographed metal piece');
 const tail=source.indexOf('\n }',body)+3;
 if(body<0||tail<3)throw Error('Missing labial attachment compositing hook');
 // Find the new column of the same lower-lip material. Use the measured
 // aperture and its F/V correction at that column, then undo the lip warp.
 const render=` vec4 metal=vec4(0.);
 if(labialAttachmentEnabled&&abs(localPoint.x-labialEntry.x)<.24){
  float lo=labialEntry.x-.20,hi=labialEntry.x+.20;
  for(int i=0;i<14;i++){float mid=(lo+hi)*.5;if(outerChartX(mid,false)<labialBand.x)lo=mid;else hi=mid;}
  float x=(lo+hi)*.5;
  vec2 outerEntry=outerBounds(x);
  vec2 liveEntry=innerBounds(flexCornerX(x),true)+centreShift*(1.-smoothstep(0.,.5,abs(x)));
  if(apertureRibbonActive&&apertureRibbonDomain(flexCornerX(x))){
   vec3 value=mobileDepthAperture(x,aa);
   liveEntry=value.xy;
   vec2 correction=mobileSpeechContact(vec2(x,0.),liveEntry,outerEntry,value.z).xy;
   liveEntry+=correction;outerEntry+=correction;
  }
  float height=max(0.,outerEntry.y-liveEntry.y);
  vec2 livePoint=mix(labialEntry,physicalLipPoint(vec2(x,liveEntry.y+height*labialBand.y)),labialMotionGain);
  metal=labialObject(labialChartUV(localPoint-livePoint+labialEntry),false);
 }`;
 source=source.slice(0,body)+render+source.slice(tail);
 // Both tissue contributions must be ring-free before their low-opening
 // handover. Apply the rigid object after this handover at unit opacity.
 replace('if(bankCrossfade){vec4 background=texture(restImage,sourceUV(localPoint));color+=background*(1.-color.a);}',`if(bankCrossfade){
  vec4 background=texture(restImage,sourceUV(localPoint));
  color=mix(background,color+background*(1.-color.a),labialMotionGain);
 }
 color=metal+color*(1.-metal.a);`);
 return source;
}

/** Composite the source-clean plate in reference coordinates, before any
 * surface projection. Keep the original source and all face alpha unchanged. */
export function cleanLabialReference(photo, tile, box, width=768, height=768){
 const chart=rgbaChart(tile,256,256);
 if(!chart||!(photo instanceof Uint8Array)||photo.length!==width*height*4)throw new RangeError('Invalid labial head plate');
 const out=photo.slice();
 const [left,top,w,h]=chart.rect,[x0,y0,x1,y1]=box;
 function sample(x,y,c){
  if(x<128||x>=256||y<0||y>=128||x<left||y<top||x>=left+w||y>=top+h)return 0;
  return chart.pixels[((y-top)*w+x-left)*4+c];
 }
 for(let y=Math.max(0,Math.ceil(y0));y<Math.min(height,y1);y++)for(let x=Math.max(0,Math.ceil(x0));x<Math.min(width,x1);x++){
  // The source box describes edges in pixel-centre coordinates.
  const u=127.5+128*(x-x0)/(x1-x0),v=-.5+128*(y-y0)/(y1-y0);
  const i=Math.floor(u),j=Math.floor(v),a=u-i,b=v-j;
  const at=c=>(1-b)*((1-a)*sample(i,j,c)+a*sample(i+1,j,c))+b*((1-a)*sample(i,j+1,c)+a*sample(i+1,j+1,c));
  const k=(y*width+x)*4,mass=at(3)/255,skin=photo[k+3]/255;
  if(mass>0)for(let c=0;c<3;c++)out[k+c]=Math.min(photo[k+3],Math.round(photo[k+c]*(1-mass)+at(c)*skin));
 }
 return out;
}
