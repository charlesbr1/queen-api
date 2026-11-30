/** Photographed enamel support shared by vertical and posterior completion.
 * These runs must be measured before either operation invents crown pixels. */
export function observedUpperCrownRuns(src,end){
 if(!(src instanceof Uint8Array)||src.length!==256*256*4||!Number.isInteger(end)||end<128||end>255)throw new RangeError('Invalid photographed upper crown material');
 const enamel=(x,y)=>isObservedUpperEnamel(src,x,y);
 const roots=new Int16Array(256).fill(-1),runs=new Int16Array(256);
 const minimumCrownRun=6;
 for(let x=0;x<256;x++)for(let y=128;y<=end-minimumCrownRun+1;y++)if(enamel(x,y)){
  let last=y+1;while(last<=end&&enamel(x,last))last++;
  if(last-y>=minimumCrownRun){roots[x]=y;runs[x]=last-y;break;}
  y=last;
 }
 return {roots,runs};
}

/** The same photographed enamel predicate for full crowns and short contacts.
 * The six-row qualification above remains mandatory for lateral donors. */
export function isObservedUpperEnamel(src,x,y){
 const k=(y*256+x)*4,a=src[k+3],r=src[k]/Math.max(a,1),g=src[k+1]/Math.max(a,1),b=src[k+2]/Math.max(a,1);
 return a>210&&g>.23&&g>.76*r&&b>.60*r;
}
export function upperEnamelContinuationReach(bank){
 if(!Number.isFinite(bank.oralDepth)||bank.oralDepth<=0)throw new RangeError('Positive oral material depth required');
 return Math.round(.085/bank.oralDepth*127);
}
/** Photograph-derived lower edge for shading tissue beneath the upper teeth.
 * Measure before completion; rendered alpha must not feed back into this edge. */
export function observedUpperTissueBoundary(bank,source){
 if(!(source instanceof Uint8Array)||source.length!==256*256*4)throw new TypeError('Photographed upper tissue required');
 const split=bank.anchors?.[0]?.oralPartition?.splitY;
 if(!Number.isFinite(split)||!Number.isFinite(bank.oralOrigin))throw new RangeError('Upper tissue partition required');
 const end=Math.min(255,Math.ceil(128+(split-bank.oralOrigin)/.65*127)+2),edge=new Int16Array(256).fill(-1);
 for(let x=32;x<224;x++)for(let y=128;y<=end;y++){
  const k=(y*256+x)*4,a=source[k+3];if(a<128)continue;
  const r=source[k]*255/a,g=source[k+1]*255/a,b=source[k+2]*255/a;
  if(g>65&&b>50&&r<1.42*g)edge[x]=y;
 }
 return edge;
}
