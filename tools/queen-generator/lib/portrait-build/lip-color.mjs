/** Normalize only the two photographed vermilion bands to the neutral frontal
 * photograph. Broad RGB exposure/tint differences between generated phonemes
 * are removed; texel detail, alpha and every oral/dental texel stay intact.
 * The calibrated copies are GPU inputs; archive bytes are never modified.
 */
function bandMedian(pixels,band){
 const channels=[[],[],[]];
 for(let y=band*64+12;y<band*64+52;y++)for(let x=60;x<196;x++){
  const i=(y*256+x)*4,a=pixels[i+3];if(a<240)continue;
  for(let c=0;c<3;c++)channels[c].push(pixels[i+c]*255/a);
 }
 if(channels[0].length<256)throw new RangeError('Insufficient opaque lip colour samples');
 return channels.map(values=>{values.sort((a,b)=>a-b);const n=values.length;return (values[(n-1)>>1]+values[n>>1])*.5;});
}
export function calibrateLipColors(bank,banks){
 if(bank?.version!==2)return {banks,diagnostics:null};
 const reference=bank.anchors[0].nodes.findIndex(n=>n.width===0&&n.opening===0);
 if(reference<0||banks.some(b=>!(b instanceof Uint8Array)||b.length!==256*256*4))throw new RangeError('Invalid lip colour bank');
 const target=[0,1].map(i=>bandMedian(banks[reference],i)),records=[];
 const calibrated=banks.map((source,layer)=>{
  if(layer===reference){records.push({layer,gains:[[1,1,1],[1,1,1]],median:target});return source;}
  const median=[0,1].map(band=>bandMedian(source,band));
  // Limit the correction to a photographic exposure/tint adjustment. Large
  // material mismatches must not silently become a synthetic recolouring.
  const gains=median.map((row,b)=>row.map((v,c)=>Math.max(.7,Math.min(1.3,target[b][c]/Math.max(v,1)))));
  const out=source.slice();
  for(let y=0;y<128;y++)for(let x=0;x<256;x++){
   const i=(y*256+x)*4,g=gains[y<64?0:1];
   for(let c=0;c<3;c++)out[i+c]=Math.min(source[i+3],Math.round(source[i+c]*g[c]));
  }
  records.push({layer,gains,median});return out;
 });
 return {banks:calibrated,diagnostics:{kind:'neutral-lip-colour-v1',referenceLayer:reference,target,records}};
}
