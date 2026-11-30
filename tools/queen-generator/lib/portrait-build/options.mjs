import path from 'node:path';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';
import {fingerprint, noLinks, within} from '../photo-pipeline/lib/files.mjs';
import {requireObservedPhotoRecipe} from '../photo-pipeline/lib/observed-policy.mjs';
import {oralObservationBudget} from '../photo-pipeline/lib/execution-budgets.mjs';
import {separateOralStrategy} from '../portrait-authoring/strategy.mjs';
import {portraitNativeRuntime} from './native-profile.mjs';
import {portraitAssemblyPolicy} from './assembly-policy.mjs';

export function checkSubject(subject) {
  requireThat(typeof subject === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(subject),
    'CONFIG', 'Portrait subject must be a portable filename');
}

export function nativeJobPath(runtime, outputDir) {
  const key = fingerprint(path.resolve(outputDir)).slice(0, 16);
  return path.join(runtime.writeRoot, `portrait-${key}-native`);
}

/** The dry run and generation must select exactly the same acquisition recipe. */
export function preparePortraitOptions({runtime, subject = 'portrait', nativeJob,
  observationCache, oralMaterialCache, cachedOnly = false, resume = false,
  resumeCheckpoint, oralObservationTimeoutMs}) {
  requireThat(typeof cachedOnly === 'boolean' && (!cachedOnly || nativeJob && observationCache &&
    (!separateOralStrategy(runtime?.recipe?.oralStrategy) || oralMaterialCache)),
  'CONFIG', 'Cache-only verification requires completed native, oral and separated-material photograph caches');
  checkSubject(subject);
  requireThat(!resumeCheckpoint || resume && !nativeJob, 'CONFIG', 'A neutral checkpoint requires explicit same-job resumption');
  requireThat(!oralMaterialCache || nativeJob && observationCache && separateOralStrategy(runtime?.recipe?.oralStrategy),
    'CONFIG', 'A material cache requires explicit native and pose caches under the separated strategy');
  requireThat(!observationCache || nativeJob, 'CONFIG', 'An observation cache requires its completed --native-job');
  requireObservedPhotoRecipe(runtime);
  requireThat(runtime.recipe.stableAppearance && !runtime.until && !runtime.resume,
    'CONFIG', 'A complete stable native recipe is required');
  const oralRecipe = oralObservationTimeoutMs === undefined ? runtime.recipe : {...runtime.recipe, oralObservationTimeoutMs};
  const oralBudget = oralObservationBudget(oralRecipe), assemblyPolicy = portraitAssemblyPolicy(oralRecipe);
  return {runtime: nativeJob ? runtime : portraitNativeRuntime(runtime), oralBudget, assemblyPolicy};
}

export async function checkPortraitDestination(runtime, outputDir) {
  const out = path.resolve(outputDir);
  requireThat(out !== path.resolve(runtime.writeRoot) && within(runtime.writeRoot, out),
    'CONFIG', 'Portrait destination must be inside the native write root');
  await noLinks(out, {missing: true});
  return out;
}
