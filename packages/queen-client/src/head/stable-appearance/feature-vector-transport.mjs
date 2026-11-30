/** Same four feature-frame conversions as the point oracle, without temporary
 * points. Do not multiply the transforms together: their rounding order is part
 * of the retained numerical result. Only invariant denominators are prepared. */
export function prepareFeatureVectorTransport(reference,canthal,current,target){
 const [r0,r1,r2,r3]=reference,[c0,c1,c2,c3]=canthal,[n0,n1,n2,n3]=current,[t0,t1,t2,t3]=target;
 const cd=c2**2+c3**2,td=t2**2+t3**2;
 const map=(x,y,out)=>{
  const ax=r0+x*r2-y*r3,ay=r1+x*r3+y*r2,bx=ax-c0,by=ay-c1;
  const cx=(bx*c2+by*c3)/cd,cy=(by*c2-bx*c3)/cd;
  const dx=n0+cx*n2-cy*n3,dy=n1+cx*n3+cy*n2,ex=dx-t0,ey=dy-t1;
  out[0]=(ex*t2+ey*t3)/td;out[1]=(ey*t2-ex*t3)/td;return out;
 };
 const zero=map(0,0,[0,0]);
 return (x,y,out)=>{map(x,y,out);out[0]-=zero[0];out[1]-=zero[1];return out;};
}
