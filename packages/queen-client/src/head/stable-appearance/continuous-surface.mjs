import {applyObservedHairCrown,compileObservedHairCrown} from './observed-hair-crown.mjs';
import {compileHeadOrigin,compileHeadRotationBasis} from './head-origin.mjs';
import {compileBrowExpression} from './brow-expression.mjs';
import {compileLowerFaceVolume} from './lower-face-volume.mjs';
import {compileSpeechSurface,sharedSpeechSurface} from './speech-surface.mjs';
import {compileObservedHeadFields} from './observed-head-fields.mjs';
import {compileHairTurnContour,compileLeftCrownContour,compileShortSideHairContour,hairEarBandWeight} from './hair-volume.mjs';
// Recover the three shared weak-perspective displacement fields from
// certified reference-depth archives, then rotate at the requested angle.
// A reconstruction residual rejects archives that do not obey this model.
export function compileContinuousSurface(manifest,geometry,motionLandmarks,{independentAxes=false,volumetricSpeech=false,roundedSpeech=false,lowerFaceVolume=false,expressiveBrows=false,portraitRefinements={},observedHead,shareSpeech=false}={}){
 const n=manifest.vertices,angularLimits={...(manifest.calibration.requestedDegreesPerUnit??{yaw:9,pitch:9})};
 if(![angularLimits.yaw,angularLimits.pitch].every(v=>Number.isFinite(v)&&v>0&&v<=24))throw new RangeError('Invalid continuous angular limits');
 const recovered=geometry.surfaceBasis?{basis:geometry.surfaceBasis,maximumResidual:0}:fitSurfaceBasis(manifest,geometry);
 const sharedDepth=motionLandmarks?.surfaceDepth,maximumResidual=recovered.maximumResidual;
 const basis=sharedDepth?compileHeadRotationBasis(geometry.reference,recovered.basis,motionLandmarks):recovered.basis;
 if(observedHead&&!sharedDepth)throw new RangeError('Observed head corrections require shared depth');
 const motion=motionLandmarks?compileMotionFields(manifest,geometry,motionLandmarks,!(expressiveBrows&&sharedDepth)):null;
 const depthTemplate=geometry.surfaceBasis?{gain:motionLandmarks.surfaceDepth.gain,views:[]}:motionLandmarks?estimateNativeDepth(manifest,geometry,motionLandmarks):{gain:1,views:[]};
 if(volumetricSpeech&&!sharedDepth)throw new RangeError('Speech volume requires a shared depth surface');
 if(independentAxes&&!sharedDepth)throw new RangeError('Independent axes require a shared depth surface');
 const lateralDepth=new Float64Array(n);
 for(const [index,offset] of motionLandmarks?.lateralDepth?.entries??[])lateralDepth[index]=offset;
 if(sharedDepth){for(const [index,offset] of sharedDepth.entries)lateralDepth[index]=offset;depthTemplate.gain=sharedDepth.gain;depthTemplate.reason='shared reference volume';}
 const headOrigin=sharedDepth?compileHeadOrigin(geometry.reference,geometry.indices,basis,motionLandmarks):null;
 const lowerFace=lowerFaceVolume&&sharedDepth?compileLowerFaceVolume(geometry.reference,motionLandmarks.landmarks,Float64Array.from({length:n},(_,i)=>(basis[i*3+2]+lateralDepth[i])*depthTemplate.gain),portraitRefinements):null;
 if(lowerFace)for(let i=0;i<n;i++)lateralDepth[i]+=lowerFace.relief[i]/depthTemplate.gain;
 // Compile anatomical speech binding only when articulation is requested.
 const browExpression=expressiveBrows&&sharedDepth?compileBrowExpression(geometry.reference,motionLandmarks.landmarks):null;
 // The oral reference uses a separate pose and targets, with the same
 // immutable anatomical fields as the surface that is actually rendered.
 const compiledObserved=observedHead?(observedHead.compiled??compileObservedHeadFields(observedHead.descriptor,n,observedHead.expectedBindings)):null;
 const shortSideHair=compileShortSideHairContour(geometry.reference,manifest.hairVolume?.shortSideContour);
 const hairVolume=manifest.hairVolume;
 const leftCrown=compileLeftCrownContour(hairVolume?.leftCrownContour);
 const observedCrown=compileObservedHairCrown(hairVolume?.observedCrown,geometry.reference);
 const turnContours=hairVolume?.turnContours;
 const hairEar=turnContours?.ear?new Float32Array(n*2):null;
 if(hairEar){
  const sample=compileHairTurnContour(turnContours.ear),offset=[0,0];
  for(let i=0;i<hairEar.length;i+=2){
   sample(geometry.reference[i],geometry.reference[i+1],offset);
   hairEar.set(offset,i);
  }
 }
 function createProjection(){
  const depth={...depthTemplate};
  const target=new Float32Array(n*2),headTarget=new Float32Array(n*2),dentalTarget=new Float32Array(n*2),bodyRestDepth=new Float32Array(n);
  const projectedDepth=sharedDepth?new Float32Array(n):null;
  const observed=compiledObserved?.fork()??null;
  // The rear shell has its own target. headTarget remains the uncorrected
  // body-rest input of mandibular articulation and rigid dental attachments.
  const rearTarget=observed||leftCrown?new Float32Array(n*2):headTarget,rearDisplacement=observed?new Float64Array(n*2):null;
  const rollSin=new Float64Array(n),rollCos=new Float64Array(n);
  let speech=null;
  const project=(yaw,pitch,roll=0,brow=0,gain=depth.gain,articulation)=>{
   if((roll!==0||brow!==0)&&!motion)throw Error('Measured motion landmarks required');
   const rotation=coefficients(yaw,pitch);
   // Shared-depth geometry uses one 3D relief for both axes. Authoring geometry
   // without shared depth uses separate lateral and vertical displacements.
   if(sharedDepth){
    const a=-yaw*Math.PI/180,b=pitch*Math.PI/180,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
    for(let i=0;i<n;i++){
     const dx=lowerFace?.chinContour[i*2]??0,dy=lowerFace?.chinContour[i*2+1]??0;
     const x=basis[i*3]+dx,y=basis[i*3+1]+dy,z=(basis[i*3+2]+lateralDepth[i])*gain;
     target[i*2]=geometry.reference[i*2]+dx+(ca-1)*x+sa*z;
     target[i*2+1]=geometry.reference[i*2+1]+dy+sb*sa*x+(cb-1)*y-sb*ca*z;
     projectedDepth[i]=cb*(-sa*x+ca*z)+sb*y;
    }
   }else for(let i=0;i<n;i++)for(let d=0;d<2;d++){let v=geometry.reference[i*2+d];for(let j=0;j<3;j++)v+=rotation[d][j]*(basis[i*3+j]+(d===0&&j===2?lateralDepth[i]:0))*(d===0&&j===2?gain:1);target[i*2+d]=v;}
   // Teeth attach to the maxilla, not to the speech displacement of the lips,
   // cheeks or mandible. Keep a second projection before articulation.
   headTarget.set(target);dentalTarget.set(target);if(projectedDepth)bodyRestDepth.set(projectedDepth);
   // The external lip shell may be registered more closely to the maxilla;
   // this must never move the already accepted rigid tooth row with the lips.
   if(lowerFace){const a=-yaw*Math.PI/180,b=pitch*Math.PI/180,sa=Math.sin(a),sbca=Math.sin(b)*Math.cos(a);
    for(let i=0;i<n;i++){dentalTarget[2*i]-=sa*lowerFace.externalRelief[i];dentalTarget[2*i+1]+=sbca*lowerFace.externalRelief[i];}
   }
   if(observed){rearTarget.set(headTarget);observed.apply(target,rearTarget,yaw/angularLimits.yaw,pitch/angularLimits.pitch);for(let i=0;i<n*2;i++)rearDisplacement[i]=rearTarget[i]-headTarget[i];}
   if(articulation){if(!motionLandmarks)throw Error('Measured speech landmarks required');speech??=shareSpeech?sharedSpeechSurface(geometry,motionLandmarks,roundedSpeech):compileSpeechSurface(geometry,motionLandmarks,{roundedSpeech});if(volumetricSpeech)speech.applyVolume(target,projectedDepth,{...articulation,yaw,pitch});else speech.apply(target,{...articulation,yaw:-yaw,pitch});}
   if(articulation&&lowerFace)lowerFace.apply(target,projectedDepth,{...articulation,yaw,pitch,bodyRestTarget:headTarget,bodyRestDepth});
   if(browExpression)browExpression.apply(target,headTarget,projectedDepth,{brow,yaw,pitch});
   const fieldBrow=browExpression?0:brow;
   if(motion&&(roll!==0||fieldBrow!==0))for(let i=0;i<n;i++){
    let x=target[i*2],y=target[i*2+1]-fieldBrow*(motion.brow?.[i]??0);
    const angle=roll*6*Math.PI/180*motion.roll[i],dx=x-motion.pivot[0],dy=y-motion.pivot[1],cr=Math.cos(angle),sr=Math.sin(angle);
    rollCos[i]=cr;rollSin[i]=sr;
    target[i*2]=angle===0?x:motion.pivot[0]+dx*cr-dy*sr;
    target[i*2+1]=angle===0?y:motion.pivot[1]+dx*sr+dy*cr;
    const hx=headTarget[i*2],hy=headTarget[i*2+1]-fieldBrow*(motion.brow?.[i]??0),hdx=hx-motion.pivot[0],hdy=hy-motion.pivot[1];
    headTarget[i*2]=angle===0?hx:motion.pivot[0]+hdx*cr-hdy*sr;
    headTarget[i*2+1]=angle===0?hy:motion.pivot[1]+hdx*sr+hdy*cr;
    const dentalX=dentalTarget[i*2],dentalY=dentalTarget[i*2+1],ddx=dentalX-motion.pivot[0],ddy=dentalY-motion.pivot[1];
    dentalTarget[i*2]=angle===0?dentalX:motion.pivot[0]+ddx*cr-ddy*sr;
    dentalTarget[i*2+1]=angle===0?dentalY:motion.pivot[1]+ddx*sr+ddy*cr;
   }
   // The restored origin translates the skull as one rigid body, including roll.
   // Its C1 spatial support handles the body transition; applying local roll weights
   // again here would deform the relative facial shape.
   headOrigin?.apply(target,headTarget,dentalTarget,projectedDepth,yaw,pitch,roll);
   if(observed)for(let i=0;i<n;i++){
    const cr=motion&&roll!==0?rollCos[i]:1,sr=motion&&roll!==0?rollSin[i]:Math.sin(motion?roll*6*Math.PI/180*motion.roll[i]:0),dx=rearDisplacement[2*i],dy=rearDisplacement[2*i+1];
    rearTarget[2*i]=headTarget[2*i]+dx*cr-dy*sr;
    rearTarget[2*i+1]=headTarget[2*i+1]+dx*sr+dy*cr;
   }
   if(shortSideHair&&yaw<0){
    const strength=-yaw/angularLimits.yaw,angle=roll*Math.PI/30;
    const xGain=strength*Math.cos(angle),yGain=strength*Math.sin(angle);
    for(let i=0;i<n;i++){
     const offset=shortSideHair[i];
     if(offset===0)continue;
     target[i*2]+=offset*xGain;
     target[i*2+1]+=offset*yGain;
     const back=observed?rearTarget:headTarget;
     back[i*2]+=offset*xGain;
     back[i*2+1]+=offset*yGain;
    }
   }
   if(hairEar&&yaw<0){
    const weight=-yaw/angularLimits.yaw*hairEarBandWeight(pitch/angularLimits.pitch);
    const angle=roll*Math.PI/30,cos=weight*Math.cos(angle),sin=weight*Math.sin(angle);
    for(let i=0;i<hairEar.length;i+=2){
     const x=hairEar[i],y=hairEar[i+1];
     if(x===0&&y===0)continue;
     const dx=x*cos-y*sin,dy=x*sin+y*cos;
     target[i]+=dx;
     target[i+1]+=dy;
     const back=observed?rearTarget:headTarget;
     back[i]+=dx;
     back[i+1]+=dy;
    }
   }
   if(leftCrown){
    if(!observed)rearTarget.set(headTarget);
    if(yaw<0){
     const t=Math.min(1,-yaw/angularLimits.yaw),strength=t*t*(3-2*t),angle=roll*Math.PI/30;
     const c=Math.cos(angle),s=Math.sin(angle),[px,py]=motion?.pivot??[.5,.5];
     const xGain=strength*c,yGain=strength*s;
     for(const layer of [target,rearTarget])for(let i=0;i<layer.length;i+=2){
      const dx=layer[i]-px,dy=layer[i+1]-py;
      const x=px+dx*c+dy*s,y=py-dx*s+dy*c;
      const inset=leftCrown.shift(x,y),drop=leftCrown.drop?.(x,y)??0;
      if(inset===0&&drop===0)continue;
      layer[i]+=inset*xGain-drop*yGain;layer[i+1]+=inset*yGain+drop*xGain;
     }
    }
   }
   applyObservedHairCrown(observedCrown,target,rearTarget,yaw,pitch,roll);
   return target;
  };
  if(motion&&!sharedDepth){
   depth.requestedGain=depth.gain;
   depth.geometryMargin=boundDepthGain(project,geometry.indices,depth.gain,angularLimits);
   depth.gain=depth.geometryMargin.gain;
  }
  project(0,0);
  return {fork:createProjection,target,headTarget,rearTarget,dentalTarget,observedHeadWeights:observed?.weights??null,projectedDepth,maximumResidual,depth,headOriginDiagnostics:headOrigin?{pivotDepth:headOrigin.pivotDepth,bodyAnchor:'crop-boundary'}:null,browDiagnostics:browExpression?.diagnostics??null,lowerFaceDiagnostics:lowerFace?.diagnostics??null,get speechDiagnostics(){return speech?.diagnostics??null;},update(yaw,pitch,roll=0,brow=0,articulation){
   if(![yaw,pitch,roll,brow].every(Number.isFinite)||(independentAxes?Math.max(Math.abs(yaw)/angularLimits.yaw,Math.abs(pitch)/angularLimits.pitch):Math.abs(yaw)/angularLimits.yaw+Math.abs(pitch)/angularLimits.pitch)>1.0000001||Math.abs(roll)>1||Math.abs(brow)>1)throw Error('Continuous motion outside supported domain');
   project(yaw,pitch,roll,brow,depth.gain,articulation);
   // A shared 3D surface can overlap itself in projection. Its GPU depth buffer
   // resolves visibility; a 2D triangle flip alone is not a failure. Reject
   // nonfinite/clipped coordinates before upload. Authoring projections without
   // a depth buffer must remain free of folds.
   if(sharedDepth){
    // A common skull translation can cross the image boundary; rasterization
    // clips it. Bound that motion by the measured pivot, never a free margin.
    const clipMargin=Math.abs(headOrigin?.pivotDepth??0)*Math.hypot(Math.sin(yaw*Math.PI/180),Math.sin(pitch*Math.PI/180))+2**-23;
    for(let i=0;i<target.length;i++){const v=target[i];if(!Number.isFinite(v)||v< -clipMargin||v>1+clipMargin)throw Error('Unsafe shared depth surface pose');}
    for(let i=0;i<projectedDepth.length;i++){const v=projectedDepth[i];if(!Number.isFinite(v)||Math.abs(v)>=1)throw Error('Unsafe shared depth surface pose');}
    if(rearTarget!==headTarget)for(let i=0;i<rearTarget.length;i++){const v=rearTarget[i];if(!Number.isFinite(v)||v< -clipMargin||v>1+clipMargin)throw Error('Unsafe rear surface pose');}
   }
   else if(geometry.indices&&surfaceMargin(target,geometry.indices)<=.01)throw Error('Unsafe continuous surface pose');
   return target;
  }};
 }
 return createProjection();
}
function triangleArea(xy,indices,j){const a=indices[j]*2,b=indices[j+1]*2,c=indices[j+2]*2;return ((xy[b]-xy[a])*(xy[c+1]-xy[a+1])-(xy[b+1]-xy[a+1])*(xy[c]-xy[a]))*768*768;}
function surfaceMargin(xy,indices){
 if(xy.some(x=>!Number.isFinite(x)||x<0||x>1))return -Infinity;
 let minimum=Infinity;for(let j=0;j<indices.length;j+=3)minimum=Math.min(minimum,triangleArea(xy,indices,j));return minimum;
}
/** Bound the single archive-wide gain, retaining half each baseline triangle's
 * area on a fixed pose lattice. No pose-dependent gain or portrait exceptions.
 * Area is quadratic in gain even with locally weighted roll. */
