const smooth=(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);};

/** Local tissue response for open, unpuckered lips. Keep the sealed contact
 * and the accepted narrow O/OU articulation exact. */
export function lipFlexibilityGain(opening,width){
 if(!Number.isFinite(opening)||!Number.isFinite(width))throw new TypeError('Finite lip articulation required');
 return smooth(.25,.90,opening)*(1-smooth(0,.60,-width));
}

export const LIP_FLEX_GLSL=`
uniform float lipFlex;uniform float tissueResponse;
float flexCornerX(float x){
 // Compress only the terminal aperture, not the outer mouth or either tooth
 // row. The inverse is monotone; its centre and central slope are unchanged.
 return x+sign(x)*(.014+.004*tissueResponse)*lipFlex*smoothstep(.22,.50,abs(x));
}
float flexLipMaterial(float t,float x,bool top){
 // Advect the photographed folds across the tissue thickness. Both edges
 // remain attached; the positive derivative prevents duplicated creases.
 float gain=lipFlex*(1.-smoothstep(.38,.52,abs(x)));
 // Small openings need tissue roll before the wide-open aperture flex starts.
 // Both material edges stay fixed. The modest opposite upper/lower response
 // unfolds photographed creases without altering contact or the dental chart.
 float small=smoothstep(.02,.16,oralOpening)*(1.-smoothstep(.25,.60,oralOpening));
 float roll=(top?-.065:.12)*small*(1.-smoothstep(.30,.48,abs(x)));
 if(!top)roll*=1.-.65*clamp(speechLabiodental,0.,1.);
 return t+((top?(-.08-.035*tissueResponse):(.18+.14*tissueResponse))*gain+roll)*t*(1.-t);
}
`;
