import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import test from 'node:test';
import {packSpeechBasis} from '../build/pack-speech-basis.mjs';
import {compactShader} from '../src/head/stable-appearance/compact-shader.mjs';
import {SPEECH_BASIS} from '../src/head/stable-appearance/speech-basis.mjs';

test('packed speech basis restores all calibration metadata and binary64 coefficients exactly', async () => {
  const source = await readFile(new URL('../src/head/stable-appearance/speech-basis.mjs', import.meta.url), 'utf8');
  const packed = packSpeechBasis(source);
  const {SPEECH_BASIS: decoded} = await import('data:text/javascript;base64,' + Buffer.from(packed).toString('base64'));
  assert.deepEqual(decoded, SPEECH_BASIS);
  assert.ok(packed.length < source.length / 2);
});

test('shader compaction preserves directives, interpolation boundaries and separated operators', () => {
  const shader = '#version 300 es\n// label\nfloat x = a + +b - -c;\nfloat y = x / /* separate */ divisor;';
  assert.equal(compactShader(shader), '#version 300 es\nfloat x=a+ +b- -c;float y=x/divisor;');
  assert.equal(compactShader(' /* comment */ float '), ' float ');
  assert.equal(compactShader('x / /* comment */ *y'), 'x/ *y');
});
