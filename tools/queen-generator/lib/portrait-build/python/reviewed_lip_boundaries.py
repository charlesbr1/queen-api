"""Replay reviewed native lip contours without mutating landmark evidence."""
import copy
import hashlib
import json
from pathlib import Path
import numpy as np
from PIL import Image
from observed_cavity_mask import validate_contour


def checked(record, json_value=False):
    if (not isinstance(record, dict) or set(record) != {'path', 'sha256', 'bytes'}
            or not isinstance(record['path'], str) or type(record['bytes']) is not int
            or record['bytes'] <= 0):
        raise ValueError('Bound reviewed lip file required')
    path = Path(record['path'])
    if not path.is_absolute() or any(p.is_symlink() for p in [path, *path.parents]):
        raise ValueError('Reviewed lip file must be absolute without symlinks')
    limit = 2*1024*1024 if json_value else 64*1024*1024
    if path.stat().st_size != record['bytes'] or record['bytes'] > limit:
        raise ValueError('Reviewed lip dependency exceeds file limit or changed')
    data = path.read_bytes()
    if len(data) != record['bytes'] or hashlib.sha256(data).hexdigest() != record['sha256']:
        raise ValueError('Reviewed lip dependency changed')
    return json.loads(data) if json_value else data


def load_reviewed_boundary(row):
    if row.get('observedMobileLabialBoundary') is not None:
        if row.get('observedCavityBoundary') is not None:
            raise ValueError('Two different native lip observables cannot replace one material edge')
        return load_mobile_labial_boundary(row)
    value = row.get('observedCavityBoundary')
    if value is None:
        return None
    fields = {'kind', 'sourceRgbSha256', 'contour', 'review', 'normalization',
              'nativeSize', 'upper768', 'lower768'}
    if (not isinstance(value, dict) or set(value) != fields
            or value['kind'] != 'reviewed-native-cavity-chart-v1'
            or value['sourceRgbSha256'] != row['rgb']['sha256']
            or row['opening'] <= 0 or row['reference']):
        raise ValueError('Reviewed boundary/photo mismatch')
    contour = checked(value['contour'], True)
    review = checked(value['review'], True)
    normalization = checked(value['normalization'], True)
    checked(contour['native'])
    with Image.open(contour['native']['path']) as image:
        size = image.size
    if (not isinstance(contour.get('size'), list) or len(contour['size']) != 2
            or any(type(v) is not int or not 2 <= v <= 16384 for v in contour['size'])):
        raise ValueError('Invalid native lip dimensions')
    for key in ('upper', 'lower'):
        branch = contour.get(key)
        if (not isinstance(branch, list) or not 3 <= len(branch) <= 512
                or any(not isinstance(p, list) or len(p) != 2
                       or any(type(v) not in (float, int) or not np.isfinite(v)
                              or v < 0 or v >= size[j] for j, v in enumerate(p)) for p in branch)):
            raise ValueError('Finite native lip coordinates required')
    upper, lower = validate_contour(contour, contour['native'], row['rgb']['sha256'], size)
    if (review.get('kind') != 'observed-native-cavity-boundary-review-v1'
            or review.get('contour') != value['contour'] or review.get('native') != contour['native']
            or review.get('boundaryVisuallyReviewed') is not True
            or review.get('photographedEnamelPreserved') is not True):
        raise ValueError('Bound visual lip boundary review required')
    checked(review['overlay'])
    if (normalization.get('schema') != 'queen.assisted-photo-normalization.v1'
            or normalization.get('operation') != 'square-lanczos-to-768-v1'
            or normalization.get('source') != contour['native']
            or normalization.get('output', {}).get('sha256') != row['rgb']['sha256']
            or normalization.get('originalPreserved') is not True
            or normalization.get('creativeRetouch') is not False
            or list(size) != value['nativeSize'] or size[0] != size[1]):
        raise ValueError('Reviewed lip normalization differs')
    checked(normalization['output']); checked(normalization['helper'])
    result = [(branch+.5)*768/np.asarray(size)-.5 for branch in (upper, lower)]
    for key, branch in zip(('upper768', 'lower768'), result):
        provided = np.asarray(value[key], dtype=float)
        if provided.shape != branch.shape or not np.isfinite(provided).all() or not np.allclose(provided, branch, atol=1e-10, rtol=0):
            raise ValueError('Derived lip contour differs from native replay')
    return result


