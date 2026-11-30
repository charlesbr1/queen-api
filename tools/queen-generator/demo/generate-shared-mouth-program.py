"""Rebuild the reviewed shared mouth shader from compact WebGL captures.

Usage: python3 generate-shared-mouth-program.py SHADER_DIR OUTPUT
SHADER_DIR contains the Vesper, Aurélia and Solenne baseline fragment captures.
Update the certified digests only after repeating the GPU pixel comparisons.
"""
import base64
from collections import defaultdict
import gzip
import hashlib
import json
from pathlib import Path
import re
import sys
import textwrap

ids = ['vesper', 'aurelia', None, 'solenne']
shared = ('vesper', 'aurelia', 'solenne')
certified = {'vesper': '7725cd04fc9b25a1e93f90af7a8c41dcae81232b20eecf8160222bf4b79081f5', 'aurelia': 'e0f47c41de5a89a17487fe9f3babe9cf9ae852c0b0e83fbff713bb7c3e49cb0d', 'solenne': '15a48a2525df5445af2be898f6a50b58e802376bb3fab8b3eb7561e17a8f6a33'}
directory, output = map(Path, sys.argv[1:])
original = {name: (directory / f'{name}.frag').read_text() for name in shared}
assert {name: hashlib.sha256(source.encode()).hexdigest() for name, source in original.items()} == certified
assert all(source.isascii() for source in original.values()), 'Shader offsets must match JavaScript string indices'

def chunks(text):
    assert text.startswith('#version 300 es\n')
    text = text.split('\n', 1)[1]
    depth = 0
    start = 0
    for i, char in enumerate(text):
        depth += (char == '{') - (char == '}')
        if not depth and char in ';}':
            yield text[start:i+1].strip()
            start = i + 1
    assert not text[start:].strip()

def signature(source):
    match = re.fullmatch(r'(\w+)\s+(\w+)\(([^)]*)\)\s*([;{].*)', source, re.S)
    if not match:
        return None
    typ, name, parameters, body = match.groups()
    args = [arg.strip() for arg in parameters.split(',')] if parameters else []
    arg_names = [re.search(r'\b(\w+)\s*(?:\[\d*\])?$', arg)[1] for arg in args]
    signature = (name, tuple(re.sub(r'\b'+n+r'\b', '', arg, count=1).strip().replace(' ', '') for arg, n in zip(args,arg_names)))
    return signature, typ, name, parameters, arg_names, body

def union(names):
    globals_ = dict.fromkeys(['uniform int mouthProgramVariant;'])
    functions = defaultdict(dict)
    for name in names:
        for chunk in chunks(variants[name]):
            parsed = signature(chunk)
            if not parsed:
                assert chunk.endswith(';'), chunk[:60]
                globals_[chunk] = None
            elif parsed[-1] != ';':
                assert name not in functions[parsed[0]], parsed[0]
                functions[parsed[0]][name] = parsed[1:]
    # Declare every signature before its uses. The original source has only
    # non-recursive dependencies. Dispatch selects the original bank body.
    declarations, definitions = [], []
    for key, by_name in functions.items():
        typ, name, params, args, _ = next(iter(by_name.values()))
        original_header = f'{typ} {name}({params})'
        if name != 'main':
            declarations.append(original_header + ';')
        bodies = defaultdict(list)
        for item, parts in by_name.items():
            assert parts[0] == typ
            bodies[(parts[2],parts[-1])].append(item)
        if len(bodies) == 1:
            declarations_body = next(iter(bodies))[1]
            definitions.append(original_header + declarations_body)
            continue
        alternatives = []
        for i, ((parameters,body), group) in enumerate(bodies.items()):
            helper = name + '_mouthBank' + str(i)
            definitions.append(f'{typ} {helper}({parameters})' + body)
            invoke = helper + '(' + ','.join(args) + ');'
            statement = invoke + 'return;' if typ == 'void' else 'return ' + invoke
            if i != len(bodies)-1:
                selector = '||'.join(f'mouthProgramVariant=={ids.index(n)}' for n in group)
                statement = 'if('+selector+'){'+statement+'}'
            alternatives.append(statement)
        definitions.append(original_header+'{'+''.join(alternatives)+'}')
    return '#version 300 es\n' + '\n'.join([*globals_, *declarations, *definitions])

