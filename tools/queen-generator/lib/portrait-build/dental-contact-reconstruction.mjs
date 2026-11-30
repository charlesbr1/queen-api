import {createHash} from 'node:crypto';
/**
 * Experimental reconstruction inside measured oral material bands.
 * Contact completion preserves existing enamel. Crown reconstruction uses a
 * declared shape template and this subject's enamel palette; individual tooth
 * identity is inferred, never claimed as observed. Neither mode changes the
 * reader geometry, calibration or photographic quality thresholds.
 */
const clamp=(x,a,b)=>Math.max(a,Math.min(b,x));
const median=a=>a.slice().sort((x,y)=>x-y)[Math.floor(a.length/2)];
const luminance=c=>.2126*c[0]+.7152*c[1]+.0722*c[2];
function colour(src,x,y){const k=(y*256+x)*4,a=src[k+3];return a?[src[k]/a,src[k+1]/a,src[k+2]/a]:[0,0,0];}
function enamel(src,x,y){
 const k=(y*256+x)*4,[r,g,b]=colour(src,x,y);
 return src[k+3]>=210&&g>.30&&g/Math.max(r,.001)>.82&&b/Math.max(r,.001)>.66;
}
function profiles(src,first,last){
 return Array.from({length:256},(_,x)=>{
  let best=null,start=null;
  for(let y=first;y<=last+1;y++){
   if(y<=last&&enamel(src,x,y)){start??=y;continue;}
   if(start!==null){if(y-start>=3&&(!best||y-start>best.height))best={top:start,bottom:y-1,height:y-start};start=null;}
  }
  return best;
 });
}
function reconstructRow(src,first,last,arch,evidence){
 const observed=profiles(evidence,first,last),supported=observed.flatMap((p,x)=>p?[x]:[]);
 const diagnosis={arch,rows:[first,last],status:'unchanged',changedPixels:0,contacts:[],existingEnamelPreserved:true,alphaPreserved:true};
 if(supported.length<24){diagnosis.reason='insufficient-observed-crown-support';return {pixels:src,diagnosis};}
 const height=median(supported.map(x=>observed[x].height)),reach=clamp(Math.floor(height*.55),1,6);
 const out=src.slice(),changes=[];
 for(let x=supported[0]+1;x<supported.at(-1);x++){
  // Both donors must be independent observed columns. A previously filled
  // gap is never used to bridge another gap or grow the row incrementally.
  let left=x-1,right=x+1;
  while(left>=supported[0]&&!observed[left]&&x-left<=reach)left--;
  while(right<=supported.at(-1)&&!observed[right]&&right-x<=reach)right++;
  const a=observed[left],b=observed[right];
  if(!a||!b||right-left-1>reach||Math.abs(a.height-b.height)>Math.max(3,height*.5))continue;
  const t=(x-left)/(right-left),own=observed[x],shoulderHeight=Math.min(a.height,b.height);
  const top=a.top*(1-t)+b.top*t,bottom=a.bottom*(1-t)+b.bottom*t;
  // Retain a shallow incisal embrasure. No extrapolation beyond either
  // observed shoulder and no flattening of intact crown tips.
  const margin=Math.max(1,shoulderHeight*.14);
  const from=Math.ceil(Math.max(a.top,b.top)+(arch==='lower'?margin:1));
  const to=Math.floor(Math.min(a.bottom,b.bottom)-(arch==='upper'?margin:1));
  if(from>to||own&&(arch==='upper'?own.bottom>=bottom-margin:own.top<=top+margin))continue;
  const cells=[];
  for(let y=from;y<=to;y++){
   if(enamel(src,x,y))continue;
   const k=(y*256+x)*4,alpha=src[k+3];if(alpha<210)continue;
   const old=colour(src,x,y);
   // Do not repaint exposed gum or lip tissue.
   if(old[0]>.23&&old[0]-old[1]>.30*old[0])continue;
   const ca=colour(evidence,left,clamp(y,a.top,a.bottom)),cb=colour(evidence,right,clamp(y,b.top,b.bottom));
   const donor=ca.map((v,c)=>v*(1-t)+cb[c]*t);
   if(luminance(old)>=luminance(donor)*.78)continue;
   const shade=1-.12*Math.sin(Math.PI*t)**2;
   const rgb=donor.map((v,c)=>Math.round(clamp(v*shade*.92+old[c]*.08,0,1)*alpha));
   if(rgb.every((v,c)=>v===src[k+c]))continue;
   cells.push({x,y,rgb});changes.push({x,y,rgb});
  }
  if(cells.length)diagnosis.contacts.push({column:x,donorColumns:[left,right],rows:[cells[0].y,cells.at(-1).y]});
 }
 const support=supported.reduce((n,x)=>n+observed[x].height,0);
 // Extensive replacement requires a new observation or a separately evaluated
 // reconstruction model. This local rule must not silently rebuild a bad row.
 if(changes.length>Math.max(12,support*.12)){
  diagnosis.reason='replacement-exceeds-local-contact-budget';diagnosis.proposedPixels=changes.length;
  diagnosis.contacts=[];return {pixels:src,diagnosis};
 }
 for(const {x,y,rgb}of changes){const k=(y*256+x)*4;out.set(rgb,k);}
 diagnosis.changedPixels=changes.length;diagnosis.status=changes.length?'reconstructed':'unchanged';
 diagnosis.observedSpan=[supported[0],supported.at(-1)];diagnosis.observedMedianCrownHeight=height;
 return {pixels:changes.length?out:src,diagnosis};
}

