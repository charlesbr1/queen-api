import assert from 'node:assert/strict';
import {test} from 'node:test';
import {smileCheekAmount} from '../src/head/stable-appearance/smile-cheek.mjs';

test('smiling lifts under-eye skin without requiring closed eyelids', () => {
  assert.equal(smileCheekAmount(0, 0), 0);
  assert.equal(smileCheekAmount(0, -.3), 0);
  assert.ok(smileCheekAmount(.05, .17) > .3);
  assert.ok(smileCheekAmount(0, 1) <= .42);
});

test('a deliberate wink preserves its full cheek contraction', () => {
  for (const corner of [-1, 0, .17, 1]) assert.equal(smileCheekAmount(.95, corner), .95);
});
