"""One final photo policy. Alpha is lossless; numerical masks are raw channels."""
import argparse
import io
import json
import os
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import numpy as np
from PIL import Image, ImageCms
from runtime_watermark import RuntimeWatermarker, carrier_region
from texture_watermark import pixels, recover


def watermark_priority(row):
    """Large admissible carriers first; reliable volume layers break size ties."""
    if row['role'] != 'photo':
        return (0, 0, 0)
    with Image.open(row['source']) as source:
        width, height = source.size
        area = 0
        if min(width, height) >= 512:
            try:
                region = carrier_region(np.array(source.convert('RGBA'))[:, :, 3])
                area = region[2] * region[3]
            except ValueError:
                pass
    return (-area, -width*height, {'volume-0': -2, 'volume-1': -1}.get(row['key'], 0))


def reusable_webp(payload):
    """Keep an existing bitstream only when it contains decoding data alone."""
    if payload[:4] != b'RIFF' or payload[8:12] != b'WEBP':
        return False
    offset = 12
    tags = []
    while offset + 8 <= len(payload):
        tag = payload[offset:offset + 4]
        length = int.from_bytes(payload[offset + 4:offset + 8], 'little')
        if tag == b'VP8X' and payload[offset + 8] & ~16:
            return False
        tags.append(tag)
        offset += 8 + length + (length & 1)
    return offset == len(payload) and tags in (
        # An extended lossless input is decoded then encoded as a compact
        # standalone VP8L, matching the final reader's static image contract.
        [b'VP8 '], [b'VP8L'], [b'VP8X', b'ALPH', b'VP8 '],
    )


def source_pixels(row):
    source = Path(row['source'])
    original = source.read_bytes()
    source_image = Image.open(io.BytesIO(original))
    if row.get('pngMaster') and source_image.format != 'PNG':
        raise ValueError(f"Expected a registered PNG master: {row['key']}")
    if getattr(source_image, 'n_frames', 1) != 1:
        raise ValueError('Runtime textures must be static')
    profile = source_image.info.get('icc_profile')
    # Bake colour interpretation into sRGB before discarding the profile.
    if profile:
        source_image = ImageCms.profileToProfile(
            source_image.convert('RGBA'), ImageCms.ImageCmsProfile(io.BytesIO(profile)),
            ImageCms.createProfile('sRGB'), outputMode='RGBA',
        )
    rgba = np.array(source_image.convert('RGBA'))
    if row.get('premultipliedRgba'):
        if rgba.shape != (256, 256, 4) or not row['key'].startswith('mouth-'):
            raise ValueError('Prepared pixels are reserved for 256px oral materials')
        premult = np.frombuffer(Path(row['premultipliedRgba']).read_bytes(), dtype=np.uint8).reshape(256, 256, 4)
        if np.any(premult[:, :, :3] > premult[:, :, 3:4]):
            raise ValueError('Invalid premultiplied oral material')
        rgba = premult.copy()
        alpha = premult[:, :, 3:4].astype(float)
        rgb = np.divide(premult[:, :, :3].astype(float)*255, alpha,
            out=np.zeros((256, 256, 3)), where=alpha>0)
        rgba[:, :, :3] = np.floor(np.clip(rgb, 0, 255)+.5).astype(np.uint8)
    return original, rgba


def is_lossless_source(payload):
    if payload.startswith(b'\x89PNG\r\n\x1a\n'):
        return True
    if payload[:4] != b'RIFF' or payload[8:12] != b'WEBP':
        return False
    offset = 12
    while offset + 8 <= len(payload):
        tag = payload[offset:offset + 4]
        if tag in (b'VP8 ', b'VP8L'):
            return tag == b'VP8L'
        length = int.from_bytes(payload[offset + 4:offset + 8], 'little')
        offset += 8 + length + (length & 1)
    return False


