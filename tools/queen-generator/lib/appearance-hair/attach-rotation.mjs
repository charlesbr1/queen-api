import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFile} from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {parseArgs,promisify} from 'node:util';
import {applyPortraitHair,bindHairRotation,decodePortraitHair,encodeHairArray,hairMaterial} from '../../../../packages/queen-client/src/appearance/portrait-hair.mjs';
import {compileContinuousSurface} from '../../../../packages/queen-client/src/head/stable-appearance/continuous-surface.mjs';
import {hairSpatialPose} from '../../../../packages/queen-client/src/head/stable-appearance/hair-volume.mjs';
import {encodeObservedHead} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-codec.mjs';
import {decodeRuntimePortrait} from '../../../../packages/queen-client/src/head/stable-appearance/runtime-codec.mjs';
import {decodeQueenContainerChunkV2,parseQueenContainerV2,QUEEN_V2_CHUNK_KIND as K,QUEEN_V2_CHUNK_CODEC as C} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import {encodeContainer} from '../nodal2d/container-writer.mjs';
import {compareObservedHeadPoseAreas} from '../portrait-build/observed-head-area.mjs';
import {observedHeadPosePlan} from '../portrait-build/observed-head-pose-plan.mjs';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const run=promisify(execFile);

/** Preserve a reviewed haircut's exact materials. New photographs still go
 * through the complete haircut authoring process and its pose checks. */
export async function attachHairRotation(baseBytes, hairBytes, profileBytes, python='python3'){
  const [base,hair,profile]=await Promise.all([
    decodeRuntimePortrait(baseBytes),decodePortraitHair(hairBytes),decodeRuntimePortrait(profileBytes),
  ]);
  assert.equal(hair.manifest.version,1,'Expected a reviewed geometry-free haircut');
  assert.equal(profile.observedHead?.photographs.kind,'observed-head-no-photographs-v1');
  assert.equal(sha(baseBytes),hair.manifest.baseSha256);
  const temp=await fs.mkdtemp(path.join(os.tmpdir(),'queen-hair-rotation-'));
  try{
    const masks=new Map();
    for(const mask of hair.masks){
      const input=path.join(temp,mask.name+'.webp'),output=path.join(temp,mask.name+'.pixels');
      await fs.writeFile(input,mask.image);
      await run(python,[path.join(import.meta.dirname,'encode-mask.py'),'--decode','--input',input,'--output',output,'--channels',String(mask.channels)]);
      masks.set(mask.name,new Uint8Array(await fs.readFile(output)));
    }
    const options={baseSha256:sha(baseBytes),maskDecoder:async mask=>masks.get(mask.name)};
    const target=await applyPortraitHair(base,hair,options);
    assert.deepEqual(target.geometry.reference,profile.geometry.reference);
    assert.deepEqual(target.geometry.indices,profile.geometry.indices);
    assert.deepEqual(target.manifest.calibration,profile.manifest.calibration);
    assert.deepEqual(target.manifest.motionRig.landmarks,profile.manifest.motionRig.landmarks);
    for(const [group,count] of [['portrait',1],['expressions',2],['hair',2],['face',2],['volume',2]]){
      for(let index=0;index<count;index++)assert.deepEqual(hairMaterial(target,group,index).image,hairMaterial(profile,group,index).image);
    }
    for(const key of ['rim','fiber'])assert.deepEqual(target.hairVolume[key].pixels,profile.hairVolume[key].pixels);
    const observedHead=await bindHairRotation(target,profile.observedHead.fields);
    const archive=parseQueenContainerV2(hairBytes);
    const chunks=await Promise.all(archive.chunks.map(async c=>({kind:c.kind,codec:c.codec,alignment:c.alignment,logicalBytes:await decodeQueenContainerChunkV2(c)})));
    const seen=new Map(),add=bytes=>{
      const digest=sha(bytes);
      if(seen.has(digest))return seen.get(digest);
      const id=chunks.length;chunks.push({kind:K.binary,codec:C.gzip,alignment:16,logicalBytes:bytes});
      seen.set(digest,id);return id;
    };
    const manifest={...hair.manifest,version:2,observedHead:encodeObservedHead(observedHead,{vertexCount:base.manifest.vertices,add,encodeArray:encodeHairArray})};
    chunks[0].logicalBytes=new TextEncoder().encode(JSON.stringify(manifest));
    const result=encodeContainer(chunks),decoded=await applyPortraitHair(base,await decodePortraitHair(result),options);
    const compile=(d,head)=>compileContinuousSurface(d.manifest,d.geometry,d.manifest.motionRig,{
      ...observedHead.bindingOptions.surfaceOptions,
      ...(head?{observedHead:{descriptor:head.fields,expectedBindings:head.fields.bindings}}:{}),
    });
    const wanted=compile(profile,profile.observedHead),baseline=compile(decoded),restored=compile(decoded,decoded.observedHead);
    const m=decoded.manifest,limits=m.calibration.requestedDegreesPerUnit;
    const {poses}=observedHeadPosePlan(observedHead.fields);
    let maximumProjectionErrorPx=0,minimumArea=1;
    for(const {yaw,pitch,roll,brow,opening,width} of poses){
      const y=yaw*limits.yaw,p=pitch*limits.pitch,args=[y,p,roll,brow,{opening,width}];
      wanted.update(...args);baseline.update(...args);restored.update(...args);
      const areas=compareObservedHeadPoseAreas(restored,baseline,decoded.geometry.indices,{
        depthOffsets:m.hairVolume.depthOffsets,yaw:y,pitch:p,roll,fadeYawDegrees:m.hairVolume.fadeYawDegrees,strandDepth:.8,
      });
      minimumArea=Math.min(minimumArea,areas.minimumRetainedBaselineArea);
      const [dx,dy]=hairSpatialPose(y,p,roll*6,m.hairVolume.fadeYawDegrees).projection;
      for(let j=0;j<wanted.target.length;j+=2){
        const thickness=m.hairVolume.depthOffsets[j/2]-profile.manifest.hairVolume.depthOffsets[j/2];
        maximumProjectionErrorPx=Math.max(maximumProjectionErrorPx,
          Math.hypot(restored.target[j]-wanted.target[j],restored.target[j+1]-wanted.target[j+1])*768,
          Math.hypot(restored.rearTarget[j]-wanted.rearTarget[j]+thickness*dx,
            restored.rearTarget[j+1]-wanted.rearTarget[j+1]+thickness*dy)*768);
      }
    }
    assert.ok(maximumProjectionErrorPx<=.002,'Packed rotation correction differs from the approved copy');
    return {bytes:result,report:{baseSha256:sha(baseBytes),sourceHairSha256:sha(hairBytes),profileSha256:sha(profileBytes),
      sha256:sha(result),bytes:result.length,poses:poses.length,minimumArea,maximumProjectionErrorPx,photographsByteIdentical:true}};
  }finally{await fs.rm(temp,{recursive:true,force:true});}
}

if(process.argv[1]===import.meta.filename){
  const {values}=parseArgs({options:Object.fromEntries(['base','hair','profile','out','python'].map(k=>[k,{type:'string'}]))});
  for(const key of ['base','hair','profile','out'])assert.ok(values[key],'Missing --'+key);
  const sources=await Promise.all(['base','hair','profile'].map(k=>fs.readFile(values[k])));
  const {bytes,report}=await attachHairRotation(...sources,values.python);
  await fs.writeFile(values.out,bytes,{flag:'wx'});
  await fs.writeFile(values.out+'.json',JSON.stringify(report,null,2)+'\n',{flag:'wx'});
  console.log(report);
}
