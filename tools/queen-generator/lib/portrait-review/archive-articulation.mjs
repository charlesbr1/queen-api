import {readFile} from 'node:fs/promises';
import {decodeQueenContainerChunkV2, parseQueenContainerV2, QUEEN_V2_CHUNK_KIND} from '../../../../packages/queen-client/src/head/nodal2d/container-v2.mjs';
import {validateSpeechOpeningResponse} from '../../../../packages/queen-client/src/head/stable-appearance/speech-opening-response.mjs';
import {sha} from '../photo-pipeline/lib/files.mjs';

export async function archiveArticulationResponse(file, expectedSha256) {
  const bytes = await readFile(file);
  if (sha(bytes) !== expectedSha256) throw Error('Review archive bytes differ');
  const manifest = parseQueenContainerV2(bytes).chunks[0];
  if (manifest?.kind !== QUEEN_V2_CHUNK_KIND.manifest || manifest.logicalByteLength > 8 * 1024 * 1024)
    throw Error('Bounded review archive manifest required');
  const decoded = await decodeQueenContainerChunkV2(manifest);
  const doc = JSON.parse(new TextDecoder('utf-8', {fatal:true}).decode(decoded));
  return validateSpeechOpeningResponse(doc.portrait?.calibration?.speechOpeningResponse);
}
