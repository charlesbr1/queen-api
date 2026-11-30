import {lipMaterialWeights,lipOpeningMaterialWeights} from './lip-material-weights.mjs';
/** Interpolate lip materials independently from the calibrated deformation field.
 * The cavity uses open observations, revealed by the live aperture; a small
 * photographed opening must not turn into missing/black pixels at larger poses.
 * Missing angles use frontal material on the same animated mouth geometry. */
export function selectMouthBank(bank, width, opening, fields, weights, count, {smoothMaterials=false,frontalMaterialOpening=opening,viewMaterialOpenings=null}={}) {
  if (![width, opening,frontalMaterialOpening].every(Number.isFinite)||frontalMaterialOpening<-.160001||frontalMaterialOpening>1) throw new RangeError('Invalid mouth bank articulation');
  if (bank.anchors[0]?.index !== 0) throw new RangeError('Frontal mouth bank anchor required');
  if(viewMaterialOpenings!==null&&(!Array.isArray(viewMaterialOpenings)||viewMaterialOpenings.length!==5||viewMaterialOpenings.some(p=>p!==null&&(!Number.isFinite(p)||p<0||p>1))))throw new RangeError('Invalid acquired-view material phases');
  // Aggregate substitution before mouth interpolation: several missing angles
  // must not duplicate the same frontal texture layers or exceed twelve samples.
  const headWeights = new Float64Array(bank.anchors.length);
  let total = 0, observed = 0, substituted = 0;
  for (let i = 0; i < count; i++) {
    const weight = Math.max(0, weights[i]);
    if (!Number.isFinite(weight)) throw new RangeError('Invalid mouth bank head weight');
    const index = bank.anchors.findIndex(anchor => anchor.index === fields[i]);
    headWeights[index < 0 ? 0 : index] += weight;
    total += weight;
    if (index < 0) substituted += weight;
    else observed += weight;
  }
  if (!(total > 0)) throw new RangeError('Positive mouth bank head weight required');
  const w = Math.max(-1, Math.min(1, width)), o = Math.max(0, Math.min(1, opening));
  const w0 = w < 0 ? -1 : 0, o0 = o < .5 ? 0 : .5;
  const tw = w - w0, to = (o - o0) * 2;
  // Close to rest, introduce width smoothing with zero initial derivative.
  // The native closed lip texture must remain exact when the bank activates.
  const gate=Math.min(1,o/.12),widthRadius=.06*gate*gate*(3-2*gate);
  const widthWeights=smoothMaterials?lipMaterialWeights(w,widthRadius):null;
  const openingWeights=smoothMaterials?lipMaterialWeights(o*2-1,.12):null;
  const widthSamples=smoothMaterials?[-1,0,1].map((x,i)=>[x,widthWeights[i]]):[[w0,1-tw],[w0+1,tw]];
  const openingSamples=smoothMaterials?[0,.5,1].map((x,i)=>[x,openingWeights[i]]):[[o0,1-to],[o0+.5,to]];
  const nodes = [], oralNodes = [], fallback = [0, 0, 0];
  let offset = 0, oralMass = 0;
  for (let index = 0; index < bank.anchors.length; index++) {
    const anchor = bank.anchors[index], headWeight = headWeights[index] / total;
    if (headWeight > 0) {
      if(viewMaterialOpenings!==null&&viewMaterialOpenings[anchor.index]===null)throw new RangeError('Active photographic view has no measured opening phase');
      for (let i = 0; i < 3; i++) fallback[i] += anchor.oralFallbackRgb[i] * headWeight;
      // The v2 oral chart registers one open observation to the neutral head.
      // Phoneme width moves the lips, never the underlying maxillary teeth.
      if(bank.version===2){
        const oralIndex=anchor.nodes.findIndex(n=>n.width===0&&n.opening===1);
        if(oralIndex<0)throw new RangeError('Incomplete mouth bank grid');
        oralNodes.push({layer:offset+oralIndex,weight:headWeight});
      }
      for (const [width, a] of widthSamples) {
        const oralWeight = headWeight * a;
        if (oralWeight > 0 && bank.version!==2) {
          const oralIndex = anchor.nodes.findIndex(n => n.width === width && n.opening === 1);
          if (oralIndex < 0) throw new RangeError('Incomplete mouth bank grid');
          oralNodes.push({layer: offset + oralIndex, weight: oralWeight});
        }
        // Only the frontal grid has an aperture measurement contract. Angular
        // observations retain their own samples; head interpolation stays bounded.
        const phase=viewMaterialOpenings!==null?viewMaterialOpenings[anchor.index]:index===0?Math.max(0,frontalMaterialOpening):o,base=phase<.5?0:.5,t=(phase-base)*2;
        const materialWeights=smoothMaterials?(viewMaterialOpenings!==null?lipOpeningMaterialWeights(phase,.12):lipMaterialWeights(phase*2-1,.12)):null;
        const samples=index===0||viewMaterialOpenings!==null?(smoothMaterials?[0,.5,1].map((x,i)=>[x,materialWeights[i]]):[[base,1-t],[base+.5,t]]):openingSamples;
        for (const [opening, b] of samples) {
          const weight = headWeight * a * b;
          if (weight <= 0) continue;
          const index = anchor.nodes.findIndex(n => n.width === width && n.opening === opening);
          if (index < 0) throw new RangeError('Incomplete mouth bank grid');
          nodes.push({layer: offset + index, weight});
          if(opening > 0) oralMass += weight;
        }
      }
    }
    offset += anchor.nodes.length;
  }
  // Keep dental reveal independent from the smoothed lip material weights.
  if(smoothMaterials||frontalMaterialOpening!==opening)oralMass=Math.min(1,o*2);
  if (nodes.length > (smoothMaterials?27:12) || oralNodes.length > 6) throw new RangeError('Mouth bank interpolation exceeds three head anchors');
  return {nodes, oralNodes, coverage: observed / total, frontalFallbackCoverage: substituted / total, fallback, oralMass};
}
