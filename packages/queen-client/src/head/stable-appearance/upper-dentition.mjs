import {observedUpperCrownRuns,observedUpperTissueBoundary} from './upper-crown-observation.mjs';
import {fromFeaturePoint} from '../nodal2d/local-features.mjs';
import {screenPointFromMouthChart} from './mouth-bank-head-chart.mjs';
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};

/** A rigid maxillary frame centred on the projected upper mouth, not on the
 * average of its two recessed corners. The arch's posterior relief and the
 * small central lip clearance rotate in XYZ together with the head. */
export function rigidUpperArch(frame,project,rotate,headChart,recess=.018){
 if(!Number.isFinite(recess)||recess<0||recess>.12)throw new RangeError('Invalid measured maxillary recession');
 const length=Math.hypot(frame[2],frame[3]),c=project(fromFeaturePoint([0,0],frame));
 const clearance=rotate([0,0,recess*length]),origin=c.map((v,i)=>v+clearance[i]);
 const x=rotate([frame[2],frame[3],0]),y=rotate([-frame[3],frame[2],0]);
 const det=x[0]*y[1]-x[1]*y[0];
 if(!Number.isFinite(det)||det<16)throw new RangeError('Degenerate upper dental projection');
 const ax=y[1]/det,bx=-y[0]/det,ay=-x[1]/det,by=x[0]/det;
 const own={x:[ax,bx,-ax*origin[0]-bx*origin[1]],y:[ay,by,-ay*origin[0]-by*origin[1]]};
 const [a,b,tx]=headChart.x,[d,e,ty]=headChart.y,hdet=a*e-b*d;
 if(!Number.isFinite(hdet)||Math.abs(hdet)<1e-12)throw new RangeError('Invalid head oral chart');
 const inverse=[[e/hdet,-b/hdet,(b*ty-e*tx)/hdet],[-d/hdet,a/hdet,(d*tx-a*ty)/hdet]];
 const compose=row=>[row[0]*inverse[0][0]+row[1]*inverse[1][0],row[0]*inverse[0][1]+row[1]*inverse[1][1],row[0]*inverse[0][2]+row[1]*inverse[1][2]+row[2]];
 const knots=new Float32Array(27);
 // Keep the accepted central clearance. The lateral arch turns farther back
 // progressively, without translating the incisors or changing frontal width.
 for(let i=0;i<9;i++){
  const sx=-.65+i*1.3/8,depth=.22*(sx/.5)**2,v=rotate([frame[2]*sx,frame[3]*sx,depth*length]);
  const q=origin.map((c,j)=>c+v[j]);
  knots.set([own.x[0]*q[0]+own.x[1]*q[1]+own.x[2],sx,own.y[0]*q[0]+own.y[1]*q[1]+own.y[2]],i*3);
  if(i&&knots[i*3]<=knots[(i-1)*3]+1e-5)throw new RangeError('Folded upper dental arch');
 }
 const result={x:compose(own.x),y:compose(own.y),knots,origin,clearance};
 if(![...result.x,...result.y,...knots,...origin].every(Number.isFinite))throw new RangeError('Nonfinite upper dental arch');
 return result;
}

/** Exact CPU counterpart and inverse of upperDentalPoint. They transport the
 * photographic cut and F contacts through the same existing rigid arch. */
export function upperDentalSourcePoint(arch,point){
 const q=[arch.x,arch.y].map(r=>r[0]*point[0]+r[1]*point[1]+r[2]),k=arch.knots;
 let i=7;for(let j=0;j<8;j++)if(q[0]<=k[(j+1)*3]){i=j;break;}
 const t=(q[0]-k[i*3])/(k[(i+1)*3]-k[i*3]);
 return [k[i*3+1]*(1-t)+k[(i+1)*3+1]*t,q[1]-k[i*3+2]*(1-t)-k[(i+1)*3+2]*t];
}
export function upperDentalTargetPoint(arch,point){
 const k=arch.knots;let i=7;for(let j=0;j<8;j++)if(point[0]<=k[(j+1)*3+1]){i=j;break;}
 const t=(point[0]-k[i*3+1])/(k[(i+1)*3+1]-k[i*3+1]),q=[k[i*3]*(1-t)+k[(i+1)*3]*t,point[1]+k[i*3+2]*(1-t)+k[(i+1)*3+2]*t],a=arch.x,b=arch.y,det=a[0]*b[1]-a[1]*b[0];
 if(!Number.isFinite(det)||Math.abs(det)<1e-12)throw new RangeError('Degenerate upper dental inverse');
 const x=q[0]-a[2],y=q[1]-b[2];return[(x*b[1]-a[1]*y)/det,(a[0]*y-x*b[0])/det];
}

