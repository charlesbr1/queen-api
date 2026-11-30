"""Verify explicitly assisted ImageGen lineage without granting native provenance.

These records attest to the recorded local input/output chain. They are not a
provider-signed receipt, a model recipe, or an autonomous generation claim.
"""
import hashlib
import json
from pathlib import Path
from PIL import Image
from native_image_alpha import verify_normalized_channels, transparency_requested


def checked(value):
    p = Path(value['path'])
    b = p.read_bytes()
    if (str(p.resolve()) != value['path']
            or hashlib.sha256(b).hexdigest() != value['sha256']
            or len(b) != value['bytes']):
        raise ValueError('Assisted evidence file changed')
    return p


def read(value):
    return json.loads(checked(value).read_text())


def prepared_root(source, root, preparation):
    checked(source); checked(root)
    p = read(preparation)
    effective_source = source
    if p.get('schema') == 'queen.assisted-approved-base-preparation.v1':
        approval = read(p['baseApproval'])
        if (p.get('originalSource') != source
                or approval.get('schema') != 'queen.assisted-base-approval.v1'
                or approval.get('original') != source
                or approval.get('baseApproved') is not True
                or approval.get('posesAuthorized') is not True
                or approval.get('fullPortraitConfirmationPending') is not False
                or not isinstance(approval.get('fullPortraitUserReply'), str)
                or not approval['fullPortraitUserReply']):
            raise ValueError('Explicit complete portrait approval required')
        effective_source = approval['approvedBase']
        checked(effective_source)
        composition = read(approval['composition'])
        if (composition.get('schema') != 'queen.assisted-local-base-composition.v1'
                or composition.get('source') != source
                or composition.get('output') != effective_source
                or p.get('neutralGrayGuide') != root):
            raise ValueError('Approved base composition differs')
        p = read(p['preparation'])
    if (p.get('schema') != 'queen.head.photo-preparation.v1'
            or p['inputs']['input']['sha256'] != effective_source['sha256']
            or p['outputs']['neutralGrayGuide'] != root):
        raise ValueError('Assisted original preparation differs')
    checked(p['inputs']['input'])


def photograph(evidence, source_hash, root_hash, *, depth=0):
    if depth > 8:
        raise ValueError('Assisted edit lineage is too deep')
    request = read(evidence['request'])
    output = read(evidence['output'])
    norm = read(evidence['normalization'])
    checked(evidence['prompt'])
    if (output.get('schema') != 'queen.assistant-imagegen-output.v1'
            or output.get('backend') != 'built-in image_gen'
            or request.get('backend') != 'built-in image_gen'
            or request.get('sourcePhotoSha256') != source_hash
            or request.get('promptSha256') != evidence['prompt']['sha256']):
        raise ValueError('Explicit assisted ImageGen request required')
    checked(request['source'])
    parent = request.get('parentImageEvidence')
    if parent:
        pr, po, pn = photograph(parent, source_hash, root_hash, depth=depth+1)
        if (request.get('parentImageId') != parent['id']
                or request['source'] != po['image']):
            raise ValueError('Assisted parent image differs')
    elif request['source']['sha256'] != root_hash:
        raise ValueError('Assisted edit is not rooted in the original photo')
    references = request.get('referenceImages', [])
    if not isinstance(references, list) or len(references) > 3:
        raise ValueError('Bounded assisted reference images required')
    input_paths = [request['source']['path']]
    for reference in references:
        if reference.get('role') not in ('oral-anatomy', 'identity', 'pose'):
            raise ValueError('Explicit assisted reference role required')
        _, reference_output, _ = photograph(reference['evidence'], source_hash, root_hash, depth=depth+1)
        input_paths.append(reference_output['image']['path'])
    if 'referencedImagePaths' in request and request['referencedImagePaths'] != input_paths:
        raise ValueError('Assisted tool image inputs differ')
    if (norm.get('schema') != 'queen.assisted-photo-normalization.v1'
            or norm.get('operation') != 'square-lanczos-to-768-v1'
            or norm.get('source') != output['image']
            or norm.get('creativeRetouch') is not False):
        raise ValueError('Explicit deterministic normalization required')
    require_transparency=transparency_requested(request,read(output['toolRequest']) if 'toolRequest' in output else None)
    if output.get('transparentBackgroundRequested',require_transparency) != require_transparency:
        raise ValueError('Recorded native transparency request differs')
    verify_normalized_channels(norm,checked,require_transparency)
    return request, output, norm


def expression(receipt, frame, root_hash, anchor):
    if (receipt.get('schema') != 'queen.assisted-expression-generation.v1'
            or receipt.get('status') != 'complete'
            or receipt.get('autonomousGenerationClaim') is not False
            or receipt.get('rootPhoto', {}).get('sha256') != root_hash):
        raise ValueError('Explicit assisted expression lineage required')
    prepared_root(receipt['sourcePhoto'], receipt['rootPhoto'], receipt['photoPreparation'])
    expected = receipt['frame']
    for key in ('id', 'anchor', 'channel', 'amount', 'rgb'):
        if expected[key] != frame.get(key, 1 if key == 'amount' else None):
            raise ValueError('Assisted expression frame differs')
    r, o, n = photograph(expected['evidence'], receipt['sourcePhoto']['sha256'], root_hash)
    if n['output'] != frame['rgb'] or frame['generationId'] != expected['evidence']['id']:
        raise ValueError('Assisted expression output differs')
    if frame['channel'] == 'jawOpen':
        if r.get('expression') != dict(jawOpen=frame.get('amount', 1), mouthWidth=0):
            raise ValueError('Assisted mouth channel differs')
    elif frame['channel'] == 'blink':
        if r.get('channel') != 'blink' or r.get('amount') != frame.get('amount', 1):
            raise ValueError('Assisted blink channel differs')
    else:
        raise ValueError('Unsupported assisted expression channel')
    if frame['anchor'] == 0:
        if r['source']['sha256'] != root_hash:
            raise ValueError('Frontal expression must use the original guide')
    else:
        evidence = anchor.get('assistedImageGenEvidence')
        if not evidence:
            raise ValueError('Explicit assisted head anchor required')
        _, ao, an = photograph(evidence, receipt['sourcePhoto']['sha256'], root_hash)
        if r['source'] != ao['image'] or an['output']['sha256'] != anchor['rgb']['sha256']:
            raise ValueError('Assisted expression does not use its head anchor')
