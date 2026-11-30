import {validateResolvedHeadState} from './resolved-head-state.mjs';
/** Finite review coverage shared by the producer and the real-browser runner.
 * Pixel checks certify execution/invariants only, never perceptual acceptance.
 */
export function portraitReviewPlan(phrases) {
  const plan=[];
  const add=(id,controls,group)=>plan.push({id,controls,group});
  for(const yaw of [-1,0,1])for(const pitch of [-1,0,1])
    add(`angle-${yaw}-${pitch}`,{yaw,pitch},'angles');
  for(const blink of [0,.15,.35,.55,.78,.9,1,.9,.55,.15,0])
    add(`blink-${plan.length}`,{blink},'blink');
  for(const yaw of [-1,1])for(const pitch of [-1,1])for(const blink of [0,.5,1])
    add(`combined-${yaw}-${pitch}-${blink}`,{yaw,pitch,blink},'combined');
  for(const gazeX of [-1,1])for(const gazeY of [-1,0,1])
    add(`gaze-${gazeX}-${gazeY}`,{eyeHorizontal:gazeX,eyeVertical:gazeY},'gaze');
  for(const speechWidth of [-1,0,1])for(const speechOpening of [0,.5,1])
    add(`oral-${speechWidth}-${speechOpening}`,{speechWidth,speechOpening},'oral');
  add('return-rest',{},'rest');
  for(const phrase of phrases)for(const sample of ['closure','opening','transition'])
    plan.push({id:`${phrase.id}-${sample}`,phrase:phrase.id,sample,group:'diction'});
  // One closing/reopening sequence and rapid combined head/oral transitions.
  for(let i=0;i<=50;i++)add(`temporal-${i}`,{yaw:Math.sin(i*.29),pitch:Math.sin(i*.41),
    blink:Math.sin(Math.PI*i/50)**2,speechOpening:.4+.4*Math.sin(i*.61),speechWidth:Math.sin(i*.47)},'temporal');
  add('temporal-return-rest',{},'rest');
  return {schema:'queen.portrait-review-plan.v1',requestedDegrees:{yaw:16,pitch:9},
    width:768,height:768,frameSpacingMs:40,phrases:phrases.map(p=>p.id),samples:plan};
}

export function validateRenderReport(report, task, plan, {articulationResponse} = {}) {
  if(report?.schema!=='queen.browser-render-evidence.v2'||report.runId!==task.runId||
    report.archiveSha256!==task.sha256||report.clientSha256!==task.clientSha256)
    throw Error('Render evidence belongs to another run, archive or reader');
  if(!Array.isArray(report.samples)||report.samples.length!==plan.samples.length)
    throw Error('Render evidence does not cover the complete plan');
  if(report.resolvedHeadStatePolicy!==undefined&&report.resolvedHeadStatePolicy!=='public-diagnostics-v1')throw Error('Unknown resolved head-state policy');
  for(let i=0;i<plan.samples.length;i++) {
    const actual=report.samples[i],expected=plan.samples[i];
    if(report.runtimeInputPolicy==='complete-public-api-v1'){
      const input=actual.runtimeInput;
      if(expected.phrase){
        if(JSON.stringify(input?.api)!=='["setHeadMotionState","setSpeechPose"]'||input.headMotion?.length!==19||input.headMotion.some(x=>x!==0)||!Number.isFinite(actual.audioSeconds)||!input.speechPose||typeof input.speechPose.rest!=='boolean'||!['idle','speaking'].includes(input.speechPose.activity)||!['static','timeline'].includes(input.speechPose.source)||!['width','cornerY','opening','stretchY','closure'].every(k=>Number.isFinite(input.speechPose[k]))||Object.values(input.speechPose).some(v=>typeof v==='number'&&!Number.isFinite(v)))throw Error('Complete semantic sample input missing: '+expected.id);
      }else{
        const controls={yaw:0,pitch:0,jawOpen:0,blink:0,speechOpening:-.16,speechWidth:0,eyeHorizontal:0,eyeVertical:0,...expected.controls};
        if(JSON.stringify(input?.api)!=='["setControls"]'||JSON.stringify(input.controls)!==JSON.stringify(controls))throw Error('Static sample controls differ: '+expected.id);
      }
    }
    if(report.resolvedHeadStatePolicy==='public-diagnostics-v1'&&!expected.phrase)validateResolvedHeadState(actual.resolvedHeadState,actual.runtimeInput,{articulationResponse});
    if(!Number.isFinite(actual.elapsedMs)||actual.elapsedMs<0||
      !Number.isFinite(actual.frameIntervalMs)||actual.frameIntervalMs<0||
      (i>0&&actual.elapsedMs<=report.samples[i-1].elapsedMs)||
      actual.id!==expected.id||!/^[a-f0-9]{64}$/.test(actual.rgbaSha256)||
      !Number.isInteger(actual.opaquePixels)||actual.opaquePixels<=0||actual.opaquePixels>768*768||
      !Number.isFinite(actual.meanStepDifference)||actual.meanStepDifference<0||actual.meanStepDifference>255)
      throw Error('Invalid or empty rendered sample: '+expected.id);
  }
  for(const group of ['angles','blink','oral']) {
    const hashes=new Set(report.samples.filter((_,i)=>plan.samples[i].group===group).map(s=>s.rgbaSha256));
    if(hashes.size<2)throw Error('Controls produced no visible change: '+group);
  }
  const rest=report.samples[plan.samples.findIndex(s=>s.id==='angle-0-0')].rgbaSha256;
  if(report.samples[plan.samples.findIndex(s=>s.id==='return-rest')].rgbaSha256!==rest||
    report.samples.at(-1).rgbaSha256!==rest)throw Error('Neutral return is not pixel-identical');
  if(report.visualAccepted!==false)throw Error('Browser metrics cannot grant visual acceptance');
  return {technicalRenderPassed:true,visualAccepted:false,samples:report.samples.length,
    phraseCount:plan.phrases.length,temporalSamples:plan.samples.filter(s=>s.group==='temporal').length};
}
