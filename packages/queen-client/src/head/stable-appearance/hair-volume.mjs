// Measured against the registered turns of the five Aurélia haircuts.
// The key identifies the exact left rear photograph used in calibration.
const lateralRelief = new Map([
 ['ab8457d8f08a2f61f5f3eb5eecb465386c9d03170ff153645c99bad353f21b65', .28], // AUR01
 ['68902f8a148d080407a52ab8889fe9854685f873cd71a7c44e09b096769ba12e', .15], // AUR07
 ['3aa1c744264f00fe594eb54a3e044b480ea0787638fbc08497d6f1f3f9eb0db5', .28], // AUR13
 ['0db0cbfa1a469cd5b0f1b14c4703738e894299091ca252d5315423bed251fb2c', .28], // AUR15
 ['15c866e31a1837cd4000f0123d98eccb3c7936a909120336ee85153560bc0210', .28], // AUR21
]);

export function hairLateralRelief(volume,yaw=0){
 if(yaw<0&&volume?.leftLateralScale!==undefined)return volume.leftLateralScale;
 if(yaw>0&&volume?.rightLateralScale!==undefined)return volume.rightLateralScale;
 return lateralRelief.get(volume?.views[0]?.imageSha256)??1;
}

const smooth=(lo,hi,value)=>{
 const t=Math.max(0,Math.min(1,(value-lo)/(hi-lo)));
 return t*t*(3-2*t);
};

export function validateRearHairHinge(hinge){
 const pair=(v,lo,hi)=>Array.isArray(v)&&v.length===2&&v.every(Number.isFinite)&&lo<=v[0]&&v[0]<v[1]&&v[1]<=hi;
 if(!hinge||Object.keys(hinge).length!==6)return false;
 const {side,yawSign,pivot,span,falloff,angleDegrees}=hinge;
 return (side===-1||side===1)&&[-1,0,1].includes(yawSign)&&
  Array.isArray(pivot)&&pivot.length===2&&pivot.every(Number.isFinite)&&pivot[0]>=.17&&pivot[0]<=.35&&pivot[1]>=.18&&pivot[1]<=.45&&
  pair(span,.06,.49)&&span[1]-span[0]>=.16&&pivot[0]>span[0]&&pivot[0]<span[1]&&
  pair(falloff,.38,.76)&&falloff[1]-falloff[0]>=.05&&falloff[0]>=pivot[1]+.14&&
  Number.isFinite(angleDegrees)&&angleDegrees>0&&angleDegrees<=15;
}

// Signed offsets in the frontal photo chart. Both hair surfaces use the
// same field so the front and rear continue to meet along the edge.
export function compileShortSideHairContour(reference,contour){
 if(!contour)return null;
 const {horizontal,vertical,bands}=contour;
 const offsets=new Float32Array(reference.length/2);
 for(let i=0;i<offsets.length;i++){
  const x=reference[i*2],y=reference[i*2+1];
  if(x<=horizontal[0]||y>=vertical[1])continue;
  const support=smooth(...horizontal,x)*(1-smooth(.82,.96,x))*
   smooth(.035,.085,y)*(1-smooth(...vertical,y));
  let offset=0;
  for(const [centre,radius,shift] of bands){
   const distance=(y-centre)/radius;
   offset+=shift*Math.exp(-distance*distance);
  }
  offsets[i]=offset*support;
 }
 return offsets;
}

export function validateShortSideHairContour(contour){
 const pair=value=>Array.isArray(value)&&value.length===2&&value.every(Number.isFinite)&&value[0]<value[1];
 if(!contour||Object.keys(contour).length!==3)return false;
 const {horizontal,vertical,bands}=contour;
 return pair(horizontal)&&horizontal[0]>=.5&&horizontal[1]<=1&&
  pair(vertical)&&vertical[0]>=.1&&vertical[1]<=.46&&
  Array.isArray(bands)&&bands.length>0&&bands.length<=3&&
  bands.every(band=>Array.isArray(band)&&band.length===3&&band.every(Number.isFinite)&&
   band[0]>0&&band[0]<vertical[1]&&band[1]>=.02&&band[1]<=.16&&Math.abs(band[2])<=.045);
}

