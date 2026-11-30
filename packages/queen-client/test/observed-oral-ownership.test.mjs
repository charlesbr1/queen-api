import test from 'node:test';
import assert from 'node:assert/strict';
import {validateOralOwnershipPrerequisites,validateOralAnatomicalOwnership,compileOralAnatomicalOwnership,ownershipCurveY,lowerTissueIntersection} from '../src/head/stable-appearance/observed-oral-ownership.mjs';
import {withOralAnatomicalOwnershipFragment} from '../src/head/stable-appearance/oral-ownership-shader.mjs';
import {ORAL_SCENE_GLSL} from '../src/head/stable-appearance/PhotographicOralSceneMaterial.mjs';
const hash=n=>String(n).repeat(64),proof=hash(9);
function fixture(){
 const texture={imageRef:0,width:4,height:4,bounds:[0,0,1,1],premultiplied:true};
 const observations=[{id:hash(1),role:'articulated',texture},
  {id:hash(2),role:'support',plate:'lower',registration:[.5,.85],texture:{...texture,imageRef:1}},
  {id:hash(3),role:'support',plate:'upper',wholeUpperArcade:{},sourceRgbSha256:hash(7),generationSha256:hash(8),viewPose:[0,0],texture:{...texture,imageRef:2}},
  {id:hash(4),role:'buccal',sourceRgbSha256:hash(7),generationSha256:hash(8),viewPose:[0,0],texture:{...texture,imageRef:3}}];
 const anatomicalOwnership={kind:'observed-oral-anatomical-ownership-v1',evidenceSha256:proof,lowerArcades:[{observation:hash(2),upperBoundary:[[0,.8],[1,.8]],evidenceSha256:proof}],cavityDomains:[{observation:hash(1),lowerBoundary:[[.1,.6],[.9,.6]],evidenceSha256:proof}],mobileLabial:[{observation:hash(1),boundary:{upper:[[0,.5],[.5,0],[1,.5]],lower:[[0,.5],[.5,1],[1,.5]]},regions:[[[.25,.5],[.5,.5],[.5,.75]]],evidenceSha256:proof}],softExclusions:[{observation:hash(3),softObservation:hash(4),evidenceSha256:proof}]};
 return{observations,anatomicalOwnership,views:[{canonicalObservation:hash(1)}]};
}
test('absence preserves the legacy route without inspecting pixels',()=>assert.equal(compileOralAnatomicalOwnership({observations:[]},null),null));
test('independent source domains are explicit and do not extrapolate',()=>{
 const s=fixture();validateOralAnatomicalOwnership(s.anatomicalOwnership,s);const c=s.anatomicalOwnership.cavityDomains[0].lowerBoundary;assert.equal(ownershipCurveY(c,0),null);assert.equal(ownershipCurveY(c,.5),.6);assert.equal(ownershipCurveY(c,1),null);
});
test('mobile packing is an exact premultiplied subset, not an opaque fill',()=>{
 const s=fixture(),src=Uint8Array.from({length:64},(_,i)=>[40,20,10,80][i%4]),before=src.slice(),p=compileOralAnatomicalOwnership(s,new Map([[0,src]])),out=p.extraPixels.get(4);let kept=0,removed=0;
 for(let i=0;i<out.length;i+=4){if(out[i+3]){assert.deepEqual(out.slice(i,i+4),src.slice(i,i+4));kept++;}else{assert.deepEqual(out.slice(i,i+4),new Uint8Array(4));removed++;}}assert(kept>0&&removed>0);assert.deepEqual(src,before);assert.equal(p.extraObservations[0].texture.imageRef,4);
});
test('soft masks from another photo cannot subtract dental material',()=>{const s=fixture();s.observations[3].sourceRgbSha256=hash(6);assert.throws(()=>validateOralAnatomicalOwnership(s.anatomicalOwnership,s),/same acquired photograph/);});
test('same RGB with another generation is not sufficient homology',()=>{const s=fixture();s.observations[3].generationSha256=hash(6);assert.throws(()=>validateOralAnatomicalOwnership(s.anatomicalOwnership,s),/same acquired photograph/);});
test('a whole lower owner cannot reference a soft source',()=>{const s=fixture();s.anatomicalOwnership.lowerArcades[0].observation=hash(4);assert.throws(()=>validateOralAnatomicalOwnership(s.anatomicalOwnership,s),/lower plate/);});
test('whole lower boundary cannot cut off its measured incisal datum',()=>{const s=fixture();s.observations[1].registration[1]=.75;assert.throws(()=>validateOralAnatomicalOwnership(s.anatomicalOwnership,s),/datum/);});
test('aggregate source plus mask bytes are refused before reading or allocating pixels',()=>{const s=fixture();for(const o of s.observations){o.texture.width=2048;o.texture.height=2048;}assert.throws(()=>compileOralAnatomicalOwnership(s,null),/resource limit before rasterization/);});
test('self crossing and repeated mobile vertices are refused',()=>{for(const region of [[[.3,.3],[.7,.7],[.3,.7],[.7,.3]],[[.3,.3],[.7,.3],[.5,.7],[.3,.3]]]){const s=fixture();s.anatomicalOwnership.mobileLabial[0].regions=[region];assert.throws(()=>validateOralAnatomicalOwnership(s.anatomicalOwnership,s));}});
test('a mobile region cannot borrow pixels beyond its observed opening',()=>{const s=fixture();s.anatomicalOwnership.mobileLabial[0].regions=[[[.1,.1],[.2,.1],[.2,.2]]];assert.throws(()=>validateOralAnatomicalOwnership(s.anatomicalOwnership,s),/visibility boundary/);});
test('duplicate semantic owners and unbound evidence are refused',()=>{let s=fixture();s.anatomicalOwnership.lowerArcades.push(s.anatomicalOwnership.lowerArcades[0]);assert.throws(()=>validateOralAnatomicalOwnership(s.anatomicalOwnership,s),/Duplicate/);s=fixture();s.anatomicalOwnership.cavityDomains[0].evidenceSha256='';assert.throws(()=>validateOralAnatomicalOwnership(s.anatomicalOwnership,s),/evidence/);});
test('no hidden option can authorize domain extension',()=>{const s=fixture();s.anatomicalOwnership.cavityDomains[0].clampOutside=true;assert.throws(()=>validateOralAnatomicalOwnership(s.anatomicalOwnership,s),/Unknown/);});

