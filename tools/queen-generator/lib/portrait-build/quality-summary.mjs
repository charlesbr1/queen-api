import {separateOralStrategy,qualifiedSeparatePose} from '../portrait-authoring/strategy.mjs';
/** Explicit denominators: qualification and compilation cannot grant a visual pass. */
export function summarizeObservationQuality(report) {
  if (!report || !Array.isArray(report.frames)) throw Error('Observation report required');
  const separated=separateOralStrategy(report.oralStrategy);
  const expected = report.expectedRoles ?? report.frames.length;
  if (!Number.isSafeInteger(expected) || expected < report.frames.length) throw Error('Invalid role denominator');
  const counts = {
    roles: expected, observedRoles: report.frames.length, firstCandidate: 0, afterRetry: 0,
    rejected: 0, unfinished: expected - report.frames.length,
    acceptedFromCache: 0, acceptedFromResume: 0, acceptedAfterRoleAssignment: 0, newPhotographs: 0, reusedPhotographs: 0, unqualifiedPhotographs: 0,
  };
  // New-photo outcomes have their own denominator. A first generated photo
  // after four cache refusals is still conditioned on those earlier images;
  // it must not be advertised as a first pass from the original alone.
  const newInferenceOutcomes = {rolesAttempted: 0, firstNewPhotoAccepted: 0,
    afterNewRetryAccepted: 0, failedRoles: 0, unfinishedRoles: 0,
    precededByReusedCandidates: 0, photographsQualified: 0,
    photographsRejected: 0, photographsUnqualified: 0, recoveredByRoleAssignment: 0};
  const failures = [];
  const captionPreparation = {generated: 0, reused: 0, inferenceSeconds: 0, rejectedBeforePhotography: 0};
  const keys = new Set();
  for (const frame of report.frames) {
    if (keys.has(frame.key)) throw Error('Duplicate observation role');
    keys.add(frame.key);
    const captions = frame.promptExpansions ?? [];
    // Four photographed cache candidates can each carry their original caption
    // before the four preparation slots. Requalification spends no caption slot
    // or inference time; treating those records as new invocations rejects a
    // valid cache report and can hide the completed observation's provenance.
    if (!Array.isArray(captions) || captions.length > 8 ||
        captions.filter(c => c?.origin === 'cache').length > 4 ||
        captions.filter(c => c?.origin !== 'cache').length > 4) throw Error('Unbounded caption preparation');
    const slots = new Set(), generated = new Set();
    for (const caption of captions) {
      if (!caption || !Number.isFinite(caption.seconds) || caption.seconds < 0 ||
          !/^[a-f0-9]{64}$/.test(caption.evidence?.sha256 ?? '')) throw Error('Invalid caption provenance');
      if (caption.origin === 'cache') {
        if (caption.slot !== undefined || caption.seconds !== 0) throw Error('Invalid cached caption provenance');
        captionPreparation.reused++;
        continue;
      }
      if (!Number.isInteger(caption.slot) || caption.slot < 1 || caption.slot > 4 || slots.has(caption.slot) ||
          !['generated', 'resumed'].includes(caption.origin)) throw Error('Invalid caption provenance');
      slots.add(caption.slot);
      if (caption.origin === 'generated') {
        if (generated.has(caption.evidence.sha256)) throw Error('Duplicate caption inference');
        generated.add(caption.evidence.sha256); captionPreparation.generated++;
        captionPreparation.inferenceSeconds += caption.seconds;
      } else captionPreparation.reused++;
    }
    const refusedCaptions = frame.captionRefusals ?? [];
    if (!Array.isArray(refusedCaptions) || refusedCaptions.length > 4 ||
        new Set(refusedCaptions.map(r=>r.slot)).size !== refusedCaptions.length ||
        refusedCaptions.some(r=>!slots.has(r.slot)||!/^[a-f0-9]{64}$/.test(r.evidence?.sha256??'')))
      throw Error('Invalid rejected-caption provenance');
    captionPreparation.rejectedBeforePhotography += refusedCaptions.length;
    if (!Array.isArray(frame.attempts) || frame.attempts.length > 8) throw Error('Unbounded observation attempts');
    const reassigned = frame.roleAssignment !== undefined;
    if (reassigned && (frame.status !== 'accepted' || !/^[a-f0-9]{64}$/.test(frame.roleAssignment?.sha256 ?? '') ||
        !frame.attempts[frame.acceptedAttempt-1])) throw Error('Invalid paired role assignment');
    const isAccepted=a=>separated?qualifiedSeparatePose(a):a.status==='accepted';
    const accepted = frame.attempts.filter(isAccepted);
    if(separated&&accepted.length){const proof=frame.poseAdmission,selected=frame.attempts[frame.acceptedAttempt-1];
      if(frame.status!=='accepted'||selected!==accepted[0]||proof?.kind!=='separate-pose-v1'||proof.status!=='accepted'||proof.materialStatus!=='pending'||proof.sourceSha256!==selected.evidence?.image?.sha256)throw Error('Separate pose summary admission differs');
    }
    if (accepted.length > 1) throw Error('Ambiguous accepted observation');
    for (const [i, attempt] of frame.attempts.entries()) {
      if (attempt.attempt !== i + 1 || !['generated', 'cache', 'resumed'].includes(attempt.origin)) {
        throw Error('Observation attempt provenance missing or out of order');
      }
    }
    // Completed acquisitions precede measurement. Do not hide a photograph
    // or count an infrastructure failure as a quality refusal.
    const acquired = frame.acquisitions ?? frame.attempts;
    if (!Array.isArray(acquired) || acquired.length > 8 || acquired.length < frame.attempts.length ||
        acquired.length > frame.attempts.length + 1) throw Error('Unbounded or inconsistent acquisitions');
    const sameRecord = (a, b) => a && b && a.path === b.path && a.sha256 === b.sha256 && a.bytes === b.bytes;
    for (const [i, acquisition] of acquired.entries()) {
      if (!['generated', 'cache', 'resumed'].includes(acquisition.origin)) throw Error('Acquisition provenance missing');
      if (frame.acquisitions && frame.attempts[i]) {
        const attempt = frame.attempts[i];
        if (acquisition.origin !== attempt.origin || acquisition.sourceId !== attempt.sourceId ||
            acquisition.seconds !== attempt.seconds ||
            ((acquisition.evidence?.promptExpansion || attempt.evidence?.promptExpansion) &&
              !sameRecord(acquisition.evidence?.promptExpansion, attempt.evidence?.promptExpansion)) ||
            !['request', 'receipt', 'image'].every(k => sameRecord(acquisition.evidence?.[k], attempt.evidence?.[k]))) {
          throw Error('Acquisition and qualification provenance disagree');
        }
      }
      if (acquisition.origin === 'generated') counts.newPhotographs++;
      else counts.reusedPhotographs++;
    }
    counts.unqualifiedPhotographs += acquired.length - frame.attempts.length;
    const fresh = acquired.map((a, index) => ({...a, index})).filter(a => a.origin === 'generated');
    if (fresh.length) {
      newInferenceOutcomes.rolesAttempted++;
      if (acquired.slice(0, fresh[0].index).some(a => a.origin !== 'generated'))
        newInferenceOutcomes.precededByReusedCandidates++;
      const qualified = fresh.map(a => frame.attempts[a.index]).filter(Boolean);
      newInferenceOutcomes.photographsQualified += qualified.length;
      newInferenceOutcomes.photographsRejected += qualified.filter(a => !isAccepted(a)).length;
      newInferenceOutcomes.photographsUnqualified += fresh.length - qualified.length;
      const passed = fresh.findIndex(a => frame.attempts[a.index]&&isAccepted(frame.attempts[a.index]));
      if (reassigned) newInferenceOutcomes.recoveredByRoleAssignment++;
      else if (passed === 0) newInferenceOutcomes.firstNewPhotoAccepted++;
      else if (passed > 0) newInferenceOutcomes.afterNewRetryAccepted++;
      else if (frame.status === 'rejected' || report.status === 'quality-exhausted') newInferenceOutcomes.failedRoles++;
      else newInferenceOutcomes.unfinishedRoles++;
    }
    if (reassigned) {
      counts.acceptedAfterRoleAssignment++;
      counts.afterRetry++;
    } else if (accepted.length) {
      const attempt = accepted[0];
      if (attempt.attempt === 1 && refusedCaptions.length === 0) counts.firstCandidate++;
      else counts.afterRetry++;
      if (attempt.origin === 'cache') counts.acceptedFromCache++;
      if (attempt.origin === 'resumed') counts.acceptedFromResume++;
    } else if (frame.status === 'rejected' || report.status === 'quality-exhausted') {
      counts.rejected++;
      failures.push({key: frame.key, reasons: [...new Set([...frame.attempts.flatMap(a => (a.reasons ?? []).map(r => r.code)), ...(refusedCaptions.length?['contradictory-oral-caption']:[])])]});
    } else {
      counts.unfinished++;
    }
  }
  return {
    schema: 'queen.observation-summary.v1',...(separated?{qualificationScope:'pose-only',materialStatus:report.materialStatus,combinedRefusalsPreserved:report.frames.flatMap(f=>f.attempts).filter(a=>a.status==='rejected').length}:{}), counts, failures, captionPreparation, newInferenceOutcomes, visualAccepted: false,
    firstCandidateIsNotFreshInference: counts.acceptedFromCache + counts.acceptedFromResume + counts.acceptedAfterRoleAssignment > 0,
  };
}

export function generationEvidenceKind({nativeJob, observationCache, oralMaterialCache, resume, runtime}) {
  const caches = ['nativeAcquisitionInputs', 'nativeAttemptCache', 'rawCache', 'rawViewCache', 'expressionCache']
    .filter(key => runtime?.[key] !== undefined);
  return {
    kind: nativeJob || observationCache || oralMaterialCache || caches.length ? 'cached-observations' : resume ? 'resumed-job' : 'fresh-photo-only',
    nativeJobReused: Boolean(nativeJob), oralCacheSupplied: Boolean(observationCache), oralMaterialCacheSupplied:Boolean(oralMaterialCache), nativeCaches: caches,
    resumed: Boolean(resume), compiled: false, rendered: false, visualAccepted: false,
  };
}
