import {validateObservedFan,compileObservedFan} from './observed-fan.mjs';
export const SCHEMA='queens.buddy.nodal2D',VERSION=2;
export const LIMITS=Object.freeze({archiveBytes:32*1024*1024,manifestBytes:64*1024,nodes:32,gridAxis:128,imageAxis:1024,decodedRgbaBytes:96*1024*1024,mediaChunkBytes:4*1024*1024});
export class NodalContractError extends Error{constructor(message){super(message);this.name='NodalContractError';}}
export function requireThat(ok,message){if(!ok)throw new NodalContractError(message);}
function object(v,keys,required=keys){requireThat(v&&typeof v==='object'&&!Array.isArray(v),'Expected manifest object');requireThat(Object.keys(v).every(k=>keys.includes(k))&&required.every(k=>Object.hasOwn(v,k)),'Unknown or missing manifest field');}
function int(v,lo,hi){return Number.isSafeInteger(v)&&v>=lo&&v<=hi;}
function pair(v,predicate){return Array.isArray(v)&&v.length===2&&v.every(predicate);}
export function validateManifest(m){
 object(m,['schema','version','type','diagnostic','grid','size','nodes','neutralNode','controls','geometry','motionInterpolation','fan','media','observations','coverageInterpolation'],['schema','version','type','diagnostic','grid','size','nodes','neutralNode','controls','geometry','motionInterpolation','fan','media']);
 requireThat(m.schema===SCHEMA&&m.version===VERSION&&m.type==='head-nodal2D'&&m.diagnostic===true,'Only diagnostic observed nodal2D v2 head supported');
 requireThat(pair(m.grid,v=>int(v,2,LIMITS.gridAxis))&&pair(m.size,v=>int(v,1,LIMITS.imageAxis)),'Invalid bounded grid/image dimensions');
 requireThat(Array.isArray(m.nodes)&&m.nodes.length>=3&&m.nodes.length<=LIMITS.nodes&&m.nodes.every(p=>pair(p,v=>Number.isFinite(v)&&Math.abs(v)<=1)),'Invalid finite pose nodes');
 const n=m.nodes.length,vertices=m.grid[0]*m.grid[1];
 requireThat(n*m.size[0]*m.size[1]*4<=LIMITS.decodedRgbaBytes,'Decoded media memory limit');
 requireThat(new Set(m.nodes.map(p=>p.join(','))).size===n,'Duplicate pose node');
 requireThat(int(m.neutralNode,0,n-1)&&m.nodes[m.neutralNode][0]===0&&m.nodes[m.neutralNode][1]===0,'Neutral node must be [0,0]');
object(m.controls,['order','domain','initial','units']);requireThat(JSON.stringify(m.controls.order)==='[\"yaw\",\"pitch\"]'&&Array.isArray(m.controls.domain)&&m.controls.domain.length===2&&m.controls.domain.every(p=>pair(p,v=>Number.isFinite(v)&&Math.abs(v)<=1)&&p[0]<0&&p[1]>0)&&JSON.stringify(m.controls.initial)==='[0,0]'&&m.controls.units==='observation-relative','Explicit observation-relative controls required');
 object(m.geometry,['chunk','encoding','neutralOmitted']);requireThat(m.geometry.chunk===1&&m.geometry.encoding==='q14-neutral-residual-delta-soa-v1'&&typeof m.geometry.neutralOmitted==='boolean','Invalid nodal geometry encoding');
 requireThat(m.motionInterpolation==='observed-simplex','Only observed-simplex motion interpolation supported');
 object(m.fan,['mode','patches','textureIds']);requireThat(m.fan.mode==='observed-triangles'&&Array.isArray(m.fan.patches)&&m.fan.patches.length===n-1&&m.fan.patches.every(p=>Array.isArray(p)&&p.length===3&&p.every(i=>int(i,0,n-1))),'Invalid fan patch topology');
 validateObservedFan(m);
 requireThat(Array.isArray(m.fan.textureIds)&&m.fan.textureIds.length===n&&m.fan.textureIds.every(id=>int(id,0,65535))&&new Set(m.fan.textureIds).size===n,'Invalid fan route count/texture IDs');
 requireThat(new Set(m.fan.patches.flat()).size===n,'Unrouted fan node');
 object(m.media,['encoding','rowOrder','banks']);requireThat(m.media.encoding==='webp-rgba-q85-alpha-lossless-v1'&&m.media.rowOrder==='top-left','Invalid media/alpha convention');
 requireThat(Array.isArray(m.media.banks)&&m.media.banks.length===n,'Invalid media bank count');
 requireThat(m.coverageInterpolation===undefined||m.coverageInterpolation==='signed-distance-native-alpha-v1','Unsupported coverage interpolation');requireThat(Array.isArray(m.observations)&&m.observations.length===n,'Missing observed source provenance');for(const o of m.observations){object(o,['label','sourceSha256','poseProxy']);requireThat(typeof o.label==='string'&&o.label.length<=160&&/^[a-f0-9]{64}$/.test(o.sourceSha256)&&(o.poseProxy===null||(Array.isArray(o.poseProxy)&&o.poseProxy.length===3&&o.poseProxy.every(v=>Number.isFinite(v)&&Math.abs(v)<=180))),'Invalid observed provenance');}
 const textureIds=new Set(),chunks=new Set([0,1]);
 for(const b of m.media.banks){object(b,['textureId','imageChunk']);requireThat(m.fan.textureIds.includes(b.textureId)&&!textureIds.has(b.textureId),'Invalid/duplicate media route');textureIds.add(b.textureId);for(const id of [b.imageChunk]){requireThat(int(id,2,n+1)&&!chunks.has(id),'Invalid/duplicate chunk route');chunks.add(id);}}
 requireThat(chunks.size===2+n,'Incomplete chunk routing');
 return {manifest:m,n,vertices,geometryValueCount:vertices*2*(n-(m.geometry.neutralOmitted?1:0)),chunkCount:2+n,neutralBodyPolicy:'preserve'};
}
export function proceduralQ14(grid){const [w,h]=grid,out=new Int32Array(w*h*2);for(let y=0;y<h;y++)for(let x=0;x<w;x++){const i=(y*w+x)*2;out[i]=Math.round(x/(w-1)*16384);out[i+1]=Math.round(y/(h-1)*16384);}return out;}
export function validateFanCardinality(m,plan){const storage={fields:new Int32Array(4),textures:new Int32Array(4),weights:new Float64Array(4)};for(let i=0;i<m.nodes.length;i++){const count=plan.writeBasisInto(m.nodes[i][0],m.nodes[i][1],storage);requireThat(count===1&&storage.fields[0]===i&&storage.textures[0]===m.fan.textureIds[i]&&storage.weights[0]===1,'Native fan does not preserve source cardinality');}}
export function compileHeadMotion(m){requireThat(m.version===VERSION,'Only observed nodal2D v2 motion supported');return compileObservedFan(m);}
