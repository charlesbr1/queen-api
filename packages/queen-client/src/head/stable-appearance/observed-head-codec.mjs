import {hairCoverageKeys,compileObservedHairCoverage} from './observed-hair-coverage.mjs';
import {exactObservedObject as exact, validateObservedHeadOptions} from './observed-head-bindings.mjs';
import {compileObservedHeadSupports, OBSERVED_HEAD_NODE_LIMIT} from './observed-head-support.mjs';

const need = (ok, message) => {if (!ok) throw new RangeError(message);};
const fieldKeys = ['kind', 'coordinateConvention', 'vertexCount', 'bindings', 'nodes'];
const photoKeys = ['kind', 'bindings', 'fieldsSha256', 'materialSha256', 'patches'];
const patchKeys = ['nodeIndex', 'layer', 'sourceSha256', 'provenanceSha256', 'transportSha256', 'chartSize', 'crop', 'encoding', 'pixels', 'sampling', 'coverageRole', 'composite'];
const pairedKeys = ['kind', 'coordinateConvention', 'originPixelCenter', 'spacingPixels', 'size', 'encoding', 'values'];
export const OBSERVED_HEAD_LIMITS = Object.freeze({patches: 8, nodes: OBSERVED_HEAD_NODE_LIMIT, payloads: OBSERVED_HEAD_NODE_LIMIT*3*2+8*2, pixelsBytes: 32 * 1024 * 1024, mapsBytes: 16 * 1024 * 1024, grid: 512});

function envelope(head, vertexCount) {
  exact(head, ['kind', 'fields', 'photographs', 'bindingOptions'], 'observed head correction');
  need(head.kind === 'observed-head-corrections-v1', 'Unsupported observed head correction');
  validateObservedHeadOptions(head.bindingOptions);
  exact(head.fields, fieldKeys, 'observed fields');
  need(head.fields.vertexCount === vertexCount && Array.isArray(head.fields.nodes) && head.fields.nodes.length >= 1 && head.fields.nodes.length <= OBSERVED_HEAD_LIMITS.nodes, 'Observed field count mismatch');
  const supports=[];
  for(let i=0;i<head.fields.nodes.length;i++){
    const property=Object.getOwnPropertyDescriptor(head.fields.nodes,String(i));
    need(property&&Object.hasOwn(property,'value'),'Non-data observed head node array');
    exact(property.value,['support','fields'],'observed field node');supports.push(property.value.support);
  }
  compileObservedHeadSupports(supports);
  exact(head.photographs, photoKeys, 'observed photographs');
  const fieldsOnly=head.photographs.kind==='observed-head-no-photographs-v1';
  need(Array.isArray(head.photographs.patches) && (fieldsOnly?head.photographs.patches.length===0:head.photographs.patches.length>=1&&head.photographs.patches.length<=8), 'Observed photo count mismatch');
}

