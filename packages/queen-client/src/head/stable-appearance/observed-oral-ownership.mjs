import {validateBuccalBoundary,buccalBoundaryY} from './observed-buccal-support.mjs';

const need=(v,m)=>{if(!v)throw new RangeError(m);};
const exact=(v,keys)=>need(v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===keys.length&&keys.every(k=>Object.hasOwn(v,k)),'Unknown or missing anatomical ownership field');
const sha=s=>need(typeof s==='string'&&/^[a-f0-9]{64}$/.test(s),'Bound anatomical source evidence required');
const point=p=>Array.isArray(p)&&p.length===2&&p.every(v=>Number.isFinite(v)&&Math.abs(v)<=4);
const inBounds=(p,b)=>p[0]>=b[0]&&p[0]<=b[2]&&p[1]>=b[1]&&p[1]<=b[3];

/** Lower enamel ownership uses its measured rigid attachment directly. Only
 * exclusion of upper soft tissue depends on the separate upper projection. */
export function validateOralOwnershipPrerequisites(bank){
 const scene=bank?.preparedMaterials,roles=scene?.anatomicalOwnership;
 if(!roles)return;
 need(bank.observedClosedContact&&bank.observedMobileLabial,'Anatomical ownership requires measured closed contact and live aperture');
 need(!roles.softExclusions.length||scene.upperArcadeProjection,'Upper soft ownership requires the bound upper projection');
}
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]);
const on=(a,b,c)=>cross(a,b,c)===0&&c[0]>=Math.min(a[0],b[0])&&c[0]<=Math.max(a[0],b[0])&&c[1]>=Math.min(a[1],b[1])&&c[1]<=Math.max(a[1],b[1]);
const intersects=(a,b,c,d)=>{const x=cross(a,b,c),y=cross(a,b,d),z=cross(c,d,a),w=cross(c,d,b);return(x*y<0&&z*w<0)||on(a,b,c)||on(a,b,d)||on(c,d,a)||on(c,d,b);};
export function validateOwnershipCurve(curve,bounds){
 need(Array.isArray(curve)&&curve.length>=2&&curve.length<=128,'Bounded observed ownership curve required');
 need(curve.every((p,i)=>point(p)&&inBounds(p,bounds)&&(!i||p[0]>curve[i-1][0])),'Ordered ownership curve must remain in its photograph');return curve;
}
export function ownershipCurveY(curve,x){
 if(!Number.isFinite(x)||x<curve[0][0]||x>curve.at(-1)[0])return null;
 let i=0;while(i<curve.length-2&&x>curve[i+1][0])i++;
 const t=(x-curve[i][0])/(curve[i+1][0]-curve[i][0]);return curve[i][1]*(1-t)+curve[i+1][1]*t;
}
/** Meet two independently observed photographs only on their common span.
 * The source owner contour/mask remains complete. Clipped joins describe soft
 * tissue continuation, never an enamel crop or an extrapolated source point. */
