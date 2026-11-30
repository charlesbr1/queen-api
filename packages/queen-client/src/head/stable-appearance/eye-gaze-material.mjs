import {toFeaturePoint} from '../nodal2d/local-features.mjs';

import {CORNEAL_REFLECTION_GLSL} from './corneal-reflection.mjs';
import {createScleraDetail} from './sclera-detail.mjs';
import {EYE_GLOBE_RADIUS,OCULAR_OPTICS_GLSL} from './ocular-optics.mjs';

export const EYE_GAZE_SIZE=128;
const REFLECTION_LAYER=4;
export const EYE_GAZE_LAYERS=6;
export const EYE_GAZE_BYTES=EYE_GAZE_SIZE*EYE_GAZE_SIZE*4*EYE_GAZE_LAYERS;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const smooth=(a,b,v)=>{const t=clamp((v-a)/(b-a),0,1);return t*t*(3-2*t);};
const angles=128,rings=64;
const directions=Array.from({length:angles},(_,i)=>{
 const angle=i*Math.PI*2/angles;
 return [Math.cos(angle),Math.sin(angle)];
});

// Prepare the same monotone Hermite segments as the eyelid shader. Thousands
// of samples per eye reuse the knots and tangents.
function contourBounds(points,curved=true){
 const slope=(a,b,ha,hb)=>a*b<=0?0:(3*(ha+hb))/((2*hb+ha)/a+(hb+2*ha)/b);
 const endpoint=(a,b,ha,hb)=>{const m=((2*ha+hb)*a-ha*b)/(ha+hb);return m*a<=0?0:a*b<0?Math.sign(a)*Math.min(Math.abs(m),3*Math.abs(a)):m;};
 const count=points.length,half=count/2;
 const segments=[];
 for(let k=0;k<count;k++){
  const j=(k+1)%count,a=points[k],b=points[j],before=points[(k+count-1)%count],after=points[(j+1)%count],dx=b[0]-a[0];
  if(Math.abs(dx)<1e-8)continue;
  const h=Math.abs(dx),d=(b[1]-a[1])/dx,hp=Math.abs(a[0]-before[0]),hn=Math.abs(after[0]-b[0]);
  const dp=(a[1]-before[1])/(a[0]-before[0]),dn=(after[1]-b[1])/(after[0]-b[0]);
  const m0=k%half===0?endpoint(d,dn,h,hn):slope(dp,d,hp,h),m1=k%half===half-1?endpoint(d,dp,h,hp):slope(d,dn,h,hn);
  segments.push({a,b,dx,m0,m1,min:Math.min(a[0],b[0]),max:Math.max(a[0],b[0])});
 }
 return (x,result=[0,0])=>{
  let top=Infinity,bottom=-Infinity;
  for(const {a,b,dx,m0,m1,min,max} of segments){
   if(x<min||x>max)continue;
   const t=clamp((x-a[0])/dx,0,1),t2=t*t,t3=t2*t;
   const y=curved?(2*t3-3*t2+1)*a[1]+(t3-2*t2+t)*dx*m0+(-2*t3+3*t2)*b[1]+(t3-t2)*dx*m1:a[1]+(b[1]-a[1])*t;
   top=Math.min(top,y);bottom=Math.max(bottom,y);
  }
  const present=Number.isFinite(top);
  result[0]=present?top:0;result[1]=present?bottom:0;
  return result;
 };
}
const luma=c=>.2126*c[0]+.7152*c[1]+.0722*c[2];
const lumaAt=(pixels,k)=>.2126*pixels[k]+.7152*pixels[k+1]+.0722*pixels[k+2];
// A reversible intensity transform keeps hue and bounded photographic glints.
// Multiplication alone would clip highlights while removing the source shadow.
export function relightIris(rgb,exposure){
 return relightChannels(rgb,exposure[0],exposure[1],exposure[2]);
}
function relightChannels(rgb,r,g,b,result=[0,0,0]){
 const sr=rgb[0]*Math.exp(r),sg=rgb[1]*Math.exp(g),sb=rgb[2]*Math.exp(b);
 const denominator=1+(Math.max(sr,sg,sb)-Math.max(rgb[0],rgb[1],rgb[2]))/255;
 result[0]=Math.min(255,sr/denominator);result[1]=Math.min(255,sg/denominator);result[2]=Math.min(255,sb/denominator);
 return result;
}
// Fit a continuous, low-frequency light field in the photographed eye plane.
// Occlusion height is not a surface coordinate: normalizing by the lid opening
// turned real highlights/shadows into horizontal bands across the hidden white.
function scleraField(sample,frame,columns,centre,radius,diffuse=false){
 const basis=p=>{const x=(p[0]-centre[0])/.5,y=(p[1]-centre[1])/.22;return [1,x,y,x*x,y*y,x*y];};
 const donors=[],length=Math.hypot(frame[2],frame[3]),rimInset=(diffuse?2:1.25)/length;
 for(let j=0;j<24;j++)for(const [x,top,bottom] of columns){
  const y=top+(bottom-top)*(diffuse?(.45+.40*(j+.5)/24):(.14+.72*(j+.5)/24)),p=[x,y];
  if(bottom-top<.055||y-top<rimInset||bottom-y<rimInset||Math.hypot(x-centre[0],y-centre[1])<radius*1.15)continue;
  const rgb=sample(frame,p),chroma=(Math.max(...rgb)-Math.min(...rgb))/Math.max(1,Math.max(...rgb));
  if(chroma<.25)donors.push({p,rgb,b:basis(p)});
 }
 if(donors.length<8)throw new RangeError('No independently visible sclera donor');
 const levels=donors.map(d=>luma(d.rgb)).sort((a,b)=>a-b),floor=levels[Math.floor(levels.length*.20)]*.88;
 let usable=donors.filter(d=>luma(d.rgb)>=floor);
 // A globally bright eye can reject every valid donor on its shadowed side.
 // Restore only a supported missing side; do not infer a new eye-wide tone.
 const sideDonors=side=>donors.filter(d=>(d.p[0]-centre[0])*side>0);
 const missingSide=diffuse?[-1,1].find(side=>!usable.some(d=>(d.p[0]-centre[0])*side>0)&&sideDonors(side).length>=4&&new Set(sideDonors(side).map(d=>d.p[0])).size>=2):undefined;
 if(missingSide){
  const local=sideDonors(missingSide),levels=local.map(d=>luma(d.rgb)).sort((a,b)=>a-b),localFloor=levels[Math.floor(levels.length*.20)]*.88;
  usable=usable.concat(local.filter(d=>luma(d.rgb)>=localFloor));
 }
 const sideCount=missingSide?usable.filter(d=>(d.p[0]-centre[0])*missingSide>0).length:0;
 // Equal side mass keeps the recovered minority from becoming a fit outlier.
 const spatialWeights=usable.map(d=>missingSide&&(d.p[0]-centre[0])*missingSide>0?(usable.length-sideCount)/sideCount:1);
 function fit(weights){
 const matrix=Array.from({length:6},()=>Array(9).fill(0));
 weights=weights.map((v,i)=>v*spatialWeights[i]);
 const mass=weights.reduce((a,b)=>a+b,0);
 for(let index=0;index<usable.length;index++){
  const {b,rgb}=usable[index],weight=weights[index];
  for(let i=0;i<6;i++){
   const row=matrix[i],basisWeight=weight*b[i];
   for(let j=0;j<6;j++)row[j]+=basisWeight*b[j]/mass;
   for(let c=0;c<3;c++)row[6+c]+=basisWeight*rgb[c]/mass;
  }
 }
 // Bound extrapolation across the neutral iris; uniform donors remain uniform.
 for(let i=1;i<6;i++)matrix[i][i]+=[0,.002,.004,.009,.014,.010][i];
 for(let i=0;i<6;i++){
  let pivot=i;for(let j=i+1;j<6;j++)if(Math.abs(matrix[j][i])>Math.abs(matrix[pivot][i]))pivot=j;
  [matrix[i],matrix[pivot]]=[matrix[pivot],matrix[i]];
  const scale=matrix[i][i];if(Math.abs(scale)<1e-10)throw new RangeError('Insufficient sclera light evidence');
  for(let j=i;j<9;j++)matrix[i][j]/=scale;
  for(let row=0;row<6;row++)if(row!==i){const factor=matrix[row][i];for(let j=i;j<9;j++)matrix[row][j]-=factor*matrix[i][j];}
 }
 return matrix.map(row=>row.slice(6));
 }
 // Individual lashes and tiny wet-rim shadows are not the diffuse sclera
 // surface. Robust residual weights retain a true spatial light gradient
 // without allowing a few dark donors to gray the whole hidden iris footprint.
 let coefficients=fit(usable.map(()=>1));
 for(let pass=0;pass<2;pass++){
  const residuals=usable.map(d=>luma(d.rgb)-luma([0,1,2].map(c=>d.b.reduce((v,b,i)=>v+b*coefficients[i][c],0))));
  const sorted=residuals.slice().sort((a,b)=>a-b),median=sorted[Math.floor(sorted.length/2)];
  const deviations=residuals.map(r=>Math.abs(r-median)).sort((a,b)=>a-b),scale=Math.max(2,1.4826*deviations[Math.floor(deviations.length/2)]);
  coefficients=fit(residuals.map(r=>Math.min(1,1.5*scale/Math.max(.001,Math.abs(r-median)))));
 }
 const ranges=[0,1,2].map(c=>{
  const values=usable.map(d=>d.rgb[c]).sort((a,b)=>a-b);
  // The same global percentile must not erase the restored dark bound.
  const local=missingSide?usable.filter(d=>(d.p[0]-centre[0])*missingSide>0).map(d=>d.rgb[c]).sort((a,b)=>a-b):[];
  const lower=local.length?Math.min(values[Math.floor(values.length*.08)],local[Math.floor(local.length*.08)]):values[Math.floor(values.length*.08)];
  return [lower-8,values[Math.floor(values.length*.94)]+8];
 });
 const [a,b,c,d,e,f]=coefficients;
 function at(u,v,result=[0,0,0]){
  const x=(u-centre[0])/.5,y=(v-centre[1])/.22,xx=x*x,yy=y*y,xy=x*y;
  for(let i=0;i<3;i++)result[i]=clamp(a[i]+x*b[i]+y*c[i]+xx*d[i]+yy*e[i]+xy*f[i],ranges[i][0],ranges[i][1]);
  return result;
 }
 return {coefficients,donors:usable.length,at};
}