export function validateLeftCrownContour(contour){
 if(!contour||Object.keys(contour).some(key=>!['horizontal','vertical','inset','top'].includes(key)))return false;
 const {horizontal,vertical,inset,top}=contour;
 const range=(v,n,lo,hi)=>Array.isArray(v)&&v.length===n&&v.every((x,i)=>Number.isFinite(x)&&
  x>=lo&&x<=hi&&(i===0||x-v[i-1]>=.025));
 return range(horizontal,2,.14,.35)&&range(vertical,4,.06,.38)&&
  Number.isFinite(inset)&&inset>0&&inset<=.015&&
  (!Object.hasOwn(contour,'top')||(top&&Object.keys(top).length===3&&
   range(top.horizontal,4,.08,.92)&&range(top.vertical,2,.035,.25)&&
   Number.isFinite(top.drop)&&top.drop>0&&top.drop<=.024));
}

// Bounded inset of the upper silhouette on the projected mesh, before
// compositing. Its support vanishes before the lower fringe.
export function compileLeftCrownContour(contour){
 if(!contour)return null;
 const {horizontal,vertical:[top,topFull,bottomFull,bottom],inset,top:lowering}=contour;
 const shift=(x,y)=>inset*(1-smooth(...horizontal,x))*smooth(top,topFull,y)*(1-smooth(bottomFull,bottom,y));
 if(!lowering)return {shift,drop:null};
 const {horizontal:[left,leftFull,rightFull,right],vertical,drop}=lowering;
 return {shift,drop:(x,y)=>drop*smooth(left,leftFull,x)*(1-smooth(rightFull,right,x))*(1-smooth(...vertical,y))};
}

// Each turn uses the same two-dimensional field on the front and rear
// hair. Coordinates are normalized to the frontal photo and mirrored for
// the long side. The ear band is strongest as the chin moves down.
export function compileHairTurnContour({horizontal,outer,vertical,bands}){
 const tableSize=768,table=new Float32Array((tableSize+1)*2);
 for(let i=0;i<=tableSize;i++){
  const y=i/tableSize;
  const weight=smooth(.035,.095,y)*(1-smooth(...vertical,y));
  for(const [centre,radius,dx,dy] of bands){
   const distance=(y-centre)/radius;
   const bandWeight=weight*Math.exp(-distance*distance);
   table[i*2]+=dx*bandWeight;
   table[i*2+1]+=dy*bandWeight;
  }
 }
 return (x,y,out)=>{
  const weight=smooth(...horizontal,x)*(1-smooth(...outer,x));
  if(!weight||y<=.035||y>=vertical[1]){
   out[0]=out[1]=0;
   return;
  }
  const row=y*tableSize,index=Math.floor(row)*2,t=row-Math.floor(row);
  out[0]=weight*(table[index]+t*(table[index+2]-table[index]));
  out[1]=weight*(table[index+1]+t*(table[index+3]-table[index+1]));
 };
}

