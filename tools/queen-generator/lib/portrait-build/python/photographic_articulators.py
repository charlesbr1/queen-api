"""Authenticated extra whole-mouth photos in otherwise unused closed slots.

Targets are control commands, never inferred measurements of tongue position.
No closed lip pixels or normal oral observations are replaced.
"""
import copy
import json
import math
import shutil
from pathlib import Path

INPUT_KIND = 'photographic-oral-observation-inputs-v2'
ARTICULATOR_KIND = 'photographic-oral-articulator-inputs-v1'
COMMAND_KEYS = {'tile', 'parentTile', 'control', 'target', 'gesture'}
REVIEW_KEYS = {'sourceRgbSha256', 'generationSha256', 'evidenceSha256', 'visibility'}


def checked_articulators(calibration, measurements):
    from photographic_oral_materials import HASH, SEMANTICS, generation_evidence
    value = calibration['photographicOral']
    if value['kind'] != INPUT_KIND:
        return []
    sidecar = value.get('articulators')
    if (not isinstance(sidecar, dict) or set(sidecar) != {'kind', 'review', 'observations'}
            or sidecar['kind'] != ARTICULATOR_KIND or not sidecar['observations']
            or len(sidecar['observations']) > 15):
        raise ValueError('Explicit photographic articulator inputs required')
    review = sidecar['review']
    if (not isinstance(review, dict) or set(review) != {'path', 'sha256'}
            or not isinstance(review['sha256'], str) or not HASH.fullmatch(review['sha256'])):
        raise ValueError('Articulator visibility review binding required')
    rows = [r for data in measurements for r in sorted(data['rows'], key=lambda r: (r['width'], r['opening']))]
    if len(rows) != 45:
        raise ValueError('Complete ordered parent grids required')
    seen, sources, result = set(), {r['rgb']['sha256'] for r in rows}, []
    for item in sidecar['observations']:
        if not isinstance(item, dict) or set(item) != COMMAND_KEYS | REVIEW_KEYS | {'observation', 'measurementSha256'}:
            raise ValueError('Unknown or missing photographic articulator property')
        tile, parent = item['tile'], item['parentTile']
        if (type(tile) is not int or type(parent) is not int or not 0 <= tile < 45
                or not 0 <= parent < 45 or tile % 3 != 0 or parent % 3 == 0
                or tile // 9 != parent // 9 or tile in seen):
            raise ValueError('Distinct closed slot and open parent at same angle required')
        target = item['target']
        if (item['control'] != 'tongueTip' or item['gesture'] != 'apical-contact'
                or type(target) not in (float, int) or not math.isfinite(target) or not 0 < target <= 1):
            raise ValueError('Finite supported photographic articulation command required')
        for key in ('sourceRgbSha256', 'generationSha256', 'evidenceSha256', 'measurementSha256'):
            if not isinstance(item[key], str) or not HASH.fullmatch(item[key]):
                raise ValueError('Invalid photographic articulator hash')
        visible = item['visibility']
        if (not isinstance(visible, dict) or set(visible) != set(SEMANTICS)
                or any(type(visible[k]) is not bool for k in SEMANTICS) or not visible['tongue']):
            raise ValueError('Explicit visible apical tongue review required')
        row = item['observation']
        if (item['sourceRgbSha256'] in sources or row['rgb']['sha256'] != item['sourceRgbSha256']
                or row.get('reference') is not False
                or (row['width'], row['opening']) != (rows[parent]['width'], rows[parent]['opening'])):
            raise ValueError('Distinct articulation photograph at actual parent pose required')
        if (generation_evidence(row).get('sha256') != item['generationSha256']
                or item['evidenceSha256'] != review['sha256']):
            raise ValueError('Articulator generation or visibility evidence differs')
        sources.add(item['sourceRgbSha256']); seen.add(tile); result.append(copy.deepcopy(item))
    return result


def prepare_articulators(source, calibration, grids, out):
    """Copy hash-checked extra measurements into the self-contained bundle."""
    from photographic_oral_materials import chart
    if source['photographicOral']['kind'] != INPUT_KIND:
        return
    sidecar = calibration['photographicOral']['articulators']
    record = sidecar['review']; review_file = Path(record['path'])
    if chart.sha(review_file) != record['sha256']:
        raise ValueError('Articulator review changed')
    review = json.loads(review_file.read_text())
    if (review.get('schema') != 'queen.photographic-oral-articulator-review.v1'
            or review.get('visualAccepted') is not True
            or review.get('sourcePhotoSha256') != source['source']['sha256']):
        raise ValueError('Subject-bound visual articulator review required')
    expected = [{k: v for k, v in item.items() if k != 'evidenceSha256'} for item in sidecar['observations']]
    if review.get('observations') != expected:
        raise ValueError('Articulation commands or source evidence differ from review')
    for item in sidecar['observations']:
        if set(item) != COMMAND_KEYS | REVIEW_KEYS | {'measurement', 'rowId'}:
            raise ValueError('Unknown raw articulation input property')
        measurement = item.pop('measurement'); file = Path(measurement['path'])
        if set(measurement) != {'path', 'sha256'} or chart.sha(file) != measurement['sha256']:
            raise ValueError('Articulator measurement changed')
        rows = json.loads(file.read_text())['rows']
        row_id = item.pop('rowId')
        selected = [r for r in rows if r['id'] == row_id]
        if len(selected) != 1:
            raise ValueError('Unique measured articulation row required')
        row = selected[0]; original = Path(row['rgb']['path'])
        if chart.sha(original) != row['rgb']['sha256']:
            raise ValueError('Articulator photograph changed')
        destination = out / 'photos' / (row['rgb']['sha256'] + '.png')
        if not destination.exists():
            shutil.copyfile(original, destination)
        row['rgb']['path'] = str(destination.relative_to(out))
        item['observation'] = row; item['measurementSha256'] = measurement['sha256']
    checked_articulators(calibration, [data for _, data in grids])
    # Review remains in the same immutable inventory as all photo inputs.
    shutil.copyfile(review_file, out / 'articulator-review.json')
    sidecar['review']['path'] = 'articulator-review.json'
