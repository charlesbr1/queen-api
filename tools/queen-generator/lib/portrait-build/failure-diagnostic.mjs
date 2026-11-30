import {readNativeCommandFailures} from '../photo-pipeline/lib/native-command-evidence.mjs';
import path from 'node:path';
import {readNativeCaptionFramingFailure} from '../photo-pipeline/lib/native-prompt-expansion.mjs';
import {nativeSelectionRoles,summarizeNativeSelection,readNativeStageQuality,readNativeInitialQuality} from './native-quality-summary.mjs';
import fs from 'node:fs/promises';
import {readJson, fingerprint, noLinks, within} from '../photo-pipeline/lib/files.mjs';
import {safeError, requireThat} from '../photo-pipeline/lib/errors.mjs';
import {summarizeObservationQuality} from './quality-summary.mjs';

/** Preserve local evidence without laundering child stderr into the public API.
 * A stage names where failure was detected; it does not prove its root cause.
 */
export async function failureDiagnostic({out, nativeRoot, stage, error, evidence}) {
  const result = {
    schema: 'queen.portrait-failure.v1', stage, error: {code: error.code, message: error.message},
    evidenceKind: evidence.kind, compiled: false, rendered: false, visualAccepted: false,
    manualInterventionRequired: true, proofs: [], evidenceUnavailable: [],
    nextAction: 'Inspect the recorded refusal at its producing stage; preserve all accepted observations. No acceptance threshold may be lowered.',
  };
  for (const [kind, file] of [
    ['native-journal', path.join(nativeRoot, 'head-job.json')],
    ['oral-quality', path.join(out, 'oral/quality-report.json')],
  ]) {
    try {
      const {record, value} = await readJson(file, {limit: 16 * 1024 * 1024});
      result.proofs.push({kind, ...record});
      if (kind === 'oral-quality') {
        result.observations = summarizeObservationQuality(value);
        // A caption timeout can follow real quality refusals. Authenticate its
        // separate evidence before attributing the terminal stop to the model
        // runtime; do not mistake it for exhausted photographic quality slots.
        for (const [field, phase] of [['failedPromptExpansion', 'prompt-expansion'], ['failedAcquisition', 'photographic-acquisition']]) {
          const expected = value[field], proofKind = 'oral-' + phase + '-failure';
          if (!expected) continue;
          try {
            requireThat(typeof expected.path === 'string' && path.isAbsolute(expected.path) &&
              within(path.join(out, 'oral'), expected.path), 'CACHE_CORRUPT', 'Oral failure proof escaped its job');
            const {record: proof, value: failure} = await readJson(expected.path, {expected, limit: 64 * 1024});
            const type = failure.type ?? failure.error?.type;
            const reason = type === 'TimeoutExpired' ? 'deadline-exceeded' : type === 'KeyboardInterrupt' ? 'interrupted' :
              type === 'CalledProcessError' ? 'child-failed' : 'runtime-failure';
            result.proofs.push({kind: proofKind, ...proof});
            result.technicalFailures ??= [];
            result.technicalFailures.push({phase, reason, proof,
              ...(value.frames.some(f => f.key === value.current?.key) ? {role: value.current.key} : {})});
          } catch (failure) {
            result.evidenceUnavailable.push({kind: proofKind, error: safeError(failure).code});
          }
        }
      } else {
        requireThat(value.sha256 === fingerprint(value.state),'CACHE_CORRUPT','Native journal checksum differs');
        result.native = {status:value.state.status,completedStages:value.state.completed?.map(row=>row.stage)??[]};
        const terminal=value.state.failures?.at(-1);
        if(['failed','cancelled'].includes(value.state.status)&&terminal?.stage===stage&&terminal.code===error.code&&
           (terminal.commandEvidence||terminal.commandEvidenceUnavailable)){
          try{
            const commands=await readNativeCommandFailures(nativeRoot,terminal);
            result.technicalFailures??=[];result.technicalFailures.push(...commands);
            for(const command of commands)for(const [role,proof] of Object.entries({lifecycle:command.proof,...command.logs}))
              result.proofs.push({kind:'native-command-'+role,...proof,acceptedStage:false});
          }catch(e){result.evidenceUnavailable.push({kind:'native-command-failure',error:safeError(e).code});}
        }
        // An oral/calibration/assembly failure must not erase upstream first-pass
        // and retry outcomes. Reuse the same sealed-input reader as success;
        // one damaged stage remains unavailable without blessing its counts.
        for(const [nativeStage,key] of [['visionRaw','head'],['visionExpressions','expressions']]){
          if(!result.native.completedStages.includes(nativeStage))continue;
          try {
            const summary=await readNativeStageQuality(nativeRoot,value.state,nativeStage);
            result.native.quality??={};result.native.quality[key]=summary;
          }catch(e){result.evidenceUnavailable.push({kind:nativeStage+'-completed-summary',error:safeError(e).code});}
        }
        // Failed stages are not in the accepted inventory. Link their immutable
        // refusal files by digest, without promoting them to accepted evidence.
        for (const [stageName,name] of [['visionRaw','neutral-selection.failed.json'],['visionExpressions','selection.failed.json']]) {
          const stageRoot=path.join(nativeRoot,'stages',stageName);
          let entries;
          try {await noLinks(stageRoot);entries=await fs.readdir(stageRoot,{withFileTypes:true});}
          catch (e) {if(e.code==='ENOENT')continue;throw e;}
          requireThat(entries.length<=64,'FILE_LIMIT','Unbounded failed stage history');
          for (const entry of entries) {
            if(!entry.isDirectory()||!/^[a-f0-9-]{36}$/.test(entry.name))continue;
            const file=path.join(stageRoot,entry.name,'output',name);
            try {
              const {record:proof,value:refusal}=await readJson(file,{limit:16*1024*1024});
              result.proofs.push({kind:stageName+'-refusal',...proof,acceptedStage:false});
              result.native.refusals??=[];
              let summary;
              try {const expected=await nativeSelectionRoles(nativeRoot,value.state,stageName);summary={...summarizeNativeSelection(refusal,expected.roles),requests:expected.requests};}
              catch(e){result.evidenceUnavailable.push({kind:stageName+'-summary',error:safeError(e).code});}
              if(summary&&stageName==='visionRaw'&&refusal.initialAssessment){
                try{summary.initialCandidates=await readNativeInitialQuality(nativeRoot,value.state,{value:refusal,record:proof});}
                catch(e){result.evidenceUnavailable.push({kind:stageName+'-initial-summary',error:safeError(e).code});}
              }
              result.native.refusals.push({stage:stageName,file,sha256:proof.sha256,status:refusal.status,...(summary?{summary}:{}),
                rejected:refusal.rejected??[],attempts:refusal.attempts?.length??0});
            } catch(e) {if(e.code!=='ENOENT')result.evidenceUnavailable.push({kind:stageName+'-refusal',error:safeError(e).code});}
          }
        }
      }
    } catch (failure) {
      if (failure.code !== 'ENOENT') result.evidenceUnavailable.push({kind, error: safeError(failure).code});
    }
  }
  if(error.code==='NATIVE_CAPTION_FRAMING'){
    // The producing stage binds this local refusal before throwing. This is a
    // caption contradiction, not a failed photograph or a rendered defect.
    try{
      const expected=error.nativeCaptionFailure;
      requireThat(expected?.path&&within(nativeRoot,expected.path),'CONTRACT','Native caption failure escaped its job');
      const checked=await readNativeCaptionFramingFailure(nativeRoot,expected),record=checked.proof;
      result.proofs.push({kind:'native-caption-framing-refusal',...record,acceptedStage:false});
      result.nativeCaptionFailure={phase:'prompt-expansion',reason:'framing-contradiction',preparations:checked.preparations,photographsGenerated:0,preparationSeconds:checked.seconds,proof:record};
    }catch(failure){result.evidenceUnavailable.push({kind:'native-caption-framing-refusal',error:safeError(failure).code});}
    result.nextAction=result.nativeCaptionFailure
      ? 'Native prompt preparation contradicted the preserved framing twice. Inspect both bound captions and their instructions before another fresh job. No photograph was generated from these captions; preserve other completed observations and keep quality thresholds unchanged.'
      : 'Native caption framing evidence could not be authenticated. Resolve the unavailable proof before classifying the refusal; do not count a photographic failure or grant acceptance.';
  } else if (result.technicalFailures?.some(f=>f.phase==='native-command')) {
    result.nextAction='Native command stopped technically. Inspect its bound lifecycle and private stdout/stderr logs at the recorded stage. This identifies the failed command, not its root cause. Preserve qualified observations; use a fresh job after any software correction and keep quality thresholds unchanged.';
  } else if (result.evidenceUnavailable.some(e=>e.kind==='native-command-failure')) {
    result.nextAction='Native command evidence could not be authenticated. Resolve the unavailable proof before classifying the stop; preserve qualified observations and do not count a photographic quality refusal.';
  } else if (result.technicalFailures?.length) {
    result.nextAction = result.technicalFailures.some(f => f.phase === 'prompt-expansion')
      ? 'Prompt preparation failed before the next photograph. Inspect the authenticated failure evidence and child receipt; preserve completed observations. Do not replay the incomplete caption or use partial text. A corrected runtime requires a fresh job; acceptance thresholds remain unchanged.'
      : 'Photographic acquisition stopped technically. Inspect its authenticated failure evidence before another fresh job; preserve completed observations. This stop is not a photographic quality refusal and does not grant acceptance.';
  } else if (result.evidenceUnavailable.some(e => ['oral-prompt-expansion-failure', 'oral-photographic-acquisition-failure'].includes(e.kind))) {
    result.nextAction = 'Technical failure evidence could not be authenticated. Resolve the unavailable evidence before classifying the terminal stop; preserve accepted observations and do not treat this as exhausted photographic quality attempts.';
  } else if (result.observations?.counts.rejected) {
    result.nextAction = 'The bounded oral attempts are exhausted. Inspect quality-report.json, the rejected role decision.json and feedback.json, and their authenticated photographs. Independent accepted roles remain preserved; no final archive was accepted.';
  }
  return result;
}
