// The fixed dental plane otherwise becomes a bright slit at tiny apertures.
// Keep the photographed contact during early opening, reaching full oral
// visibility at opening .25. Calibrated on Vesper; other v2 banks still need QA.
export const HEAD_ORAL_REVEAL_MASS = .5;

/** Diagnostic comparison of photographed oral luminance across widths.
 * The fixed dental material must NOT be multiplied by this proxy: lips move
 * across the sampled band and dark/transparent pixels describe occlusion,
 * not a change in enamel brightness. Retained for archive analysis only.
 * Input is premultiplied RGBA, exactly as uploaded to the GPU. */
export function measureMouthBankUpperVisibility(bank,tiles){
 let offset=0;
 return bank.anchors.map(anchor=>{
  const result={index:anchor.index,samples:0,factors:[1,1,1]};
  if(bank.version!==2||!anchor.oralPartition){offset+=anchor.nodes.length;return result;}
  const sources=[-1,0,1].map(width=>tiles[offset+anchor.nodes.findIndex(n=>n.width===width&&n.opening===1)]);
  offset+=anchor.nodes.length;
  if(sources.some(p=>!(p instanceof Uint8Array)||p.length!==256*256*4))throw Error('Invalid oral visibility material');
  const fallback=anchor.oralFallbackRgb.reduce((s,v,i)=>s+v*[.2126,.7152,.0722][i],0),sum=[0,0,0];let denominator=0;
  for(let y=128;y<256;y++){
   const localY=bank.oralOrigin+(y-128)*bank.oralDepth/127;
   if(localY>=anchor.oralPartition.splitY-bank.oralDepth/127)continue;
   for(let x=0;x<256;x++){
    if(Math.abs(-.65+x*1.3/255)>.2)continue;
    const i=(y*256+x)*4,alpha=sources[1][i+3];if(alpha<.95*255)continue;
    const r=sources[1][i]/alpha,g=sources[1][i+1]/alpha,b=sources[1][i+2]/alpha,luma=.2126*r+.7152*g+.0722*b;
    if(luma<.45||Math.max(r,g,b)-Math.min(r,g,b)>.12)continue;
    result.samples++;denominator+=luma-fallback;
    for(let w=0;w<3;w++){
     const p=sources[w],a=p[i+3]/255;
     sum[w]+=(.2126*p[i]+.7152*p[i+1]+.0722*p[i+2])/255-fallback*a;
    }
   }
  }
  // Insufficient clear neutral oral material cannot establish an attenuation.
  if(result.samples>=20&&denominator>1e-6)result.factors[0]=Math.max(0,Math.min(1,sum[0]/denominator));
  return result;
 });
}

export function mouthBankUpperVisibility(factors,width){
 if(factors.length!==3||factors.some(v=>!Number.isFinite(v)||v<0||v>1)||!Number.isFinite(width))throw Error('Invalid oral visibility');
 const w=Math.max(-1,Math.min(1,width)),i=w<0?0:1,t=w<0?w+1:w;
 return factors[i]*(1-t)+factors[i+1]*t;
}