/** Move the entire rigid plate along the final oral chart's vertical axis.
 * The enamel, incisal curve and F/V probes keep one inverse transform. */
export function translateUpperArchHeight(arch,chart,dy){
 if(dy===0)return arch;
 const start=screenPointFromMouthChart(chart,[0,0]),end=screenPointFromMouthChart(chart,[0,dy]);
 const translate=([x,y,z])=>[x,y,z-y*dy];
 return {...arch,x:translate(arch.x),y:translate(arch.y),origin:arch.origin.map((v,i)=>v+end[i]-start[i])};
}

export function withCanonicalUpperProjectionFragment(source,scene,{shadeSpreadEnamel=false}={}){
 const front=scene?.views.find(v=>v.pose[0]===0&&v.pose[1]===0),owner=front?.support?.upper;
 const exclusion=scene?.anatomicalOwnership?.softExclusions.find(r=>r.observation===owner),soft=exclusion&&scene.observations.find(o=>o.id===exclusion.softObservation);
 const literal=x=>Number(x).toPrecision(17);
 const shade=shadeSpreadEnamel?`
 // Give the upper enamel some cover on close, spread vowels. Keep its
 // native alpha and the observed lip contours and tooth coordinates.
 float spread=smoothstep(.36,.70,speechSpread);
 float narrowGap=smoothstep(.10,.21,oralOpening)*(1.-smoothstep(.38,.57,oralOpening));
 photo.rgb*=1.-.12*spread*narrowGap*(1.-speechLabiodental);
`:'';
 const softMask=soft?`uniform vec4 oralCanonicalSoftTexels;
vec4 oralCanonicalEnamel(int row,vec2 q){
 vec4 photo=oralScenePhoto(row,q),bounds=vec4(${soft.texture.bounds.map(literal).join(',')});
 if(photo.a>0.&&all(greaterThanEqual(q,bounds.xy))&&all(lessThanEqual(q,bounds.zw))){
  vec4 tile=oralCanonicalSoftTexels;vec2 uv=clamp((q-bounds.xy)/(bounds.zw-bounds.xy),.5/tile.zw,1.-.5/tile.zw);
  float softAlpha=texture(oralSceneAtlas,(tile.xy+uv*tile.zw)/oralSceneAtlasSize).a;
  photo*=max(0.,photo.a-softAlpha)/photo.a;
 }${shade}return photo;
}
`:`vec4 oralCanonicalEnamel(int row,vec2 q){${shade?'vec4 photo=oralScenePhoto(row,q);'+shade+'return photo;':'return oralScenePhoto(row,q);'}}
`;
 const helpers=softMask+`uniform vec2 oralCanonicalOffset;
vec2 oralCanonicalSourcePoint(vec2 p){return upperDentalPoint(p)+oralCanonicalOffset;}
vec2 oralCanonicalTargetPoint(vec2 p){p-=oralCanonicalOffset;int segment=7;for(int i=0;i<8;i++){if(p.x<=upperDentalKnots[i+1].y){segment=i;break;}}vec3 a=upperDentalKnots[segment],b=upperDentalKnots[segment+1];float t=(p.x-a.y)/(b.y-a.y);vec2 q=vec2(mix(a.x,b.x,t),p.y+mix(a.z,b.z,t))-vec2(upperDentalX.z,upperDentalY.z);float det=upperDentalX.x*upperDentalY.y-upperDentalX.y*upperDentalY.x;return vec2(q.x*upperDentalY.y-upperDentalX.y*q.y,upperDentalX.x*q.y-q.x*upperDentalY.x)/det;}
`;
 const edits=[
  ['vec4 oralSceneIndependentSupport(int view,vec2 p){',helpers+'vec4 oralSceneIndependentSupport(int view,vec2 p){'],
  ['upper=oralScenePhoto(row+3,p-oralSceneShifts[row+3].xy);','upper=oralCanonicalEnamel(row+3,oralCanonicalSourcePoint(p));'],
  ['float ownerCut=0.;bool upperValid=','vec2 upperSource=oralCanonicalSourcePoint(p);float ownerCut=0.;bool upperValid='],
  ['oralSceneUpperCut(row+3,p.x-oralSceneShifts[row+3].x,ownerCut)','oralSceneUpperCut(row+3,upperSource.x,ownerCut)'],
  ['whole?ownerCut+oralSceneShifts[row+3].y:a.x+shifts.y','whole?oralCanonicalTargetPoint(vec2(upperSource.x,ownerCut)).y:a.x+shifts.y'],
  ['uw=1.-smoothstep(cuts.x-aa,cuts.x+aa,p.y),','uw=whole?1.-smoothstep(ownerCut-max(.5*fwidth(upperSource.y-ownerCut),.0001),ownerCut+max(.5*fwidth(upperSource.y-ownerCut),.0001),upperSource.y):1.-smoothstep(cuts.x-aa,cuts.x+aa,p.y),'],
  ['if(whole)upperPhoto=oralScenePhoto(row+3,p-oralSceneShifts[row+3].xy);','if(whole)upperPhoto=oralCanonicalEnamel(row+3,oralCanonicalSourcePoint(p));'],
 ];
 for(const [from,to]of edits){if(source.split(from).length!==2)throw new Error('Canonical upper projection shader hook differs: '+from);source=source.replace(from,to);}return source;
}
export const UPPER_DENTITION_GLSL=`
uniform bool upperDentition;uniform vec3 upperDentalX;uniform vec3 upperDentalY;uniform vec3 upperDentalKnots[9];
vec2 upperDentalPoint(vec2 point){
 vec3 p=vec3(point,1.);vec2 q=vec2(dot(upperDentalX,p),dot(upperDentalY,p));
 int segment=7;for(int i=0;i<8;i++){if(q.x<=upperDentalKnots[i+1].x){segment=i;break;}}
 vec3 a=upperDentalKnots[segment],b=upperDentalKnots[segment+1];float t=(q.x-a.x)/(b.x-a.x);
 return vec2(mix(a.y,b.y,t),q.y-mix(a.z,b.z,t));
}
`;

