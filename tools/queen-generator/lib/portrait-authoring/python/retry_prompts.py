"""Bounded, deterministic alternatives; every retry starts from its native head.

Do not concatenate contradictory corrective prompts onto the failed prompt.
The requested articulation and source perspective remain explicit throughout.
"""
from oral_mask import uses_mask

MAX_ATTEMPTS = 4


def prompt_for(job, attempt):
    if not 0 <= attempt < MAX_ATTEMPTS:
        raise ValueError('Retry budget exhausted')
    if job.get('oralStrategy') == 'separate-oral-materials-v1':
        return job['frame']['prompt']  # Distinct seeds; pose feedback is applied afterwards.
    if attempt == 0:
        return job['frame']['prompt']
    if not 0 < attempt < MAX_ATTEMPTS:
        raise ValueError('Retry budget exhausted')
    angle, kind = job['angle'], job['kind']
    if kind == 'floor':
        # A measured mouth mask preserves the angular source. Distinct pinned
        # seeds supply the bounded alternatives; asking for a tongue tended
        # to produce protruding tissue instead of a visible dental separator.
        return job['frame']['prompt']
    if uses_mask(job, attempt):
        opening, width = (job['frame']['expression'][k] for k in ('jawOpen', 'mouthWidth'))
        if opening == 0:
            shape = 'gently rounded, without protruding' if width == -1 else 'slightly spread sideways, without smiling'
            return (f'Photograph her quietly humming MMM with the lips {shape}. '
                    'The upper and lower lips TOUCH along the ENTIRE seam. The mouth is fully CLOSED. '
                    'No visible teeth, no dark hole, no gap. Keep the exact source head rotation, '
                    'face, natural lip thickness, framing and lighting.')
        vowel = {-1:'OOO',0:'AHH',1:'EHH'}[width]
        aperture = 'a small but visible mouth opening' if opening == .5 else 'an open, lowered jaw'
        shape = {-1:'The lips form a narrow rounded oval with a dark hole inside.',
                 0:'The lips keep their natural width. The upper incisors are visible above a dark mouth cavity.',
                 1:'The mouth forms a wide horizontal oval, with relaxed corners and upper teeth visible above the dark cavity.'}[width]
        return (f'Photograph her saying {vowel} with {aperture}. {shape} '
                'The lower lip rests below the bottom incisors. Keep the exact source head rotation, '
                'face, natural lip thickness, framing and lighting.')
    pose = {
        'front': 'The face stays frontal, with the same eye line and nose perspective.',
        'left': 'Keep the original nearly frontal head angle, with only a SMALL turn toward the LEFT of the picture. Both eyes and most of BOTH cheeks remain visible. Preserve exactly the source nose position between the eyes.',
        'right': 'Keep the original nearly frontal head angle, with only a SMALL turn toward the RIGHT of the picture. Both eyes and most of BOTH cheeks remain visible. Preserve exactly the source nose position between the eyes.',
        'up': 'The head remains tilted BACK at the neck, chin raised, with the exact same visible underside of the nose.',
        'down': 'The head remains bowed FORWARD at the neck. Preserve the top-of-nose view and the raised gaze. The skull stays bowed while the lower jaw articulates independently.',
    }[angle]
    opening, width = (job['frame']['expression'][k] for k in ('jawOpen', 'mouthWidth'))
    if kind == 'mandible':
        articulation = 'Lower the jaw in a relaxed ah vowel. Show both short natural tooth rows, separated by a clear dark cavity. The lower incisors sit just inside the lower lip, with the tongue behind them. Keep the skull still; move only the lower jaw and lips.'
    elif opening == 0:
        articulation = 'The upper and lower lips TOUCH along the ENTIRE mouth seam. The mouth is completely CLOSED, like humming mmm. No visible teeth, no dark opening, no gap.'
    elif width == -1:
        articulation = ('Round and narrow the lips for the vowel oo. ' +
            ('Show a SMALL but distinctly open circular hole between the lips.' if opening == .5 else
             'Lower the jaw enough to show a CLEAR VERTICAL OVAL opening between the rounded lips, with a dark cavity inside. This open vowel has more vertical space than a tiny pursed hole.'))
    else:
        articulation = (('Open the lips for a quiet spoken vowel. Show a short row of upper incisors AND a distinct dark gap below them, with the lower lip visibly separated. The jaw is modestly lowered, about a quarter of a comfortable ah opening. The mouth is visibly open, not a closed smile.' if opening == .5 else
            'Lower the jaw to articulate ah with a CLEAR vertical speaking opening. Reveal the natural upper teeth below the upper lip AND visible dark cavity below the teeth. The lower lip moves down; the skull does not tilt back.') +
            (' Spread the mouth corners slightly sideways for eh, without smiling.' if width == 1 else ' Keep the normal resting mouth width.'))
    if opening == 0:
        articulation += ' ' + ('The closed lips are gently rounded, without protruding.' if width == -1 else 'The closed lips are slightly spread sideways, without smiling.')
    preserve = 'Same person, skin texture, natural lip thickness, nose, eyes, eyebrows, hair, neck, shoulders, camera, framing and light. Photorealistic, ordinary conversation.'
    if angle in ('left', 'right') and attempt == 3:
        return f'Edit ONLY the mouth in this photograph. {articulation} Keep the entire rest of the photograph identical. {preserve}'
    if attempt == 1:
        return f'Edit this photograph. {articulation} {pose} {preserve} Change only the lips and lower jaw.'
    if attempt == 2:
        return f'{pose} Retain this exact head pose in a photographic mouth-only edit. {articulation} {preserve} No head turn or nod.'
    return f'An otherwise identical photograph at precisely the original camera angle. {pose} The only difference is the mouth: {articulation} {preserve} The head is held motionless.'


