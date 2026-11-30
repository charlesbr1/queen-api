import assert from 'node:assert/strict';
import test from 'node:test';
import {bindJewelHaircut, decodePortraitJewels} from '../src/appearance/portrait-jewels.mjs';
import {earringOrientation} from '../src/appearance/jewel-layer.mjs';

test('necklace occlusion and hidden ears are bound to the delivered haircut', () => {
  const oldHair = 'a'.repeat(64), partSha256 = 'b'.repeat(64);
  const part = 'side-braid', neckForeground = [[490, 640, 610, 640, 610, 767, 490, 767]];
  const neckBareForeground = [[475, 640, 610, 640, 610, 767, 475, 767]];
  const data = {
    schema: 'queen.appearance.jewels', version: 3,
    items: [{id: 'stud', name: 'Stud', shape: 'stud', diameter: 8, metal: ['#333333', '#777777', '#bbbbbb']}],
    signatureNecklaces: {},
    mounts: {
      queen: {baseSha256: 'c'.repeat(64), ears: [null, null], neck: [220, 690, 540, 690, 60],
        neckGarments: {shirt: [0, 0, 24, 4]},
        hair: {origine: {partSha256: 'd'.repeat(64), neckForeground: []}, legacy: {sha256: oldHair},
          [part]: {partSha256, neckForeground, neckBareForeground}}},
    },
  };
  const {mounts} = decodePortraitJewels(new TextEncoder().encode(JSON.stringify(data)));
  const placement = mounts.get('queen');
  const cut = {id: part, hair: {sha256: partSha256}};
  const bound = bindJewelHaircut(placement, cut);
  assert.equal(bound.jewelHair, part);
  assert.deepEqual(placement.ears[bound.jewelHair], [null, null]);
  assert.deepEqual(placement.neck.foreground[bound.jewelHair], [[[490, 640], [610, 640], [610, 767], [490, 767]]]);
  assert.deepEqual(placement.neck.bareForeground[bound.jewelHair], [[[475, 640], [610, 640], [610, 767], [475, 767]]]);
  assert.deepEqual(placement.neck.foreground.origine, []);
  assert.equal(placement.neck.bareForeground.origine, undefined);
  assert.equal(placement.neck.foreground.legacy, undefined);
  assert.deepEqual(placement.neck.garments.shirt, [0, 0, 24, 4]);
  assert.equal(placement.hairSha256.get('legacy'), oldHair);
  assert.equal(bindJewelHaircut(placement, {...bound, hair: {sha256: oldHair}}).jewelHair, undefined);
  const original = {id: 'origine', jewelHair: 'native', hair: {sha256: 'd'.repeat(64)}};
  assert.equal(bindJewelHaircut(placement, original).jewelHair, 'origine');
  assert.equal(bindJewelHaircut(placement, {...original, hair: {sha256: oldHair}}).jewelHair, undefined);
  assert.equal(bindJewelHaircut(placement, {...original, id: 'unlisted'}).jewelHair, undefined);
  assert.equal(bindJewelHaircut(placement, {id: 'legacy', hair: {sha256: oldHair}}).jewelHair, 'legacy');
});

test('earrings pivot toward vertical according to how they are attached', () => {
  const mount = {angle: -32};
  for (const sign of [-1, 1]) {
    const pose = {yaw: 9, roll: sign * 6, pitch: sign * 9};
    const [pendant, hoop, stud] = ['drop', 'hoop', 'stud']
      .map(shape => earringOrientation({shape}, mount, pose));
    assert.equal(stud.roll, pose.roll);
    assert.equal(stud.pitch, pose.pitch);
    for (const axis of ['roll', 'pitch']) {
      assert.ok(sign * pendant[axis] >= 0 && Math.abs(pendant[axis]) < Math.abs(hoop[axis]));
      assert.ok(Math.abs(hoop[axis]) < Math.abs(stud[axis]));
    }
    assert.equal(pendant.yaw, earringOrientation({shape: 'drop'}, mount, {yaw: pose.yaw}).yaw);
  }
});

