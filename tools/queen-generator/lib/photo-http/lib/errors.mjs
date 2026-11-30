export class TransportError extends Error {
  constructor(code,message,status=500) {super(message);this.name='TransportError';this.code=code;this.status=status;}
}
export function ensure(value,code,message,status=500) {if(!value)throw new TransportError(code,message,status);}
export function publicError(error) {
  return error instanceof TransportError ? {code:error.code,message:error.message} : {code:'LOCAL_FAILURE',message:'Local operation failed; inspect private job logs'};
}
export function generationError(error) {
  if(error?.code==='OBSERVATION_QUALITY')return {code:'OBSERVATION_QUALITY',message:'Native oral observations failed quality checks after bounded retries; no portrait was published'};
  if(error?.code==='ORAL_MATERIAL_QUALITY')return {code:error.code,message:'Separate oral materials failed quality checks after bounded retries; no portrait was published'};
  if(error?.code==='ORAL_MATERIAL_CACHE_MISS')return {code:error.code,message:'No retained material photograph is available for cache-only verification; no portrait was published'};
  if(error?.code==='ORAL_MATERIAL_EXECUTION')return {code:error.code,message:'Separate oral material acquisition failed; inspect private job logs; no portrait was published'};
  const known=new Set(['CANCELLED','TIMEOUT','BUSY','ADAPTER_REQUIRED','DESTINATION_EXISTS','FILE_LIMIT','IMAGE','IMAGE_LIMIT','PACK_INPUT','SYMLINK','HASH_MISMATCH','CHANGED','CACHE_CORRUPT','CACHE_RAW','CACHE_EXPRESSION','CACHE_STABLE','STABLE_QUALITY','STABLE_REPAIR_QUALITY','RESUME_MISMATCH','CONFIG','RUNTIME','SOURCE','WEIGHTS','TEMPLATE','ENV','SANDBOX','RECIPE_HELPER','GUIDE_MODULES','PREPARATION_GATE','NATIVE_NEUTRAL_QUALITY','NATIVE_POSE_QUALITY','CONTRACT','CACHE_GUIDE','VISION','FIT','MEDIA','COMPILE','CHILD_FAILED','SPAWN_FAILED','IO_ERROR','INVALID_JSON']);
  return {code:known.has(error?.code)?error.code:'GENERATION_FAILED',message:'Local head job failed; inspect private job logs'};
}
