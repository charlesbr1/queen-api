// Keep the certified GLSL program key used by the player. The build lowers
// its repeated searches into one loop per storage layout before translating.
const certified = new Map([
  ['396:79099:ebc71adc', 'shared'],
  ['396:70662:afed35e3', 'seoyeon'],
  ['396:77767:6dcda3f5', 'mariana'],
  ['396:75970:eb568da', 'livia'],
  ['396:76305:7c0eb3f', 'livia'],
  ['396:79458:b63188a8', 'shared'],
  ['396:70997:c46889fc', 'seoyeon'],
  ['396:78102:41800d22', 'mariana'],
  ['396:79693:b7741c6a', 'shared'],
  ['396:71232:d2db9094', 'seoyeon'],
  ['396:78337:82d62ba6', 'mariana'],
  ['396:76540:b2465e95', 'livia'],
]);

function definition(source, name) {
  const found = new RegExp('\\b\\w+ '+name+'\\([^()]+\\)\\{').exec(source);
  if (!found) throw Error('Missing oral function '+name);
  let end = found.index + found[0].length;
  let depth = 1;
  while (depth && end < source.length) {
    const char = source[end++];
    depth += Number(char === '{') - Number(char === '}');
  }
  if (depth) throw Error('Unclosed oral function '+name);
  return source.slice(found.index, end);
}

function replace(source, before, after) {
  if (source.split(before).length !== 2) throw Error('Mouth shader source differs: '+before.slice(0, 80));
  return source.replace(before, after);
}

function cases(source, name) {
  return [...definition(source, name).matchAll(/if\(id==(\d+)\)return (\w+)\(x,(?:cuts\.)?y\);/g)];
}

function switchCases(mapping, assignment) {
  return mapping.map(([,id, name]) => `case ${id}: ${assignment(name)} break;`).join('');
}

function marginPoints(source, name) {
  const rows = [...definition(source, name).matchAll(/if\(id==(\d+)\)\{float left=1\.-smoothstep\(([^,]+),([^,]+),x\),right=smoothstep\(([^,]+),([^,]+),x\);return left\+right-left\*right;\}/g)];
  if (rows.map(row => row[1]).join() !== '11,13,15,17,19') throw Error('Unexpected oral margin rows');
  return rows.map(row => row.slice(2));
}

function compactIndividual(source, profile) {
  const points = [], contours = new Map();
  const owners = cases(source, 'oralOwnedLowerCut');
  const cavity = cases(source, 'oralSourceCavityCuts');
  if (owners.length !== 5 || cavity.length !== (profile === 'livia' ? 0 : 2)) throw Error('Unexpected oral contour rows');
  const names = [...owners.map(row => row[2]), ...cavity.map(row => row[2]).sort()];
  for (const name of names) {
    const [,count, list] = /const vec2 points\[(\d+)\]=vec2\[\d+\]\((.*?)\);/.exec(definition(source, name));
    const knots = [...list.matchAll(/vec2\([^()]+\)/g)].map(([point]) => point);
    if (knots.length !== Number(count)) throw Error('Incomplete oral contour '+name);
    contours.set(name, `base=${points.length}; count=${count};`);
    points.push(...knots);
  }
  const helper = `bool oralPackedContour(int base,int count,float x,out float y){
    const vec2 points[${points.length}]=vec2[${points.length}](${points.join(',')});
    if(x<points[base].x||x>points[base+count-1].x)return false;
    for(int k=1;k<count;k++){
      vec2 a=points[base+k-1],b=points[base+k];
      if(x<=b.x){y=mix(a.y,b.y,(x-a.x)/(b.x-a.x));return true;}
    }
    return false;
  }`;
  const first = definition(source, names[0]);
  source = replace(source, first, helper+'\n'+first);
  let cut = definition(source, 'oralSourceCavityCuts');
  source = replace(source, cut, 'bool oralPackedContour(int base,int count,float x,out float y);\n'+cut);
  source = replace(source, definition(source, 'oralOwnedLowerCut'), `bool oralOwnedLowerCut(int row,float x,out float y){
    int base=0,count=0;
    switch(oralSceneCurveRows[row]){ ${switchCases(owners, name => contours.get(name))} default:return false; }
    return oralPackedContour(base,count,x,y);
  }`);
  if (cavity.length) {
    let next = cut;
    for (const [branch] of cavity) next = replace(next, branch, '');
    next = replace(next, 'int n=0;', `int base=0,count=0;switch(id){ ${switchCases(cavity, name => contours.get(name))} }if(count>0)return oralPackedContour(base,count,x,cuts.y);int n=0;`);
    source = replace(source, cut, next);
  }
  if (profile === 'seoyeon') return source;

  const margins = marginPoints(source, 'oralMobileLowerMargin');
  const edges = margins.flatMap(([a,b,c,d]) => [`vec2(${a},${b})`,`vec2(${c},${d})`]);
  source = replace(source, definition(source, 'oralMobileLowerMargin'), `float oralMobileLowerMargin(int row,float x){
    int id=oralSceneCurveRows[row];
    if(id<11||id>19||(id%2)==0)return 0.;
    const vec2 edges[10]=vec2[10](${edges.join(',')});
    vec2 a=edges[id-11],b=edges[id-10];
    float left=1.-smoothstep(a.x,a.y,x),right=smoothstep(b.x,b.y,x);
    return left+right-left*right;
  }`);
  const join = definition(source, 'oralLowerTissueJoin');
  const pairs = [...join.matchAll(/if\(id==(\d+)\)return x<([^?]+)\?vec2\(([^)]+)\):vec2\(([^)]+)\);/g)];
  if (pairs.map(row => row[1]).join() !== '0,2,4,6,8' || pairs.some(([, , x, a]) => x !== a.split(',')[0])) throw Error('Unexpected oral join rows');
  const joins = pairs.flatMap(([, , , a, b]) => [`vec2(${a})`,`vec2(${b})`]);
  return replace(source, join, `vec2 oralLowerTissueJoin(int row,float x){
    int id=oralSceneCurveRows[row];
    if(id<0||id>8||(id%2)!=0)return vec2(0.);
    const vec2 joins[10]=vec2[10](${joins.join(',')});
    vec2 left=joins[id];
    return x<left.x?left:joins[id+1];
  }`);
}

