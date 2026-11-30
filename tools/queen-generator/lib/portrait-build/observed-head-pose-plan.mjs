import {compileObservedHeadSupports} from '../../../../packages/queen-client/src/head/stable-appearance/observed-head-support.mjs';

/** Keep the historical stencil, then test each portrait's actual support
 * anchors and mid-supports. A regular grid can miss a maximum at e.g. .97/.6.
 * This finite plan is not a certificate over the continuous pose domain. */
export function observedHeadPosePlan(fields){
 const sites=new Map(),neighbourhoodKeys=new Map();
 const anchorOffsets=[-.03,-.015,-.005,0,.005,.015,.03];
 const halfOffsets=[-.02,-.01,0,.01,.02];
 const add=(yaw,pitch,reason,neighbourhood=false)=>{
  if(Math.abs(yaw)>1||Math.abs(pitch)>1)return;
  // Deduplicate arithmetic noise without changing the exact acquired anchors,
  // which are inserted before their neighbourhood samples.
  const approximateKey=JSON.stringify([Number(yaw.toFixed(12)),Number(pitch.toFixed(12))]);
  const key=neighbourhood&&neighbourhoodKeys.has(approximateKey)?neighbourhoodKeys.get(approximateKey):JSON.stringify([yaw,pitch]);
  if(!sites.has(key))sites.set(key,{yaw,pitch,reasons:[]});
  if(!neighbourhoodKeys.has(approximateKey))neighbourhoodKeys.set(approximateKey,key);
  sites.get(key).reasons.push(reason);
 };
 for(let y=-4;y<=4;y++)for(let p=-4;p<=4;p++)add(y/4,p/4,'regular-grid');
 if(fields){
  if(!Array.isArray(fields.nodes))throw new TypeError('Observed head nodes required');
  const supports=fields.nodes.map(node=>node.support);
  compileObservedHeadSupports(supports);
  for(const [index,support] of supports.entries()){
   const pitches=support.kind==='quadrant-c1-saturated-product-v1'
    ?[0,support.pitchSign*support.pitchFull/2,support.pitchSign*support.pitchFull]
    :[-support.pitchNegativeFull,-support.pitchNegativeFull/2,0,support.pitchPositiveFull/2,support.pitchPositiveFull,
      ...(['yaw-bridge-c1-site-v1','yaw-residual-c1-site-v1','yaw-local-c1-site-v1'].includes(support.kind)?[(support.pitchCenter-support.pitchNegativeFull)/2,support.pitchCenter,(support.pitchCenter+support.pitchPositiveFull)/2]:[])];
   for(const yawFraction of [.5,1])for(const pitch of pitches)
    add(support.yawSign*support.yawFull*yawFraction,pitch,`node-${index}-${support.kind}`);
   // Local roll varies by vertex: a support anchor may pass while a nearby
   // pose folds a thin triangle. Probe both sides of each acquired knot and
   // half-support using one subject-independent control-space stencil.
   const yawAnchor=support.yawSign*support.yawFull;
   const pitchAnchors=support.kind==='quadrant-c1-saturated-product-v1'
    ?[{value:support.pitchSign*support.pitchFull,offsets:anchorOffsets},{value:support.pitchSign*support.pitchFull/2,offsets:halfOffsets}]
    :[{value:-support.pitchNegativeFull,offsets:anchorOffsets},{value:-support.pitchNegativeFull/2,offsets:halfOffsets},
      {value:0,offsets:halfOffsets},{value:support.pitchPositiveFull/2,offsets:halfOffsets},{value:support.pitchPositiveFull,offsets:anchorOffsets}];
   if(['yaw-bridge-c1-site-v1','yaw-residual-c1-site-v1','yaw-local-c1-site-v1'].includes(support.kind))pitchAnchors.push(
    {value:(support.pitchCenter-support.pitchNegativeFull)/2,offsets:halfOffsets},
    {value:support.pitchCenter,offsets:anchorOffsets},
    {value:(support.pitchCenter+support.pitchPositiveFull)/2,offsets:halfOffsets});
   for(const y of anchorOffsets)for(const anchor of pitchAnchors)for(const p of anchor.offsets)
    add(Number((yawAnchor+y).toFixed(12)),Number((anchor.value+p).toFixed(12)),`node-${index}-support-neighbourhood`,true);
   // Retain the exact engine boundary when a nearby support's stencil would
   // cross it. Out-of-domain samples above are omitted, never rendered clamped.
   if(support.yawFull>.97)for(const anchor of pitchAnchors)for(const p of anchor.offsets)
    add(support.yawSign,Number((anchor.value+p).toFixed(12)),`node-${index}-domain-boundary`,true);
   for(const anchor of pitchAnchors)if(Math.abs(anchor.value)>.97){
    for(const y of anchorOffsets)add(Number((yawAnchor+y).toFixed(12)),Math.sign(anchor.value),`node-${index}-domain-boundary`,true);
    if(support.yawFull>.97)add(support.yawSign,Math.sign(anchor.value),`node-${index}-domain-boundary`,true);
   }
  }
 }
 const poses=[];
 for(const site of sites.values())for(const opening of [-.16,.5,1])for(const width of [-1,0,1])for(const roll of [-1,0,1])
  poses.push({...site,opening,width,roll,brow:roll*.6});
 return {kind:'observed-head-support-pose-plan-v2',controlUnits:'normalized-yaw-pitch',
  regularGridPoses:2187,additionalPoses:poses.length-2187,poses,
  neighbourhood:{anchorOffsets,halfOffsets,outOfDomain:'omit',deduplicationDecimals:12,acquiredAnchorsUnrounded:true},
  requiredRetainedBaselineArea:.5,continuousDomainCertified:false};
}
