"""Visible-pixel provenance mark, verified after the final WebP90 bitstream.

Only textures whose bounded mark survives final lossy WebP are marked.
Otherwise their original unmarked bitstream is returned exactly, with an
explicit skipped status. Alpha and numerical masks never carry a watermark.
"""
from hashlib import sha256
import io
import json
from pathlib import Path
import time

import numpy as np
from PIL import Image

OWNER = 'cercledesreines.com'
SCHEME = 'trustmark-q-webp90-v1'
# The site uses this exact 61-bit ownership message, BCH_5 (decoder schema 1).
PAYLOAD_NAME = 'cerclereines'
PAYLOAD = '1' + ''.join(f"{ord(char) - ord('a'):05b}" for char in PAYLOAD_NAME)
DECODER_SCHEMA = 1
assert len(PAYLOAD) == 61
STRENGTHS = (.8, 1., 1.2)
NATIVE_ALPHA_STRENGTHS = (.6, .4)
MIN_VISIBLE_CARRIER_ALPHA = 250
MAX_REGION_RMSE = 2.0
MAX_REGION_DELTA = 16
MODEL_SHA256 = {
    'trustmark_Q.yaml': '43f37103f92efa8bd6b1c5902bb537cc12a981dc699fca19d9bb7de8c62d03d9',
    'decoder_Q.ckpt': 'e3d9cea5406a26590735719f8f15cb10802b11852ae69047eaf4cf17214df781',
    'encoder_Q.ckpt': 'dc382c3f6b4fd568b27d6fbb763d6ffc2d2587126d84afe9d5ee95b4c5d99826',
}
PACKAGE_VERSIONS = {'trustmark': '0.9.2', 'Pillow': '12.1.0', 'numpy': '2.5.3',
                    'torch': '2.14.1', 'torchvision': '0.29.1'}


def preflight():
    """Read-only dependency/model check. No download, inference or user cache."""
    import importlib.metadata
    import importlib.util
    for name, expected in PACKAGE_VERSIONS.items():
        if importlib.metadata.version(name) != expected:
            raise RuntimeError('Watermark requires pinned ' + name + '==' + expected)
    spec = importlib.util.find_spec('trustmark')
    if not spec or not spec.origin:
        raise RuntimeError('TrustMark module is unavailable')
    directory = Path(spec.origin).parent / 'models'
    files = []
    for name, expected in MODEL_SHA256.items():
        path = directory / name
        if not path.is_file() or sha256(path.read_bytes()).hexdigest() != expected:
            raise RuntimeError('Missing or invalid pinned TrustMark Q model: ' + str(path))
        files.append({'path': str(path), 'sha256': expected, 'bytes': path.stat().st_size})
    return {'ready': True, 'scheme': SCHEME, 'owner': OWNER,
            'encoding': 'BCH_5', 'decoderSchema': DECODER_SCHEMA, 'payload': PAYLOAD,
            'packages': dict(PACKAGE_VERSIONS), 'models': files, 'networkRequired': False}


