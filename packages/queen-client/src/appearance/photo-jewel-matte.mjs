// Both compositors sample the rendered photograph in the native 768 px chart.
export const PHOTO_JEWEL_MATTE_GLSL=`
vec2 cheekSample(vec2 uv){
 vec4 head=texture(image,uv);
 float light=dot(head.rgb,vec3(.2126,.7152,.0722))/max(head.a,.00001);
 return vec2(head.a*skin(head)*smoothstep(.14,.23,light),light);
}
float cheekCoverage(vec2 q,float medial,float side){
 vec2 h=vec2(q.x,1.-q.y),inward=vec2(-side/768.,0.);
 // Restrict the matte to continuous skin toward the face. Warm strands
 // behind the earring must not punch isolated holes through the metal.
 vec2 center=cheekSample(h);
 vec2 continuous=min(center,cheekSample(h+1.5*inward));
 continuous=min(continuous,cheekSample(h+3.5*inward));
 continuous=min(continuous,cheekSample(h+7.*inward));
 // The shadow in front of a visible lobe can still be skin-coloured.
 // Use that crease only near the attachment. Farther in, cheek shadows
 // must not uncover the return of the hoop.
 float nearLobe=1.-smoothstep(5.,9.,medial);
 if(nearLobe>0.){
  vec2 acrossCrease=min(continuous,cheekSample(h+11.*inward));
  acrossCrease=min(acrossCrease,cheekSample(h+15.*inward));
  float connected=smoothstep(.82,.94,acrossCrease.y/max(center.y,.00001));
  return mix(continuous.x,acrossCrease.x*connected,nearLobe);
 }
 return continuous.x;
}
vec4 nearbySkin(vec2 h){
 vec2 across=vec2(4./768.,0.);
 vec4 left=texture(image,h-across),right=texture(image,h+across);
 vec2 weight=vec2(left.a*skin(left),right.a*skin(right));
 float confidence=smoothstep(.12,.65,max(weight.x,weight.y));
 if(confidence<=0.)return vec4(0.);
 vec3 background=(left.rgb*(weight.x/max(left.a,.001))+right.rgb*(weight.y/max(right.a,.001)))/
  (weight.x+weight.y);
 return vec4(background,confidence);
}
vec4 earMetalBehindHair(vec4 portrait,vec4 metal,vec2 q,vec2 mask){
 vec2 h=vec2(q.x,1.-q.y);
 vec4 photo=texture(image,h);
 float byColor=1.-smoothstep(.12,.86,skin(photo));
 float coverage=photo.a*max(mask.r*byColor,mask.g);
 bool traced=mask.g>.02;
 if((traced||(coverage>.01&&coverage<.99))&&photo.a>.98&&portrait.a>.99){
  vec4 background=nearbySkin(h);
  if(background.a>0.){
   if(traced){
    float separation=length(photo.rgb-background.rgb);
    float strand=mix(.54,1.,smoothstep(.018,.145,separation));
    coverage=mix(coverage,photo.a*mix(mask.r*byColor,strand,mask.g),background.a);
   }
   vec4 through=metal*(1.-coverage);
   // The photograph already contains the strand. Replace only the share of
   // its background covered by the metal, preserving the strand's colour.
   float support=traced?mask.g:mask.r;
   vec3 behind=mix(portrait.rgb,background.rgb,background.a*support);
   float alpha=portrait.a+through.a*(1.-portrait.a);
   return vec4(clamp(portrait.rgb+through.rgb-through.a*behind,vec3(0.),vec3(alpha)),alpha);
  }
 }
 metal*=1.-coverage;
 return metal+portrait*(1.-metal.a);
}
vec4 photoNeckHair(vec2 h,float area,float region){
 if(area<=0.)return vec4(0.);
 vec4 photo=texture(image,h);
 float skinKey=skin(photo);
 // Inside the fitted lock even bright, skin-coloured highlights belong to
 // the hair. Estimate transmission only through its soft edge.
 float core=smoothstep(.70,.93,region);
 float hair=max(area*(1.-mix(skinKey,smoothstep(.12,.86,skinKey),region)),core);
 float alpha=photo.a*hair;
 vec3 fibre=photo.rgb*hair;
 if(region>0.&&hair>.01&&hair<.99){
  vec4 background=nearbySkin(h);
  // Remove the estimated skin contribution from the photographic mixture.
  vec3 separated=clamp(photo.rgb-(photo.a-alpha)*background.rgb,vec3(0.),vec3(alpha));
  fibre=mix(fibre,separated,background.a);
 }
 return vec4(fibre,alpha);
}
`;
