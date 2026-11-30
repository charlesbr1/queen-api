#!/usr/bin/env python3
"""Prepare subject-bound portrait geometry and materials for the current reader."""
import argparse
import hashlib
import json
import os
import subprocess
from pathlib import Path
import numpy as np
import cv2
from PIL import Image
from scipy.interpolate import LinearNDInterpolator
from source_subject_mask import refine_source_subject
import head_geometry
import appearance_materials as appearance
import oral_materials
from local_hair_cap import prepare_terminal_caps
from calibrate import upper_articulation
from reviewed_external_lips import apply_reviewed_external_lips
from reviewed_lip_boundaries import apply_reviewed_front_rows, apply_reviewed_angular_boundaries


def digest(p):return hashlib.sha256(Path(p).read_bytes()).hexdigest()
def save(p,d):p.write_text(json.dumps(d,allow_nan=False,separators=(',',':'))+'\n')
def event(stage):print(json.dumps(dict(stage=stage)),flush=True)


def read_derived_master(directory, record, shape):
    """Require an authenticated, aligned RGBA master inside its matte stage."""
    if not isinstance(record, dict) or not isinstance(record.get('file'), str):
        raise ValueError('Derived portrait master required')
    root = directory.resolve()
    file = (root / record['file']).resolve()
    if not file.is_relative_to(root):
        raise ValueError('Derived portrait master escaped stage')
    if digest(file) != record.get('sha256'):
        raise ValueError('Derived portrait master changed')
    with Image.open(file) as image:
        if image.mode != 'RGBA' or image.size != tuple(shape[1::-1]):
            raise ValueError('Aligned RGBA derived portrait master required')
        photo = np.array(image)
    return photo


