// The reader generates identical shader source for every view of the same
// program. Match it without shipping a second copy of the GLSL.
export function shaderKey(vertex,fragment) {
  let hash=0x811c9dc5;
  for(const source of [vertex,fragment]){
    for(let i=0;i<source.length;i++)hash=Math.imul(hash^source.charCodeAt(i),0x01000193);
  }
  return vertex.length+':'+fragment.length+':'+(hash>>>0).toString(16);
}
