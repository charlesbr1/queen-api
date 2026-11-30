import { rgbaChart } from "../head/stable-appearance/makeup-texture.mjs";
import { styleMaterialSize } from "./portrait-style.mjs";

const bankKey={portrait:'photo',expressions:'features',mouth:'mouth',face:'face',volume:'volume',commissural:'commissuralPixels',oral:'oralPixels'};
/** Interpolate only the dirty RGB regions. Coverage and chart geometry are immutable. */
export function makeupInterpolation(decoded, before, after, targets) {
 const result = {...after}, regions = [];
 for (const [group, indices] of targets) {
  const key = bankKey[group], source = before[key], target = after[key], mapped = target instanceof Map;
  result[key] = mapped ? new Map(target) : target.slice();
  for (const [index, [x, y, width, height]] of indices) {
   const original = mapped ? source.get(index) : source[index];
   const painted = mapped ? target.get(index) : target[index];
   if (original === painted) continue;
   const size = styleMaterialSize(decoded, group, index);
   const from = rgbaChart(original, ...size), to = rgbaChart(painted, ...size);
   const pixels = to.pixels.slice();
   const [left, top, stride, rows] = to.rect;
   const region = {
    from: from.pixels, to: to.pixels, pixels, stride,
    x0: Math.max(0, x - left), x1: Math.min(stride, x + width - left),
    y0: Math.max(0, y - top), y1: Math.min(rows, y + height - top),
   };
   regions.push(region);
   const chart = painted instanceof Uint8Array ? pixels : {pixels, rect: to.rect};
   if (mapped) result[key].set(index, chart);
   else result[key][index] = chart;
  }
 }
 return weight => {
  for (const {from, to, pixels, stride, x0, x1, y0, y1} of regions) {
   for (let y = y0; y < y1; y++) {
    const first = (y * stride + x0) * 4, last = (y * stride + x1) * 4;
    for (let i = first; i < last; i += 4) {
     pixels[i] = Math.round(from[i] + weight * (to[i] - from[i]));
     pixels[i + 1] = Math.round(from[i + 1] + weight * (to[i + 1] - from[i + 1]));
     pixels[i + 2] = Math.round(from[i + 2] + weight * (to[i + 2] - from[i + 2]));
    }
   }
  }
  return result;
 };
}
