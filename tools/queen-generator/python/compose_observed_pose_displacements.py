"""Resolve overlapping observed supports while retaining native semantic locks.

This is authoring algebra only. Every composed node still requires the full
native pose validation and an actual public-renderer review.
"""
import argparse
import json
import os
from pathlib import Path

import numpy as np

from fit_observed_hair_outline import checked, need, record


def compose(manifest, output):
    manifest, output = Path(manifest).resolve(), Path(output).resolve()
    scope = Path(os.environ['QUEEN_OFFLINE_STAGE_ROOT']).resolve()
    need(output.is_relative_to(scope) and not output.exists(), 'Fresh offline output required')
    spec = json.loads(manifest.read_text())
    need(spec['kind'] == 'queen.observed-displacement-composition-input.v1', 'Explicit composition input required')
    nodes, observations = spec['nodes'], spec['observations']
    need(1 <= len(nodes) <= 8 and len(nodes) == len(set(nodes)) and all(type(i) is int and 0 <= i < 8 for i in nodes)
         and len(observations) == len(nodes), 'Bounded independent observed sites required')
    values, masks, matrix, records = [], [], [], []
    for item in observations:
        observation = json.loads(checked(item).read_text())
        need(observation['kind'] == 'queen.observed-hair-side-displacement.v1'
             and observation['sourceRgbImported'] is False and observation['skinVolumeFit'] is False,
             'Native hair-side displacement required')
        projection = json.loads(checked(observation['projection']).read_text())
        weights = projection['supportWeights']
        need(max(nodes) < len(weights) and all(np.isfinite(weights)), 'Bound observed support weights required')
        matrix.append([weights[i] for i in nodes])
        values.append(np.fromfile(checked(observation['field']), dtype='<f4').reshape(-1, 2))
        masks.append(np.fromfile(checked(observation['eligibleMask']), dtype=np.uint8))
        records.append(item)
    matrix, values, masks = np.array(matrix), np.array(values), np.array(masks)
    need(values.ndim == 3 and values.shape[1] <= 65536 and masks.shape == values.shape[:2]
         and np.isfinite(values).all() and np.isin(masks, [0, 1]).all(), 'Consistent native displacement arrays required')
    need(np.isfinite(matrix).all() and np.all((matrix >= 0) & (matrix <= 1))
         and np.linalg.cond(matrix) < 100, 'Observed support system is not independently conditioned')
    eligible = np.all(masks == 1, axis=0)
    excluded = np.any(values[:, ~eligible] != 0, axis=(0, 2)).sum()
    values[:, ~eligible] = 0
    fields = np.linalg.solve(matrix, values.reshape(len(nodes), -1)).reshape(values.shape).astype('<f4')
    residual = np.max(np.abs(matrix @ fields.reshape(len(nodes), -1) - values.reshape(len(nodes), -1))) * 768
    need(residual < 1e-4 and np.linalg.norm(fields, axis=2).max() < .18
         and np.all(fields[:, ~eligible] == 0), 'Composed displacement does not reconstruct its native observations')
    output.mkdir()
    result = []
    for i, node in enumerate(nodes):
        file = output / ('node-' + str(node) + '-front-delta.f32')
        fields[i].tofile(file)
        result.append(dict(nodeIndex=node, field=record(file), maximumDisplacementPixels=float(np.linalg.norm(fields[i], axis=1).max() * 768)))
    report = dict(kind='queen.observed-displacement-composition.v1', input=record(manifest), tool=record(__file__),
                  observations=records, supportMatrix=matrix.tolist(), conditionNumber=float(np.linalg.cond(matrix)),
                  reconstructionMaximumPixels=float(residual), semanticIntersectionExcludedVertices=int(excluded),
                  nodes=result, sourceRgbImported=False, strictPoseAuditPassed=False,
                  actualRendererReviewed=False, productionAccepted=False)
    (output / 'report.json').write_text(json.dumps(report, indent=2) + '\n')
    return report


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--input', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    print(json.dumps(compose(args.input, args.output)))
