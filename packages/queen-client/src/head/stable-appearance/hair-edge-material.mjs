/** Remove only excess pale edge radiance using nearby, denser photographed
 * hair. Coverage is immutable; no erosion, invented wisps or dark outline. */
const neighbors = [1, 2, 4, 6].flatMap(radius => [
  [-radius, 0], [radius, 0], [0, -radius], [0, radius],
  [-radius, -radius], [radius, -radius], [-radius, radius], [radius, radius],
].map(([dx, dy]) => [dx, dy, dx * dx + dy * dy]));
/** Find the horizontal support once for all photographs sharing this rim. */
export function hairRimRows(rim, width, height) {
  const rows = new Uint32Array(height * 2);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let left = 0, right = width;
    while (left < right && !rim[row + left]) left++;
    while (right > left && !rim[row + right - 1]) right--;
    rows[y * 2] = left;
    rows[y * 2 + 1] = right;
  }
  return rows;
}
export function refineHairEdgeMaterial(pixels, rim, width = 768, height = 768, rows, consume = false) {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || pixels.length !== width * height * 4 || rim.length !== width * height) throw new RangeError('Hair edge dimensions');
  const result = consume ? pixels : pixels.slice();
  // Keep the donor photograph intact until the last neighbourhood has been read.
  let edits = consume ? new Uint32Array(256) : null;
  let changedPixels = 0;
  const offsets = neighbors.map(([dx, dy]) => (dy * width + dx) * 4);
  for (let y = 0; y < height; y++) for (let x = rows?.[y * 2] ?? 0, end = rows?.[y * 2 + 1] ?? width; x < end; x++) {
    const i = y * width + x, k = i * 4, alpha = pixels[k + 3];
    // Above 224, no donor can satisfy the minimum alpha below.
    if (!rim[i] || alpha < 8 || alpha > 224) continue;
    const a = alpha / 255, support = rim[i] / 255;
    let mass = 0, sum0 = 0, sum1 = 0, sum2 = 0;
    const minimum = Math.max(.65, a + .12);
    const interior = x >= 6 && x < width - 6 && y >= 6 && y < height - 6;
    for (let n = 0; n < neighbors.length; n++) {
      const neighbor = neighbors[n];
      if (!interior && (x + neighbor[0] < 0 || x + neighbor[0] >= width || y + neighbor[1] < 0 || y + neighbor[1] >= height)) continue;
      const j = k + offsets[n], b = pixels[j + 3] / 255;
      if (b < minimum) continue;
      const w = (b - a) / neighbor[2]; mass += w;
      sum0 += w * pixels[j] / b; sum1 += w * pixels[j + 1] / b; sum2 += w * pixels[j + 2] / b;
    }
    if (!mass) continue;
    const native0 = sum0 / mass, native1 = sum1 / mass, native2 = sum2 / mass;
    const rgb0 = pixels[k] / a, rgb1 = pixels[k + 1] / a, rgb2 = pixels[k + 2] / a;
    const light = .2126 * rgb0 + .7152 * rgb1 + .0722 * rgb2;
    const dense = .2126 * native0 + .7152 * native1 + .0722 * native2;
    const gain = .90 * support * (1 - a) * Math.max(0, Math.min(1, (light - dense - 6) / Math.max(12, light)));
    if (!gain) continue;
    const r = Math.min(alpha, Math.round((rgb0 + gain * (native0 - rgb0)) * a));
    const g = Math.min(alpha, Math.round((rgb1 + gain * (native1 - rgb1)) * a));
    const b = Math.min(alpha, Math.round((rgb2 + gain * (native2 - rgb2)) * a));
    if (r === pixels[k] && g === pixels[k + 1] && b === pixels[k + 2]) continue;
    if (edits) {
      const index = changedPixels * 2;
      if (index === edits.length) {
        const expanded = new Uint32Array(index * 2);
        expanded.set(edits);
        edits = expanded;
      }
      edits[index] = k;
      edits[index + 1] = r | (g << 8) | (b << 16);
    } else {
      result[k] = r;
      result[k + 1] = g;
      result[k + 2] = b;
    }
    changedPixels++;
  }
  if (edits) for (let i = 0; i < changedPixels * 2; i += 2) {
    const offset = edits[i], color = edits[i + 1];
    result[offset] = color & 255;
    result[offset + 1] = (color >>> 8) & 255;
    result[offset + 2] = color >>> 16;
  }
  return { pixels: result, diagnostics: { kind: 'observed-hair-edge-radiance-v2', changedPixels, alphaUnchanged: true } };
}