def prepare_curves():
    # The emitted literals round to float32 in GLSL. Preserve their bits in
    # the texture and perform the same linear search and mix in highp.
    pattern = re.compile(r'bool (\w+)\(float x,out float y\)\{const vec2 points\[(\d+)\]=vec2\[\d+\]\((.*?)\);.*?return true;\}\}return false;\}')
    rows = ['oralCavityLower0', 'oralCavityLower1', 'oralCavityLower2', 'oralCavityLower3', 'oralCavityLower4', 'oralCavityLower5', 'oralCavityLower6', 'oralCavityLower7', 'oralCavityLower8', 'oralCavityLower9', 'oralMobileLower0', 'oralMobileLower1', 'oralMobileUpper0', 'oralMobileUpper1', 'oralOwnedLower0', 'oralOwnedLower1', 'oralOwnedLower2', 'oralOwnedLower3', 'oralOwnedLower4']
    header = '''
uniform highp sampler2D mouthCurvePoints;
bool mouthTableCurve(int row,float x,out float y){
 vec2 meta=texelFetch(mouthCurvePoints,ivec2(0,row),0).xy;int count=int(meta.x);
 vec2 prior=texelFetch(mouthCurvePoints,ivec2(1,row),0).xy;
 if(x<prior.x||x>meta.y)return false;
 for(int k=2;k<=count;k++){
  vec2 next=texelFetch(mouthCurvePoints,ivec2(k,row),0).xy;
  if(x<=next.x){y=mix(prior.y,next.y,(x-prior.x)/(next.x-prior.x));return true;}
  prior=next;
 }
 return false;
}
'''
    table, shaders = {}, {}
    for name, source in original.items():
        curves = {}
        width = 0
        def put(match):
            nonlocal width
            key, count, points = match.groups()
            count = int(count)
            assert len(re.findall(r'vec2\(([^)]+)\)', points)) == count and key not in curves
            start, end = match.span(3)
            row = rows.index(key)
            curves[key] = [row, start, end]
            width = max(width, count + 1)
            return 'bool '+key+'(float x,out float y){return mouthTableCurve('+str(row)+',x,y);}'
        replaced=pattern.sub(put,source)
        assert len(curves)>=5 and 'const vec2 points[' not in replaced, name
        table[name] = dict(width=width, height=len(rows), curves=list(curves.values()))
        shaders[name]=replaced.replace('precision highp float;', 'precision highp float;'+header,1)
    return shaders, table

