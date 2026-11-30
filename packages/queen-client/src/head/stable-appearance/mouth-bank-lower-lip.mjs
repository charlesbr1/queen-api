/** Optional per-portrait lower contour residual. Units: interocular distance. */

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/** Shape-preserving Hermite slopes, with explicit boundary derivatives. */
export function pchipSlopes(xs, ys, firstSlope = null, lastSlope = null) {
  const n = xs.length;
  const h = Array(n - 1), d = Array(n - 1);
  for (let i = 0; i < n - 1; i++) { h[i] = xs[i + 1] - xs[i]; d[i] = (ys[i + 1] - ys[i]) / h[i]; }
  const m = Array(n).fill(0);
  function endpoint(a, b, ha, hb) {
    const s = ((2 * ha + hb) * a - ha * b) / (ha + hb);
    if (s * a <= 0) return 0;
    return a * b < 0 ? Math.sign(a) * Math.min(Math.abs(s), 3 * Math.abs(a)) : s;
  }
  m[0] = firstSlope ?? endpoint(d[0], d[1], h[0], h[1]);
  m[n - 1] = lastSlope ?? endpoint(d[n - 2], d[n - 3], h[n - 2], h[n - 3]);
  for (let i = 1; i < n - 1; i++) {
    if (d[i - 1] * d[i] > 0) {
      const wa = 2 * h[i] + h[i - 1], wb = h[i] + 2 * h[i - 1];
      m[i] = (wa + wb) / (wa / d[i - 1] + wb / d[i]);
    }
  }
  return m;
}

export function pchipSample(xs, ys, slopes, query) {
  if (query <= xs[0]) return ys[0];
  if (query >= xs.at(-1)) return ys.at(-1);
  let i = 0;
  while (i < xs.length - 2 && query > xs[i + 1]) i++;
  const h = xs[i + 1] - xs[i], t = (query - xs[i]) / h, t2 = t ** 2, t3 = t ** 3;
  const v = (2 * t3 - 3 * t2 + 1) * ys[i]
    + (t3 - 2 * t2 + t) * h * slopes[i]
    + (-2 * t3 + 3 * t2) * ys[i + 1]
    + (t3 - t2) * h * slopes[i + 1];
  // Numerical guard; the chosen monotone slopes already provide this bound.
  return clamp(v, Math.min(ys[i], ys[i + 1]), Math.max(ys[i], ys[i + 1]));
}

/** Prepare only once per pose; use .sampleIOD(x) per contour or shader vertex. */
export function lowerLipBendProfile(table, opening, width) {
  if (!Number.isFinite(opening) || !Number.isFinite(width)) throw new TypeError('Finite opening and width required');
  const o = clamp(opening, 0, 1), w = clamp(width, -1, 1);
  function temporal(index, xIndex) {
    const ys = table.valuesIOD[index].map(row => row[xIndex]);
    return pchipSample(table.openings, ys, pchipSlopes(table.openings, ys, 0), o);
  }
  const valuesIOD = table.x.map((_, xi) => {
    if (o === 0) return 0;
    // Preserve all three measured width values and their interval bounds,
    // while giving width=0 the same first derivative from either side.
    const ys = table.widths.map((_, index) => temporal(index, xi));
    return pchipSample(table.widths, ys, pchipSlopes(table.widths, ys), w);
  });
  valuesIOD[0] = valuesIOD[valuesIOD.length - 1] = 0;
  const slopes = pchipSlopes(table.x, valuesIOD, 0, 0);
  return {
    x: table.x, valuesIOD, slopes,
    sampleIOD(x) {
      if (!Number.isFinite(x)) throw new TypeError('Finite target mouth x required');
      const q = Math.abs(x);
      if (o === 0 || q === 0 || q >= .5) return 0;
      return pchipSample(table.x, valuesIOD, slopes, q);
    }
  };
}

/** Pack the pose profile for the GPU, in the current mouth-frame units. */
export function lowerLipBendKnots(table, opening, width, scale, out = new Float32Array(21)) {
  if (!Number.isFinite(scale) || scale <= 0 || out.length !== 21) throw new RangeError('Invalid lower lip profile scale or output');
  const profile = lowerLipBendProfile(table, opening, width);
  for (let i = 0; i < 7; i++) out.set([profile.x[i], profile.valuesIOD[i] * scale, profile.slopes[i] * scale], i * 3);
  return out;
}

export const LOWER_LIP_BEND_PROFILE_GLSL = `
uniform bool lowerLipBendEnabled;
uniform vec3 lowerLipBendKnots[7];
float lowerLipDelta(float x) {
 x=abs(x);if(x<=0.||x>=.5)return 0.;
 int segment=5;for(int i=0;i<6;i++){if(x<=lowerLipBendKnots[i+1].x){segment=i;break;}}
 vec3 a=lowerLipBendKnots[segment],b=lowerLipBendKnots[segment+1];
 float h=b.x-a.x,t=(x-a.x)/h,t2=t*t,t3=t2*t;
 return clamp((2.*t3-3.*t2+1.)*a.y+(t3-2.*t2+t)*h*a.z+(-2.*t3+3.*t2)*b.y+(t3-t2)*h*b.z,min(a.y,b.y),max(a.y,b.y));
}
`;
export const LOWER_LIP_BEND_GLSL = `${LOWER_LIP_BEND_PROFILE_GLSL}// A C1 inverse displacement below the old oral midpoint. Both lower lip
// boundaries translate together. Limiting delta to half the old gap gives
// a minimum vertical derivative of 1/4; the upper lip is the identity.
float lowerLipPhotoY(float y,vec2 oldLive,vec2 oldOuter,float delta) {
 if(delta<=0.)return y;
 float a=(oldLive.x+oldLive.y)*.5,L=oldLive.y+delta,B=oldOuter.y+delta;
 if(y<=a)return y;
 if(y<L)return y-delta*smoothstep(a,L,y);
 if(y<=B)return y-delta;
 return y-delta*(1.-smoothstep(B,.72,y));
}`;
