"""Admission of a single photographed upper arcade, never an alpha repair.

The native boundary separates the entire upper arcade from mobile oral context.
Its photograph, source review and measured incisal contacts remain one unit.
"""
import numpy as np


def measure_native_contacts(row, native_rgb, windows):
    """Measure enamel edges in reviewed native windows when lip shadows hide the seam."""
    size = native_rgb.shape[0]
    if native_rgb.shape != (size, size, 3) or native_rgb.dtype != np.uint8 or size < 768:
        raise ValueError('Native square RGB8 support required')
    if (not isinstance(windows, list) or len(windows) != 5 or any(
            not isinstance(w, list) or len(w) != 3 or any(type(k) is not int for k in w)
            or not 0 < w[0] < size - 1 or not 0 < w[1] < w[2] < size - 1
            or not 2 <= w[2] - w[1] <= 12 for w in windows)):
        raise ValueError('Five bounded native upper enamel search windows required')
    outer = np.asarray(row['vision']['regions']['outerLips'])
    a, b = outer[13], outer[7]
    center, axis = (a+b)/2, b-a
    width = np.linalg.norm(axis)
    points = []
    for x, lo, hi in windows:
        rgb = native_rgb[lo:hi+1, x]
        slopes = np.diff(rgb @ np.array([.2126, .7152, .0722])) * size/768
        index = int(slopes.argmin())
        native = np.array([x, lo+index+.5])
        pixel = (native+.5)*768/size-.5
        delta = pixel-center
        local = np.array([delta @ axis, delta @ np.array([-axis[1], axis[0]])])/width**2
        if (not np.isfinite(local).all() or abs(local[0]) > .15 or slopes[index] > -5
                or not 0 < index < len(slopes)-1):
            raise ValueError('Reviewed window does not resolve an interior native enamel edge')
        points.append(dict(pixel=pixel.tolist(), nativePixel=native.tolist(),
            sourceFrameLocal=local.tolist(), negativeLumaSlope=float(slopes[index]),
            rgbAbove=rgb[index].tolist(), rgbBelow=rgb[index+1].tolist()))
    if any(p['sourceFrameLocal'][0] >= q['sourceFrameLocal'][0] for p,q in zip(points, points[1:])):
        raise ValueError('Native enamel contacts must be ordered across the arcade')
    return dict(kind='reviewed-native-upper-enamel-contacts-v1', id=row['id'], rgb=row['rgb'],
        nativeProbeWindows=windows, sourceFrame=np.r_[center,axis].tolist(),
        sourceMouthWidth=float(width), points=points)


def validate_source(observation, binding, partition, partition_review,
                    contact_report, contact_review, replayed_edge, contact_points,
                    native_size):
    if observation.get('plate') != 'upper':
        raise ValueError('Whole upper arcade requires an upper photograph')
    if (partition.get('kind') != 'native-upper-whole-arcade-partition-candidate-v1'
            or partition.get('native') != observation['native']
            or partition.get('generation') != observation['generation']
            or partition.get('observation') != observation['id']
            or partition.get('viewPose') != observation['viewPose']
            or partition.get('region') != observation['admissibleRegion']
            or partition.get('coordinateConvention') != 'native-pixel-centres'
            or partition.get('sourceOnly') is not True):
        raise ValueError('Whole upper boundary belongs to another native photograph')
    if (partition_review.get('kind') != 'native-upper-whole-arcade-partition-review-v1'
            or partition_review.get('sourceOnly') is not True
            or partition_review.get('productionAccepted') is not False):
        raise ValueError('Independent whole upper partition source review required')
    rows = [r for r in partition_review.get('rows', [])
            if r.get('observation') == observation['id']]
    if (len(rows) != 1 or rows[0].get('native') != observation['native']
            or rows[0].get('partition') != binding['partition']
            or rows[0].get('region') != observation['admissibleRegion']
            or rows[0].get('anatomicallyReviewed') is not True):
        raise ValueError('Whole upper source review does not bind this partition')
    if (contact_review.get('kind') != 'queen.independent-whole-upper-source-contact-review.v1'
            or contact_review.get('sourceOnly') is not True
            or contact_review.get('productionAccepted') is not False
            or contact_review.get('sourceReport') != binding['contacts']):
        raise ValueError('Independent source contact review required')
    reports = [r for r in contact_report.get('rows', []) if r.get('observation') == observation['id']]
    reviews = [r for r in contact_review.get('views', []) if r.get('observation') == observation['id']]
    if (len(reports) != 1 or len(reviews) != 1
            or reports[0].get('native') != observation['native']
            or reports[0].get('measurement') != observation['measurement']
            or reports[0].get('edge') != replayed_edge
            or reports[0].get('upperEdgePoints') != contact_points.tolist()
            or reviews[0].get('native') != observation['native']
            or reviews[0].get('measurement') != observation['measurement']
            or reviews[0].get('sourceUpperEdgePoints') != contact_points.tolist()
            or reviews[0].get('all5NativeContactLocationsVisuallyReviewed') is not True):
        raise ValueError('Whole upper contacts differ from their reviewed native replay')
    columns = reports[0].get('probeColumns768')
    if columns is not None:
        if (reviews[0].get('probeColumns768') != columns
                or reviews[0].get('all5ObservedEnamelEdgesReviewed') is not True
                or reviews[0].get('unobservableColumnReplacementReviewed') is not True
                or [p['pixel'][0] for p in replayed_edge['points']] != columns):
            raise ValueError('Changed incisal probe columns require explicit native enamel review')
    windows = reports[0].get('nativeProbeWindows')
    if windows is not None and (
            reviews[0].get('nativeProbeWindows') != windows
            or reviews[0].get('all5ObservedEnamelEdgesReviewed') is not True
            or replayed_edge.get('nativeProbeWindows') != windows):
        raise ValueError('Native search windows require explicit review of all five enamel edges')
    curve = np.asarray(partition.get('curve'), dtype=float)
    if (curve.ndim != 2 or curve.shape[1] != 2 or not 2 <= len(curve) <= 128
            or not np.isfinite(curve).all() or np.any(curve < 0)
            or np.any(curve >= native_size) or np.any(np.diff(curve[:, 0]) <= 0)):
        raise ValueError('Bounded ordered native upper arcade boundary required')
    return curve


def validate_chart(boundary, contacts, bounds):
    if (boundary.ndim != 2 or boundary.shape[1] != 2
            or not np.isfinite(boundary).all() or np.any(np.diff(boundary[:, 0]) <= 0)
            or contacts.shape != (5, 2) or not np.isfinite(contacts).all()
            or np.any(np.diff(contacts[:, 0]) <= 0)):
        raise ValueError('Ordered observed whole upper chart required')
    points = np.concatenate([boundary, contacts])
    if np.any(points < np.asarray(bounds[:2])) or np.any(points > np.asarray(bounds[2:])):
        raise ValueError('Whole upper chart leaves its acquired photograph')
    if (np.any(contacts[:, 0] < boundary[0, 0]) or np.any(contacts[:, 0] > boundary[-1, 0])
            or np.any(contacts[:, 1] > np.interp(contacts[:, 0], boundary[:, 0], boundary[:, 1]))):
        raise ValueError('Whole upper boundary cuts an observed incisal contact')
