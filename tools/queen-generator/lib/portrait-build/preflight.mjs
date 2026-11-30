import fs from 'node:fs/promises';
import {preflightQueenHead} from '../photo-pipeline/index.mjs';
import {cancelled} from '../photo-pipeline/lib/errors.mjs';
import {fileRecord, readJson} from '../photo-pipeline/lib/files.mjs';
import {readObservationCache} from '../portrait-authoring/index.mjs';
import {readMaterialCache} from '../portrait-authoring/material-cache.mjs';
import {separateOralStrategy} from '../portrait-authoring/strategy.mjs';
import {decodeStableAppearance} from '../stable-appearance/codec.mjs';
import {completedNative} from './native-evidence.mjs';
import {calibrateAngularDomain} from './angular-domain.mjs';
import {checkRuntimeImageRuntime} from './runtime-images.mjs';
import {preparePortraitOptions, checkPortraitDestination, nativeJobPath} from './options.mjs';
import {verifyBodyRecipeInput} from '../body-junction/author.mjs';

/** No photographs or captions. Cached materials are authenticated here, then
 * requalified against the selected poses by the real acquisition stage. */
export async function preflightPortrait(options) {
  cancelled(options.signal);
  const {runtime, oralBudget, assemblyPolicy} = preparePortraitOptions(options);
  if(options.bodyFoundation)await verifyBodyRecipeInput(options.bodyFoundation,{sourcePhotoSha256:(await fileRecord(options.photo)).sha256});
  const out = await checkPortraitDestination(runtime, options.outputDir);
  const native = options.nativeJob ? await completedNative(options) : null;
  if (native) calibrateAngularDomain((await decodeStableAppearance(await fs.readFile(native.output))).manifest.calibration);
  const cached = await readObservationCache(options.observationCache, native?.observationRootPhoto);
  let materials;
  if (options.oralMaterialCache) {
    const candidates = [];
    for (const entry of cached) {
      const {value} = await readJson(entry.receipt.path);
      for (const frame of value.frames) candidates.push({row: {rgb: {sha256: frame.sha256}}});
    }
    materials = await readMaterialCache(options.oralMaterialCache, candidates, await fileRecord(runtime.sources.photographicBackend));
  }
  const result = await preflightQueenHead({...options, outputDir: nativeJobPath(runtime, out),
    runtime: {...runtime, resume: Boolean(options.resume)}});
  const images = await checkRuntimeImageRuntime(runtime, options.signal);
  return {...result, schema: 'queen.portrait.preflight.v1', headOnly: false,
    cachedOnly: Boolean(options.cachedOnly), assemblyPolicy, oralBudget,
    stages: [...result.stages, 'qualifyOral', ...(separateOralStrategy(runtime.recipe.oralStrategy) ? ['acquireOralMaterials'] : []), 'calibratePortrait', 'compilePortrait'],
    checks: {...result.checks, runtimeExecuted: true, nativeRuntimeExecuted: false,
      imageRuntime: images, portraitDestinationChecked: true,
      sandbox: 'image preflight executed; native inference policy and scope hashed, not executed',
      nativeJobVerified: Boolean(native), oralCacheReceiptsVerified: cached.length,
      materialPhotographsVerified: materials?.entries.length ?? 0,
      photographQualificationDeferred: true},
  };
}