export function boundDepthGain(project,indices,requestedGain,angularLimits={yaw:9,pitch:9}){
 if(!indices?.length)throw Error('Motion surface needs triangle indices');
 let limit=1,poses=0,baselineMinimum=Infinity;
 for(let y=-9;y<=9;y+=1.5)for(let p=-9;p<=9;p+=1.5){
  if(Math.abs(y)+Math.abs(p)>9)continue;
  const yaw=y*angularLimits.yaw/9,pitch=p*angularLimits.pitch/9;
  for(const roll of [-1,0,1])for(const brow of [-1,0,1]){
   const base=project(yaw,pitch,roll,brow,1).slice(),half=project(yaw,pitch,roll,brow,(1+requestedGain)/2).slice(),end=project(yaw,pitch,roll,brow,requestedGain);poses++;
   const margin=surfaceMargin(base,indices);baselineMinimum=Math.min(baselineMinimum,margin);
   if(margin<=.01)throw Error('Baseline motion surface fails geometry margin');
   for(let i=0;i<end.length;i++)if(end[i]<0||end[i]>1){const delta=end[i]-base[i];limit=Math.min(limit,((delta>0?1:0)-base[i])/delta);}
   for(let j=0;j<indices.length;j+=3){
    const a0=triangleArea(base,indices,j),ah=triangleArea(half,indices,j),a1=triangleArea(end,indices,j),c=a0*.5,b=4*ah-a1-3*a0,a=2*(a1+a0-2*ah);
    if(Math.abs(a)<1e-7){if(b<0)limit=Math.min(limit,-c/b);continue;}
    const d=b*b-4*a*c;if(d<0)continue;
    for(const root of [(-b-Math.sqrt(d))/(2*a),(-b+Math.sqrt(d))/(2*a)])if(root>0&&root<limit)limit=root;
   }
  }
 }
 const fraction=limit<1?Math.max(0,limit*.9):1,gain=1+(requestedGain-1)*fraction;
 return {gain,poses,baselineMinimumDoubledArea:baselineMinimum,retainedBaselineArea:.5,continuousDomainCertificate:false};
}
function median(a){const s=a.slice().sort((x,y)=>x-y);return s[Math.floor(s.length/2)];}
function solve3(matrix,rhs){
 const a=matrix.map((r,i)=>[...r,rhs[i]]);
 for(let j=0;j<3;j++){let best=j;for(let i=j+1;i<3;i++)if(Math.abs(a[i][j])>Math.abs(a[best][j]))best=i;[a[j],a[best]]=[a[best],a[j]];const p=a[j][j];if(Math.abs(p)<1e-12)return null;for(let c=j;c<4;c++)a[j][c]/=p;for(let i=0;i<3;i++)if(i!==j){const w=a[i][j];for(let c=j;c<4;c++)a[i][c]-=w*a[j][c];}}
 return a.map(r=>r[3]);
}
/** Fit one depth gain, rather than morphing the neutral face to each generated
 * photograph. Independent translation and scale absorb FLUX framing drift.
 * Poorly registered views cannot set the gain. */
