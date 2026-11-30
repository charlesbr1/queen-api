/** Bounded lower-face relief and mandibular accompaniment. The photographs do
 * not measure a jaw hinge: this is a small perceptual correction in head space,
 * rotated once with the existing surface, never a screen-space counter-warp. */
const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};
export function compileLowerFaceVolume(reference,landmarks,restDepth,{volume=false,tissue=false}={}){
 const n=reference.length/2;
 if(restDepth.length!==n)throw new RangeError('Lower-face depth length');
 const l=landmarks[61],r=landmarks[291],cx=(l[0]+r[0])/2,cy=(l[1]+r[1])/2,dx=r[0]-l[0],dy=r[1]-l[1],length=Math.hypot(dx,dy),ex=dx/length,ey=dy/length;
 if(!Number.isFinite(length)||length<.03||length>.4)throw new RangeError('Lower-face mouth frame');
 const frame=p=>[((p[0]-cx)*ex+(p[1]-cy)*ey)/length,(-(p[0]-cx)*ey+(p[1]-cy)*ex)/length];
 // Measured lower facial contour. Feather across it to avoid a seam at the neck.
 const outline=[234,93,132,58,172,136,150,149,176,148,152,377,400,378,379,365,397,288,361,323,454].map(id=>frame(landmarks[id]));
 const segments=outline.map((b,i)=>{
  const a=outline[(i+outline.length-1)%outline.length],vx=b[0]-a[0],vy=b[1]-a[1];
  return {a,b,vx,vy,length2:vx*vx+vy*vy};
 });
 const featherStart=.10,margin=featherStart+1e-12;
 const left=Math.min(...outline.map(p=>p[0]))-margin,right=Math.max(...outline.map(p=>p[0]))+margin;
 const top=Math.min(...outline.map(p=>p[1]))-margin,bottom=Math.max(...outline.map(p=>p[1]))+margin;
 const bounded=segments.every(s=>s.length2>0);
 function boundaryDistance(x,y){
  if(bounded&&(x<left||x>right||y<top||y>bottom))return -featherStart;
  let inside=false,distance=Infinity;
  for(const {a,b,vx,vy,length2} of segments){
   const t=Math.max(0,Math.min(1,((x-a[0])*vx+(y-a[1])*vy)/length2));
   distance=Math.min(distance,Math.hypot(x-a[0]-t*vx,y-a[1]-t*vy));
   if((a[1]>y)!==(b[1]>y)&&x<(b[0]-a[0])*(y-a[1])/(b[1]-a[1])+a[0])inside=!inside;
  }
  return (inside?1:-1)*distance;
 }
 const depthAt=p=>{let nearest=0,d=Infinity;for(let i=0;i<n;i++){const q=(reference[2*i]-p[0])**2+(reference[2*i+1]-p[1])**2;if(q<d){nearest=i;d=q;}}return restDepth[nearest];};
 const mid=[2,164,0,13,17,18,200,199,175,152].map(id=>({y:frame(landmarks[id])[1],z:depthAt(landmarks[id])})).sort((a,b)=>a.y-b.y);
 function centreDepth(y){let j=0;while(j<mid.length-2&&y>mid[j+1].y)j++;const a=mid[j],b=mid[j+1],t=Math.max(0,Math.min(1,(y-a.y)/(b.y-a.y)));return a.z+(b.z-a.z)*t;}
 const hingeY=cy-.43*length,hingeZ=(depthAt(landmarks[172])+depthAt(landmarks[397]))/2+.25*length;
 const chinY=frame(landmarks[152])[1],angle=(tissue?2.8:2)*Math.PI/180,jawSin=Math.sin(angle),jawCos=Math.cos(angle)-1;
 const bodySupport=new Float64Array(n),relief=new Float64Array(n),externalRelief=new Float64Array(n),jaw=new Float64Array(n*2),lateralTissue=new Float64Array(n);let affected=0,maxRelief=0,maxJaw=0;
 for(let i=0;i<n;i++){
  const [x,y]=frame([reference[2*i],reference[2*i+1]]);
  const boundary=smooth(-featherStart,.20,boundaryDistance(x,y));
  const vertical=smooth(-.85,-.45,y)*(1-smooth(.86,1.12,y));
  // Protect the whole oral chart, not only the coloured lips. Its surrounding
  // triangles supply both dental registration and lip contour projection.
  const oral=smooth(1,1.42,Math.hypot(x/.80,(y+.04)/.64));
  const support=boundary*vertical*oral;
  // Share a mandibular body across the chin and lower cheek. The entire oral
  // chart remains a phonetic soft-tissue constraint; upper face and neck pin.
  bodySupport[i]=boundary*smooth(.12,.76,y)*(1-smooth(chinY+.04,chinY+.5,y))*oral;
  const periOral=tissue?boundary*vertical*smooth(1,1.45,Math.hypot(x/.58,(y+.02)/.30))*smooth(-.22,.15,y):0;
  // Register the external lip shell to the same posterior curvature family
  // as the rigid dental arch. Keep a little more external relief (.28 vs .22),
  // retain the measured asymmetry, and feather into surrounding skin. This is
  // a rest-depth correction: frontal XY and central enamel registration stay
  // exact, while inner/outer lip contours rotate through the same surface.
  const lipShell=volume?smooth(.10,.42,Math.abs(x))*(1-smooth(.52,.95,Math.abs(x)))*smooth(-.65,-.35,y)*(1-smooth(.45,.80,y)):0;
  if(!support&&!periOral&&!lipShell)continue;
  // Keep the neutral XY photograph and oral anchors. Redistribute depth over
  // the cheek/jaw shoulder instead of counter-warping a turned image.
  const limit=(volume?.085:.065)*length;
  let z=Math.max(-limit,Math.min(limit,(volume?.17:.10)*(centreDepth(y)-restDepth[i])))*support;
  if(lipShell){
   const shellDepth=centreDepth(y)+.28*(x/.5)**2*length;
   const shellResidual=Math.max(-.08*length,Math.min(.08*length,.55*(shellDepth-restDepth[i])));
   externalRelief[i]=(shellResidual-z)*lipShell;
   z+=externalRelief[i];
  }
  relief[i]=z;maxRelief=Math.max(maxRelief,Math.abs(z));
  // Two degrees of extra opening about an approximate ear-height hinge, with
  // smooth spatial support. The accepted lip motion remains untouched.
  const amount=support*smooth(-.12,.42,y);
  const v=(reference[2*i+1]-hingeY)*ex-(reference[2*i]-cx)*ey,w=restDepth[i]-hingeZ;
  jaw[2*i]=amount*(jawCos*v-jawSin*w);
  jaw[2*i+1]=amount*(jawSin*v+jawCos*w);
  if(tissue){
   const cheek=Math.exp(-(((Math.abs(x)-.68)/.31)**2+((y-.23)/.48)**2))*periOral;
   lateralTissue[i]=-.006*length*x*cheek;
   jaw[2*i]+=.012*length*cheek;
   jaw[2*i+1]-=.006*length*cheek;
  }
  maxJaw=Math.max(maxJaw,Math.hypot(jaw[2*i],jaw[2*i+1]));affected++;
 }
 // Small depth irregularities become stretched triangles under combined yaw
 // and pitch. Fit a local tangent plane only in the two skin transition zones.
 // Anatomical anchors and the dental surface remain exact. The correction is
 // static in head space, so it cannot introduce pose-dependent counter-motion.
 const continuity=new Float64Array(n),chinContour=new Float64Array(n*2);let continuityVertices=0,maximumContinuity=0,chinVertices=0,maximumChin=0,maximumChinContour=0,jawContourVertices=0,maximumJawContour=0;
 if(volume){
  const protectedPoints=[1,4,2,164,0,13,14,17,18,61,291,37,267,84,314].map(id=>landmarks[id]);
  const corrected=Float64Array.from(restDepth,(z,i)=>z+relief[i]);
  const weights=Float64Array.from({length:n},(_,i)=>{
   const p=[reference[2*i],reference[2*i+1]],[x,y]=frame(p);
   const cheek=Math.exp(-(((Math.abs(x)-.68)/.22)**2+((y+.02)/.30)**2));
   const subnasal=Math.exp(-(((Math.abs(x)-.24)/.13)**2+((y+.32)/.16)**2));
   const skin=smooth(1,1.5,Math.hypot(x/.51,(y-.06)/.24));
   let clearance=Infinity;
   for(const q of protectedPoints)clearance=Math.min(clearance,Math.hypot(p[0]-q[0],p[1]-q[1])/length);
   return Math.max(cheek,subnasal)*skin*smooth(.08,.18,clearance);
  });
  continuity.set(regularizeSkinDepth(reference,corrected,weights,.27*length,.018*length));
  for(let i=0;i<n;i++)if(continuity[i]){
   relief[i]+=continuity[i];externalRelief[i]+=continuity[i];continuityVertices++;
   maximumContinuity=Math.max(maximumContinuity,Math.abs(continuity[i]));maxRelief=Math.max(maxRelief,Math.abs(relief[i]));
  }
  // The short transition below the chin is steeper than the cheek surface.
  // Small sampled depth corners become visible when pitching the head. Ease
  // only this narrow band, retaining the photographic texture and
  // rotating the correction with the head, not with a screen-space warp.
  const chin=frame(landmarks[152]);
  const chinWeights=Float64Array.from({length:n},(_,i)=>{
   const [x,y]=frame([reference[2*i],reference[2*i+1]]);
   return Math.exp(-(((x-chin[0])/.95)**4+((y-chin[1])/.20)**2));
  });
  const chinRelief=regularizeSkinDepth(reference,Float64Array.from(restDepth,(z,i)=>z+relief[i]),chinWeights,.34*length,.035*length);
  for(let i=0;i<n;i++)if(chinRelief[i]){
   relief[i]+=chinRelief[i];externalRelief[i]+=chinRelief[i];chinVertices++;
   maximumChin=Math.max(maximumChin,Math.abs(chinRelief[i]));maxRelief=Math.max(maxRelief,Math.abs(relief[i]));
  }
  // Ease the small corners of the measured chin curve by about one pixel
  // at this portrait scale. Arc-length weights avoid lateral drift when the
  // landmark spacing is asymmetric; only the normal component is retained.
  const curve=[136,150,149,176,148,152,377,400,378,379,365].map(id=>landmarks[id]);
  const residual=curve.map((p,i)=>{
   if(i===0||i===curve.length-1)return [0,0];
   const a=curve[i-1],b=curve[i+1],u=Math.hypot(p[0]-a[0],p[1]-a[1]),v=Math.hypot(b[0]-p[0],b[1]-p[1]);
   const span=Math.hypot(b[0]-a[0],b[1]-a[1]),nx=-(b[1]-a[1])/span,ny=(b[0]-a[0])/span;
   const bend=((a[0]*v+b[0]*u)/(u+v)-p[0])*nx+((a[1]*v+b[1]*u)/(u+v)-p[1])*ny;
   const amount=Math.max(-.009*length,Math.min(.009*length,.30*bend));return [nx*amount,ny*amount];
  });
  for(let i=0;i<n;i++){
   let sum=0,x=0,y=0;
   for(let j=0;j<curve.length;j++){
    const radius=Math.hypot(reference[2*i]-curve[j][0],reference[2*i+1]-curve[j][1])/(.35*length);
    if(radius>=1)continue;const w=(1-radius)**4*(4*radius+1);sum+=w;x+=w*residual[j][0];y+=w*residual[j][1];
   }
   chinContour[2*i]=x/Math.max(1,sum);chinContour[2*i+1]=y/Math.max(1,sum);
   maximumChinContour=Math.max(maximumChinContour,Math.hypot(chinContour[2*i],chinContour[2*i+1]));
  }
  // The near cheek becomes a geometric silhouette against the hair on a
  // turned head. Small sampled depth corners along that boundary must not
  // become little steps below the ear. Regularize only this measured strip,
  // in rest depth: the frontal photograph, jaw width and all XY sites stay
  // exact. A local tangent fit retains genuine slopes and remains bounded.
  const sideRelief=regularizeJawContourDepth(reference,landmarks,Float64Array.from(restDepth,(z,i)=>z+relief[i]),length);
  for(let i=0;i<n;i++)if(sideRelief[i]){
   relief[i]+=sideRelief[i];externalRelief[i]+=sideRelief[i];jawContourVertices++;
   maximumJawContour=Math.max(maximumJawContour,Math.abs(sideRelief[i]));maxRelief=Math.max(maxRelief,Math.abs(relief[i]));
  }

 }
 return {relief,externalRelief,chinContour,jaw,ex,ey,diagnostics:{kind:volume||tissue?'coherent-lower-face-volume-v4':'bounded-lower-face-volume-v1',volume,tissue,affectedVertices:affected,continuityVertices,maximumContinuityPx:maximumContinuity*768,chinVertices,maximumChinPx:maximumChin*768,maximumChinContourPx:maximumChinContour*768,jawContourVertices,maximumJawContourPx:maximumJawContour*768,maximumReliefPx:maxRelief*768,maximumJawDisplacementPx:maxJaw*768,openingGate:[.1,1]},apply(target,depth,{opening=-.16,width=0,yaw=0,pitch=0,jaw:jawOpening,mandible,bodyRestTarget,bodyRestDepth}={}){
  if(target.length!==n*2||depth.length!==n||![opening,yaw,pitch].every(Number.isFinite)||opening<-.16||opening>1)throw new RangeError('Lower-face articulation domain');
  const gain=smooth(.1,1,jawOpening??opening);if(!gain&&!mandible)return;
  const tissueGain=1-smooth(0,.4,-width);
  const a=-yaw*Math.PI/180,b=pitch*Math.PI/180,sa=Math.sin(a),ca=Math.cos(a),sb=Math.sin(b),cb=Math.cos(b);
  for(let i=0;i<n;i++){
   if(jaw[2*i]===0&&jaw[2*i+1]===0)continue;
   const x=(-ey*jaw[2*i]+ex*lateralTissue[i]*tissueGain)*gain,y=(ex*jaw[2*i]+ey*lateralTissue[i]*tissueGain)*gain,z=jaw[2*i+1]*gain;
   target[2*i]+=ca*x+sa*z;target[2*i+1]+=sb*sa*x+cb*y-sb*ca*z;
   depth[i]+=cb*(-sa*x+ca*z)+sb*y;
  }
  if(mandible){
   if(!bodyRestTarget||!bodyRestDepth||!Number.isFinite(mandible.delta))throw new RangeError('Missing canonical mandibular body');
   const x=-ey*length*mandible.delta,y=ex*length*mandible.delta;
   const rx=ca*x,ry=sb*sa*x+cb*y,rz=-cb*sa*x+sb*y;
   const activation=smooth(0,.12,jawOpening??Math.max(0,opening));
   for(let i=0;i<n;i++){const w=bodySupport[i]*activation;if(!w)continue;
    target[2*i]+=w*(bodyRestTarget[2*i]+rx-target[2*i]);
    target[2*i+1]+=w*(bodyRestTarget[2*i+1]+ry-target[2*i+1]);
    depth[i]+=w*(bodyRestDepth[i]+rz-depth[i]);
   }
  }
 }};
}

