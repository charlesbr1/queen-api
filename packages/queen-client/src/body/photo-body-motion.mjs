import {photoBodyVertexShader} from './photo-body-vertex-shader.mjs';

const clamp = (n, low, high) => Math.max(low, Math.min(high, n));
const smooth = (a, b, x) => {
  if (a === b) return Number(x >= b);
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const radians = degrees => degrees * Math.PI / 180;
export const cameraFor = profile => profile.projection ?? {distance: 6200, center: [profile.center, profile.size[1] / 2]};
const weightStride = 13;

// The free skin above a seated elbow can move as pressure changes. The
// windows end before the forearm contact, table edge or chair upholstery.
const seatedElbow = {
  table: {rise: [-166, -55], fall: [-13, 36], inside: [29, 117], gain: 1.75},
  chair: {rise: [-175, -62], fall: [-1, 81], inside: [16, 55], gain: 2.2},
};
// Jersey edges in the registered chair photograph, in body chart pixels.
const chairTorso = [
  [480, 322, 866], [560, 338, 853], [640, 359, 835], [730, 369, 818],
  [810, 361, 829], [900, 331, 864], [990, 296, 898], [1045, 281, 913],
];
// Hands close to a leg keep their clearance when the upper body leans inward.
const inwardLimit = {neutral: [1, 1], hip: [0, .91], open: [1, .95], thigh: [0, .44]};

function at(rows, y, column = 1) {
  let i = 1;
  while (i < rows.length - 1 && y > rows[i][0]) i++;
  const a = rows[i - 1], b = rows[i];
  const [ay, ax] = [a[0], a[column]], [by, bx] = [b[0], b[column]];
  return ax + (bx - ax) * clamp((y - ay) / (by - ay), 0, 1);
}

function mobility(profile, x, y) {
  const contact = profile.contact;
  if (!contact) return 1;
  const [top, bottom] = contact.fixedBelow ?? [Infinity, Infinity];
  let free = y < top ? 1 : 1 - smooth(top, bottom, y);
  for (const [cx, cy, rx, ry] of contact.pins ?? []) {
    const radius = Math.hypot((x - cx) / rx, (y - cy) / ry);
    free *= smooth(1, 1.85, radius);
  }
  return free;
}

function shoulderLiftRig(center, shoulder, direction, collarY = 104) {
  // The clavicle starts beside the neck opening. Its outer end sits above
  // the arm joint, so lifting it carries the whole shoulder cap upward.
  const collarX = center + 174 * direction;
  const reach = Math.max(110, direction * (shoulder[0] - collarX));
  const angle = -direction * Math.atan2(29, reach);
  const cosineOffset = Math.cos(angle) - 1;
  const sine = Math.sin(angle);
  const across = shoulder[0] - collarX;
  const down = shoulder[1] - 88 - collarY;
  return {collarX, collarY, reach, cosineOffset, sine,
    capX: cosineOffset * across - sine * down, capY: sine * across + cosineOffset * down};
}

export function createPhotoBodyMesh(profile, additionalMobility) {
  const {size, center, arms} = profile;
  const step = profile.gridStep ?? 12;
  const [width, height] = size, columns = Math.ceil(width / step), rows = Math.ceil(height / step);
  const count = (columns + 1) * (rows + 1);
  if (!(Number.isFinite(step) && step > 0 && width > 0 && height > 0 && count < 65536 && arms.length === 2)) {
    throw Error('Unsupported body chart');
  }
  const {distance, center: [cx, cy]} = cameraFor(profile);
  const vertices = new Float32Array(count * 2), weights = new Float32Array(count * weightStride);
  const surface = new Float32Array(count * 3), joints = new Float32Array(count * 3);
  const coordinates = new Float32Array(count * 2), indices = new Uint16Array(columns * rows * 6);
  const posture = profile.id ?? 'neutral';
  const window = seatedElbow[posture];
  const isChair = posture === 'chair';
  const chairTop = isChair ? profile.contact?.fixedBelow?.[0] : undefined;
  const trunkCarry = y => 1 - smooth(185, isChair ? 1195 : 1020, y);
  const liftRigs = arms.map(({shoulder}, side) => shoulderLiftRig(center, shoulder, side === 0 ? -1 : 1, profile.collarY));
  const shoulderHeight = (arms[0].shoulder[1] + arms[1].shoulder[1]) / 2;
  const shoulderSpan = (arms[1].shoulder[0] - arms[0].shoulder[0]) / 2;
  for (let row = 0; row <= rows; row++) {
    const v = row / rows, y = v * height;
    const left = at(arms[0].boundary, y), right = at(arms[1].boundary, y);
    // The standing fingers taper into a wider gap near the bottom of the chart.
    const handBlend = posture === 'neutral' ? 20 * smooth(1460, 1570, y) : 0;
    const shoulder = smooth(130, 510, y);
    const shoulderRise = smooth(64, 135, y);
    const upperTorso = 1 - smooth(310, 600, y);
    const chestFollow = smooth(shoulderHeight - 120, shoulderHeight + 52, y)
      * (1 - smooth(shoulderHeight + 136, shoulderHeight + 385, y));
    const ribs = smooth(130, 335, y) * (1 - smooth(640, 1060, y));
    const sections = arms.map(arm => arm.sections && [at(arm.sections, y), at(arm.sections, y, 2)]);
    const visibility = arms.map(arm => arm.end ? 1 - smooth(arm.end + 10, arm.end + 90, y) : 1);
    const liftFollow = arms.map(({elbow, wrist}) => 1 - .42 * smooth(elbow[1] - 75, wrist[1], y));
    const sideFollow = arms.map(({shoulder, elbow}) =>
      1 - smooth(shoulder[1] + 65, Math.min(shoulder[1] + 300, elbow[1] - 45), y));
    const abdomenFollow = isChair ? .14 * smooth(520, 695, y) * (1 - smooth(825, 1030, y)) : 0;
    const trunkRow = trunkCarry(y) + abdomenFollow;
    const torsoInSeat = y >= chairTop && y < 1045;
    const torsoLeft = torsoInSeat ? at(chairTorso, y) : 0;
    const torsoRight = torsoInSeat ? at(chairTorso, y, 2) : 0;
    const pelvisFalloff = torsoInSeat ? 1 - smooth(795, 1045, y) : 0;
    for (let col = 0; col <= columns; col++) {
      const u = col / columns, x = u * width, i = row * (columns + 1) + col;
      const outsideLeft = 1 - smooth(left - 22 - handBlend, left + 26 + handBlend, x);
      const outsideRight = smooth(right - 26 - handBlend, right + 22 + handBlend, x);
      const l = shoulder * visibility[0] * outsideLeft;
      const r = shoulder * visibility[1] * outsideRight;
      const armWeight = Math.max(l, r);
      const side = l > r ? 0 : 1;
      const arm = arms[side];
      const free = mobility(profile, x, y);
      const mobilityScale = additionalMobility?.(x, y) ?? 1;
      // Continue the movement through the waist inside the jersey. Taper it
      // before the upholstery on either side and before the seated pelvis.
      const torso = torsoInSeat ? pelvisFalloff * smooth(torsoLeft + 13, torsoLeft + 92, x)
        * (1 - smooth(torsoRight - 92, torsoRight - 13, x)) : 0;
      const bodyMobility = (free + (1 - free) * torso) * mobilityScale;
      const elbowY = arm.elbow[1];
      const armElbow = free * smooth(arm.shoulder[1] + 65, elbowY, y) * (1 - smooth(elbowY, arm.wrist[1], y));
      let elbowWeight = armElbow;
      if (window && armWeight) {
        const dy = y - elbowY;
        const inside = (x - arm.elbow[0]) * (side === 0 ? 1 : -1);
        const local = smooth(...window.rise, dy) * (1 - smooth(...window.fall, dy)) * (1 - smooth(...window.inside, inside));
        elbowWeight = Math.max(armElbow, local * window.gain);
      }
      const carry = trunkRow + armWeight * (Math.max(trunkRow, trunkCarry(arm.shoulder[1])) - trunkRow);
      const cross = x + armWeight * (arm.shoulder[0] - x) - center;
      const limit = inwardLimit[posture]?.[side] ?? .22;
      const closeToTrunk = posture === 'hip' && side === 1;
      const inward = limit * armWeight * carry * (closeToTrunk
        ? smooth(arm.shoulder[1] + 90, elbowY + 5, y)
        : smooth(elbowY - 45, arm.wrist[1], y));
      const liftSide = x < center ? 0 : 1;
      const liftRig = liftRigs[liftSide];
      const fromCollar = x - liftRig.collarX;
      const down = y - liftRig.collarY;
      const outward = liftSide === 0 ? -fromCollar : fromCollar;
      const cap = smooth(.42 * liftRig.reach, .90 * liftRig.reach, outward);
      const collar = upperTorso * smooth(-8, 75, outward);
      const sleeve = (liftSide === 0 ? outsideLeft : outsideRight) * liftFollow[liftSide];
      const liftWeight = shoulderRise * visibility[liftSide] * Math.max(collar, sleeve);
      const clavicleX = liftRig.cosineOffset * fromCollar - liftRig.sine * down;
      const clavicleY = liftRig.sine * fromCollar + liftRig.cosineOffset * down;
      // Let the sleeve follow the clavicle while limiting sideways pull on the jersey.
      const lateralFollow = 1 - .76 * chestFollow * (1 - cap);
      const liftX = liftWeight * sideFollow[liftSide] * lateralFollow * (clavicleX + cap * (liftRig.capX - clavicleX));
      const fromSternum = Math.abs(x - center);
      // Carry the chest under the collar, with a broad plateau through the
      // sternum and a taper where it meets the sleeve and lower ribs.
      const chest = 14 * chestFollow * (.82 + .18 * smooth(0, .48 * shoulderSpan, fromSternum))
        * (1 - smooth(.64 * shoulderSpan, .94 * shoulderSpan, fromSternum));
      const liftY = liftWeight * (clavicleY + cap * (liftRig.capY - clavicleY));
      vertices.set([x, y], 2 * i);
      coordinates.set([u, v], 2 * i);
      weights.set([l, r, (x - center) * ribs * .010 * (1 - armWeight), -2.2 * ribs * (1 - armWeight),
        armWeight + (1 - armWeight) * ribs, bodyMobility,
        liftX, liftY, carry,
        carry * smooth(75, 210, y) * cross, armWeight * elbowWeight * mobilityScale, inward, chest], weightStride * i);
      if (armWeight > 0) {
        const section = sections[side];
        const [elbowX, elbow] = arm.elbow, [wristX, wrist] = arm.wrist;
        const slope = clamp((wristX - elbowX) / (wrist - elbow), -.58, .58);
        const fromElbow = y - elbow + slope * (x - elbowX);
        const fromWrist = y - wrist + slope * (x - wristX);
        // Reconstruct only the visible, shallow surface. Its rest projection
        // is exactly the photograph, including the original hand silhouette.
        const radius = section?.[1] ?? 0;
        const across = radius ? clamp((x - section[0]) / radius, -1, 1) : 1;
        const depth = .68 * radius * Math.sqrt(1 - across * across) * (1 - smooth(-100, 28, fromWrist));
        const scale = 1 - depth / distance;
        surface.set([cx + (x - cx) * scale, cy + (y - cy) * scale, depth], 3 * i);
        joints.set([smooth(-65, 68, fromElbow), smooth(55, wrist - elbow + 20, fromElbow),
          smooth(-30, 42, fromWrist)], 3 * i);
      }
      if (row < rows && col < columns) {
        const down = i + columns + 1;
        indices.set([i, i + 1, down, i + 1, down + 1, down], 6 * (row * columns + col));
      }
    }
  }
  return {vertices, coordinates, weights, surface, joints, indices, columns, rows};
}

function rotationAt([px, py], [x, y, z], degrees) {
  const angle = radians(degrees);
  const c = Math.cos(angle), s = Math.sin(angle), d = 1 - c;
  const a = c + x*x*d, b = x*y*d - z*s, e = x*z*d + y*s;
  const f = y*x*d + z*s, g = c + y*y*d, h = y*z*d - x*s;
  const j = z*x*d - y*s, k = z*y*d + x*s, l = c + z*z*d;
  return [a, b, e, px - a*px - b*py,
    f, g, h, py - f*px - g*py,
    j, k, l, -j*px - k*py];
}

function composeRotations(after, before) {
  const result = new Array(12);
  for (let row = 0; row < 12; row += 4) {
    for (let column = 0; column < 4; column++) {
      result[row + column] = after[row] * before[column] + after[row + 1] * before[column + 4]
        + after[row + 2] * before[column + 8];
    }
    result[row + 3] += after[row + 3];
  }
  return result;
}

function armTransforms(arm, side, elbow, shoulder, wrist, roll, maxDegrees) {
  const dx = arm.wrist[0] - arm.elbow[0], dy = arm.wrist[1] - arm.elbow[1];
  const length = Math.hypot(dx, dy);
  const shaft = [dx / length, dy / length, 0];
  const across = [shaft[1], -shaft[0], 0];
  const wristTilt = radians(22);
  const wristAxis = [across[0] * Math.cos(wristTilt), across[1] * Math.cos(wristTilt), side * Math.sin(wristTilt)];
  // Inward travel is shorter because the resting hand is close to the thigh.
  const sweep = shoulder * (shoulder >= 0 ? 1.12 : .39);
  const shoulderSweep = rotationAt(arm.shoulder, [0, 0, 1], side * (sweep + .13 * elbow));
  const shoulderDepth = rotationAt(arm.shoulder, [1, 0, 0], .32 * shoulder);
  return {
    wrist: rotationAt(arm.wrist, wristAxis, 3.1 * wrist),
    roll: rotationAt(arm.elbow, shaft, side * roll),
    elbow: rotationAt(arm.elbow, across, maxDegrees * elbow),
    shoulder: composeRotations(shoulderSweep, shoulderDepth),
  };
}

function applyRotation(point, matrix, weight = 1) {
  const [x, y, z] = point;
  point[0] += weight * (matrix[0]*x + matrix[1]*y + matrix[2]*z + matrix[3] - x);
  point[1] += weight * (matrix[4]*x + matrix[5]*y + matrix[6]*z + matrix[7] - y);
  point[2] += weight * (matrix[8]*x + matrix[9]*y + matrix[10]*z + matrix[11] - z);
}

function rotateArm(point, arm, elbow = 1, roll = 1, wrist = 1) {
  applyRotation(point, arm.wrist, wrist);
  applyRotation(point, arm.roll, roll);
  applyRotation(point, arm.elbow, elbow);
  applyRotation(point, arm.shoulder);
}

function handProjection(wrist, arm, {distance, center: [cx, cy]}) {
  const [x, y] = wrist;
  const anchor = [x, y, 0], right = [x + 1, y, 0], down = [x, y + 1, 0];
  rotateArm(anchor, arm);
  rotateArm(right, arm);
  rotateArm(down, arm);
  const scale = distance / (distance - anchor[2]);
  // The wrist travels in perspective. Project the rigid hand around it at
  // the scale of the reference photo, allowing angular foreshortening only.
  return {
    wrist, x: cx + (anchor[0] - cx) * scale, y: cy + (anchor[1] - cy) * scale,
    xx: right[0] - anchor[0], xy: down[0] - anchor[0],
    yx: right[1] - anchor[1], yy: down[1] - anchor[1],
  };
}

export function prepareBodyMotion(profile, {left = 0, right = 0, shoulders = [0, 0], wrists = [0, 0],
  rolls, lifts = [0, 0], elbowDrift = [0, 0], trunk = [0, 0, 0], breath = 0, balance = 0,
  neck = [0, 0, 0], anchorNeck = false, followArmWithChest = true} = {}) {
  const controls = [left, right];
  const camera = cameraFor(profile);
  const arms = profile.arms.map((arm, side) => {
    const gain = profile.armGain?.[side] ?? 1;
    const elbow = gain * clamp(controls[side], -1, 1), shoulder = gain * clamp(shoulders[side], -1, 1);
    const wrist = gain * clamp(wrists[side], -1, 1);
    const roll = rolls ? gain * 7 * clamp(rolls[side], -1, 1) : 4.1 * wrist;
    if (!(elbow || shoulder || wrist || roll)) return null;
    const transforms = armTransforms(arm, side === 0 ? 1 : -1, elbow, shoulder, wrist, roll, profile.maxDegrees);
    return {...transforms, hand: handProjection(arm.wrist, transforms, camera)};
  });
  const amount = clamp(breath, 0, 1);
  const sway = 3.8 * clamp(balance, -1, 1);
  const lift = lifts.map((value, side) => (value > 0 ? 1 : .39) * clamp(value, -1, 1) * (profile.armGain?.[side] ?? 1));
  const elbowOffset = elbowDrift.map((value, side) => 37 * clamp(value, -1, 1) * (profile.armGain?.[side] ?? 1));
  // Proximal arm movements lift the ribs a little. Wrist and forearm roll
  // controls stay local, and combined movements share the same amplitude limit.
  const chestLocal = followArmWithChest ? lift.map((value, side) => {
    const sweep = shoulders[side], elbow = controls[side];
    const follow = (sweep > 0 ? .42 : .26) * smooth(0, 1, Math.abs(sweep))
      + (elbow > 0 ? .22 : .14) * smooth(0, 1, Math.abs(elbow))
      + .08 * smooth(0, 1, Math.abs(elbowDrift[side]));
    const local = Math.min(1.12, value + follow * (profile.armGain?.[side] ?? 1));
    return local < 0 ? .55 * local : local;
  }) : lift;
  // Each side carries some of the other shoulder's motion through the rib cage.
  const [chestLeft, chestRight] = chestLocal;
  const chestLift = [.83 * chestLeft + .23 * chestRight, .83 * chestRight + .23 * chestLeft];
  const fittedNeck = neck.map((n, i) => clamp(n, i < 2 ? -18 : -.12, i < 2 ? 18 : .12));
  return {arms, amount, sway, lift, chestLift, elbowOffset, trunk, neck: fittedNeck, anchorNeck, controls};
}

export function deformPhotoBody(profile, mesh, pose, out = new Float32Array(mesh.vertices.length)) {
  const {arms, amount, sway, lift, chestLift, elbowOffset, trunk, neck, anchorNeck} = prepareBodyMotion(profile, pose);
  const {distance, center: [cx, cy]} = cameraFor(profile);
  const [trunkX, trunkY, trunkTilt] = trunk;
  const [nx, ny, nxx, nyx = 0, nxy = 0, nyy = 0] = neck;
  const {vertices, weights, surface, joints} = mesh;
  const point = [0, 0, 0];
  for (let i = 0, j = 0, k = 0; i < vertices.length; i += 2, j += weightStride, k += 3) {
    const x = vertices[i], y = vertices[i + 1];
    const free = weights[j + 5];
    const side = weights[j] > weights[j + 1] ? 0 : 1, weight = weights[j + side];
    const elbow = weights[j + 10] * elbowOffset[side];
    const elbowX = (side === 0 ? -1 : 1) * elbow;
    if (!free) {
      out[i] = x + elbowX; out[i + 1] = y - .19 * elbow;
      continue;
    }
    const carry = weights[j + 8];
    const towardLeg = side === 0 ? Math.max(0, trunkX) : Math.min(0, trunkX);
    const liftBlend = smooth(-132, 132, x - profile.center);
    const shrug = lift[0] + (lift[1] - lift[0]) * liftBlend;
    const chest = chestLift[0] + (chestLift[1] - chestLift[0]) * liftBlend;
    let dx = weights[j + 2] * 1.65 * amount + weights[j + 4] * sway + carry * trunkX - weights[j + 11] * towardLeg
      + weights[j + 6] * shrug;
    let dy = (1.65 * weights[j + 3] - 2.2 * weight) * amount + weights[j + 7] * shrug - weights[j + 12] * chest
      + carry * trunkY + weights[j + 9] * trunkTilt;
    const arm = arms[side];
    if (weight && arm) {
      const blend = joints[k + 2];
      let armX = x, armY = y;
      if (blend < 1) {
        point[0] = surface[k]; point[1] = surface[k + 1]; point[2] = surface[k + 2];
        rotateArm(point, arm, joints[k], joints[k + 1], blend);
        const scale = distance / (distance - point[2]);
        armX = cx + (point[0] - cx) * scale;
        armY = cy + (point[1] - cy) * scale;
      }
      if (blend > 0) {
        const hand = arm.hand;
        const u = x - hand.wrist[0], v = y - hand.wrist[1];
        armX += blend * (hand.x + hand.xx * u + hand.xy * v - armX);
        armY += blend * (hand.y + hand.yx * u + hand.yy * v - armY);
      }
      dx += weight * (armX - x);
      dy += weight * (armY - y);
    }
    const neckX = x - profile.center;
    const neckWeight = (1 - smooth(49, 145, y)) * (1 - smooth(126, 208, Math.abs(neckX)));
    const torsoWeight = anchorNeck ? 1 - neckWeight : 1;
    out[i] = x + elbowX + free * (dx * torsoWeight + neckWeight * (nx + nxx * neckX + nxy * y));
    out[i + 1] = y - .19 * elbow + free * (dy * torsoWeight + neckWeight * (ny + nyx * neckX + nyy * y));
  }
  return out;
}

function compile(gl, type, code) {
  const shader = gl.createShader(type);
  if (!shader) throw Error('Body shader unavailable');
  gl.shaderSource(shader, code); gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const error = gl.getShaderInfoLog(shader);
    gl.deleteShader(shader);
    throw Error(error);
  }
  return shader;
}