export function featureEyeSources(rig,options){
 const m=rig.manifest;
 const lidIndices=[[33,246,161,160,159,158,157,173,133,155,154,153,145,144,163,7],[263,466,388,387,386,385,384,398,362,382,381,380,374,373,390,249]];
 const contours=rig.plan.routes.get('0:blink').features.map(feature=>{
  const frame=feature.frames[0];
  if(!options.motionLandmarks)return feature.points[0];
  const indices=lidIndices.reduce((a,b)=>Math.abs(options.motionLandmarks[a[4]][0]*m.size[0]-frame[0])<Math.abs(options.motionLandmarks[b[4]][0]*m.size[0]-frame[0])?a:b);
  return indices.map(i=>toFeaturePoint([options.motionLandmarks[i][0]*m.size[0],options.motionLandmarks[i][1]*m.size[1]],frame));
 });
 const sources=options.referenceIris?rig.plan.routes.get('0:blink').features.map((feature,i)=>{
   const frame=feature.frames[0],distances=options.nativeIris[0].map(p=>Math.hypot(p[0]-frame[0],p[1]-frame[1]));
   const index=distances.indexOf(Math.min(...distances));
   return {frame,contour:contours[i],donorContour:feature.points[0],pupil:options.nativeIris[0][index],radius:options.nativeIrisRadii[0][index]};
  }):undefined;
 return {contours,sources};
}

