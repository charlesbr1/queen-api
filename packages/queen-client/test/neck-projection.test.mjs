import test from 'node:test';
import assert from 'node:assert/strict';
import {createNeckMesh, projectNeckMeshPoint} from '../src/body/neck-mesh.mjs';
import {neckSkinContactProgress, neckTurnX, projectNeckTurn} from '../src/body/neck-turn.mjs';
import {createSurfaceProjector} from '../src/head/stable-appearance/surface-projection.mjs';

test('the attached neck skin fades to full opacity at three quarters of the calibrated turn', () => {
  for (const limit of [9, 16, 24]) {
    assert.equal(neckSkinContactProgress(0, limit), 0);
    assert.equal(neckSkinContactProgress(limit * .375, limit), .5);
    assert.ok(neckSkinContactProgress(limit * .74, limit) < 1);
    assert.equal(neckSkinContactProgress(limit * .75, limit), 1);
    assert.equal(neckSkinContactProgress(-limit * .75, limit), 1);
    assert.equal(neckSkinContactProgress(limit, limit), 1);
  }
  assert.equal(neckSkinContactProgress(8, 16, 8), 0);
  assert.equal(neckSkinContactProgress(14, 16, 8), 1);
  assert.equal(neckSkinContactProgress(16, 16, 16), 0);
});

test('a calibrated fade reaches full opacity after its fraction of the remaining turn', () => {
  for (const side of [-1, 1]) {
    assert.equal(neckSkinContactProgress(side * 2, 22, 2, .3), 0);
    assert.equal(neckSkinContactProgress(side * 5, 22, 2, .3), .5);
    assert.ok(neckSkinContactProgress(side * 7.99, 22, 2, .3) < 1);
    assert.equal(neckSkinContactProgress(side * 8, 22, 2, .3), 1);
  }
});

test('the ease-out contact fade makes progressively smaller gains on the way to full opacity', () => {
  for (const side of [-1, 1]) {
    const opacities = [0, 4.5, 9, 13.5, 18, 20].map(angle =>
      neckSkinContactProgress(side * angle, 20, 0, .9, 'ease-out'));
    assert.deepEqual(opacities, [0, .4375, .75, .9375, 1, 1]);
  }
});

test('the pivot can continue after the skin reaches full opacity', () => {
  for (const side of [-1, 1]) {
    const progress = (fraction, end) => neckSkinContactProgress(side * fraction * 16, 16, 0, end, 'ease-out');
    assert.equal(progress(.38, .38), 1);
    assert.ok(progress(.38, .86) < progress(.60, .86));
    assert.ok(progress(.60, .86) < 1);
    assert.equal(progress(.86, .86), 1);
  }
});

test('neck projection follows its triangles and extends their motion past the chart edge', () => {
  const mesh = createNeckMesh({
    kind: 'anchored-neck-v1', columns: 9, rows: 13, relief: 16,
    profile: [[650, 235, 520], [725, 190, 575], [815, 25, 745]],
  });
  for (let i = 0; i < mesh.reference.length; i += 2) {
    const [x, y] = mesh.reference.subarray(i, i + 2);
    mesh.positions[i] += 0.006 * x - 0.013 * y;
    mesh.positions[i + 1] += 0.018 * x + 0.004 * y;
  }
  const reference = Float64Array.from(mesh.reference, value => value / 768);
  const target = Float64Array.from(mesh.positions, value => value / 768);
  const strict = createSurfaceProjector({reference, target, indices: mesh.indices}, reference.length / 2);
  const selection = {ids: [0, 0, 0], weights: [1, 0, 0]};
  for (let y = 650; y <= 815; y += 5) {
    for (let x = 235; x <= 520; x += 7) {
      const actual = projectNeckMeshPoint(mesh, [x, y]);
      const expected = strict([x, y], selection);
      actual.forEach((value, axis) => assert.ok(Math.abs(value - expected[axis]) < 1e-9));
    }
  }
  assert.throws(() => strict([225, 636], selection), /outside/);
  const anchor = projectNeckMeshPoint(mesh, [235, 650]);
  assert.deepEqual(projectNeckMeshPoint(mesh, [225, 636]), [anchor[0] - 10, anchor[1] - 14]);
  assert.deepEqual(projectNeckMeshPoint(mesh, [771, 832]),
    [mesh.positions.at(-2) + 26, mesh.positions.at(-1) + 17]);
});