def flux3_caption(job, request, slot, *, style='diagnostic-v1'):
    """Visible-result captions; the existing diagnostic still owns aperture.

    Anatomical synonyms are fixed across subjects and consume existing slots.
    They never grant acceptance or move an observed angle to expose more teeth.
    """
    if not 0 <= slot < MAX_ATTEMPTS:
        raise ValueError('Retry budget exhausted')
    from flux3_backend import caption
    if style in {'simple-floor-v1', 'simple-floor-no-gap-v1'}:
        # Qualification-only alternative. Replace the old instructions rather
        # than appending more constraints. The measured acceptance policy is
        # independent of this caption and must remain unchanged.
        if job['kind'] != 'floor' or request.get('expression') != {'jawOpen': 1, 'mouthWidth': 0}:
            raise ValueError('Simple floor caption requires the neutral open material role')
        teeth = ('upper and lower teeth', 'upper and lower front teeth',
                 'two natural rows of teeth', 'top and bottom teeth')[slot]
        separator = ', with a dark gap between the rows' if style == 'simple-floor-v1' else ''
        return {**request, 'prompt': caption(
            'Her head remains at the reference angle. Her mouth is comfortably open as if saying ah. '
            f'Her relaxed lips reveal her {teeth}{separator}.')}
    if style != 'diagnostic-v1':
        raise ValueError('Unknown FLUX 3 caption style')
    text = request['prompt']
    if job['kind'] == 'floor':
        dental = (
            'Two natural rows of teeth are visible inside the parted lips, with the lower teeth above the relaxed lower lip.',
            'The lower front teeth have distinct short white edges above the lower lip; a dark mouth cavity separates them from the upper front teeth.',
            'The visible lower incisors and adjacent canine teeth retain their natural shape and perspective. Their enamel crowns sit above the lowered bottom lip, below the dark interval between the two dental arches.',
            'The bottom dental arch is distinguishable as short natural enamel crowns. The lower lip lies below those crowns; the upper arch, dark oral cavity, bottom arch and lower lip remain visually distinct.',
        )[slot]
        text += ' ' + dental
    return {**request, 'prompt': caption(text)}
