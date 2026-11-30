"""Necessary lower-crown support after calibrated transport in unchanged V1.

Both source and native output retain the 2.5-pixel minimum. The recorded raw
estimate explains the prior occlusion. Acceptance reserves the bilinear texture
footprint after the inverse transport that oral_materials actually writes.
No additional enamel is synthesized; this is only a necessary frontal check.
"""
import math
from oral_measurement_error import OralMeasurementFailure

from lower_registration import (READER_CONTRACT, FULL_OPEN_RECESSION, FULL_OPEN_REVEAL,
                                lower_registration)
MINIMUM_VISIBLE_PIXELS = 2.5
# V1 samples a 127-interval oral chart spanning .65 mouth widths. For any
# subtexel phase, each edge can lose less than one interval before the first
# fully supported texel centre. Linear interpolation is entirely supported
# only between those centres: reserve two intervals, independent of subject.
ORAL_ATLAS_INTERVAL = .65 / 127
SAMPLING_CONTRACT = 'queen-v1-oral-bilinear-support-v1'


def supported_crown_height(exposed):
    return max(0., exposed - 2 * ORAL_ATLAS_INTERVAL)


def lower_arch_render_support(arch, reference):
    corners = reference['vision']['regions']['outerLips']
    native_width = math.dist(corners[13], corners[7])
    source_width = arch['sourceMouthWidth']
    height = arch['visibleHeight']
    if (not all(math.isfinite(v) for v in [native_width, source_width, height])
            or native_width < 8 or source_width < 8 or height <= 0):
        raise ValueError('Finite photographed lower-crown and native frame required')
    # The crop's mouth units are transported rigidly into the native mouth
    # chart. Use that chart's width, not the often wider material photograph.
    occlusion = FULL_OPEN_RECESSION - FULL_OPEN_REVEAL
    registration = lower_registration(arch)
    correction = registration['lowerY'] - registration['measuredAttachmentY'][-1]
    exposed = max(0., height + correction - occlusion)
    supported = supported_crown_height(exposed)
    result = dict(readerContract=READER_CONTRACT, pose=dict(yaw=0, pitch=0, opening=1),
                  sourceMouthWidthPixels=source_width, nativeMouthWidthPixels=native_width,
                  measuredCrownPixels=height*source_width,
                  measuredCrownInMouthFrame=height,
                  readerRecessionInMouthFrame=FULL_OPEN_RECESSION,
                  readerRevealInMouthFrame=FULL_OPEN_REVEAL,
                  estimatedExposedCrownPixels=exposed*native_width,
                  minimumVisiblePixels=MINIMUM_VISIBLE_PIXELS,
                  samplingContract=SAMPLING_CONTRACT,
                  atlasIntervalInMouthFrame=ORAL_ATLAS_INTERVAL,
                  maximumBoundaryLossIntervals=2,
                  fullySupportedCrownPixels=supported*native_width,
                  minimumSourceCrownPixels=(occlusion-correction+2*ORAL_ATLAS_INTERVAL+MINIMUM_VISIBLE_PIXELS/native_width)*source_width,
                  uncalibratedExposedCrownPixels=max(0.,height-occlusion)*native_width,
                  registration=registration,
                  necessaryConditionOnly=True, visualAccepted=False,
                  archiveCoordinatesChanged=True, sourceCrownResized=False)
    if result['fullySupportedCrownPixels'] < MINIMUM_VISIBLE_PIXELS:
        raise OralMeasurementFailure(
            'Photographed lower crown has insufficient support after V1 transport and bilinear sampling',
            'lower-render-support', **result)
    return result
