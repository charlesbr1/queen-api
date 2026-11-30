import path from 'node:path';
import {parseArgs} from 'node:util';
import {loadLocalManifest} from '../photo-pipeline/index.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';
import {requireObservedPhotoRecipe} from '../photo-pipeline/lib/observed-policy.mjs';
import {generatePortrait, checkSubject} from './generate.mjs';
import {preflightPortrait} from './preflight.mjs';

export async function main(args) {
  const {values: v} = parseArgs({args, strict: true, options: {
    ...Object.fromEntries(['manifest', 'photo', 'output-dir', 'subject', 'native-job', 'observation-cache', 'oral-material-cache', 'body-foundation'].map(key => [key, {type: 'string'}])),
    'cached-only': {type: 'boolean'}, help: {type: 'boolean'}, check: {type: 'boolean'}, resume: {type: 'boolean'},
  }});
  if (v.help) {
    console.log('queen-head-portrait --manifest LOCAL.json --photo SOURCE.jpg --subject NAME --output-dir JOB [--resume] [--native-job VERIFIED_JOB] [--observation-cache VERIFIED_PHOTOS] [--oral-material-cache CLOSED_STAGE] [--cached-only] [--body-foundation BODY_RECIPE.json] [--check]\nGenerates native head and mouth observations and builds a transparent flat runtime portrait with WebP 90 and selectively verified watermark. --check runs no inference. --cached-only requalifies retained photographs and refuses any new photograph or caption.');
    return;
  }
  for (const key of ['manifest', 'photo', 'output-dir', 'subject']) requireThat(v[key], 'CLI', 'Missing --' + key);
  checkSubject(v.subject);
  const {runtime, template} = await loadLocalManifest(path.resolve(v.manifest));
  requireObservedPhotoRecipe(runtime);
  const controller = new AbortController(), stop = () => controller.abort();
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  try {
    const options = {photo: path.resolve(v.photo), subject: v.subject, outputDir: path.resolve(v['output-dir']), resume: v.resume,
      cachedOnly: Boolean(v['cached-only']),
      oralMaterialCache: v['oral-material-cache'] ? path.resolve(v['oral-material-cache']) : undefined,
      bodyFoundation: v['body-foundation'] ? path.resolve(v['body-foundation']) : undefined,
      observationCache: v['observation-cache'] ? path.resolve(v['observation-cache']) : undefined,
      nativeJob: v['native-job'] ? path.resolve(v['native-job']) : undefined, runtime, template, signal: controller.signal};
    const result = v.check
      ? await preflightPortrait(options)
      : await generatePortrait({...options, onProgress: event => process.stderr.write(JSON.stringify(event) + '\n')});
    console.log(JSON.stringify(result, null, 2));
    if (result.status === 'blocked') process.exitCode = 2;
  } finally {
    process.removeListener('SIGINT', stop); process.removeListener('SIGTERM', stop);
  }
}
