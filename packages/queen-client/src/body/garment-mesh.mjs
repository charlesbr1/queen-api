const need=(v,m)=>{if(!v)throw new RangeError('Queen garment: '+m);};
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
export function validateGarmentRig(r){
 need(r&&Object.keys(r).sort().join(',')==='columns,depth,follow,kind,lateralFeather,maxMotion,rim,rows'&&r.kind==='elastic-collar-v1','rig');
 need(Number.isInteger(r.columns)&&r.columns>=9&&r.columns<=49&&Number.isInteger(r.rows)&&r.rows>=9&&r.rows<=49,'tessellation');
 need(Number.isFinite(r.depth)&&r.depth>=24&&r.depth<=240&&Number.isFinite(r.follow)&&r.follow>=0&&r.follow<=.5,'influence');
 need(Number.isFinite(r.lateralFeather)&&r.lateralFeather>=8&&r.lateralFeather<=128&&Number.isFinite(r.maxMotion)&&r.maxMotion>0&&r.maxMotion<=16,'motion bounds');
 need(Array.isArray(r.rim)&&r.rim.length>=3&&r.rim.length<=33,'rim');let last=-1;
 for(const p of r.rim){need(Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&p[0]>last&&p[0]>=0&&p[0]<=768&&p[1]>=640&&p[1]<=754,'rim point');last=p[0];}return r;
}
function rimAt(r,x){let a=r.rim[0],b=r.rim.at(-1);if(x<=a[0])return a[1];if(x>=b[0])return b[1];for(let i=1;i<r.rim.length;i++)if(x<=r.rim[i][0]){a=r.rim[i-1];b=r.rim[i];break;}return a[1]+(b[1]-a[1])*(x-a[0])/(b[0]-a[0]);}
export function createGarmentMesh(r,rect,shoulderLift){
 validateGarmentRig(r);need(Array.isArray(rect)&&rect.length===4&&rect.every(Number.isFinite)&&rect[1]>=640&&rect[2]>0&&rect[3]>0,'rectangle');
 const [leftEnd,leftLift,rightStart,rightLift]=shoulderLift??[0,0,768,0];
 need([leftEnd,leftLift,rightStart,rightLift].every(Number.isFinite)&&leftEnd>=0&&leftEnd<=384&&
  rightStart>=384&&rightStart<=768&&leftLift>=0&&leftLift<=32&&rightLift>=0&&rightLift<=32,'shoulder adjustment');
 const reference=[],uv=[],weights=[],anchors=[],indices=[];const left=r.rim[0][0],right=r.rim.at(-1)[0];
 for(let j=0;j<r.rows;j++)for(let i=0;i<r.columns;i++){
  const u=i/(r.columns-1),v=j/(r.rows-1),x=rect[0]+u*rect[2],y=rect[1]+v*rect[3],ax=Math.max(left,Math.min(right,x)),ry=rimAt(r,ax);
  const lateral=1-smooth(Math.max(left-x,x-right,0)/r.lateralFeather),vertical=1-smooth(Math.max(0,y-ry)/r.depth);
  // Extend the cloth over the shoulders while keeping the collar and
  // the lower torso registered to their original photograph.
  const leftWeight=1-smooth((x-leftEnd+48)/48),rightWeight=smooth((x-rightStart)/48);
  const lift=(leftLift*leftWeight+rightLift*rightWeight)*(1-smooth((y-775)/110));
  reference.push(x,y-lift);uv.push(u,v);weights.push(r.follow*lateral*vertical);anchors.push(ax,ry);
 }
 for(let j=0;j<r.rows-1;j++)for(let i=0;i<r.columns-1;i++){const a=j*r.columns+i;indices.push(a,a+1,a+r.columns,a+1,a+r.columns+1,a+r.columns);}
 return {rig:r,reference:Float32Array.from(reference),positions:Float32Array.from(reference),uv:Float32Array.from(uv),weights:Float32Array.from(weights),anchors:Float32Array.from(anchors),indices:Uint16Array.from(indices),minimumArea:0,maximumDisplacement:0};
}
export function garmentAnchorOffset(rig,project,x,y,bodyLift){
 const p=project([x/768,y/768]);
 need(p?.length===2&&p.every(Number.isFinite),'projection');
 const max=rig.maxMotion,bound=value=>Math.max(-max,Math.min(max,value));
 return [bound(p[0]*768-x),bound(p[1]*768-y-bodyLift)];
}
export function deformGarmentMesh(m,project,{bodyLift=0}={},contacts=[]){
 need(typeof project==='function'&&Number.isFinite(bodyLift)&&Math.abs(bodyLift)<=16,'pose');const r=m.rig,projected=[];
 // Each column uses one cervical attachment; the torso remains fixed.
 for(let i=0;i<r.columns;i++)projected.push(garmentAnchorOffset(r,project,m.anchors[2*i],m.anchors[2*i+1],bodyLift));
 const limit=(v,max)=>Math.max(-max,Math.min(max,v));
 const attachments=contacts.map(({fabric,skin,weight=1})=>{
  const [x,y]=fabric,collar=project([x/768,y/768]),neck=project([skin[0]/768,skin[1]/768]);
  const dx=limit(collar[0]*768-x,r.maxMotion)*r.follow;
  const dy=limit(collar[1]*768-y-bodyLift,r.maxMotion)*r.follow;
  return {x,y,dx:weight*limit(neck[0]*768-x-dx,38),dy:weight*limit(neck[1]*768-y-bodyLift-dy,16)};
 });
 let maximum=0;
 for(let j=0;j<r.rows;j++)for(let i=0;i<r.columns;i++){
  const k=j*r.columns+i,w=m.weights[k],[dx,dy]=projected[i],x=m.reference[2*k],y=m.reference[2*k+1];
  let mx=w*dx,my=w*dy;
  for(const contact of attachments){
   const support=(1-smooth(Math.abs(x-contact.x)/86))*(1-smooth(Math.abs(y-contact.y)/64));
   mx+=contact.dx*support;
   my+=contact.dy*support;
  }
  m.positions[2*k]=x+mx;
  m.positions[2*k+1]=y+bodyLift+my;
  maximum=Math.max(maximum,Math.hypot(mx,my));
 }
 let area=Infinity;for(let i=0;i<m.indices.length;i+=3){const[a,b,c]=m.indices.subarray(i,i+3),p=m.positions;area=Math.min(area,(p[2*b]-p[2*a])*(p[2*c+1]-p[2*a+1])-(p[2*c]-p[2*a])*(p[2*b+1]-p[2*a+1]));}
 need(area>.01,'folded collar');m.minimumArea=area;m.maximumDisplacement=maximum;return m.positions;
}