def preserve_master(row):
    original, rgba = source_pixels(row)
    if not is_lossless_source(original):
        raise ValueError(f"Missing lossless input for {row['key']}; reprepare from the native source")
    stream = io.BytesIO()
    Image.fromarray(rgba).save(stream, format='PNG')
    payload = stream.getvalue()
    edit = row.get('edit')
    if edit:
        if sha256(payload).hexdigest() != edit['parentSha256']:
            raise ValueError(f"Retouch refers to another registered master: {row['key']}")
        payload = Path(edit['source']).read_bytes()
        if sha256(payload).hexdigest() != edit['sha256'] or not payload.startswith(b'\x89PNG\r\n\x1a\n'):
            raise ValueError(f"Invalid revised PNG master: {row['key']}")
        with Image.open(io.BytesIO(payload)) as revised:
            alpha = np.array(revised.convert('RGBA'))[:, :, 3]
        if not np.array_equal(alpha, rgba[:, :, 3]):
            raise ValueError(f"Retouch changed the dimensions or alpha: {row['key']}")
    master = Path(row['master'])
    with master.open('xb') as stream:
        stream.write(payload)
    return dict(file=master.name, sha256=sha256(payload).hexdigest(),
                size=list(rgba.shape[1::-1]), sourceSha256=sha256(original).hexdigest())


def encode_baseline(row, mode, *, strict_webp90=False):
    original, rgba = source_pixels(row)
    role = row['role']
    if row.get('alphaReference'):
        with Image.open(row['alphaReference']) as reference:
            alpha = np.array(reference.convert('RGBA'))[:, :, 3]
        if not np.array_equal(rgba[:, :, 3], alpha):
            raise ValueError(f"Texture master dimensions or alpha differ from the reviewed chart: {row['key']}")
    if strict_webp90 and (role != 'photo' or mode != 'webp90'):
        raise ValueError('Strict WebP90 requires a photographic texture')
    if role == 'oral-photo':
        if not row['key'].startswith('mouth-') or rgba.shape != (256, 256, 4):
            raise ValueError('Lossless oral policy requires a photographic mouth tile')
        mode = 'lossless'
    dest = Path(row['output'])
    if role in ('rim', 'fiber'):
        assert np.all(rgba[:, :, 3] == 255)
        if role == 'rim':
            assert np.array_equal(rgba[:, :, 0], rgba[:, :, 1]) and np.array_equal(rgba[:, :, 0], rgba[:, :, 2])
            payload = rgba[:, :, 0].tobytes()
        else:
            assert np.all(rgba[:, :, 2] == 0)
            payload = rgba[:, :, :2].tobytes()
        selected = 'numeric-lossless'
        error = 0.0
    else:
        clean = rgba.copy()
        clean[clean[:, :, 3] == 0, :3] = 0
        selected = 'lossless'
        if strict_webp90:
            output = io.BytesIO()
            Image.fromarray(clean).save(output, format='WEBP', quality=90, alpha_quality=100, method=6)
            payload, selected = output.getvalue(), mode
        elif row.get('baseline'):
            payload = Path(row['baseline']).read_bytes()
        else:
            output = io.BytesIO()
            Image.fromarray(clean).save(output, format='WEBP', lossless=True, quality=100, exact=True, method=6)
            payload = output.getvalue()
        # Existing frontal media is already lossy. Preserve its decoded
        # pixels in the baseline instead of introducing another generation.
        if not strict_webp90 and not row.get('premultipliedRgba') and len(original) < len(payload) and reusable_webp(original):
            payload, selected = original, 'unchanged'
        if not strict_webp90 and mode.startswith('webp'):
            candidate = io.BytesIO()
            Image.fromarray(clean).save(candidate, format='WEBP', quality=int(mode[4:]), alpha_quality=100, method=6)
            if len(candidate.getvalue()) < len(payload):
                payload, selected = candidate.getvalue(), mode
        result = np.array(Image.open(io.BytesIO(payload)).convert('RGBA'))
        assert np.array_equal(result[:, :, 3], rgba[:, :, 3]), 'Alpha changed'
        visible = rgba[:, :, 3] > 0
        delta = result[:, :, :3].astype(float) - rgba[:, :, :3]
        error = float(np.sqrt(np.mean(delta[visible] ** 2))) if np.any(visible) else 0.0
        if mode == 'lossless':
            assert error == 0, 'Baseline visible pixels changed'
    dest.write_bytes(payload)
    return dict(key=row['key'], role=role, selected=selected, originalBytes=len(original),
                encodedSha256=sha256(payload).hexdigest(),
                bytes=len(payload), visibleRgbRMSE=error, alphaExact=True)



