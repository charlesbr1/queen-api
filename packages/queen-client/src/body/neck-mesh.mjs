/** Experimental body junction. Coordinates are native portrait pixels; the
 * face mesh remains authoritative and is never displaced by this surface. */
const need=(v,m)=>{if(!v)throw new RangeError('Queen body: '+m);};
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
export function validateNeckRig(r){
 need(r&&['anchored-neck-v1','anchored-neck-shoulders-v2'].includes(r.kind)&&Object.keys(r).sort().join(',')==='columns,kind,profile,relief,rows','unknown neck rig');
 need(Number.isInteger(r.columns)&&r.columns>=3&&r.columns<=33&&Number.isInteger(r.rows)&&r.rows>=3&&r.rows<=33,'neck tessellation');
 need(Array.isArray(r.profile)&&r.profile.length>=2&&r.profile.length<=16,'neck profile');
 let last=-Infinity;
 for(const p of r.profile){need(Array.isArray(p)&&p.length===(r.kind==='anchored-neck-v1'?3:4)&&p.every(Number.isFinite),'profile point');const[y,left,right,weight]=p;need(y>last&&y>=0&&y<=2048&&left>=0&&right<=2048&&right>left,'profile bounds');if(weight!==undefined)need(weight>=0&&weight<=1,'profile motion weight');last=y;}
 if(r.kind==='anchored-neck-shoulders-v2'){need(r.profile[0][3]===1&&r.profile.at(-1)[3]===0,'neck / torso attachment weights');for(let i=1;i<r.profile.length;i++)need(r.profile[i][3]<=r.profile[i-1][3],'motion weights must decrease toward torso');}
 need(r.profile[0][0]<768&&r.profile.at(-1)[0]>r.profile[0][0],'neck attachment extent');
 need(Number.isFinite(r.relief)&&r.relief>=0&&r.relief<=48,'neck relief');return r;
}
function profileAt(r,y){
 let a=r.profile[0],b=r.profile.at(-1);
 for(let i=1;i<r.profile.length;i++)if(y<=r.profile[i][0]){a=r.profile[i-1];b=r.profile[i];break;}
 const t=(y-a[0])/(b[0]-a[0]);return [a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t,a[3]===undefined?undefined:a[3]+(b[3]-a[3])*smooth(t)];
}
export function createNeckMesh(rig){
 validateNeckRig(rig);const {columns,rows}=rig,count=columns*rows,reference=new Float32Array(count*2),uv=new Float32Array(count*2),headWeight=new Float32Array(count),indices=[];
 const top=rig.profile[0][0],bottom=rig.profile.at(-1)[0];
 for(let j=0;j<rows;j++)for(let i=0;i<columns;i++){
  const u=i/(columns-1),v=j/(rows-1),k=j*columns+i,y=top+(bottom-top)*v,[left,right,weight]=profileAt(rig,y);
  const x=left+(right-left)*u;
  // Widening the chart must not attach shoulder tips to head rotation. Only
  // the central cervical/clavicular region retains its authored head weight.
  const center=(rig.profile[0][1]+rig.profile[0][2])/2;
  const shoulderLock=rig.kind==='anchored-neck-shoulders-v2'?smooth((y-720)/70)*smooth((Math.abs(x-center)-120)/150):0;
  reference[2*k]=x;reference[2*k+1]=y;uv[2*k]=u;uv[2*k+1]=v;headWeight[k]=(weight??1-smooth(v))*(1-shoulderLock);
 }
 for(let j=0;j<rows-1;j++)for(let i=0;i<columns-1;i++){const a=j*columns+i,b=a+1,c=a+columns,d=c+1;indices.push(a,b,c,b,d,c);}
 return {rig,reference,uv,headWeight,indices:Uint16Array.from(indices),positions:reference.slice(),minimumArea:0};
}

/** Project a point using the neck chart's triangles. Beyond the edge, carry
 * the nearest row/side's displacement so a long chain can hang over it. */
