import {isFixedOralPromptPolicy} from './fixed-prompts.mjs';
/** Optional, explicit caption preparation; never inferred from model availability. */
import fs from 'node:fs/promises';
import {separateOralStrategy} from './strategy.mjs';
import path from 'node:path';
import {fileRecord, readJson} from '../photo-pipeline/lib/files.mjs';
import {requireThat} from '../photo-pipeline/lib/errors.mjs';

/** The explicit zero aggregate deadline also applies to its model children.
 * Attempts, caption token count and completion/provenance checks stay bounded.
 * Historical configurations retain their exact 900/1800-second identity. */
export function oralPromptTimeouts(recipe){
  return recipe?.oralObservationTimeoutMs===0
    ? {deadlinePolicy:'attempt-bounded-v1',captionTimeoutSeconds:null,photographTimeoutSeconds:null}
    : {captionTimeoutSeconds:900,photographTimeoutSeconds:1800};
}
export function validOralPromptTimeouts(config){
  return config?.deadlinePolicy==='attempt-bounded-v1'
    ? config.captionTimeoutSeconds===null&&config.photographTimeoutSeconds===null
    : config?.deadlinePolicy===undefined&&config?.captionTimeoutSeconds===900&&config?.photographTimeoutSeconds===1800;
}

export const FIXED_ORAL_PROMPT_POLICY='fixed-natural-lip-pose-v1';
export function validFixedOralPromptConfig(config){
  return config?.schema==='queen.oral-fixed-prompts.v1'&&isFixedOralPromptPolicy(config.instructionPolicy)&&
    validOralPromptTimeouts(config)&&Object.keys(config).every(k=>['schema','instructionPolicy','deadlinePolicy','captionTimeoutSeconds','photographTimeoutSeconds'].includes(k));
}

export async function bindOralPromptExpansion(runtime) {
  const backend = runtime.sources?.oralPromptBackend, python = runtime.executables?.pythonPrompt;
  const selected = runtime.recipe?.oralPromptInstructionPolicy;
  if(isFixedOralPromptPolicy(selected)){
    requireThat(backend===undefined&&python===undefined&&separateOralStrategy(runtime.recipe?.oralStrategy)&&
      runtime.recipe?.flux?.model==='black-forest-labs/flux-3-image-klein','CONFIG',
      'Fixed oral prompts require separate FLUX 3 poses without a PUP backend or pythonPrompt');
    return {schema:'queen.oral-fixed-prompts.v1',instructionPolicy:selected,...oralPromptTimeouts(runtime.recipe)};
  }
  if (backend === undefined && python === undefined && selected === undefined) return null;
  requireThat(backend && python && runtime.recipe?.flux?.model === 'black-forest-labs/flux-3-image-klein',
    'CONFIG', 'Oral caption expansion requires FLUX 3, its explicit backend and pythonPrompt');
  const separated=separateOralStrategy(runtime.recipe?.oralStrategy);
  requireThat(!separated||selected===undefined||selected==='natural-lip-pose-v1','CONFIG','Separate oral acquisition requires natural lip pose captions');
  const instructionPolicy = selected ?? (separated?'natural-lip-pose-v1':'measured-material-short-v1');
  requireThat(['natural-lip-pose-v1', 'measured-material-short-v1', 'parted-lips-material-v1', 'parted-lips-short-speech-v1', 'parted-lips-short-speech-v2', 'parted-lips-short-speech-v3', 'parted-lips-short-speech-v4', 'parted-lips-short-speech-v5'].includes(instructionPolicy),
    'CONFIG', 'Unknown oral prompt instruction policy');
  const {value, record: bound} = await readJson(backend);
  requireThat(value.schema === 'queen.flux3-mlx-pup-backend.v1', 'CONFIG', 'Explicit MLX PUP backend required');
  const root = path.dirname(runtime.sources.expressionFlux);
  const helper = await fileRecord(path.join(root, 'flux3_mlx_prompt.py'));
  const support = await Promise.all(['flux3_prompt.py', 'flux3_backend.py'].map(f => fileRecord(path.join(root, f))));
  // Keep the venv invocation path while authenticating its resolved interpreter.
  const interpreter = await fileRecord(await fs.realpath(python), {executable: true});
  const environment = await fileRecord(path.join(path.dirname(path.dirname(python)), 'pyvenv.cfg'));
  return {schema: 'queen.oral-prompt-expansion.v1', instructionPolicy, backend: bound, helper, support,
    python, interpreter, environment, ...oralPromptTimeouts(runtime.recipe)};
}
