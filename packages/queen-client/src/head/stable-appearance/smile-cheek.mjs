// Use the existing local under-eye skin field without coupling its strength to
// eyelid closure. A deliberate wink keeps its full, asymmetric cheek movement.
export function smileCheekAmount(wink, corner) {
  return Math.max(wink, Math.min(.42, Math.max(0, corner) * 2));
}
