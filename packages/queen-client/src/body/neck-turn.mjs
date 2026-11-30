// Face oval from the left cheek through the chin to the right cheek.
export const neckJawLandmarks = [234, 93, 132, 58, 172, 136, 150, 149, 176, 148, 152,
  377, 400, 378, 379, 365, 397, 288, 361, 323, 454];
const jawKnotCount = 8;
const cheekKnotCount = (neckJawLandmarks.length + 1) / 2 - jawKnotCount;

const smooth = (start, end, value, curve = 'cubic') => {
  const t = Math.max(0, Math.min(1, (value - start) / (end - start)));
  if (curve === 'ease-out') return t * (2 - t);
  return t * t * (3 - 2 * t);
};

export function neckSkinContactProgress(yaw, limit = 16, start = 0, endFraction = .75, curve = 'cubic') {
  const end = start + endFraction * (limit - start);
  return end > start ? smooth(start, end, Math.abs(yaw), curve) : 0;
}

/** Fit the posed jaw in the frame of the cheek-to-chin chord. The cubic
 * shares both endpoints with the photographic guide. */
function fitJawCurve(points, angle) {
  if (points.length !== jawKnotCount) return null;
  const [x0, y0] = points[0];
  const [x1, y1] = points.at(-1);
  const span = Math.hypot(x1 - x0, y1 - y0);
  if (span < 24) return null;
  const axisX = (x1 - x0) / span, axisY = (y1 - y0) / span;
  const knots = points.map(([x, y]) => {
    const dx = x - x0, dy = y - y0;
    return [(dx * axisX + dy * axisY) / span, dy * axisX - dx * axisY, 0];
  });
  const last = knots.length - 1;
  knots[0] = [0, 0, 0];
  knots[last] = [1, 0, 0];
  const slopes = [];
  let aa = 0, ab = 0, bb = 0, ah = 0, bh = 0;
  for (let i = 1; i <= last; i++) {
    const [t, h] = knots[i];
    const [before, lower] = knots[i - 1];
    if (t - before < .025) return null;
    slopes.push((h - lower) / (t - before));
    // Constrained least squares for height = t * (1 - t) * (a + b * t).
    const a = t * (1 - t), b = a * t;
    aa += a * a;
    ab += a * b;
    bb += b * b;
    ah += a * h;
    bh += b * h;
  }
  const determinant = aa * bb - ab * ab;
  if (determinant < 1e-6) return null;
  knots[0][2] = slopes[0];
  knots[last][2] = slopes[last - 1];
  for (let i = 1; i < last; i++) {
    const a = slopes[i - 1], b = slopes[i];
    // A shape-preserving tangent keeps the guide from overshooting a knot.
    knots[i][2] = a * b > 0 ? 2 * a * b / (a + b) : 0;
  }
  return {
    frame: [x0, y0, axisX, axisY],
    fit: [(ah * bb - bh * ab) / determinant, (bh * aa - ah * ab) / determinant,
      span, .86 * smooth(0, 12, angle)],
    knots: knots.flat(),
  };
}

function fitCheekEar(guide, halfWidth, angle, side) {
  const amount = .080 * halfWidth * smooth(2, 15, angle);
  if (amount === 0) return null;
  const [temple, upperCheek, lowerEar, cheek, jaw] = guide;
  const start = temple.map((value, axis) => value + .73 * (upperCheek[axis] - value));
  const end = cheek.map((value, axis) => value + .40 * (jaw[axis] - value));
  const span = Math.hypot(end[0] - start[0], end[1] - start[1]);
  if (span < .45 * halfWidth) return null;
  const axisX = (end[0] - start[0]) / span, axisY = (end[1] - start[1]) / span;
  const dx = lowerEar[0] - start[0], dy = lowerEar[1] - start[1];
  const t = (dx * axisX + dy * axisY) / span;
  if (t < .20 || t > .78) return null;
  // The lower ear landmark sets the curvature of the local cheek guide.
  const bend = (dx * axisY - dy * axisX) * side / (t * (1 - t));
  return {frame: [...start, axisX, axisY], shape: [span, bend, side, amount]};
}

/** A corrective displacement in posed portrait pixels, shared by the skin
 * mesh and the native photograph. The correction reveals the near flank. */
