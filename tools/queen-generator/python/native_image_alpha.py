"""Native straight PNG alpha: deterministic channel transport, never matting.

A PNG alpha channel is source evidence, not a certificate of anatomical opacity.
In particular alpha 253 inside a face is preserved, not promoted to 255.
"""
import hashlib
import json
from pathlib import Path
import numpy as np
from PIL import Image

ALPHA_KIND = 'queen.native-image-alpha.v1'


def transparency_requested(request, tool_request=None):
    values = [r['transparent_background'] for r in (request, tool_request or {})
              if 'transparent_background' in r]
    if any(type(v) is not bool for v in values) or (values and any(v != values[0] for v in values)):
        raise ValueError('Consistent boolean transparent_background required')
    return bool(values and values[0])


def normalize_channels(image, require_transparency=False):
    if image.mode not in ('RGB', 'RGBA') or image.width != image.height or not 768 <= image.width <= 8192 or (image.mode == 'RGBA' and image.width > 4096):
        raise ValueError('Native square RGB/RGBA PNG at least 768 pixels required (RGBA maximum 4096)')
    alpha = image.getchannel('A') if image.mode == 'RGBA' else None
    actual = alpha is not None and alpha.getextrema()[0] < 255 and alpha.getextrema()[1] > 0
    if require_transparency and not actual:
        raise ValueError('transparent_background=true requires actual nonempty native PNG transparency')
    # Independent straight channels retain RGB at partial coverage. No background
    # unmixing, threshold, opaque fill or alteration of hidden native RGB.
    rgb = image.convert('RGB').resize((768, 768), Image.Resampling.LANCZOS)
    if alpha is None:
        return rgb, None
    a = alpha.resize((768, 768), Image.Resampling.LANCZOS)
    rgba = Image.new('RGBA', a.size, (0, 0, 0, 0)); rgba.putalpha(a)
    return rgb, rgba


def alpha_description(native, normalized):
    a = np.asarray(native.getchannel('A')); b = np.asarray(normalized.getchannel('A'))
    return dict(kind=ALPHA_KIND, sourceMode='RGBA', rgbRepresentation='straight',
        operation='independent-straight-rgb-and-alpha-lanczos-to-768-v1',
        nativeAlphaSha256=hashlib.sha256(a.tobytes()).hexdigest(),
        decodedAlphaSha256=hashlib.sha256(b.tobytes()).hexdigest(),
        nativeRange=[int(a.min()), int(a.max())], normalizedRange=[int(b.min()), int(b.max())],
        interiorOpacityGuaranteed=False, visualReviewRequired=['light-background', 'dark-background'],
        alphaEstimated=False, foregroundRecovered=False)


def verify_normalized_channels(norm, checked, require_transparency=False):
    if norm.get('schema')!='queen.assisted-photo-normalization.v1' or norm.get('operation')!='square-lanczos-to-768-v1' or norm.get('creativeRetouch') is not False:
        raise ValueError('Explicit native image normalization required')
    if norm.get('alphaHelper'):checked(norm['alphaHelper'])
    if norm.get('sourcePreparation'):
        prepared=json.loads(Path(checked(norm['sourcePreparation'])).read_text())
        if prepared.get('sourceAlphaKind')!='native-png-straight' or prepared.get('sourceAlphaUnchanged') is not True or prepared.get('sourceRgbUnchanged') is not True or prepared.get('outputs',{}).get('sourceCropRGBA')!=norm['source']:
            raise ValueError('Principal native alpha framing provenance differs')
        with Image.open(checked(prepared['inputs']['input'])) as original:
            if original.mode!='RGBA' or original.getchannel('A').getextrema()[0]==255:raise ValueError('Principal did not supply native alpha')
    with Image.open(checked(norm['source'])) as source, Image.open(checked(norm['output'])) as output:
        if source.mode=='RGBA' and source.format!='PNG':raise ValueError('Preserved native PNG required')
        rgb, alpha = normalize_channels(source, require_transparency)
        if output.mode != 'RGB' or output.size != (768, 768) or rgb.tobytes() != output.tobytes():
            raise ValueError('Assisted normalization pixels differ')
        evidence = norm.get('nativeAlpha')
        if alpha is None:
            if evidence is not None:
                raise ValueError('Native alpha claimed for an RGB photograph')
            return None
        if evidence is None or evidence.get('description') != alpha_description(source, alpha):
            raise ValueError('Native PNG alpha provenance differs')
        with Image.open(checked(evidence['output'])) as stored:
            if stored.mode != 'RGBA' or stored.size != alpha.size or stored.tobytes() != alpha.tobytes():
                raise ValueError('Native normalized alpha pixels differ')
        return np.asarray(alpha.getchannel('A')).copy()


def row_native_alpha(row):
    """Resolve explicit normalization evidence; silently dropping RGBA is forbidden."""
    from assisted_imagegen import read, checked
    evidence = row.get('nativeAlphaEvidence') or row.get('normalization')
    if evidence is None:
        evidence = row.get('assistedImageGenEvidence', {}).get('normalization') or row.get('assistedEvidence', {}).get('normalization')
    if evidence is not None:
        norm = read(evidence)
        if norm.get('nativeAlpha') is not None or row.get('nativeAlphaEvidence') is not None:
            if norm.get('output') != row['rgb']:
                raise ValueError('Native alpha normalization belongs to another RGB observation')
            alpha = verify_normalized_channels(norm, checked)
            if alpha is None:raise ValueError('Explicit native alpha evidence has no alpha')
            return alpha, dict(normalization=evidence, source=norm['source'], **norm['nativeAlpha'])
    # Legacy RGB rows may use relative paths or their older record shape. Their
    # caller already authenticates these files; do not change that contract.
    with Image.open(row['rgb']['path']) as image:
        if image.mode == 'RGBA':
            checked(row['rgb'])
            if image.format!='PNG' or image.size != (768, 768):
                raise ValueError('Native RGBA PNG observation must be 768x768')
            a = np.asarray(image.getchannel('A')).copy()
            return a, dict(source=row['rgb'], sourceMode='RGBA', rgbRepresentation='straight',
                           alphaEstimated=False, foregroundRecovered=False)
    return None, None
