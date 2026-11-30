// A local pucker residual for negative speech width. It is defined in the
// photograph's mouth frame and rotated together with the speech XYZ field.
// It never scales the dental planes or forces a closed aperture open.
const smooth = (a,b,x) => { const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t); };
export function speechRoundingWeight(width) {
 if(!Number.isFinite(width)||Math.abs(width)>1)throw new RangeError('Invalid rounding width');
 return smooth(0,1,-width);
}
// Procedural O residual: a smooth intermediate-opening pucker, expressed in
// the existing mouth frame. Closed contact and the maximum articulation retain
// the previous field exactly. This is a plausible shape, not measured anatomy.
export function speechORoundingWeight(opening,width){
 if(!Number.isFinite(opening)||opening<-.160001||opening>1)throw new RangeError('Invalid O opening');
 return speechRoundingWeight(width)*smooth(0,.28,opening)*(1-smooth(.78,1,opening));
}
export function compileSpeechRounding(reference,landmarks) {
 const left=landmarks[61],right=landmarks[291],dx=right[0]-left[0],dy=right[1]-left[1],length=Math.hypot(dx,dy);
 if(!(length>.04&&length<.4))throw new RangeError('Invalid rounding mouth frame');
 const ex=dx/length,ey=dy/length,cx=(left[0]+right[0])/2,cy=(left[1]+right[1])/2;
 const vectors=new Float32Array(reference.length/2*3);
 for(let i=0;i<reference.length/2;i++){
  const px=reference[2*i]-cx,py=reference[2*i+1]-cy,x=(px*ex+py*ey)/length,y=(-px*ey+py*ex)/length;
  const support=(1-smooth(.52,.84,Math.abs(x)))*smooth(-.36,-.18,y)*(1-smooth(.20,.52,y));
  const u=-.08*x*support*length,v=.08*y*support*length;
  // Negative depth is anterior in the archive's camera coordinates.
  vectors[3*i]=u*ex-v*ey;vectors[3*i+1]=u*ey+v*ex;vectors[3*i+2]=-.025*support*length;
 }
 return vectors;
}

// The photographed open contour otherwise grows relative to the narrowed
// mouth frame. Keep its separation bounded while retaining the closed contact.
export function speechRoundedApertureGain(width){return 1-.17*speechRoundingWeight(width);}

// Shape only the inner eight-point lip boundary. The dental material remains
// in its existing rigid head chart; the photographed outer tissue is retained.
export function roundSpeechInnerContour(contour,opening,width,shapeGain=1){
 const gain=speechORoundingWeight(opening,width)*shapeGain;if(gain===0)return contour;
 const cx=(contour[0]+contour[8])*.5,cy=(contour[1]+contour[9])*.5;
 const half=Math.abs(contour[8]-contour[0])*.5;
 // Ellipse samples follow the existing clockwise inner8 ordering. A narrower
 // aperture and a taller central opening distinguish O from a horizontal slit.
 for(let k=0;k<8;k++){
  const x=contour[k*2],t=Math.max(-1,Math.min(1,(x-cx)/Math.max(half,1e-6)));
  const vertical=Math.sqrt(Math.max(0,1-t*t));
  const targetY=cy+(k<4?-.10:.20)*vertical;
  contour[k*2]=x+gain*(cx+.64*(x-cx)-x);
  contour[k*2+1]+=gain*(targetY-contour[k*2+1]);
 }
 return contour;
}

// Hermite knots are [abscissa, displacement, slope]; never move abscissae.
export function speechODrapeKnots(knots,opening,width,shapeGain=1){
 const gain=1-speechORoundingWeight(opening,width)*shapeGain;
 for(let k=0;k<knots.length;k++)if(k%3!==0)knots[k]*=gain;
 return knots;
}

// Raise the photographed external lower lip itself. Compressing the overlay
// alone leaves the underlying portrait's lower red edge in place. This support
// is evaluated on the neutral frame, below inner-lip contact and away from the
// commissures; its shared XYZ displacement rotates with the existing surface.
export function compileSpeechLowerLipLift(reference,landmarks){
 const left=landmarks[61],right=landmarks[291],dx=right[0]-left[0],dy=right[1]-left[1],length=Math.hypot(dx,dy);
 if(!(length>.04&&length<.4))throw new RangeError('Invalid lower-lip mouth frame');
 const ex=dx/length,ey=dy/length,cx=(left[0]+right[0])/2,cy=(left[1]+right[1])/2;
 const vectors=new Float32Array(reference.length);
 for(let i=0;i<reference.length/2;i++){
  const px=reference[2*i]-cx,py=reference[2*i+1]-cy,x=(px*ex+py*ey)/length,y=(-px*ey+py*ex)/length;
  const support=(1-smooth(.20,.48,Math.abs(x)))*smooth(.06,.18,y)*(1-smooth(.34,.60,y));
  const v=-.04*support*length;vectors[2*i]=-v*ey;vectors[2*i+1]=v*ex;
 }
 return vectors;
}
