import {validateLowerGrid} from './lower-grid.mjs';
import {validateManifest as validateHead,compileHeadMotion,LIMITS,requireThat} from './schema.mjs';
export const EXPRESSION_SCHEMA='queens.buddy.expressionTracks2D';
export const CONTROL_ORDER=Object.freeze(['yaw','pitch','jawOpen','blink']);
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function object(v,keys){requireThat(v&&typeof v==='object'&&!Array.isArray(v)&&same(Object.keys(v).sort(),keys.slice().sort()),'Unknown or missing expression field');}
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function validateExpressionManifest(m){
 object(m,['schema','version','type','diagnostic','grid','size','nodes','neutralNode','head','headArchiveSha256','controls','geometry','fan','tracks',m.version>=3?'features':'meshes','media','observations','coverageInterpolation',...(m.version===4?['lowerGrid']:[])]);
 requireThat(m.schema===EXPRESSION_SCHEMA&&[1,2,3,4].includes(m.version)&&m.type==='face-expression-tracks-nodal2D'&&m.diagnostic===true,'Diagnostic expression tracks required');
 const head=validateHead(m.head),h=head.n,n=m.nodes?.length;
 requireThat(m.head.version===2&&same(m.grid,m.head.grid)&&same(m.size,m.head.size)&&m.neutralNode===0&&m.head.neutralNode===0&&hash(m.headArchiveSha256),'Explicit observed v2 head required');
 requireThat(Number.isInteger(n)&&n>h&&n<=LIMITS.nodes&&n*m.size[0]*m.size[1]*4<=LIMITS.decodedRgbaBytes,'Expression node/memory limit');
 requireThat(m.nodes.every(p=>Array.isArray(p)&&p.length===4&&p.every(Number.isFinite)&&Math.abs(p[0])<=1&&Math.abs(p[1])<=1&&p[2]>=0&&p[2]<=1&&p[3]>=0&&p[3]<=1),'Invalid four-channel observations');
 requireThat(new Set(m.nodes.map(p=>p.join(','))).size===n&&m.nodes.slice(0,h).every((p,i)=>same(p,[...m.head.nodes[i],0,0])),'Head observations changed or duplicate coordinates');
 object(m.controls,['order','domain','initial','units']);
 requireThat(same(m.controls.order,CONTROL_ORDER)&&same(m.controls.domain,[...m.head.controls.domain,[0,1],[0,1]])&&same(m.controls.initial,[0,0,0,0])&&m.controls.units==='observation-relative','Explicit four-channel controls required');
 requireThat(same(m.geometry,m.head.geometry)&&m.coverageInterpolation===(m.head.coverageInterpolation??null),'Head geometry/coverage convention changed');
 object(m.fan,['textureIds']);requireThat(same(m.fan.textureIds,Array.from({length:n},(_,i)=>i))&&same(m.head.fan.textureIds,Array.from({length:h},(_,i)=>i)),'Canonical single-image routes required');
 requireThat(Array.isArray(m.tracks)&&m.tracks.length===n-h,'One additional native observation per track required');
 const ids=new Set(),routes=new Map();
 for(let i=0;i<m.tracks.length;i++){
  const t=m.tracks[i];object(t,m.version>=2?['id','anchor','node','channel','from','amount']:['id','anchor','node','channel']);
  requireThat(typeof t.id==='string'&&/^[a-z][a-z0-9-]{0,63}$/.test(t.id)&&!ids.has(t.id)&&Number.isInteger(t.anchor)&&t.anchor>=0&&t.anchor<h&&t.node===h+i&&CONTROL_ORDER.slice(2).includes(t.channel),'Invalid expression track');
  const route=t.anchor+':'+t.channel,previous=routes.get(route)??{node:t.anchor,amount:0},amount=t.amount??1;
  requireThat((t.from??t.anchor)===previous.node&&Number.isFinite(amount)&&amount>previous.amount&&amount<=1,'Disconnected or unordered expression samples');ids.add(t.id);routes.set(route,{node:t.node,amount});
  const expected=[...m.head.nodes[t.anchor],Number(t.channel==='jawOpen')*amount,Number(t.channel==='blink')*amount];requireThat(same(m.nodes[t.node],expected),'Expression routed to a false head pose');
 }
 requireThat([...routes.values()].every(t=>t.amount===1),'Missing expression endpoint');
 if(m.version>=3)requireThat(routes.size===h*2&&m.tracks.length===h*2&&m.tracks.every(t=>t.from===t.anchor&&t.amount===1),'Local composition requires both native expressions at every head anchor');
 requireThat(Array.isArray(m.observations)&&m.observations.length===n,'Missing source observations');
 for(let i=0;i<n;i++){
  const o=m.observations[i];object(o,['label','sourceSha256','visiblePupils']);requireThat(typeof o.label==='string'&&o.label.length>0&&o.label.length<=160&&hash(o.sourceSha256)&&o.visiblePupils===(i<h||m.tracks[i-h].channel!=='blink'||(m.tracks[i-h].amount??1)<1),'Invalid observation visibility/provenance');
  if(i<h)requireThat(o.label===m.head.observations[i].label&&o.sourceSha256===m.head.observations[i].sourceSha256,'Head source provenance changed');
 }
 requireThat(new Set(m.observations.map(o=>o.sourceSha256)).size===n,'Duplicated photos cannot extend coverage');
 object(m.media,['encoding','rowOrder','banks']);requireThat(m.media.encoding===m.head.media.encoding&&m.media.rowOrder==='top-left'&&m.media.banks?.length===n,'One RGBA WebP per observation required');
 for(let i=0;i<n;i++){object(m.media.banks[i],['textureId','imageChunk']);requireThat(m.media.banks[i].textureId===i&&m.media.banks[i].imageChunk===i+2,'Invalid media routing');}
 if(m.version>=3){
  requireThat(Array.isArray(m.features)&&m.features.length===m.tracks.length,'One native feature measurement per track required');
  for(let i=0;i<m.features.length;i++){
   const f=m.features[i],blink=m.tracks[i].channel==='blink';object(f,['trackId','polygons']);requireThat(f.trackId===m.tracks[i].id&&Array.isArray(f.polygons)&&f.polygons.length===(blink?2:1),'Invalid local feature route');
   for(const p of f.polygons){object(p,['from','to']);for(const key of ['from','to'])requireThat(Array.isArray(p[key])&&p[key].length===(blink?6:8)&&p[key].every(v=>Array.isArray(v)&&v.length===2&&v.every(q=>Number.isInteger(q)&&q>=0&&q<=16384)),'Native Q14 feature contours required');}
  }
 }else{
 requireThat(Array.isArray(m.meshes)&&m.meshes.length===m.tracks.length,'One paired mesh per track required');
 for(let i=0;i<m.meshes.length;i++){
  const d=m.meshes[i];object(d,['trackId','chunk','vertices','triangles','encoding','appearance']);requireThat(d.trackId===m.tracks[i].id&&d.chunk===n+2+i&&Number.isInteger(d.vertices)&&d.vertices>=4&&d.vertices<=4096&&Number.isInteger(d.triangles)&&d.triangles>=2&&d.triangles<=8192&&d.encoding==='paired-xyuv-q14-triangles-v1','Invalid paired mesh descriptor');
  object(d.appearance,['mode','source','polygons']);const blink=m.tracks[i].channel==='blink';requireThat(d.appearance.mode==='native-feature-ownership-v1'&&d.appearance.source===(blink?0:1)&&Array.isArray(d.appearance.polygons)&&d.appearance.polygons.length===(blink?2:1)&&d.appearance.polygons.every(p=>Array.isArray(p)&&p.length===(blink?6:8)&&new Set(p).size===p.length&&p.every(v=>Number.isInteger(v)&&v>=0&&v<d.vertices)),'Invalid native feature visibility policy');
 }
 }
 const lower=m.version===4?validateLowerGrid(m.lowerGrid,m.head,n):null;
 return {lower,manifest:m,n,h,head,vertices:head.vertices,geometryValueCount:head.geometryValueCount,chunkCount:lower?.chunkCount??n+2+(m.meshes?.length??0),neutralBodyPolicy:'preserve'};
}