/** Separate the photographed ocular surface from its stationary lids.
 * The iris is completed only from visible samples at the same radial distance.
 * The pigment donor contour is conservative; the dense occlusion contour
 * includes the lid rim and must not admit its skin into the iris material.
 * Sclera hidden by the neutral iris is interpolated from this eye's own visible
 * left/right whites. No new photograph or cross-subject material is required.
 */
export function prepareEyeGazeMaterials(rgba,width,height,eyes,{separateReflections=true}={}){
 if(!(rgba instanceof Uint8Array)||rgba.length!==width*height*4||eyes.length!==2)throw new TypeError('Invalid eye photograph');
 let left=width,top=height,right=0,bottom=0;
 function sampleAt(px,py,result=[0,0,0]){
  const x=clamp(px-.5,0,width-1),y=clamp(py-.5,0,height-1),ix=Math.floor(x),iy=Math.floor(y),fx=x-ix,fy=y-iy;
  if(ix<left)left=ix;if(iy<top)top=iy;
  if(ix+2>right)right=ix+2;if(iy+2>bottom)bottom=iy+2;
  const a=(iy*width+ix)*4,b=a+(ix<width-1?4:0);
  const nextRow=iy<height-1?width*4:0,c=a+nextRow,d=b+nextRow;
  const wa=(1-fx)*(1-fy),wb=fx*(1-fy),wc=(1-fx)*fy,wd=fx*fy;
  const alpha=Math.max(1,rgba[a+3]*wa+rgba[b+3]*wb+rgba[c+3]*wc+rgba[d+3]*wd);
  for(let i=0;i<3;i++)result[i]=(rgba[a+i]*wa+rgba[b+i]*wb+rgba[c+i]*wc+rgba[d+i]*wd)*255/alpha;
  return result;
 }
 const sample=(frame,p,result)=>sampleAt(frame[0]+p[0]*frame[2]-p[1]*frame[3],frame[1]+p[0]*frame[3]+p[1]*frame[2],result);
 const layers=[],diagnostics=[],irises=[],reflections=[];
 for(const eye of eyes){
  const {frame,contour,pupil,radius:pixelRadius}=eye,length=Math.hypot(frame[2],frame[3]),centre=toFeaturePoint(pupil,frame),radius=pixelRadius/length;
  if(![...frame,...centre,radius].every(Number.isFinite)||length<8||radius<=0||radius>.48||![6,16].includes(contour.length))throw new RangeError('Invalid eye geometry');
  const inset=1.75/length;
  const bounds=contourBounds(contour),donorContour=eye.donorContour??contour;
  const donorBounds=contourBounds(donorContour,false),scleraBounds=contourBounds(donorContour);
  const lidBounds=[0,0],sourceBounds=[0,0];
  const visible=([x,y])=>{
   bounds(x,lidBounds);
   if(y<=lidBounds[0]+inset||y>=lidBounds[1]-inset)return false;
   donorBounds(x,sourceBounds);
   return y>sourceBounds[0]+inset&&y<sourceBounds[1]-inset;
  };
  const reflectionColumn=x=>{
   bounds(x,lidBounds);donorBounds(x,sourceBounds);
   return {u:x,qx:(x-centre[0])/radius,top:Math.max(lidBounds[0]+inset,sourceBounds[0]+inset),
    bottom:Math.min(lidBounds[1]-inset,sourceBounds[1]-inset)};
  };
  const columns=Array.from({length:64},(_,i)=>{const x=-.46+.92*(i+.5)/64;return [x,...scleraBounds(x)];});
  const whiteField=scleraField(sample,frame,columns,centre,radius);
  // The upper photographic rim includes lashes and their cast shadow. Keep
  // that field for iris-edge unmixing, but fit the diffuse white from its
  // independently visible core. One spatial field spans the whole aperture;
  // it has no boundary at the original iris footprint.
  const diffuseField=scleraField(sample,frame,columns,centre,radius,true);
  // Keep corneal reflections in the photographed eye frame, outside the moving pigment.
  const highlights=[],highlightRadiusSquared=(pixelRadius*.80)**2;
  for(let y=-pixelRadius;y<=pixelRadius;y+=.5)for(let x=-pixelRadius;x<=pixelRadius;x+=.5){
   if(x*x+y*y>=highlightRadiusSquared)continue;
   const p=[centre[0]+x/length,centre[1]+y/length];
   if(visible(p)&&luma(sample(frame,p))>160)highlights.push(p);
  }
  const highlightHalo=2.5/length,highlightHaloSquared=highlightHalo*highlightHalo;
  function pigment(p){
   for(const q of highlights){
    const dx=q[0]-p[0],dy=q[1]-p[1];
    if(dx*dx+dy*dy<highlightHaloSquared)return false;
   }
   return true;
  }
  // Separate the broad photographed lid shadow from radial iris pigment.
  // Each annulus has its own intercept: the pupil and the darker outer rim
  // cannot be mistaken for a vertical lighting gradient. Exclude catchlights.
  const slopes=[[],[],[]];
  for(let ring=0;ring<16;ring++){
   const r=radius*(.40+.38*ring/15),samples=[];
   for(const [cos,sin] of directions){
    const p=[centre[0]+r*cos,centre[1]+r*sin];
    if(!visible(p)||!pigment(p))continue;
    const rgb=sample(frame,p),peak=Math.max(...rgb);
    if(peak>8&&peak<245&&Math.min(...rgb)>2)samples.push([p[1]-centre[1],...rgb.map(v=>Math.log(v/(255-peak)))]);
   }
   if(samples.length<16)continue;
   const y=samples.reduce((v,p)=>v+p[0],0)/samples.length;
   const light=[0,1,2].map(c=>samples.reduce((v,p)=>v+p[c+1],0)/samples.length);
   let variance=0;const covariance=[0,0,0];
   for(const p of samples){variance+=(p[0]-y)**2;for(let c=0;c<3;c++)covariance[c]+=(p[0]-y)*(p[c+1]-light[c]);}
   if(variance>samples.length*radius*radius*.012)for(let c=0;c<3;c++)slopes[c].push(covariance[c]/variance);
  }
  const lightingSlope=slopes.map(values=>{values.sort((a,b)=>a-b);return values.length?clamp(values[Math.floor(values.length/2)],-8,8):0;});
  const pigmentAt=(p,observed,result,shadow=smooth(.28,.48,Math.hypot(p[0]-centre[0],p[1]-centre[1])/radius))=>{
   // The pupil is an aperture, not reflective iris tissue. Keep its black
   // level independent of the estimated pigment illumination.
   const dy=p[1]-centre[1];
   return relightChannels(observed,-lightingSlope[0]*dy*shadow,-lightingSlope[1]*dy*shadow,-lightingSlope[2]*dy*shadow,result);
  };
  const polar=new Float64Array(rings*angles*4),edgeDonors=new Array(angles);
  const present=new Uint8Array(angles),donors=[],filledRings=[];
  const point=[0,0],observed=[0,0,0],color=[0,0,0],background=[0,0,0];
  let reconstructed=0;
  for(let ring=0;ring<rings;ring++){
   const rho=ring/(rings-1),r=rho*radius,influence=smooth(.78,.93,rho),shadow=smooth(.28,.48,rho),offset=ring*angles*4;
   present.fill(0);
   donors.length=0;
   let visibleCount=0;
   for(let i=0;i<angles;i++){
    const [cos,sin]=directions[i];
    point[0]=centre[0]+r*cos;point[1]=centre[1]+r*sin;
    if(!visible(point))continue;
    sample(frame,point,observed);
    pigmentAt(point,observed,color,shadow);
    let matte=1;
    if(rho>=.78){
     // Every outer ring uses the same inner photograph at this angle.
     if(!edgeDonors[i]){
      const inner=radius*.76,source=[centre[0]+inner*cos,centre[1]+inner*sin];
      const photo=sample(frame,source);
      edgeDonors[i]={photo,color:pigmentAt(source,photo)};
     }
     const donor=edgeDonors[i];
     whiteField.at(point[0],point[1],background);
     let denominator=0,numerator=0;
     for(let c=0;c<3;c++){
      const axis=donor.photo[c]-background[c];
      denominator+=axis*axis;
      numerator+=(observed[c]-background[c])*axis;
     }
     const alpha=denominator>64?clamp(numerator/denominator,0,1):1;
     matte=1-influence*(1-alpha);
     for(let c=0;c<3;c++)color[c]=(color[c]*(1-influence)+donor.color[c]*influence)*matte;
    }
    const k=offset+i*4;
    for(let c=0;c<3;c++)polar[k+c]=color[c];
    polar[k+3]=matte;
    visibleCount++;
    const clean=pigment(point);
    if(clean||!separateReflections)present[i]=1;
    if(clean)donors.push(i);
   }
   if(!visibleCount)throw new RangeError('Iris has no visible radial donor');
   if(!donors.length){
    if(separateReflections)continue;
    let darkest=Infinity;
    for(let i=0;i<angles;i++)if(present[i])darkest=Math.min(darkest,lumaAt(polar,offset+i*4));
    for(let i=0;i<angles;i++)if(present[i]&&lumaAt(polar,offset+i*4)<=darkest+2)donors.push(i);
   }
   filledRings.push(ring);
   for(let j=0;j<donors.length;j++){
    const start=donors[j],end=donors[j+1]??donors[0]+angles;
    const a=offset+start*4,b=offset+(end%angles)*4;
    for(let i=start+1;i<end;i++){
     const index=i%angles;
     if(present[index])continue;
     const t=(i-start)/(end-start),k=offset+index*4;
     for(let c=0;c<4;c++)polar[k+c]=polar[a+c]*(1-t)+polar[b+c]*t;
     reconstructed++;
    }
   }
  }
  // A reflection across the pupil can cover every sample in a narrow ring.
  // Extend the closest clean ring through it, retaining a finite fallback
  // for unusually bright source photos with no separable reflection.
  for(let ring=0;ring<rings;ring++){
   if(filledRings.includes(ring))continue;
   const donor=filledRings.reduce((best,current)=>Math.abs(current-ring)<Math.abs(best-ring)?current:best,Infinity);
   const offset=ring*angles*4;
   if(Number.isFinite(donor)){
    polar.copyWithin(offset,donor*angles*4,(donor+1)*angles*4);
    reconstructed+=angles;
   }else{
    let darkest=Infinity,source=offset;
    for(let k=offset;k<offset+angles*4;k+=4){
     if(polar[k+3]&&lumaAt(polar,k)<darkest){darkest=lumaAt(polar,k);source=k;}
    }
    const fallback=polar.slice(source,source+4);
    for(let k=offset;k<offset+angles*4;k+=4)polar.set(fallback,k);
   }
  }
  const sclera=new Uint8Array(EYE_GAZE_SIZE**2*4),iris=new Uint8Array(EYE_GAZE_SIZE**2*4);
  // Store coloured corneal light in RGB and achromatic scleral light in
  // alpha. The shader samples each in the coordinates of its own surface.
  const wetLight=separateReflections?new Uint8Array(EYE_GAZE_SIZE**2*4):null;
  const lidColumns=Array.from({length:EYE_GAZE_SIZE},(_,x)=>{
   const u=-.65+1.3*x/(EYE_GAZE_SIZE-1);
   const side=Math.abs(u),canthus=smooth(.28,.40,side)*smooth(1.20,1.45,Math.abs(u-centre[0])/radius);
   return [u,...bounds(u),canthus,1-smooth(.34,.49,side)];
  });
  const redness=rgb=>smooth(.10,.24,(rgb[0]-rgb[1])/Math.max(1,rgb[0],rgb[1],rgb[2]));
  const tissueOffset=1.5/length;
  const original=[0,0,0],neighbor=[0,0,0],white=[0,0,0];
  const [cx,cy,dx,dy]=frame;
  const rasterSample=(x,y,result)=>sampleAt(cx+x*dx-y*dy,cy+x*dy+y*dx,result);
  const scleraDetail=createScleraDetail({sample:rasterSample,bounds:scleraBounds,field:diffuseField,frame,centre,radius,length,columns:lidColumns,separateReflections});
  const topRow=-.4,bottomRow=-.4+.8*(EYE_GAZE_SIZE-1)/(EYE_GAZE_SIZE-1);
  // The source bounds also cover pixels supplied wholly by the diffuse fit.
  // This affine grid reaches its extrema at the four corners.
  for(const column of [lidColumns[0],lidColumns.at(-1)]){
   rasterSample(column[0],topRow,original);rasterSample(column[0],bottomRow,original);
  }
  for(let y=0;y<EYE_GAZE_SIZE;y++){
   const v=-.4+.8*y/(EYE_GAZE_SIZE-1),row=y*EYE_GAZE_SIZE*4;
   for(let x=0;x<EYE_GAZE_SIZE;x++){
    const [u,top,bottom,canthus,whiteSupport]=lidColumns[x],k=row+x*4;
    if(whiteSupport!==1||canthus!==0)rasterSample(u,v,original);
    // Lacrimal tissue is not sclera. Preserve the photographed pink canthus,
    // including its white wet glint. A short neighbourhood recognizes tissue
    // beneath that glint; the iris footprint cannot supply such a donor.
    const red=whiteSupport>0&&canthus>0?Math.max(redness(original),redness(rasterSample(u+tissueOffset,v,neighbor)),
     redness(rasterSample(u-tissueOffset,v,neighbor)),redness(rasterSample(u,v+tissueOffset,neighbor)),
     redness(rasterSample(u,v-tissueOffset,neighbor))):0;
    const fill=whiteSupport*(1-canthus*red);
    if(fill){
     diffuseField.at(u,v,white);
     if(bottom>top&&v>top&&v<bottom){
      const specular=Math.round(scleraDetail(x,v,white)*fill);
      if(wetLight)wetLight[k+3]=specular;
     }
    }
    // A bounded fit can extrapolate beyond physical RGB at a highlight.
    for(let c=0;c<3;c++)sclera[k+c]=Math.round(clamp(fill?original[c]*(1-fill)+white[c]*fill:original[c],0,255));
    // Leave the photographed lash rim in front of the moving eye surface.
    const aperture=(bottom>top?smooth(0.,1.8,(v-top)*length)*smooth(0.,1.,(bottom-v)*length):0);
    sclera[k+3]=Math.round(aperture*255);
   }
  }
  irises.push({iris,polar});
  if(wetLight)reflections.push({iris,centre,radius,rasterSample,reflectionColumn,pigment,hasReflection:highlights.length>0,layer:wetLight});
  layers.push(sclera,iris);diagnostics.push({frame:[...frame],centre,radius,lightingSlope,scleraLightField:whiteField.coefficients,scleraDonors:whiteField.donors,scleraDiffuseField:diffuseField.coefficients,scleraDiffuseDonors:diffuseField.donors,highlightSamples:highlights.length,reconstructedSamples:reconstructed,totalSamples:angles*rings});
 }
 // Both irises use the same polar sampling grid, independent of the source eye.
 for(let y=0;y<EYE_GAZE_SIZE;y++)for(let x=0;x<EYE_GAZE_SIZE;x++){
  const qx=(x/(EYE_GAZE_SIZE-1)*2-1)*1.08,qy=(y/(EYE_GAZE_SIZE-1)*2-1)*1.08,rho=Math.hypot(qx,qy);
  const alpha=1-smooth(.95,1.05,rho);
  if(alpha===0)continue;
  const a=(Math.atan2(qy,qx)+Math.PI*2)%(Math.PI*2)/Math.PI*.5*angles;
  const rr=clamp(rho,0,1)*(rings-1),r0=Math.floor(rr),r1=Math.min(rings-1,r0+1),a0=Math.floor(a)%angles,a1=(a0+1)%angles,rt=rr-r0,at=a-Math.floor(a);
  const p00=(r0*angles+a0)*4,p01=(r0*angles+a1)*4,p10=(r1*angles+a0)*4,p11=(r1*angles+a1)*4,k=(y*EYE_GAZE_SIZE+x)*4;
  for(const {iris,polar} of irises)for(let c=0;c<4;c++){
   const v=(polar[p00+c]*(1-at)+polar[p01+c]*at)*(1-rt)+(polar[p10+c]*(1-at)+polar[p11+c]*at)*rt;
   iris[k+c]=Math.round(v*alpha*(c===3?255:1));
  }
 }
 for(const {iris,centre,radius,rasterSample,reflectionColumn,pigment,hasReflection,layer:reflection} of reflections){
  const point=[0,0],observed=[0,0,0];
  layers.push(reflection);
  if(!hasReflection)continue;
  const columns=Array.from({length:EYE_GAZE_SIZE},(_,x)=>reflectionColumn(-.65+1.3*x/(EYE_GAZE_SIZE-1)));
  for(let y=0;y<EYE_GAZE_SIZE;y++){
   const v=-.4+.8*y/(EYE_GAZE_SIZE-1),qy=(v-centre[1])/radius;
   if(Math.abs(qy)>.94)continue;
   const sy=Math.round((qy/2.16+.5)*(EYE_GAZE_SIZE-1));
   for(let x=0;x<EYE_GAZE_SIZE;x++){
    const {u,qx,top,bottom}=columns[x];
    if(v<=top||v>=bottom||Math.hypot(qx,qy)>.94)continue;
    point[0]=u;point[1]=v;
    if(pigment(point))continue;
    rasterSample(u,v,observed);
    const sx=Math.round((qx/2.16+.5)*(EYE_GAZE_SIZE-1));
    const source=(sy*EYE_GAZE_SIZE+sx)*4,k=(y*EYE_GAZE_SIZE+x)*4;
    const strength=smooth(14,40,luma(observed)-lumaAt(iris,source));
    for(let c=0;c<3;c++)reflection[k+c]=Math.round(Math.max(0,observed[c]-iris[source+c])*strength);
   }
  }
 }
 return {layers,diagnostics,bytes:EYE_GAZE_SIZE**2*4*layers.length,sourceBounds:[left,top,right,bottom]};
}