/** Only the measured lateral contour is regularized; no frontal XY warp. */
export function regularizeJawContourDepth(reference,landmarks,depth,mouthLength){
 if(!(mouthLength>0)||!Number.isFinite(mouthLength))throw new RangeError('Jaw contour scale');
 const curves=[[234,93,132,58,172,136],[454,323,361,288,397,365]].map(ids=>ids.map(id=>landmarks[id]));
 const weights=Float64Array.from({length:depth.length},(_,i)=>{
  const p=[reference[2*i],reference[2*i+1]];let nearest=Infinity;
  for(const curve of curves)for(let j=1;j<curve.length;j++){
   const a=curve[j-1],b=curve[j],dx=b[0]-a[0],dy=b[1]-a[1],length2=dx*dx+dy*dy;
   const t=length2>1e-12?Math.max(0,Math.min(1,((p[0]-a[0])*dx+(p[1]-a[1])*dy)/length2)):0;
   nearest=Math.min(nearest,Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy));
  }
  const distance=nearest/(.18*mouthLength);return distance>=1?0:(1-distance*distance)**2;
 });
 return regularizeSkinDepth(reference,depth,weights,.24*mouthLength,.055*mouthLength);
}

/** One bounded pass; affine slopes are preserved rather than pulled flat.
 * Spatial buckets keep preparation local even on densely sampled lip charts. */
