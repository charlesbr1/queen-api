#!/usr/bin/env python3
"""Measure immutable FLUX mouth photos; never warp, crop or recolor them.

Stores all 478 MediaPipe landmarks plus independent Vision inner/outer lips.
The requested width/opening are texture-bank addresses, not measured amplitudes.
"""
import argparse
import hashlib
import json
import math
import os
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[3]
MODEL_SHA = '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff'
INNER = [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95]
OUTER = [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146]
PATCH = [78,81,13,311,308,402,14,178]


def sha(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def record(path):
    path = Path(path).resolve()
    return dict(path=str(path), sha256=sha(path), bytes=path.stat().st_size)


def write(path, value):
    with Path(path).open('x') as file:
        json.dump(value, file, indent=2, allow_nan=False)
        file.write('\n')


def reference_measurement(file, expected_sha, reference, model, vision):
    """Reuse only the authenticated reference row, never a candidate decision.

    The caller pins this completed measurement's digest before starting this
    process. Code, model, Vision executable, source and Vision result must still
    match. This cache is local to one observation worker and its sealed results.
    """
    if not file or not expected_sha:
        if file or expected_sha:
            raise ValueError('Reference measurement and digest are required together')
        return None
    if sha(file) != expected_sha:
        raise ValueError('Reference measurement evidence changed')
    data = json.loads(Path(file).read_text())
    if (data.get('schema') != 'queen.native-mouth-grid.measurements.v1'
            or data.get('measureHelper') != record(__file__)
            or data.get('model') != record(model)
            or data.get('visionBinary') != record(vision)
            or data.get('mediapipeVersion') != '0.10.21'):
        raise ValueError('Reference measurement recipe changed')
    row = data['rows'][0]
    if (not row.get('reference') or row.get('rgb') != reference['rgb']
            or any(row.get(k) != reference[k] for k in ('id', 'width', 'opening'))):
        raise ValueError('Reference photograph identity changed')
    observed = row['vision']
    if any(record(observed['path'])[k] != observed[k] for k in ('path', 'sha256', 'bytes')):
        raise ValueError('Reference Vision evidence changed')
    return row


def validate(manifest, plan, output, allow_partial):
    request = json.loads(manifest.read_text())
    recipe = json.loads((output / 'receipt.json').read_text())
    if request['schema'] != 'queen.face.expression-input.v1' or recipe['schema'] != 'queen.face.expression-generation.v1':
        raise ValueError('Official expression manifest and receipt required')
    if recipe['rootPhoto'] != request['rootPhoto'] or sha(request['rootPhoto']['path']) != request['rootPhoto']['sha256']:
        raise ValueError('Original photograph lineage changed')
    if recipe.get('posedGuideUsed') is not False or recipe.get('targetPackUsed') is not False:
        raise ValueError('Native photo-only inference required')
    from oral_mask import validate_recipe, verify_frame, mapped_sha, MASK_MODE
    validate_recipe(recipe['recipe'])
    if not allow_partial and (recipe.get('status') != 'complete' or len(recipe['frames']) != len(request['frames'])):
        raise ValueError('All requested native images must complete before final measurement')
    by_id = {row['id']: row for row in recipe['frames']}
    reference = plan['referenceNode']
    if sha(reference['image']) != reference['sha256']:
        raise ValueError('Reference image changed')
    rows = [dict(id=reference.get('id','front-neutral-closed'), width=0, opening=0, rgb=record(reference['image']), reference=True)]
    for row in request['frames']:
        generated = by_id.get(row['id'])
        if generated is None:
            if allow_partial:
                continue
            raise ValueError('Missing native expression')
        if any(generated.get(key) != value for key,value in row.items()):
            raise ValueError('Generated expression differs from its request')
        verify_frame(generated,recipe['recipe'])
        if recipe['recipe']['inputMode'] == MASK_MODE:
            measured_sha = generated['input']['sha256']
            mapping = generated['editMask'].get('sourceMapping')
            if mapping is not None:
                # A frontal edit can start from RGB1024 while measurements use
                # its exact RGB768 preparation. Revalidate the pixels and bind
                # that measured source, never substitute an unrelated view.
                measured_sha = mapped_sha(mapping, measured_sha)
            if measured_sha != reference['sha256']:
                raise ValueError('Masked edit must use the measured reference photograph')
        image = output / (row['id'] + '.png')
        if image.resolve() != Path(generated['rgb']).resolve() or sha(image) != generated['sha256']:
            raise ValueError('Native expression bytes changed')
        rows.append(dict(id=row['id'], width=row['expression']['mouthWidth'], opening=row['expression']['jawOpen'], rgb=record(image), reference=False, generationSeconds=generated['seconds']))
    if len({(r['width'],r['opening']) for r in rows}) != len(rows):
        raise ValueError('Duplicate bank coordinates')
    return request,recipe,rows


def angles(matrix, np):
    u,_,v = np.linalg.svd(np.asarray(matrix, float)[:3,:3])
    r = u @ v
    if np.linalg.det(r) < .999:
        raise ValueError('Reflected pose transform')
    return dict(pitch=math.degrees(math.atan2(r[2,1],r[2,2])), yaw=math.degrees(math.asin(float(np.clip(-r[2,0],-1,1)))), roll=math.degrees(math.atan2(r[1,0],r[0,0])))


def frame_and_points(points, np):
    corners = points[[78,308]]
    frame = np.r_[corners.mean(0),corners[1]-corners[0]]
    den = float(frame[2]**2+frame[3]**2)
    if den < 64:
        raise ValueError('Mouth corners are not observable')
    delta = points - frame[:2]
    local = np.c_[(delta[:,0]*frame[2]+delta[:,1]*frame[3])/den, (delta[:,1]*frame[2]-delta[:,0]*frame[3])/den]
    return frame,local


def registered_motion(reference, current, np):
    # This similarity is a measurement only. It never modifies the photo or
    # provides a deformation to the animation renderer.
    a,b = np.asarray(reference),np.asarray(current)
    ids = np.flatnonzero((a[:,1] < a[1,1]) & (a[:,1] > a[10,1] + .1*(a[1,1]-a[10,1])))
    x,y = b[ids,:2],a[ids,:2]
    weight = np.ones(len(ids))
    for _ in range(4):
        xm,ym = np.average(x,axis=0,weights=weight),np.average(y,axis=0,weights=weight)
        u,s,v = np.linalg.svd(((x-xm)*weight[:,None]).T @ (y-ym))
        rotation = u @ v
        scale = float(s.sum()/np.sum(weight[:,None]*(x-xm)**2))
        translation = ym - scale*xm@rotation
        aligned = scale*b[:,:2]@rotation + translation
        error = np.linalg.norm(aligned[ids]-y,axis=1)
        weight = np.minimum(1,.004/(error+1e-9))
    d = (aligned-a[:,:2])*768
    return dict(method='robust upper-face similarity; measurements only, no pixel or geometry edits', pointCount=len(ids), scale=scale, rollDegrees=math.degrees(math.atan2(rotation[0,1],rotation[0,0])), translationPx=(translation*768).tolist(), upperFaceMedianResidualPx=float(np.median(error)*768), upperFaceP95ResidualPx=float(np.percentile(error,95)*768), displacementsPx={name:d[index].tolist() for name,index in [('nose',1),('chin',152),('leftCheek',187),('rightCheek',411),('upperLip',0),('lowerLip',17),('leftCorner',61),('rightCorner',291)]})


def contact_sheet(rows, out, Image, ImageDraw):
    side=256;sheet=Image.new('RGB',(side*3,side*3+32*3),(27,29,34));draw=ImageDraw.Draw(sheet)
    for row in rows:
        x=int(row['width']+1)*side;y=int(row['opening']*2)*(side+32)
        im=Image.open(row['rgb']['path']).convert('RGB');im.thumbnail((side,side),Image.Resampling.LANCZOS)
        sheet.paste(im,(x,y+32));draw.text((x+8,y+9),f"w={row['width']:g} / open={row['opening']:g}",fill=(235,238,244))
    sheet.save(out/'native-contact-sheet.png')


def measure_rows(rows, *, output, model, vision, provenance, cached_reference=None,
                 reference_reuse=None, runtime_cache=None, stationary=False):
    """Shared pixel measurements after the caller authenticates its provider inputs.

    Does not grant photographic or visual acceptance. Existing FLUX validation
    remains in main(); assisted inputs use their own explicit provenance.
    """
    if output.exists():
        raise FileExistsError('Fresh measurement directory required')
    if sha(model) != MODEL_SHA:
        raise ValueError('Pinned MediaPipe model required')
    output.mkdir(parents=True)
    # MediaPipe imports Matplotlib, although measurement never renders a plot.
    # A fresh directory per candidate needlessly rebuilds the system font list.
    # One worker-local runtime cache has no part in image/geometry evidence.
    os.environ['MPLCONFIGDIR']=str((runtime_cache or output)/'.mplconfig')
    import mediapipe as mp
    import numpy as np
    from PIL import Image,ImageDraw
    if mp.__version__!='0.10.21':
        raise ValueError('Pinned MediaPipe runtime required')
    options=mp.tasks.vision.FaceLandmarkerOptions(base_options=mp.tasks.BaseOptions(model_asset_path=str(model),delegate=mp.tasks.BaseOptions.Delegate.CPU),running_mode=mp.tasks.vision.RunningMode.IMAGE,num_faces=2,output_facial_transformation_matrixes=True)
    with mp.tasks.vision.FaceLandmarker.create_from_options(options) as detector:
        for index,row in enumerate(rows):
            if row['reference'] and cached_reference:
                rows[index] = cached_reference
                continue
            image=Path(row['rgb']['path'])
            with Image.open(image) as im:
                if im.size!=(768,768) or im.mode!='RGB':
                    raise ValueError('Native opaque RGB 768px photograph required')
                im.verify()
            result=detector.detect(mp.Image.create_from_file(str(image)))
            if len(result.face_landmarks)!=1:
                if row['reference']:
                    raise ValueError('Exactly one measured reference face required')
                write(output/'rejection.json', dict(status='rejected', reasons=[dict(code='face-unobservable', detail='Exactly one measurable face is required.')]))
                return
            points=np.array([[p.x,p.y,p.z] for p in result.face_landmarks[0]])
            if points.shape!=(478,3) or not np.isfinite(points).all():
                raise ValueError('Missing 478-point geometry')
            row['landmarks']=points.tolist()
            row['angles']=angles(result.facial_transformation_matrixes[0],np)
            pixels=points[:,:2]*768;frame,local=frame_and_points(pixels,np)
            width=float(np.linalg.norm(frame[2:]));gap=float((local[14,1]-local[13,1])*width)
            row['mouth']=dict(frame=frame.tolist(),innerPatch8=dict(ids=PATCH,points=pixels[PATCH].tolist(),local=local[PATCH].tolist()),inner20=dict(ids=INNER,points=pixels[INNER].tolist(),local=local[INNER].tolist()),outer20=dict(ids=OUTER,points=pixels[OUTER].tolist(),local=local[OUTER].tolist()),innerWidthPx=width,outerWidthPx=float(np.linalg.norm(pixels[291]-pixels[61])),centralOpeningPx=gap,centralOpeningRelativeWidth=gap/width,upperLipThicknessPx=float((local[13,1]-local[0,1])*width),lowerLipThicknessPx=float((local[17,1]-local[14,1])*width))
            vision_output=output/(row['id']+'.vision.json')
            process=subprocess.run([str(vision),str(image),str(vision_output)],stdin=subprocess.DEVNULL,capture_output=True,text=True,timeout=120)
            if process.returncode:
                raise RuntimeError('Vision failed for '+row['id']+': '+process.stderr[:400])
            measured=json.loads(vision_output.read_text())
            if measured['imageSize']!=[768,768] or len(measured['regions'].get('outerLips',[]))!=14 or len(measured['regions'].get('innerLips',[]))!=6:
                raise ValueError('Vision inner/outer lip measurements are incomplete')
            row['vision']={**record(vision_output),**measured}
            if not row['reference']:
                row['anglesDifferenceDegrees']={k:row['angles'][k]-rows[0]['angles'][k] for k in row['angles']}
                row['registrationMeasurement']=registered_motion(rows[0]['landmarks'],row['landmarks'],np)
                if stationary:
                    from stationary_face import measure
                    row['stationaryUpperFace']=measure(rows[0],row)
                row['headPoseReviewRequired']=any(abs(row['anglesDifferenceDegrees'][k])>limit for k,limit in [('pitch',2),('yaw',2),('roll',1.5)])
            print(json.dumps({'id':row['id'],'angles':row['angles'],'centralOpeningPx':gap,'outerWidthPx':row['mouth']['outerWidthPx'],'headPoseReviewRequired':row.get('headPoseReviewRequired',False)}),flush=True)
    deltas=np.array([[row.get('anglesDifferenceDegrees',{}).get(k,0) for k in ['pitch','yaw','roll']] for row in rows])
    result=dict(schema='queen.native-mouth-grid.measurements.v1',sourceRgbEdited=False,geometryEdited=False,visualAccepted=False,productionAccepted=False,requestedCoordinatesAreMeasured=False,size=[768,768],**provenance,reference=rows[0]['rgb'],model=record(model),mediapipeVersion=mp.__version__,visionBinary=record(vision),measureHelper=record(__file__),referenceMeasurementReuse=reference_reuse if cached_reference else None,complete=len(rows)==9,rows=rows,poseDifferenceSummary=dict(channels=['pitch','yaw','roll'],varianceDegreesSquared=np.var(deltas,axis=0).tolist(),maximumAbsoluteDegrees=np.max(abs(deltas),axis=0).tolist(),reviewRequiredIds=[r['id'] for r in rows if r.get('headPoseReviewRequired')]))
    write(output/'measurements.json',result)
    contact_sheet(rows,output,Image,ImageDraw)
    print(json.dumps({'output':str(output/'measurements.json'),'nodes':len(rows),'complete':result['complete']}),flush=True)
    return result


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--manifest',type=Path,required=True)
    ap.add_argument('--plan',type=Path,required=True)
    ap.add_argument('--images',type=Path,required=True)
    ap.add_argument('--output',type=Path,required=True)
    ap.add_argument('--model',type=Path,required=True)
    ap.add_argument('--vision',type=Path,required=True)
    ap.add_argument('--allow-partial',action='store_true')
    ap.add_argument('--reference-measurement',type=Path)
    ap.add_argument('--reference-measurement-sha256')
    ap.add_argument('--runtime-cache',type=Path)
    args=ap.parse_args()
    if args.output.exists():
        raise FileExistsError('Fresh measurement directory required')
    if sha(args.model)!=MODEL_SHA:
        raise ValueError('Pinned MediaPipe model required')
    plan=json.loads(args.plan.read_text())
    request,recipe,rows=validate(args.manifest,plan,args.images,args.allow_partial)
    cached_reference = reference_measurement(args.reference_measurement, args.reference_measurement_sha256,
                                            rows[0], args.model, args.vision)
    from oral_mask import MASK_MODE
    measure_rows(rows, output=args.output, model=args.model, vision=args.vision,
                 provenance=dict(manifest=record(args.manifest),
                                 generationReceipt=record(args.images/'receipt.json')),
                 cached_reference=cached_reference,
                 reference_reuse=record(args.reference_measurement) if cached_reference else None,
                 runtime_cache=args.runtime_cache,
                 stationary=recipe['recipe']['inputMode'] == MASK_MODE)



if __name__=='__main__':
    main()
