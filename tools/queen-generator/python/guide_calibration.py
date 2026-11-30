"""Pure sampling/calibration validation: standard library only, no rendering."""
import bisect
import math

PIVOT_ABS_TOL = 1e-8  # Model units; absolute only, no relative tolerance.
HASH_KEYS = ('sourceSha256', 'plySha256', 'maskSha256', 'labelsSha256')


def finite(value, name):
    if isinstance(value, bool) or not isinstance(value, (int, float)):
        raise ValueError(f'{name} must be a finite number')
    value = float(value)
    if not math.isfinite(value):
        raise ValueError(f'{name} must be a finite number')
    return 0.0 if value == 0 else value


def degrees(value, name):
    value = finite(value, name)
    if abs(value) > 30:
        raise ValueError(f'{name} must be within ±30 degrees')
    return value


def axes(text):
    try:
        values = [degrees(float(v), 'Pose axis') for v in text.split(',')]
    except (AttributeError, TypeError, ValueError) as error:
        raise ValueError('Pose axes must be unique finite degrees within ±30') from error
    if not values or len(set(values)) != len(values):
        raise ValueError('Pose axes must be unique finite degrees within ±30')
    return sorted(values)


def sampling_plan(nodes=None, yaw=None, pitch=None):
    if nodes is None:
        yaws = axes(yaw if yaw is not None else '-20,0,20')
        pitches = axes(pitch if pitch is not None else '-20,0,20')
        frames = [{'yaw': y, 'pitch': p} for p in pitches for y in yaws]
        return {'sampling': 'cartesian', 'yaw': yaws, 'pitch': pitches, 'frames': frames}
    if yaw is not None or pitch is not None:
        raise ValueError('--nodes cannot be combined with --yaw or --pitch')
    if not isinstance(nodes, dict) or nodes.get('sampling') != 'nodes':
        raise ValueError('Nodes JSON requires sampling="nodes"')
    rows = nodes.get('frames')
    if not isinstance(rows, list) or not rows:
        raise ValueError('Nodes JSON requires a nonempty frames array')
    frames, seen = [], set()
    for i, row in enumerate(rows):
        if not isinstance(row, dict) or 'yaw' not in row or 'pitch' not in row:
            raise ValueError(f'Node {i} requires yaw and pitch')
        pair = (degrees(row['yaw'], f'Node {i} yaw'), degrees(row['pitch'], f'Node {i} pitch'))
        if pair in seen:
            raise ValueError(f'Duplicate pose node {pair}')
        seen.add(pair)
        frames.append(dict(zip(('yaw', 'pitch'), pair)))
    return {'sampling': 'nodes', 'yaw': sorted({p[0] for p in seen}),
            'pitch': sorted({p[1] for p in seen}), 'frames': frames}


def monotonic(values, name):
    if not isinstance(values, (list, tuple)) or len(values) < 2:
        raise ValueError(f'{name} requires at least two finite strictly increasing samples')
    values = [finite(v, name) for v in values]
    if not all(b > a for a, b in zip(values, values[1:])):
        raise ValueError(f'{name} must be strictly increasing')
    return values


def interpolate_bounded(value, x, y, name):
    value = finite(value, name)
    if not x[0] <= value <= x[-1]:
        raise ValueError(f'{name} {value:g} outside observed range [{x[0]:g}, {x[-1]:g}]; no clipping/extrapolation')
    i = max(0, min(len(x)-2, bisect.bisect_right(x, value)-1))
    if value == x[i]:
        return y[i]
    if value == x[i+1]:
        return y[i+1]
    t = (value-x[i])/(x[i+1]-x[i])
    return (1-t)*y[i]+t*y[i+1]


def fixed_reference(fixed):
    if not isinstance(fixed, dict) or fixed.get('identity') != 'V01':
        raise ValueError('Expected the pinned Vesper motion reference (V01)')
    commands = monotonic(fixed.get('commands'), 'Vesper commands')
    if commands != [-20.0, 0.0, 20.0]:
        raise ValueError('Expected Vesper commands [-20, 0, 20]')
    target = monotonic(fixed.get('estimatedPitchDegrees'), 'Vesper apparent pitch')
    if len(commands) != len(target):
        raise ValueError('Vesper commands/apparent pitch lengths differ')
    return commands, target


def pitch_mapping(pitches, fixed, sweep):
    commands, targets = fixed_reference(fixed)
    if not isinstance(sweep, list) or len(sweep) < 2 or any(not isinstance(r, dict) for r in sweep):
        raise ValueError('Pitch sweep requires at least two records')
    physical = monotonic([r.get('physicalPitch') for r in sweep], 'Sweep physical pitch')
    apparent = monotonic([r.get('estimatedPitch') for r in sweep], 'Sweep apparent pitch')
    pitch = [degrees(p, 'Pitch command') for p in pitches]
    if not pitch or len(set(pitch)) != len(pitch):
        raise ValueError('Pitch commands must be nonempty and unique')
    target = [interpolate_bounded(p, commands, targets, 'Vesper pitch command') for p in pitch]
    values = [interpolate_bounded(t, apparent, physical, 'Requested apparent pitch') for t in target]
    if any(p < -35 or p > 20 for p in values):
        raise ValueError('Physical pitch outside original guide domain [-35, 20]')
    return {'commandTargetApparent': dict(zip(map(str, pitch), target)),
            'physicalPitchByCommand': dict(zip(map(str, pitch), values)),
            'sweep': [{'physicalPitch':p, 'estimatedPitch':a} for p,a in zip(physical,apparent)]}


def hash_value(value, name):
    if not isinstance(value, str) or len(value) != 64 or any(c not in '0123456789abcdef' for c in value):
        raise ValueError(f'{name} must be a lowercase SHA-256')
    return value


def validate_provenance(receipt, expected, fixed_sha):
    if not isinstance(receipt, dict):
        raise ValueError('Calibration receipt must be an object')
    identity = expected.get('identity')
    if not isinstance(identity, str) or not identity or receipt.get('identity') != identity:
        raise ValueError('Calibration identity mismatch')
    for key in HASH_KEYS:
        if hash_value(receipt.get(key), key) != hash_value(expected.get(key), key):
            raise ValueError(f'Calibration {key} mismatch')
    fixed = receipt.get('fixedVesperPitch')
    if not isinstance(fixed, dict):
        raise ValueError('Missing fixedVesperPitch calibration')
    if hash_value(fixed.get('sha256'), 'fixedVesperPitch sha256') != hash_value(fixed_sha, 'Current Vesper sha256'):
        raise ValueError('Calibration fixedVesperPitch hash mismatch')


def reuse_calibration(receipt, expected, computed_pivot, fixed, fixed_sha, pitches):
    validate_provenance(receipt, expected, fixed_sha)
    old = receipt.get('pivot')
    if any(not isinstance(p, (list, tuple)) or len(p) != 3 for p in (old, computed_pivot)):
        raise ValueError('Calibration/computed pivot must have three finite coordinates')
    old = [finite(p, 'Cached pivot') for p in old]
    new = [finite(p, 'Computed pivot') for p in computed_pivot]
    delta = max(abs(a-b) for a,b in zip(old,new))
    if delta > PIVOT_ABS_TOL:
        raise ValueError(f'Calibration pivot mismatch: max delta {delta:g} > {PIVOT_ABS_TOL:g} (absolute)')
    mapping = pitch_mapping(pitches, fixed, receipt['fixedVesperPitch'].get('sweep'))
    # Old per-command maps may cover other nodes: never reuse their values.
    return mapping, delta
