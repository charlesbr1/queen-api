import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as root from '@cercle/queen-commons';
import * as archive from '@cercle/queen-commons/archive';
import { readFile, readdir } from 'node:fs/promises';

test('public archive exposes only the generic container, never a portrait decoder', () => {
  assert.deepEqual(Object.keys(archive).sort(), [
    'QUEEN_CONTAINER_V2_LIMITS', 'QueenContainerV2Error', 'decodeQueenContainerChunkV2',
    'parseQueenContainerV2', 'verifyQueenContainerDirectoryV2',
  ]);
  assert.equal(root.parseQueenContainerV2, archive.parseQueenContainerV2);
  assert.equal(typeof root.decodeQueensSpeechContract, 'function');
  for (const removed of ['parseQueenBuddyV2', 'inspectQueenEmbeddedRuntimeV2', 'QueenBuddyV2Error']) {
    assert.equal(removed in root, false);
  }
  assert.throws(() => archive.parseQueenContainerV2(new Uint8Array(128)), error => error.code === 'INVALID_MAGIC');
});

test('internal exports are closed to actual shared speech and current motion modules', async () => {
  const packageJson = JSON.parse(await readFile(new URL('../package.json', import.meta.url)));
  assert.equal(Object.keys(packageJson.exports).some(key => key.includes('*')), false);
  for (const removed of [
    'buddy/assets/queen-buddy-v2', 'buddy/assets/queen-buddy-v2-codecs',
    'buddy/assets/queen-source-placement', 'buddy/assets/queen-runtime-fingerprint',
    'buddy/motion/queens-visual-motion', 'buddy/motion/qvm-section-mask',
  ]) {
    await assert.rejects(import(`@cercle/queen-commons/internal/${removed}`), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
  }
  assert.deepEqual((await readdir(new URL('../dist/buddy/assets/', import.meta.url))).sort(), ['queen-container-v2.d.ts', 'queen-container-v2.js']);
  for (const key of Object.keys(packageJson.exports)) {
    if (key.startsWith('./internal/')) await import('@cercle/queen-commons/' + key.slice(2));
  }
});
