import {createFrontHairRibbon, deformFrontHairRibbon} from './hair-ribbon.mjs';

const seam = 748;
const tangentSample = 8;
const radians = Math.PI / 180;
const maximumFrameGap = .25;
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
function smoothstep(t) {
  t = clamp(t, 0, 1);
  return t * t * (3 - 2 * t);
}

// The shoulder carries the lock. Soften the extra downward travel of the
// hanging length while keeping the contact slide and the lift from a swing.
export function settleShoulderLockDrop(offset, attachedOffset) {
  return offset - .30 * Math.max(0, offset - attachedOffset);
}

// Keep the upper part of the free lock mobile, then taper to 36% at the
// visible ends. Reach that gain before the transparent edge of the plate.
export function shoulderLockTipGain(drop, freeLength) {
  if (drop <= 0) return 1;
  const t = Math.max(0, Math.min(1, (drop / freeLength - .25) / .65));
  return 1 - .64 * t * t * (3 - 2 * t);
}

function springResponse(rate, dampingRatio) {
  const stiffness = rate ** 2, damping = dampingRatio * rate;
  return {stiffness, damping, frequency: Math.sqrt(stiffness - damping ** 2)};
}
const shoulderResponse = springResponse(23, .86);
const tipResponse = springResponse(14, .73);
const createAxis = () => ({target: 0, lag: 0, velocity: 0});

export function createShoulderLock(lock) {
  const ribbon = createFrontHairRibbon(lock);
  const {reference, descriptor: {columns, rows}} = ribbon;
  const span = lock.contact[1] - seam;
  const freeLength = lock.rect[1] + lock.rect[3] - lock.contact[1];
  const pivot = (lock.contact[0] - lock.rect[0]) / lock.rect[2] * (columns - 1);
  const column = Math.min(columns - 2, Math.floor(pivot));
  ribbon.motionPivot = {column, fraction: pivot - column};
  ribbon.motionRows = Array.from({length: rows}, (_, row) => {
    const y = reference[2 * row * columns + 1];
    const t = clamp((y - seam) / span, 0, 1), settle = smoothstep(t);
    const drop = y - lock.contact[1];
    const drape = 1 + .6 * smoothstep(drop / 115) - .3 * smoothstep((drop - 115) / 190);
    const swing = smoothstep(drop / 126) * (1 - .22 * smoothstep((drop - 155) / 165));
    const tipWeight = swing * smoothstep((drop - 24) / 152);
    const tipGain = shoulderLockTipGain(drop, freeLength);
    const lengthFactor = row ? .5 / (y - reference[2 * (row - 1) * columns + 1]) : 0;
    return {y, settle, bend: span * t * (1 - t) ** 2, drape: settle * drape * tipGain,
      twist: .45 * smoothstep((y - seam) / 60) + .16 * swing, swing,
      shoulderWeight: (swing - tipWeight) * tipGain, tipWeight: tipWeight * tipGain, tipGain,
      lengthFactor, swingX: 0, swingY: 0};
  });
  ribbon.motionPositions = new Float32Array(reference.length);
  ribbon.motionAxis = new Float32Array(rows * 2);
  ribbon.inertia = {time: undefined, yaw: 0, pitch: 0, roll: 0,
    lever: Math.min(185, freeLength),
    shoulder: {x: createAxis(), y: createAxis()}, tip: {x: createAxis(), y: createAxis()}};
  return ribbon;
}

/** Solve the damped spring with a linearly interpolated target, so a turn has
 * the same response on a slower display and an overshoot can decay at rest. */