export function validateControls(c){
 requireThat(c&&typeof c==='object'&&!Array.isArray(c)&&same(Object.keys(c).sort(),CONTROL_ORDER.slice().sort()),'All four controls required; unknown channels are unsupported');
 for(const k of CONTROL_ORDER)if(!Number.isFinite(c[k]))throw new TypeError('Finite '+k+' required');
 if(Math.abs(c.yaw)>1||Math.abs(c.pitch)>1||c.jawOpen<0||c.jawOpen>1||c.blink<0||c.blink>1)throw new RangeError('Controls outside observed range');
 return c;
}

export function compileExpressionTracks(m){
 requireThat(m?.version<3,'Local feature composition uses independent channel routing');
 validateExpressionManifest(m);const head=compileHeadMotion(m.head),poses=m.head.nodes.map(p=>p.slice()),tracks=m.tracks.map(t=>({...t}));
 function resolve(x,y,jaw,blink){
  if(jaw>0&&blink>0)throw new RangeError('Unsupported combination: jawOpen with blink has no observation');
  const channel=jaw>0?'jawOpen':'blink',value=jaw>0?jaw:blink;
  const index=tracks.findIndex(t=>t.channel===channel&&x===poses[t.anchor][0]&&y===poses[t.anchor][1]&&value<=(t.amount??1));
  if(index<0)throw new RangeError('Unsupported combination: '+channel+' requires a recorded head anchor');
  const t=tracks[index],from=t.from??t.anchor,low=tracks.find(p=>p.node===from)?.amount??0;
  return {index,from,node:t.node,amount:(value-low)/((t.amount??1)-low)};
 }
 function write(x,y,jaw,blink,s,Weights){
  if(![x,y,jaw,blink].every(Number.isFinite))throw new TypeError('Four finite controls required');
  if(Math.abs(x)>1||Math.abs(y)>1||jaw<0||jaw>1||blink<0||blink>1)throw new RangeError('Controls outside observed range');
  if(!(s?.fields instanceof Int32Array)||s.fields.length!==4||!(s.textures instanceof Int32Array)||s.textures.length!==4||!(s.weights instanceof Weights)||s.weights.length!==4)throw new TypeError('Four-slot selector storage required');
  const arrays=[s.fields,s.textures,s.weights];for(let i=0;i<3;i++)for(let j=i+1;j<3;j++)if(arrays[i].buffer===arrays[j].buffer&&arrays[i].byteOffset<arrays[j].byteOffset+arrays[j].byteLength&&arrays[j].byteOffset<arrays[i].byteOffset+arrays[i].byteLength)throw new TypeError('Selector views overlap');
  if(jaw===0&&blink===0)return Weights===Float32Array?head.writeInto(x,y,s):head.writeBasisInto(x,y,s);
  const t=resolve(x,y,jaw,blink),amount=t.amount;
  // Validate the request before any storage write, preserving the last frame on error.
  let n=0;for(const [id,w] of [[t.from,1-amount],[t.node,amount]])if(w>0){s.fields[n]=s.textures[n]=id;s.weights[n]=w;n++;}
  for(let i=n;i<4;i++){s.fields[i]=s.textures[i]=-1;s.weights[i]=0;}return n;
 }
 return Object.freeze({resolve,writeInto:(x,y,j,b,s)=>write(x,y,j,b,s,Float32Array),writeBasisInto:(x,y,j,b,s)=>write(x,y,j,b,s,Float64Array)});
}
export function validateExpressionCardinality(m,plan){
 const s={fields:new Int32Array(4),textures:new Int32Array(4),weights:new Float64Array(4)};
 for(let i=0;i<m.nodes.length;i++){const n=plan.writeBasisInto(...m.nodes[i],s);requireThat(n===1&&s.fields[0]===i&&s.textures[0]===i&&s.weights[0]===1,'Expression source cardinality lost');}
}

