// A native angle has a different horizontal position for the same lip detail.
// Invert the projected oral midline before sampling the shared frontal chart.
const LOWER = [0, 7, 6, 5, 4];

export function mouthBankChartKnots(reference, projected, out = new Float32Array(10)) {
  if (!Array.isArray(reference) || reference.length !== 8 || projected.length !== 16 || out.length !== 10) {
    throw new RangeError('Expected eight reference and projected mouth points');
  }
  for (let i = 0; i < 5; i++) {
    const j = LOWER[i];
    out[i * 2] = (projected[i * 2] + projected[j * 2]) / 2;
    out[i * 2 + 1] = (reference[i][0] + reference[j][0]) / 2;
    if (!Number.isFinite(out[i * 2]) || !Number.isFinite(out[i * 2 + 1]) ||
        (i && (out[i * 2] - out[(i - 1) * 2] <= 1e-5 || out[i * 2 + 1] - out[(i - 1) * 2 + 1] <= 1e-5))) {
      throw new RangeError('Projected mouth chart folds in X');
    }
  }
  return out;
}

export const MOUTH_BANK_CHART_GLSL = `
uniform vec2 chartKnots[5];
float mouthChartX(float x) {
 int segment=3;
 for(int i=0;i<4;i++){if(x<=chartKnots[i+1].x){segment=i;break;}}
 vec2 a=chartKnots[segment],b=chartKnots[segment+1];
 return mix(a.y,b.y,(x-a.x)/(b.x-a.x));
}`;
