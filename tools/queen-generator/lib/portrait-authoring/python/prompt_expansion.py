"""Authenticated optional PUP captions within the existing four photo slots.

A caption child exits before its photograph child starts. Failed/interrupted
caption invocations cannot be silently replayed during resume. No partial text
enters inference; the expanded text is used verbatim, without manual selection.
"""
import hashlib
import json
import math
import re
import signal
import subprocess
from pathlib import Path
import sys
from observe import atomic, exact, read, record, run, verify_record


def valid_timeouts(config):
    if config.get('deadlinePolicy') == 'attempt-bounded-v1':
        return ('captionTimeoutSeconds' in config and 'photographTimeoutSeconds' in config
                and config['captionTimeoutSeconds'] is None and config['photographTimeoutSeconds'] is None)
    return ('deadlinePolicy' not in config and config.get('captionTimeoutSeconds') == 900
            and config.get('photographTimeoutSeconds') == 1800)


FIXED_POLICY = 'fixed-natural-lip-pose-v1'
FIXED_POLICIES = {FIXED_POLICY, 'fixed-natural-lip-pose-v2'}


def valid_fixed_config(config):
    return (config.get('schema') == 'queen.oral-fixed-prompts.v1' and
            config.get('instructionPolicy') in FIXED_POLICIES and valid_timeouts(config) and
            set(config) <= {'schema', 'instructionPolicy', 'deadlinePolicy', 'captionTimeoutSeconds', 'photographTimeoutSeconds'})


def validate_config(config, recipe):
    if config.get('schema') == 'queen.oral-fixed-prompts.v1':
        if not valid_fixed_config(config) or recipe.get('model') != 'black-forest-labs/flux-3-image-klein':
            raise ValueError('Pinned fixed FLUX 3 prompt configuration required')
        return
    if (config.get('schema') != 'queen.oral-prompt-expansion.v1' or
            config.get('instructionPolicy') not in {'natural-lip-pose-v1', 'measured-material-short-v1', 'parted-lips-material-v1', 'parted-lips-short-speech-v1', 'parted-lips-short-speech-v2', 'parted-lips-short-speech-v3', 'parted-lips-short-speech-v4', 'parted-lips-short-speech-v5'} or
            recipe.get('model') != 'black-forest-labs/flux-3-image-klein' or
            not valid_timeouts(config)):
        raise ValueError('Pinned bounded FLUX 3 caption configuration required')
    for key in ('backend', 'helper', 'interpreter', 'environment'):
        verify_record(config[key])
    for item in config['support']:
        verify_record(item)
    if str(Path(config['python']).resolve()) != config['interpreter']['path']:
        raise ValueError('Caption interpreter target changed')


