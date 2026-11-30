"""Preserve a built-in ImageGen output and bind deterministic measurement pixels."""
import argparse
import datetime
import hashlib
import json
from pathlib import Path
import shutil
import time
from PIL import Image
from assisted_imagegen import prepared_root
from native_image_alpha import normalize_channels, transparency_requested
from normalize_preserved_image import normalize


def record(path):
    path = Path(path).resolve()
    data = path.read_bytes()
    return dict(path=str(path), sha256=hashlib.sha256(data).hexdigest(), bytes=len(data))


def read(path):
    return json.loads(Path(path).read_text())


def write(path, value):
    Path(path).write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False)+'\n')


def ingest(trial_path, image_id, native):
    started = datetime.datetime.now(datetime.timezone.utc); clock = time.monotonic()
    trial_path = trial_path.resolve(); root = trial_path.parent; trial = read(trial_path)
    if Path(image_id).name != image_id or image_id in ('.', '..'):
        raise ValueError('Single image directory name required')
    directory = root/'images'/image_id
    request = read(directory/'request.json')
    prepared_root(trial['source'], trial['preparedApprovedGuide'], trial['photoPreparation'])
    if (request['id'] != image_id or request['baseApproval'] != trial['baseApproval']
            or request['sourcePhotoSha256'] != trial['source']['sha256']
            or request['approvedBaseSha256'] != trial['approvedBase']['sha256']
            or request['promptSha256'] != record(directory/'prompt.txt')['sha256']):
        raise ValueError('Request must remain bound to the approved base and exact prompt')
    destination = directory/'imagegen-original.png'
    if destination.exists() or any(item['id'] == image_id for item in trial['images']):
        raise ValueError('Native image already ingested')
    tool_path=directory/'tool-request.json'
    tool_request=read(tool_path) if tool_path.exists() else None
    require_transparency=transparency_requested(request,tool_request)
    with Image.open(native) as image:
        if image.format != 'PNG':raise ValueError('Native PNG required')
        normalize_channels(image,require_transparency)
        size,mode=list(image.size),image.mode
    shutil.copyfile(native, destination)
    normal=normalize(destination,directory/'normalized768.png',directory/'normalization.json',require_transparency)
    output=dict(schema='queen.assistant-imagegen-output.v1',backend='built-in image_gen',modelIdNotExposed=True,
        image=record(destination),size=size,mode=mode,toolSavedPath=str(native.resolve()),
        visualAccepted=False,productionAccepted=False,transparentBackgroundRequested=require_transparency)
    if tool_request is not None:output['toolRequest']=record(tool_path)
    write(directory/'output.json',output)
    if 'expression' in request:
        frame=dict(id=request['role'],width=request['expression']['mouthWidth'],opening=request['expression']['jawOpen'],rgb=record(directory/'normalized768.png'),toolOutput=record(directory/'output.json'),request=record(directory/'request.json'),prompt=record(directory/'prompt.txt'),normalization=record(directory/'normalization.json'))
        if 'nativeAlpha' in normal:frame['nativeAlphaEvidence']=record(directory/'normalization.json')
        write(directory/'measurement-input.json', dict(schema='queen.assisted-mouth-measurement-input.v1', sourcePhoto=trial['source'], reference=request.get('reference',dict(id='front-neutral-closed',rgb=trial['reference768'])),frames=[frame]))
    evidence=dict(id=image_id,role=request['role'],request=record(directory/'request.json'),prompt=record(directory/'prompt.txt'),output=record(directory/'output.json'),normalization=record(directory/'normalization.json'),status='generated-unreviewed')
    trial['images'].append(evidence)
    trial['timings']['generationCalls'].append(read(directory/'timing.json'))
    trial['timings']['preparationCalls'].append(dict(operation='ingest-and-normalize',imageId=image_id,category='préparation source',startedAt=started.isoformat(),finishedAt=datetime.datetime.now(datetime.timezone.utc).isoformat(),seconds=time.monotonic()-clock))
    trial['status']='generating-and-reviewing';write(trial_path,trial)
    print(json.dumps(dict(id=image_id,size=size,image=record(destination))))


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--trial',type=Path,required=True);parser.add_argument('--id',required=True);parser.add_argument('--native',type=Path,required=True)
    args=parser.parse_args();ingest(args.trial,args.id,args.native)