def prepare(file,output):
    data=json.loads(file.read_text());m=data['manifest'];g=data['geometry'];out=output
    out.mkdir()
    authoring=Path(data['authoring']).parent
    inputs=json.loads(Path(data['authoring']).read_text())
    if inputs['sourcePhotoSha256']!=data['sourcePhotoSha256']:raise ValueError('Authoring evidence belongs to another source photograph')
    measurements=[json.loads((authoring/f).read_text()) for f in inputs['measurements']]
    measurements[0]['rows'] = apply_reviewed_front_rows(
        measurements[0]['rows'], data.get('reviewedFrontRows'), data.get('reviewedLipBoundaryEvidence'))
    measurements = apply_reviewed_angular_boundaries(
        measurements, data.get('reviewedAngularBoundaries'), data.get('nativeMobileBoundaryEvidence'))
    measurements = apply_reviewed_external_lips(measurements, data.get('reviewedExternalLipBoundaries'))
    calibration=json.loads((authoring/inputs['calibration']).read_text())
    for index,measured in enumerate(measurements):
        for row in measured['rows']:
            p=(authoring/row['rgb']['path']).resolve()
            if not p.is_relative_to(authoring.resolve()):raise ValueError('Photo escaped authoring bundle')
            row['rgb']['path']=str(p)
        reference=next(r for r in measured['rows'] if r['reference'])
        if reference['rgb']['sha256']!=m['sources'][index]['rgbSha256']:raise ValueError('Native reference differs from oral cache')
    extra_photos = calibration.get('photographicOral', {}).get('articulators', {}).get('observations', [])
    for row in ([calibration['mandibleObservation']] if 'mandibleObservation' in calibration else [])+[entry['observation'] for entry in calibration['lowerOralObservations']+extra_photos]:
        p=(authoring/row['rgb']['path']).resolve()
        if not p.is_relative_to(authoring.resolve()):raise ValueError('Calibration photo escaped authoring bundle')
        row['rgb']['path']=str(p)
    if calibration.get('oralStrategy') == 'separate-oral-materials-v1':
        if data.get('oralDonorSha256') != calibration['oralDonor']['record']['sha256']:
            raise ValueError('Separate calibration requires its exact authenticated donor')
        for layer in calibration['oralDonor']['layers'].values():
            p=(authoring/layer['path']).resolve()
            if not p.is_relative_to(authoring.resolve()) or digest(p)!=layer['sha256']:
                raise ValueError('Separate donor layer escaped or changed')
            layer['path']=str(p)
    photos=[np.array(Image.open(p).convert('RGBA')) for p in data['photos']]
    observations=data['observations']
    if len(observations)!=5 or any(o['imageSha256']!=m['sources'][i]['rgbSha256'] for i,o in enumerate(observations)):raise ValueError('Head measurement/photo lineage differs')
    audit={};evidence_sha=data['evidenceSha256']
    event('anatomical-surface')
    g,audit['mesh']=head_geometry.remesh(m,g)
    # Each stage writes the same precision the container will retain.
    for key in ['reference','source','target']:g[key]=np.array(g[key],np.float32).astype(float).tolist()
    m['vertices']=len(g['reference'])//2;m['triangles']=len(g['indices'])//3
    m['motionRig'].pop('depthFitVertexCount',None)
    profile=head_geometry.reference_depth(m,g,data['depthCalibration']['gain'],evidence_sha)
    profile=head_geometry.fit_observed_depth(m,g,dict(rows=[dict(o,id='native-'+str(i)) for i,o in enumerate(observations)]),profile)
    m['motionRig']['surfaceDepth']=profile
    event('semantic-regions')
    labels=[]
    for photo in photos:
        _,lab,_=refine_source_subject(photo[:,:,:3],photo[:,:,3],Path(data['parserCode']),Path(data['parserWeights']))
        labels.append(lab)
    event('studio-hair-matte')
    matte = out / 'matte'
    matte.mkdir()
    requests = []
    if digest(data['frontalCrop']['path']) != data['frontalCrop']['sha256']:
        raise ValueError('Original photographic crop changed')
    crop_path = matte / 'frontal-rgb.png'
    Image.open(data['frontalCrop']['path']).convert('RGB').resize(photos[0].shape[1::-1], Image.Resampling.LANCZOS).save(crop_path)
    for i, (measured, lab) in enumerate(zip(measurements, labels)):
        label_path = matte / ('labels-' + str(i) + '.png')
        Image.fromarray(lab).save(label_path)
        reference = next(r for r in measured['rows'] if r['reference'])
        silhouette = data['silhouettes'][i]
        if digest(silhouette['path']) != silhouette['sha256']:
            raise ValueError('Photographic silhouette changed')
        request_row=dict(native=data['photos'][i], source=str(crop_path) if i == 0 else reference['rgb']['path'],
                         labels=str(label_path), silhouette=silhouette, colourOnly=i != 0)
        native_rows=data.get('nativeAlphaObservations')
        if native_rows is not None and native_rows[i] is not None:
            request_row['nativeAlphaObservation']=native_rows[i]
        if i == 0 and data.get('nativeHairEdgeRgb'):
            request_row['nativeHairEdgeRgb'] = True
        requests.append(request_row)
    request = matte / 'input.json'
    save(request, requests)
    subprocess.run([data['pythonMatting'], str(Path(__file__).with_name('portrait_matte.py')),
                    '--input', str(request), '--output', str(matte)], check=True,
                   env={**os.environ, 'NUMBA_CACHE_DIR': str(matte / '.numba')})
    matte_report = json.loads((matte / 'report.json').read_text())
    photos = [np.array(Image.open(matte / r['file']).convert('RGBA')) for r in matte_report]
    audit['studioHairMatte'] = [r['audit'] for r in matte_report]
    rear_record = matte_report[0]['rearHair']
    rear_photo = read_derived_master(matte, rear_record, photos[0].shape)
    audit['rearHairSeparation'] = rear_record['audit']
    frontal_record = matte_report[0]['frontalRuntime']
    read_derived_master(matte, frontal_record, photos[0].shape)
    audit['anatomicalExterior'] = frontal_record['audit']
    # Keep the matting master's exact RGBA until the single final image encode.
    # An intermediate lossy portrait would add a second codec generation when
    # applying the watermark and would compete unfairly with the WebP90 output.
    event('hair-materials')
    hair,fit,protected=appearance.hair(m,g,photos,labels)
    delta=np.zeros_like(np.array(g['target']).reshape(5,-1,2))
    for node,(yaw,pitch) in enumerate(m['calibration']['nativeRelativeYawPitch']):
        if not node:continue
        a,b=np.deg2rad([-yaw,pitch]);delta[node,:,0]=(np.cos(a)-1)*fit[:,0];delta[node,:,1]=np.sin(b)*np.sin(a)*fit[:,0]
    gain,target,audit['hairTargetFit']=head_geometry.certified_target_adjustment(m,g,delta)
    fit*=gain
    profile=m['motionRig']['surfaceDepth'];entries=dict(profile['entries'])
    for i in np.flatnonzero(fit[:,1]):entries[int(i)]=round(float(np.clip(entries.get(int(i),0)+fit[i,1]/profile['gain'],-.35,.35)),9)
    profile['entries']=sorted(entries.items())
    g['target']=target.ravel().astype(float).tolist()
    measure=dict(rows=[dict(o,id='native-'+str(i)) for i,o in enumerate(observations)])
    profile,field,views=head_geometry.fit_depth(m,g,measure,protect_oral=True,protect_eyes=True,regularize_relief=False)
    m['motionRig']['surfaceDepth']=profile;audit['initialDepthFit']=views
    audit['templeContact']=appearance.temple_contact(m,g,photos[0],labels[0],hair)
    # Hair thickness shares the head's yaw/pitch axes and fades at the neck.
    volume,depth,rim,fiber=appearance.hair_volume(m,g,photos,labels,hair,rear_photo=rear_photo)
    depth, terminal_caps, audit['terminalHairCaps'] = prepare_terminal_caps(
        labels[0], photos[0][:,:,3], np.array(g['reference']).reshape(-1,2), depth, np.array(m['motionRig']['landmarks']))
    event('face-materials')
    mesh_hash=hashlib.sha256(np.array(g['reference'],dtype='<f4').tobytes()).hexdigest()
    _,bounded_field,_=head_geometry.fit_depth(m,g,measure,protect_oral=True,regularize_relief=False)
    profile, exclusions = head_geometry.certified_face_depth(m, g, bounded_field)
    m['motionRig']['surfaceDepth'] = profile
    audit['faceFitExclusions'] = dict(neutralGeometrySha256=mesh_hash, triangles=exclusions)
    faces=appearance.face(m,g,photos,labels,observations)
    profile,field,views=head_geometry.fit_depth(m,g,measure)
    m['motionRig']['surfaceDepth']=profile;audit['depthFit']=views
    if data.get('observedUpperHeadRelief'):
        profile, audit['upperHeadRelief'] = head_geometry.fit_upper_head_relief(m,g,observations,photos,labels)
        m['motionRig']['surfaceDepth'] = profile
    event('oral-materials')
    oral_materials.build(measurements,data['frames'],calibration,out/'mouth',evidence_sha,
                         refine_lip_support=data.get('measuredLipProfiles', False),
                         labial_attachment=data.get('reviewedLabialAttachment'))
    media={'native': [dict(file='matte/' + r['file'], sha256=r['sha256']) for r in matte_report]}
    # Runtime payload only. All geometry, oral/appearance, rim and fiber
    # preparation above continues to use the original photographic matte.
    media['native'][0] = dict(file='matte/' + frontal_record['file'], sha256=frontal_record['sha256'])
    if data.get('localHairSupport'):
        from local_hair_support import restore_local_hair_materials
        original_runtime = read_derived_master(matte, frontal_record, photos[0].shape)
        source_rgb = np.array(Image.open(crop_path).convert('RGB'))
        restored, local_rear, volume, support_audit = restore_local_hair_materials(
            source_rgb, original_runtime, labels[0], data['localHairSupport'], rear_photo, volume, hair)
        local_file = matte / 'local-hair-runtime-0.webp'
        Image.fromarray(restored).save(local_file,format='WEBP',lossless=True,exact=True,method=6)
        media['native'][0] = dict(file='matte/'+local_file.name,sha256=digest(local_file))
        # The later fiber registration reads this authenticated rear master.
        rear_file = matte / 'local-hair-rear-0.webp'
        Image.fromarray(local_rear).save(rear_file,format='WEBP',lossless=True,exact=True,method=6)
        rear_record = dict(file=rear_file.name,sha256=digest(rear_file),audit=support_audit)
        audit['localPhotographicHairSupport'] = support_audit
    if data.get('observedHairMatte'):
        from observed_hair_matte import prepare_observed_hair_matte, prepare_angular_hair_matte
        recipe = data['observedHairMatte']
        if recipe['kind'] == 'queen.observed-angular-hair-matte-v1':
            thresholds, depth, hair_audit = prepare_angular_hair_matte(recipe, g, labels[0], depth)
            thresholds.tofile(out/'hair-matte.rg')
        else:
            original_runtime = read_derived_master(matte, frontal_record, photos[0].shape)
            front, rear, volume, depth, hair_audit = prepare_observed_hair_matte(
                recipe, m, g, labels[0], original_runtime, rear_photo, volume, depth)
            front_file = matte / 'observed-hair-frontal.webp'
            rear_file = matte / 'observed-hair-rear.webp'
            Image.fromarray(front).save(front_file, format='WEBP', lossless=True, exact=True, method=6)
            Image.fromarray(rear).save(rear_file, format='WEBP', lossless=True, exact=True, method=6)
            media['native'][0] = dict(file='matte/'+front_file.name, sha256=digest(front_file))
            rear_record = dict(file=rear_file.name, sha256=digest(rear_file))
        audit['observedHairMatte'] = hair_audit
    for key,items in [('hair',hair),('face',faces),('volume',volume),('rim',[rim]),('fiber',[fiber])]:
        media[key]=[]
        for i,image in enumerate(items):
            dest=out/f'{key}-{i}.webp';Image.fromarray(image).save(dest,format='WEBP',lossless=True,exact=True,method=6)
            media[key].append(dict(file=dest.name,sha256=digest(dest)))
    Image.fromarray(labels[0]).save(out/'labels.png')
    save(out/'prepared.json',dict(manifest=m,geometry=g,depthOffsets=depth.tolist(),terminalCaps=terminal_caps,media=media,audit=audit,
                                 oralArticulation=[] if calibration.get('oralStrategy') in ('separate-oral-materials-v1','photographic-oral-observations-v1') else upper_articulation(measurements[0]['rows']),
                                 rearHairSource=dict(file='matte/'+rear_record['file'],sha256=rear_record['sha256'])))
    event('materials-complete')