test('the near neck turns below the jaw with a reversible map', () => {
  const profile = [[650, 264, 504, 78]];
  const leftJaw = [[236, 515], [250, 549], [278, 577], [302, 596],
    [324, 610], [347, 620], [364, 626], [384, 627]];
  const leftGuide = [[221, 398], [224, 437], [228, 476], ...leftJaw];
  const rightGuide = leftGuide.slice(0, -1).reverse().map(([x, y]) => [768 - x, y]);
  const jawline = [...leftGuide, ...rightGuide].map(point => point.map(value => value / 768));
  const project = point => point;
  assert.equal(projectNeckTurn(profile, jawline, project, 0), null);

  const left = projectNeckTurn(profile, jawline, project, 16);
  const right = projectNeckTurn(profile, jawline, project, -16);
  const easedRight = projectNeckTurn(profile, jawline, project, -16, .52);
  const half = projectNeckTurn(profile, jawline, project, 8);
  assert.ok(neckTurnX(264, 612, left) < neckTurnX(264, 612, half));
  assert.ok(neckTurnX(264, 612, half) < 264);
  const underJaw = neckTurnX(504, 612, right) - 504;
  assert.ok(underJaw > 8 && underJaw < 14);
  assert.ok(Math.abs(neckTurnX(504, 612, easedRight) - 504 - .52 * underJaw) < 1e-9);
  assert.deepEqual(easedRight.jawCurve, right.jawCurve);
  assert.deepEqual(easedRight.cheekEar, right.cheekEar);
  const shorterContact = projectNeckTurn(profile, jawline, project, -16, 1, .6);
  assert.ok(neckTurnX(512, 570, shorterContact) > neckTurnX(512, 570, right));
  assert.equal(neckTurnX(512, 612, shorterContact), neckTurnX(512, 612, right));
  assert.deepEqual(shorterContact.vertical.slice(1), right.vertical.slice(1));
  assert.equal(neckTurnX(518, 549, right), 518);
  assert.ok(right.underJaw[0] < 518);
  assert.equal(projectNeckTurn(profile, jawline, project, 1).cheekEar, null);
  assert.equal(left.cheekEar.shape[2], -1);
  assert.equal(right.cheekEar.shape[2], 1);
  assert.ok(half.cheekEar.shape[3] > 0 && half.cheekEar.shape[3] < left.cheekEar.shape[3]);
  assert.deepEqual(left.jawCurve.frame.slice(0, 2), leftJaw[0]);
  assert.deepEqual(right.jawCurve.frame.slice(0, 2), rightGuide.at(-4));
  assert.ok(left.jawCurve.fit[3] > half.jawCurve.fit[3]);
  for (const turn of [left, right]) {
    const {fit, frame, knots} = turn.jawCurve;
    assert.deepEqual(knots.slice(0, 2), [0, 0]);
    assert.deepEqual(knots.slice(-3, -1), [1, 0]);
    assert.ok(Math.abs(frame[0] + fit[2] * frame[2] - 384) < 1e-9);
    assert.ok(Math.abs(frame[1] + fit[2] * frame[3] - 627) < 1e-9);
    const [t, h] = knots.slice(3, 5);
    const fitted = t * (1 - t) * (fit[0] + fit[1] * t);
    assert.ok(Math.abs(fitted) < Math.abs(h));
  }
  assert.ok(neckTurnX(504, 612, right) > neckTurnX(504, 650, right) + 4);
  assert.equal(neckTurnX(504, 612, left), 504);
  assert.equal(neckTurnX(264, 612, right), 264);
  assert.equal(neckTurnX(504, 500, right), 504);
  assert.equal(neckTurnX(452, 570, right), 452);
  assert.equal(neckTurnX(504, 765, right), 504);

  // Every scanline stays one-to-one even at the largest supported pose.
  for (const yaw of [-24, 24]) {
    for (const contactRise of [.5, 1]) {
      const turn = projectNeckTurn(profile, jawline, project, yaw, 1, contactRise);
      for (let y = 505; y <= 740; y += 5) {
        let previous = neckTurnX(180, y, turn);
        for (let x = 181; x <= 588; x++) {
          const next = neckTurnX(x, y, turn);
          assert.ok(next - previous > .48);
          previous = next;
        }
      }
    }
  }
});
