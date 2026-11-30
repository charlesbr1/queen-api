"""Extract separately generated oral materials without adopting donor lips.

Measurements use a diagnostic composite in the original 768px coordinate space.
Texture sampling reads the generated crop at its full resolution. This explicit
scale separation preserves the original source-pixel qualification thresholds.
The resulting component is not a qualified native pose or a final portrait.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import subprocess


def record(path):
    path = Path(path).absolute()
    data = path.read_bytes()
    return dict(path=str(path), sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))


def verify(bound):
    path = Path(bound['path'])
    if not path.is_absolute() or path.is_symlink():
        raise ValueError('Absolute regular evidence file required')
    actual = record(path)
    if actual['sha256'] != bound['sha256'] or ('bytes' in bound and actual['bytes'] != bound['bytes']):
        raise ValueError('Oral donor evidence changed: '+str(path))
    return path


def read(bound):
    return json.loads(verify(bound).read_text())


def save(path, value):
    with path.open('x') as file:
        json.dump(value, file, indent=2, allow_nan=False)
        file.write('\n')


def validate_crop(prep):
    box = prep['cropBox']
    if (len(box) != 4 or any(type(v) is not int for v in box) or
            not 0 <= box[0] < box[2] <= 768 or not 0 <= box[1] < box[3] <= 768 or
            box[2]-box[0] != box[3]-box[1] or prep['sourceSize'] != [768,768] or
            prep['resizedSize'] != [768,768] or prep['scale'] != 768/(box[2]-box[0])):
        raise ValueError('Invalid measured crop transform')
    return box


def crop_coordinates(coordinates, box, texture_size=768):
    """Pixel-centre inverse of Pillow resize; never silently stretch enamel."""
    import numpy as np
    p = np.asarray(coordinates, float)
    return (p-np.array(box[:2])+.5)*(texture_size/(box[2]-box[0]))-.5


class DonorProvenanceError(ValueError):
    pass


class DonorQualityError(ValueError):
    def __init__(self,message,component='oral-material',evidence=None):
        super().__init__(message)
        self.component=component
        self.evidence=evidence


def measured_gate(component,operation,*args):
    try:
        return operation(*args)
    except ValueError as error:
        evidence=getattr(error,'evidence',None)
        stage=evidence.get('stage',component) if isinstance(evidence,dict) else component
        raise DonorQualityError(str(error),stage,evidence) from error


def _source_evidence(generation_record, photo_preparation_record):
    generation = read(generation_record)
    if (generation['schema'] != 'queen.dental-crop-generation.v1' or generation['status'] != 'complete'
            or generation['acquisition'] != 'derived-mouth-crop-edit'):
        raise ValueError('Completed derived oral crop required')
    prep = read(generation['preparation'])
    if prep['schema'] != 'queen.dental-crop-preparation.v1':
        raise ValueError('Measured crop preparation required')
    validate_crop(prep)
    for key in ['source','measurement','reference','nativeCrop','prompt']:
        verify(prep[key])
    if generation['prompt'] != verify(prep['prompt']).read_text().strip():
        raise ValueError('Generated prompt differs from preparation')
    verify(generation['image'])
    measured = read(prep['measurement'])
    rows = [r for r in measured['rows'] if r['id'] == prep['rowId']]
    if len(rows) != 1 or rows[0]['rgb']['sha256'] != prep['source']['sha256']:
        raise ValueError('Crop source differs from measured observation')
    native = read(measured['generationReceipt'])
    manifest = read(measured['manifest'])
    if native['rootPhoto'] != manifest['rootPhoto']:
        raise ValueError('Native donor observation root differs')
    if native['manifestSha256'] != measured['manifest']['sha256']:
        # A cache remeasurement serializes its request independently. Whitespace
        # and JSON key order may differ; the original request must still match
        # the acquisition hash AND the complete measured request structurally.
        # Never accept a merely similar prompt, pose or input photograph.
        original_path = Path(measured['generationReceipt']['path']).parent.parent/'request.json'
        original_manifest = read(dict(path=str(original_path),sha256=native['manifestSha256']))
        if original_manifest != manifest:
            raise ValueError('Native donor observation manifest differs')
    frames = [r for r in native['frames'] if r['id'] == prep['rowId'] and r['sha256'] == prep['source']['sha256']]
    if len(frames) != 1:
        raise ValueError('No authenticated native donor photograph')
    original = read(photo_preparation_record)
    if not any(isinstance(v,dict) and v.get('sha256') == native['rootPhoto']['sha256'] for v in original['outputs'].values()):
        raise ValueError('Dental donor belongs to another original preparation')
    verify(native['rootPhoto']); verify(original['inputs']['input'])
    return generation, prep, original['inputs']['input']


def source_evidence(generation_record, photo_preparation_record):
    try:
        return _source_evidence(generation_record, photo_preparation_record)
    except ValueError as error:
        raise DonorProvenanceError(str(error)) from error


def sample_crop(crop, mask, coordinates, box):
    import numpy as np
    import mouth_chart as chart
    if crop.shape[0] != crop.shape[1] or crop.shape[0] < 768:
        raise ValueError('Square donor texture of at least 768 pixels required')
    size = crop.shape[0]
    xy = crop_coordinates(coordinates, box, size)
    # Outside the generated crop is unsupported, never BORDER_REPLICATE data.
    supported = ((xy[:,:,0] >= 0) & (xy[:,:,0] <= size-1) & (xy[:,:,1] >= 0) & (xy[:,:,1] <= size-1))
    a = chart.remap(mask, coordinates)*supported
    rgba = np.empty((*coordinates.shape[:2],4), np.uint8)
    rgba[:,:,:3] = chart.remap(crop, xy)
    rgba[:,:,3] = np.rint(np.clip(a,0,1)*255).astype(np.uint8)
    return rgba


def extract(row, crop, box):
    import numpy as np
    from PIL import Image
    import mouth_chart as chart
    import lip_boundaries as boundary
    from oral_seam import measure as seam
    from incisal_edge import measure as incisal
    from calibrate import upper_crown, lower_arch, lower_floor
    from oral_materials import floor_material, tongue_support
    frame = chart.source_frame(row, np.zeros(4))
    corners = chart.to_pixels(np.array([[-.5,0],[.5,0]]),frame)
    inner8 = np.vstack((corners[0],row['vision']['regions']['innerLips'][:3],corners[1],row['vision']['regions']['innerLips'][3:]))
    ref = dict(frame=frame,inner8=chart.to_local(inner8,frame),
               inner20=chart.to_local(row['mouth']['inner20']['points'],frame),
               outer20=chart.to_local(row['mouth']['outer20']['points'],frame))
    photo = np.asarray(Image.open(row['rgb']['path']))
    _, frame, x, upper, lower, boundary_evidence = boundary.lip_material(photo,row,ref,ref)
    dark = seam(row); edge = incisal(row,dark)
    # Existing source-pixel gates, before any high-resolution crop sampling.
    crown = measured_gate('upper-crown',upper_crown,row,edge)
    arch = measured_gate('lower-enamel',lower_arch,row)
    floor = measured_gate('lower-floor',lower_floor,row)
    from donor_lower_crown import complete_lower_arch
    arch = measured_gate('lower-crown',complete_lower_arch,row,arch,float(np.interp(0,lower[:,0],lower[:,1])),boundary_evidence['lower'])
    from donor_warm_crown import complete_warm_lower_crown
    arch = measured_gate('lower-crown-contact',complete_warm_lower_crown,row,arch,frame,lower)
    mask = boundary.oral_mask(frame,x,upper,lower)
    local = np.stack(np.meshgrid(np.linspace(-.65,.65,256),np.linspace(-.25,.40,128)),-1)
    pixels = sample_crop(crop,mask,chart.to_pixels(local,frame),box)
    split = max(dark['sourceDarkSplitY'],max(p['sourceFrameLocal'][1] for p in edge['points'])+1/edge['sourceMouthWidth'])
    lower_y = float(np.interp(0,lower[:,0],lower[:,1]))
    band = [split+.005,split+(lower_y-split)*.82]
    if not -.25 <= band[0] < band[1] <= .40:
        raise ValueError('Donor cavity lacks complete material-chart support')
    tissue = floor_material(pixels, preserve_detail=True)
    support = tongue_support(tissue,band)
    if support < 24:
        raise DonorQualityError('Donor lacks 24 supported photographed tissue samples','oral-tissue')
    upper_pixels = pixels.copy()
    # Only the upper half of the oral cavity contributes to the fixed maxilla.
    upper_pixels[:,:,3] = np.rint(upper_pixels[:,:,3]*(local[:,:,1]<=split)).astype(np.uint8)
    lower_pixels = pixels.copy()
    from oral_materials import smooth
    lower_pixels[:,:,3] = np.rint(lower_pixels[:,:,3]*smooth(-.5/arch['sourceMouthWidth'],.5/arch['sourceMouthWidth'],local[:,:,1]-arch['cutY'])*(1-smooth(.35,.43,abs(local[:,:,0])))).astype(np.uint8)
    return dict(upper=upper_pixels,lower=lower_pixels,tissue=tissue),dict(
        frame=frame.tolist(),upperIncisalY=edge['medianIncisalYInSourceMouthFrame'],
        splitY=split,lowerY=lower_y,cavityBand=band,lowerArch=arch,
        upperCrown=crown,lowerFloor=floor,tongueSamples=support,boundaries=boundary_evidence,
        upperEdge=edge,sourcePixelGatesUnchanged=True,highResolutionTextureSampling=True,
        geometryDonor=False,naturalnessCertified=False,finalConsumerChecked=False)


def extract_donor(args):
    generation_record=record(args.generation); original_record=record(args.photo_preparation)
    generation,prep,original = source_evidence(generation_record,original_record)
    model_record=record(args.model);vision_record=record(args.vision)
    if model_record['sha256'] != '64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff':
        raise ValueError('Pinned face measurement model required')
    args.output.mkdir(exist_ok=False)
    os.environ['MPLCONFIGDIR']=str(args.output/'mplconfig')
    import numpy as np
    from PIL import Image
    import mediapipe as mp
    if mp.__version__ != '0.10.21': raise ValueError('Pinned measurement runtime required')
    from mouth_chart import INNER,OUTER
    with Image.open(verify(prep['source'])) as source,Image.open(verify(generation['image'])) as crop:
        if source.mode!='RGB' or source.size!=(768,768) or crop.mode!='RGB' or crop.size!=(768,768):
            raise ValueError('Measured RGB768 photos required')
        box=validate_crop(prep);composite=source.copy()
        composite.paste(crop.resize((box[2]-box[0],box[3]-box[1]),Image.Resampling.LANCZOS),tuple(box[:2]))
        composite_path=args.output/'measurement-composite.png';composite.save(composite_path)
        crop_pixels=np.asarray(crop).copy()
    vision_path=args.output/'vision.json'
    subprocess.run([str(args.vision),str(composite_path),str(vision_path)],check=True,capture_output=True,timeout=120)
    vision=json.loads(vision_path.read_text())
    options=mp.tasks.vision.FaceLandmarkerOptions(base_options=mp.tasks.BaseOptions(model_asset_path=str(args.model),delegate=mp.tasks.BaseOptions.Delegate.CPU),running_mode=mp.tasks.vision.RunningMode.IMAGE,num_faces=2)
    with mp.tasks.vision.FaceLandmarker.create_from_options(options) as detector:
        result=detector.detect(mp.Image.create_from_file(str(composite_path)))
    if len(result.face_landmarks)!=1 or vision['imageSize']!=[768,768]:raise DonorQualityError('One freshly measured donor face required')
    lm=np.array([[p.x,p.y,p.z] for p in result.face_landmarks[0]])
    row=dict(id='derived-oral-material',reference=False,rgb=record(composite_path),vision=vision,landmarks=lm.tolist(),mouth={name:dict(points=(lm[ids,:2]*768).tolist()) for name,ids in [('inner20',INNER),('outer20',OUTER)]})
    save(args.output/'measurement.json',row)
    try:
        pixels,evidence=extract(row,crop_pixels,box)
    except DonorQualityError:
        raise
    except ValueError as error:
        raise DonorQualityError(str(error)) from error
    layers={}
    for role,rgba in pixels.items():
        path=args.output/(role+'.png');Image.fromarray(rgba).save(path);layers[role]=record(path)
    save(args.output/'evidence.json',evidence)
    # Reread the entire external evidence chain at closure.
    source_evidence(generation_record,original_record);verify(model_record);verify(vision_record)
    save(args.output/'donor.json',dict(schema='queen.oral-material-donor.v1',status='extracted-awaiting-consumer-checks',sourcePhoto=original,sourceRgb=prep['source'],generatedRgb=generation['image'],generation=generation_record,preparation=generation['preparation'],photoPreparation=original_record,measurement=record(args.output/'measurement.json'),evidence=record(args.output/'evidence.json'),layers=layers,model=model_record,vision=vision_record,helper=record(__file__),code=[record(p) for p in sorted(Path(__file__).parent.glob('*.py'))],sourcePixelGatesUnchanged=True,geometryDonor=False,visualAccepted=False,fullAutonomyDemonstrated=False))
    print(json.dumps(dict(output=str(args.output/'donor.json'),tongueSamples=evidence['tongueSamples'],status='extracted-awaiting-consumer-checks')),flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--generation',type=Path,required=True)
    parser.add_argument('--photo-preparation',type=Path,required=True)
    parser.add_argument('--vision',type=Path,required=True)
    parser.add_argument('--model',type=Path,required=True)
    parser.add_argument('--output',type=Path,required=True)
    args = parser.parse_args()
    try:
        extract_donor(args)
    except Exception as error:
        # Only measured material/pose defects consume quality-retry slots.
        # Integrity, executable and programming errors stop the owning stage.
        quality=isinstance(error,DonorQualityError)
        failure=dict(schema='queen.oral-donor-failure.v1',stage='quality' if quality else 'provenance' if isinstance(error,DonorProvenanceError) else 'execution',retryable=quality,component=getattr(error,'component',None),evidence=getattr(error,'evidence',None),code='ORAL_DONOR_QUALITY' if quality else 'ORAL_DONOR_EXECUTION',message=str(error),generation=record(args.generation),visualAccepted=False)
        args.output.mkdir(exist_ok=True)
        save(args.output/'failure.json',failure)
        raise


if __name__ == '__main__':main()