export function projectNeckTurn(profile, jawline, project, yaw = 0, flankScale = 1, contactRise = 1) {
  if (!yaw || !jawline) return null;

  // Positive yaw points the nose to image right and reveals the left flank.
  const side = -Math.sign(yaw);
  const [y, left, right, depth] = profile[0];
  const edge = side < 0 ? left : right;
  const inPixels = point => project(point).map(value => value * 768);
  const [edgeX, edgeY] = inPixels([edge / 768, y / 768]);
  const chinIndex = jawline.length >> 1;
  const guide = (side < 0 ? jawline.slice(0, chinIndex + 1) : jawline.slice(chinIndex).reverse()).map(inPixels);
  const cheekPoints = guide.length === jawKnotCount + cheekKnotCount ? cheekKnotCount : 0;
  const [jawX, jawY] = guide[cheekPoints + 1];
  const [chinX, chinY] = guide.at(-1);
  if (side * (jawX - chinX) < 16) return null;

  const halfWidth = (right - left) / 2;
  const core = .13 * halfWidth;
  const radius = .61 * halfWidth;
  // Leave a positive horizontal Jacobian where the field tapers back to
  // the surrounding hair. Ease in around frontal and into the strain limit.
  const angle = Math.abs(yaw);
  const exposure = .70 * depth * Math.sin(angle * Math.PI / 180) * smooth(0, 4, angle);
  const limit = .23 * (radius - core);
  const knee = Math.max(0, Math.min(.5 * limit, exposure - .75 * limit));
  const shift = side * flankScale * (Math.min(exposure, .75 * limit) + knee * (1 - knee / limit));
  const sideStart = jawY + .02 * halfWidth;
  const chinStart = Math.max(sideStart, chinY + 12);
  // Keep the photographic jaw in front of the warped lower neck.
  const nominalRise = .21 * halfWidth;
  const rise = nominalRise * contactRise;
  // Adjust the contact under the jaw while keeping the lower flank in place.
  const peak = Math.max(sideStart + nominalRise, edgeY - .33 * halfWidth);
  const join = jawX - side * .06 * halfWidth;
  const flank = edgeX + .55 * shift;
  const run = Math.max(-.09 * halfWidth, Math.min(.09 * halfWidth, flank - join));

  return {
    lateral: [edgeX, core, radius, shift],
    jaw: [jawX, sideStart, chinX, chinStart],
    vertical: [rise, peak, peak + .66 * halfWidth],
    underJaw: [join + .55 * run, halfWidth],
    jawCurve: fitJawCurve(guide.slice(cheekPoints), angle),
    cheekEar: cheekPoints ? fitCheekEar(guide, halfWidth, angle, side) : null,
  };
}

export function neckTurnX(x, y, turn) {
  const [center, core, radius, shift] = turn.lateral;
  const [jawX, sideStart, chinX, chinStart] = turn.jaw;
  const [rise, peak, end] = turn.vertical;
  if (y <= sideStart || y >= end || Math.abs(x - center) >= radius) return x;
  const inward = Math.max(0, Math.min(1, (x - jawX) / (chinX - jawX)));
  const start = sideStart + inward * (2 - inward) * (chinStart - sideStart);
  const height = smooth(start, start + rise, y) * (1 - smooth(peak, end, y));
  return x + shift * height * (1 - smooth(core, radius, Math.abs(x - center)));
}

