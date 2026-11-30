import {compileObservedHairCoverage,compileObservedHairCoveragePartition} from './observed-hair-coverage.mjs';
import {LIMITS} from './schema.mjs';

import {compileObservedHeadSupports,OBSERVED_HEAD_NODE_LIMIT} from './observed-head-support.mjs';
const PATCH_LIMIT=8,MAP_BYTES_LIMIT=16*1024*1024,PHOTO_BYTES_LIMIT=32*1024*1024;
const HASH=/^[a-f0-9]{64}$/;
const exact=(v,keys,label)=>{if(!v||typeof v!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(v)))throw new TypeError(`Invalid ${label}`);const own=Reflect.ownKeys(v);if(own.length!==keys.length||own.some(k=>!keys.includes(k))||keys.some(k=>!Object.hasOwn(Object.getOwnPropertyDescriptor(v,k)??{},'value')))throw new TypeError(`Unknown or missing ${label} property`);};
const integers=(v,n,lo,hi)=>Array.isArray(v)&&v.length===n&&v.every(x=>Number.isSafeInteger(x)&&x>=lo&&x<=hi);
const need=(v,message)=>{if(!v)throw new RangeError(message);};
function bindings(actual,expected){exact(actual,['meshSha256','modelSha256','calibrationSha256'],'photograph bindings');exact(expected,['meshSha256','modelSha256','calibrationSha256'],'expected photograph bindings');for(const k of Object.keys(actual))need(HASH.test(actual[k])&&actual[k]===expected[k],`Observed photograph binding differs: ${k}`);}
function compileMap(s,chartSize,patch){
 const nativeDomain=s.kind==='paired-native-confidence-transport-v2';
 exact(s,['kind','coordinateConvention','originPixelCenter','spacingPixels','size','encoding','values',...(nativeDomain?['nativeDomain']:[])],'paired material map');
 need((s.kind==='paired-reference-transport-v1'||nativeDomain)&&s.coordinateConvention==='normalized-reference-uv-displacement'&&s.encoding==='rg32f-le','Unknown observed material map');
 let domain;
 if(nativeDomain){
  const d=s.nativeDomain;exact(d,['kind','sourceSha256','reviewSha256','crop','encoding','pixels'],'native observed sampling domain');
  need(d.kind==='native-observed-sampling-domain-v1'&&d.sourceSha256===patch.sourceSha256&&HASH.test(d.reviewSha256)&&d.encoding==='u8-validity','Invalid native sampling domain provenance');
  need(integers(d.crop,4,0,2048)&&d.crop.every((v,i)=>v===patch.crop[i])&&d.pixels instanceof Uint8Array&&d.pixels.length===patch.crop[2]*patch.crop[3],'Native sampling domain crop/payload differs');
  need(d.pixels.every(v=>v===0||v===255),'Native sampling domain is binary validity, not confidence');
  for(let i=0;i<d.pixels.length;i++)need(patch.pixels[i*4+3]===0||d.pixels[i]===255,'Photograph confidence outside observed native domain');
  domain={...d,crop:d.crop.slice(),pixels:d.pixels.slice()};
 }
 need(integers(s.size,2,2,512)&&integers(s.spacingPixels,2,1,32),'Invalid observed map dimensions');
 need(Array.isArray(s.originPixelCenter)&&s.originPixelCenter.length===2&&s.originPixelCenter.every((x,i)=>Number.isFinite(x)&&x>=.5&&Number.isInteger(x-.5)&&x+(s.size[i]-1)*s.spacingPixels[i]<=chartSize[i]-.5),'Observed map outside reference chart');
 const[w,h]=s.size;need(s.values instanceof Float32Array&&s.values.length===w*h*2,'Invalid observed map payload');
 let maximumDisplacement=0,maximumGradient=0,minimumJacobian=1;
 const values=s.values.slice(),at=(x,y,k)=>values[2*(y*w+x)+k];
 for(let y=0;y<h;y++)for(let x=0;x<w;x++){
  const a=at(x,y,0),b=at(x,y,1);need(Number.isFinite(a)&&Number.isFinite(b),'Nonfinite observed map');const norm=Math.hypot(a,b);need(norm<=.05,'Observed material displacement exceeds bound');maximumDisplacement=Math.max(maximumDisplacement,norm);
  if(x===0||y===0||x===w-1||y===h-1)need(a===0&&b===0,'Observed material map boundary must be zero');
 }
 need(maximumDisplacement>0,'Empty observed material map');
 const step=s.spacingPixels.map((v,i)=>v/chartSize[i]);
 for(let y=0;y<h-1;y++)for(let x=0;x<w-1;x++)for(const[u,v]of[[0,0],[1,0],[0,1],[1,1]]){
  const dx=[0,1].map(k=>((at(x+1,y,k)-at(x,y,k))*(1-v)+(at(x+1,y+1,k)-at(x,y+1,k))*v)/step[0]);
  const dy=[0,1].map(k=>((at(x,y+1,k)-at(x,y,k))*(1-u)+(at(x+1,y+1,k)-at(x+1,y,k))*u)/step[1]);
  maximumGradient=Math.max(maximumGradient,Math.abs(dx[0])+Math.abs(dy[0]),Math.abs(dx[1])+Math.abs(dy[1]));
  const trace=dx[0]+dy[1],det=dx[0]*dy[1]-dx[1]*dy[0];minimumJacobian=Math.min(minimumJacobian,1+trace+det);
  if(det>0){const t=-trace/(2*det);if(t>0&&t<1)minimumJacobian=Math.min(minimumJacobian,1+t*trace+t*t*det);}
 }
 need(maximumGradient<=.6&&minimumJacobian>.5,'Unsafe observed material map gradient/Jacobian');
 const residualBoundPixels=maximumGradient**16/(1-maximumGradient)*maximumDisplacement*Math.max(...chartSize);
 need(residualBoundPixels<.05,'Unresolved observed material inverse');
 return {...s,...(domain?{nativeDomain:domain}:{}),originPixelCenter:s.originPixelCenter.slice(),spacingPixels:s.spacingPixels.slice(),size:s.size.slice(),values,metrics:{maximumDisplacement,maximumGradient,minimumJacobian,residualBoundPixels}};
}
function opaqueIntegral(pixels,width,height,channels=4){
 const stride=width+1,values=new Uint32Array(stride*(height+1));
 for(let y=0;y<height;y++){let row=0;for(let x=0;x<width;x++){row+=pixels[channels*(y*width+x)+channels-1]===255?0:1;values[(y+1)*stride+x+1]=values[y*stride+x+1]+row;}}
 return {contains(points){const x0=Math.floor(Math.min(...points.map(p=>p[0]))-.5),y0=Math.floor(Math.min(...points.map(p=>p[1]))-.5),x1=Math.floor(Math.max(...points.map(p=>p[0]))-.5)+2,y1=Math.floor(Math.max(...points.map(p=>p[1]))-.5)+2;if(x0<0||y0<0||x1>width||y1>height)return false;return values[y1*stride+x1]-values[y0*stride+x1]-values[y1*stride+x0]+values[y0*stride+x0]===0;}};
}
/** Validated, immutable-by-copy portrait observations. No subject identifiers or
 * fitted geometry are inferred here. Binding hashes come from the independent
 * decoder verification, not from a second copy of the archive declaration. */