function spring(axis, target, dt, cos, sin, {damping, stiffness}, limit) {
  const targetSpeed = (target - axis.target) / dt;
  const steadyLag = -2 * damping * targetSpeed / stiffness;
  const offset = axis.lag - steadyLag, speed = axis.velocity - targetSpeed;
  const nextLag = cos * offset + sin * (speed + damping * offset) + steadyLag;
  const nextSpeed = cos * speed - sin * (damping * speed + stiffness * offset) + targetSpeed;
  axis.lag = clamp(nextLag, -limit, limit);
  // At the travel limit keep only velocity relative to the target that
  // brings the spring back inside its range.
  axis.velocity = nextLag <= -limit ? Math.max(nextSpeed, targetSpeed) :
    nextLag >= limit ? Math.min(nextSpeed, targetSpeed) : nextSpeed;
  axis.target = target;
  if (!targetSpeed && Math.abs(axis.lag) < .10 && Math.abs(axis.velocity) < 2) {
    axis.lag = axis.velocity = 0;
  }
}

function followSpring({x, y}, targetX, targetY, dt, reset, response) {
  if (reset) {
    x.target = targetX;
    y.target = targetY;
    x.lag = y.lag = x.velocity = y.velocity = 0;
    return;
  }
  if (targetX === x.target && targetY === y.target && !x.lag && !y.lag && !x.velocity && !y.velocity) return;
  const decay = Math.exp(-response.damping * dt), angle = response.frequency * dt;
  const cos = decay * Math.cos(angle), sin = decay * Math.sin(angle) / response.frequency;
  spring(x, targetX, dt, cos, sin, response, 17);
  spring(y, targetY, dt, cos, sin, response, 6);
}

function followShoulderMotion(state, time, pose) {
  const {yaw = 0, pitch = 0, roll = 0} = pose;
  const x = clamp(-state.lever * (.43 * Math.sin(yaw * radians) + .20 * Math.sin(roll * radians)), -24, 24);
  const y = clamp(-state.lever * .24 * Math.sin(pitch * radians), -7, 7);
  const dt = (time - state.time) / 1000;
  const enabled = Number.isFinite(time) && pose.animateHair !== false;
  const poseCut = Math.abs(yaw - state.yaw) > 9 || Math.abs(pitch - state.pitch) > 6 ||
    Math.abs(roll - state.roll) > 4;
  if (enabled && dt === 0 && !poseCut) return;
  // The analytic step can bridge missed frames. Reset after a pause or a pose cut.
  const reset = !enabled || !(dt > 0 && dt <= maximumFrameGap) || poseCut;
  state.time = enabled ? time : undefined;
  state.yaw = yaw;
  state.pitch = pitch;
  state.roll = roll;
  followSpring(state.shoulder, x, y, dt, reset, shoulderResponse);
  followSpring(state.tip, x, y, dt, reset, tipResponse);
}

function applyFreeMotion(rows, {shoulder, tip}) {
  const shoulderX = shoulder.x.target + shoulder.x.lag, shoulderY = shoulder.y.target + shoulder.y.lag;
  const tipX = tip.x.target + tip.x.lag, tipY = tip.y.target + tip.y.lag;
  let lift = 0;
  for (let i = 1; i < rows.length; i++) {
    const row = rows[i];
    if (!row.swing) continue;
    const previous = rows[i - 1];
    row.swingX = shoulderX * row.shoulderWeight + tipX * row.tipWeight;
    // A bent strand uses part of its length to travel sideways. Let the
    // vertical drop shorten rather than stretching the photograph.
    const dx = row.swingX - previous.swingX;
    lift = Math.min(5, lift + dx * dx * row.lengthFactor);
    row.swingY = shoulderY * row.shoulderWeight + tipY * row.tipWeight - lift;
  }
}

/** Orient each section toward the tangent of the falling lock. Rotating it
 * about the shoulder attachment's column preserves the width of the section. */
