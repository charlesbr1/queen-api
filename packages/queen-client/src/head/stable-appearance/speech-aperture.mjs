import {localC1Sample} from './local-c1.mjs';
// Inner-lip separation measured on 27 measured Vesper renders.
// Units: increase from that width's closed pose / interocular distance.
// Measurement is an image-landmark estimate, not an oral-segmentation claim.
export const SPEECH_APERTURE_SOURCE_SHA256='97a0f68680aff37a046d0181120062cb5725e324ab05071438426869fcf80378';
const openings=[-.16,0,.1,.2,.25,.35,.5,.75,1];
const curves=[
 [0,0,.001713325914826148,.005947417362573599,.010681636929968878,.07321801738990491,.11073723130360863,.12939023282872575,.15869402066272764],
 [0,.0012440927419476461,.003488207327879224,.030274853536058948,.0490150921642155,.1066769657743028,.1401200190389263,.1773366190802636,.24845913039762507],
 [0,.002296175587365384,.008371272365804878,.05036619276672137,.07370847888453656,.12550822019777233,.14506196931274676,.18857994799022587,.2525904012638239],
];
// Monotone Hermite interpolation avoids new velocity jumps at the measured
// openings without inventing a larger aperture between two observations.
const slopes=curves.map(y=>{
 const h=openings.slice(1).map((v,i)=>v-openings[i]),d=h.map((v,i)=>(y[i+1]-y[i])/v);
 return y.map((_,i)=>{if(i===0)return d[0];if(i===y.length-1)return d.at(-1);if(d[i-1]*d[i]<=0)return 0;const a=2*h[i]+h[i-1],b=h[i]+2*h[i-1];return(a+b)/(a/d[i-1]+b/d[i]);});
});
function sample(row,opening){
 let i=0;while(i<openings.length-2&&opening>openings[i+1])i++;
 const h=openings[i+1]-openings[i],t=Math.max(0,Math.min(1,(opening-openings[i])/h)),t2=t*t,t3=t2*t,y=curves[row],s=slopes[row];
 return(2*t3-3*t2+1)*y[i]+(t3-2*t2+t)*h*s[i]+(-2*t3+3*t2)*y[i+1]+(t3-t2)*h*s[i+1];
}
export function speechApertureIncrease(opening,width=0){
 if(!Number.isFinite(opening)||!Number.isFinite(width)||opening<-.160001||opening>1||Math.abs(width)>1)throw Error('Invalid speech aperture');
 return localC1Sample([-1,0,1],curves.map((_,i)=>sample(i,opening)),width,.08);
}

// Opening derivative of the same local width interpolation. Differentiate
// its harmonic width slopes as well, rather than blending row derivatives.
export function speechApertureOpeningDerivative(opening,width=0){
 if(!Number.isFinite(opening)||!Number.isFinite(width)||opening<-.160001||opening>1||Math.abs(width)>1)throw Error('Invalid speech aperture');
 let k=0;while(k<openings.length-2&&opening>openings[k+1])k++;
 const h=openings[k+1]-openings[k],t=Math.max(0,Math.min(1,(opening-openings[k])/h)),t2=t*t;
 const ys=curves.map((_,i)=>sample(i,opening));
 const dy=curves.map((y,i)=>(6*t2-6*t)*(y[k]-y[k+1])/h+(3*t2-4*t+1)*slopes[i][k]+(3*t2-2*t)*slopes[i][k+1]);
 const d=[ys[1]-ys[0],ys[2]-ys[1]],dd=[dy[1]-dy[0],dy[2]-dy[1]];
 const end=(a,b,da,db)=>{const m=(3*a-b)/2;if(m*a<=0)return 0;if(a*b<0&&Math.abs(m)>3*Math.abs(a))return 3*da;return(3*da-db)/2;};
 const dm=[end(d[0],d[1],dd[0],dd[1]),d[0]*d[1]<=0?0:2*(dd[0]*d[1]**2+dd[1]*d[0]**2)/(d[0]+d[1])**2,end(d[1],d[0],dd[1],dd[0])];
 if(width<=-1)return dy[0];if(width>=1)return dy[2];
 const j=width<=0?0:1,a=j-1,r=.08,delta=dd[j];
 const hermite=(u,v0,v1,m0,m1)=>{const u2=u*u,u3=u2*u;return(2*u3-3*u2+1)*v0+(u3-2*u2+u)*r*m0+(-2*u3+3*u2)*v1+(u3-u2)*r*m1;};
 if(width<a+r)return hermite((width-a)/r,dy[j],dy[j]+delta*r,dm[j],delta);
 if(width>a+1-r)return hermite((width-a-1+r)/r,dy[j+1]-delta*r,dy[j+1],delta,dm[j+1]);
 return dy[j]+(width-a)*delta;
}