def apply_reviewed_front_rows(raw_rows, reviewed_rows, evidence):
    if reviewed_rows is None and evidence is None:
        return raw_rows
    if (not isinstance(reviewed_rows, list) or len(raw_rows) != 9 or len(reviewed_rows) != 9
            or not isinstance(evidence, dict) or evidence.get('kind') != 'reviewed-native-lip-boundaries-v1'
            or evidence.get('closedSeamsUnchanged') is not True or evidence.get('rawMeasurementsUnchanged') is not True):
        raise ValueError('Bound reviewed frontal lip rows required')
    catalog = checked(evidence['catalog'], True)
    if catalog.get('kind') != 'reviewed-native-lip-boundary-catalog-v1' or len(catalog.get('observations', [])) != 6:
        raise ValueError('Six reviewed lip catalogue observations required')
    entries = {entry['sourceRgbSha256']: entry for entry in catalog['observations']}
    if len(entries) != 6 or set(entries) != {r['rgb']['sha256'] for r in raw_rows if r['opening'] > 0}:
        raise ValueError('Reviewed lip catalogue differs from open rows')
    if (evidence.get('sourceRgbSha256s') != [r['rgb']['sha256'] for r in raw_rows if r['opening'] > 0]
            or evidence.get('frameConvention') != 'vision-outer-commissures'
            or evidence.get('boundaryDomain') != 'photographed-commissures-zero-aperture-outside'
            or not isinstance(evidence.get('fileRecords'), list)):
        raise ValueError('Reviewed lip evidence differs from its consumed domain')
    files = evidence['fileRecords']
    if len({r['path'] for r in files}) != len(files) or evidence['catalog'] not in files:
        raise ValueError('Unique reviewed lip dependency inventory required')
    for record in evidence['fileRecords']:
        checked(record)
    for raw, row in zip(raw_rows, reviewed_rows):
        original = {k: v for k, v in row.items() if k != 'observedCavityBoundary'}
        if 'observedCavityBoundary' in raw or original != raw:
            raise ValueError('Raw frontal lip evidence changed')
        if raw['opening'] <= 0:
            if row != raw:
                raise ValueError('Closed lip seam must remain exact')
        else:
            if not row.get('observedCavityBoundary'):
                raise ValueError('Every open frontal row requires its reviewed boundary')
            value = row['observedCavityBoundary']; entry = entries[raw['rgb']['sha256']]
            if any(value[k] != entry[k] for k in ('contour', 'review', 'normalization')):
                raise ValueError('Lip row differs from reviewed catalogue')
            c = checked(value['contour'], True); review = checked(value['review'], True)
            normalization = checked(value['normalization'], True)
            required = [value[k] for k in ('contour', 'review', 'normalization')]
            required += [c['native'], review['overlay'], normalization['output'], normalization['helper']]
            if any(record not in files for record in required):
                raise ValueError('Reviewed lip dependency missing from inventory')
            load_reviewed_boundary(row)
    return copy.deepcopy(reviewed_rows)