export function validateHairTurnContours(contours){
 if(!contours||!contours.fringe||Object.keys(contours).some(key=>key!=='ear'&&key!=='fringe'))return false;
 const range=(pair,min,max)=>Array.isArray(pair)&&pair.length===2&&
  pair.every(Number.isFinite)&&pair[0]>=min&&pair[1]<=max&&pair[0]<pair[1];
 return Object.entries(contours).every(([side,contour])=>{
  if(!contour||typeof contour!=='object')return false;
  if(side==='fringe'&&contour.kind==='registered-fringe-profile-v1'){
   const {rows,tipDrop}=contour;
   return Object.keys(contour).length===3&&Number.isFinite(tipDrop)&&tipDrop>=0&&tipDrop<=.025&&
    Array.isArray(rows)&&rows.length>=4&&rows.length<=16&&rows.every((row,i)=>
     Array.isArray(row)&&row.length===3&&row.every(Number.isFinite)&&
     row[0]>=.07&&row[0]<=.66&&(i===0||row[0]-rows[i-1][0]>=.012)&&
     row[1]>=.11&&row[1]<=.38&&row[2]>=.10&&row[2]<=.38&&Math.abs(row[1]-row[2])<=.11);
  }
  const {horizontal,outer,vertical,bands}=contour;
  const maximumY=side==='ear'?.44:.64;
  return Object.keys(contour).length===4&&range(horizontal,.5,.86)&&range(outer,horizontal[1],.99)&&
   range(vertical,.31,maximumY)&&Array.isArray(bands)&&bands.length>=1&&bands.length<=4&&
   bands.every(band=>Array.isArray(band)&&band.length===4&&band.every(Number.isFinite)&&
    band[0]>=.05&&band[0]<vertical[1]&&band[1]>=.025&&band[1]<=.16&&
    Math.abs(band[2])<=.05&&Math.abs(band[3])<=.026);
 });
}

export function hairEarBandWeight(pitch){
 return .24+.76*smooth(.02,.80,pitch);
}

/** Rear hair relief rotates with the head. Its displacement is independent of
 * facial articulation; the unchanged front surface determines occlusion. */
export function hairVolumePose(yaw,pitch,roll,fadeYawDegrees,lateral=1){
 if(![yaw,pitch,roll,fadeYawDegrees,lateral].every(Number.isFinite)||lateral<0||lateral>1||Math.abs(yaw)>24||Math.abs(pitch)>24||Math.abs(roll)>6||fadeYawDegrees<.25||fadeYawDegrees>8)throw new RangeError('Invalid hair volume pose');
 const a=-yaw*Math.PI/180,b=pitch*Math.PI/180,r=roll*Math.PI/180,dx=Math.sin(a)*lateral,dy=-Math.sin(b)*Math.cos(a),t=Math.min(1,Math.abs(yaw)/fadeYawDegrees);
 return {projection:[dx*Math.cos(r)-dy*Math.sin(r),dx*Math.sin(r)+dy*Math.cos(r),Math.cos(b)*Math.cos(a)],opacity:t*t*(3-2*t)};
}

/** Ease out the photographic rim only as the rear layer becomes visible. */
export function hairRimStrength(yaw,opacity,{gain,fullYawDegrees}){
 if(![yaw,opacity,gain,fullYawDegrees].every(Number.isFinite)||Math.abs(yaw)>24||opacity<0||opacity>1||gain<=0||gain>1||fullYawDegrees<.25||fullYawDegrees>24)throw new RangeError('Invalid hair rim pose');
 const t=Math.min(1,Math.abs(yaw)/fullYawDegrees);
 return gain*opacity*t*t*(3-2*t);
}

/** Use the existing rear relief at every view direction, with a continuous
 * material blend across yaw=0 when pitch alone exposes the crown. */
export function hairSpatialPose(yaw,pitch,roll,fadeDegrees,lateral=1){
 const rear=hairVolumePose(yaw,pitch,roll,fadeDegrees,lateral);
 const angle=Math.hypot(yaw,pitch),t=Math.min(1,angle/fadeDegrees),a=-yaw*Math.PI/180,b=pitch*Math.PI/180;
 const x=Math.sin(a),y=-Math.sin(b)*Math.cos(a),length=Math.hypot(x,y);
 const u=Math.max(0,Math.min(1,(yaw/fadeDegrees+1)*.5));
 return {...rear,opacity:t*t*(3-2*t),layer:u*u*(3-2*u),rimDirection:length>1e-8?[x/length,y/length]:[0,0]};
}
