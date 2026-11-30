"""CPU-only acquisition verifier. It never imports any inference implementation."""
from pathlib import Path
import argparse,json,sys
sys.path.insert(0,str(Path(__file__).resolve().parents[3]/'python'))
from native_acquisition import validate,record
p=argparse.ArgumentParser();p.add_argument('--observation',required=True,type=Path);p.add_argument('--mapping',required=True,type=Path);p.add_argument('--authorization');p.add_argument('--output',required=True,type=Path);a=p.parse_args()
if a.output.exists():raise FileExistsError('Fresh verifier output required')
doc=json.loads(a.observation.read_text());mapping=json.loads(a.mapping.read_text())
if doc['inventory'] is None:raise ValueError('Explicit complete inventory required')
r=validate(doc,mapping,authorization=a.authorization,document_sha=record(a.observation)['sha256'])
a.output.write_text(json.dumps(dict(schema='queen.head.acquisition-verification.v1',documentSha256=record(a.observation)['sha256'],result=r),indent=2)+'\n')