test('compiled source roles and atlas metadata do not alias mutable authoring input',()=>{const s=fixture(),src=Uint8Array.from({length:64},(_,i)=>[40,20,10,80][i%4]),p=compileOralAnatomicalOwnership(s,new Map([[0,src]])),before=structuredClone([...p.mobileLabial.values()]),bounds=p.extraObservations[0].texture.bounds.slice();s.anatomicalOwnership.mobileLabial[0].regions[0][0][0]=.9;s.anatomicalOwnership.mobileLabial[0].boundary.upper[0][1]=.9;s.observations[0].texture.bounds[0]=-.5;src.fill(0);assert.deepEqual([...p.mobileLabial.values()],before);assert.deepEqual(p.extraObservations[0].texture.bounds,bounds);assert(p.extraPixels.get(4).some(v=>v>0));});


test('lower enamel ownership does not require an unrelated upper projection',()=>{
 const scene=fixture(),bank={preparedMaterials:scene,observedClosedContact:{},observedMobileLabial:{}};
 scene.anatomicalOwnership.softExclusions=[];
 validateOralAnatomicalOwnership(scene.anatomicalOwnership,scene);
 validateOralOwnershipPrerequisites(bank);
 for(const key of ['observedClosedContact','observedMobileLabial'])assert.throws(()=>validateOralOwnershipPrerequisites({...bank,[key]:null}),/closed contact and live aperture/);
 scene.anatomicalOwnership.softExclusions=fixture().anatomicalOwnership.softExclusions;
 assert.throws(()=>validateOralOwnershipPrerequisites(bank),/bound upper projection/);
 scene.upperArcadeProjection={};validateOralOwnershipPrerequisites(bank);
});


test('independent lower photographs join only on their measured intersection',()=>{
 const scene=fixture(),normal=scene.observations[0],lower=scene.observations[1];
 normal.nativeChartSha256=hash(5);normal.registration={lower:[.7,.8]};normal.partition={lower:[[0,.8],[1,.8]]};
 scene.views[0].support={lower:hash(2)};
 const owner=scene.anatomicalOwnership.lowerArcades[0];owner.upperBoundary=[[.1,.7],[.5,.8],[.9,.9]];
 const before=structuredClone(scene),joined=lowerTissueIntersection(owner,lower,normal);
 validateOralAnatomicalOwnership(scene.anatomicalOwnership,scene);
 assert(Math.abs(joined.ownerEndpoints[1][0]-1.1)<1e-12);
 assert.deepEqual(joined.domainRange,[0,1]);assert.equal(joined.range[1],1);
 assert(Math.abs(joined.joins[1][1]-.825)<1e-12);
 assert.deepEqual(scene,before); // no data or alpha mutation
 // Beyond the common span the complete measured owner is still available;
 // the canonical tissue curve correctly refuses the same outside address.
 assert.notEqual(ownershipCurveY(owner.upperBoundary,1.05-.2),null);
 assert.equal(ownershipCurveY(normal.partition.lower,1.05),null);
 // Both endpoints may equal the canonical endpoints: no continuation strip
 // exists then, but the observed overlap remains a valid interval.
 normal.registration.lower=[.5,.8];owner.upperBoundary=[[0,.8],[1,.8]];
 assert.deepEqual(lowerTissueIntersection(owner,lower,normal).range,[0,1]);
 validateOralAnatomicalOwnership(scene.anatomicalOwnership,scene);
 for(const dx of [1,1+1e-6,1-1e-9]){
  normal.registration.lower[0]=.5+dx;
  assert.throws(()=>validateOralAnatomicalOwnership(scene.anatomicalOwnership,scene),/nonzero observed intersection/);
 }
});

test('acquired posterior enamel uses its native mask while tissue keeps its separate join',()=>{
 const scene=fixture();scene.anatomicalOwnership.softExclusions=[];
 const before=structuredClone(scene),fragment=withOralAnatomicalOwnershipFragment(ORAL_SCENE_GLSL,scene);
 // The mask is already the observed anatomical region. The scalar primary
 // branch cannot represent a posterior contour that returns in X, and must
 // not clip that region again. Unowned legacy plates keep their original cut.
 assert(fragment.includes('lower=lowerWhole?lowerPhoto:lowerPhoto*lw;'));
 assert(fragment.includes('tissue*(1.-uw)*(1.-lw)*(lowerWhole?1.-lower.a:1.)'));
 assert(fragment.includes('oralScenePhoto(row+4,p-oralSceneShifts[row+4].xy)'));
 assert(fragment.includes('oralLowerTissueCut(row,p,lowerY)'));
 assert(fragment.includes('return upper+lower*(1.-upper.a)'));
 assert.deepEqual(scene,before);
 assert.equal(withOralAnatomicalOwnershipFragment(ORAL_SCENE_GLSL,{observations:[]}),ORAL_SCENE_GLSL);
 assert.throws(()=>withOralAnatomicalOwnershipFragment(ORAL_SCENE_GLSL.replace('lower=lowerPhoto*lw;','lower=lowerPhoto;'),scene),/shader hook differs/);
});
