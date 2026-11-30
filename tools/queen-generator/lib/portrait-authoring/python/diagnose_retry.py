"""Source-stage remedies for measured oral refusals; never changes acceptance.

A diagnosis changes the next photograph's instruction, not the pixels, measured
coordinates or thresholds. Each retry still uses its immutable native anchor.
Unknown refusals retain the existing bounded alternative and are reported.
"""
import copy
import math

POSE = {'head-yaw-drift', 'head-roll-drift', 'head-pitch-drift', 'upper-face-drift', 'head-scale-drift'}
CLOSED = {'mouth-not-closed', 'teeth-in-closed-mouth'}
MATERIAL = {'unusable-lower-enamel', 'unusable-upper-enamel', 'unusable-oral-floor'}


def diagnose(job, quality):
    reasons = sorted({r['code'] for r in quality.get('reasons', [])})
    codes = set(reasons)
    opening = job['frame']['expression']['jawOpen']
    material = quality.get('features', {}).get('refusedMaterialMeasurement', {})
    order = {r['correction'] for r in quality.get('metrics', {}).get('openingOrderConflicts', [])}
    if codes & CLOSED and opening == 0:
        action = 'close-entire-seam'
    elif 'mouth-over-open' in codes:
        action = 'reduce-gap-preserve-teeth'
    elif 'speech-phase-order' in codes and order == {'decrease'} and opening > 0:
        action = 'reduce-observed-aperture'
    elif ('mouth-not-open' in codes or ('speech-phase-order' in codes and order == {'increase'})) and opening > 0:
        action = 'increase-observed-aperture'
    elif codes & MATERIAL and material.get('stage') in {'lower-enamel', 'lower-crown', 'lower-floor', 'lower-render-support'}:
        action = 'reveal-lower-incisors'
    elif 'unusable-upper-enamel' in codes or (codes & MATERIAL and material.get('stage') in {'upper-cavity', 'upper-enamel-contrast', 'upper-crown'}):
        action = 'expose-upper-incisor-edge'
    elif codes & MATERIAL:
        action = 'expose-distinct-dental-rows'
    elif codes & POSE:
        action = 'preserve-anchor-pose'
    else:
        action = 'bounded-original-alternative'
    # Material classifiers describe selected windows, not anatomical truth.
    # Crowns can remain visible outside selected upper windows or be rejected
    # by the lower colour predicate. Keep this ambiguity separate from an
    # independently demonstrated aperture/pose remedy.
    ambiguous_material = material.get('stage') in {
        'upper-enamel-palette', 'upper-cavity', 'upper-enamel-contrast', 'upper-crown',
        'lower-enamel'}
    ambiguous_measurement = ambiguous_material and action in {
        'expose-distinct-dental-rows', 'expose-upper-incisor-edge', 'reveal-lower-incisors'}
    source_support = material.get('stage') == 'lower-render-support'
    responsible = ('photograph-support-under-reader-contract' if source_support else
                   'measurement-or-photograph' if ambiguous_measurement else
                   'unclassified' if action == 'bounded-original-alternative' else 'photograph')
    return dict(schema='queen.oral-retry-diagnosis.v1', responsibleStage=responsible,
                causeConfidence=('projected-from-measured-crown' if source_support else
                                 'ambiguous-from-measured-refusal' if ambiguous_measurement else 'hypothesis-from-measured-refusal'),
                reasons=reasons, action=action, metrics=copy.deepcopy(quality.get('metrics', {})),
                materialMeasurement=copy.deepcopy(material),
                **({'materialCause': dict(responsibleStage='measurement-or-photograph',
                    causeConfidence='ambiguous-from-measured-refusal',
                    measuredStage=material['stage'])} if ambiguous_material else {}),
                acceptanceThresholdsChanged=False, sourceSelection='immutable-native-anchor')