def instruction(job, frame, diagnosis, policy='measured-material-short-v1'):
    if policy in {'natural-lip-pose-v1', *FIXED_POLICIES}:
        if job['kind'] != 'grid':
            raise ValueError('Natural lip captions require a pose grid')
        return frame
    # An explicit short speech experiment: real numeric captions repeatedly
    # exceeded an accepted open neighbour. The target remains in feedback;
    # only this caption request changes, never the measured acceptance gates.
    if (policy in {'parted-lips-short-speech-v1', 'parted-lips-short-speech-v2', 'parted-lips-short-speech-v3', 'parted-lips-short-speech-v4', 'parted-lips-short-speech-v5'} and job['kind'] == 'grid' and
            frame.get('expression', {}).get('jawOpen') == .5 and
            (diagnosis is None or diagnosis.get('action') in {
                'increase-observed-aperture', 'reduce-observed-aperture', 'expose-upper-incisor-edge'})):
        width = frame['expression'].get('mouthWidth', 0)
        shape = {-1: 'Her lips are gently rounded and narrow.',
                 0: 'Her mouth keeps its natural resting width.',
                 1: 'Her lip corners are slightly spread sideways without smiling.'}[width]
        aperture = ('barely parted' if (diagnosis or {}).get('action') == 'reduce-observed-aperture'
                    else 'slightly parted')
        teeth = (' Show a small glimpse of her upper front teeth.'
                 if 'unusable-upper-enamel' in (diagnosis or {}).get('reasons', []) else '')
        # Explicit v3 acquisition hypothesis: repeated small-glimpse captions
        # left too little measurable enamel. Move the occluding upper lip rather
        # than demanding a larger jaw gap, whose order must remain unchanged.
        # A typed refusal does not prove the photograph is the sole cause.
        if (policy in {'parted-lips-short-speech-v3', 'parted-lips-short-speech-v4', 'parted-lips-short-speech-v5'} and teeth and
                (diagnosis or {}).get('materialMeasurement', {}).get('stage') in {
                    'upper-crown', 'upper-cavity', 'upper-enamel-contrast', 'upper-enamel-palette'}):
            teeth = ' Gently lift her upper lip so her upper front teeth are clearly visible.'
        return {**frame, 'prompt': f'Her lips are {aperture} as she begins to speak. '
                f'{shape}{teeth} Keep the same woman, natural lip shape, head angle, framing and lighting. '
                'Change only her mouth.'}
    # Four bounded acquisition hypotheses replace the repeated v3 caption for
    # a refused mandibular source. The normal retry slot owns the choice; no
    # image selection, thresholds, expression targets or pose feedback change.
    material_stage = (diagnosis or {}).get('materialMeasurement', {}).get('stage')
    if (policy in {'parted-lips-short-speech-v4', 'parted-lips-short-speech-v5'} and job['kind'] == 'mandible' and
            diagnosis is not None and diagnosis.get('action') in {
                'reveal-lower-incisors', 'increase-observed-aperture',
                'expose-distinct-dental-rows', 'expose-upper-incisor-edge'} and
            material_stage in {'caption-contract', 'lower-render-support', 'lower-enamel', 'lower-crown', 'lower-floor',
                'upper-enamel-palette', 'upper-cavity', 'upper-enamel-contrast', 'upper-crown'}):
        alternative = diagnosis.get('alternative', 0)
        if type(alternative) is not int or not 0 <= alternative < 4:
            raise ValueError('Mandibular caption requires one of four bounded retry slots')
        prompts = (
            'Her lips are parted. Her lower lip is gently pulled down, clearly revealing '
            'the front surfaces of her lower teeth. Her upper teeth are also visible.',
            'She opens her mouth and lowers her bottom lip to show her lower teeth from '
            'their tips to the gum line. Her teeth touch their neighbours naturally.',
            'Her mouth is open in a relaxed expression. Her bottom lip rests below the '
            'lower teeth, exposing their full front surfaces. The upper teeth remain visible.',
            'She parts her lips and gently draws the lower lip downward. Both rows of '
            'teeth are visible, with the lower teeth fully uncovered by the lip.')
        text = prompts[alternative]
        if policy == 'parted-lips-short-speech-v5' and alternative == 1:
            text += ' Her upper teeth remain clearly visible too.'
        return {**frame, 'prompt': text +
                ' Keep the same woman, head angle, framing and lighting. Change only her mouth.'}
    # A measurable crown may still be occluded by the unchanged V1 reader.
    # Request the front surfaces rather than enlarging its jaw gap or adding
    # a material/geometry offset; the new photo must pass all original gates.
    if (job['kind'] == 'mandible' and diagnosis is not None and
            diagnosis.get('action') == 'reveal-lower-incisors' and
            diagnosis.get('materialMeasurement', {}).get('stage') == 'lower-render-support'):
        return {**frame, 'prompt': 'Her mouth is comfortably open. Her lowered bottom lip reveals '
                'the front faces of her lower teeth. Her upper teeth are visible too. '
                'Keep the same woman, natural teeth, head angle, framing and lighting.'}
    # The explicit v2 experiment keeps a dedicated material acquisition
    # physically consistent across its lower-enamel and upstream palette/cavity
    # refusals. In a fresh run, the v1 path switched from parted lips to a long
    # 14-percent aperture request, and no distinct lower row was recovered.
    # Reuse the short jaw-and-lip remedy already exercised on material photos.
    # This is an acquisition hypothesis, never evidence of a measurement defect
    # or permission to relax a gate. Speech phases, upper-row lateral support,
    # over-opening and pose corrections retain their own contracts.
    material_stage = (diagnosis or {}).get('materialMeasurement', {}).get('stage')
    if (policy in {'parted-lips-short-speech-v2', 'parted-lips-short-speech-v3', 'parted-lips-short-speech-v4', 'parted-lips-short-speech-v5'} and job['kind'] in {'floor', 'mandible'} and
            frame.get('expression', {}).get('jawOpen', 0) > 0 and diagnosis is not None and
            diagnosis.get('action') in {'reveal-lower-incisors', 'increase-observed-aperture',
                'expose-distinct-dental-rows', 'expose-upper-incisor-edge'} and
            material_stage in {'lower-enamel', 'lower-crown', 'lower-floor',
                'upper-enamel-palette', 'upper-cavity', 'upper-enamel-contrast', 'upper-crown'}):
        return short_material_remedy(frame)
    # Initial material requests stay identical to the explicit parted policy.
    # The policy name is bound into the caption cache identity by expand().
    if (policy in {'parted-lips-material-v1', 'parted-lips-short-speech-v1', 'parted-lips-short-speech-v2', 'parted-lips-short-speech-v3', 'parted-lips-short-speech-v4', 'parted-lips-short-speech-v5'} and job['kind'] in {'floor', 'mandible'} and
            (diagnosis is None or diagnosis.get('action') == 'reveal-lower-incisors')):
        return {**frame, 'prompt': 'Her lips are parted, clearly exposing her upper and lower teeth. '
                'Keep the same woman, head angle, framing and lighting.'}
    # PUP expects a short edit request. The old lower-lip-only remedy was
    # expanded into an additional jaw lock in real trials. Name both movable
    # structures explicitly; source pose and unchanged measurement gates own
    # acceptance. The numeric aperture hypothesis stays in feedback evidence.
    # A material can fail both aperture and lower-enamel checks. The diagnosis
    # prioritizes aperture in that case, but the physical remedy is still to
    # lower the jaw and lip. Keep its measured target in the evidence instead
    # of accidentally sending the old long numeric instruction to PUP.
    lower_material_stage = (diagnosis or {}).get('materialMeasurement', {}).get('stage')
    mixed_lower_refusal = (policy == 'measured-material-short-v1' and diagnosis is not None and
                           diagnosis.get('action') == 'increase-observed-aperture' and
                           lower_material_stage in {'lower-enamel', 'lower-crown', 'lower-floor'})
    if (job['kind'] in {'floor', 'mandible'} and diagnosis is not None and
            (diagnosis.get('action') == 'reveal-lower-incisors' or mixed_lower_refusal)):
        return short_material_remedy(frame)
    if job['kind'] == 'floor' and diagnosis is None:
        return {**frame, 'prompt': 'Her mouth is comfortably open as if saying ah. '
                'Her relaxed lips reveal her upper and lower teeth. Keep her head at the reference angle.'}
    return frame


