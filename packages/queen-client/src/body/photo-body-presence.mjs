const rest = [0, 0, 0, 0, 0];
// Each row gives the duration and target for shoulder sweep, elbow
// flexion, forearm roll, wrist flexion, and shoulder lift, in that order.
const movements = {
  neutral: {breath: 5.6, arms: [
    [[1.65, .43, -.42, .54, .22, .27], [2.15, -.23, .25, -.22, -.16, -.14],
      [1.9, .21, .13, .35, -.10, .19]],
    [[1.45, .35, .48, -.49, -.26, -.08], [2.05, .09, -.20, .32, .16, .26],
      [1.45, -.18, .21, -.24, -.10, .10]],
  ]},
  open: {breath: 6.1, arms: [
    [[1.75, -.38, .49, -.43, .28, .24], [1.85, .33, -.33, .47, -.16, -.12],
      [2.05, -.18, .16, -.28, .07, .13]],
    [[1.7, .49, -.35, .42, -.25, .20], [2.1, -.14, .30, -.31, .18, -.05],
      [1.8, .29, .18, .30, -.17, .22]],
  ]},
  thigh: {breath: 5.3, arms: [
    [[1.85, -.41, .26, .13, 0, .62], [2.3, .23, -.23, -.18, 0, -.39],
      [2.1, -.21, .21, .12, 0, .31]],
    [[1.62, .53, -.42, .57, .29, -.10], [2.2, -.23, .35, -.32, -.19, .20],
      [1.65, .28, -.15, .25, .14, .08]],
  ]},
  hip: {breath: 6, arms: [
    [[1.85, .52, -.29, -.19, 0, .43], [1.95, -.36, .33, .22, 0, -.48],
      [2.4, .27, -.17, -.13, 0, .24]],
    [[1.5, .39, .49, -.51, -.28, .20], [2.3, -.27, -.37, .53, .20, -.19],
      [2.05, .23, .29, -.25, -.12, .18]],
  ]},
  table: {breath: 5.8, arms: [
    [[1.82, .48, -.18, 0, 0, .63], [2.35, -.40, .15, 0, 0, -.57],
      [1.85, .25, -.13, 0, 0, .37]],
    [[1.75, -.38, .17, 0, 0, -.35], [1.9, .37, -.15, 0, 0, .60],
      [2.3, -.22, .09, 0, 0, -.28]],
  ]},
  chair: {breath: 6.6, arms: [
    [[1.65, .39, -.13, 0, 0, .44], [2.3, -.37, .18, 0, 0, -.54],
      [2.55, .32, -.11, 0, 0, .36]],
    [[2.25, -.45, .17, 0, 0, -.57], [2.05, .38, -.16, 0, 0, .51],
      [2.25, -.24, .13, 0, 0, -.32]],
  ]},
};

const supportedArms = {thigh: [true, false], hip: [true, false], table: [true, true], chair: [true, true]};
const freeOnset = [[0, .11, .24, .36, -.08], [.03, .17, .28, .40, -.06]];
const supportedOnset = [[.02, .23, .27, .36, -.13], [.05, .27, .29, .40, -.10]];
const response = [.055, -.05, -.075, -.09, .09];
const easing = value => {
  const t = Math.min(1, Math.max(0, value));
  return t*t*t * (10 + t * (-15 + 6*t));
};

function random(seed, index, channel) {
  let bits = seed ^ Math.imul(index + 1, 0x9e3779b1) ^ Math.imul(channel + 1, 0x85ebca77);
  bits = Math.imul(bits ^ (bits >>> 16), 0x7feb352d);
  bits = Math.imul(bits ^ (bits >>> 15), 0x846ca68b);
  return ((bits ^ (bits >>> 16)) >>> 0) / 2 ** 32;
}

function shuffle(seed, batch, side) {
  const order = [0, 1, 2, 3];
  for (let i = order.length - 1; i > 0; i--) {
    const pick = Math.floor(random(seed, batch, 4 * side + i) * (i + 1));
    [order[i], order[pick]] = [order[pick], order[i]];
  }
  return order;
}

function armTarget(motions, seed, index, side) {
  const batch = Math.floor(index / 4);
  const slot = index % 4;
  const order = shuffle(seed, batch, side);
  if (slot < 2) {
    const previous = batch > 0 ? shuffle(seed, batch - 1, side).at(-1) : motions.length;
    if (order[0] === previous) [order[0], order[1]] = [order[1], order[0]];
  }
  const choice = order[slot];
  const tempo = .87 + .28 * random(seed, index, 21 + side);
  if (choice === motions.length) return {duration: 1.75 * tempo, values: rest};
  const [duration, ...target] = motions[choice];
  const neighbour = (choice + 1 + Math.floor(2 * random(seed, index, 39 + side))) % motions.length;
  const blend = .18 * random(seed, index, 41 + side);
  const scale = .76 + .24 * random(seed, index, 19 + side);
  // Vary the shape using another gesture for the same arm and support.
  const values = target.map((value, channel) => scale * (value + blend * (motions[neighbour][channel + 1] - value)));
  return {duration: duration * tempo, values};
}