AUTO_REPAIR_POLICY = 'unmarked-batch-interior-projection-v1'
MAX_AUTO_REPAIR_TEXTURES = 3


def recover_unmarked_batch(images, reports, config):
    """Recover only a wholly unmarked batch, inside the existing pixel gates.

    Primary marking stays unchanged. Try at most three eligible photos in its
    deterministic order, stopping at the first final verified mark. Each repair
    derives its input hashes and opaque carrier from this texture alone and uses
    the existing single-strength CPU projection (at most three codec passes).
    No subject, copied coordinates, or final archive enters this decision.
    """
    def marked(report):
        w = report.get('watermark', {})
        return w.get('decoded') is True and w.get('status') in ('applied', 'already-present')
    if any(marked(report) for report in reports):
        return
    repair_marker = None
    attempted = 0
    for row, report in zip(images, reports):
        previous = report.get('watermark', {})
        if (row['role'] != 'photo' or row.get('watermarkRepair') or
                previous.get('status') != 'skipped' or previous.get('decoded') is not False or
                previous.get('reason') != 'bounded-attempts-rejected' or
                not any(a.get('rejected') == 'final-pixel-quality-limit' for a in previous.get('attempts', []))):
            continue
        if attempted >= MAX_AUTO_REPAIR_TEXTURES:
            break
        destination = Path(row['output'])
        baseline = destination.read_bytes()
        digest = sha256(baseline).hexdigest()
        if digest != previous.get('baselineSha256') or digest != previous.get('encodedSha256'):
            raise ValueError('Automatic watermark recovery requires the exact skipped baseline')
        _, rgba = source_pixels(row)
        clean = rgba.copy()
        clean[clean[:, :, 3] == 0, :3] = 0
        repair = dict(kind='decoded-baseline-interior-cpu-projection-v1',
                      baselineSha256=digest, sourceRgbaSha256=sha256(clean.tobytes()).hexdigest())
        if repair_marker is None:
            repair_marker = RuntimeWatermarker(config)
        attempted += 1
        payload, proof = repair_marker.mark(baseline, source=clean, quality=90, repair=repair)
        decoded = np.array(Image.open(io.BytesIO(payload)).convert('RGBA'))
        if not np.array_equal(rgba[:, :, 3], decoded[:, :, 3]):
            raise ValueError('Automatic watermark recovery changed alpha')
        proof['automaticRecovery'] = dict(policy=AUTO_REPAIR_POLICY,
            textureAttempt=attempted, maximumTextureAttempts=MAX_AUTO_REPAIR_TEXTURES,
            repairInput=repair, primary=previous)
        proof['baselineVisibleRgbRMSE'] = previous['baselineVisibleRgbRMSE']
        visible = rgba[:, :, 3] > 0
        delta = decoded[:, :, :3].astype(float) - rgba[:, :, :3]
        report['visibleRgbRMSE'] = float(np.sqrt(np.mean(delta[visible] ** 2))) if np.any(visible) else 0.0
        report.update(bytes=len(payload), watermark=proof)
        if proof['status'] == 'applied':
            report['selected'] = 'webp90-watermarked'
        destination.write_bytes(payload)
        if marked(report):
            break


def image_worker_count(cpu_count):
    return max(2, (cpu_count or 1) - 1)