export function projectNeckMeshPoint({rig:{rows,columns},reference,positions},[x,y]){
 const first=reference[1],last=reference.at(-1);
 const py=Math.max(first,Math.min(last,y));
 const row=Math.min(rows-2,Math.floor((py-first)/(last-first)*(rows-1)));
 const stride=2*columns,top=row*stride,bottom=top+stride;
 const v=(py-reference[top+1])/(reference[bottom+1]-reference[top+1]);
 const mix=(a,b)=>a+(b-a)*v;
 const left=mix(reference[top],reference[bottom]);
 const right=mix(reference[bottom-2],reference[bottom+stride-2]);
 const px=Math.max(left,Math.min(right,x));
 const col=Math.min(columns-2,Math.floor((px-left)/(right-left)*(columns-1)));
 const a=top+2*col,b=a+2,c=a+stride,d=c+2;
 const diagonal=mix(reference[b],reference[c]);
 if(px<=diagonal){
  const u=(px-mix(reference[a],reference[c]))/(reference[b]-reference[a]);
  return project(a,b,c,1-u-v,u,v);
 }
 const u=(px-diagonal)/(reference[d]-reference[c]);
 return project(b,d,c,1-v,u,v-u);

 function project(i,j,k,wi,wj,wk){
  const offset=axis=>wi*(positions[i+axis]-reference[i+axis])+
   wj*(positions[j+axis]-reference[j+axis])+wk*(positions[k+axis]-reference[k+axis]);
  return [x+offset(0),y+offset(1)];
 }
}

/** Exact projected upper anchors + fixed body base, with a modest cylindrical
 * interior relief. The estimate is a prototype, not a scanned cervical model. */
export function deformNeckMesh(mesh,project,{yaw=0,pitch=0,bodyLift=0}={}){
 need(typeof project==='function'&&[yaw,pitch,bodyLift].every(Number.isFinite),'neck pose');
 need(Math.abs(yaw)<=24&&Math.abs(pitch)<=24&&Math.abs(bodyLift)<=16,'neck pose bounds');
 const {rig,reference,headWeight,positions}=mesh,top=rig.profile[0][0],[left,right]=profileAt(rig,top),anchors=[];
 for(let i=0;i<rig.columns;i++){
  const x=left+(right-left)*i/(rig.columns-1),p=project([x/768,top/768]);
  need(p?.length===2&&p.every(Number.isFinite),'projected neck anchor');anchors.push([p[0]*768-x,p[1]*768-top]);
 }
 for(let j=0;j<rig.rows;j++)for(let i=0;i<rig.columns;i++){
  const k=j*rig.columns+i,w=headWeight[k],u=i/(rig.columns-1),v=j/(rig.rows-1),[dx,dy]=anchors[i];
  const relief=rig.relief*(1-(2*u-1)**2)*4*v*(1-v)*(rig.kind==='anchored-neck-shoulders-v2'?w:1);
  positions[2*k]=reference[2*k]+w*dx-Math.sin(yaw*Math.PI/180)*relief;
  positions[2*k+1]=reference[2*k+1]+w*dy+(1-w)*bodyLift-Math.sin(pitch*Math.PI/180)*relief;
 }
 let minimum=Infinity;
 for(let t=0;t<mesh.indices.length;t+=3){const[a,b,c]=mesh.indices.subarray(t,t+3),ax=positions[2*a],ay=positions[2*a+1],area=(positions[2*b]-ax)*(positions[2*c+1]-ay)-(positions[2*c]-ax)*(positions[2*b+1]-ay);minimum=Math.min(minimum,area);}
 need(minimum>.01,'folded neck surface');mesh.minimumArea=minimum;return positions;
}

/** A chart for removing ONLY the authored native neck, never a face oval. */
export function createJunctionChart(rect,columns=13,rows=9){
 need(Array.isArray(rect)&&rect.length===4&&rect.every(Number.isFinite)&&rect[0]>=0&&rect[1]>=0&&rect[0]+rect[2]<=768&&rect[1]+rect[3]<=768,'neck chart bounds');
 const reference=[],uv=[],indices=[];
 for(let j=0;j<rows;j++)for(let i=0;i<columns;i++){const u=i/(columns-1),v=j/(rows-1);reference.push(rect[0]+u*rect[2],rect[1]+v*rect[3]);uv.push(u,v);}
 for(let j=0;j<rows-1;j++)for(let i=0;i<columns-1;i++){const a=j*columns+i;indices.push(a,a+1,a+columns,a+1,a+columns+1,a+columns);}
 return {reference:Float32Array.from(reference),uv:Float32Array.from(uv),indices:Uint16Array.from(indices),positions:Float32Array.from(reference)};
}
export function projectJunctionChart(chart,project){for(let k=0;k<chart.reference.length;k+=2){const p=project([chart.reference[k]/768,chart.reference[k+1]/768]);need(p?.length===2&&p.every(Number.isFinite),'invalid junction projection');chart.positions[k]=p[0]*768;chart.positions[k+1]=p[1]*768;}return chart.positions;}
