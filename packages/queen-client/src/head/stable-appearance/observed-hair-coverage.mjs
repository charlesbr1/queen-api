import {exactObservedObject as exact,canonicalObservedData} from './observed-head-bindings.mjs';
import {compileObservedHeadSupports} from './observed-head-support.mjs';

export const HAIR_COVERAGE_KEYS = ['kind','sourceSha256','matteSha256','reviewSha256','crop','pixels','confidence'];
export const hairCoverageKeys = value => [...HAIR_COVERAGE_KEYS,...(Object.getOwnPropertyDescriptor(value??{},'kind')?.value==='native-observed-hair-coverage-partition-v2'?['support']:[])];
const HASH = /^[a-f0-9]{64}$/;
const need = (ok, message) => { if (!ok) throw new RangeError(message); };

/** Native alpha and observation confidence are independent quantities. Neither
 * an RGB channel nor the existing photograph confidence is a coverage mask. */
export function compileObservedHairCoverage(value, {sourceSha256, chartSize}) {
  exact(value, hairCoverageKeys(value), 'native hair coverage');
  need(['native-observed-hair-coverage-v1','native-observed-hair-coverage-partition-v2'].includes(value.kind) && value.sourceSha256 === sourceSha256 &&
    [value.sourceSha256,value.matteSha256,value.reviewSha256].every(v => HASH.test(v)), 'Unbound native hair coverage');
  const c = value.crop;
  need(Array.isArray(c) && c.length === 4 && c.every(Number.isSafeInteger) && c[0] >= 0 && c[1] >= 0 &&
    c[2] > 2 && c[3] > 2 && c[0]+c[2] <= chartSize[0] && c[1]+c[3] <= chartSize[1], 'Invalid native hair coverage crop');
  const count = c[2]*c[3];
  need(count <= 2048*2048 && value.pixels instanceof Uint8Array && value.pixels.length === count*4 &&
    value.confidence instanceof Uint8Array && value.confidence.length === count, 'Invalid native hair coverage payload');
  let active = false, observedHair = false, observedBackground = false;
  for (let i=0;i<count;i++) {
    const a = value.pixels[i*4+3], confidence = value.confidence[i];
    need(value.pixels[i*4] <= a && value.pixels[i*4+1] <= a && value.pixels[i*4+2] <= a, 'Native hair coverage must be premultiplied');
    const x=i%c[2],y=Math.floor(i/c[2]);
    if(x===0||y===0||x===c[2]-1||y===c[3]-1) need(confidence===0, 'Native coverage confidence needs a zero boundary');
    active ||= confidence > 0;
    observedHair ||= confidence > 0 && a > 0;
    observedBackground ||= confidence > 0 && a === 0;
  }
  need(active && observedHair && observedBackground, 'Native hair coverage must observe both hair and exterior');
  if(value.kind==='native-observed-hair-coverage-partition-v2')canonicalObservedData(value.support);
  return {...value,...(value.support?{support:{...value.support}}:{}),crop:c.slice(),pixels:value.pixels.slice(),confidence:value.confidence.slice()};
}

/** Coverage interpolates observed alpha as well as premultiplied color. Its
 * measured sites form a C1 partition independently of retained geometry fields.
 * No division by small weights, inferred site or amplitude change is allowed. */
export function compileObservedHairCoveragePartition(patches,nodeSupports){
  const selected=patches.map((p,index)=>({p,index})).filter(({p})=>p.nativeHairCoverage);
  if(!selected.some(({p})=>p.nativeHairCoverage.kind==='native-observed-hair-coverage-partition-v2'))return null;
  need(selected.every(({p})=>p.nativeHairCoverage.kind==='native-observed-hair-coverage-partition-v2'),'Mixed native coverage interpolation contracts');
  const supports=selected.map(({p})=>{
    const declared=p.nativeHairCoverage.support,observed=p.support??nodeSupports?.[p.nodeIndex];
    need(observed&&declared,'Native coverage partition needs acquired sites');
    const expected={...observed,kind:observed.kind==='yaw-residual-c1-site-v1'?'yaw-bridge-c1-site-v1':observed.kind};
    exact(declared,Object.keys(expected),'native coverage observation site');
    need(Object.keys(expected).every(k=>declared[k]===expected[k]),'Native coverage site differs from acquired observation');
    need(['quadrant-c1-saturated-product-v1','yaw-bridge-c1-site-v1'].includes(declared.kind),'Native coverage needs a measured partition');
    return declared;
  });
  const compiled=compileObservedHeadSupports(supports);
  // Each covered yaw side must include its two acquired neighbours and site.
  for(const sign of new Set(supports.map(s=>s.yawSign)))need(supports.filter(s=>s.yawSign===sign&&s.kind==='yaw-bridge-c1-site-v1').length===1,'Incomplete native coverage partition');
  return {indices:selected.map(v=>v.index),evaluate:(yaw,pitch)=>compiled.evaluate(yaw,pitch)};
}

export function activeObservedHairCoverage(patches, weights) {
  return patches.some((p,i) => p.nativeHairCoverage && weights[i] > 0);
}
