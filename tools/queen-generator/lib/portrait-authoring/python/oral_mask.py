"""Deterministic photographic mouth masks and verifiable inference recipes."""
import copy
import hashlib
import json
import math
from pathlib import Path

MASK_MODE = 'source-native-mouth-inpaint'
MASK_METHOD = 'measured-mouth-and-chin-v1'
NATIVE_MATERIAL_METHOD = 'native-unmasked-material-retry-v1'
# Q8 is an explicit comparison recipe, never an alias for the default Q4.
MODEL_REVISIONS = {
    'AbstractFramework/flux.2-klein-4b-4bit': '4540c0084d0bcfdd29b19a2b0f62c77bef18f5bd',
    'AbstractFramework/flux.2-klein-4b-8bit': '21764997c7d92ab919d4a51a3ac7f8fb0f36c4a6',
}
SEEDS = (86, 42, 1729, 31415)
SOURCE_MAPPING = 'rgb-lanczos-1024-to-768-v1'
OUTER = (61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146)


def uses_mask(job, attempt):
    return job['kind'] == 'floor' or (job['kind'] == 'grid' and attempt >= 2)


def recipe_for(base, job, attempt):
    if not 0 <= attempt < len(SEEDS):
        raise ValueError('Photographic retry budget exhausted')
    recipe = copy.deepcopy(base)
    if recipe.get('backend') in ('diffusers-flux3-distilled-v1', 'mflux-flux3-distilled-v1'):
        recipe['seed'] = SEEDS[attempt]
        validate_recipe(recipe)
        return recipe
    if uses_mask(job, attempt):
        seed_index = attempt if job['kind'] == 'floor' else attempt-2
        recipe.update(inputMode=MASK_MODE, maskMethod=MASK_METHOD, seed=SEEDS[seed_index])
    return recipe


def validate_recipe(recipe):
    if recipe.get('model') == 'black-forest-labs/flux-3-image-klein':
        from flux3_backend import validate_recipe as validate_flux3
        validate_flux3(recipe)
        if recipe['inputMode'] != 'source-native-expression-edit':
            raise ValueError('Native expression edit required for oral observation')
        return
    if recipe.get('model') not in MODEL_REVISIONS or recipe.get('revision') != MODEL_REVISIONS[recipe['model']]:
        raise ValueError('Unreviewed photographic model revision')
    expected = dict(mlxGen='0.38.0', steps=4, guidance=1.0, size=[768,768])
    if any(recipe.get(k) != v for k,v in expected.items()):
        raise ValueError('FLUX recipe differs from the reviewed one')
    if 'acquisitionMethod' in recipe:
        if (recipe['acquisitionMethod'] != NATIVE_MATERIAL_METHOD
                or recipe.get('inputMode') != 'source-native-expression-edit'
                or type(recipe.get('seed')) is not int or recipe['seed'] not in SEEDS[2:]
                or 'maskMethod' in recipe or 'detailMethod' in recipe):
            raise ValueError('Unreviewed native material acquisition recipe')
    if 'detailMethod' in recipe:
        from oral_detail import METHOD
        if recipe.get('inputMode') != MASK_MODE or recipe['detailMethod'] != METHOD:
            raise ValueError('Unreviewed mouth detail recipe')
    if recipe.get('inputMode') == MASK_MODE:
        if recipe.get('maskMethod') != MASK_METHOD or type(recipe.get('seed')) is not int or recipe['seed'] not in SEEDS:
            raise ValueError('Unreviewed photographic mouth mask recipe')
    elif (recipe.get('inputMode') != 'source-native-expression-edit'
          or (recipe.get('seed') != 86 and recipe.get('acquisitionMethod') != NATIVE_MATERIAL_METHOD)
          or 'maskMethod' in recipe):
        raise ValueError('Unreviewed native oral photograph recipe')


def checked(record):
    path = Path(record['path'])
    if any(p.is_symlink() for p in (path,*path.parents)):
        raise ValueError('Unlinked mask evidence required')
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != record['sha256'] or len(data) != record['bytes']:
        raise ValueError('Photographic mask evidence changed')
    return path


def source_record(path, expected_sha):
    path = Path(path)
    if any(p.is_symlink() for p in (path, *path.parents)):
        raise ValueError('Unlinked mask source required')
    data = path.read_bytes()
    if hashlib.sha256(data).hexdigest() != expected_sha:
        raise ValueError('Photographic mask source changed')
    return dict(path=str(path), sha256=expected_sha, bytes=len(data))


def mapped_sha(mapping, source_sha):
    if (not isinstance(mapping, dict) or set(mapping) != {'method', 'source', 'measured'}
            or mapping['method'] != SOURCE_MAPPING or mapping['source']['sha256'] != source_sha):
        raise ValueError('Invalid photographic mask source mapping')
    from PIL import Image
    with Image.open(checked(mapping['source'])) as source, Image.open(checked(mapping['measured'])) as measured:
        if source.mode != 'RGB' or measured.mode != 'RGB' or source.size != (1024, 1024) or measured.size != (768, 768):
            raise ValueError('Mask source mapping requires native RGB1024 to RGB768')
        if source.resize((768, 768), Image.Resampling.LANCZOS).tobytes() != measured.tobytes():
            raise ValueError('Mask geometry image differs from the exact native resize')
    return mapping['measured']['sha256']