def carrier_region(alpha):
    """Derivable from exact alpha, without metadata or an invisible RGB carrier.

    Only large textures with a fully opaque 256px square qualify. All tie
    breaks are deterministic; small textures never invoke the neural model.
    Decoding an extracted RGBA texture can recover the same square. Cropping,
    alpha removal or a rendered screenshot requires a separate detector;
    this function intentionally makes no claim about those transformations.
    """
    if alpha.ndim != 2 or alpha.dtype != np.uint8:
        raise ValueError('Watermark alpha must be a uint8 plane')
    if min(alpha.shape) < 512:
        raise ValueError('image-too-small')
    sums = np.pad((alpha == 255).astype(np.int32), ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    size = 256
    counts = sums[size:, size:] - sums[:-size, size:] - sums[size:, :-size] + sums[:-size, :-size]
    matches = np.argwhere(counts == size * size)
    if len(matches):
        y, x = map(int, matches[0])
        return x, y, size, size
    raise ValueError('no-large-opaque-carrier')


def interior_carrier(alpha):
 if alpha.ndim!=2 or alpha.dtype!=np.uint8 or min(alpha.shape)<512:raise ValueError('Invalid large photograph alpha')
 opaque=alpha==255
 if np.count_nonzero(opaque)<256*256:raise ValueError('No fully opaque photographic carrier')
 I=np.pad(opaque.astype(np.int32),((1,0),(1,0))).cumsum(0).cumsum(1);cy,cx=np.argwhere(opaque).mean(0);candidates=[]
 for y in range(0,alpha.shape[0]-255,16):
  for x in range(0,alpha.shape[1]-255,16):
   margin=-1
   for m in range(0,min(x,y,alpha.shape[1]-x-256,alpha.shape[0]-y-256)+1):
    count=I[y+256+m,x+256+m]-I[y-m,x+256+m]-I[y+256+m,x-m]+I[y-m,x-m]
    if count!=(256+2*m)**2:break
    margin=m
   if margin>=0:candidates.append((margin,-((x+128-cx)**2+(y+128-cy)**2),x,y))
 if not candidates:raise ValueError('No fully opaque photographic carrier')
 best=max(candidates);return (best[2],best[3],256,256),int(best[0]),len(candidates)


def carrier_regions(alpha):
    """At most two alpha-derived carriers, preserving the historical one first.

    A single alternative is the first opaque square aligned with the 16px WebP
    block grid. With no opaque square, select one near-opaque interior square;
    its mark must also decode on black and white composites. Selection never
    depends on RGB, model scores or stored metadata, and never changes alpha.
    """
    try:
        primary = carrier_region(alpha)
    except ValueError as error:
        if str(error) != 'no-large-opaque-carrier':
            raise
        # Native RGBA photographs can retain 252/253 throughout the face.
        # This is a selection mask only: never promote the source alpha.
        selection = np.uint8(alpha >= MIN_VISIBLE_CARRIER_ALPHA) * 255
        try:
            return [interior_carrier(selection)[0]]
        except ValueError:
            raise error
    size = 256
    sums = np.pad((alpha == 255).astype(np.int32), ((1, 0), (1, 0))).cumsum(0).cumsum(1)
    for y in range(0, alpha.shape[0] - size + 1, 16):
        for x in range(0, alpha.shape[1] - size + 1, 16):
            count = sums[y+size, x+size] - sums[y, x+size] - sums[y+size, x] + sums[y, x]
            if count == size * size:
                aligned = (x, y, size, size)
                return [primary] if aligned == primary else [primary, aligned]
    return [primary]


def detection_regions(alpha):
    legacy = carrier_regions(alpha)
    for region in legacy:
        yield region
    try:
        additional = interior_carrier(alpha)[0]
        if additional not in legacy:
            yield additional
    except ValueError:
        pass


def load_backend(device=None):
    if device not in (None, 'cpu', 'mps'):
        raise ValueError('Unsupported watermark device')
    # Import lazily: ordinary builds and numerical-mask tests do not need Torch.
    preflight()
    import torch
    from trustmark import TrustMark

    class OfflineTrustMark(TrustMark):
        def check_and_download(self, filename):
            file = Path(filename)
            expected = MODEL_SHA256.get(file.name)
            if not expected or not file.is_file() or sha256(file.read_bytes()).hexdigest() != expected:
                raise RuntimeError('Missing or invalid pinned TrustMark Q model: ' + str(file))

    torch.set_num_threads(min(4, torch.get_num_threads()))
    model = OfflineTrustMark(model_type='Q', encoding_type=TrustMark.Encoding.BCH_5,
                             device=device or ('mps' if torch.backends.mps.is_available() else 'cpu'),
                             verbose=False, loadRemover=False, loadBBoxDetector=False)
    if model.schemaCapacity() != len(PAYLOAD):
        raise RuntimeError('TrustMark Q BCH_5 capacity must match the site 61-bit payload')
    if model.encoder is None or model.decoder is None:
        raise RuntimeError('Pinned TrustMark Q models are unavailable; generation cannot mark textures')
    return model


def bounded_quality_projection(working, baseline, payload, region, quality):
    """At most two codec-support projections. Final guards retain their baseline."""
    x, y, width, height = region
    visible = baseline[:, :, 3] > 0
    alpha = baseline[:, :, 3:4].astype(float) / 255
    attempts = []
    for step in range(3):
        output = io.BytesIO()
        Image.fromarray(working).save(output, format='WEBP', quality=quality, alpha_quality=100, method=6)
        encoded = output.getvalue()
        decoded = np.array(Image.open(io.BytesIO(encoded)).convert('RGBA'))
        if not np.array_equal(baseline[:, :, 3], decoded[:, :, 3]):
            raise ValueError('Watermark projection changed alpha')
        composite = (decoded[:, :, :3].astype(float)-baseline[:, :, :3])*alpha
        rmse = float(np.sqrt(np.mean(composite[visible]**2)))
        maximum = float(np.abs(composite[visible]).max())
        attempts.append({'pass':step, 'compositeRgbRMSE':rmse, 'maxCompositeRgbDelta':maximum,
                         'sha256':sha256(encoded).hexdigest(), 'bytes':len(encoded)})
        if (rmse <= 1.5 and maximum <= 16) or step == 2:
            return encoded, decoded, attempts
        bad = np.argwhere(np.abs(composite)>16)
        if not len(bad):
            return encoded, decoded, attempts
        support, bound = (2,10) if step == 0 else (6,8)
        pad = 0 if step == 0 else 2
        blocks = sorted({(int(yy)//2*2-pad,int(xx)//2*2-pad) for yy,xx,c in bad})
        if any(not(y<=yy and yy+support<=y+height and x<=xx and xx+support<=x+width) for yy,xx in blocks):
            return encoded, decoded, attempts
        attempts[-1]['projectedBlocks'] = [list(p) for p in blocks]
        attempts[-1]['codecSupport'] = support
        attempts[-1]['sourceBound'] = bound
        for yy,xx in blocks:
            base = baseline[yy:yy+support,xx:xx+support,:3].astype(int)
            working[yy:yy+support,xx:xx+support,:3] = np.clip(
                working[yy:yy+support,xx:xx+support,:3],np.maximum(0,base-bound),np.minimum(255,base+bound)).astype(np.uint8)


class RuntimeWatermarker:
    def __init__(self, config, backend=None):
        if config != {'enabled': True, 'owner': OWNER, 'scheme': 'trustmark-q'}:
            raise ValueError('Invalid watermark policy; expected enabled TrustMark Q for ' + OWNER)
        self._backend = backend
        self.cache = {}

    @property
    def backend(self):
        if self._backend is None:
            self._backend = load_backend()
        return self._backend

    def _detect_region(self, rgba, region):
        x, y, width, height = region
        patch = rgba[y:y+height, x:x+width]
        alpha = patch[:, :, 3:4].astype(float) / 255
        if np.any(patch[:, :, 3] < MIN_VISIBLE_CARRIER_ALPHA):
            return False
        images = [patch[:, :, :3]]
        if np.any(patch[:, :, 3] != 255):
            # A mark hidden only in uncomposited RGB is not sufficient.
            images += [np.rint(patch[:, :, :3]*alpha + bg*(1-alpha)).astype(np.uint8)
                       for bg in (0, 255)]
        for image in images:
            message, found, schema = self.backend.decode(Image.fromarray(image), MODE='binary')
            if not (found and str(schema) == str(DECODER_SCHEMA) and message == PAYLOAD):
                return False
        return True

    def detected_region(self, rgba):
        for region in detection_regions(rgba[:, :, 3]):
            if self._detect_region(rgba, region):
                return region
        return None

    def detect(self, rgba):
        return self.detected_region(rgba) is not None

    def verify_region(self, rgba, region):
        """Verify a receipt's registered crop against the actual final pixels."""
        if (rgba.ndim != 3 or rgba.shape[2] != 4 or rgba.dtype != np.uint8 or
                len(region) != 4 or not all(type(value) is int for value in region)):
            raise ValueError('Invalid watermark verification crop')
        x, y, width, height = region
        if (x < 0 or y < 0 or width != height or not 96 <= width <= 320 or
                x + width > rgba.shape[1] or y + height > rgba.shape[0]):
            raise ValueError('Watermark verification crop is outside the texture')
        return self._detect_region(rgba, region)

    def mark(self, payload, source=None, quality=90, repair=None):
        """Try bounded marking; preserve the exact Q90 baseline if it cannot survive.

        `source` is the author's clean RGBA, before the one final lossy encode.
        Passing it avoids a second lossy generation merely to add the mark.
        A skipped texture remains usable and is never reported as marked.
        Every admissible large texture is tried, even after earlier successes.
        """
        if quality != 90:
            raise ValueError('Production watermark policy requires WebP90')
        start = time.monotonic()
        baseline = np.array(Image.open(io.BytesIO(payload)).convert('RGBA'))
        original = baseline.copy() if source is None else np.asarray(source).copy()
        if original.dtype != np.uint8 or original.shape != baseline.shape:
            raise ValueError('Invalid watermark source')
        if not np.array_equal(original[:, :, 3], baseline[:, :, 3]):
            raise ValueError('Source and baseline alpha differ')
        original[original[:, :, 3] == 0, :3] = 0
        native_original = original.copy()
        if repair is not None:
            if (set(repair) != {'kind','baselineSha256','sourceRgbaSha256'} or
                repair['kind'] != 'decoded-baseline-interior-cpu-projection-v1' or
                repair['baselineSha256'] != sha256(payload).hexdigest() or
                repair['sourceRgbaSha256'] != sha256(original.tobytes()).hexdigest()):
                raise ValueError('Unbound watermark repair input')
            original = baseline.copy()
            if self._backend is None:
                self._backend = load_backend(device='cpu')
            if str(next(self.backend.encoder.parameters()).device) != 'cpu':
                raise ValueError('Watermark repair requires explicit CPU constructor')
        key = sha256(payload + original.tobytes() + (b'' if repair is None else json.dumps(repair,sort_keys=True).encode())).hexdigest()
        if key in self.cache:
            data, report = self.cache[key]
            return data, dict(report, cached=True, seconds=time.monotonic()-start)
        report = {'scheme': SCHEME, 'owner': OWNER, 'payload': PAYLOAD, 'payloadName': PAYLOAD_NAME,
                  'encoding': 'BCH_5', 'decoderSchema': DECODER_SCHEMA,
                  'status': 'skipped', 'decoded': False, 'alphaExact': True,
                  'baselineBytes': len(payload), 'baselineSha256': sha256(payload).hexdigest(),
                  'attempts': [], 'quality': quality, 'cached': False}

        def skipped(reason):
            report.update(reason=reason, bytes=len(payload), extraBytes=0,
                          encodedSha256=sha256(payload).hexdigest(),
                          seconds=time.monotonic()-start)
            self.cache[key] = payload, dict(report)
            return payload, report

        try:
            regions = [interior_carrier(original[:, :, 3])[0]] if repair else carrier_regions(original[:, :, 3])
        except ValueError as error:
            return skipped(str(error))
        x, y, width, height = regions[0]
        region_alpha = original[y:y+height, x:x+width, 3]
        opaque = bool(np.all(region_alpha == 255))
        report.update(region=list(regions[0]), regionOpaque=opaque,
                      regionAlphaMinimum=int(region_alpha.min()),
                      verificationBackgrounds=[] if opaque else [0, 255])
        existing = self.detected_region(baseline)
        if existing is not None:
            # Preserve the original bytes and avoid marking an already marked
            # image a second time. The detection still comes from final bytes.
            report.update(status='already-present', decoded=True, region=list(existing))
            return skipped('verified-existing-mark')
        report['unmarkedDetected'] = False
        visible = baseline[:, :, 3] > 0
        alpha = baseline[:, :, 3:4].astype(float) / 255
        for region in regions:
            x, y, width, height = region
            patch = original[y:y+height, x:x+width, :3]
            strengths = STRENGTHS if opaque else NATIVE_ALPHA_STRENGTHS
            for strength in ((1.,) if repair else strengths):
                result = original.copy()
                result[y:y+height, x:x+width, :3] = np.array(self.backend.encode(
                    Image.fromarray(patch), PAYLOAD, MODE='binary', WM_STRENGTH=strength))
                delta = result[y:y+height, x:x+width, :3].astype(float) - patch
                rmse, maximum = float(np.sqrt(np.mean(delta ** 2))), int(np.abs(delta).max())
                attempt = {'strength': strength, 'region': list(region), 'regionRgbRMSE': rmse, 'markMaxRgbDelta': maximum}
                report['attempts'].append(attempt)
                if rmse > MAX_REGION_RMSE or maximum > MAX_REGION_DELTA:
                    attempt['rejected'] = 'mark-pixel-quality-limit'
                    continue
                output = io.BytesIO()
                Image.fromarray(result).save(output, format='WEBP', quality=quality,
                                             alpha_quality=100, method=6)
                encoded = output.getvalue()
                decoded = np.array(Image.open(io.BytesIO(encoded)).convert('RGBA'))
                if not np.array_equal(original[:, :, 3], decoded[:, :, 3]):
                    raise ValueError('Watermark changed alpha')
                if repair:
                    encoded, decoded, projection = bounded_quality_projection(result, baseline, payload, region, quality)
                    delta = result[y:y+height,x:x+width,:3].astype(float)-patch
                    rmse, maximum = float(np.sqrt(np.mean(delta**2))), int(np.abs(delta).max())
                    attempt.update(projection=projection, additionalQ90GenerationOnPortrait=True,
                                   regionRgbRMSE=rmse, markMaxRgbDelta=maximum)
                    if rmse > MAX_REGION_RMSE or maximum > MAX_REGION_DELTA:
                        attempt['rejected'] = 'mark-pixel-quality-limit'
                        continue
                    nd = decoded[:,:,:3].astype(float)-native_original[:,:,:3]
                    attempt.update(sourceVisibleRgbRMSE=float(np.sqrt(np.mean(nd[visible]**2))),
                                   sourceCompositeRgbRMSE=float(np.sqrt(np.mean((nd*alpha)[visible]**2))),
                                   sourceMaxCompositeRgbDelta=float(np.abs((nd*alpha)[visible]).max()))
                diff = decoded[:, :, :3].astype(float) - baseline[:, :, :3]
                incremental = float(np.sqrt(np.mean(diff[visible] ** 2)))
                composite = diff * alpha
                composite_rmse = float(np.sqrt(np.mean(composite[visible] ** 2)))
                composite_max = float(np.abs(composite[visible]).max())
                attempt.update(visibleRgbRMSE=incremental, compositeRgbRMSE=composite_rmse,
                               maxCompositeRgbDelta=composite_max, bytes=len(encoded))
                if composite_rmse > 1.5 or composite_max > 16:
                    attempt['rejected'] = 'final-pixel-quality-limit'
                    continue
                if len(encoded) > len(payload) * 1.03:
                    attempt['rejected'] = 'size-limit'
                    continue
                # Check final pixels, including visible composites for native alpha.
                attempt['decoded'] = self._detect_region(decoded, region)
                if not attempt['decoded']:
                    attempt['rejected'] = 'message-not-recovered'
                    continue
                if repair:
                    report.update(repair=repair,projection=projection,additionalQ90GenerationOnPortrait=True,sourceVisibleRgbRMSE=attempt['sourceVisibleRgbRMSE'],sourceCompositeRgbRMSE=attempt['sourceCompositeRgbRMSE'],sourceMaxCompositeRgbDelta=attempt['sourceMaxCompositeRgbDelta'])
                report.update(status='applied', decoded=True, strength=strength, region=list(region),
                              regionRgbRMSE=rmse, maxRgbDelta=maximum,
                              visibleRgbRMSE=incremental, compositeRgbRMSE=composite_rmse,
                              maxCompositeRgbDelta=composite_max, bytes=len(encoded),
                              extraBytes=len(encoded)-len(payload), storage='webp90',
                              encodedSha256=sha256(encoded).hexdigest(),
                              seconds=time.monotonic()-start)
                self.cache[key] = encoded, dict(report)
                return encoded, report
        return skipped('bounded-attempts-rejected')


if __name__ == '__main__':
    import argparse
    import json
    parser = argparse.ArgumentParser(description='Verify the visible-pixel watermark of an extracted RGBA texture')
    parser.add_argument('image', nargs='?')
    parser.add_argument('--preflight', action='store_true')
    parser.add_argument('--region', nargs=4, type=int, metavar=('X', 'Y', 'W', 'H'),
                        help='Verify the registered crop recorded for a delivered texture')
    parser.add_argument('--verify-request', help='Independently verify final outputs and the encoder report')
    args = parser.parse_args()
    if sum(bool(v) for v in (args.image, args.preflight, args.verify_request)) != 1:
        parser.error('choose exactly one image, --preflight, or --verify-request')
    if args.region and not args.image:
        parser.error('--region requires an image')
    if args.preflight:
        if args.image:
            parser.error('--preflight does not take an image')
        print(json.dumps(preflight()))
        raise SystemExit(0)
    verifier = RuntimeWatermarker({'enabled': True, 'owner': OWNER, 'scheme': 'trustmark-q'})
    if args.verify_request:
        request = json.loads(Path(args.verify_request).read_text())
        reports = {r['key']: r for r in json.loads(Path(request['report']).read_text())}
        summary = {'verified': True, 'photos': 0, 'applied': 0, 'skipped': 0, 'alreadyPresent': 0, 'numeric': 0}
        for row in request['images']:
            report = reports[row['key']]
            if row['role'] in ('rim', 'fiber'):
                if 'watermark' in report:
                    raise ValueError('Numerical mask has a watermark report')
                summary['numeric'] += 1
                continue
            wm = report['watermark']
            if any(wm.get(key) != value for key, value in {
                'scheme': SCHEME, 'owner': OWNER, 'payload': PAYLOAD,
                'encoding': 'BCH_5', 'decoderSchema': DECODER_SCHEMA,
            }.items()):
                raise ValueError('Watermark report differs from the site contract: '+row['key'])
            payload = Path(row['output']).read_bytes()
            if sha256(payload).hexdigest() != wm['encodedSha256']:
                raise ValueError('Final image hash differs from its report: '+row['key'])
            rgba = np.array(Image.open(io.BytesIO(payload)).convert('RGBA'))
            try:
                found = verifier.verify_region(rgba, wm['region']) if wm.get('boundedRegisteredCrop') else verifier.detect(rgba)
            except ValueError:
                found = False
            if bool(wm['decoded']) != found:
                raise ValueError('Final watermark detection differs from report: '+row['key'])
            if found != (wm['status'] in ('applied', 'already-present')):
                raise ValueError('Watermark status differs from final detection: '+row['key'])
            if wm['status'] == 'skipped':
                if sha256(payload).hexdigest() != wm['baselineSha256']:
                    raise ValueError('Skipped image was not preserved exactly: '+row['key'])
                summary['skipped'] += 1
            elif wm['status'] == 'applied':
                summary['applied'] += 1
            elif wm['status'] == 'already-present':
                summary['alreadyPresent'] += 1
            else:
                raise ValueError('Unknown watermark status: '+row['key'])
            summary['photos'] += 1
        if summary['applied'] + summary['alreadyPresent'] < 1:
            raise ValueError('No verified photographic watermark survives final WebP90')
        print(json.dumps(summary))
        raise SystemExit(0)
    image = np.array(Image.open(args.image).convert('RGBA'))
    found = verifier.verify_region(image, args.region) if args.region else verifier.detect(image)
    print(json.dumps({'detected': found, 'owner': OWNER if found else None, 'scheme': SCHEME}))
    raise SystemExit(0 if found else 1)