def short_material_remedy(frame):
    return {**frame, 'prompt': 'Show the same woman with her mouth comfortably open, '
            'her lower jaw lowered and her lower lip below the lower front teeth. '
            'Both upper and lower tooth rows are clearly visible and naturally aligned. '
            'Preserve her head angle, identity, framing and lighting.'}


def caption_contract_refusal(job, frame, policy):
    """Reject explicit row-hiding directives before photography, not pixel gates.

    This intentionally narrow English-language check catches demonstrated PUP
    contradictions. It is not a semantic completeness or naturalness verdict.
    """
    if policy != 'parted-lips-short-speech-v5' or job['kind'] != 'mandible':
        return None
    text=frame['prompt'].replace('’', "'")
    for arch in ('upper','lower'):
        teeth=rf"{arch}\s+(?:front\s+)?(?:teeth|incisors|tooth\s+row|dental\s+row)"
        patterns=[
            rf"\b(?:do\s+not|don't|never)\s+(?:show|display|reveal|expose)\s+(?:(?:the|her|his|any|all)\s+)*{teeth}\b",
            rf"\b{teeth}\s+(?:are|remain|must\s+be|should\s+be|must\s+remain)\s+(?:fully\s+)?(?:hidden|covered|not\s+visible)\b"]
        for pattern in patterns:
            match=re.search(pattern,text,flags=re.IGNORECASE)
            if match:
                return dict(schema='queen.oral-caption-refusal.v1',status='rejected',
                    responsibleStage='prompt-expansion',causeConfidence='explicit-textual-contradiction',
                    rule='mandibular-material-requires-both-dental-rows-v1',arch=arch,
                    contradiction=match.group(0),photographsGenerated=0,acceptanceThresholdsChanged=False)
    return None


