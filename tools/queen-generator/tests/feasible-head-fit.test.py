"""Do not discard a valid photographic fit for a smoother invalid iterate."""
import json
import sys
from pathlib import Path
import numpy as np
from types import SimpleNamespace

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'python'))
from fit_head_grid import grid_and_triangles, landmark_basis, fit, _fit_pass, coherent_source_problem, signed_area2, SIZE, QUANTIZATION
from observed_bank import certify_simplex_fields
import fit_head_grid as fitter

f = json.loads((ROOT / 'tests/fixtures/amara-face-fit.json').read_text())
base, tri = grid_and_triangles()
ids, bary = landmark_basis(np.array(f['neutral']))
target = np.array(f['target'])
fixed = (base[:,0]<16) | (base[:,0]>752) | (base[:,1]<16) | (base[:,1]>=f['lowerFixedY'])

def error(xy):
    return np.percentile(np.linalg.norm(np.einsum('ij,ijc->ic',bary,xy[ids])-target,axis=1)[:87],95)

last, before = fit(base,tri,fixed,ids,bary,target,control_weights=f['availability'])
assert error(last) >= 2, 'Fixture must reproduce the discarded feasible fit'
chosen, after = fit(base,tri,fixed,ids,bary,target,control_weights=f['availability'],landmark_limit=2.)
assert error(chosen) < 2
stored = (np.rint((chosen+.5)/SIZE*QUANTIZATION)/QUANTIZATION).astype('<f4').astype(float)*SIZE-.5
assert error(stored) < 2
assert signed_area2(stored,tri).min() > 0
assert np.array_equal(chosen[fixed],base[fixed])
assert after['selectedFeasibleIteration'] < after['iterations']
assert len(after['penaltyPasses']) == 1
print(json.dumps(dict(previousP95=float(error(last)),selectedP95=float(error(chosen)),storedP95=float(error(stored)),iteration=after['selectedFeasibleIteration'])))

# Aster's original soft optimum never enters the admissible photographic
# domain. Continuation must actually improve the data fit, not its threshold.
f=json.loads((ROOT/'tests/fixtures/aster-face-fit.json').read_text())
ids,bary=landmark_basis(np.array(f['neutral']));target=np.array(f['target'])
fixed=(base[:,0]<16)|(base[:,0]>752)|(base[:,1]<16)|(base[:,1]>=f['lowerFixedY'])
last,before=_fit_pass(base,tri,fixed,ids,bary,target,control_weights=f['availability'],landmark_limit=2.)
assert error(last)>2.2 and before['selectedFeasibleIteration'] is None
chosen,after=fit(base,tri,fixed,ids,bary,target,control_weights=f['availability'],landmark_limit=2.)
stored=(np.rint((chosen+.5)/SIZE*QUANTIZATION)/QUANTIZATION).astype('<f4').astype(float)*SIZE-.5
assert error(chosen)<2 and error(stored)<2
assert signed_area2(stored,tri).min()>0
assert np.array_equal(chosen[fixed],base[fixed])
assert [p['multiplier'] for p in after['penaltyPasses']]==[1.,2.,4.]
assert after['landmarkLimit']==2.
print(json.dumps(dict(subject='aster',previousP95=float(error(last)),storedP95=float(error(stored)),passes=len(after['penaltyPasses']))))

# Native views can each be positive while their diagonal blend folds. A
# candidate is usable only after Q14 storage across the entire weight simplex.
with np.load(ROOT/'tests/fixtures/aster-coherence.npz') as fixture:
    fields=fixture['fields'];topology=fixture['topology'];neutral=fixture['neutral']
    target=fixture['target'];availability=fixture['availability'];lower=float(fixture['lower_fixed_y'])
ids,bary=landmark_basis(neutral)
fixed=(base[:,0]<16)|(base[:,0]>752)|(base[:,1]<16)|(base[:,1]>=lower)
bad=[r for r in certify_simplex_fields(fields,tri,topology,SIZE) if r['flips']]
assert bad and bad[0]['minimumArea'] < -6
coherence,valid=coherent_source_problem(fields,tri,topology,3,bad)
assert not valid(fields[3].astype(float)*SIZE-.5)
# Simulate a heavily contended host without a slow/flaky sleep. A wall-clock
# cutoff would stop after the first iteration and discard this usable photo.
clock=fitter.time
ticks=iter(range(0,1000000,120))
fitter.time=SimpleNamespace(perf_counter=lambda:next(ticks))
try:
    chosen,after=_fit_pass(base,tri,fixed,ids,bary,target,control_weights=availability,
                         coherence=coherence,landmark_limit=2.,landmark_penalty=16.,storage_validator=valid)
finally:
    fitter.time=clock
assert after['seconds']>=120
assert 1<=after['iterations']<=80
stored=(np.rint((chosen+.5)/SIZE*QUANTIZATION)/QUANTIZATION).astype('<f4').astype(float)*SIZE-.5
assert after['selectedFeasibleIteration'] is not None
assert error(stored)<2 and valid(stored)
assert np.array_equal(chosen[fixed],base[fixed])
fields[3]=(stored+.5)/SIZE
reports=certify_simplex_fields(fields,tri,topology,SIZE)
assert all(r['flips']==0 for r in reports)
print(json.dumps(dict(subject='aster-diagonal',storedP95=float(error(stored)),minimumArea=min(r['minimumArea'] for r in reports))))
