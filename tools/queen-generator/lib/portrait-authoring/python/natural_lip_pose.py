"""Pose-only acquisition; dental refusals cannot pull lips away from their pose.

The original decision survives. Only the next photograph's instruction changes,
and every returned image still passes the unchanged pose gates.
"""
import copy
from diagnose_retry import diagnose, MATERIAL


# Four measured-coverage remedies, consumed by the existing four photo slots.
# No extra attempts or numerical contour edits. Each instruction is expanded
# once and still has to pass pose, ordering and V1 aperture coverage gates.
INTERMEDIATE_APERTURE_REMEDIES = (
    'She holds the middle of a spoken ah: her jaw is lowered and the opening between her lips is a clearly visible oval, halfway between closed and fully open.',
    'She lowers her jaw further while articulating ah. Her lips frame a clear vertical opening of moderate height, with a relaxed upper lip.',
    'Her mouth is openly articulating ah, with her lower jaw dropped comfortably. The gap between her lips is broad vertically while remaining below a full opening.',
    'She holds a relaxed speaking ah with a clear oval mouth opening. Her jaw is visibly lowered and her lips stay relaxed.'
)


def corrective_pose_request(job, request, quality, alternative=0):
    if type(alternative) is not int or not 0 <= alternative < 4:
        raise ValueError('Pose retry budget exhausted')
    view = copy.deepcopy(quality)
    view['reasons'] = copy.deepcopy(quality.get('components', {}).get('pose', {}).get(
        'reasons', [r for r in quality.get('reasons', []) if r.get('code') not in MATERIAL]))
    view['features'] = {k:v for k,v in view.get('features', {}).items() if k != 'refusedMaterialMeasurement'}
    result = diagnose(job, view)
    coverage=view.get('features',{}).get('readerApertureSupport')
    if 'reader-aperture-unsupported' in result['reasons']:
        if not coverage or coverage.get('kind')!='v1-speech-aperture-coverage-v1' or coverage.get('status')!='rejected':
            raise ValueError('Missing measured reader aperture refusal')
        result.update(action='increase-reader-aperture',responsibleStage='photograph-support-under-reader-contract',
                      causeConfidence='measured-contour-coverage',readerApertureSupport=copy.deepcopy(coverage))
    result.update(qualificationScope='pose-only', alternative=alternative,
                  materialReasonsDeferred=copy.deepcopy(quality.get('components', {}).get('material', {}).get('reasons', [])))
    opening = job['frame']['expression']['jawOpen']
    width = job['frame']['expression']['mouthWidth']
    instruction = {
        'increase-reader-aperture': (INTERMEDIATE_APERTURE_REMEDIES[alternative] if opening == .5 else 'She fully opens her mouth to articulate a clear sustained ah, with her lower jaw lowered. The opening between her lips is tall and clearly visible.'),
        'close-entire-seam': 'Her lips touch gently along their whole seam, including both corners, as she hums mmm.',
        'reduce-gap-preserve-teeth': 'She speaks softly with a small relaxed mouth opening and a barely lowered jaw.',
        'reduce-observed-aperture': 'Her lips are barely parted as she begins a quiet spoken vowel.',
        'increase-observed-aperture': ('Her lips are slightly parted with a clearly visible small opening.' if opening == .5 else 'She says a comfortable ah with her lower jaw lowered and a clearly open mouth.'),
    }.get(result['action'])
    if instruction is None:
        return request, result
    shape = {-1:'Her lips are gently rounded and narrow.',0:'Her mouth keeps its natural resting width.',1:'Her lip corners are slightly spread sideways without smiling.'}[width]
    return {**request, 'prompt': instruction+' '+shape+' Keep the same person, natural lip thickness, exact head angle, gaze, framing and lighting. Change only the lips and the necessary lower-jaw motion.'}, result