/** Continuous determinant minima for every head triangle and expression edge.
 * Q14 positions are exactly representable; arithmetic here is float64.
 */
export function certifyExpressionGeometry(fields,m){
 const {h:n,vertices}=validateExpressionManifest(m);requireThat(fields instanceof Float32Array&&fields.length===n*vertices*2,'Head field cardinality mismatch');
 for(const v of fields)requireThat(Number.isInteger(v*16384)&&v>=0&&v<=1,'Finite normalized Q14 required');
 const [gw,gh]=m.grid,ids=[];for(let y=0;y<gh-1;y++)for(let x=0;x<gw-1;x++){const a=y*gw+x;ids.push([a,a+1,a+1+gw],[a,a+1+gw,a+gw]);}
 const cells=m.head.fan.patches,reports=[];
 const det=(a,b)=>a[0]*b[1]-a[1]*b[0];
 for(const cell of cells){let minimum=Infinity,worst=-1,flips=0,at=null;
  for(let z=0;z<ids.length;z++){
   const uv=cell.map(k=>{const p=ids[z].map(id=>[fields[(k*vertices+id)*2]*m.size[0],fields[(k*vertices+id)*2+1]*m.size[1]]);return [[p[1][0]-p[0][0],p[1][1]-p[0][1]],[p[2][0]-p[0][0],p[2][1]-p[0][1]]];});
   const q=uv.map((a)=>uv.map(b=>(det(a[0],b[1])+det(b[0],a[1]))/2));let value=Infinity,witness=null;
   const check=w=>{let v=0;for(let i=0;i<w.length;i++)for(let j=0;j<w.length;j++)v+=w[i]*q[i][j]*w[j];if(v<value){value=v;witness=w;}};
   for(let i=0;i<cell.length;i++){const w=cell.map(()=>0);w[i]=1;check(w);for(let j=i+1;j<cell.length;j++){const a=q[i][i]+q[j][j]-2*q[i][j],b=2*(q[i][j]-q[i][i]),t=-b/(2*a);if(a>0&&t>0&&t<1){const w=cell.map(()=>0);w[i]=1-t;w[j]=t;check(w);}}}
   if(cell.length===3){const a=q[1][1]+q[0][0]-2*q[0][1],c=q[2][2]+q[0][0]-2*q[0][2],b=q[1][2]+q[0][0]-q[0][1]-q[0][2],d=q[0][1]-q[0][0],e=q[0][2]-q[0][0],den=a*c-b*b,s=(b*e-c*d)/den,t=(b*d-a*e)/den;if(a>0&&den>1e-12&&s>0&&t>0&&s+t<1)check([1-s-t,s,t]);}
   if(value<=0)flips++;if(value<minimum){minimum=value;worst=z;at=witness;}
  }reports.push({nodes:cell,triangleDomains:ids.length,minimumArea:minimum,flips,worstGeometryTriangle:worst,weights:at});
 }
 return reports;
}