/** Decode bounded flat payloads. Anatomical/map checks run in their compilers. */
export async function decodeObservedHead(head, {vertexCount, chartSize, array, binary}) {
  envelope(head, vertexCount);
  const fields = {...head.fields, nodes: []};
  for (const node of head.fields.nodes) {
    exact(node, ['support', 'fields'], 'observed field node');
    need(Array.isArray(node.fields) && node.fields.length >= 1 && node.fields.length <= 3, 'Observed field layer count');
    const layers = [];
    for (const f of node.fields) {
      exact(f, ['layer', 'indices', 'xy'], 'observed field');
      exact(f.indices, ['type', 'count', 'chunk'], 'observed field indices');
      exact(f.xy, ['type', 'count', 'chunk'], 'observed field displacement');
      const count = f.indices.count;
      need(Number.isSafeInteger(count) && count >= 1 && count <= vertexCount && ['u16le', 'u32le'].includes(f.indices.type) && f.xy.type === 'f32le' && f.xy.count === count * 2, 'Invalid observed sparse field payload');
      layers.push({layer: f.layer, indices: await array(f.indices.chunk, count, f.indices.type === 'u16le' ? Uint16Array : Uint32Array), xy: await array(f.xy.chunk, count * 2, Float32Array)});
    }
    fields.nodes.push({support: node.support, fields: layers});
  }
  let pixelBytes = 0, mapBytes = 0;
  const photographs = {...head.photographs, patches: []};
  for (const patch of head.photographs.patches) {
    exact(patch, [...patchKeys,...(Object.hasOwn(patch,'support')?['support']:[]),...(Object.hasOwn(patch,'nativeHairCoverage')?['nativeHairCoverage']:[])], 'observed photograph');
    need(Array.isArray(patch.chartSize) && patch.chartSize.length === 2 && patch.chartSize.every((x, i) => x === chartSize[i]), 'Observed photo chart differs');
    const crop = patch.crop;
    need(Array.isArray(crop) && crop.length === 4 && crop.every(Number.isSafeInteger) && crop[0] >= 0 && crop[1] >= 0 && crop[2] > 0 && crop[3] > 0 && crop[0] + crop[2] <= chartSize[0] && crop[1] + crop[3] <= chartSize[1], 'Invalid observed photo crop');
    const bytes = crop[2] * crop[3] * 4;
    pixelBytes += bytes; need(pixelBytes <= OBSERVED_HEAD_LIMITS.pixelsBytes, 'Observed photo resource limit');
    exact(patch.pixels, ['chunk', 'bytes'], 'observed photo pixels');
    need(patch.pixels.bytes === bytes, 'Observed photo payload dimensions mismatch');
    let sampling;
    if (patch.sampling?.kind === 'reference-chart-v1') {
      exact(patch.sampling, ['kind'], 'observed reference sampling'); sampling = {...patch.sampling};
    } else {
      const nativeDomain=patch.sampling.kind==='paired-native-confidence-transport-v2';
      exact(patch.sampling, [...pairedKeys,...(nativeDomain?['nativeDomain']:[])], 'observed paired sampling');
      need(patch.sampling.kind === 'paired-reference-transport-v1'||nativeDomain, 'Unknown observed sampling');
      const s = patch.sampling, size = s.size;
      need(Array.isArray(size) && size.length === 2 && size.every(x => Number.isSafeInteger(x) && x >= 2 && x <= OBSERVED_HEAD_LIMITS.grid), 'Observed map dimensions');
      const count = size[0] * size[1] * 2;
      mapBytes += count * 4; need(mapBytes <= OBSERVED_HEAD_LIMITS.mapsBytes, 'Observed map resource limit');
      exact(s.values, ['type', 'count', 'chunk'], 'observed map values');
      need(s.values.type === 'f32le' && s.values.count === count, 'Observed map length mismatch');
      sampling = {...s, values: await array(s.values.chunk, count, Float32Array)};
      if(nativeDomain){
        const domain=s.nativeDomain;exact(domain,['kind','sourceSha256','reviewSha256','crop','encoding','pixels'],'observed native sampling domain');
        need(domain.kind==='native-observed-sampling-domain-v1'&&domain.sourceSha256===patch.sourceSha256&&/^[a-f0-9]{64}$/.test(domain.reviewSha256)&&domain.encoding==='u8-validity','Unknown native sampling domain');
        need(Array.isArray(domain.crop)&&domain.crop.length===4&&domain.crop.every((v,i)=>v===crop[i]),'Native sampling domain crop differs');
        const count=crop[2]*crop[3];pixelBytes+=count;need(pixelBytes<=OBSERVED_HEAD_LIMITS.pixelsBytes,'Observed native domain resource limit');
        exact(domain.pixels,['chunk','bytes'],'native sampling domain pixels');need(domain.pixels.bytes===count,'Native sampling domain payload dimensions mismatch');
        sampling.nativeDomain={...domain,pixels:await binary(domain.pixels.chunk,count)};
      }
    }
    let nativeHairCoverage;
    if(Object.hasOwn(patch,'nativeHairCoverage')){
      const c=patch.nativeHairCoverage;exact(c,hairCoverageKeys(c),'native hair coverage');
      need(Array.isArray(c.crop)&&c.crop.length===4&&c.crop.every(Number.isSafeInteger)&&c.crop[2]>2&&c.crop[3]>2&&c.crop[2]<=chartSize[0]&&c.crop[3]<=chartSize[1],'Invalid coverage dimensions');
      const count=c.crop[2]*c.crop[3];pixelBytes+=count*5;need(pixelBytes<=OBSERVED_HEAD_LIMITS.pixelsBytes,'Observed coverage resource limit');
      exact(c.pixels,['chunk','bytes'],'native coverage pixels');exact(c.confidence,['chunk','bytes'],'native coverage confidence');
      need(c.pixels.bytes===count*4&&c.confidence.bytes===count,'Native coverage payload dimensions mismatch');
      nativeHairCoverage=compileObservedHairCoverage({...c,pixels:await binary(c.pixels.chunk,count*4),confidence:await binary(c.confidence.chunk,count)},{sourceSha256:patch.sourceSha256,chartSize});
    }
    photographs.patches.push({...patch, pixels: await binary(patch.pixels.chunk, bytes), sampling,...(nativeHairCoverage?{nativeHairCoverage}:{})});
  }
  return {...head, fields, photographs};
}

/** Container-owned references only: local paths never enter a .queen. */
export function encodeObservedHead(head, {vertexCount, add, encodeArray}) {
  envelope(head, vertexCount);
  const fields = {...head.fields, nodes: head.fields.nodes.map(node => ({support: node.support, fields: node.fields.map(f => ({layer: f.layer,
    indices: {type: f.indices instanceof Uint16Array ? 'u16le' : 'u32le', count: f.indices.length, chunk: add(encodeArray(f.indices))},
    xy: {type: 'f32le', count: f.xy.length, chunk: add(encodeArray(f.xy))}}))}))};
  const photographs = {...head.photographs, patches: head.photographs.patches.map(p => ({...p,
    pixels: {chunk: add(p.pixels), bytes: p.pixels.byteLength},
    ...(p.nativeHairCoverage?{nativeHairCoverage:{...p.nativeHairCoverage,pixels:{chunk:add(p.nativeHairCoverage.pixels),bytes:p.nativeHairCoverage.pixels.byteLength},confidence:{chunk:add(p.nativeHairCoverage.confidence),bytes:p.nativeHairCoverage.confidence.byteLength}}}:{}),
    sampling: p.sampling.kind === 'reference-chart-v1' ? {...p.sampling} : {...p.sampling, values: {type: 'f32le', count: p.sampling.values.length, chunk: add(encodeArray(p.sampling.values))},...(p.sampling.nativeDomain?{nativeDomain:{...p.sampling.nativeDomain,pixels:{chunk:add(p.sampling.nativeDomain.pixels),bytes:p.sampling.nativeDomain.pixels.byteLength}}}:{})}
  }))};
  return {...head, fields, photographs};
}