function armAt(motions, time, onset, seed, side, leads) {
  const first = (leads ? .42 : 1.82) + .66 * random(seed, 0, 25 + side);
  const interval = (side === 0 ? 4.95 : 5.29) + .60 * random(seed, 0, 27 + side);
  const index = Math.floor((time - first) / interval);
  if (index < 0) return rest;
  // The event is indexed by time so pausing or seeking never changes the sequence.
  const elapsed = time - first - index * interval - .20 - 1.22 * random(seed, index, 29 + side);
  const target = armTarget(motions, seed, index, side);
  const previous = index > 0 ? armTarget(motions, seed, index - 1, side).values : rest;
  return target.values.map((value, channel) => {
    const fraction = Math.min(1, Math.max(0, (elapsed - onset[channel]) / target.duration));
    const middle = 4 * fraction * (1 - fraction);
    const progress = easing(fraction) + response[channel] * middle ** 3;
    return previous[channel] + progress * (value - previous[channel]);
  });
}

function weightTransfer([left, right]) {
  return .48 * (right[0] - left[0]) + .19 * (right[4] - left[4]);
}

function breathingAt(time, period, seed) {
  const start = index => index === 0 ? 0 : period * (index + .32 * (random(seed, index, 32) - .5));
  let index = Math.floor(time / period);
  if (time < start(index)) index--;
  else if (time >= start(index + 1)) index++;
  const phase = (time - start(index)) / (start(index + 1) - start(index));
  const inhale = .37 + .10 * random(seed, index, 33);
  const wave = phase <= inhale ? .5 - .5 * Math.cos(Math.PI * phase / inhale)
    : .5 + .5 * Math.cos(Math.PI * (phase - inhale) / (1 - inhale));
  return wave * (.60 + .19 * random(seed, index, 34));
}

function blinkAt(time, seed) {
  const index = Math.floor(time / 5.8);
  const start = index * 5.8 + 1.15 + 3.9 * random(seed, index, 35);
  const duration = .14 + .065 * random(seed, index, 36);
  const fraction = (time - start) / duration;
  return fraction >= 0 && fraction < 1 ? Math.sin(Math.PI * fraction) ** 2 : 0;
}

/** @param {number} seconds
 *  @returns {import('../photo-body.js').QueensPhotoBodyPresence}
 */
export function samplePhotoBodyPresence(seconds, posture = 'neutral', maximum = false, seed = 0, sharedBreath) {
  const sequence = movements[posture] ?? movements.neutral;
  const time = Math.max(0, seconds);
  const breath = sharedBreath ?? breathingAt(time, sequence.breath, seed);
  const support = supportedArms[posture] ?? [false, false];
  const firstSide = Math.floor(2 * random(seed, 0, 37));
  const at = seconds => sequence.arms.map((track, side) =>
    armAt(track, seconds, (support[side] ? supportedOnset : freeOnset)[side], seed, side, side === firstSide));
  const [a, b] = at(time);
  // The ribcage anticipates the gesture, then takes a little longer to settle.
  const lead = at(time + .19);
  const [rootA, rootB] = lead;
  const balance = .84 * weightTransfer(lead) + .16 * weightTransfer(at(time - .26));
  const settle = .40 * (rootA[4] + rootB[4]) + .18 * (rootA[1] + rootB[1]);
  const trunk = [balance * (maximum ? 63 : 44),
    -(maximum ? 16 : 11) * breath - (maximum ? 17 : 11) * settle,
    (maximum ? .064 : .044) * balance];
  const elbow = maximum ? 1.85 : 1.4;
  const sweep = maximum ? 1.75 : 1.4;
  const lift = maximum ? 1.48 : 1.25;
  const elbowDrift = [a, b].map(([shoulder, flex, , , raise]) =>
    (maximum ? 1.45 : 1) * (.57 * flex + .30 * shoulder + .21 * raise));
  const wrists = [a, b].map((arm, side) => support[side] ? arm[3] : arm[3] + .07 * arm[2] - .045 * arm[1]);
  const attention = .13 * Math.sin(time * .71) * Math.sin(time * .37);
  return {
    shoulders: [sweep * a[0], sweep * b[0]], left: elbow * a[1], right: elbow * b[1],
    rolls: [a[2], b[2]], wrists, elbowDrift, trunk,
    lifts: [lift * a[4] + .09 * breath, lift * b[4] + .065 * breath], breath, balance,
    blink: blinkAt(time, seed),
    look: [.27 * balance, 4.6 * balance + attention, -.68 * breath + .45 * (b[4] - a[4])],
  };
}
