/** Optional portrait refinements. Disabled features preserve the base surface;
 * unknown keys fail before any GPU allocation. */
const keys=['volume','tissue','oralSpace','hairEdges'];
export function resolvePortraitRefinements(options,enabled=true){
 if(options!==undefined&&(options===null||typeof options!=='object'||Array.isArray(options)))throw new TypeError('Invalid portrait refinements');
 for(const [key,value]of Object.entries(options??{}))if(!keys.includes(key)||typeof value!=='boolean')throw new TypeError('Invalid portrait refinement: '+key);
 return Object.freeze(Object.fromEntries(keys.map(key=>[key,enabled&&(options?.[key]??true)])));
}
