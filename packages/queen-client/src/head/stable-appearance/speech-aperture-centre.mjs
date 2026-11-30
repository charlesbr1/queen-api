import {localC1Sample} from './local-c1.mjs';
// Oral-centre motion remaining after the calibrated skin deformation.
// Measured on the same 27 original Vesper renders as speech-aperture.mjs.
// Units: displacement along the neutral eye Y axis / interocular distance.
// This is a delta only: no donor neutral position or facial shape is imported.
export const SPEECH_APERTURE_CENTRE_SOURCE_SHA256 = '97a0f68680aff37a046d0181120062cb5725e324ab05071438426869fcf80378';
export const SPEECH_APERTURE_CENTRE_FIELDS_SHA256 = 'fbb010c38cbea05aee75fb54d6b2d9582b1e12a2d723a21301363fc2d5eaa31f';

const openings = [-.16, 0, .1, .2, .25, .35, .5, .75, 1];
// Width rows -1, 0, +1. Values are observed MP13/14 centre displacement
// minus the calibrated skin-field displacement at those same anatomical sites.
// Both measurements share byte-identical neutral landmarks. The coordinate
// frame and IOD remain fixed across poses, so detector drift cannot rescale it.
const curves = [
  [-.0007289761039725373, .0040318258408678954, .005839520074086486, .007475330534975233, .008378970970919185, .01071465080408146, .014882823587656469, .02453486746721844, .03928480157346489],
  [0, .004268420906721575, .009440970093531726, .012991638984031922, .01442936704289139, .01980745205220094, .024949017873755763, .04036775346622701, .06520828302097556],
  [.0014283166718967039, .004731972296296814, .006736276669082039, .010994561975631399, .013353135145450137, .017346865602382362, .021999355535990944, .03761934184030183, .05483947614244048],
];

// Shape-preserving Hermite interpolation matches the aperture-height curve's
// treatment of opening. Width joins are rounded only within .08 of a node.
const slopes = curves.map(y => {
  const h = openings.slice(1).map((v, i) => v - openings[i]);
  const d = h.map((v, i) => (y[i + 1] - y[i]) / v);
  return y.map((_, i) => {
    if (i === 0) return d[0];
    if (i === y.length - 1) return d.at(-1);
    if (d[i - 1] * d[i] <= 0) return 0;
    const a = 2 * h[i] + h[i - 1], b = h[i] + 2 * h[i - 1];
    return (a + b) / (a / d[i - 1] + b / d[i]);
  });
});

function sample(row, opening) {
  let i = 0;
  while (i < openings.length - 2 && opening > openings[i + 1]) i++;
  const h = openings[i + 1] - openings[i];
  const t = Math.max(0, Math.min(1, (opening - openings[i]) / h));
  const t2 = t * t, t3 = t2 * t, y = curves[row], s = slopes[row];
  const value = (2 * t3 - 3 * t2 + 1) * y[i]
    + (t3 - 2 * t2 + t) * h * s[i]
    + (-2 * t3 + 3 * t2) * y[i + 1]
    + (t3 - t2) * h * s[i + 1];
  return Math.max(Math.min(y[i], y[i + 1]), Math.min(Math.max(y[i], y[i + 1]), value));
}

/** Add residual*targetIOD/targetMouthFrameLength to the projected rest centre.
 * Translate both inner boundaries equally, fading towards the mouth corners.
 * Preserve calibrated aperture height, projected outer lips, cheeks and chin.
 * Calibration uses image landmarks, not a claim of exact oral segmentation.
 */
export function speechApertureCentreResidual(opening, width = 0) {
  if (!Number.isFinite(opening) || !Number.isFinite(width)
      || opening < -.160001 || opening > 1 || Math.abs(width) > 1) {
    throw new RangeError('Invalid speech aperture centre');
  }
  return localC1Sample([-1, 0, 1], curves.map((_, i) => sample(i, opening)), width, .08);
}