def retain_measured_support_feedback(previous, current, cached):
    """Do not let an older unmeasurable cache undo a source-support diagnosis.

    A crown that passed every original gate gives a more specific acquisition
    remedy than a cached photo whose crown cannot be measured. This chooses
    only feedback, never an accepted photograph. A new generation always
    replaces the diagnosis so the next remedy follows its actual outcome.
    """
    if not cached or previous is None:
        return False
    def only_lower_refusal(q):
        return {r['code'] for r in q.get('reasons', [])} == {'unusable-lower-enamel'}
    prior = previous.get('features', {}).get('refusedMaterialMeasurement', {})
    now = current.get('features', {}).get('refusedMaterialMeasurement', {})
    return (only_lower_refusal(previous) and only_lower_refusal(current)
            and prior.get('stage') == 'lower-render-support'
            and now.get('stage') in {'upper-enamel-palette', 'upper-cavity',
                                    'upper-enamel-contrast', 'lower-enamel', 'lower-crown'})


def material_opening_target(job, diagnosis):
    """A missing lower material needs a new acquisition inside the same gates.

    A speech-grid state must keep its measured neighbouring phases. Dedicated
    material roles may explore the remaining aperture interval when the lower
    enamel is hidden; no result or prior image is promoted to an acceptance.
    """
    if (job.get('kind') not in {'floor', 'mandible'}
            or diagnosis['action'] not in {'reveal-lower-incisors', 'increase-observed-aperture'}
            or diagnosis['materialMeasurement'].get('stage') not in {'lower-enamel', 'lower-crown', 'lower-floor'}):
        return None
    metrics=diagnosis['metrics'];target=metrics.get('openingTarget')
    if not target or not target.get('feasible'):
        return None
    low,high,width,gap=(target.get('minimumGapPixels'),target.get('maximumGapPixels'),
                       target.get('referenceMouthWidthPixels'),metrics.get('openingPixels'))
    if any(type(v) not in (int,float) or not math.isfinite(v) for v in [low,high,width,gap]):
        raise ValueError('Finite material aperture evidence required')
    if not 0 <= low < high < width or width < 16:
        raise ValueError('Valid material aperture interval required')
    lower=max(low,gap)
    if lower >= high:
        return None
    desired=(lower+high)/2
    return dict(method='midpoint-above-unobservable-lower-material-v1',
                observedGapPixels=gap, minimumGapPixels=low, maximumGapPixels=high,
                referenceMouthWidthPixels=width, targetGapPixels=desired,
                targetRelative=desired/width, usedForAcceptance=False)


