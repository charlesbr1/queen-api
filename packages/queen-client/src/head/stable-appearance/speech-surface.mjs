import {compileSpeechRounding,speechRoundingWeight,speechORoundingWeight,compileSpeechLowerLipLift} from './speech-rounding.mjs';
import {SPEECH_BASIS} from './speech-basis.mjs';

// Local interpolation transfers displacement vectors only. The target photograph
// and its neutral mesh never move to the donor's rest positions.
export function speechSites(landmarks){
 const mean=(a,b)=>[(landmarks[a][0]+landmarks[b][0])/2,(landmarks[a][1]+landmarks[b][1])/2];
 const l=mean(33,133),r=mean(263,362),origin=[(l[0]+r[0])/2,(l[1]+r[1])/2],ex=[r[0]-l[0],r[1]-l[1]],iod=Math.hypot(...ex);
 if(!Number.isFinite(iod)||iod<.06||iod>.5)throw Error('Invalid speech eye frame');
 ex[0]/=iod;ex[1]/=iod;const ey=[-ex[1],ex[0]];
 const points=SPEECH_BASIS.sites.map(s=>{
  const p=landmarks[s.id];if(s.kind==='landmark')return p.slice(0,2);
  const a=landmarks[s.previous],b=landmarks[s.next],normal=[b[1]-a[1],a[0]-b[0]],length=Math.hypot(...normal);
  if(length<1e-7)throw Error('Degenerate speech boundary');
  const sign=(p[0]-origin[0])*normal[0]+(p[1]-origin[1])*normal[1]<0?-1:1;
  return [p[0]+normal[0]/length*sign*s.distanceIOD*iod,p[1]+normal[1]/length*sign*s.distanceIOD*iod];
 });
 return {points,iod,ex,ey};
}

/** Small, load-time Delaunay triangulation of the measured anatomical sites. */
export function triangulateSpeechSites(input){
 const points=input.map(p=>p.slice()),n=points.length,range=[0,1].map(d=>[Math.min(...points.map(p=>p[d])),Math.max(...points.map(p=>p[d]))]),cx=(range[0][0]+range[0][1])/2,cy=(range[1][0]+range[1][1])/2,span=Math.max(range[0][1]-range[0][0],range[1][1]-range[1][0]);
 if(!Number.isFinite(span)||span<1e-6)throw Error('Unobservable speech sites');
 points.push([cx-32*span,cy-16*span],[cx+32*span,cy-16*span],[cx,cy+32*span]);
 function triangle(a,b,c){
  const p=points[a],q=points[b],r=points[c],bx=q[0]-p[0],by=q[1]-p[1],dx=r[0]-p[0],dy=r[1]-p[1],det=bx*dy-by*dx;
  if(Math.abs(det)<1e-13)return null;
  if(det<0)return triangle(a,c,b);
  const u=(dy*(bx*bx+by*by)-by*(dx*dx+dy*dy))/(2*det),v=(bx*(dx*dx+dy*dy)-dx*(bx*bx+by*by))/(2*det);
  return {ids:[a,b,c],x:p[0]+u,y:p[1]+v,r2:u*u+v*v};
 }
 let triangles=[triangle(n,n+1,n+2)];
 for(let i=0;i<n;i++){
  if(points.slice(0,i).some(p=>(p[0]-points[i][0])**2+(p[1]-points[i][1])**2<1e-16))continue;
  const edges=new Map(),keep=[];
  for(const t of triangles){
   if((points[i][0]-t.x)**2+(points[i][1]-t.y)**2>t.r2+1e-13){keep.push(t);continue;}
   for(let e=0;e<3;e++){const a=t.ids[e],b=t.ids[(e+1)%3],key=Math.min(a,b)+':'+Math.max(a,b);if(edges.has(key))edges.delete(key);else edges.set(key,[a,b]);}
  }
  for(const [a,b] of edges.values()){const t=triangle(a,b,i);if(t)keep.push(t);}
  triangles=keep;
 }
 return triangles.filter(t=>t.ids.every(i=>i<n)).map(t=>t.ids);
}