def compact_dispatch(shaders):
    def find_function(source, name, types=None):
        values=[]
        for code in chunks(source):
            p=signature(code)
            if p and p[2]==name and p[-1]!=';' and (types is None or p[0][1]==types):
                values.append(code)
        assert len(values)==1,(name,len(values))
        return values[0]

    versions={}
    legacy='(mouthProgramVariant==0||mouthProgramVariant==3)'
    separate_chart='(mouthProgramVariant==1)'
    expansion='outer.x=min(outer.x,live.x-minimumLip);outer.y=max(outer.y,live.y+minimumLip);'
    # Preserve the original branch for each variant, but avoid cloning the
    # complete main shader and inlining its full call tree twice.
    for name in ('main','materialProfileUpperAfterG'):
        prior=find_function(shaders['aurelia'],name)
        assert prior.count('if(!externalLabialActive){'+expansion+'}')==1
        result=prior.replace('if(!externalLabialActive){'+expansion+'}',f'if({legacy}||!externalLabialActive){{'+expansion+'}')
        for n,source in shaders.items():
            expect=prior.replace('if(!externalLabialActive){'+expansion+'}',expansion) if n in ('vesper','solenne') else prior
            assert expect==find_function(source,name),(n,name)
        versions[(name,None)]=result
    view=find_function(shaders['vesper'],'oralSceneView')
    versions[('oralSceneView',None)]=view.replace('if(lowerWhole&&tissue.a>0.&&lw<1.&&uv.z>0.)',f'if(!{separate_chart}&&lowerWhole&&tissue.a>0.&&lw<1.&&uv.z>0.)')
    sample=find_function(shaders['vesper'],'oralSceneSample',('vec2','vec3'))
    versions[('oralSceneSample',('vec2','vec3'))]=sample.replace('vec4 native=oralSceneView(view,p,uv);',f'vec4 native=oralSceneView(view,p,uv);if({separate_chart})native+=(1.-native.a)*oralObservedLowerContext(view,p);')
    soft=find_function(shaders['vesper'],'oralMobileInterIncisal')
    versions[('oralMobileInterIncisal',None)]=soft.replace('oralSceneDomains[row+5]',f'oralSceneDomains[row+({separate_chart}?1:5)]').replace('float tx=x+mix(oralSceneShifts[row+1].x-oralSceneShifts[row+2].x,oralSceneShifts[row+1].z-oralSceneShifts[row+2].z,uv.y);',f'float tx;if({separate_chart}){{vec3 tipDomain=oralSceneDomains[row+2];tx=mix(tipDomain.x,tipDomain.y,uv.x);}}else tx=x+mix(oralSceneShifts[row+1].x-oralSceneShifts[row+2].x,oralSceneShifts[row+1].z-oralSceneShifts[row+2].z,uv.y);')
    output={}
    for n,source in shaders.items():
        for (name,types),replacement in versions.items():
            code=find_function(source,name,types)
            source=source.replace(code,replacement,1)
        output[n]=source
    return output


def factor_fragment(fragment, profiles):
    """Borrow identical runs from whichever certified shader is already in memory."""
    # A string is literal GLSL; an integer is a run length in each source.
    # The profile offsets are relative to the previous borrowed run's start.
    parts = []
    previous = [0] * len(shared)
    cursor = literal = 0
    minimum = 24
    while cursor + minimum <= len(fragment):
        def locate(length):
            run = fragment[cursor:cursor+length]
            return [original[name].find(run) for name in shared]

        locations = locate(minimum)
        if -1 in locations:
            cursor += 1
            continue
        lo, hi = minimum, len(fragment) - cursor
        while lo < hi:
            middle = (lo + hi + 1) // 2
            match = locate(middle)
            if -1 in match:
                hi = middle - 1
            else:
                lo, locations = middle, match
        if literal < cursor:
            parts.append(fragment[literal:cursor])
        parts.append(lo)
        for profile, offset, prior in zip(profiles, locations, previous):
            profile['offsets'].append(offset - prior)
        previous = locations
        cursor += lo
        literal = cursor
    if literal < len(fragment):
        parts.append(fragment[literal:])
    return parts


variants, curves = prepare_curves()
variants = compact_dispatch(variants)
profiles = [dict(curves[name], variant=ids.index(name), offsets=[]) for name in shared]
parts = factor_fragment(union(shared), profiles)
asset = json.dumps({'parts': parts, 'profiles': profiles}, separators=(',', ':')).encode()
packed = base64.b64encode(gzip.compress(asset, mtime=0)).decode()
profiles_by_digest = {certified[name]: i for i, name in enumerate(shared)}
output.write_text(
    '// Generated by tools/queen-generator/demo/generate-shared-mouth-program.py.\n'
    + 'export const sourceLengths = ' + json.dumps([len(original[name]) for name in shared]) + ';\n'
    + 'export const profilesByDigest = ' + json.dumps(profiles_by_digest) + ';\n'
    + 'export const packedProgram =\n  ' + ' +\n  '.join(map(json.dumps, textwrap.wrap(packed, 120))) + ';\n'
)