export const NECK_TURN_GLSL = `
uniform vec4 neckTurnLateral,neckTurnJaw;
uniform vec3 neckTurnVertical;
uniform vec4 jawFrame,jawFit;
uniform vec3 jawKnots[${jawKnotCount}];
uniform vec4 cheekEarFrame,cheekEarShape;
uniform vec3 cheekEarJoin;

vec2 cheekEarPhotoPoint(vec2 p,float halfWidth){
  if(cheekEarShape.w==0.)return p;
  vec2 delta=p-cheekEarFrame.xy,axis=cheekEarFrame.zw;
  float t=dot(delta,axis)/cheekEarShape.x;
  const float blendEnd=1.24;
  if(t<=0.||t>=blendEnd)return p;
  vec2 outward=vec2(axis.y,-axis.x)*cheekEarShape.z;
  float contour=t*(1.-t)*cheekEarShape.y-.030*halfWidth;
  float cross=dot(delta,outward)-contour;
  // The wide cheek taper keeps the inverse map one-to-one. The shorter ear
  // taper compresses the inner edge while the outer rim keeps its position.
  float width=halfWidth*(cross<0.?.33:.17);
  // Ease into the jaw over the overlap of the two guides, with zero slope
  // and curvature of the fade at both ends.
  const float blendStart=.50;
  float tail=clamp((t-blendStart)/(blendEnd-blendStart),0.,1.);
  float taper=tail*tail*tail*(10.+tail*(-15.+6.*tail));
  float weight=(1.-smoothstep(0.,width,abs(cross)))*smoothstep(0.,.49,t)*(1.-taper);
  if(cheekEarJoin.y>0.){
    // Feather the cheek toward the lobe and ease the correction out
    // down the jaw. The outer ear keeps its photographed outline.
    float earSide=smoothstep(-.088*halfWidth,.018*halfWidth,cross);
    float cheek=mix(cheekEarJoin.y,cheekEarJoin.z,smoothstep(.55,.76,t));
    weight*=mix(cheek,cheekEarJoin.x,earSide);
  }
  return p-outward*cheekEarShape.w*weight;
}

vec2 jawPhotoPoint(vec2 p,float halfWidth){
  if(jawFit.w==0.)return p;
  vec2 local=p-jawFrame.xy,axis=jawFrame.zw,normal=vec2(-axis.y,axis.x);
  float t=dot(local,axis)/jawFit.z;
  if(t<=0.||t>=1.)return p;
  float height=t*(1.-t)*(jawFit.x+jawFit.y*t);
  // The visible shadow under the chin sits inside the anatomical guide.
  // Move the band toward that shadow as the jaw curves toward the chin.
  float lowerJaw=smoothstep(.33,.82,t);
  float shadowHeight=height-sign(axis.x)*.075*halfWidth*lowerJaw;
  float distance=abs(dot(local,normal)-shadowHeight),band=.19*halfWidth;
  if(distance>=band)return p;
  int i=0;
  for(int k=1;k<${jawKnotCount - 1};k++)if(t>=jawKnots[k].x)i=k;
  vec3 a=jawKnots[i],b=jawKnots[i+1];
  float span=b.x-a.x,s=(t-a.x)/span;
  float source=mix(a.y,b.y,s*s*(3.-2.*s))+span*s*(1.-s)*mix(a.z,-b.z,s);
  // Sample the photo and its masks in the same coordinates. Cap the normal
  // stretch and fade the displacement into the unchanged cheek and chin.
  float limit=mix(.024,.033,lowerJaw)*halfWidth;
  float residual=jawFit.w*(height-source)/limit;
  float offset=limit*residual*inversesqrt(1.+residual*residual);
  float weight=(1.-smoothstep(.22*band,band,distance))*smoothstep(0.,.14,t)*(1.-smoothstep(.90,1.,t));
  return p-normal*offset*weight;
}

float turnNeckX(float x,float y){
  if(neckTurnLateral.w==0.||y<=neckTurnJaw.y||y>=neckTurnVertical.z||
      abs(x-neckTurnLateral.x)>=neckTurnLateral.z)return x;
  float inward=clamp((x-neckTurnJaw.x)/(neckTurnJaw.z-neckTurnJaw.x),0.,1.);
  float start=mix(neckTurnJaw.y,neckTurnJaw.w,inward*(2.-inward));
  float height=smoothstep(start,start+neckTurnVertical.x,y)*(1.-smoothstep(neckTurnVertical.y,neckTurnVertical.z,y));
  float side=1.-smoothstep(neckTurnLateral.y,neckTurnLateral.z,abs(x-neckTurnLateral.x));
  return x+neckTurnLateral.w*height*side;
}

// Invert the monotone horizontal map so the portrait, cut and skin guide
// use the very same texel coordinates across the photographic seam.
vec2 nativeNeckPoint(vec2 p){
  float shift=neckTurnLateral.w;
  if(shift==0.||p.y<=neckTurnJaw.y||p.y>=neckTurnVertical.z||
      abs(p.x-neckTurnLateral.x)>=neckTurnLateral.z+abs(shift))return p;
  if(turnNeckX(p.x,p.y)==p.x)return p;
  float low=p.x-max(shift,0.),high=p.x-min(shift,0.);
  for(int step=0;step<6;step++){
    float mid=(low+high)*.5;
    if(turnNeckX(mid,p.y)<p.x)low=mid;else high=mid;
  }
  float a=turnNeckX(low,p.y),b=turnNeckX(high,p.y);
  return vec2(mix(low,high,clamp((p.x-a)/max(.0001,b-a),0.,1.)),p.y);
}`;
