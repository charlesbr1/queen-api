import assert from 'node:assert/strict';
import test from 'node:test';
import { QueensSpeechContinuity } from '../src/buddy/speech/speech-continuity.ts';

test('a real stall releases the mouth and fades into the same audio cursor on recovery', () => {
  const continuity = new QueensSpeechContinuity();
  const source = {};
  assert.equal(continuity.sample(source, 0, .4, true), 1);
  assert.equal(continuity.sample(source, 75, .4, true), 1);
  const releasing = continuity.sample(source, 180, .4, true);
  assert.ok(releasing > 0 && releasing < .6);
  assert.equal(continuity.sample(source, 255, .4, true), 0);
  assert.equal(continuity.isReleased(255), true);
  assert.equal(continuity.sample(source, 400, .42, true), 0);
  assert.equal(continuity.isReleased(400), false);
  const recovering = continuity.sample(source, 440, .46, true);
  assert.ok(recovering > .4 && recovering < .6);
  assert.equal(continuity.sample(source, 490, .51, true), 1);
});

test('a slow render frame leaves normally advancing audio at full articulation', () => {
  const continuity = new QueensSpeechContinuity();
  const source = {};
  assert.equal(continuity.sample(source, 0, .4, true), 1);
  assert.equal(continuity.sample(source, 230, .62, true), 1);
});

test('a deliberate pause settles promptly and a different reply starts at full articulation', () => {
  const continuity = new QueensSpeechContinuity();
  const source = {};
  continuity.sample(source, 0, .4, true);
  assert.equal(continuity.sample(source, 25, .42, false), 1);
  assert.equal(continuity.sample(source, 105, .42, false), .5);
  assert.equal(continuity.sample(source, 185, .42, false), 0);
  assert.equal(continuity.sample({}, 200, .01, true), 1);
});