export function compileSpeechSurface(geometry,measurement,{roundedSpeech=false}={}){
 const {points,iod,ex,ey}=speechSites(measurement.landmarks),triangles=triangulateSpeechSites(points),n=geometry.reference.length/2,terms=SPEECH_BASIS.terms,fields=terms.map(()=>new Float32Array(n*2));
 const lowerLip=roundedSpeech?compileSpeechLowerLipLift(geometry.reference,measurement.landmarks):null;
 const rounding=roundedSpeech?compileSpeechRounding(geometry.reference,measurement.landmarks):null;
 let boundVertices=0;
 const cells=triangles.map(ids=>{const [a,b,c]=ids.map(i=>points[i]),ab=[b[0]-a[0],b[1]-a[1]],ac=[c[0]-a[0],c[1]-a[1]];return{ids,a,ab,ac,det:ab[0]*ac[1]-ab[1]*ac[0],min:[Math.min(a[0],b[0],c[0]),Math.min(a[1],b[1],c[1])],max:[Math.max(a[0],b[0],c[0]),Math.max(a[1],b[1],c[1])]};});
 const top=Math.min(...cells.map(t=>t.min[1]))-1e-7,bottom=Math.max(...cells.map(t=>t.max[1]))+1e-7;
 const rows=Array.from({length:16},()=>[]);
 const row=y=>Math.max(0,Math.min(rows.length-1,Math.floor((y-top)/(bottom-top)*rows.length)));
 for(const t of cells)for(let r=row(t.min[1]-1e-7),end=row(t.max[1]+1e-7);r<=end;r++)rows[r].push(t);
 for(let i=0;i<n;i++){
  const x=geometry.reference[2*i],y=geometry.reference[2*i+1];let route;
  if(y<top||y>bottom)continue;
  for(const t of rows[row(y)]){
   if(x<t.min[0]-1e-7||x>t.max[0]+1e-7||y<t.min[1]-1e-7||y>t.max[1]+1e-7)continue;
   const dx=x-t.a[0],dy=y-t.a[1],v=(dx*t.ac[1]-dy*t.ac[0])/t.det,w=(t.ab[0]*dy-t.ab[1]*dx)/t.det;
   if(Math.min(1-v-w,v,w)>=-1e-6){route={ids:t.ids,weights:[1-v-w,v,w]};break;}
  }
  if(!route)continue;boundVertices++;
  // The image boundary is fixed even when a low-framed neck lies inside the
  // anatomical support. This removes subpixel out-of-image motion, without
  // reducing the face's articulation.
  const smooth=(v)=>{const t=Math.max(0,Math.min(1,v));return t*t*(3-2*t);};
  const edge=smooth(x/.04)*smooth((1-x)/.04)*smooth(y/.04)*smooth((1-y)/.04);
  for(let t=0;t<terms.length;t++){
   let dx=0,dy=0;for(let j=0;j<3;j++){const vector=terms[t].vectors[route.ids[j]];dx+=vector[0]*route.weights[j];dy+=vector[1]*route.weights[j];}
   fields[t][2*i]=edge*iod*(ex[0]*dx+ey[0]*dy);fields[t][2*i+1]=edge*iod*(ex[1]*dx+ey[1]*dy);
  }
 }
 // Vertex-major storage keeps the eleven exact terms adjacent. An unbound
 // vertex has an exactly zero field (not a small-motion cutoff).
 const offsets=new Int32Array(n).fill(-1),packed=[];
 for(let i=0;i<n;i++){
  if(!fields.some(f=>f[2*i]!==0||f[2*i+1]!==0)&&!lowerLip?.[2*i]&&!lowerLip?.[2*i+1]&&!rounding?.[3*i]&&!rounding?.[3*i+1]&&!rounding?.[3*i+2])continue;
  offsets[i]=packed.length;for(const field of fields)packed.push(field[2*i],field[2*i+1]);
 }
 const vectors=Float32Array.from(packed);
 const monomial=(term,values)=>term.powers.reduce((v,p,j)=>p?v*(values[SPEECH_BASIS.args[j]]/SPEECH_BASIS.scales[j])**p:v,1);
 const localDisplacement=new Float64Array(n*3);let lastArticulation;
 const gains=new Float64Array(terms.length),derivatives=[new Float64Array(terms.length),new Float64Array(terms.length)];
 return {
  diagnostics:{kind:'anatomically-bound-historical-speech-v1',sourceArchiveSha256:SPEECH_BASIS.sourceArchiveSha256,neutralRenderSha256:SPEECH_BASIS.neutralRenderSha256,sites:points.length,triangles:triangles.length,boundVertices,terms:terms.length,interocularPx:iod*768},
  // Recover one local depth displacement from the two measured angular
  // derivatives. Rotate that vector with the shared head surface, and update
  // depth as well as XY. Frontal articulation retains the measured displacement.
  applyVolume(target,depth,{opening=-.16,width=0,yaw=0,pitch=0,protrusion=0}={}){
   if(![opening,width,yaw,pitch].every(Number.isFinite)||opening<-.160001||opening>1||Math.abs(width)>1||target.length!==n*2||depth?.length!==n)throw Error('Speech volume outside supported domain');
   if(!Number.isFinite(protrusion)||protrusion<0||protrusion>1)throw new RangeError('Invalid lip protrusion');
   if(opening===-.16&&width===0&&protrusion===0)return target;
   const rest={...SPEECH_BASIS.rest,yaw:0,roll:0},pose={...rest,mouthOpen:opening,mouthWidth:width};
   const reuse=lastArticulation&&Object.is(opening,lastArticulation[0])&&Object.is(width,lastArticulation[1])&&Object.is(protrusion,lastArticulation[2]);
   if(!reuse)for(let t=0;t<terms.length;t++){
    gains[t]=monomial(terms[t],pose)-monomial(terms[t],rest);
    for(let j=0;j<2;j++){const axis=j===0?'yaw':'pitch';derivatives[j][t]=(monomial(terms[t],{...pose,[axis]:pose[axis]+1})-monomial(terms[t],{...rest,[axis]:rest[axis]+1})-gains[t])*180/Math.PI;}
   }
   const lowerLift=lowerLip?speechORoundingWeight(opening,width):0;
   const round=rounding?speechRoundingWeight(width)+2*speechORoundingWeight(opening,width):0;
   const a=-yaw*Math.PI/180,b=pitch*Math.PI/180,ca=Math.cos(a),sa=Math.sin(a),cb=Math.cos(b),sb=Math.sin(b);
   for(let i=0;i<n;i++){
    const offset=offsets[i];
    if(offset<0){target[2*i]+=0;target[2*i+1]+=0;depth[i]+=0;continue;}
    let dx,dy,dz;
    if(reuse){dx=localDisplacement[3*i];dy=localDisplacement[3*i+1];dz=localDisplacement[3*i+2];}
    else{
     let zy=0,zp=0;dx=0;dy=0;
     for(let t=0;t<terms.length;t++){const x=vectors[offset+2*t],y=vectors[offset+2*t+1];dx+=x*gains[t];dy+=y*gains[t];zy+=x*derivatives[0][t];zp-=y*derivatives[1][t];}
     dz=(zy+zp)*.5+(rounding?rounding[i*3+2]*(round+protrusion):0);
     if(round){dx+=rounding[i*3]*round;dy+=rounding[i*3+1]*round;}
     if(lowerLift){dx+=lowerLip[i*2]*lowerLift;dy+=lowerLip[i*2+1]*lowerLift;}
     localDisplacement[3*i]=dx;localDisplacement[3*i+1]=dy;localDisplacement[3*i+2]=dz;
    }
    target[2*i]+=ca*dx+sa*dz;target[2*i+1]+=sb*sa*dx+cb*dy-sb*ca*dz;
    depth[i]+=cb*(-sa*dx+ca*dz)+sb*dy;
   }
   lastArticulation=[opening,width,protrusion];
   return target;
  },
  apply(target,{opening=-.16,width=0,yaw=0,pitch=0}={}){
   if(![opening,width,yaw,pitch].every(Number.isFinite)||opening<-.160001||opening>1||Math.abs(width)>1)throw Error('Speech articulation outside supported domain');
   if(opening===-.16&&width===0)return target;
   // Roll is applied to the complete surface afterwards. Head couplings below
   // are evaluated relative to the donor's calibrated rest, not imported as
   // a head pose or a neutral shape.
   const rest={...SPEECH_BASIS.rest,yaw,pitch:SPEECH_BASIS.rest.pitch+pitch,roll:0},pose={...rest,mouthOpen:opening,mouthWidth:width};
   for(let t=0;t<terms.length;t++)gains[t]=monomial(terms[t],pose)-monomial(terms[t],rest);
   for(let i=0;i<n;i++)for(let d=0;d<2;d++){let delta=0;const offset=offsets[i];if(offset>=0)for(let t=0;t<terms.length;t++)delta+=vectors[offset+2*t+d]*gains[t];target[2*i+d]+=delta;}
   return target;
  },
 };
}

// The rendered head and its closed-mouth reference use the same anatomical
// binding. Each projection still writes to its own pose and depth arrays.
const speechByReference=new WeakMap();
export function sharedSpeechSurface(geometry,measurement,roundedSpeech){
 let byLandmarks=speechByReference.get(geometry.reference);
 if(!byLandmarks)speechByReference.set(geometry.reference,byLandmarks=new WeakMap());
 let plans=byLandmarks.get(measurement.landmarks);
 if(!plans)byLandmarks.set(measurement.landmarks,plans=[]);
 const index=Number(roundedSpeech);
 return plans[index]??=compileSpeechSurface(geometry,measurement,{roundedSpeech});
}
