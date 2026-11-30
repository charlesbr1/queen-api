import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {preparePortraitOptions} from '../lib/portrait-build/options.mjs';
import {preflightPortrait} from '../lib/portrait-build/preflight.mjs';
import {generatePortrait} from '../lib/portrait-build/generate.mjs';

const example = JSON.parse(await fs.readFile(new URL('../config/manifest.example.json', import.meta.url)));
function options() {
  const runtime = structuredClone(example.runtime);
  runtime.recipe.oralStrategy = 'separate-oral-materials-v1';
  return {runtime, subject: 'portrait'};
}

test('check and generation reject incomplete cache-only and incompatible imports before native execution', async () => {
  for (const extra of [
    {cachedOnly: true}, {cachedOnly: true, nativeJob: 'native'},
    {cachedOnly: true, nativeJob: 'native', observationCache: 'oral'},
    {observationCache: 'oral'}, {oralMaterialCache: 'dental'},
    {resumeCheckpoint: 'checkpoint'},
  ]) {
    const input = {...options(), ...extra};
    for (const run of [preflightPortrait, generatePortrait])
      await assert.rejects(run(input), error => error.code === 'CONFIG');
  }
});

test('the selected preflight recipe retains measured lips and teeth with exactly six native expressions', () => {
  const input = options(), before = structuredClone(input);
  const selected = preparePortraitOptions(input);
  assert.deepEqual(input, before);
  assert.equal(selected.runtime.recipe.expressionComposition, 'portrait-v1-features');
  assert.equal(selected.runtime.recipe.expressionTracks.length, 6);
  assert.equal(selected.runtime.recipe.expressionTracks.filter(row => row.channel === 'blink').length, 1);
  assert.equal(selected.runtime.recipe.oralStrategy, 'separate-oral-materials-v1');
  assert.deepEqual(selected.assemblyPolicy, {kind: 'measured-separated-assembly-v1', measuredLipProfiles: true, jawBoundaryRepair: true});
  assert.deepEqual(preparePortraitOptions({...input, runtime: selected.runtime}), selected);
  const cached = preparePortraitOptions({...input, nativeJob: 'native', observationCache: 'oral', oralMaterialCache: 'dental', cachedOnly: true});
  assert.equal(cached.runtime, input.runtime, 'an imported native receipt must not be silently relabeled');
});

test('both routes reject partial recipes before running image tools', async () => {
  for (const alter of [r => {delete r.recipe.stableAppearance;}, r => {r.until = 'fluxRaw';}, r => {r.resume = true;}]) {
    const input = options(); alter(input.runtime);
    for (const run of [preflightPortrait, generatePortrait])
      await assert.rejects(run(input), error => error.code === 'CONFIG' && /complete stable/.test(error.message));
  }
});

test('check validates the actual portrait destination, including symlinks, before native execution', async t => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'queen-portrait-check-')));
  t.after(() => fs.rm(root, {recursive: true, force: true}));
  const input = options(); input.runtime.writeRoot = root;
  const link = path.join(root, 'linked'); await fs.symlink(root, link);
  for (const outputDir of [root, path.join(root, '..', 'outside'), path.join(link, 'job')]) {
    for (const run of [preflightPortrait, generatePortrait])
      await assert.rejects(run({...input, outputDir}), error => ['CONFIG', 'SYMLINK'].includes(error.code));
  }
  assert.deepEqual(await fs.readdir(root), ['linked']);
});
