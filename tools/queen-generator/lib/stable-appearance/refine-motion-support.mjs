// Insert measured articulation sites into the existing photo mesh. Splitting a
// triangle interpolates all photographic fields; local edge flips then improve
// triangle shape without moving any of the old vertices. This
// it never replaces a native photo coordinate with a donor coordinate.
export function refineMotionSupport(geometry, points, {minimumDistancePx=.05, improveTriangles=true, preservePhotoEdges=true}={}) {
 const oldN=geometry.reference.length/2,layers=geometry.source.length/(oldN*2);
 const reference=Array.from(geometry.reference),source=[],target=[];
 for(let k=0;k<layers;k++){
  source.push(Array.from(geometry.source.subarray(k*oldN*2,(k+1)*oldN*2)));
  target.push(Array.from(geometry.target.subarray(k*oldN*2,(k+1)*oldN*2)));
 }
 let triangles=Array.from({length:geometry.indices.length/3},(_,i)=>Array.from(geometry.indices.subarray(i*3,i*3+3)));
 const inserted=[],skipped=[];
 for(const {id,point} of points){
  const p=point.map(Math.fround);
  if(p.length!==2||p.some(v=>!Number.isFinite(v)||v<=0||v>=1))throw Error('Invalid interior refinement point');
  let nearest=Infinity;
  for(let i=0;i<reference.length;i+=2)nearest=Math.min(nearest,Math.hypot(p[0]-reference[i],p[1]-reference[i+1])*768);
  if(nearest<=minimumDistancePx){skipped.push({id,reason:'existing support',distancePx:nearest});continue;}
  let route;
  for(let t=0;t<triangles.length;t++){
   const ids=triangles[t],a=ids[0]*2,b=ids[1]*2,c=ids[2]*2;
   const ab=[reference[b]-reference[a],reference[b+1]-reference[a+1]],ac=[reference[c]-reference[a],reference[c+1]-reference[a+1]],d=[p[0]-reference[a],p[1]-reference[a+1]];
   const det=ab[0]*ac[1]-ab[1]*ac[0],v=(d[0]*ac[1]-d[1]*ac[0])/det,w=(ab[0]*d[1]-ab[1]*d[0])/det;
   if(Math.min(1-v-w,v,w)>=-1e-9){route={t,ids,weights:[1-v-w,v,w]};break;}
  }
  if(!route)throw Error('Refinement point outside mesh: '+id);
  const {t,ids,weights}=route;
  // True edge sites require a conforming split on both incident triangles.
  const edge=weights.findIndex(w=>Math.abs(w)<1e-9),n=reference.length/2;
  reference.push(...p);
  for(const fields of [source,target])for(const layer of fields)for(let d=0;d<2;d++)layer.push(Math.fround(ids.reduce((v,i,j)=>v+layer[i*2+d]*weights[j],0)));
  // Quantized neutral fields must remain exactly identical to the reference.
  source[0][n*2]=target[0][n*2]=p[0];source[0][n*2+1]=target[0][n*2+1]=p[1];
  if(edge<0)triangles.splice(t,1,[ids[0],ids[1],n],[ids[1],ids[2],n],[ids[2],ids[0],n]);
  else {
   const a=ids[(edge+1)%3],b=ids[(edge+2)%3];let count=0;
   triangles=triangles.flatMap(tri=>{
    for(let j=0;j<3;j++)if((tri[j]===a&&tri[(j+1)%3]===b)||(tri[j]===b&&tri[(j+1)%3]===a)){
     count++;return [[tri[j],n,tri[(j+2)%3]],[n,tri[(j+1)%3],tri[(j+2)%3]]];
    }
    return [tri];
   });
   if(count!==2)throw Error('Interior refinement edge is not manifold');
  }
  inserted.push({id,vertex:n,point:p,parent:ids,weights,previousDistancePx:nearest});
 }
 // A point close to an old edge creates a thin sliver that can fold when its
 // anatomically measured motion differs from the old linear approximation.
 // Flip only edges adjacent to inserted sites, never unrelated mesh edges.
 // This changes interpolation inside that local cavity; all vertex values and
 // all surrounding triangles stay unchanged and must be audited separately.
 let flips=0;
 const area=(a,b,c)=>(reference[b*2]-reference[a*2])*(reference[c*2+1]-reference[a*2+1])-(reference[b*2+1]-reference[a*2+1])*(reference[c*2]-reference[a*2]);
 if(improveTriangles)for(let iteration=0;iteration<1000;iteration++){
  const edges=new Map();let changed=false;
  outer:for(let t=0;t<triangles.length;t++)for(let j=0;j<3;j++){
   const ids=triangles[t],a=ids[j],b=ids[(j+1)%3],c=ids[(j+2)%3],key=Math.min(a,b)+':'+Math.max(a,b),other=edges.get(key);
   if(!other){edges.set(key,{t,c});continue;}
   const d=other.c;if(c<oldN&&d<oldN)continue;
   if(area(c,d,b)<1e-12||area(d,c,a)<1e-12)continue;
   const ax=reference[a*2]-reference[d*2],ay=reference[a*2+1]-reference[d*2+1],bx=reference[b*2]-reference[d*2],by=reference[b*2+1]-reference[d*2+1],cx=reference[c*2]-reference[d*2],cy=reference[c*2+1]-reference[d*2+1];
   const inside=(ax*ax+ay*ay)*(bx*cy-by*cx)-(bx*bx+by*by)*(ax*cy-ay*cx)+(cx*cx+cy*cy)*(ax*by-ay*bx);
   if(inside<=1e-14)continue;
   triangles[t]=[c,d,b];triangles[other.t]=[d,c,a];flips++;changed=true;break outer;
  }
  if(!changed)break;
  if(iteration===999)throw Error('Local triangulation did not converge');
 }
 let overlayVertices=0;
 // Overlay the old photograph mesh and the improved motion mesh. New vertices
 // on their intersections let motion bend across an old edge while retaining
 // its original piecewise photographic registration and reference depth.
 if(preservePhotoEdges&&flips){
  const oldTriangles=Array.from({length:geometry.indices.length/3},(_,i)=>Array.from(geometry.indices.subarray(i*3,i*3+3)));
  const key=ids=>ids.slice().sort((a,b)=>a-b).join(','),unchanged=new Set(oldTriangles.map(key));
  const oldCells=oldTriangles.map(ids=>{const p=ids.map(i=>[geometry.reference[i*2],geometry.reference[i*2+1]]);return{ids,p,min:[0,1].map(d=>Math.min(...p.map(q=>q[d]))),max:[0,1].map(d=>Math.max(...p.map(q=>q[d])))};});
  const coordinateKey=p=>p.map(x=>Math.round(x*1e8)).join(','),known=new Map();
  for(let i=0;i<reference.length/2;i++)known.set(coordinateKey(reference.slice(i*2,i*2+2)),i);
  const cross=(a,b,p)=>(b[0]-a[0])*(p[1]-a[1])-(b[1]-a[1])*(p[0]-a[0]);
  function vertex(p,cell){
   const point=p.map(Math.fround),hash=coordinateKey(point),prior=known.get(hash);if(prior!==undefined)return prior;
   const n=reference.length/2,[a,b,c]=cell.p,det=cross(a,b,c),v=cross(a,point,c)/det,w=cross(a,b,point)/det,weights=[1-v-w,v,w];
   reference.push(...point);known.set(hash,n);overlayVertices++;
   for(const [fields,original]of [[source,geometry.source],[target,geometry.target]])for(let k=0;k<layers;k++)for(let d=0;d<2;d++)fields[k].push(Math.fround(cell.ids.reduce((v,i,j)=>v+original[(k*oldN+i)*2+d]*weights[j],0)));
   source[0][n*2]=target[0][n*2]=point[0];source[0][n*2+1]=target[0][n*2+1]=point[1];return n;
  }
  const overlay=[];
  for(const tri of triangles){
   if(unchanged.has(key(tri))){overlay.push(tri);continue;}
   const p=tri.map(i=>reference.slice(i*2,i*2+2)),min=[0,1].map(d=>Math.min(...p.map(q=>q[d]))),max=[0,1].map(d=>Math.max(...p.map(q=>q[d])));
   for(const cell of oldCells){
    if([0,1].some(d=>max[d]<cell.min[d]||min[d]>cell.max[d]))continue;
    let polygon=p;
    for(let edge=0;edge<3&&polygon.length;edge++){
     const a=cell.p[edge],b=cell.p[(edge+1)%3],clipped=[];
     for(let i=0;i<polygon.length;i++){
      const u=polygon[i],v=polygon[(i+1)%polygon.length],du=cross(a,b,u),dv=cross(a,b,v),insideU=du>=-1e-14,insideV=dv>=-1e-14;
      if(insideU)clipped.push(u);
      if(insideU!==insideV){const t=du/(du-dv);clipped.push(u.map((x,j)=>x+(v[j]-x)*t));}
     }
     polygon=clipped;
    }
    const ids=[...new Set(polygon.map(q=>vertex(q,cell)))];
    if(ids.length<3)continue;
    if(ids.length===3){if(area(...ids)>1e-12)overlay.push(ids);continue;}
    const center=[0,1].map(d=>ids.reduce((v,i)=>v+reference[i*2+d],0)/ids.length),c=vertex(center,cell);
    for(let i=0;i<ids.length;i++){const cellIds=[ids[i],ids[(i+1)%ids.length],c];if(area(...cellIds)>1e-12)overlay.push(cellIds);}
   }
  }
  triangles=overlay;
 }
 return {geometry:{reference:Float32Array.from(reference),source:Float32Array.from(source.flat()),target:Float32Array.from(target.flat()),indices:Uint32Array.from(triangles.flat())},inserted,skipped,flips,overlayVertices};
}