export function reconstructDentalContacts(bank,input,policy,observedBanks){
 if(policy==null)return {banks:input,diagnostics:null};
 if(!['measured-dental-contacts-v1','measured-crown-shapes-v1'].includes(policy.kind)||Object.keys(policy).length!==1)throw Error('Unsupported dental reconstruction policy');
 if(bank.version!==2||!bank.mandibularPlane||!bank.anchors[0]?.oralPartition||!Number.isFinite(bank.oralOrigin)||!(bank.oralDepth>0))throw Error('Measured dental bands required');
 if(input.length!==bank.anchors.reduce((n,a)=>n+a.nodes.length,0)||input.some(p=>!(p instanceof Uint8Array)||p.length!==256*256*4))throw Error('Complete oral pixels required');
 // Original measured tiles are mandatory: previously completed enamel is
 // output material, never evidence for fitting another reconstruction.
 if(!Array.isArray(observedBanks)||observedBanks.length!==input.length||observedBanks.some(p=>!(p instanceof Uint8Array)||p.length!==256*256*4))throw Error('Independent photographed oral pixels required');
 const row=y=>128+(y-bank.oralOrigin)*127/bank.oralDepth;
 const first=bank.anchors[0],upper=first.nodes.findIndex(n=>n.width===0&&n.opening===1);
 // V1's shared rigid lower arch is carried by the final frontal tile.
 const lower=first.nodes.findIndex(n=>n.width===1&&n.opening===1);
 if(upper<0||lower<0)throw Error('Distinct upper and lower carriers required');
 const ranges=[[upper,128,Math.floor(row(first.oralPartition.splitY)),'upper'],
  [lower,Math.ceil(row(bank.mandibularPlane.splitY)),Math.floor(row(bank.mandibularPlane.lowerY)),'lower']];
 const banks=input.slice(),rows=[];
 for(const [layer,from,to,arch]of ranges){
  if(from<128||to>255||from>=to)throw Error('Dental band outside supported atlas');
  const result=(policy.kind==='measured-crown-shapes-v1'?reconstructCrownRow:reconstructRow)(input[layer],from,to,arch,observedBanks[layer]);banks[layer]=result.pixels;
  const node=first.nodes[layer],sourceRgbSha256=arch==='lower'?node.mandibularSourceRgbSha256:node.sourceRgbSha256;
  rows.push({layer,sourceRgbSha256:sourceRgbSha256??null,observedPixelsSha256:createHash('sha256').update(observedBanks[layer]).digest('hex'),...result.diagnosis});
 }
 return {banks,diagnostics:{kind:policy.kind,experimental:true,rows,changedPixels:rows.reduce((n,r)=>n+r.changedPixels,0),
  evidenceStage:'photographed-tiles-before-enamel-completion',fullToothReconstruction:false,geometryChanged:false,thresholdsChanged:false,visualAccepted:false}};
}


