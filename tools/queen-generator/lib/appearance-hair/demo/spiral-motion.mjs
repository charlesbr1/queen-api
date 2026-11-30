// Three outward turns, one complete pass along the extreme angles, then
// three inward turns. The polar square reaches combined yaw/pitch extremes.
export function spiralMotion(elapsedMs){
 const turn=8000,outward=3*turn,boundary=turn,cycle=7*turn,t=((elapsedMs%cycle)+cycle)%cycle;
 const radius=t<outward?(1-Math.cos(Math.PI*t/outward))/2:t<outward+boundary?1:(1+Math.cos(Math.PI*(t-outward-boundary)/outward))/2;
 const phase=2*Math.PI*t/turn;
 // Slow to zero angular speed at the square's corners to avoid a sharp turn.
 const angle=phase+Math.sin(4*phase)/4,c=Math.cos(angle),s=Math.sin(angle),scale=Math.max(Math.abs(c),Math.abs(s));
 return{yaw:radius*c/scale,pitch:radius*s/scale};
}
