// Monotone cubic interpolation preserves each observed boundary point and
// cannot overshoot a segment's end values. The CPU form is the numeric oracle
// for the corresponding shader; it also audits projected lip contours.
export function monotoneSlope(a,b,ha,hb){
 if(a*b<=0)return 0;const wa=2*hb+ha,wb=hb+2*ha;return(wa+wb)/(wa/a+wb/b);
}
function endpoint(a,b,ha,hb){const m=((2*ha+hb)*a-ha*b)/(ha+hb);return m*a<=0?0:a*b<0?Math.sign(a)*Math.min(Math.abs(m),3*Math.abs(a)):m;}
export function sampleLipCurve(points,x){
 if(points.length<3||!Number.isFinite(x)||points.some((p,i)=>p.length!==2||!p.every(Number.isFinite)||(i&&p[0]<=points[i-1][0])))throw new RangeError('Invalid lip curve');
 let k=0;while(k<points.length-2&&x>points[k+1][0])k++;
 const a=points[k],b=points[k+1],h=b[0]-a[0],d=(b[1]-a[1])/h;
 const prev=k?points[k-1]:null,next=k+2<points.length?points[k+2]:null;
 const hp=prev?a[0]-prev[0]:0,hn=next?next[0]-b[0]:0;
 const dp=prev?(a[1]-prev[1])/hp:0,dn=next?(next[1]-b[1])/hn:0;
 const m0=prev?monotoneSlope(dp,d,hp,h):endpoint(d,dn,h,hn);
 const m1=next?monotoneSlope(d,dn,h,hn):endpoint(d,dp,h,hp);
 const t=Math.max(0,Math.min(1,(x-a[0])/h)),t2=t*t,t3=t2*t;
 return(2*t3-3*t2+1)*a[1]+(t3-2*t2+t)*h*m0+(-2*t3+3*t2)*b[1]+(t3-t2)*h*m1;
}

export const LIP_OUTER_CURVE_GLSL=`
uniform bool smoothLipContour;
vec2 outerCurvePoint(int k,bool chart){return vec2(outerContour[k].x,chart?referenceOuterX[k]:outerContour[k].y);}
float outerCurveSegment(float x,int k,bool chart){
 int j=(k+1)%20;vec2 a=outerCurvePoint(k,chart),b=outerCurvePoint(j,chart);
 float dx=b.x-a.x,t=clamp((x-a.x)/dx,0.,1.);
 if(!smoothLipContour)return mix(a.y,b.y,t);
 vec2 before=outerCurvePoint((k+19)%20,chart),after=outerCurvePoint((j+1)%20,chart);
 float h=abs(dx),d=(b.y-a.y)/dx,m0=d,m1=d;
 if(k%10==0){float hn=abs(after.x-b.x),dn=(after.y-b.y)/(after.x-b.x);m0=endSlope(d,dn,h,hn);}
 else{float hp=abs(a.x-before.x),dp=(a.y-before.y)/(a.x-before.x);m0=innerSlope(dp,d,hp,h);}
 if(k%10==9){float hp=abs(a.x-before.x),dp=(a.y-before.y)/(a.x-before.x);m1=endSlope(d,dp,h,hp);}
 else{float hn=abs(after.x-b.x),dn=(after.y-b.y)/(after.x-b.x);m1=innerSlope(d,dn,h,hn);}
 float t2=t*t,t3=t2*t;return(2.*t3-3.*t2+1.)*a.y+(t3-2.*t2+t)*dx*m0+(-2.*t3+3.*t2)*b.y+(t3-t2)*dx*m1;
}`;
