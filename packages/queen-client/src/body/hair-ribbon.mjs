const need=(v,m)=>{if(!v)throw new RangeError('Queen body hair: '+m);};
const smooth=t=>{t=Math.max(0,Math.min(1,t));return t*t*(3-2*t);};
export function validateHairRibbon(h){
 need(h&&Object.keys(h).sort().join(',')==='columns,contactStart,contactStrength,id,image,layer,rows,tipFollow','ribbon fields');
 need(typeof h.id==='string'&&/^[a-z0-9][a-z0-9_-]{0,63}$/.test(h.id)&&typeof h.image==='string'&&/^hair[A-Z][a-zA-Z0-9]*$/.test(h.image),'ribbon identity');
 need(['front','rear'].includes(h.layer),'ribbon layer');
 need(Number.isInteger(h.columns)&&h.columns>=3&&h.columns<=9&&Number.isInteger(h.rows)&&h.rows>=3&&h.rows<=25,'ribbon tessellation');
 need([h.tipFollow,h.contactStart,h.contactStrength].every(v=>Number.isFinite(v)&&v>=0&&v<=1),'ribbon contact');return h;
}
export function createHairRibbon(descriptor,rect){
 validateHairRibbon(descriptor);need(Array.isArray(rect)&&rect.length===4&&rect.every(Number.isFinite)&&rect[1]>=640&&rect[1]<=740&&rect[2]>0&&rect[3]>0&&rect[0]>=0&&rect[0]+rect[2]<=768,'ribbon chart');
 return createRibbonGrid(descriptor,rect);
}
function createRibbonGrid(descriptor,rect){
 const {columns,rows}=descriptor,reference=[],uv=[],indices=[];
 for(let j=0;j<rows;j++)for(let i=0;i<columns;i++){const u=i/(columns-1),v=j/(rows-1);reference.push(rect[0]+u*rect[2],rect[1]+v*rect[3]);uv.push(u,v);}
 for(let j=0;j<rows-1;j++)for(let i=0;i<columns-1;i++){const a=j*columns+i;indices.push(a,a+1,a+columns,a+1,a+columns+1,a+columns);}
 return {descriptor,rect,reference:Float32Array.from(reference),positions:Float32Array.from(reference),uv:Float32Array.from(uv),indices:Uint16Array.from(indices),minimumArea:0};
}
/** Broad photographed locks, not invented individual hairs. The upper row is
 * attached to the actual SDK hair pass. Body contact attenuates tip motion. */
export function deformHairRibbon(ribbon,projectHair,{bodyLift=0}={}){
 const {descriptor:d,reference:r,positions:p}=ribbon,anchors=[];need(typeof projectHair==='function'&&Number.isFinite(bodyLift)&&Math.abs(bodyLift)<=16,'hair pose');
 for(let i=0;i<d.columns;i++){const x=r[2*i],y=r[2*i+1],q=projectHair([x/768,y/768],d.layer);need(q?.length===2&&q.every(Number.isFinite),'hair projection');anchors.push([q[0]*768-x,q[1]*768-y]);}
 for(let j=0;j<d.rows;j++)for(let i=0;i<d.columns;i++){const k=j*d.columns+i,t=j/(d.rows-1),follow=1-(1-d.tipFollow)*smooth(t);p[2*k]=r[2*k]+anchors[i][0]*follow;p[2*k+1]=r[2*k+1]+anchors[i][1]*follow+(1-follow)*bodyLift;}
 return checkHairTriangles(ribbon);
}

export function createFrontHairRibbon(lock) {
 return createRibbonGrid({
  id: lock.id, image: 'hairFront', layer: 'front', columns: 9,
  rows: Math.min(25, Math.ceil(lock.rect[3] / 12) + 1),
  tipFollow: 0, contactStart: 0, contactStrength: 1,
 }, lock.rect);
}

/** The visible join follows the native hair chart. Beyond it the lock settles
 * onto the same animated shoulder mesh that carries the bare skin. */
export function deformFrontHairRibbon(ribbon, contact, projectHair, projectShoulder) {
 const [cx, cy] = contact;
 const shoulder = projectShoulder(contact);
 const shoulderX = shoulder[0] - cx, shoulderY = shoulder[1] - cy;
 const {reference, positions, descriptor: {columns, rows}} = ribbon;
 const seam = 748;
 let changed = false, left = Infinity, right = -Infinity;
 for (let col = 0; col < columns; col++) {
  const x = reference[2 * col];
  const headX = Math.max(0, Math.min(768, x));
  const anchor = projectHair([headX / 768, seam / 768], 'front');
  for (let row = 0; row < rows; row++) {
   const i = 2 * (row * columns + col);
   const y = reference[i + 1], rootY = Math.min(y, seam);
   const head = y < seam ? projectHair([headX / 768, rootY / 768], 'front') : anchor;
   const rest = smooth((y - seam) / (cy - seam));
   const oldX = positions[i], oldY = positions[i + 1];
   positions[i] = x + (head[0] * 768 - headX) * (1 - rest) + shoulderX * rest;
   positions[i + 1] = y + (head[1] * 768 - rootY) * (1 - rest) + shoulderY * rest;
   changed ||= oldX !== positions[i] || oldY !== positions[i + 1];
   left = Math.min(left, positions[i]);
   right = Math.max(right, positions[i]);
  }
 }
 ribbon.changed = changed;
 ribbon.left = left;
 ribbon.right = right;
 return changed || !ribbon.minimumArea ? checkHairTriangles(ribbon) : positions;
}

function checkHairTriangles(ribbon) {
 const {positions: p, indices} = ribbon;
 let minimum = Infinity;
 for (let i = 0; i < indices.length; i += 3) {
  const a = indices[i] * 2, b = indices[i + 1] * 2, c = indices[i + 2] * 2;
  const area = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[c] - p[a]) * (p[b + 1] - p[a + 1]);
  minimum = Math.min(minimum, area);
 }
 need(minimum > .01, 'folded hair ribbon');
 ribbon.minimumArea = minimum;
 return p;
}
