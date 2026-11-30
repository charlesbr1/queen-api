import {requireThat} from './schema.mjs';
export function decodeExpressionMesh(bytes,descriptor){
 requireThat(bytes instanceof Uint8Array&&bytes.length>=16,'Truncated expression mesh');const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
 const n=v.getUint32(8,true),count=v.getUint32(12,true);
 requireThat(v.getUint32(0,true)===0x31544551&&v.getUint32(4,true)===1&&n===descriptor.vertices&&count===descriptor.triangles&&n>=4&&n<=4096&&count>=2&&count<=8192&&bytes.length===16+8*n+6*count,'Expression mesh header/count/length mismatch');
 const fields=new Float32Array(n*4),triangles=new Uint16Array(count*3);
 for(let i=0;i<n*4;i++){const q=v.getUint16(16+i*2,true);requireThat(q<=16384,'Expression vertex outside native canvas');fields[i]=q/16384;}
 for(let i=0;i<triangles.length;i++){const q=v.getUint16(16+n*8+i*2,true);requireThat(q<n,'Expression index overflow');triangles[i]=q;}
 const certificate=certifyMesh(fields,triangles,n);return {fields,triangles,vertices:n,certificate};
}

export function certifyMesh(fields,triangles,n){
 const edges=new Map(),used=new Set(),unique=new Set();let minimum=Infinity,at=0,worst=-1,sum0=0,sum1=0;
 const point=(end,id)=>[fields[(end*n+id)*2],fields[(end*n+id)*2+1]];
 const minus=(a,b)=>[a[0]-b[0],a[1]-b[1]],cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
 for(let i=0;i<triangles.length;i+=3){
  const ids=Array.from(triangles.subarray(i,i+3));requireThat(new Set(ids).size===3,'Degenerate triangle indices');const key=ids.slice().sort((a,b)=>a-b).join(',');requireThat(!unique.has(key),'Duplicate mesh triangle');unique.add(key);
  for(let k=0;k<3;k++){const a=ids[k],b=ids[(k+1)%3];used.add(a);const key=Math.min(a,b)+':'+Math.max(a,b),list=edges.get(key)??[];list.push([a,b]);edges.set(key,list);}
  const p0=ids.map(id=>point(0,id)),p1=ids.map(id=>point(1,id)),u=minus(p0[1],p0[0]),v=minus(p0[2],p0[0]),du=minus(minus(p1[1],p1[0]),u),dv=minus(minus(p1[2],p1[0]),v);
  const c=cross(u,v),b=cross(du,v)+cross(u,dv),a=cross(du,dv),end=cross(minus(p1[1],p1[0]),minus(p1[2],p1[0]));sum0+=c;sum1+=end;
  let value=Math.min(c,end),t=end<c?1:0;const s=-b/(2*a);if(a>0&&s>0&&s<1&&c+b*s+a*s*s<value){value=c+b*s+a*s*s;t=s;}
  requireThat(value>0,'Expression mesh folds over its continuous transition');if(value<minimum){minimum=value;at=t;worst=i/3;}
 }
 requireThat(used.size===n,'Unused expression mesh vertex');
 for(const list of edges.values()){
  requireThat(list.length<=2,'Nonmanifold expression mesh');
  if(list.length===2)requireThat(list[0][0]===list[1][1]&&list[0][1]===list[1][0],'Inconsistent expression edge orientation');
  else {const [a,b]=list[0],p=point(0,a),q=point(0,b);requireThat(p.every((x,k)=>x===point(1,a)[k])&&q.every((x,k)=>x===point(1,b)[k])&&((p[0]===q[0]&&(p[0]===0||p[0]===1))||(p[1]===q[1]&&(p[1]===0||p[1]===1))),'Mesh has a hole or moving canvas boundary');}
 }
 requireThat(n-edges.size+triangles.length/3===1&&Math.abs(sum0-2)<1e-10&&Math.abs(sum1-2)<1e-10,'Expression mesh does not cover the native canvas once');
 return {triangleDomains:triangles.length/3,minimumNormalizedArea:minimum,minimumAt:at,worstGeometryTriangle:worst,flips:0,canvasCoveredOnce:true};
}