def recover_registered_crop(images, reports, watermarker):
    if any(row.get('watermark', {}).get('decoded') for row in reports):
        return
    for row, report in [(row, report) for row, report in zip(images, reports) if row['role'] == 'photo'][:3]:
        _, rgba = source_pixels(row)
        output = Path(row['output'])
        baseline = output.read_bytes()
        encoded, proof = recover(watermarker, baseline, rgba, deep=True)
        if proof is None:
            continue
        visible = rgba[:, :, 3] > 0
        delta = pixels(encoded)[:, :, :3].astype(float) - rgba[:, :, :3]
        previous = report['watermark']
        watermark = {**previous, **proof, 'decoded': True, 'boundedRegisteredCrop': True,
                     'bytes': len(encoded), 'extraBytes': len(encoded) - len(baseline),
                     'encodedSha256': proof['sha256'], 'baselineSha256': sha256(baseline).hexdigest()}
        watermark.pop('reason', None)
        report.update(bytes=len(encoded), watermark=watermark,
                      visibleRgbRMSE=float(np.sqrt(np.mean(delta[visible]**2))))
        if proof['status'] == 'applied':
            report['selected'] = 'webp90-watermarked'
        output.write_bytes(encoded)
        return


def encode(manifest_path):
    path = Path(manifest_path)
    request = json.loads(path.read_text())
    if request.get('watermark') and request['mode'] != 'webp90':
        raise ValueError('Watermarked production images require WebP90')
    watermarker = RuntimeWatermarker(request['watermark']) if request.get('watermark') else None
    images = request['images']
    if watermarker:
        images = sorted(images, key=watermark_priority)
    # Each worker owns only one image and releases its RGBA/codec buffers after
    # writing the baseline. Results retain small reports, not decoded images.
    workers = min(image_worker_count(os.cpu_count()), max(1, len(images)))
    executor = ThreadPoolExecutor(max_workers=workers)
    try:
        masters = {row['key']: master for row, master in zip(images, executor.map(
            lambda row: preserve_master(row) if row.get('master') else None, images)) if master}
        images = [{**row, 'source': row['master'], 'premultipliedRgba': None} if row.get('master') else row
                  for row in images]
        rows = list(executor.map(lambda row: encode_baseline(row, request['mode'],
            strict_webp90=request.get('strictWebp90', False) and row['role'] == 'photo'), images))
    except BaseException:
        executor.shutdown(wait=True, cancel_futures=True)
        raise
    else:
        executor.shutdown(wait=True)
    # Exactly one lazy neural model, after CPU workers have released their memory.
    # A subprocess termination still cancels the whole job; no archive is emitted
    # until this final report and the minimum-one watermark gate both succeed.
    if watermarker:
        for row, report in zip(images, rows):
            if row['role'] != 'photo':
                continue
            _, rgba = source_pixels(row)
            clean = rgba.copy()
            clean[clean[:, :, 3] == 0, :3] = 0
            destination = Path(row['output'])
            baseline = destination.read_bytes()
            try:
                payload, watermark_report = watermarker.mark(baseline, source=clean, quality=90, repair=row.get('watermarkRepair'))
            except (ValueError, RuntimeError) as exc:
                raise ValueError('Watermark rejected photo ' + row['key'] + ': ' + str(exc)) from exc
            if watermark_report['status'] == 'applied':
                report['selected'] = 'webp90-watermarked'
            result = np.array(Image.open(io.BytesIO(payload)).convert('RGBA'))
            assert np.array_equal(result[:, :, 3], rgba[:, :, 3]), 'Watermark changed alpha'
            visible = rgba[:, :, 3] > 0
            delta = result[:, :, :3].astype(float) - rgba[:, :, :3]
            watermark_report['baselineVisibleRgbRMSE'] = report['visibleRgbRMSE']
            report['visibleRgbRMSE'] = float(np.sqrt(np.mean(delta[visible] ** 2))) if np.any(visible) else 0.0
            report.update(bytes=len(payload), watermark=watermark_report)
            destination.write_bytes(payload)
        if request.get('strictWebp90'):
            recover_registered_crop(images, rows, watermarker)
        else:
            recover_unmarked_batch(images, rows, request['watermark'])
    order = {row['key']: index for index, row in enumerate(request['images'])}
    for row, report in zip(images, rows):
        if row['key'] in masters:
            report['master'] = masters[row['key']]
        report['encodedSha256'] = sha256(Path(row['output']).read_bytes()).hexdigest()
    rows.sort(key=lambda row: order[row['key']])
    Path(request['report']).write_text(json.dumps(rows, indent=2)+'\n')


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('manifest')
    encode(cli.parse_args().manifest)
