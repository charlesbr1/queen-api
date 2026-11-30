// Legacy diagnostic contracts still use the unchanged client validator.
// The private portrait rig deliberately contains only data consumed by V1.
// Validation and determinant arithmetic below preserve the client v3 checks;
// only the exact required route set differs. No public-reader format is added.
export * from '../../../../packages/queen-client/src/head/nodal2d/expression-tracks.mjs';
import {validateExpressionManifest as validateLegacy} from '../../../../packages/queen-client/src/head/nodal2d/expression-tracks.mjs';
import {validateManifest as validateHead,LIMITS,requireThat} from './schema.mjs';
export const PORTRAIT_RIG_SCHEMA='queen.portrait.authoring-rig.v1';
const CONTROL_ORDER=['yaw','pitch','jawOpen','blink'];
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function object(v,keys){requireThat(v&&typeof v==='object'&&!Array.isArray(v)&&same(Object.keys(v).sort(),keys.slice().sort()),'Unknown or missing expression field');}
const hash=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export function validateExpressionManifest(m){return m?.schema===PORTRAIT_RIG_SCHEMA?validatePortraitRig(m):validateLegacy(m);}
function validatePortraitRig(m){
 object(m,['schema','version','type','diagnostic','grid','size','nodes','neutralNode','head','headArchiveSha256','controls','geometry','fan','tracks',m.version>=3?'features':'meshes','media','observations','coverageInterpolation',...(m.version===4?['lowerGrid']:[])]);
 requireThat(m.schema===PORTRAIT_RIG_SCHEMA&&m.version===3&&m.type==='face-expression-tracks-nodal2D'&&m.diagnostic===true,'Diagnostic expression tracks required');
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
 if(m.version>=3)requireThat(h===5&&routes.size===6&&m.tracks.length===6&&m.tracks.every(t=>t.from===t.anchor&&t.amount===1&&(t.channel==='jawOpen'||t.anchor===0))&&Array.from({length:5},(_,i)=>routes.has(i+':jawOpen')).every(Boolean)&&routes.has('0:blink'),'Portrait authoring requires exactly five native mouths and one frontal blink');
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
 }
 const lower=null;
 return {lower,manifest:m,n,h,head,vertices:head.vertices,geometryValueCount:head.geometryValueCount,chunkCount:lower?.chunkCount??n+2+(m.meshes?.length??0),neutralBodyPolicy:'preserve'};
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