def load_mobile_labial_boundary(row):
    """Independent native mobile-lip observable; never an alpha-mask relabel."""
    value = row.get('observedMobileLabialBoundary')
    fields = {'kind', 'sourceRgbSha256', 'trace', 'review', 'normalization',
              'nativeSize', 'upper768', 'lower768'}
    if (not isinstance(value, dict) or set(value) != fields
            or value['kind'] != 'reviewed-native-mobile-labial-chart-v1'
            or value['sourceRgbSha256'] != row['rgb']['sha256']
            or row['opening'] not in (0, .5, 1) or (row['reference'] and row['opening'] != 0)):
        raise ValueError('Mobile labial material/photo mismatch')
    trace = checked(value['trace'], True)
    review = checked(value['review'], True)
    normal = checked(value['normalization'], True)
    required = {'kind', 'native', 'sourceRgbSha256', 'size', 'coordinateConvention',
                'pointDefinition', 'interpolation', 'contact', 'upper', 'lower',
                'uncertaintyNativePx', 'commissureUncertaintyNativePx'}
    if (set(trace) != required or trace['kind'] != 'observed-native-mobile-labial-boundary-v1'
            or trace['sourceRgbSha256'] != row['rgb']['sha256']
            or trace['coordinateConvention'] != 'pixel-centres'
            or trace['pointDefinition'] != 'mobile-lip-oral-contents-occlusion'
            or trace['interpolation'] != 'piecewise-linear' or trace['contact'] is not (row['opening'] == 0)):
        raise ValueError('Reviewed native mobile lip observable required')
    checked(trace['native'])
    with Image.open(trace['native']['path']) as image:
        size, format_name = image.size, image.format
    if (format_name != 'PNG' or not isinstance(trace['size'], list)
            or len(trace['size']) != 2 or tuple(trace['size']) != size
            or any(type(v) is not int or not 2 <= v <= 8192 for v in size)):
        raise ValueError('Native mobile lip image dimensions differ')
    for key in ('uncertaintyNativePx', 'commissureUncertaintyNativePx'):
        n = trace[key]
        if type(n) not in (float, int) or not np.isfinite(n) or not 0 < n <= max(size):
            raise ValueError('Explicit mobile lip annotation uncertainty required')
    curves = []
    for key in ('upper', 'lower'):
        branch = trace[key]
        if (not isinstance(branch, list) or not 5 <= len(branch) <= 1024
                or any(not isinstance(p, list) or len(p) != 2
                       or any(type(v) not in (float, int) or not np.isfinite(v)
                              or v < 0 or v >= size[i] for i, v in enumerate(p)) for p in branch)):
            raise ValueError('Finite native mobile lip coordinates required')
        curve = np.asarray(branch, dtype=float)
        if np.any(np.diff(curve[:, 0]) <= 0):
            raise ValueError('Native mobile lip branch folds')
        curves.append(curve)
    upper, lower = curves
    if not np.array_equal(upper[[0, -1]], lower[[0, -1]]):
        raise ValueError('Shared native mobile commissures required')
    xs = np.unique(np.concatenate((upper[:, 0], lower[:, 0])))
    gap = np.interp(xs, lower[:, 0], lower[:, 1])-np.interp(xs, upper[:, 0], upper[:, 1])
    if np.any(gap < 0) or (row['opening'] > 0 and not np.any(gap > 0)) or (row['opening'] == 0 and not np.array_equal(upper, lower)):
        raise ValueError('Native mobile lip branches cross or have no observed aperture')
    if (review.get('kind') != 'observed-native-mobile-labial-review-v1'
            or review.get('trace') != value['trace'] or review.get('native') != trace['native']
            or review.get('pointDefinition') != trace['pointDefinition']
            or review.get('fullWidthVisuallyReviewed') is not True
            or review.get('commissuresVisuallyReviewed') is not True
            or review.get('supportAlphaUsedAsAnatomy') is not False
            or any(review.get(k) != trace[k] for k in ('uncertaintyNativePx', 'commissureUncertaintyNativePx'))):
        raise ValueError('Bound full-width native mobile lip review required')
    checked(review['overlay'])
    if (normal.get('schema') != 'queen.assisted-photo-normalization.v1'
            or normal.get('operation') != 'square-lanczos-to-768-v1'
            or normal.get('source') != trace['native']
            or normal.get('output', {}).get('sha256') != row['rgb']['sha256']
            or normal.get('originalPreserved') is not True or normal.get('creativeRetouch') is not False
            or list(size) != value['nativeSize']):
        raise ValueError('Native mobile lip normalization differs')
    checked(normal['output']); checked(normal['helper'])
    result = [(curve+.5)*768/np.asarray(size)-.5 for curve in curves]
    for key, curve in zip(('upper768', 'lower768'), result):
        supplied = np.asarray(value[key], dtype=float)
        if supplied.shape != curve.shape or not np.isfinite(supplied).all() or not np.allclose(supplied, curve, atol=1e-10, rtol=0):
            raise ValueError('Mobile lip material endpoints differ from native replay')
    return result