def fixed_evidence(config, frame):
    validate_config(config, {'model': 'black-forest-labs/flux-3-image-klein'})
    if not valid_fixed_config(config):
        raise ValueError('Fixed oral prompt configuration required')
    prompt = frame.get('prompt')
    if not isinstance(prompt, str) or not prompt.strip() or len(prompt) > 4096 or '\0' in prompt:
        raise ValueError('Complete bounded fixed oral instruction required')
    reference = record(Path(frame['input']['path']))
    if reference['sha256'] != frame['input']['sha256']:
        raise ValueError('Fixed oral native reference changed')
    return dict(schema='queen.oral-fixed-prompt-evidence.v1', configuration=config,
                request=frame, reference=reference, captionsGenerated=0, seconds=0, photographsGenerated=0)


def verify_fixed(proof, frame):
    verify_record(proof)
    evidence = read(Path(proof['path']))
    expected = fixed_evidence(evidence['configuration'], frame)
    if evidence != expected:
        raise ValueError('Fixed oral instruction, configuration or reference differs')


def expand(observer, job, frame, diagnosis):
    config = observer.config['promptExpansion']
    validate_config(config, observer.recipe)
    frame = instruction(job, frame, diagnosis, config['instructionPolicy'])
    if config.get('schema') == 'queen.oral-fixed-prompts.v1':
        if job.get('oralStrategy') != 'separate-oral-materials-v1':
            raise ValueError('Fixed oral instructions require separate poses')
        evidence = fixed_evidence(config, frame)
        key = hashlib.sha256(json.dumps(evidence, sort_keys=True).encode()).hexdigest()
        folder = observer.root / 'fixed-prompts' / job['key'] / key
        folder.mkdir(parents=True, exist_ok=True)
        proof = folder/'evidence.json'
        exact(proof, evidence)
        return frame, dict(origin='template', seconds=0, evidence=record(proof))
    reference = record(Path(frame['input']['path']))
    if reference['sha256'] != frame['input']['sha256']:
        raise ValueError('Caption native reference changed')
    request = dict(schema='queen.flux3-prompt-input.v1',
                   frames=[dict(id=frame['id'], prompt=frame['prompt'], references=[reference])])
    identity = dict(configuration=config, request=request)
    key = hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()
    folder = observer.root / 'prompt-expansions' / job['key'] / key
    folder.mkdir(parents=True, exist_ok=True)
    exact(folder/'binding.json', identity)
    exact(folder/'request.json', request)
    output, proof = folder/'output', folder/'evidence.json'
    launched = False
    invocation_exists = (folder/'invocation.json').exists()
    invocation = dict(binding=record(folder/'binding.json'), request=record(folder/'request.json'),
                      maximumSeconds=config['captionTimeoutSeconds'])
    if invocation_exists:
        exact(folder/'invocation.json', invocation)
    if proof.exists():
        evidence = read(proof)
        for item in evidence.values():
            verify_record(item)
    elif invocation_exists:
        # A complete child receipt may precede the final binding after a crash.
        if not (output/'receipt.json').exists() or read(output/'receipt.json').get('status') != 'complete':
            raise RuntimeError('Interrupted caption slot requires a new job; no implicit replay')
    else:
        exact(folder/'invocation.json', invocation)
        observer.summary['current'].update(status='expanding-prompt', instruction=frame['prompt'])
        observer.save()
        try:
            run([config['python'], config['helper']['path'], '--request', folder/'request.json',
                 '--backend', config['backend']['path'], '--output', output], folder, 'caption',
                timeout=config['captionTimeoutSeconds'])
        except BaseException as error:
            atomic(folder/'failure.json', dict(type=type(error).__name__, message=str(error)[:2000]))
            observer.summary['failedPromptExpansion'] = record(folder/'failure.json')
            observer.save()
            raise
        launched = True
    receipt = read(output/'receipt.json')
    if (receipt.get('schema') != 'queen.flux3-prompt-expansion.v1' or receipt.get('status') != 'complete' or
            receipt.get('request') != record(folder/'request.json') or receipt.get('backend') != config['backend'] or
            receipt.get('helper') != config['helper'] or len(receipt.get('frames', [])) != 1 or
            receipt.get('photographsGenerated') != 0 or
            receipt.get('recipe', {}).get('policy') != 'bfl-i2i-mlx-greedy-language-q4-v1'):
        raise ValueError('Complete authenticated caption receipt required')
    row = receipt['frames'][0]
    if (row.get('id') != frame['id'] or row.get('instruction') != frame['prompt'] or
            len(row.get('references', [])) != 1 or row['references'][0].get('source') != reference or
            type(row.get('generatedTokens')) is not int or not 1 <= row['generatedTokens'] <= 3584 or
            type(row.get('seconds')) not in (int, float) or not math.isfinite(row['seconds']) or row['seconds'] < 0):
        raise ValueError('Caption instruction, reference or completion evidence differs')
    verify_record(row['caption'])
    verify_record(row['references'][0]['captionInput'])
    caption = Path(row['caption']['path']).read_text().strip()
    if not 1 <= len(caption) <= 4096:
        raise ValueError('Complete bounded caption required')
    evidence = dict(binding=record(folder/'binding.json'), invocation=record(folder/'invocation.json'),
                    request=record(folder/'request.json'), receipt=record(output/'receipt.json'),
                    caption=row['caption'])
    exact(proof, evidence)
    return {**frame, 'prompt': caption}, dict(origin='generated' if launched else 'resumed',
            seconds=row['seconds'], evidence=record(proof))