export const EYE_GAZE_GLSL=`
uniform sampler2DArray eyeMaterials;uniform int eyeMaterialLayer;
${CORNEAL_REFLECTION_GLSL}
${OCULAR_OPTICS_GLSL}
vec4 separatedEyeMaterial(vec2 p,vec2 lid,vec2 photoLid,float pixelFootprint){
 vec2 centre=livePupil+gazeOffset;
 vec2 sourcePoint=p-livePupil+referencePupil.xy;
 // Extend the nearby globe continuously where a moving lid reveals white
 // beyond the photographed aperture. Taper the extension at the canthi.
 float photoGap=photoLid.y-photoLid.x;
 if(photoGap>.025){
  float topInset=.012*smoothstep(0.,.016,photoLid.x-lid.x);
  float bottomInset=.012*smoothstep(0.,.016,lid.y-photoLid.y);
  float donorY=clamp(p.y,photoLid.x+topInset,photoLid.y-bottomInset);
  sourcePoint.y+=(donorY-p.y)*smoothstep(.025,.065,photoGap);
 }
 vec2 scleraPoint=scleraSurfacePoint(sourcePoint,p,photoLid);
 vec2 uv=(vec2(.5)+127.*clamp((scleraPoint+vec2(.65,.4))/vec2(1.3,.8),0.,1.))/128.;
 // The eye atlas has one mip level. Use it explicitly so sampling inside
 // the visible aperture does not depend on derivatives of inactive lanes.
 vec4 sclera=textureLod(eyeMaterials,vec3(uv,float(eyeMaterialLayer)),0.);
 // Shade the reconstructed diffuse surface at the current lid, including a
 // partial blink. The photographed canthi keep their own illumination.
 float scleraContact=mix(.65,1.,smoothstep(0.,.070,p.y-lid.x))*mix(.95,1.,smoothstep(0.,.035,lid.y-p.y));
 sclera.rgb*=mix(1.,scleraContact,1.-smoothstep(.34,.49,abs(sourcePoint.x)));
 vec2 q=(p-centre)/max(liveIrisRadius,.001);
 // Foreshortening and corneal refraction use the same gaze as the aperture.
 float travel=length(gazeOffset);
 vec2 direction=gazeOffset/max(travel,.00001);
 float cosine=sqrt(max(.68,1.-dot(gazeOffset,gazeOffset)/(${EYE_GLOBE_RADIUS}*${EYE_GLOBE_RADIUS})));
 q+=direction*dot(q,direction)*(1./cosine-1.);
 float radial2=dot(q,q);
 if(travel>.0001&&radial2<1.22)q=refractedIrisPoint(q,radial2);
 vec2 irisUV=(vec2(.5)+127.*clamp(q/2.16+.5,0.,1.))/128.;
 vec4 iris=textureLod(eyeMaterials,vec3(irisUV,float(eyeMaterialLayer+1)),0.);
 float radial=length(q);
 iris*=1.-smoothstep(1.03,1.08,radial);
 iris.rgb=mix(iris.rgb,sclera.rgb*iris.a,.08*smoothstep(.83,1.04,radial));
 // The recovered pigment uses one fixed diffuse illumination. The broad
 // photographed shadow must not be extrapolated into the lower aperture;
 // only the actual lid contact below shades the moving material.
 // A narrow contact shadow belongs to the stationary eyelid, not to the
 // moving pigment. Do not carry the photographed lid shadow with the iris.
 iris.rgb*=mix(.82,1.,smoothstep(0.,.070,p.y-lid.x));
 iris.rgb*=mix(.95,1.,smoothstep(0.,.035,lid.y-p.y));
 float reflectionLayer=float(${REFLECTION_LAYER}+eyeMaterialLayer/2);
 vec3 reflection=textureLod(eyeMaterials,vec3(cornealReflectionUV(p),reflectionLayer),0.).rgb;
 float scleralLight=textureLod(eyeMaterials,vec3(uv,reflectionLayer),0.).a;
 float cornea=1.-smoothstep(.94,1.16,radial);
 float visible=smoothstep(0.,.018,p.y-lid.x)*smoothstep(0.,.009,lid.y-p.y);
 vec3 eye=iris.rgb+sclera.rgb*(1.-iris.a);
 vec3 wet=(reflection*cornea*reflectionGain+vec3(scleralLight*(1.-iris.a)))*visible+vec3(ocularWetRim(p,lid,pixelFootprint));
 // The live aperture clips the globe. Its rim must not fall back to the
 // resting photo's iris when the texture's original coverage tapers out.
 float coverage=max(sclera.a,smoothstep(.010,.052,travel));
 return vec4(min(vec3(1.),eye+wet),coverage);
}
`;

// The globe is shared by all photographic donors of the lid. Sample it
// once per visible fragment, before blending those donors.
export const EYE_APERTURE_GLSL=` float aperture=channel==0?clamp((live.y-live.x)/max(aa*2.,.001),0.,1.):0.;
 vec4 ocular=vec4(0.);
 if(channel==0&&referenceIris==1&&interior*aperture>0.){
  ocular=separatedEyeMaterial(p,live,eyePhoto,eyePixelFootprint);
  ocular.a*=ocularMaterialWeight();
 }`;