export function estimateNativeDepth(m,g,measurement){
 const p=measurement.landmarks,rows=[],views=[];
 // Appended articulation vertices interpolate old photographic coordinates.
 // They are not additional independent observations for the depth regression.
 const count=measurement.depthFitVertexCount??m.vertices;
 if(!Number.isInteger(count)||count<4||count>m.vertices)throw Error('Invalid depth fitting vertex support');
 for(let i=0;i<count;i++){
  let index=-1,distance=.0002**2;
  for(let j=0;j<468;j++){const dx=g.reference[2*i]-p[j][0],dy=g.reference[2*i+1]-p[j][1],d=dx*dx+dy*dy;if(d<distance){index=j;distance=d;}}
  if(index>=0)rows.push({index:i,a:[1,p[index][0],p[index][2]]});
 }
 if(rows.length<80)return {gain:1,views,reason:'insufficient bound face points'};
 const eyeDistance=Math.hypot(p[468][0]-p[473][0],p[468][1]-p[473][1]);
 for(const layer of [1,3]){
  const observed=rows.map(r=>g.source[(layer*m.vertices+r.index)*2]),weights=rows.map(()=>1);let fitted=null,residual=[];
  for(let iteration=0;iteration<4;iteration++){
   const matrix=Array.from({length:3},()=>[0,0,0]),rhs=[0,0,0];
   for(let r=0;r<rows.length;r++)for(let i=0;i<3;i++){rhs[i]+=weights[r]**2*rows[r].a[i]*observed[r];for(let j=0;j<3;j++)matrix[i][j]+=weights[r]**2*rows[r].a[i]*rows[r].a[j];}
   fitted=solve3(matrix,rhs);if(!fitted)break;
   residual=rows.map((r,i)=>Math.abs(observed[i]-r.a.reduce((s,a,j)=>s+a*fitted[j],0)));
   residual.forEach((r,i)=>weights[i]=Math.min(1,.003/(r+1e-9)));
  }
  if(!fitted)continue;
  const angle=-m.calibration.nativeRelativeYawPitch[layer][0]*Math.PI/180,gain=fitted[2]*Math.cos(angle)/(fitted[1]*Math.sin(angle)),error=median(residual);
  const accepted=Number.isFinite(gain)&&gain>=.8&&gain<=1.8&&error<=eyeDistance*.04;
  views.push({layer,gain,medianResidualPx:error*768,accepted});
 }
 const accepted=views.filter(v=>v.accepted);let weight=0,gain=0;
 for(const v of accepted){const w=1/Math.max(1,v.medianResidualPx)**2;weight+=w;gain+=w*v.gain;}
 return {gain:weight?gain/weight:1,views,reason:weight?'native-view robust fit':'no consistent native view'};
}
function coefficients(yaw,pitch){
 const a=-yaw*Math.PI/180,b=pitch*Math.PI/180;
 return [[Math.cos(a)-1,0,Math.sin(a)],[Math.sin(b)*Math.sin(a),Math.cos(b)-1,-Math.sin(b)*Math.cos(a)]];
}
function smooth(a,b,x){const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);}
function compileMotionFields(manifest,geometry,measurement,legacyBrow){
 if(measurement.imageSha256!==manifest.sources[0].rgbSha256)throw Error('Motion landmarks belong to another photograph');
 const p=measurement.landmarks;if(!Array.isArray(p)||p.length!==478||p.some(r=>r.length!==3||r.some(v=>!Number.isFinite(v))))throw Error('Invalid measured motion landmarks');
 const eyes=[p[468],p[473]],distance=Math.hypot(eyes[0][0]-eyes[1][0],eyes[0][1]-eyes[1][1]);
 if(distance<.06||distance>.5)throw Error('Unsupported face size for local motion');
 const mid=[(eyes[0][0]+eyes[1][0])/2,(eyes[0][1]+eyes[1][1])/2],height=p[152][1]-p[10][1],pivot=[mid[0],p[152][1]+height*.10];
 if(height<distance||height>distance*4)throw Error('Unsupported face support');
 const brows=[[70,63,105,66,107],[336,296,334,293,300]].map(ids=>ids.map(i=>p[i]));
 for(const curve of brows)for(let j=1;j<curve.length;j++)if(Math.hypot(curve[j][0]-curve[j-1][0],curve[j][1]-curve[j-1][1])<1e-5)throw Error('Unobservable eyebrow segment');
 const roll=new Float32Array(manifest.vertices),brow=legacyBrow?new Float32Array(manifest.vertices):null;
 for(let i=0;i<manifest.vertices;i++){
  const x=geometry.reference[i*2],y=geometry.reference[i*2+1];
  roll[i]=(1-smooth(p[152][1]-.12*height,p[152][1]+.40*height,y))*(1-smooth(distance*1.05,distance*2.15,Math.abs(x-mid[0])))*smooth(0,.10,x)*(1-smooth(.90,1,x))*smooth(0,.10,y)*(1-smooth(.90,1,y));
  if(!brow)continue;
  let weight=0;
  for(const curve of brows)for(let j=1;j<curve.length;j++){
   const a=curve[j-1],b=curve[j],dx=b[0]-a[0],dy=b[1]-a[1],t=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)));
   const qx=(x-a[0]-t*dx)/(distance*.18),qy=(y-a[1]-t*dy)/(distance*.16);
   weight=Math.max(weight,1-smooth(.12,1,Math.hypot(qx,qy)));
  }
  brow[i]=distance*.045*weight;
 }
 return {roll,brow,pivot};
}