export function regularizeSkinDepth(reference,depth,weights,radius,limit){
 const n=depth.length,result=new Float64Array(n),buckets=new Map();
 if(reference.length!==n*2||weights.length!==n||!(radius>0&&limit>0))throw new RangeError('Skin continuity domain');
 const key=(x,y)=>x+':'+y;
 for(let i=0;i<n;i++){const k=key(Math.floor(reference[2*i]/radius),Math.floor(reference[2*i+1]/radius));if(!buckets.has(k))buckets.set(k,[]);buckets.get(k).push(i);}
 for(let i=0;i<n;i++){
  if(weights[i]<.02)continue;
  const x=reference[2*i],y=reference[2*i+1],bx=Math.floor(x/radius),by=Math.floor(y/radius),a=Array.from({length:3},()=>[0,0,0,0]);let count=0;
  for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++)for(const j of buckets.get(key(bx+dx,by+dy))??[]){
   if(i===j)continue;const u=(reference[2*j]-x)/radius,v=(reference[2*j+1]-y)/radius,r2=u*u+v*v;if(r2>=1)continue;
   const w=(1-r2)**2,wu=w*u,wv=w*v,z=depth[j];count++;
   a[0][0]+=w; a[0][1]+=wu; a[0][2]+=wv; a[0][3]+=w*z;
   a[1][0]+=wu; a[1][1]+=wu*u; a[1][2]+=wu*v; a[1][3]+=wu*z;
   a[2][0]+=wv; a[2][1]+=wv*u; a[2][2]+=wv*v; a[2][3]+=wv*z;
  }
  if(count<6)continue;let valid=true;
  for(let col=0;col<3;col++){
   let pivot=col;for(let row=col+1;row<3;row++)if(Math.abs(a[row][col])>Math.abs(a[pivot][col]))pivot=row;
   [a[col],a[pivot]]=[a[pivot],a[col]];const scale=a[col][col];if(Math.abs(scale)<1e-10){valid=false;break;}
   for(let k=col;k<4;k++)a[col][k]/=scale;
   for(let row=0;row<3;row++)if(row!==col){const f=a[row][col];for(let k=col;k<4;k++)a[row][k]-=f*a[col][k];}
  }
  if(valid)result[i]=weights[i]*Math.max(-limit,Math.min(limit,.35*(a[0][3]-depth[i])));
 }
 return result;
}
