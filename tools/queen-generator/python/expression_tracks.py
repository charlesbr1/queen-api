"""Explicit one-channel transitions attached to native head observations.

No inferred 4D convex hull. Neutral expressions route to the unchanged head fan;
an expression routes only to its recorded anchor, never an adjacent head pose.
"""
import json
from pathlib import Path
import numpy as np
from observed_bank import validate_bank as validate_head, weights_at as head_weights

SCHEMA = 'queen.face.expression-tracks-bank.v2'
ORDER = ('yaw', 'pitch', 'jawOpen', 'blink')

def validate_bank(data):
    if data.get('schema') not in (SCHEMA,'queen.face.expression-tracks-bank.v1') or data.get('controlUnits') != 'observation-relative' or data.get('targetPackUsed') is not False:
        raise ValueError('Explicit source-only expression tracks required')
    head = data['head']; head_nodes, poses, cells = validate_head(head)
    rows, tracks = data['nodes'], data['tracks']; h = len(head_nodes)
    if not h < len(rows) <= 32 or len(tracks) != len(rows)-h or rows[:h] != head_nodes:
        raise ValueError('Unchanged head nodes followed by one unique observation per track required')
    if [r['pointId'] for r in rows] != list(range(len(rows))) or any(r['textureId'] != i for i,r in enumerate(rows)):
        raise ValueError('Ordered node/texture IDs required')
    seen = {}
    for i,t in enumerate(tracks):
        if set(t) != ({'id','anchor','node','channel','from','amount'} if data['schema']==SCHEMA else {'id','anchor','node','channel'}) or not isinstance(t['id'],str) or not t['id'] or t['channel'] not in ORDER[2:]:
            raise ValueError('Explicit track id/anchor/node/channel required')
        if type(t['anchor']) is not int or not 0 <= t['anchor'] < h or t['node'] != h+i:
            raise ValueError('Duplicate or invalid anchored transition')
        route=(t['anchor'],t['channel']); previous=seen.get(route,(t['anchor'],0))
        if t.get('from',t['anchor'])!=previous[0] or not previous[1]<t.get('amount',1)<=1:raise ValueError('Expression knots must be ordered and connected')
        seen[route]=(t['node'],t.get('amount',1))
    if any(v[1]!=1 for v in seen.values()):raise ValueError('Every expression track must reach its endpoint')
    if len({t['id'] for t in tracks}) != len(tracks) or len({r['rgb']['sha256'] for r in rows}) != len(rows):
        raise ValueError('Duplicate track id or duplicated observation photo')
    return rows, poses, cells, tracks

def weights_at(data, controls):
    rows, poses, cells, tracks = validate_bank(data)
    c = np.asarray(controls,float)
    if c.shape != (4,) or not np.isfinite(c).all() or (abs(c[:2])>1).any() or ((c[2:]<0)|(c[2:]>1)).any():
        raise ValueError('Four finite bounded controls required')
    out = np.zeros(len(rows))
    if not c[2:].any():
        out[:len(poses)] = head_weights(poses,cells,*c[:2]); return out
    if (c[2:]>0).sum() != 1:
        raise ValueError('Simultaneous jawOpen and blink not observed')
    channel = ORDER[2+int(c[3]>0)]; value = c[ORDER.index(channel)]
    for t in tracks:
        if t['channel'] == channel and np.array_equal(c[:2],poses[t['anchor']]) and value<=t.get('amount',1):
            previous=next((q.get('amount',1) for q in tracks if q['node']==t.get('from',t['anchor'])),0)
            amount=(value-previous)/(t.get('amount',1)-previous)
            out[t.get('from',t['anchor'])]=1-amount;out[t['node']]=amount;return out
    raise ValueError('Expression not observed at this exact head anchor')

def certify_edges(fields, triangles, tracks, size=768):
    """Exact quadratic edge extrema after Q14, evaluated in float64."""
    xy=np.asarray(fields,float)*size-.5; reports=[]
    def cross(a,b): return a[...,0]*b[...,1]-a[...,1]*b[...,0]
    for t in tracks:
        p=xy[[t.get('from',t['anchor']),t['node']]][:,triangles]
        u,v=p[:,:,1]-p[:,:,0],p[:,:,2]-p[:,:,0]
        du,dv=u[1]-u[0],v[1]-v[0]
        a=cross(du,dv);b=cross(du,v[0])+cross(u[0],dv);c=cross(u[0],v[0])
        end=cross(u[1],v[1]); minimum=np.minimum(c,end); at=(end<c).astype(float)
        s=np.divide(-b,2*a,out=np.zeros_like(a),where=abs(a)>1e-14)
        candidate=c+b*s+a*s*s; use=(a>0)&(s>0)&(s<1)&(candidate<minimum)
        minimum[use]=candidate[use];at[use]=s[use];worst=int(minimum.argmin())
        reports.append(dict(trackId=t['id'],nodes=[t.get('from',t['anchor']),t['node']],triangleDomains=len(triangles),
            minimumArea=float(minimum[worst]),minimumAt=float(at[worst]),worstGeometryTriangle=worst,flips=int((minimum<=0).sum())))
    return reports

def load_points(record):
    from fit_head_grid import REGIONS, COUNTS
    from prepare_head_media import sha
    path=Path(record['path'])
    if path.suffix!='.json' or sha(path)!=record['sha256']:raise ValueError('Native Vision JSON hash mismatch')
    data=json.loads(path.read_text())
    if data['imageSize']!=[768,768] or tuple(len(data['regions'][k]) for k in REGIONS)!=COUNTS:
        raise ValueError('Native Vision87 required')
    points=np.concatenate([np.asarray(data['regions'][k],float) for k in REGIONS])
    if not np.isfinite(points).all():raise ValueError('Invalid Vision points')
    return points
