"""One bound, sequential FLUX 3 Q4 oral-material acquisition.

Geometry comes from the separately qualified native pose, never from this edit.
The parent owns retries and preserves each generated image and exact prompt.
"""
import json
import sys
import fcntl
import time
from pathlib import Path
from dental_crop import prepare, record, verify


def main():
    request = json.loads(Path(sys.argv[1]).read_text())
    for bound in request['evidence']:
        verify(bound)
    if request['seed'] not in (86,42) or request['bits'] != 4:
        raise ValueError('Bounded Q4 material recipe required')
    out = Path(request['output'])
    prep = prepare(request['measurement']['path'], request['rowId'], out/'crop',
                   prompt=request['prompt'], seed=request['seed'],
                   cached_source=request['cachedSourceUsed'], autonomous=True)
    sys.path.insert(0, request['photographicCode'])
    from flux3_mlx_backend import ResidentFlux3MLX, generation_recipe
    recipe = generation_recipe(request['backend'], bits=4, seed=request['seed'])
    lock_path=Path(request['writeRoot'])/'.independent-oral-acquisition.lock'
    if lock_path.is_symlink(): raise ValueError('Unlinked photographic lock required')
    with lock_path.open('a+') as lock:
        # An owned file lock, not process inspection. Parallel oral workers
        # fail explicitly; they never start a second model in the background.
        fcntl.flock(lock,fcntl.LOCK_EX|fcntl.LOCK_NB)
        started=time.perf_counter()
        model=ResidentFlux3MLX(request['backend'],bits=4)
        generated=model.generate_image(seed=request['seed'],prompt=request['prompt'],image_paths=[prep['reference']['path']])
        image=out/'generated-crop.png';generated.save(image)
        seconds=time.perf_counter()-started
    result=dict(schema='queen.dental-crop-generation.v1',status='complete',recipe=recipe,
        acquisition='derived-mouth-crop-edit',preparation=record(out/'crop/preparation.json'),
        image=record(image),prompt=request['prompt'],seconds=seconds,inputMode='measured-photographic-crop',
        rawPhotoOnly=False,fullAutonomyDemonstrated=False,compositeCreated=False,visualAccepted=False)
    (out/'receipt.json').write_text(json.dumps(result,indent=2)+'\n')
    for bound in request['evidence']: verify(bound)
    print(json.dumps(dict(status='generated',image=result['image'],prompt=result['prompt'],seconds=seconds)),flush=True)


if __name__=='__main__':main()