export function createPhotoBodyRenderer(canvas, profile, photograph, {
  preserveDrawingBuffer = false, lightAnchors, overscan = 0, topInset = 0, additionalMobility,
} = {}) {
  const gl = canvas.getContext('webgl2', {alpha: true, premultipliedAlpha: true,
    antialias: false, depth: false, stencil: false, preserveDrawingBuffer});
  if (!gl || gl.isContextLost()) throw Error('Rendu du corps indisponible');
  const mesh = createPhotoBodyMesh(profile, additionalMobility);
  const indexCount = mesh.indices.length;
  const buffers = [], textures = [], shaders = [];
  let program, array, disposed = false;
  function dispose() {
    if (disposed) return;
    disposed = true;
    for (const shader of shaders) gl.deleteShader(shader);
    for (const texture of textures) gl.deleteTexture(texture);
    if (array) gl.deleteVertexArray(array);
    if (program) {
      if (gl.getParameter(gl.CURRENT_PROGRAM) === program) gl.useProgram(null);
      gl.deleteProgram(program);
    }
    for (const buffer of buffers) gl.deleteBuffer(buffer);
  }

  try {
    program = gl.createProgram();
    if (!program) throw Error('Body program unavailable');
    shaders.push(compile(gl, gl.VERTEX_SHADER, photoBodyVertexShader));
    shaders.push(compile(gl, gl.FRAGMENT_SHADER, `#version 300 es
      precision highp float;
      in vec2 uv;
      in vec2 uvBack;
      in vec2 uvFront;
      uniform sampler2D photo;
      uniform sampler2D lightBack;
      uniform sampler2D lightFront;
      uniform vec2 armTurn;
      uniform float center;
      uniform bool useLight;
      out vec4 color;
      void main() {
        color=texture(photo,uv);
        if(useLight && color.a>0.0){
          float turn=uv.x<center?armTurn.x:armTurn.y;
          if(turn!=0.0){
            vec3 value=turn<0.0?texture(lightBack,uvBack).rgb:texture(lightFront,uvFront).rgb;
            vec3 delta=value-vec3(128.0/255.0);
            color.rgb=clamp(color.rgb+delta*smoothstep(0.0,1.0,abs(turn))*color.a,0.0,color.a);
          }
        }
      }`));
    for (const shader of shaders) gl.attachShader(program, shader);
    gl.linkProgram(program);
    for (const shader of shaders.splice(0)) gl.deleteShader(shader);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    array = gl.createVertexArray();
    if (!array) throw Error('Body vertex array unavailable');
    gl.bindVertexArray(array);
    function uploadBuffer(target, data) {
      const buffer = gl.createBuffer();
      if (!buffer) throw Error('Body buffer unavailable');
      buffers.push(buffer);
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, data, gl.STATIC_DRAW);
    }
    function attribute(data, index, size) {
      uploadBuffer(gl.ARRAY_BUFFER, data);
      gl.enableVertexAttribArray(index);
      gl.vertexAttribPointer(index, size, gl.FLOAT, false, 0, 0);
    }
    attribute(mesh.vertices, 0, 2);
    attribute(mesh.coordinates, 1, 2);
    uploadBuffer(gl.ARRAY_BUFFER, mesh.weights);
    for (let row = 0; row < 3; row++) {
      gl.enableVertexAttribArray(4 + row);
      gl.vertexAttribPointer(4 + row, 4, gl.FLOAT, false, weightStride * 4, row * 16);
    }
    gl.enableVertexAttribArray(9);
    gl.vertexAttribPointer(9, 1, gl.FLOAT, false, weightStride * 4, 48);
    attribute(mesh.surface, 7, 3);
    attribute(mesh.joints, 8, 3);
    uploadBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.indices);
    function upload(source, slot, uniform) {
      const texture = gl.createTexture();
      if (!texture) throw Error('Body texture unavailable');
      textures.push(texture);
      gl.activeTexture(gl.TEXTURE0 + slot);
      gl.bindTexture(gl.TEXTURE_2D, texture);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, slot === 0);
      gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, slot === 0 ? gl.BROWSER_DEFAULT_WEBGL : gl.NONE);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1i(gl.getUniformLocation(program, uniform), slot);
    }
    upload(photograph, 0, 'photo');
    const hasAnchors = lightAnchors?.length === 2;
    if (hasAnchors) {
      for (const [i, sign] of [-1, 1].entries()) {
        // The reference photos register the arm angles against a resting torso.
        const points = deformPhotoBody(profile, mesh, {left: sign, right: sign, followArmWithChest: false});
        for (let j = 0; j < points.length; j++) points[j] /= profile.size[j % 2];
        attribute(points, i + 2, 2);
        upload(lightAnchors[i], i + 1, i === 0 ? 'lightBack' : 'lightFront');
      }
    }
    gl.uniform1i(gl.getUniformLocation(program, 'useLight'), Number(hasAnchors));
    gl.uniform1f(gl.getUniformLocation(program, 'center'), profile.center / profile.size[0]);
    gl.uniform1f(gl.getUniformLocation(program, 'bodyCenter'), profile.center);
    const camera = cameraFor(profile);
    gl.uniform3f(gl.getUniformLocation(program, 'camera'), ...camera.center, camera.distance);
    gl.uniform2f(gl.getUniformLocation(program, 'viewportSize'), profile.size[0] + 2 * overscan, profile.size[1] + topInset);
    gl.uniform2f(gl.getUniformLocation(program, 'canvasInset'), overscan, topInset);
    const armTurn = gl.getUniformLocation(program, 'armTurn');
    const motionUniform = gl.getUniformLocation(program, 'motion[0]');
    const armUniform = gl.getUniformLocation(program, 'armRows[0]');
    const handUniform = gl.getUniformLocation(program, 'hands[0]');
    const setupError = gl.getError();
    if (setupError !== gl.NO_ERROR) throw Error(`Body WebGL setup failed (0x${setupError.toString(16)})`);
    const motion = new Float32Array(20), armRows = new Float32Array(96), hands = new Float32Array(16);
    let viewportWidth = 0, viewportHeight = 0;
    return {
      draw(pose = {}) {
        if (disposed) return;
        const {arms, amount, sway, lift, chestLift, elbowOffset, trunk, neck, anchorNeck, controls} = prepareBodyMotion(profile, pose);
        const [nx, ny, nxx, nyx = 0, nxy = 0, nyy = 0] = neck;
        motion.set([amount, sway, trunk[0], trunk[1], ...lift, ...elbowOffset, nx, nxx, nxy, trunk[2],
          ny, nyx, nyy, Number(!!arms[0]) + 2 * Number(!!arms[1]), ...chestLift, Number(anchorNeck), 0]);
        for (const [side, arm] of arms.entries()) {
          if (!arm) continue;
          const offset = 48 * side;
          armRows.set(arm.wrist, offset);
          armRows.set(arm.roll, offset + 12);
          armRows.set(arm.elbow, offset + 24);
          armRows.set(arm.shoulder, offset + 36);
          const {wrist, x, y, xx, xy, yx, yy} = arm.hand;
          hands.set([...wrist, x, y, xx, xy, yx, yy], 8 * side);
        }
        if (canvas.width !== viewportWidth || canvas.height !== viewportHeight) {
          viewportWidth = canvas.width; viewportHeight = canvas.height;
          gl.viewport(0, 0, viewportWidth, viewportHeight);
        }
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.uniform4fv(motionUniform, motion);
        if (motion[15]) {
          gl.uniform4fv(armUniform, armRows);
          gl.uniform4fv(handUniform, hands);
        }
        gl.uniform2f(armTurn, controls[0], controls[1]);
        gl.drawElements(gl.TRIANGLES, indexCount, gl.UNSIGNED_SHORT, 0);
      },
      dispose,
    };
  } catch (error) {
    dispose();
    // A failed setup can leave several errors queued on the reusable context.
    while (!gl.isContextLost() && gl.getError() !== gl.NO_ERROR) {}
    throw error;
  }
}
