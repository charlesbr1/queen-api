import {requireThat, LIMITS} from './schema.mjs';

// V1 is deliberately bounded: 145 cropped photographs over a fixed diamond.
// The face still uses the original head field and native expression textures.
export const LOWER_GRID_STEPS = 8;
export const LOWER_GRID_FRAMES = 145;
export const LOWER_GRID_SIZE = Object.freeze([384, 160]);
export const LOWER_GRID_CROP = Object.freeze([0, 448, 768, 320]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hash = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
const keys = (v, k) => v && typeof v === 'object' && !Array.isArray(v) && same(Object.keys(v).sort(), k.slice().sort());

export function validateLowerGrid(d, head, observationCount = 15) {
  requireThat(keys(d, ['version', 'steps', 'size', 'crop', 'maskChunk', 'firstImageChunk', 'maskEncoding', 'generation']), 'Unknown or missing lower-grid field');
  requireThat(d.version === 1 && d.steps === LOWER_GRID_STEPS && same(d.size, LOWER_GRID_SIZE) && same(d.crop, LOWER_GRID_CROP), 'Unsupported lower-grid dimensions or recipe');
  requireThat(same(head.size, [768, 768]) && same(head.nodes, [[0, 0], [-1, 0], [0, -1], [1, 0], [0, 1]]), 'Lower grid requires the canonical five native head observations');
  requireThat(d.maskEncoding === 'native-face-alpha-u8-v1' && d.maskChunk === observationCount + 2 && d.firstImageChunk === d.maskChunk + 1, 'Invalid lower-grid chunk routing');
  requireThat(keys(d.generation, ['method', 'modelSha256', 'recipeSha256']) && d.generation.method === 'rife-jaw-tps-v1' && hash(d.generation.modelSha256) && hash(d.generation.recipeSha256), 'Missing lower-grid generation provenance');
  const maskBytes = 5 * 768 * 768, rgbaBytes = LOWER_GRID_FRAMES * d.size[0] * d.size[1] * 4;
  requireThat(maskBytes + rgbaBytes + observationCount * 768 * 768 * 4 <= LIMITS.decodedRgbaBytes, 'Lower-grid decoded memory limit');
  return {maskBytes, rgbaBytes, frames: LOWER_GRID_FRAMES, chunkCount: d.firstImageChunk + LOWER_GRID_FRAMES};
}

/** Canonical regular triangulation: no archive-controlled connectivity, holes,
 * extrapolation, or discontinuous nearest-frame selection. */
export function createLowerGridPlan() {
  const nodes = [], ids = new Map(), triangles = [], n = LOWER_GRID_STEPS;
  for (let x = -n; x <= n; x++) for (let y = -n; y <= n; y++) if (Math.abs(x) + Math.abs(y) <= n) {
    ids.set(x + ',' + y, nodes.length); nodes.push([x / n, y / n]);
  }
  for (let x = -n; x < n; x++) for (let y = -n; y < n; y++) {
    const square = [[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1]].map(p => ids.get(p.join(',')));
    const inside = square.filter(i => i !== undefined);
    if (inside.length === 3) triangles.push(inside);
    if (inside.length === 4) triangles.push([square[0], square[1], square[2]], [square[0], square[2], square[3]]);
  }
  const cells = triangles.map(ids => {
    const [a, b, c] = ids.map(i => nodes[i]);
    const den = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    return {ids, cx: c[0], cy: c[1], ux: (b[1] - c[1]) / den, uy: (c[0] - b[0]) / den, vx: (c[1] - a[1]) / den, vy: (a[0] - c[0]) / den};
  });
  function writeInto(yaw, pitch, layers, weights) {
    if (!Number.isFinite(yaw) || !Number.isFinite(pitch)) throw new TypeError('Finite lower-grid pose required');
    if (Math.abs(yaw) + Math.abs(pitch) > 1) throw new RangeError('Pose outside lower-grid diamond');
    if (!(layers instanceof Int32Array) || layers.length !== 3 || !(weights instanceof Float32Array) || weights.length !== 3 || layers.buffer === weights.buffer) throw new TypeError('Independent three-slot lower-grid storage required');
    for (const c of cells) {
      const dx = yaw - c.cx, dy = pitch - c.cy, u = c.ux * dx + c.uy * dy, v = c.vx * dx + c.vy * dy, w = 1 - u - v;
      if (Math.min(u, v, w) >= -1e-12) {
        layers.set(c.ids); const sum = Math.max(0, u) + Math.max(0, v) + Math.max(0, w);
        weights[0] = Math.max(0, u) / sum; weights[1] = Math.max(0, v) / sum; weights[2] = Math.max(0, w) / sum;
        const distance = Math.min(Math.abs(yaw) + Math.abs(pitch), 1 - Math.max(Math.abs(yaw), Math.abs(pitch)));
        const t = Math.max(0, Math.min(1, distance * n));
        return t * t * (3 - 2 * t);
      }
    }
    throw new RangeError('No lower-grid cell for pose');
  }
  return {nodes, triangles, writeInto};
}