export function lowerTissueIntersection(owner,lower,canonical){
 const domain=canonical.partition?.lower,registration=canonical.registration?.lower;
 need(domain?.length>=2&&point(registration)&&point(lower.registration),'Lower tissue continuation requires its canonical partition and registration');
 const delta=registration.map((q,i)=>q-lower.registration[i]);
 const ownerEndpoints=[owner.upperBoundary[0],owner.upperBoundary.at(-1)].map(p=>p.map((q,i)=>q-lower.registration[i]+registration[i]));
 const domainRange=[domain[0][0],domain.at(-1)[0]],range=[Math.max(domainRange[0],ownerEndpoints[0][0]),Math.min(domainRange[1],ownerEndpoints[1][0])];
 need(Math.fround(range[0])<Math.fround(range[1]),'Lower tissue and acquired owner require a nonzero observed intersection');
 const joins=range.map(x=>{
  // Exact endpoint reuse avoids round-off moving a query outside its source.
  const edge=ownerEndpoints.find(p=>p[0]===x);
  if(edge)return edge.slice();
  const y=ownershipCurveY(owner.upperBoundary,x-delta[0]);
  need(y!==null,'Lower tissue join cannot extrapolate its acquired source');
  return[x,y+delta[1]];
 });
 return{ownerEndpoints,domainRange,range,joins};
}
export function pointInOwnershipRegion(p,polygon){
 let inside=false;for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
  const a=polygon[j],b=polygon[i];if(on(a,b,p))return true;
  if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
 }return inside;
}
function validateRegion(poly,bounds,boundary){
 need(Array.isArray(poly)&&poly.length>=3&&poly.length<=128&&poly.every(p=>point(p)&&inBounds(p,bounds)),'Bounded native mobile region required');
 need(new Set(poly.map(p=>p.join(','))).size===poly.length,'Mobile region vertices must be unique');
 let area=0;for(let i=0;i<poly.length;i++){
  const a=poly[i],b=poly[(i+1)%poly.length];area+=a[0]*b[1]-b[0]*a[1];
  for(let j=i+1;j<poly.length;j++){if(j===i+1||(i===0&&j===poly.length-1))continue;need(!intersects(a,b,poly[j],poly[(j+1)%poly.length]),'Mobile region self-intersects');}
  const ts=[0,1];if(a[0]!==b[0])for(const q of [...boundary.upper,...boundary.lower]){const t=(q[0]-a[0])/(b[0]-a[0]);if(t>0&&t<1)ts.push(t);}
  for(const t of ts){const p=a.map((v,k)=>v+(b[k]-v)*t);need(p[0]>=boundary.upper[0][0]&&p[0]<=boundary.upper.at(-1)[0],'Mobile region leaves observed aperture span');const u=buccalBoundaryY(boundary.upper,p[0]),l=buccalBoundaryY(boundary.lower,p[0]);need(p[1]>=u-1e-12&&p[1]<=l+1e-12,'Mobile region leaves its observed visibility boundary');}
 }need(area!==0,'Mobile region has zero area');
}
/** Source domains and material ownership are distinct from the live aperture.
 * This optional contract never changes a photograph, dental datum or command. */