function fitCurve(points,values){
 // Quadratic least squares in a normalized arch coordinate, requiring at
 // least 24 independently observed columns before any inferred crown shape.
 const matrix=Array.from({length:3},()=>Array(4).fill(0));
 for(let i=0;i<points.length;i++){const x=points[i],v=[1,x,x*x];for(let a=0;a<3;a++){for(let b=0;b<3;b++)matrix[a][b]+=v[a]*v[b];matrix[a][3]+=v[a]*values[i];}}
 for(let k=0;k<3;k++){
  let pivot=k;for(let j=k+1;j<3;j++)if(Math.abs(matrix[j][k])>Math.abs(matrix[pivot][k]))pivot=j;
  [matrix[k],matrix[pivot]]=[matrix[pivot],matrix[k]];
  if(Math.abs(matrix[k][k])<1e-8)throw Error('Insufficient arch curve support');
  const d=matrix[k][k];for(let b=k;b<4;b++)matrix[k][b]/=d;
  for(let j=0;j<3;j++)if(j!==k){const a=matrix[j][k];for(let b=k;b<4;b++)matrix[j][b]-=a*matrix[k][b];}
 }
 return matrix.map(r=>r[3]);
}
// Exposed for component evaluation on newly acquired photographs before a full
// observation bank exists. This does not qualify a photograph or an archive.
export function reconstructCrownRow(src,first,last,arch,evidence){
 const observed=profiles(evidence,first,last),xs=observed.flatMap((p,x)=>p?[x]:[]),diagnosis={
  arch,rows:[first,last],status:'unchanged',changedPixels:0,anatomicalApproximation:true,alphaPreserved:arch==='upper'};
 if(xs.length<24){diagnosis.reason='insufficient-observed-crown-support';return {pixels:src,diagnosis};}
 const left=xs[0],right=xs.at(-1),span=right-left+1,height=median(xs.map(x=>observed[x].height));
 if(xs.length/span<.7||height<4){diagnosis.reason='incomplete-row-support';return {pixels:src,diagnosis};}
 const norm=x=>(x-(left+right)/2)/(span/2),u=xs.map(norm);
 const top=fitCurve(u,xs.map(x=>observed[x].top)),bottom=fitCurve(u,xs.map(x=>observed[x].bottom));
 const curve=(coeff,x)=>{const t=norm(x);return coeff[0]+coeff[1]*t+coeff[2]*t*t;};
 const supportedCurve=xs.filter(x=>curve(bottom,x)-curve(top,x)>=2);
 if(supportedCurve.length<xs.length*.8){diagnosis.reason='crossing-crown-boundaries';return {pixels:src,diagnosis};}
 diagnosis.unsupportedTerminalColumnsPreserved=xs.filter(x=>!supportedCurve.includes(x));
 // A declared template, scaled from this row, not a recovered dental identity.
 // Relative widths avoid eight identical blocks; the measured row position,
 // enamel tone and upper/lower registration remain the subject's own.
 const widths=arch==='upper'?[.72,.86,.88,1.08,1.08,.88,.86,.72]:[.85,1,.94,.88,.88,.94,1,.85];
 const sum=widths.reduce((a,b)=>a+b,0),boundaries=[left-.5];
 for(const w of widths)boundaries.push(boundaries.at(-1)+span*w/sum);
 const samples=xs.flatMap(x=>{const p=observed[x],a=[];for(let y=p.top;y<=p.bottom;y++)if(enamel(evidence,x,y))a.push({x,y,c:colour(evidence,x,y)});return a;});
 const palette=widths.map((_,i)=>{
  let s=samples.filter(p=>p.x>=boundaries[i]&&p.x<=boundaries[i+1]);
  if(s.length<6)s=samples.filter(p=>Math.abs(p.x-(boundaries[i]+boundaries[i+1])/2)<span*.18);
  if(s.length<6)throw Error('Missing own photographed enamel palette');
  return [0,1,2].map(c=>median(s.map(p=>p.c[c])));
 });
 const dark=[];
 for(let x=left;x<=right;x++)for(let y=first;y<=last;y++)if(evidence[(y*256+x)*4+3]>=210&&!enamel(evidence,x,y)){const c=colour(evidence,x,y);if(luminance(c)<.25)dark.push(c);}
 if(arch==='upper'&&dark.length<12){diagnosis.reason='missing-observed-cavity-tone';return {pixels:src,diagnosis};}
 const cavity=arch==='lower'?[0,0,0]:[0,1,2].map(c=>median(dark.map(p=>p[c]))),out=src.slice();
 // A measured transition keeps the extreme observed columns exact and
 // avoids introducing bright fragments at the inferred arch boundary.
 const terminalMargin=Math.max(2,Math.ceil(height*.2));
 let painted=0;
 for(let x=left;x<=right;x++){
  const distance=Math.min(x-left,right-x);
  if(distance<terminalMargin)continue;
  const blend=clamp((distance-terminalMargin+1)/terminalMargin,0,1);
  let tooth=boundaries.findIndex((b,i)=>i<8&&x>=b&&x<boundaries[i+1]);if(tooth<0)tooth=7;
  const centre=(boundaries[tooth]+boundaries[tooth+1])/2,half=(boundaries[tooth+1]-boundaries[tooth])/2;
  const q=(x-centre)/half,baseTop=curve(top,x),baseBottom=curve(bottom,x),h=baseBottom-baseTop+1;
  if(h<3)continue; // Preserve terminals whose two fitted boundaries lack support.
  const donorX=xs.reduce((best,c)=>Math.abs(c-x)<Math.abs(best-x)?c:best,xs[0]),donorProfile=observed[donorX];
  const corner=Math.max(0,(Math.abs(q)-.58)/.42),rounding=corner*corner*Math.min(h*.14,half*.28);
  const lo=baseTop+(arch==='lower'?rounding:0),hi=baseBottom-(arch==='upper'?rounding:0);
  for(let y=first;y<=last;y++){
   const k=(y*256+x)*4,a=src[k+3];if(arch==='upper'&&a<210)continue;
   const old=colour(src,x,y),isEnamel=enamel(src,x,y);
   if(!isEnamel&&old[0]>.23&&old[0]-old[1]>.30*old[0])continue;
   // Keep all surrounding soft tissue unless the proposed measured crown
   // occupies this pixel. Existing enamel outside the fitted silhouette is
   // replaced by this photograph's cavity tone, never a flat synthetic black.
   const coverage=clamp(Math.min(y-lo+.5,hi-y+.5),0,1);
   const remnant=arch==='upper'&&y>=baseTop&&y<=Math.max(baseBottom,observed[x]?.bottom??baseBottom)+2;
   if(!coverage&&!isEnamel&&!remnant)continue;
   const vertical=clamp((y-baseTop)/Math.max(h,1),0,1);
   const contact=.11*Math.exp(-(((1-Math.abs(q))/.10)**2));
   const volume=1-.055*q*q-contact-.025*(arch==='lower'?vertical:1-vertical);
   const donorY=Math.round(donorProfile.top+vertical*(donorProfile.bottom-donorProfile.top));
   const detail=enamel(evidence,donorX,donorY)?colour(evidence,donorX,donorY):palette[tooth];
   // Preserve photographed tone and highlights instead of painting a flat
   // colour per crown. Only low-frequency volume/contact shading is synthetic.
   const body=palette[tooth].map((v,c)=>(v*.25+detail[c]*.75)*volume);
   const background=isEnamel||remnant?cavity:old;
   // The lower carrier is already segmented into enamel alpha. Its original
   // holes would preserve the very gaps being reconstructed. Rebuild alpha
   // only inside the measured band/span; V1's existing lip occlusion applies.
   const alpha=arch==='lower'?Math.round(255*coverage):a;
   const rgb=arch==='lower'?body.map(v=>Math.round(clamp(v,0,1)*alpha)):
    body.map((v,c)=>Math.round(clamp(v*coverage+background[c]*(1-coverage),0,1)*a));
   const pixel=[...rgb,alpha].map((v,c)=>Math.round(v*blend+src[k+c]*(1-blend)));
   if(pixel.some((v,c)=>v!==src[k+c])){out.set(pixel,k);painted++;}
  }
 }
 Object.assign(diagnosis,{status:painted?'reconstructed':'unchanged',changedPixels:painted,observedSpan:[left,right],
  observedMedianCrownHeight:height,terminalMargin,templateCrowns:8,templateWidths:widths,topCurve:top,bottomCurve:bottom,palettes:palette,
  inferredToothIdentity:true,individualToothShapeObserved:false,photographedEnamelDetail:true,fullDentureModel:false});
 return {pixels:out,diagnosis};
}