def source_mapping(geometry, source, reference):
    # Frontal expression editing uses the RGB1024 root; stable measurements
    # describe its RGB768 preparation. Prove that exact resize, never join by
    # row order or filename, and record both inputs in the generated receipt.
    rows = json.loads(checked(geometry).read_text())['rows']
    direct = [r for r in rows if r['imageSha256'] == source['sha256']]
    if direct:
        landmarks(geometry, source['sha256'])  # still reject ambiguous rows
        return None
    mapping = dict(method=SOURCE_MAPPING,
        source=source_record(source['path'], source['sha256']),
        measured=source_record(reference['image'], reference['sha256']))
    landmarks(geometry, source['sha256'], mapping)
    return mapping


def landmarks(record, source_sha, mapping=None):
    if mapping is not None:
        source_sha = mapped_sha(mapping, source_sha)
    rows = json.loads(checked(record).read_text())['rows']
    matches = [r for r in rows if r['imageSha256'] == source_sha]
    if len(matches) != 1:
        raise ValueError('Mask geometry must identify exactly one source photograph')
    points = matches[0]['landmarks']
    if len(points) != 478 or any(len(p) != 3 or not all(math.isfinite(v) for v in p) for p in points):
        raise ValueError('Complete finite source landmarks required for the mouth mask')
    return points


def image(points):
    from PIL import Image, ImageDraw
    px = [(p[0]*768,p[1]*768) for p in points]
    iod = math.dist(px[33],px[263])
    if not 30 < iod < 400:
        raise ValueError('Source face scale is unsuitable for a mouth mask')
    lip = [px[i] for i in OUTER]
    left, right = min(p[0] for p in lip), max(p[0] for p in lip)
    top = max(px[2][1]+4, min(p[1] for p in lip)-.05*iod)
    bottom = min(767, px[152][1]+.1*iod)
    bounds = (max(0,left-.18*iod),max(0,top),min(767,right+.18*iod),bottom)
    if bounds[2]-bounds[0] < 20 or bounds[3]-bounds[1] < 20:
        raise ValueError('Source mouth region cannot be observed')
    mask = Image.new('L',(768,768),0)
    ImageDraw.Draw(mask).rounded_rectangle(bounds,radius=.18*iod,fill=255)
    return mask


def verify_frame(frame, recipe):
    validate_recipe(recipe)
    evidence = frame.get('editMask')
    if recipe['inputMode'] != MASK_MODE:
        if evidence is not None:
            raise ValueError('Full-frame photograph cannot claim a masked recipe')
        return
    if not evidence or evidence.get('method') != MASK_METHOD:
        raise ValueError('Masked photograph needs its measured mask evidence')
    expected = image(landmarks(evidence['geometry'],frame['input']['sha256'], evidence.get('sourceMapping')))
    from PIL import Image
    with Image.open(checked(evidence['mask'])) as actual:
        if actual.mode != 'L' or actual.size != expected.size or actual.tobytes() != expected.tobytes():
            raise ValueError('Edit mask differs from the measured photographic mouth')
    if 'detailMethod' in recipe:
        from oral_detail import verify
        verify(frame, evidence.get('detail', {}), checked)
    elif 'detail' in evidence:
        raise ValueError('Detail evidence requires its explicit generation recipe')


def detail_retry(recipe, job, diagnosis, slot):
    """Escalate acquisition only after measured lower-floor refusal; same budget."""
    from oral_detail import METHOD
    if (job['kind'] == 'floor' and recipe['inputMode'] == MASK_MODE and slot in (2, 3)
            and diagnosis and diagnosis['action'] == 'reveal-lower-incisors'):
        return {**recipe, 'detailMethod': METHOD}
    return recipe


def pose_retry(recipe, job, diagnosis, slot):
    """Use the existing measured mask as soon as a grid photo moves the head.

    The early two seeds are distinct from the normal final two masked slots.
    Neither the four-new-photo budget nor any pose threshold changes.
    """
    if recipe.get('backend') in ('diffusers-flux3-distilled-v1', 'mflux-flux3-distilled-v1'):
        return recipe
    from diagnose_retry import POSE
    if (job['kind'] == 'grid' and slot in (0, 1) and diagnosis
            and set(diagnosis.get('reasons', [])) & POSE):
        return {**recipe, 'inputMode': MASK_MODE, 'maskMethod': MASK_METHOD, 'seed': SEEDS[slot+2]}
    return recipe


def material_retry(recipe, job, diagnosis, slot):
    """Try the full native frame when masked acquisition still hides lower teeth.

    Local detail crops produced deformation without recovering the refused
    material. The final two existing slots instead relax only the acquisition
    mask: immutable source, pose/material gates and retry budget stay intact.
    Old detail receipts remain verifiable; new work never selects that route.
    """
    if recipe.get('backend') in ('diffusers-flux3-distilled-v1', 'mflux-flux3-distilled-v1'):
        return recipe
    if (job['kind'] == 'floor' and slot in (2, 3) and diagnosis
            and diagnosis['action'] in {'reveal-lower-incisors', 'increase-observed-aperture'}
            and diagnosis.get('materialMeasurement', {}).get('stage') in {'lower-enamel', 'lower-crown', 'lower-floor'}):
        result = {k:v for k,v in recipe.items() if k not in {'maskMethod', 'detailMethod'}}
        result.update(inputMode='source-native-expression-edit', seed=SEEDS[slot],
                      acquisitionMethod=NATIVE_MATERIAL_METHOD)
        return result
    return recipe
