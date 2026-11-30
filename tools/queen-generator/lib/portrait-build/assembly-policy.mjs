import {separateOralStrategy} from '../portrait-authoring/strategy.mjs';
/** Reproducible assembly defaults follow the acquisition contract, never a
 * subject label or a manually accepted archive. Direct component builds can
 * still isolate each feature; the complete separated route always keeps both. */
export function portraitAssemblyPolicy(recipe) {
 const separated=separateOralStrategy(recipe?.oralStrategy);
 return Object.freeze({
  kind:separated?'measured-separated-assembly-v1':'legacy-assembly-v1',
  measuredLipProfiles:separated,
  jawBoundaryRepair:separated,
 });
}