def reuse(proof, frame):
    """Carry an existing caption through a fresh cache qualification, at no cost.

    Old cache entries without this link stay explicit legacy observations. This
    path never invokes PUP or rewrites its completed caption or source receipt.
    """
    verify_record(proof)
    evidence = read(Path(proof['path']))
    if evidence.get('schema') == 'queen.oral-fixed-prompt-evidence.v1':
        verify_fixed(proof, frame)
        return dict(origin='cache', seconds=0, evidence=proof)
    for item in evidence.values():
        verify_record(item)
    binding = read(Path(evidence['binding']['path']))
    request = read(Path(evidence['request']['path']))
    invocation = read(Path(evidence['invocation']['path']))
    receipt = read(Path(evidence['receipt']['path']))
    config = binding['configuration']
    if (binding['request'] != request or invocation.get('binding') != evidence['binding'] or
            invocation.get('request') != evidence['request'] or 'maximumSeconds' not in invocation or
            invocation['maximumSeconds'] != config.get('captionTimeoutSeconds') or
            request.get('schema') != 'queen.flux3-prompt-input.v1' or len(request.get('frames', [])) != 1 or
            receipt.get('schema') != 'queen.flux3-prompt-expansion.v1' or receipt.get('status') != 'complete' or
            receipt.get('request') != evidence['request'] or receipt.get('backend') != config['backend'] or
            receipt.get('helper') != config['helper'] or receipt.get('photographsGenerated') != 0 or
            receipt.get('recipe', {}).get('policy') != 'bfl-i2i-mlx-greedy-language-q4-v1' or
            len(receipt.get('frames', [])) != 1):
        raise ValueError('Cached caption invocation or receipt differs')
    validate_config(config, {'model': 'black-forest-labs/flux-3-image-klein'})
    source, output = request['frames'][0], receipt['frames'][0]
    if (source.get('id') != frame['id'] or output.get('id') != frame['id'] or
            output.get('instruction') != source.get('prompt') or len(source.get('references', [])) != 1 or
            len(output.get('references', [])) != 1 or output['references'][0]['source'] != source['references'][0] or
            source['references'][0]['path'] != frame['input']['path'] or
            source['references'][0]['sha256'] != frame['input']['sha256'] or output.get('caption') != evidence['caption'] or
            type(output.get('generatedTokens')) is not int or not 1 <= output['generatedTokens'] <= 3584 or
            type(output.get('seconds')) not in (int, float) or not math.isfinite(output['seconds']) or output['seconds'] < 0):
        raise ValueError('Cached caption source or completion differs')
    verify_record(source['references'][0])
    verify_record(output['references'][0]['captionInput'])
    caption = Path(evidence['caption']['path']).read_text().strip()
    if not 1 <= len(caption) <= 4096 or caption != frame['prompt']:
        raise ValueError('Cached photograph prompt differs from its complete caption')
    return dict(origin='cache', seconds=0, evidence=proof)


