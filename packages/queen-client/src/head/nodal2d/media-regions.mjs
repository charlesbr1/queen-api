const need=(ok,message)=>{if(!ok)throw new RangeError(message);};
const ints=(v,n)=>Array.isArray(v)&&v.length===n&&v.every(Number.isSafeInteger);

/** Lossless atlas regions copied back to their original pixel coordinates.
 * No scaling, rotation or interpolation is permitted by this storage contract.
 * Runtime feature coordinates and shader sampling therefore remain unchanged.
 */
export function validateMediaRegions(size,regions,destinationSize){
 need(ints(size,2)&&size.every(v=>v>0&&v<=768),'Invalid regional atlas size');
 need(ints(destinationSize,2)&&destinationSize.every(v=>v>0&&v<=768),'Invalid regional destination size');
 need(Array.isArray(regions)&&regions.length>0&&regions.length<=4,'One to four image regions required');
 for(const r of regions){
  need(r&&Object.keys(r).sort().join(',')==='destination,source','Unknown image region fields');
  need(ints(r.source,4)&&ints(r.destination,2),'Integer image region coordinates required');
  const[x,y,w,h]=r.source,[dx,dy]=r.destination;
  need(x>=0&&y>=0&&w>0&&h>0&&x+w<=size[0]&&y+h<=size[1],'Image region exceeds atlas');
  need(dx>=0&&dy>=0&&dx+w<=destinationSize[0]&&dy+h<=destinationSize[1],'Image region exceeds destination');
 }
 for(let i=0;i<regions.length;i++)for(let j=0;j<i;j++){
  const a=regions[i],b=regions[j],overlap=(p,q)=>p[0]<q[0]+q[2]&&q[0]<p[0]+p[2]&&p[1]<q[1]+q[3]&&q[1]<p[1]+p[3];
  need(!overlap(a.source,b.source),'Overlapping atlas regions');
  need(!overlap([...a.destination,...a.source.slice(2)],[...b.destination,...b.source.slice(2)]),'Overlapping destination regions');
 }
 return {size:size.slice(),regions:regions.map(r=>({source:r.source.slice(),destination:r.destination.slice()}))};
}
