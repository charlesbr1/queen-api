/** Shape-preserving C1 interpolation of prepared jaw positions. Every grid
 * position remains exact, and an interval stays between its two endpoints.
 * This changes neither the prepared timeline nor its audio-clock timestamps. */
export function sampleJawInterval(values: Float32Array, lower: number, upper: number, fraction: number): number {
  const a = values[lower]!, b = values[upper]!;
  if (lower === upper || fraction <= 0) return a;
  if (fraction >= 1) return b;
  const delta = b - a;
  if (delta === 0) return a;
  const slope = (left: number, right: number): number =>
    left * right > 0 ? 2 * left * right / (left + right) : 0;
  const m0 = slope(a - (values[lower - 1] ?? a), delta);
  const m1 = slope(delta, (values[upper + 1] ?? b) - b);
  const t = fraction, t2 = t * t, t3 = t2 * t;
  const value = (2 * t3 - 3 * t2 + 1) * a + (-2 * t3 + 3 * t2) * b +
    (t3 - 2 * t2 + t) * m0 + (t3 - t2) * m1;
  return Math.max(Math.min(a, b), Math.min(Math.max(a, b), value));
}
