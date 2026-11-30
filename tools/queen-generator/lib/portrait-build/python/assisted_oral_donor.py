"""Extract photographed oral material from an explicitly assisted full image."""
import argparse
import json
from pathlib import Path
import numpy as np
from PIL import Image
from assisted_imagegen import checked, prepared_root, photograph
from oral_donor import record, read, save, extract, DonorQualityError


def build(source_file, output):
    source_record = record(source_file)
    source = read(source_record)
    if source.get('schema') != 'queen.assisted-oral-material-source.v1':
        raise ValueError('Explicit assisted oral source required')
    prepared_root(source['sourcePhoto'], source['rootPhoto'], source['photoPreparation'])
    request, generated, norm = photograph(source['imageEvidence'], source['sourcePhoto']['sha256'], source['rootPhoto']['sha256'])
    data = read(source['measurement'])
    rows = [r for r in data['rows'] if r['id'] == source['rowId']]
    if (data.get('acquisitionKind') != 'assistant-managed-imagegen-v1' or len(rows) != 1
            or rows[0]['rgb'] != norm['output']
            or data['model']['sha256'] != '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'):
        raise ValueError('Assisted material measurement differs')
    row = rows[0]
    for key in ['model', 'visionBinary']:
        checked(data[key])
    if row['reference'] or row['opening'] != 1 or row['width'] not in (0, 1):
        raise ValueError('A fully open neutral or wide donor is required')
    output.mkdir(exist_ok=False)
    save(output/'measurement.json', row)
    with Image.open(checked(generated['image'])) as image:
        pixels, evidence = extract(row, np.asarray(image), [0,0,768,768])
    layers = {}
    for role, rgba in pixels.items():
        p=output/(role+'.png');Image.fromarray(rgba).save(p);layers[role]=record(p)
    save(output/'evidence.json', evidence)
    # Close the same chain after sampling, without inventing a model recipe.
    photograph(source['imageEvidence'],source['sourcePhoto']['sha256'],source['rootPhoto']['sha256'])
    save(output/'donor.json',dict(schema='queen.oral-material-donor.v1',status='extracted-awaiting-consumer-checks',acquisitionKind='assistant-managed-imagegen-v1',sourcePhoto=source['sourcePhoto'],sourceRgb=norm['output'],generatedRgb=generated['image'],generation=source['imageEvidence']['output'],preparation=source_record,photoPreparation=source['photoPreparation'],measurement=record(output/'measurement.json'),evidence=record(output/'evidence.json'),layers=layers,model=data['model'],vision=data['visionBinary'],helper=record(__file__),code=[record(p) for p in sorted(Path(__file__).parent.glob('*.py'))],sourcePixelGatesUnchanged=True,geometryDonor=False,visualAccepted=False,fullAutonomyDemonstrated=False))
    print(json.dumps(dict(output=str(output/'donor.json'),tongueSamples=evidence['tongueSamples'])))


if __name__ == '__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--source',type=Path,required=True);p.add_argument('--output',type=Path,required=True);a=p.parse_args()
    try:build(a.source,a.output)
    except Exception as error:
        a.output.mkdir(exist_ok=True)
        save(a.output/'failure.json',dict(schema='queen.assisted-oral-donor-failure.v1',message=str(error),component=getattr(error,'component',None),evidence=getattr(error,'evidence',None),quality=isinstance(error,DonorQualityError)))
        raise