def completed_photograph(observer, frame, manifest, native, recipe):
    """Authenticate a committed photo, never its perceptual or measured quality.

    This stronger completion check is required before tolerating a child exit
    trap. An image saved before its receipt, or any other partial output, fails.
    """
    observer.verify_sources()
    observer.expression.validate_manifest(manifest)
    report, cached = observer.expression.cached_frames(native, recipe, manifest)
    if (report.get('schema') != 'queen.face.expression-generation.v1' or
            report.get('status') != 'complete' or len(report.get('frames', [])) != 1 or
            report.get('manifestSha256') != record(native.parent/'request.json')['sha256'] or
            frame['id'] not in cached):
        raise ValueError('Complete bound photographic receipt required after child trap')
    generated = cached[frame['id']]
    import oral_mask
    oral_mask.verify_frame(generated, recipe)
    from PIL import Image
    with Image.open(generated['rgb']) as image:
        if image.mode != 'RGB' or image.size != (768, 768):
            raise ValueError('Complete RGB768 photograph required after child trap')
        image.verify()
    return generated


def photograph(observer, frame, manifest, native, recipe):
    """Exit the model-owning child before another caption is prepared."""
    if observer.model is not None:
        raise ValueError('Caption mode cannot retain a resident photographic model')
    config = observer.config['promptExpansion']
    validate_config(config, recipe)
    if (native/'receipt.json').exists():
        _, cached = observer.expression.cached_frames(native, recipe, manifest)
        if frame['id'] in cached:
            import oral_mask
            oral_mask.verify_frame(cached[frame['id']], recipe)
            return cached[frame['id']], False
    folder = native.parent
    task = dict(config=observer.config, frame=frame, manifest=manifest, recipe=recipe)
    exact(folder/'photograph-task.json', task)
    if (folder/'photograph-invocation.json').exists():
        raise RuntimeError('Interrupted photographic slot requires a new job; no implicit replay')
    exact(folder/'photograph-invocation.json', dict(task=record(folder/'photograph-task.json'),
          maximumSeconds=config['photographTimeoutSeconds']))
    try:
        run([sys.executable, Path(__file__).with_name('observe_photo.py'), '--task', folder/'photograph-task.json'],
            folder, 'photograph', timeout=config['photographTimeoutSeconds'])
    except BaseException as error:
        failure = dict(phase='photographic-child', type=type(error).__name__, message=str(error)[:2000])
        if (native/'receipt.json').exists():
            failure['receipt'] = record(native/'receipt.json')
        if isinstance(error, subprocess.CalledProcessError):
            failure['returnCode'] = error.returncode
        atomic(folder/'photograph-failure.json', failure)
        # A native teardown trap can follow an already committed image. Accept
        # only that observed signal, with full output authentication; cancellation,
        # deadlines, other exits and partial results remain fatal. Quality gates
        # still run afterwards and no photograph or retry slot is replayed.
        if isinstance(error, subprocess.CalledProcessError) and error.returncode == -signal.SIGTRAP:
            try:
                generated = completed_photograph(observer, frame, manifest, native, recipe)
            except Exception as validation:
                failure['completionRejected'] = dict(type=type(validation).__name__, message=str(validation)[:2000])
                atomic(folder/'photograph-failure.json', failure)
            else:
                recovery = dict(schema='queen.committed-photo-child-recovery.v1',
                    failure=record(folder/'photograph-failure.json'),
                    task=record(folder/'photograph-task.json'), invocation=record(folder/'photograph-invocation.json'),
                    request=record(folder/'request.json'), receipt=record(native/'receipt.json'),
                    image=record(Path(generated['rgb'])), signal='SIGTRAP',
                    qualityAccepted=False, qualityQualificationRequired=True,
                    newInferenceReplayed=False, thresholdsChanged=False)
                exact(folder/'photograph-recovery.json', recovery)
                observer.summary.setdefault('childExitRecoveries', []).append(record(folder/'photograph-recovery.json'))
                observer.save()
                return generated, True
        observer.summary['failedAcquisition'] = record(folder/'photograph-failure.json')
        observer.save()
        raise
    # Authenticate the child's output with the same native receipt validator.
    _, cached = observer.expression.cached_frames(native, recipe, manifest)
    if frame['id'] not in cached:
        raise ValueError('Photographic child did not produce the requested frame')
    import oral_mask
    oral_mask.verify_frame(cached[frame['id']], recipe)
    return cached[frame['id']], True