export function validateOralAnatomicalOwnership(value,scene){
 exact(value,['kind','evidenceSha256','lowerArcades','cavityDomains','mobileLabial','softExclusions']);need(value.kind==='observed-oral-anatomical-ownership-v1','Explicit anatomical ownership version required');sha(value.evidenceSha256);
 const by=new Map(scene.observations.map(o=>[o.id,o]));
 const rows=(key,max)=>{const a=value[key];need(Array.isArray(a)&&a.length<=max,'Bounded anatomical ownership records required');need(new Set(a.map(r=>r.observation)).size===a.length,'Duplicate anatomical ownership source');return a;};
 const source=r=>{sha(r.evidenceSha256);const o=by.get(r.observation);need(o,'Anatomical ownership source is missing');return o;};
 for(const r of rows('lowerArcades',16)){exact(r,['observation','upperBoundary','evidenceSha256']);const o=source(r);need(o.role==='support'&&o.plate==='lower','Whole lower owner must be an acquired lower plate');validateOwnershipCurve(r.upperBoundary,o.texture.bounds);const cut=ownershipCurveY(r.upperBoundary,o.registration[0]);need(cut!==null&&o.registration[1]>=cut,'Lower incisal datum leaves owner domain');}
 // Independent observed sources need a real overlap. The tissue continuation
 // ends at that overlap; acquired enamel outside it retains its exact mask.
 for(const view of scene.views??[]){
  const canonical=by.get(view.canonicalObservation),owner=value.lowerArcades.find(r=>r.observation===view.support?.lower);
  if(!canonical?.nativeChartSha256||!owner)continue;
  lowerTissueIntersection(owner,by.get(owner.observation),canonical);
 }
 for(const r of rows('cavityDomains',32)){exact(r,['observation','lowerBoundary','evidenceSha256']);const o=source(r);need(o.role==='articulated','Cavity sampling domain requires an articulated photograph');validateOwnershipCurve(r.lowerBoundary,o.texture.bounds);}
 for(const r of rows('mobileLabial',32)){exact(r,['observation','boundary','regions','evidenceSha256']);const o=source(r);need(o.role==='articulated'&&scene.views?.some(v=>v.canonicalObservation===o.id),'Mobile labial source must be the canonical photograph of an acquired view');validateBuccalBoundary(r.boundary);need([...r.boundary.upper,...r.boundary.lower].every(p=>inBounds(p,o.texture.bounds)),'Mobile boundary leaves its photograph');need(Array.isArray(r.regions)&&r.regions.length>0&&r.regions.length<=4,'Bounded mobile labial regions required');for(const p of r.regions)validateRegion(p,o.texture.bounds,r.boundary);}
 need(scene.observations.length+value.mobileLabial.length<=64,'Anatomical GPU atlas resource limit');
 for(const r of rows('softExclusions',16)){exact(r,['observation','softObservation','evidenceSha256']);const o=source(r),s=by.get(r.softObservation);need(o.role==='support'&&o.plate==='upper'&&o.wholeUpperArcade&&s?.role==='buccal','Exclusive soft role requires a whole upper photograph and buccal source');need(o.sourceRgbSha256===s.sourceRgbSha256&&o.generationSha256===s.generationSha256,'Soft exclusion requires the same acquired photograph');need(o.viewPose.every((v,i)=>v===s.viewPose[i]),'Soft exclusion requires the same acquired view');}
 return value;
}
export function compileOralAnatomicalOwnership(scene,pixels){
 const declared=scene.anatomicalOwnership;if(!declared)return null;validateOralAnatomicalOwnership(declared,scene);
 const v=structuredClone(declared);
 const by=new Map(scene.observations.map(o=>[o.id,o])),maps=Object.fromEntries(['lowerArcades','cavityDomains','mobileLabial','softExclusions'].map(k=>[k,new Map(v[k].map(r=>[r.observation,r]))]));
 const bytes=o=>{const t=o.texture;need(Number.isSafeInteger(t.width)&&Number.isSafeInteger(t.height)&&t.width>=2&&t.height>=2&&t.width<=2048&&t.height<=2048,'Bounded anatomical source dimensions required');return t.width*t.height*4;};
 const totalBytes=scene.observations.reduce((s,o)=>s+bytes(o),0)+v.mobileLabial.reduce((s,r)=>s+bytes(by.get(r.observation)),0);
 need(totalBytes<=64*1024*1024,'Anatomical RGBA resource limit before rasterization');
 const extraObservations=[],extraPixels=new Map();
 for(const r of v.mobileLabial){
  const o=by.get(r.observation),t=o.texture,src=pixels instanceof Map?pixels.get(t.imageRef):pixels[t.imageRef];need(src instanceof Uint8Array&&src.length===t.width*t.height*4,'Mobile source RGBA dimensions differ');const data=new Uint8Array(src.length);
  // Scan native-domain polygon edges once per row. Cost is O(rows*vertices
  // + copied pixels), never O(all pixels*all polygon edges).
  for(let y=0;y<t.height;y++){
   const qy=t.bounds[1]+(y+.5)/t.height*(t.bounds[3]-t.bounds[1]),spans=[];
   for(const polygon of r.regions){const xs=[];for(let i=0,j=polygon.length-1;i<polygon.length;j=i++){
    const a=polygon[j],b=polygon[i];if(a[1]===qy&&b[1]===qy)spans.push([Math.min(a[0],b[0]),Math.max(a[0],b[0])]);
    if((a[1]>qy)!==(b[1]>qy))xs.push((b[0]-a[0])*(qy-a[1])/(b[1]-a[1])+a[0]);
   }xs.sort((a,b)=>a-b);for(let i=0;i+1<xs.length;i+=2)spans.push([xs[i],xs[i+1]]);}
   for(const[a,b]of spans){const left=Math.max(0,Math.ceil((a-t.bounds[0])/(t.bounds[2]-t.bounds[0])*t.width-.5)),right=Math.min(t.width-1,Math.floor((b-t.bounds[0])/(t.bounds[2]-t.bounds[0])*t.width-.5));if(right>=left){const start=(y*t.width+left)*4,end=(y*t.width+right+1)*4;data.set(src.subarray(start,end),start);}}
  }
  const imageRef=scene.observations.length+extraObservations.length,id='mobile-labial:'+o.id;extraObservations.push({id,texture:{...structuredClone(t),imageRef}});extraPixels.set(imageRef,data);maps.mobileLabial.set(o.id,{...r,atlasId:id});
 }
 return{...maps,extraObservations,extraPixels,maskPolicy:'native-domain-texel-centres; premultiplied RGBA subset; bilinear GPU sampling; no alpha extension'};
}