def corrective_request(job, request, quality, alternative=0):
    if type(alternative) is not int or not 0 <= alternative < 4:
        raise ValueError('Corrective request budget exhausted')
    diagnosis = diagnose(job, quality)
    action = diagnosis['action']
    if action == 'bounded-original-alternative':
        return request, diagnosis
    width = job['frame']['expression'].get('mouthWidth', 0)
    opening = job['frame']['expression']['jawOpen']
    shape = {-1:'Keep the lips gently rounded and narrow.', 0:'Keep the natural resting mouth width.',
             1:'Spread the lip corners slightly sideways without a smile.'}[width]
    instruction = {
        'close-entire-seam': 'Bring the upper and lower lips into gentle contact along the ENTIRE seam, including BOTH corners. Quietly hum MMM. No tooth, dark aperture or bright tooth fragment is visible anywhere between the lips.',
        'reduce-gap-preserve-teeth': 'The final photograph shows the upper and lower front teeth almost meeting, with a visible dark interval between the two rows. Keep the lips parted enough to show both rows. Preserve the lower incisors as a distinct row; keep the tongue behind them.',
        'reduce-observed-aperture': 'The final mouth has a small but clearly OPEN oval aperture for a quiet spoken vowel. The lips stay visibly separated by a dark gap, with the lower lip below the upper incisor edge.',
        'increase-observed-aperture': ('Separate the lips with a small clearly visible dark gap for a quiet spoken vowel.' if opening == .5 else 'Lower the jaw to a comfortable speaking opening, visibly larger than a small parted-lip vowel. Keep a dark cavity below the upper teeth and above the lower lip.'),
        'expose-upper-incisor-edge': 'The upper front incisors form short natural crowns with a clearly visible dark cavity immediately below their lower edge. The lower lip is visibly separated from this edge. Preserve the requested speaking aperture.',
        'expose-distinct-dental-rows': 'Part the lips and show short natural upper and lower incisor rows separated by a narrow dark cavity. Keep the tongue behind the lower incisors and above the floor of the mouth, never across the lower lip. Keep the jaw relaxed, not wide open.',
        'reveal-lower-incisors': 'Gently lower and relax the LOWER LIP so the short crowns of the lower front incisors are clearly visible above it. Keep the lower teeth naturally behind the upper teeth, separated by a dark interval. Keep the tongue behind the lower incisor row. Preserve a comfortable speaking opening and natural lip thickness; do not expose gums or smile.',
        'preserve-anchor-pose': ('Gently close the lips along their whole seam.' if opening == 0 else 'Change only the mouth to the requested spoken vowel, with a small opening.' if opening == .5 else 'Change only the mouth to a comfortable open spoken vowel.'),
    }[action]
    # A material still needs both rows when its latest refusal concerns the
    # upper edge. Replacing the whole prompt must not drop that role contract.
    # Speech-grid observations may deliberately hide lower teeth and retain
    # their existing aperture-specific request.
    if diagnosis['materialMeasurement'].get('stage')=='upper-material-support':
        instruction += ' Part the lips so a continuous natural upper tooth row is visible across the mouth, including its sides.'
    if job.get('kind') in {'floor', 'mandible'} and action == 'expose-upper-incisor-edge':
        instruction += ' Keep a distinct lower tooth row visible above the lower lip.'
    # Aperture ordering has priority over a simultaneous upper-enamel refusal.
    # Preserve that measured material requirement while correcting the gap;
    # otherwise the new caption can expose only the lower row. Do not impose
    # visible teeth on rounded or closed states without this typed refusal.
    if (job.get('kind') == 'grid' and opening > 0 and
            action in {'increase-observed-aperture', 'reduce-observed-aperture'} and
            'unusable-upper-enamel' in diagnosis['reasons']):
        instruction += ' Keep the upper front teeth clearly visible above the dark mouth interior.'
    target = diagnosis['metrics'].get('openingTarget')
    material_target = material_opening_target(job, diagnosis)
    if material_target is not None:
        diagnosis['materialAcquisitionTarget'] = material_target
        target = dict(material_target, feasible=True)
        if action == 'increase-observed-aperture':
            instruction += ' Lower the lower lip below the lower incisor crowns so that a separate lower tooth row is visible.'
    if opening > 0 and target and target.get('feasible'):
        ratio = target['targetRelative']
        if not isinstance(ratio, (int, float)) or not 0 < ratio < 1:
            raise ValueError('Finite measured aperture target required')
        # Describe the dimension being measured, not a vertically oriented
        # dark feature. A real caption used "dark vertical gap" and its photo
        # contained a vertical slit across the lower lip; avoid that ambiguity.
        instruction += (f' The FINAL mouth opening between the inner lips has a height of about {100*ratio:.2f} percent '
                        'of the original mouth width. This describes the finished mouth, not a change relative '
                        'to an earlier edit. Keep this opening height while making the requested dental detail visible.')
    if opening > 0:
        instruction += ' Keep the lips visibly parted; do not replace the aperture with closed lips.'
    preserve = 'Preserve the PRECISE original head angle, eye line, nose, framing, scale, identity, skin, hair, neck and lighting. Do not nod, rotate or lean the skull.'
    # Distinct bounded formulations also matter for unmasked fixed-seed roles.
    # Keep the same physical remedy and immutable input; never append the failed
    # original aperture request, which could contradict this diagnosis.
    prompts = [
        f'Edit ONLY the mouth in this exact native photograph. {instruction} {shape} {preserve} Photorealistic.',
        f'{preserve} Make a photographic mouth-only edit: {instruction} {shape} Keep all other pixels visually faithful to the source.',
        f'{shape} The only change in this photograph is the mouth: {instruction} {preserve} Retain natural lip thickness and realistic dental anatomy.',
        f'Photograph the same person held motionless at the exact source perspective. {instruction} {shape} {preserve} Modify only the lips and lower jaw.',
    ]
    prompt = prompts[alternative]
    diagnosis['alternative'] = alternative
    return {**request, 'prompt': prompt}, diagnosis