/** Compile measured working geometry once; final archives store only this basis. */
export function fitSurfaceBasis(manifest,geometry){
 const n=manifest.vertices,rows=[];
 for(const [y,p] of manifest.nodes){
  const w=[1-Math.abs(y)-Math.abs(p),Math.max(0,-y),Math.max(0,-p),Math.max(0,y),Math.max(0,p)];
  const degrees=[0,0];for(let j=0;j<5;j++)for(let d=0;d<2;d++)degrees[d]+=w[j]*manifest.calibration.nativeRelativeYawPitch[j][d];
  rows.push(...coefficients(...degrees));
 }
 const gram=Array.from({length:3},(_,i)=>Array.from({length:3},(_,j)=>rows.reduce((s,r)=>s+r[i]*r[j],0)));
 const augmented=gram.map((r,i)=>[...r,...[0,1,2].map(j=>Number(i===j))]);
 for(let j=0;j<3;j++){
  let best=j;for(let i=j+1;i<3;i++)if(Math.abs(augmented[i][j])>Math.abs(augmented[best][j]))best=i;
  [augmented[j],augmented[best]]=[augmented[best],augmented[j]];
  const pivot=augmented[j][j];if(Math.abs(pivot)<1e-10)throw Error('Unobservable reference depth');
  for(let c=0;c<6;c++)augmented[j][c]/=pivot;
  for(let i=0;i<3;i++)if(i!==j){const scale=augmented[i][j];for(let c=0;c<6;c++)augmented[i][c]-=scale*augmented[j][c];}
 }
 const inverse=augmented.map(r=>r.slice(3)),basis=new Float64Array(n*3);
 let maximumResidual=0;
 for(let i=0;i<n;i++){
  const rhs=[0,0,0];for(let r=0;r<rows.length;r++){const v=geometry.target[(Math.floor(r/2)*n+i)*2+r%2]-geometry.reference[i*2+r%2];for(let j=0;j<3;j++)rhs[j]+=rows[r][j]*v;}
  for(let j=0;j<3;j++)basis[i*3+j]=inverse[j].reduce((s,v,d)=>s+v*rhs[d],0);
  for(let r=0;r<rows.length;r++){let v=geometry.reference[i*2+r%2];for(let j=0;j<3;j++)v+=rows[r][j]*basis[i*3+j];maximumResidual=Math.max(maximumResidual,Math.abs(v-geometry.target[(Math.floor(r/2)*n+i)*2+r%2])*768);}
 }
 if(maximumResidual>.001)throw Error('Archive is not a consistent reference-depth surface: '+maximumResidual);
 return {basis,maximumResidual};
}
