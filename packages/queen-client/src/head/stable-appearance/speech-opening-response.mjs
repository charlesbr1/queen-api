function validateRange(value,keys){
 if(!value||Object.keys(value).length!==keys.length||!keys.every(k=>Object.hasOwn(value,k)))throw new RangeError('Explicit bounded articulation response required');
 const k=value.unchangedThrough,m=value.maximum,h=1-k;
 // These bounds make the Hermite segment monotone and never larger than
 // its input, while retaining derivative1 at the identity junction.
 if(!Number.isFinite(k)||k<.25||k>.75||!Number.isFinite(m)||m<k+h/3||m>k+2*h/3)throw new RangeError('Monotone reducing articulation response required');
}

/** Optional authoring calibration applied before any articulation consumer. */
export function validateSpeechOpeningResponse(value){
 if(value===undefined)return;
 if(value?.kind!=='upper-range-opening-response-v1')throw new RangeError('Explicit bounded speech opening response required');
 const hasWidth=Object.hasOwn(value,'width');
 validateRange(value,['kind','unchangedThrough','maximum',...(hasWidth?['width']:[])]);
 if(hasWidth)validateRange(value.width,['unchangedThrough','maximum']);
 return value;
}
export function speechOpeningResponse(opening,response){
 if(!response||opening<=response.unchangedThrough)return opening;
 const k=response.unchangedThrough,h=1-k,d=response.maximum-k,t=(opening-k)/h;
 return k+h*t+(3*d-2*h)*t*t+(h-2*d)*t*t*t;
}
export function calibratedSpeechControls(controls,response){
 if(!response)return controls;
 const out={...controls};
 for(const key of ['speechOpening','speechJaw','jawOpen'])if(out[key]!==undefined){
  const x=out[key];if(!Number.isFinite(x)||x<-.160001||x>1)throw new RangeError('Finite speech opening in the calibrated domain required');
  out[key]=speechOpeningResponse(x,response);
 }
 if(response.width)for(const key of ['speechWidth','mouthWidth'])if(out[key]!==undefined){
  const x=out[key];if(!Number.isFinite(x)||Math.abs(x)>1)throw new RangeError('Finite mouth width in the calibrated domain required');
  out[key]=speechOpeningResponse(x,response.width);
 }
 return out;
}