export function compileObservedHeadPhotographs(descriptor,{expectedBindings,fieldsSha256,materialSha256,nodeCount,chartSize,nodeSupports}){
 exact(descriptor,['kind','bindings','fieldsSha256','materialSha256','patches'],'observed photograph descriptor');
 bindings(descriptor.bindings,expectedBindings);
 const fieldsOnly=descriptor.kind==='observed-head-no-photographs-v1';
 need((descriptor.kind==='observed-head-photographs-v2'||fieldsOnly)&&HASH.test(fieldsSha256)&&HASH.test(materialSha256)&&descriptor.fieldsSha256===fieldsSha256&&descriptor.materialSha256===materialSha256,'Observed photographic data binding differs');
 need(Number.isSafeInteger(nodeCount)&&nodeCount>=1&&nodeCount<=OBSERVED_HEAD_NODE_LIMIT&&integers(chartSize,2,1,2048),'Invalid observed photograph chart/node count');
 // Measured geometry may stand alone. Its explicit empty material descriptor
 // still binds the exact fields and renderer, but allocates no photographic atlas.
 if(fieldsOnly){need(Array.isArray(descriptor.patches)&&descriptor.patches.length===0,'Geometry-only head cannot contain photographic patches');return null;}
 need(Array.isArray(descriptor.patches)&&descriptor.patches.length>=1&&descriptor.patches.length<=PATCH_LIMIT,'Bounded observed photograph patches required');
 let photoBytes=0,mapBytes=0,mapOffset=0;
 const photoSupports=new Map();
 const patches=descriptor.patches.map((p,patchIndex)=>{
  exact(p,['nodeIndex','layer','sourceSha256','provenanceSha256','transportSha256','chartSize','crop','encoding','pixels','sampling','coverageRole','composite',...(Object.hasOwn(p,'support')?['support']:[]),...(Object.hasOwn(p,'nativeHairCoverage')?['nativeHairCoverage']:[])],'observed photograph patch');
  need(Number.isSafeInteger(p.nodeIndex)&&p.nodeIndex>=0&&p.nodeIndex<nodeCount&&p.layer==='joint-front-skin-hair','Invalid observed photograph layer/node');
  if(Object.hasOwn(p,'support')){
   const support=p.support,geometry=nodeSupports?.[p.nodeIndex];
   need(Array.isArray(nodeSupports)&&nodeSupports.length===nodeCount&&geometry?.kind==='yaw-axis-c1-bridge-v1','Measured photograph support needs its retained geometry bridge');
   const supports=nodeSupports.map((v,i)=>i===p.nodeIndex?support:v),compiled=compileObservedHeadSupports(supports);
   need(support.kind==='yaw-residual-c1-site-v1'&&['yawSign','yawFull','pitchNegativeFull','pitchPositiveFull'].every(k=>support[k]===geometry[k]),'Photograph site must retain its geometry support bounds');
   photoSupports.set(patchIndex,compiled);
  }
  need(HASH.test(p.sourceSha256)&&HASH.test(p.provenanceSha256)&&p.transportSha256===fieldsSha256,'Invalid observed photograph provenance/field binding');
  need(integers(p.chartSize,2,1,2048)&&p.chartSize.every((v,i)=>v===chartSize[i])&&integers(p.crop,4,0,2048),'Invalid observed photograph crop');
  const[x,y,w,h]=p.crop;need(w>0&&h>0&&x+w<=chartSize[0]&&y+h<=chartSize[1],'Observed photograph outside chart');
  need(p.encoding==='rgba8-premultiplied-srgb'&&p.coverageRole==='observed-material-confidence-not-output-alpha'&&p.composite==='rgb-over-preserve-existing-coverage-v1','Unknown observed photographic composite');
  photoBytes+=w*h*4;need(photoBytes<=PHOTO_BYTES_LIMIT&&p.pixels instanceof Uint8Array&&p.pixels.length===w*h*4,'Observed photograph pixel budget/length');
  let nonzero=false;for(let i=0;i<p.pixels.length;i+=4){const a=p.pixels[i+3];need(p.pixels[i]<=a&&p.pixels[i+1]<=a&&p.pixels[i+2]<=a,'Observed photograph must be premultiplied');nonzero ||= a>0;}need(nonzero,'Empty observed photograph');
  let sampling;if(p.sampling?.kind==='reference-chart-v1'){exact(p.sampling,['kind'],'reference material sampling');sampling={kind:p.sampling.kind};}else{sampling=compileMap(p.sampling,chartSize,p);mapBytes+=sampling.values.byteLength;need(mapBytes<=MAP_BYTES_LIMIT,'Observed material map budget');sampling.offset=mapOffset;mapOffset+=sampling.values.length/2;if(sampling.nativeDomain){photoBytes+=sampling.nativeDomain.pixels.byteLength;need(photoBytes<=PHOTO_BYTES_LIMIT,'Observed native domain resource budget');}}
  const nativeHairCoverage=Object.hasOwn(p,'nativeHairCoverage')?compileObservedHairCoverage(p.nativeHairCoverage,{sourceSha256:p.sourceSha256,chartSize}):null;
  if(nativeHairCoverage){photoBytes+=nativeHairCoverage.pixels.byteLength+nativeHairCoverage.confidence.byteLength;need(photoBytes<=PHOTO_BYTES_LIMIT,'Observed coverage pixel budget');}
  return {...p,...(nativeHairCoverage?{nativeHairCoverage}:{}),chartSize:p.chartSize.slice(),crop:p.crop.slice(),pixels:p.pixels.slice(),sampling,...(Object.hasOwn(p,'support')?{support:{...p.support}}:{})};
 });
 // The confidence variant presently admits one measured correspondence field.
 // Multiple independent inverse maps must not overwrite a common base UV.
 if(patches.some(p=>p.sampling.nativeDomain))need(patches.filter(p=>p.sampling.values).length===1,'Native confidence transport requires one independent map');
 // Same-node photographs must partition support explicitly. Their crop boxes
 // may overlap only where at least one confidence alpha is exactly zero.
 for(let i=0;i<patches.length;i++)for(let j=i+1;j<patches.length;j++){
  const a=patches[i],b=patches[j];if(a.nodeIndex!==b.nodeIndex)continue;const x0=Math.max(a.crop[0],b.crop[0]),y0=Math.max(a.crop[1],b.crop[1]),x1=Math.min(a.crop[0]+a.crop[2],b.crop[0]+b.crop[2]),y1=Math.min(a.crop[1]+a.crop[3],b.crop[1]+b.crop[3]);
  for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++)need(!(a.pixels[4*((y-a.crop[1])*a.crop[2]+x-a.crop[0])+3]&&b.pixels[4*((y-b.crop[1])*b.crop[2]+x-b.crop[0])+3]),'Overlapping observed photograph supports');
 }
 const coveragePartition=compileObservedHairCoveragePartition(patches,nodeSupports),coverageWeights=coveragePartition?new Float32Array(PATCH_LIMIT):null;
 const crops=new Float32Array(PATCH_LIMIT*4),atlasRects=new Float32Array(PATCH_LIMIT*4),mapGeometry=new Float32Array(PATCH_LIMIT*4),mapGrid=new Int32Array(PATCH_LIMIT*4),weights=new Float32Array(PATCH_LIMIT);
 // One compact shelf atlas owns a single sampler unit. Clamp each patch lookup
 // to its texel centres so adjacent shelves cannot affect its linear filtering.
 const widths=new Set([Math.max(...patches.map(p=>p.crop[2]))]);for(let bits=1;bits<(1<<patches.length);bits++){let width=0;for(let i=0;i<patches.length;i++)if(bits&(1<<i))width+=patches[i].crop[2];if(width>=Math.max(...patches.map(p=>p.crop[2])))widths.add(width);}
 let layout=null;for(const width of widths){let x=0,y=0,row=0,height=0;const positions=[];for(const p of patches){if(x+p.crop[2]>width){x=0;y+=row;row=0;}positions.push([x,y]);x+=p.crop[2];row=Math.max(row,p.crop[3]);height=Math.max(height,y+row);}const area=width*height;if(!layout||area<layout.area||area===layout.area&&Math.max(width,height)<Math.max(layout.width,layout.height))layout={width,height,area,positions};}
 const atlasWidth=layout.width,atlasHeight=layout.height,atlasBytes=atlasWidth*atlasHeight*4;need(Number.isSafeInteger(atlasBytes)&&atlasBytes<=PHOTO_BYTES_LIMIT,'Observed photograph atlas resource budget');
 for(const[pIndex,p]of patches.entries()){crops.set(p.crop,pIndex*4);atlasRects.set([...layout.positions[pIndex],p.crop[2],p.crop[3]],pIndex*4);if(p.sampling.values){mapGeometry.set([...p.sampling.originPixelCenter,...p.sampling.spacingPixels],pIndex*4);mapGrid.set([...p.sampling.size,p.sampling.offset,p.sampling.nativeDomain?2:1],pIndex*4);}}
 const atlasPixels=new Uint8Array(atlasWidth*atlasHeight*4);for(const[i,p]of patches.entries())for(let y=0;y<p.crop[3];y++)atlasPixels.set(p.pixels.subarray(y*p.crop[2]*4,(y+1)*p.crop[2]*4),((atlasRects[i*4+1]+y)*atlasWidth+atlasRects[i*4])*4);
 const atlas={width:atlasWidth,height:atlasHeight,pixels:atlasPixels};
 return {patches,chartSize:chartSize.slice(),count:patches.length,crops,atlasRects,mapGeometry,mapGrid,weights,coverageWeights,coveragePartition:Boolean(coveragePartition),atlas,photoBytes,mapBytes,atlasBytes,
  releaseUploadData(){
   atlas.pixels=undefined;
   for(const patch of patches){
    patch.pixels=undefined;
    patch.sampling.values=undefined;
    if(patch.sampling.nativeDomain)patch.sampling.nativeDomain.pixels=undefined;
    if(patch.nativeHairCoverage){
     patch.nativeHairCoverage.pixels=undefined;
     patch.nativeHairCoverage.confidence=undefined;
    }
   }
  },
  referenceFields(reference){need(reference instanceof Float32Array&&reference.length>=8&&reference.length<=LIMITS.vertices*2&&reference.length%2===0&&reference.every(Number.isFinite),'Invalid observed reference fields');const vertices=reference.length/2,rows=Math.ceil((vertices+mapOffset)/vertices),bytes=vertices*rows*8;need(Number.isSafeInteger(bytes)&&bytes<=MAP_BYTES_LIMIT+reference.byteLength*2,'Observed reference texture padding budget');const values=new Float32Array(vertices*rows*2);values.set(reference);for(const p of patches)if(p.sampling.values)values.set(p.sampling.values,reference.length+p.sampling.offset*2);return {values,width:vertices,height:rows};},
  setWeights(nodeWeights,yaw,pitch){need(nodeWeights instanceof Float64Array&&nodeWeights.length===nodeCount&&nodeWeights.every(v=>Number.isFinite(v)&&v>=0&&v<=1),'Invalid observed material weights');if(photoSupports.size||coveragePartition)need(Number.isFinite(yaw)&&Number.isFinite(pitch)&&Math.abs(yaw)<=1&&Math.abs(pitch)<=1,'Explicit normalized controls required for measured photograph site');weights.fill(0);for(const[i,p]of patches.entries())weights[i]=photoSupports.has(i)?photoSupports.get(i).evaluate(yaw,pitch)[p.nodeIndex]:nodeWeights[p.nodeIndex];if(coveragePartition){coverageWeights.fill(0);const w=coveragePartition.evaluate(yaw,pitch);for(let i=0;i<w.length;i++)coverageWeights[coveragePartition.indices[i]]=w[i];}return weights;},
  validateBaseCoverage(basePixels){
   need(basePixels instanceof Uint8Array&&basePixels.length===chartSize[0]*chartSize[1]*4,'Invalid observed base coverage');const base=opaqueIntegral(basePixels,...chartSize);
   for(const p of patches){const s=p.sampling;if(!s.values)continue;const[w,h]=s.size,photo=s.nativeDomain?opaqueIntegral(s.nativeDomain.pixels,p.crop[2],p.crop[3],1):opaqueIntegral(p.pixels,p.crop[2],p.crop[3]);
    for(let y=0;y<h-1;y++)for(let x=0;x<w-1;x++){
     const starts=[],ends=[];let active=false;for(const[dx,dy]of[[0,0],[1,0],[0,1],[1,1]]){const i=2*((y+dy)*w+x+dx),vx=s.values[i],vy=s.values[i+1];active ||= vx!==0||vy!==0;const q=[s.originPixelCenter[0]+(x+dx)*s.spacingPixels[0],s.originPixelCenter[1]+(y+dy)*s.spacingPixels[1]];starts.push(q);ends.push([q[0]+vx*chartSize[0],q[1]+vy*chartSize[1]]);}
     if(!active)continue;
     // Bilinear cell positions and every weighted transport phase stay inside
     // the convex hull of these corners. An opaque rectangle bounds the hull,
     // including the four neighbouring texels used by GPU linear sampling.
     const baseOpaque=base.contains([...starts,...ends]),photoOpaque=photo.contains(ends.map(q=>[q[0]-p.crop[0],q[1]-p.crop[1]]));
     need(baseOpaque&&photoOpaque,`Observed transport crosses uncertain material coverage: patch ${patches.indexOf(p)}, cell ${x}/${y}, base ${baseOpaque}, photo ${photoOpaque}`);
    }
   }
  }

 };
}