function orientSections({motionAxis: axis, motionRows, motionPivot: {column, fraction}, descriptor: {columns}}, next) {
  for (let row = 0; row < motionRows.length; row++) {
    const i = 2 * (row * columns + column);
    axis[2 * row] = next[i] + fraction * (next[i + 2] - next[i]);
    axis[2 * row + 1] = next[i + 1] + fraction * (next[i + 3] - next[i + 1]);
  }
  for (let row = 1; row < motionRows.length; row++) {
    const {twist, swing} = motionRows[row];
    if (!twist) continue;
    const before = 2 * (row - 1), after = 2 * Math.min(row + 1, motionRows.length - 1);
    const first = 2 * row * columns, last = first + 2 * (columns - 1);
    const desired = Math.atan2(axis[before] - axis[after], axis[after + 1] - axis[before + 1]);
    const current = Math.atan2(next[last + 1] - next[first + 1], next[last] - next[first]);
    const limit = .095 + .025 * swing;
    const angle = clamp((desired - current) * twist, -limit, limit);
    if (!angle) continue;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    const x = axis[2 * row], y = axis[2 * row + 1];
    for (let i = first; i <= last; i += 2) {
      const dx = next[i] - x, dy = next[i + 1] - y;
      next[i] = x + cos * dx - sin * dy;
      next[i + 1] = y + sin * dx + cos * dy;
    }
  }
}

/** Continue the posed hair's tangent across the join. The shoulder carries
 * the lock's weight while allowing it to slide and the free length to drape. */
export function deformShoulderLock(ribbon, contact, projectHair, projectShoulder, time, pose = {}) {
  const {reference, positions, indices, motionPositions: next, motionRows, descriptor: {columns}} = ribbon;
  const shoulder = projectShoulder(contact);
  const shoulderX = shoulder[0] - contact[0], shoulderY = shoulder[1] - contact[1];
  followShoulderMotion(ribbon.inertia, time, pose);
  applyFreeMotion(motionRows, ribbon.inertia);
  for (let col = 0; col < columns; col++) {
    const x = reference[2 * col];
    const headX = clamp(x, 0, 768);
    const anchor = projectHair([headX / 768, seam / 768], 'front');
    const above = projectHair([headX / 768, (seam - tangentSample) / 768], 'front');
    const rootX = anchor[0] * 768 - headX, rootY = anchor[1] * 768 - seam;
    // The chart may become steep at the outer edge of a turn. Bound the
    // continuation and favour lateral slip so the lock stays on the shoulder.
    const tangentX = clamp((anchor[0] - above[0]) * 768 / tangentSample, -.35, .35);
    const tangentY = clamp((anchor[1] - above[1]) * 768 / tangentSample - 1, -.28, .28);
    const slideX = clamp((rootX - shoulderX) * .30, -18, 18);
    const slideY = clamp((rootY - shoulderY) * .16, -7, 7);
    for (let row = 0; row < motionRows.length; row++) {
      const i = 2 * (row * columns + col);
      const {y, settle, bend, drape, swingX, swingY, tipGain} = motionRows[row];
      if (y <= seam) {
        const head = y === seam ? anchor : projectHair([headX / 768, y / 768], 'front');
        next[i] = x + (head[0] * 768 - headX);
        next[i + 1] = head[1] * 768;
      } else {
        next[i] = x + rootX * (1 - settle) + tangentX * bend + shoulderX * settle + slideX * drape + swingX;
        const vertical = settleShoulderLockDrop(slideY * drape + swingY, slideY * settle * tipGain);
        next[i + 1] = y + rootY * (1 - settle) + tangentY * bend + shoulderY * settle + vertical;
      }
    }
  }
  orientSections(ribbon, next);
  let changed = false, left = Infinity, right = -Infinity;
  for (let i = 0; i < next.length; i += 2) {
    changed ||= next[i] !== positions[i] || next[i + 1] !== positions[i + 1];
    left = Math.min(left, next[i]);
    right = Math.max(right, next[i]);
  }
  ribbon.changed = changed;
  if (!changed && ribbon.minimumArea) return positions;
  let minimum = Infinity;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
    const area = (next[b] - next[a]) * (next[c + 1] - next[a + 1]) - (next[c] - next[a]) * (next[b + 1] - next[a + 1]);
    minimum = Math.min(minimum, area);
  }
  // Keep a valid mesh for custom projections outside the normal pose envelope.
  if (!(minimum > .01)) return deformFrontHairRibbon(ribbon, contact, projectHair, projectShoulder);
  positions.set(next);
  Object.assign(ribbon, {left, right, minimumArea: minimum});
  return positions;
}
