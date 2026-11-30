"""Refused source-pixel measurement with machine-readable evidence.

The same exception reaches qualification and final calibration. Its values
explain the existing gate; they never substitute a contour or change admission.
"""


class OralMeasurementFailure(ValueError):
    def __init__(self, message, stage, **measurements):
        super().__init__(message)
        self.evidence = dict(stage=stage, **measurements)
