"""Invert the unchanged V1 lower material transport, without resizing enamel.

The source enamel base is an observed ordinate. V1 additionally recedes that
ordinate and adds a progressive reveal; register the base in that consumer
chart instead of treating a photographed ordinate as a runtime attachment.
The three supported attachment knots preserve the existing exposure fractions.
"""
import math

READER_CONTRACT = 'queen-v1-default-frontal-lower-crown-v1'
REGISTRATION_CONTRACT = 'measured-lower-crown-transport-v1'
FULL_OPEN_RECESSION = .025
FULL_OPEN_REVEAL = .010 * 1.25
OPENINGS = [0., .5, 1.]
EXPOSURE_FRACTIONS = [.08, .44, 1.]


def smooth(value):
    t = min(1., max(0., value))
    return t*t*(3.-2.*t)


def reader_transport(opening):
    if not math.isfinite(opening):
        raise ValueError('Finite oral opening required')
    recession = FULL_OPEN_RECESSION * smooth(opening/.6)
    reveal = FULL_OPEN_REVEAL * smooth((opening-.25)/.60)
    return dict(recession=recession, reveal=reveal, netOcclusion=recession-reveal)


def lower_registration(arch):
    incisal, height = arch['incisalY'], arch['visibleHeight']
    if not all(math.isfinite(v) for v in [incisal, height]) or height <= 0:
        raise ValueError('Finite measured lower crown required')
    measured = [incisal+height*f for f in EXPOSURE_FRACTIONS]
    transport = [reader_transport(o) for o in OPENINGS]
    registered = [y+t['netOcclusion'] for y,t in zip(measured,transport)]
    if any(b<a for a,b in zip(registered,registered[1:])):
        raise ValueError('Measured crown cannot support monotone V1 attachments')
    return dict(kind=REGISTRATION_CONTRACT, readerContract=READER_CONTRACT,
                openings=OPENINGS, exposureFractions=EXPOSURE_FRACTIONS,
                measuredAttachmentY=measured, readerTransport=transport,
                openingAttachmentY=registered, lowerY=registered[-1],
                sourceCrownResized=False, subjectSpecificOffset=False)
