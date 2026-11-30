"""Apply authenticated external material landmarks shared with the reader."""
import copy
import math


def apply_reviewed_external_lips(measurements, boundaries):
    if boundaries is None:
        return measurements
    result = copy.deepcopy(measurements)
    pending = {b['sourceRgbSha256']: b for b in boundaries}
    if len(pending) != len(boundaries):
        raise ValueError('Unique external lip boundary required')
    for measured in result:
        for row in measured['rows']:
            boundary = pending.pop(row['rgb']['sha256'], None)
            if boundary is None:
                continue
            points = boundary.get('points768')
            if (boundary.get('kind') != 'reviewed-native-external-lip-points-v1'
                    or len(points) != 20 or any(len(p) != 2 or any(not math.isfinite(v) or not -.5 <= v < 768 for v in p) for p in points)
                    or row.get('observedExternalLipBoundary') is not None):
                raise ValueError('Bound external lip material landmarks required')
            row['observedExternalLipBoundary'] = boundary
            row['mouth']['outer20']['points'] = points
            cx, cy, dx, dy = row['mouth']['frame']
            d = dx*dx+dy*dy
            row['mouth']['outer20']['local'] = [[((x-cx)*dx+(y-cy)*dy)/d, ((y-cy)*dx-(x-cx)*dy)/d] for x,y in points]
            row['mouth']['outerWidthPx'] = math.dist(points[0], points[10])
    if pending:
        raise ValueError('External lip boundary has no acquired source')
    return result
