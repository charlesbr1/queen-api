"""Observe an upper central-incisor datum using explicit negative contrast.

The author supplies reviewed anatomical junction/probe coordinates. The five
legacy mouth-chart columns are not homologous dental landmarks. Native RGB
samples stay unchanged; only the sign of the measured luminance gradient is
selected. A resolved edge does not qualify crown height or hidden tooth roots.
"""
from lower_incisal_2d import _measure_directional_edge


def measure(rgb, annotation):
    result = _measure_directional_edge(
        rgb, annotation, direction='negative',
        kind='native-upper-central-incisal-edge-candidate-v1',
        point_definition='Midpoint of the two directly sampled incisal edge points flanking the annotated upper central-incisor junction; a declared geometric datum, not a photographed midpoint pixel.')
    result['contrastDirection'] = 'negative'
    result['contrastMagnitudeDefinition'] = 'Negative luminance slope per reference pixel; aboveRGB and belowRGB retain native colour.'
    return result