test('a traced foreground fibre is attached to its own calibrated ear', () => {
  const trace = [209, 452, 212, 451, 205, 477, 203, 476];
  const cut = {
    partSha256: 'b'.repeat(64),
    ears: [[210, 460, -32, [-7,-8, 6,-8, 0,6], [-9,-11, 5,-11, -4,12]], null],
    earStrands: [[trace], null],
  };
  const pack = {
    schema: 'queen.appearance.jewels', version: 3,
    items: [{id: 'stud', name: 'Stud', shape: 'stud', diameter: 8, metal: ['#333333', '#777777', '#bbbbbb']}],
    signatureNecklaces: {},
    mounts: {queen: {baseSha256: 'a'.repeat(64), ears: [null, null], hair: {braid: cut}}},
  };
  const decode = () => decodePortraitJewels(new TextEncoder().encode(JSON.stringify(pack)));
  assert.deepEqual(decode().mounts.get('queen').ears.braid[0].strands,
    [[[209, 452], [212, 451], [205, 477], [203, 476]]]);
  cut.earStrands = [null, [trace]];
  assert.throws(decode, /Invalid .jewel earring strands/);
});

test('a haircut can fade a covered earring independently of the other ear', () => {
  const cut = {partSha256: 'b'.repeat(64),
    ears: [[214, 453, -32, [-12, -24, 7, -27, 4, 10]], null],
    earFarSideFade: [[5, 8], null], earCheek: [[12, -24, 60, -24, 60, 65, 24, 65], null]};
  const pack = {
    schema: 'queen.appearance.jewels', version: 3,
    items: [{id: 'stud', name: 'Stud', shape: 'stud', diameter: 8, metal: ['#333333', '#777777', '#bbbbbb']}],
    signatureNecklaces: {},
    mounts: {queen: {baseSha256: 'a'.repeat(64), ears: [null, null], hair: {wave: cut}}},
  };
  const decode = () => decodePortraitJewels(new TextEncoder().encode(JSON.stringify(pack)));
  const [left, right] = decode().mounts.get('queen').ears.wave;
  assert.deepEqual(left.farSideFade, [5, 8]);
  assert.deepEqual(left.cheek, [[226, 429], [274, 429], [274, 518], [238, 518]]);
  assert.equal(right, null);
  cut.earFarSideFade = [[8, 5], null];
  assert.throws(decode, /Invalid .queen ear/);
  cut.earFarSideFade = [null, [5, 8]];
  assert.throws(decode, /Missing .jewel ear/);
  delete cut.earFarSideFade;
  cut.earCheek.reverse();
  assert.throws(decode, /Missing .jewel ear for cheek mask/);
});

test('hair jewels and brooches require a compatible haircut or garment mount', () => {
  const metal = ['#333333', '#777777', '#bbbbbb'];
  const hair = {id: 'comb', owner: 'queen', name: 'Comb', slot: 'hair', ornament: 'comb',
    size: [41, 16], metal, hairLayer: 'rear', anchors: {bun: [548, 579, -65]}};
  const brooch = {id: 'needle', owner: 'queen', name: 'Pin', slot: 'brooch', ornament: 'needle',
    size: [43, 18], metal, anchors: {shirt: [480, 860, -20]}};
  const pack = {schema: 'queen.appearance.jewels', version: 3,
    items: [{id: 'stud', name: 'Stud', shape: 'stud', diameter: 8, metal}],
    signatureNecklaces: {}, mounts: {queen: {baseSha256: 'a'.repeat(64),
      ears: [null, null], hair: {bun: {partSha256: 'b'.repeat(64)}}}}};
  const decode = accessories => decodePortraitJewels(new TextEncoder().encode(JSON.stringify({...pack, accessories})));
  assert.equal(decode(undefined).accessories.size, 0);
  const result = decode([hair, brooch]);
  assert.deepEqual(result.accessories.get('comb'), hair);
  assert.deepEqual(result.accessories.get('needle'), brooch);
  assert.deepEqual([...result.items.keys()], ['stud']);
  assert.throws(() => decode([{...hair, anchors: {unknown: [548, 579, -65]}}]), /accessory anchor/);
  assert.throws(() => decode([{...brooch, anchors: {bare: [480, 860, -20]}}]), /accessory anchor/);
  assert.throws(() => decode([{...brooch, hairLayer: 'rear'}]), /accessory hair layer/);
  assert.throws(() => decode([hair, {...brooch, id: hair.id}]), /accessory/);
});