def apply_reviewed_angular_boundaries(measurements, boundaries, evidence):
    if boundaries is None and evidence is None:
        return measurements
    all_materials = isinstance(boundaries, dict) and set(boundaries) == {'0', '1', '2', '3', '4'}
    if (not isinstance(boundaries, dict) or (not all_materials and set(boundaries) != {'1', '2', '3', '4'})
            or len(measurements) != 5 or not isinstance(evidence, dict)
            or evidence.get('kind') != 'verified-native-mobile-labial-build-evidence-v1'
            or evidence.get('coverage', {}).get('completeAngular') is not True):
        raise ValueError('Complete bound angular mobile lip material input required')
    catalog = checked(evidence['catalog'], True)
    full = evidence.get('coverage', {}).get('completeFiveView') is True
    if all_materials and not full:
        raise ValueError('Complete five-view evidence required for closed materials')
    views = (0, 1, 2, 3, 4) if full else (1, 2, 3, 4)
    count = len(views)*9
    if (catalog.get('kind') != 'observed-native-mobile-labial-catalog-v1'
            or len(catalog.get('observations', [])) != count
            or catalog.get('baseRgbSha256') != next(r['rgb']['sha256'] for r in measurements[0]['rows'] if r['reference'])):
        raise ValueError('Native mobile lip material catalogue differs')
    entry_fields = {'view', 'width', 'opening', 'sourceRgbSha256', 'trace', 'review', 'normalization', 'measurement'}
    if (any(set(e) != entry_fields or type(e['view']) not in (int, float)
            or e['view'] not in views or type(e['width']) not in (int, float)
            or e['width'] not in (-1, 0, 1) or type(e['opening']) not in (int, float)
            or e['opening'] not in (0, .5, 1) for e in catalog['observations'])
            or len({(e['view'], e['width'], e['opening']) for e in catalog['observations']}) != count
            or len({e['sourceRgbSha256'] for e in catalog['observations']}) != count):
        raise ValueError('Unique complete native mobile material source grid required')
    files = evidence.get('records')
    if not isinstance(files, list) or len({r['path'] for r in files}) != len(files) or evidence['catalog'] not in files:
        raise ValueError('Unique native mobile lip dependency inventory required')
    for record in files:
        checked(record)
    result = copy.deepcopy(measurements)
    for view in range(0 if all_materials else 1, 5):
        supplied = boundaries[str(view)]
        raw = measurements[view]['rows']
        if (not isinstance(supplied, list) or len(supplied) != (9 if all_materials else 6) or len(raw) != 9
                or {(r['width'], r['opening']) for r in raw} != {(w, o) for w in (-1, 0, 1) for o in (0, .5, 1)}):
            raise ValueError('Six open native mobile materials required per angular view')
        by_node = {(r['width'], r['opening']): r for r in supplied}
        if len(by_node) != (9 if all_materials else 6) or set(by_node) != {(w, o) for w in (-1, 0, 1) for o in ((0, .5, 1) if all_materials else (.5, 1))}:
            raise ValueError('Duplicate or missing angular mobile material node')
        for original, row in zip(raw, result[view]['rows']):
            if 'observedMobileLabialBoundary' in original or ('observedCavityBoundary' in original and not (all_materials and view == 0)):
                raise ValueError('Raw angular lip evidence already substituted')
            if original['opening'] <= 0 and not all_materials:
                continue
            item = by_node[(original['width'], original['opening'])]
            if set(item) != {'width', 'opening', 'sourceRgbSha256', 'boundary'} or item['sourceRgbSha256'] != original['rgb']['sha256']:
                raise ValueError('Native mobile material node/photo differs')
            entries = [e for e in catalog['observations'] if (e['view'], e['width'], e['opening'], e['sourceRgbSha256']) == (view, item['width'], item['opening'], item['sourceRgbSha256'])]
            if len(entries) != 1:
                raise ValueError('Native mobile material node absent from reviewed catalogue')
            entry = entries[0]; boundary = item['boundary']
            if any(boundary[k] != entry[k] for k in ('trace', 'review', 'normalization')):
                raise ValueError('Native mobile material trace binding differs')
            measured = checked(entry['measurement'], True)
            raw_original = {k: v for k, v in original.items() if k != 'observedCavityBoundary'}
            if raw_original not in measured.get('rows', []) or entry['measurement'] not in files:
                raise ValueError('Native mobile material measurement row changed')
            trace = checked(boundary['trace'], True); review = checked(boundary['review'], True); normal = checked(boundary['normalization'], True)
            required = [boundary[k] for k in ('trace', 'review', 'normalization')]
            required += [trace['native'], review['overlay'], normal['output'], normal['helper']]
            if any(record not in files for record in required):
                raise ValueError('Native mobile material dependency omitted')
            row.pop('observedCavityBoundary', None)
            row['observedMobileLabialBoundary'] = copy.deepcopy(boundary)
            load_mobile_labial_boundary(row)
    return result
