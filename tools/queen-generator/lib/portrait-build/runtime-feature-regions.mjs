import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {compileLocalFeatures} from '../nodal2d/authoring-features.mjs';
import {validateMediaRegions} from '../../../../packages/queen-client/src/head/nodal2d/media-regions.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');

/** Conservative source windows for the current feature shader: eyelid skin,
 * lashes and gaze donors, plus the neutral mouth used during bank handover.
 * Coordinates stay in the original photograph. Two texels protect filtering.
 * Overlapping windows merge instead of storing conflicting destination pixels.
 */
export function runtimeFeatureRectangles(rig,size){
 const plan=rig.plan??compileLocalFeatures(rig),eyes=plan.routes.get('0:blink').features,mouth=plan.routes.get('0:jawOpen').features;
 const bounds=(frame,[x0,y0,x1,y1])=>{
  const[cx,cy,dx,dy]=frame,points=[x0,x1].flatMap(x=>[y0,y1].map(y=>[cx+x*dx-y*dy,cy+x*dy+y*dx]));
  return [Math.max(0,Math.floor(Math.min(...points.map(p=>p[0])))-2),Math.max(0,Math.floor(Math.min(...points.map(p=>p[1])))-2),
   Math.min(size[0],Math.ceil(Math.max(...points.map(p=>p[0])))+2),Math.min(size[1],Math.ceil(Math.max(...points.map(p=>p[1])))+2)];
 };
 const merge=rects=>{let changed=true;while(changed){changed=false;outer:for(let i=0;i<rects.length;i++)for(let j=0;j<i;j++){
  const a=rects[i],b=rects[j];if(a[0]<b[2]&&b[0]<a[2]&&a[1]<b[3]&&b[1]<a[3]){
   rects[j]=[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[2],b[2]),Math.max(a[3],b[3])];rects.splice(i,1);changed=true;break outer;
  }
 }}return rects;};
 return [0,1].map(index=>merge([...eyes.map(f=>bounds(f.frames[index],[-.9,-.65,.9,.95])),
  ...(index===0?mouth.map(f=>bounds(f.frames[0],[-1,-.72,1,.9])):[])]));
}

export async function prepareRuntimeFeatureRegions(decoded,outputs,{directory,masterDirectory,runPython}){
 const rectangles=runtimeFeatureRectangles(decoded.rig,decoded.manifest.size),rows=['expression-0','expression-2'].map((key,i)=>{
  const row=outputs.find(r=>r.key===key);if(!row)throw Error('Missing expression image for regional storage');
  return {key,source:row.output,sourceSha256:hash(row.bytes),sourceSize:decoded.manifest.size,rectangles:rectangles[i],output:path.join(directory,key+'.webp'),
   ...(masterDirectory&&{sourceMaster:row.master,master:path.join(masterDirectory,key+'-atlas.png')})};
 });
 await fs.mkdir(directory);const request=path.join(directory,'request.json'),report=path.join(directory,'report.json');
 await fs.writeFile(request,JSON.stringify({rows,report}),{flag:'wx'});
 await runPython(path.join(import.meta.dirname,'python/encode_feature_regions.py'),[request]);
 const proof=JSON.parse(await fs.readFile(report,'utf8')),result={},masters={};
 for(const row of proof.rows){
  if(row.selected!=='lossless-regions')continue;
  const expected=rows.find(r=>r.key===row.key);if(!expected||row.sourceSha256!==expected.sourceSha256||row.regionPixelsExact!==true)throw Error('Regional image source changed');
  const region=validateMediaRegions(row.size,row.regions,decoded.manifest.size),image=new Uint8Array(await fs.readFile(expected.output));
  if(hash(image)!==row.encodedSha256||image.length!==row.bytes)throw Error('Regional image output changed');
  result[row.key]={image,...region};
  if(row.master)masters[row.key]=row;
 }
 return {images:result,report,masters};
}