/** Bounded reconstruction of posterior crowns using the observed lateral
 * enamel of the shared upper photograph. Keep the central texture exact;
 * only complete the clipped ends, with separate, progressively smaller teeth.
 * This is a texture reconstruction, not newly observed posterior anatomy. */
export function completeUpperLaterals(bank,input,{extraPosteriorTooth=false,observedBanks,posteriorDonor}={}){
 if(typeof extraPosteriorTooth!=='boolean')throw new TypeError('Invalid posterior tooth option');
 if(bank.version!==2||!bank.anchors[0]?.oralPartition)return {banks:input,changedPixels:0,span:null};
 const anchor=bank.anchors[0],layer=anchor.nodes.findIndex(n=>n.width===0&&n.opening===1),src=input[layer];
 if(!(src instanceof Uint8Array)||src.length!==256*256*4)throw new RangeError('Invalid lateral upper enamel');
 const end=Math.min(255,128+Math.floor((anchor.oralPartition.splitY-bank.oralOrigin)/bank.oralDepth*127));
 const support=(x,y)=>{const k=(y*256+x)*4,a=src[k+3];if(a<16)return 0;const r=src[k]/a,g=src[k+1]/a,b=src[k+2]/a;return a/255*smooth(.18,.30,g)*smooth(.71,.82,g/Math.max(r,.001))*smooth(.52,.66,b/Math.max(r,.001));};
 const counts=Array.from({length:256},(_,x)=>{let n=0;for(let y=128;y<=end;y++)if(support(x,y)>.7)n++;return n;});
 // Select the connected, supported dental row rather than its outermost
 // bright pixel. Tiny isolated enamel strips outside that row would shift
 // the donor window into empty cavity and repeat black gaps as new teeth.
 // Two missing columns may separate adjacent observed crowns.
 const components=[];let component=[];
 for(let x=0;x<256;x++)if(counts[x]>=8){
  if(component.length&&x-component.at(-1)>3){components.push(component);component=[];}
  component.push(x);
 }
 if(component.length)components.push(component);
 components.sort((a,b)=>b.reduce((n,x)=>n+counts[x],0)-a.reduce((n,x)=>n+counts[x],0));
 let valid=components.shift()??[];
 // An actual lateral crown can be separated by an interdental shadow wider
 // than two columns. Include a substantial neighbouring crown rather than
 // overwriting it with reconstruction. Scale the allowed gap to measured
 // crown height; a tiny disconnected highlight still cannot become a donor.
 for(let changed=true;changed;){
  changed=false;const heights=valid.map(x=>counts[x]).sort((a,b)=>a-b),height=heights[Math.floor(heights.length/2)]??0;
  for(let i=components.length-1;i>=0;i--){
   const c=components[i],gap=Math.min(Math.abs(c[0]-valid.at(-1)),Math.abs(valid[0]-c.at(-1)))-1;
   if(c.length>=Math.max(8,Math.ceil(height*.25))&&gap<=Math.ceil(height*.30)){
    valid=valid.concat(c).sort((a,b)=>a-b);components.splice(i,1);changed=true;
   }
  }
 }
 if(valid.length<40)return {banks:input,changedPixels:0,span:null};
 const observed=observedBanks?.[layer];
 if(!(observed instanceof Uint8Array)||observed.length!==src.length)throw Error('Photographed donor support required');
 const {roots,runs}=observedUpperCrownRuns(observed,end);
 const boundarySelection=[];
 // Vertical continuation and bilinear edge coverage can add one candidate
 // column outside the fully observed row. Recover only that single footprint,
 // never skip a missing crown or an interdental gap to borrow an incisor.
 for(const side of [-1,1]){
  const edge=side<0?valid[0]:valid.at(-1),inside=edge-side;
  if(roots[edge]<0&&roots[inside]>=0&&valid.includes(inside)){
   if(side<0)valid.shift();else valid.pop();
   boundarySelection.push({side,from:edge,to:inside,maximumColumns:1});
  }
 }
 if(valid.length<40)return {banks:input,changedPixels:0,span:null};
 const left=valid[0],right=valid.at(-1),span=right-left;
 if(span<60||span>180)return {banks:input,changedPixels:0,span:null};
 const donorWidth=Math.max(10,Math.round(span*.16)),firstWidth=Math.round(donorWidth*.94),secondWidth=Math.round(donorWidth*.67);
 const widths=extraPosteriorTooth?[firstWidth,secondWidth,Math.max(5,Math.round(donorWidth*.50))]:[firstWidth,secondWidth];
 // Support remains measured before vertical continuation, at the same threshold.
 const tissueBoundary=observedUpperTissueBoundary(bank,observed);
 const supported=Array.from(roots,x=>x>=0);
 const donors=[];
 for(const side of[-1,1]){
  const edge=side<0?left:right;let extent=0;
  while(extent<donorWidth&&supported[edge-side*(extent+1)])extent++;
  // Never silently replace a missing crown with a stripe or an incisor.
  // Require the existing minimum10 photographed columns; otherwise report
  // inadequate source evidence and request another measured donor.
  if(!supported[edge]||extent+1<10){
   if(side===1&&posteriorDonor){
    const p=posteriorDonor;
    if(!Number.isInteger(p.sourceAnchor)||p.sourceAnchor<1||p.sourceAnchor>=bank.anchors.length||p.targetAnchor!==0||p.bank.anchors[0].nodes[5].sourceRgbSha256!==p.sourceRgbSha256||anchor.nodes[layer].sourceRgbSha256!==p.targetRgbSha256)throw Error('Unbound photographed posterior donor');
    const qualified=completeUpperLaterals(p.bank,p.input,{extraPosteriorTooth,observedBanks:p.observedBanks});
    const q=qualified.donors.find(d=>d.side===1),photo=p.input[5],observed=p.observedBanks[5],sourceEnd=Math.min(255,128+Math.floor((p.bank.anchors[0].oralPartition.splitY-p.bank.oralOrigin)/p.bank.oralDepth*127));
    const measured=observedUpperCrownRuns(observed,sourceEnd),boundary=observedUpperTissueBoundary(p.bank,observed),offset=(bank.upperDentalRegistration.sourceY[0]-bank.upperDentalRegistration.sourceY[p.sourceAnchor])*127/bank.oralDepth;
    if(q.columns<10||!Number.isFinite(offset))throw Error('Unqualified measured posterior donor');
    donors.push({...q,external:true,sourceRgbSha256:p.sourceRgbSha256,targetRgbSha256:p.targetRgbSha256,chartYOffset:offset,sourceEnd,photo,roots:measured.roots,runs:measured.runs,boundary});continue;
   }
   const error=new Error('Insufficient continuous photographed posterior donor');
   error.code='UPPER_DENTAL_DONOR_SUPPORT';
   error.details={side:side<0?'left':'right',sourceRgbSha256:anchor.nodes[layer].sourceRgbSha256??null,
    minimumColumns:10,observedColumns:supported[edge]?extent+1:0,edgeColumn:edge,
    measuredBeforeEnamelContinuation:true};
   throw error;
  }
  donors.push({side,start:side<0?edge:edge-extent,extent,columns:extent+1});
 }
 const out=src.slice();let changedPixels=0,preservation=null,beforeRightBanks=null,beforeRightBoundary=null;
 for(const side of[-1,1]){
  const edge=side<0?left:right,donor=donors.find(d=>d.side===side),donorStart=donor.start;
  let offset=0;const before=donor.external?out.slice():null;if(before){beforeRightBanks=input.slice();beforeRightBanks[layer]=before;beforeRightBoundary=tissueBoundary.slice();}const donorPhoto=donor.external?donor.photo:src;const sourceRoots=donor.external?donor.roots:roots,sourceRuns=donor.external?donor.runs:runs;const sourceBoundary=donor.external?donor.boundary:tissueBoundary;
  const sample=(x,y,c)=>{if(!donor.external)return donorPhoto[(y*256+x)*4+c];const lo=Math.floor(y),hi=Math.min(255,lo+1),t=y-lo;return donorPhoto[(lo*256+x)*4+c]*(1-t)+donorPhoto[(hi*256+x)*4+c]*t;};
  for(const [tooth,width]of widths.entries()){
   for(let step=1;step<=width;step++){
    const x=edge+side*(offset+step);if(x<1||x>254)continue;
    const t=(step-.5)/width,donorX=Math.max(0,Math.min(255,Math.round(donorStart+(side<0?1-t:t)*donor.extent)));
    const nearEdge=smooth(0,1.3,step-.5),farEdge=1-smooth(width-1.3,width+.5,step-.5);
    // Transport the observed tissue edge with the same donor and axial offset.
    // It remains independent of contact opacity and delivery compression.
    if(sourceBoundary[donorX]>=0)tissueBoundary[x]=Math.max(tissueBoundary[x],sourceBoundary[donorX]+(donor.external?donor.chartYOffset:0)-(donor.external?0:tooth*2));
    for(let y=128;y<=end;y++){
     const targetDy=Math.min(end,y+(donor.external?0:tooth*2)),dy=donor.external?targetDy-donor.chartYOffset:targetDy;if(dy<128||dy>(donor.external?donor.sourceEnd:end))continue;const d=(Math.round(dy)*256+donorX)*4,k=(y*256+x)*4;
     // Touching crowns share opaque coverage through their body. Anti-aliasing
     // belongs to the outer silhouette and incisal corner, not a full-height
     // slit exposing the cavity between every reconstructed tooth.
     const incisalDistance=sourceRoots[donorX]+sourceRuns[donorX]-.5-dy;
     const contact=smooth(0,1.3,incisalDistance);
     const edgeAlpha=(nearEdge+(1-nearEdge)*contact)*
      (tooth===widths.length-1?farEdge:farEdge+(1-farEdge)*contact);
     const alpha=sample(donorX,dy,3),r=sample(donorX,dy,0)/Math.max(alpha,1),g=sample(donorX,dy,1)/Math.max(alpha,1),b=sample(donorX,dy,2)/Math.max(alpha,1);const coverage=(donor.external?alpha/255*smooth(.18,.30,g)*smooth(.71,.82,g/Math.max(r,.001))*smooth(.52,.66,b/Math.max(r,.001)):support(donorX,dy))*edgeAlpha;if(coverage<=0)continue;
     const shade=tooth===0?.96:tooth===1?.86:.80;
     for(let c=0;c<3;c++)out[k+c]=Math.round(src[k+c]*(1-coverage)+(donor.external?sample(donorX,dy,c):sample(donorX,dy,c)/Math.max(sample(donorX,dy,3),1)*255)*shade*coverage);
     out[k+3]=Math.round(src[k+3]*(1-coverage)+(donor.external?alpha:255)*coverage);
     if(out[k]!==src[k]||out[k+1]!==src[k+1]||out[k+2]!==src[k+2])changedPixels++;
    }
   }
   offset+=width;
  }
  if(before){let changed=0;for(let y=0;y<256;y++)for(let x=0;x<256;x++)for(let c=0;c<4;c++){const k=(y*256+x)*4+c;if(out[k]!==before[k]){if(x<=edge)throw Error('Posterior transport changed acquired front/left pixels');changed++;}}preservation={centralExistingRightFragmentAndLeftExact:true,changedChannelValues:changed,targetObservedEdge:edge};}
 }
 const banks=input.slice();banks[layer]=out;return {banks,changedPixels,span:[left,right],boundarySelection,posteriorWidths:widths,donors:donors.map(({photo,roots,runs,boundary,...record})=>record),tissueBoundary,...(posteriorDonor?{preservation,beforeRightBanks,beforeRightBoundary}:{})};
}
