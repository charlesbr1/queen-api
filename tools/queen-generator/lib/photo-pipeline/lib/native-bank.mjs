import {angularCoverage} from './angular-coverage.mjs';

export const neutralCandidate = a => {
  const {attempt,kind,feedback,coverageRetry,...candidate}=a;
  return candidate;
};
const valid = a => a.quality.accepted && a.pose?.quality.accepted && a.pose.correctionStable!==false;

export function measuredBankCoverage(candidates,recipe) {
  const bank=recipe.observedBank;
  const nodes=[[0,0],...bank.routes.map(route=>{
    const d=candidates.find(c=>c.pointId===route.pointId)?.pose?.quality.delta;
    if(!d)throw Error('Complete measured native bank required');
    return [d.yaw,d.pitch];
  })];
  return angularCoverage(nodes,bank.topology,recipe.nativePosePolicy.commonDegreesPerUnit);
}

/** Exhaustive over at most four photos per role, with occasional neutral-only
 * edits. Select a covering bank before preferring closeness to capture targets. */
export function chooseNativeBank(attempts,recipe) {
  const routes=recipe.observedBank.routes;
  const pools=routes.map(r=>attempts.filter(a=>a.pointId===r.pointId&&valid(a)));
  if(pools.some(p=>!p.length))return null;
  let best=null;
  function visit(index,chosen){
    if(index<pools.length){for(const c of pools[index])visit(index+1,[...chosen,c]);return;}
    const coverage=measuredBankCoverage(chosen,recipe);
    const score=Math.min(...['yaw','pitch'].flatMap(axis=>Object.values(coverage.supported[axis]).map(v=>v/coverage.requested[axis])));
    const cost=chosen.reduce((n,c)=>{
      const axis=c.request.yaw===0?'pitch':'yaw',target=recipe.nativePosePolicy[axis==='yaw'?'targetYawDelta':'targetPitchDelta'];
      const d=c.pose.quality.delta;
      return n+((Math.abs(d[axis])-target)/target)**2+(d[axis==='yaw'?'pitch':'yaw']/target)**2+(d.roll/30)**2;
    },0);
    if(!best||coverage.accepted&&!best.coverage.accepted||coverage.accepted===best.coverage.accepted&&(coverage.accepted?cost<best.cost:score>best.score||score===best.score&&cost<best.cost))best={selected:chosen.map(neutralCandidate),coverage,cost,score};
  }
  visit(0,[]);return best;
}

export function coverageRetryPlan(bank,recipe,remaining){
  const deficit=[...bank.coverage.deficits].sort((a,b)=>a.available/a.requested-b.available/b.requested)[0];
  if(!deficit)return null;
  const routes=recipe.observedBank.routes;
  const edges=deficit.edge.map(i=>routes[i-1]).filter(Boolean);
  const preferred=edges.sort((a,b)=>Math.abs(b.control[deficit.axis==='yaw'?0:1])-Math.abs(a.control[deficit.axis==='yaw'?0:1]));
  const route=preferred.find(r=>remaining(r.pointId)>0);
  if(!route)return null;
  return {pointId:route.pointId,scale:Math.min(1.5,1.06*deficit.requested/Math.max(1,deficit.available)),basis:bank.selected.map(c=>({pointId:c.pointId,rgbSha256:c.rgb.sha256,measurement:c.pose.measurement}))};
}