function compactShared(source) {
  const rows = (name, bank) => cases(source, name+'_mouthBank'+bank);
  const select = name => {
    const [,row] = /return mouthTableCurve\((\d+),x,y\);/.exec(definition(source, name));
    return 'curve='+row+';';
  };
  const cavity = [0,1].map(bank => switchCases(rows('oralSourceCavityCuts', bank), select));
  source = replace(source, definition(source, 'oralSourceCavityCuts'), `bool oralSourceCavityCuts(int row,float x,inout vec2 cuts){
    int id=oralSceneCurveRows[row],curve=-1;
    if(mouthProgramVariant==0){ switch(id){${cavity[0]}} }
    else if(mouthProgramVariant==1){ switch(id){${cavity[1]}} }
    if(curve<0)return true;
    return mouthTableCurve(curve,x,cuts.y);
  }`);
  const owner = [0,1].map(bank => switchCases(rows('oralOwnedLowerCut', bank), select));
  source = replace(source, definition(source, 'oralOwnedLowerCut'), `bool oralOwnedLowerCut(int row,float x,out float y){
    int id=oralSceneCurveRows[row],curve=-1;
    if(mouthProgramVariant==0||mouthProgramVariant==3){ switch(id){${owner[0]}} }
    else { switch(id){${owner[1]}} }
    if(curve<0)return false;
    return mouthTableCurve(curve,x,y);
  }`);
  const live = definition(source, 'oralMobileLive_mouthBank1');
  const domains = [...live.matchAll(/if\(slot==(\d+)\)\{float x=mix\(([^,]+),([^,]+),uv.x\),a=0\.,b=0\.;if\(!oralMobileUpper\d\(x,a\)\|\|!oralMobileLower\d\(x,b\)/g)];
  if (domains.map(row => row[1]).join() !== '0,1') throw Error('Unexpected mobile oral slots');
  source = replace(source, definition(source, 'oralMobileLive'), `vec4 oralMobileLive(int row,vec3 uv){
    if(mouthProgramVariant==0||mouthProgramVariant==3||uv.z<=0.||uv.x<=0.||uv.x>=1.||uv.y<0.||uv.y>1.)return vec4(0.);
    int slot=oralMobileSlot(row);
    if(slot!=0&&slot!=1)return vec4(0.);
    vec2 domain=slot==0?vec2(${domains[0].slice(2).join(',')}):vec2(${domains[1].slice(2).join(',')});
    float x=mix(domain.x,domain.y,uv.x),a=0.,b=0.;
    if(!mouthTableCurve(12+slot,x,a)||!mouthTableCurve(10+slot,x,b)||b<=a)return vec4(0.);
    return oralMobileSource(row,vec2(x,mix(a,b,uv.y)));
  }`);
  const edges = [0,1].flatMap(bank => marginPoints(source, 'oralMobileLowerMargin_mouthBank'+bank))
    .map(row => `vec4(${row.join(',')})`);
  return replace(source, definition(source, 'oralMobileLowerMargin'), `float oralMobileLowerMargin(int row,float x){
    int id=oralSceneCurveRows[row];
    if(id<11||id>19||(id%2)==0)return 0.;
    const vec4 edges[10]=vec4[10](${edges.join(',')});
    vec4 bounds=edges[(id-11)/2+(mouthProgramVariant==0?0:5)];
    float left=1.-smoothstep(bounds.x,bounds.y,x),right=smoothstep(bounds.z,bounds.w,x);
    return left+right-left*right;
  }`);
}

export function compactMouthSource(source, key) {
  const profile = certified.get(key);
  if (!profile) return source;
  source = profile === 'shared' ? compactShared(source) : compactIndividual(source, profile);
  if (profile === 'seoyeon') return source;
  source = source.replaceAll('oralSceneView(int view,vec2 p,vec3 uv)', 'oralSceneView(int view,vec2 p,vec3 uv,vec4 incisal)');
  source = replace(source, 'vec4 soft=oralMobileInterIncisal(view,uv);', 'vec4 soft=incisal;');
  source = replace(source, 'vec4 native=oralSceneView(view,p,uv);', 'vec4 incisal=oralMobileInterIncisal(view,uv);vec4 native=oralSceneView(view,p,uv,incisal);');
  return replace(source, 'native+=(1.-native.a)*oralMobileInterIncisal(view,uv);', 'native+=(1.-native.a)*incisal;');
}
