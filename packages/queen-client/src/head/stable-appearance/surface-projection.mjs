const gridSize=16;
const gridByReference=new WeakMap();

export function projectionGrid(reference,indices){
 let byIndices=gridByReference.get(reference);
 if(!byIndices)gridByReference.set(reference,byIndices=new WeakMap());
 let grid=byIndices.get(indices);
 if(grid)return grid;
 let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
 for(let i=0;i<reference.length;i+=2){
  left=Math.min(left,reference[i]);right=Math.max(right,reference[i]);
  top=Math.min(top,reference[i+1]);bottom=Math.max(bottom,reference[i+1]);
 }
 const width=right-left,height=bottom-top;
 const column=x=>Math.max(0,Math.min(gridSize-1,Math.floor((x-left)/width*gridSize)));
 const row=y=>Math.max(0,Math.min(gridSize-1,Math.floor((y-top)/height*gridSize)));
 const cells=Array.from({length:gridSize*gridSize},()=>[]);
 // Keep triangle order at shared edges, including the barycentric tolerance.
 for(let i=0;i<indices.length;i+=3){
  const a=indices[i]*2,b=indices[i+1]*2,c=indices[i+2]*2;
  const x0=column(Math.min(reference[a],reference[b],reference[c])-width*2e-6);
  const x1=column(Math.max(reference[a],reference[b],reference[c])+width*2e-6);
  const y0=row(Math.min(reference[a+1],reference[b+1],reference[c+1])-height*2e-6);
  const y1=row(Math.max(reference[a+1],reference[b+1],reference[c+1])+height*2e-6);
  for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)cells[y*gridSize+x].push(i);
 }
 const packed=cells.map(cell=>Uint32Array.from(cell));
 grid=(x,y)=>packed[row(y)*gridSize+column(x)];
 byIndices.set(indices,grid);
 return grid;
}

/** Bind feature points to the same triangles as the reference photograph.
 * The validated surface is a disk; positive barycentric weights keep each
 * bound point inside its deformed triangle, including between observations.
 */
export function createSurfaceProjector(geometry,vertices,size=768){
 const routes=new Map(),{reference,target,indices}=geometry;
 const candidates=projectionGrid(reference,indices);
 return function project(point,selection){
  const key=point.join(',');let route=routes.get(key);
  if(!route){
   const x=point[0]/size,y=point[1]/size;
   for(const i of candidates(x,y)??[]){
    const ia=indices[i],ib=indices[i+1],ic=indices[i+2],a=ia*2,b=ib*2,c=ic*2;
    const ax=reference[b]-reference[a],ay=reference[b+1]-reference[a+1],bx=reference[c]-reference[a],by=reference[c+1]-reference[a+1];
    const dx=x-reference[a],dy=y-reference[a+1],det=ax*by-ay*bx,v=(dx*by-dy*bx)/det,w=(ax*dy-ay*dx)/det;
    const u=1-v-w;
    if(Math.min(u,v,w)>=-1e-6){
     route={ids:[ia,ib,ic],weights:[u,v,w]};
     if(routes.size<2048)routes.set(key,route);
     break;
    }
   }
  }
  if(!route)throw new RangeError('Reference feature outside certified face surface');
  const result=[0,0];
  // Certified targets are finite. Zero optical mass contributes only zero;
  // keep the exact order and arithmetic of every nonzero contribution.
  for(let s=0;s<3;s++)if(selection.weights[s]!==0)for(let j=0;j<3;j++)for(let d=0;d<2;d++)result[d]+=selection.weights[s]*route.weights[j]*target[(selection.ids[s]*vertices+route.ids[j])*2+d]*size;
  return result;
 };
}
