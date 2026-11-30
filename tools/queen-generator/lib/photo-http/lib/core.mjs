import path from 'node:path';
import {pathToFileURL,fileURLToPath} from 'node:url';
import {noLinks} from './files.mjs';
import {ensure} from './errors.mjs';

// Relative layout works after integration next to lib/photo-pipeline. Standalone
// sidecars select the actual local core with QUEEN_HEAD_CORE; no checkout path is
// baked into delivered code. Importing it performs no Python/model inference.
let loaded,loadedPath;
export async function loadCore() {
  const selected=process.env.QUEEN_HEAD_CORE??fileURLToPath(new URL('../../photo-pipeline/index.mjs',import.meta.url));
  ensure(path.isAbsolute(selected)&&path.extname(selected)==='.mjs'&&!selected.includes('\0'),'CORE_UNAVAILABLE','Supply the local ESM head core via QUEEN_HEAD_CORE');
  if(!loaded||selected!==loadedPath) {
    await noLinks(selected);
    const api=await import(pathToFileURL(selected).href);
    ensure(typeof api.generateQueenHead==='function'&&typeof api.loadLocalManifest==='function'&&Array.isArray(api.STAGES),'CORE_UNAVAILABLE','Local head core API is unavailable');
    loadedPath=selected;loaded=api;
  }
  return loaded;
}
export async function generateQueenHead(options) {return (await loadCore()).generateQueenHead(options);}