def fibers(file,output):
    d=json.loads(file.read_text());ref=np.array(d['reference']).reshape(-1,2)*768;yy,xx=np.mgrid[:768,:768]
    fields=[]
    for v in d['views']:
        front=np.array(v['front']).reshape(-1,2)*768;back=np.array(v['back']).reshape(-1,2)*768
        q=LinearNDInterpolator(front,ref)(back);q=np.where(np.isfinite(q),q,ref)
        delta=np.clip(q-ref,-125,125)
        raster=cv2.GaussianBlur(np.nan_to_num(LinearNDInterpolator(ref,delta)(xx,yy)).astype(np.float32),(0,0),5)
        sampled=cv2.remap(raster,ref[:,0].astype(np.float32)[:,None],ref[:,1].astype(np.float32)[:,None],cv2.INTER_LINEAR).reshape(-1,2)
        fields.append(sampled/768)
    np.array(fields,dtype='<f4').tofile(output)
    def rgba(p):return np.array(Image.open(p).convert('RGBA'))
    volumes=appearance.register_rear_hair(d['reference'],d['views'][:2],rgba(d['photo']),np.array(Image.open(d['labels'])),[rgba(p) for p in d['angular']],[rgba(p) for p in d['volume']])
    for i,volume in enumerate(volumes):
        Image.fromarray(volume).save(output.parent/f'fiber-volume-{i}.webp',format='WEBP',lossless=True,exact=True,method=6)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--input',type=Path,required=True);parser.add_argument('--output',type=Path,required=True)
    parser.add_argument('--fibers',action='store_true');args=parser.parse_args()
    cv2.setNumThreads(2)
    (fibers if args.fibers else prepare)(args.input,args.output)
