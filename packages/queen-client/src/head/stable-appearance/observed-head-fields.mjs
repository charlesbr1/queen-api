import {LIMITS} from './schema.mjs';
import {compileObservedHeadSupports, OBSERVED_HEAD_NODE_LIMIT} from './observed-head-support.mjs';

const CONVENTION='normalized-projected-head-xy-before-roll';
const MAX_DISPLACEMENT=Math.fround(.18);
function exact(value,keys,label){
  if(!value||typeof value!=='object'||![Object.prototype,null].includes(Object.getPrototypeOf(value)))throw new TypeError(`Invalid ${label} envelope`);
  const own=Reflect.ownKeys(value);
  if(own.length!==keys.length||own.some(k=>!keys.includes(k))||keys.some(k=>!Object.hasOwn(Object.getOwnPropertyDescriptor(value,k)??{},'value')))throw new TypeError(`Unknown or missing ${label} property`);
}

/** Compile measured portrait corrections without fitting anatomy at runtime.
 * The codec/build supplies independently derived mesh/model/calibration hashes.
 * Activation requires an explicit, independently bound archive descriptor.
 *
 * Apply after dentalTarget capture and before articulation/roll. The caller
 * reconstructs its baseline targets before each apply; corrections do not
 * accumulate across frames. Returned weights also drive the photographs that
 * authoring registered against these same final transported fields.
 */
export function compileObservedHeadFields(descriptor, vertexCount, expectedBindings) {
  exact(descriptor,['kind','coordinateConvention','vertexCount','bindings','nodes'],'observed head descriptor');
  exact(descriptor.bindings,['meshSha256','modelSha256','calibrationSha256'],'observed head bindings');
  exact(expectedBindings,['meshSha256','modelSha256','calibrationSha256'],'expected head bindings');
  for (const key of ['meshSha256', 'modelSha256', 'calibrationSha256']) {
    if (!/^[a-f0-9]{64}$/.test(expectedBindings?.[key] ?? '') || descriptor?.bindings?.[key] !== expectedBindings[key]) throw new RangeError(`Observed head binding differs: ${key}`);
  }
  if (!Number.isSafeInteger(vertexCount) || vertexCount < 4 || vertexCount > LIMITS.vertices || descriptor.kind !== 'observed-head-fields-v1' || descriptor.coordinateConvention!==CONVENTION || descriptor.vertexCount !== vertexCount || !Array.isArray(descriptor.nodes) || descriptor.nodes.length < 1 || descriptor.nodes.length > OBSERVED_HEAD_NODE_LIMIT) throw new TypeError('Invalid observed head field descriptor');
  const supports=[];
  for(let i=0;i<descriptor.nodes.length;i++){
    const property=Object.getOwnPropertyDescriptor(descriptor.nodes,String(i));
    if(!property||!Object.hasOwn(property,'value'))throw new TypeError('Non-data observed head node array');
    exact(property.value,['support','fields'],'observed head node');supports.push(property.value.support);
  }
  const initialSupport=compileObservedHeadSupports(supports);
  const nodes = descriptor.nodes.map(node => {
    if (!Array.isArray(node.fields) || node.fields.length < 1 || node.fields.length > 3) throw new RangeError('Invalid observed field layers');
    const layers = new Set();
    const frontSum=new Float64Array(vertexCount*2),rearSum=new Float64Array(vertexCount*2);
    const fields = node.fields.map(field => {
      exact(field,['layer','indices','xy'],'observed head field');
      if (!['skin', 'front-hair', 'rear-hair'].includes(field.layer) || layers.has(field.layer)) throw new RangeError('Invalid or duplicate observed field layer');
      layers.add(field.layer);
      if (!(field.indices instanceof Uint16Array || field.indices instanceof Uint32Array) || !(field.xy instanceof Float32Array) || field.xy.length !== field.indices.length * 2 || field.indices.length < 1 || field.indices.length > vertexCount) throw new TypeError('Invalid sparse head field');
      let previous = -1;
      for (let j = 0; j < field.indices.length; j++) {
        if (field.indices[j] <= previous || field.indices[j] >= vertexCount) throw new RangeError('Sparse head indices must be unique and ordered');
        previous = field.indices[j];
        const x=field.xy[2*j],y=field.xy[2*j+1];
        if (!Number.isFinite(x) || !Number.isFinite(y)) throw new RangeError('Nonfinite observed displacement');
        if((x===0&&y===0)||Math.hypot(x,y)>MAX_DISPLACEMENT)throw new RangeError('Empty or excessive observed displacement');
        const sum=field.layer==='rear-hair'?rearSum:frontSum,i=field.indices[j]*2;sum[i]+=x;sum[i+1]+=y;
      }
      return {layer: field.layer, indices: field.indices.slice(), xy: field.xy.slice()};
    });
    for(let i=0;i<vertexCount*2;i+=2){
      const frontExceeds=(frontSum[i]||frontSum[i+1])&&Math.hypot(frontSum[i],frontSum[i+1])>MAX_DISPLACEMENT;
      const rearExceeds=(rearSum[i]||rearSum[i+1])&&Math.hypot(rearSum[i],rearSum[i+1])>MAX_DISPLACEMENT;
      if(frontExceeds||rearExceeds)throw new RangeError('Excessive combined observed displacement');
    }
    return {fields};
  });
  function projection(support){
    const weights = support.weights;
    return {
      weights,
      fork: () => projection(initialSupport.fork()),
      apply(target, rearTarget, yaw, pitch) {
        if (!(target instanceof Float32Array) || !(rearTarget instanceof Float32Array) || target.length !== vertexCount*2 || rearTarget.length !== vertexCount*2 || !Number.isFinite(yaw) || !Number.isFinite(pitch) || Math.abs(yaw) > 1 || Math.abs(pitch) > 1) throw new RangeError('Invalid observed field target/control');
        if (target.buffer === rearTarget.buffer && target.byteOffset < rearTarget.byteOffset + rearTarget.byteLength && rearTarget.byteOffset < target.byteOffset + target.byteLength) throw new RangeError('Observed front/rear targets must not alias');
        // Validate both targets before any mutation, including unsupported poses.
        for(let i=0;i<target.length;i++)if(!Number.isFinite(target[i])||!Number.isFinite(rearTarget[i]))throw new RangeError('Nonfinite observed field target');
        support.evaluate(yaw,pitch);
        for (let n = 0; n < nodes.length; n++) {
          const {fields} = nodes[n],w=weights[n];
          if (w === 0) continue;
          for (const field of fields) {
            const out = field.layer === 'rear-hair' ? rearTarget : target;
            for (let j = 0; j < field.indices.length; j++) {
              const i = field.indices[j]*2;
              const x=Math.fround(out[i]+field.xy[2*j]*w),y=Math.fround(out[i+1]+field.xy[2*j+1]*w);
              if(!Number.isFinite(x)||!Number.isFinite(y))throw new RangeError('Observed field target overflow');
              out[i]=x;out[i+1]=y;
            }
          }
        }
        return weights;
      }
    };
  }
  return projection(initialSupport);
}
