/** Separate mandibular accompaniment from the faster lip/closure gestures.
 * The symmetric 50 ms support uses the prepared timeline, so it introduces no
 * playback lag or frame-cadence state. A convex average cannot enlarge the
 * existing opening range. Lips, closures and tongue/contact tracks are untouched.
 * Values include the existing rounding compensation, before labial sealing. */
export function compileSpeechJawValues(values: Float32Array): Float32Array {
  if (values.length === 0 || values.length % 4 !== 0) throw new RangeError("Invalid jaw source grid");
  const frames = values.length / 4, raw = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    const width = values[i * 4]!, opening = values[i * 4 + 2]!;
    if (!Number.isFinite(width) || !Number.isFinite(opening)) throw new RangeError("Non-finite jaw source");
    const round = Math.max(0, Math.min(1, -width / .34));
    raw[i] = Math.max(0, Math.min(1, opening)) * (1 - .35 * round);
  }
  const result = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let sum = 0;
    for (let offset = -4; offset <= 4; offset++) {
      sum += (raw[i + offset] ?? 0) * (5 - Math.abs(offset));
    }
    result[i] = sum / 25;
  }
  return result;
}
