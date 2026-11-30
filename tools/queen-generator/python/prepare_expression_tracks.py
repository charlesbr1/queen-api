#!/usr/bin/env python3
"""Prepare existing native expression photos, without running any inference.

The explicit manifest binds the accepted head, native generation receipts and
Vision measurements. Existing head media are copied verbatim; only new photos
get alpha/foreground recovery and one RGBA WebP each.
"""
import argparse, hashlib, io, json, subprocess, time
from pathlib import Path
import cv2
import numpy as np
from PIL import Image
from prepare_head_media import sha, json_write, recover_foreground, encoder_recipe
from expression_tracks import SCHEMA, validate_bank, load_points
from expression_measurements import require_blink, require_mouth

def record(p):
    p=Path(p).resolve();return dict(path=str(p),sha256=sha(p),bytes=p.stat().st_size)

def checked(r, suffix):
    p=Path(r['path'])
    if p.suffix not in suffix or p.resolve().suffix not in suffix or sha(p)!=r['sha256'] or ('bytes' in r and p.stat().st_size!=r['bytes']):
        raise ValueError('Input type/hash/length mismatch: '+str(p))
    return p

def generation(frame, root_hash, anchor, native_validator_node=None):
    anchor_hash=anchor['rgb']['sha256'];acquired=anchor.get('nativeAcquisition')
    if acquired and anchor.get('nativeCorrection'):raise ValueError('Ambiguous native anchor kind')
    r=json.loads(checked(frame['generationReceipt'],{'.json'}).read_text())
    if r.get('schema')=='queen.native-expression-generation.v1':
        if native_validator_node is None:raise ValueError('Explicit pinned Node validator required for native expression acquisition')
        node=checked(native_validator_node,{''})
        validator=Path(__file__).resolve().parents[1]/'scripts/validate-native-expression.mjs'
        subprocess.run([str(node),str(validator)],input=json.dumps(dict(receipt=r,frame=frame,anchor=anchor,rootHash=root_hash)),text=True,capture_output=True,check=True,timeout=60)
        # The Node validator binds provenance; this native consumer checks the
        # actual normalization pixels, not just the agent's normalization label.
        evidence=r['source'];normal=json.loads(checked(evidence['normalization'],{'.json'}).read_text())
        with Image.open(checked(evidence['native'],{'.png'})) as src, Image.open(checked(frame['rgb'],{'.png'})) as dst:
            if (src.mode!='RGB' or src.width!=src.height or src.width<768 or dst.mode!='RGB' or dst.size!=(768,768)
                    or src.resize((768,768),Image.Resampling.LANCZOS).tobytes()!=dst.tobytes()):
                raise ValueError('Native expression normalization pixels differ')
        return
    if r.get('schema')=='queen.assisted-expression-generation.v1':
        from assisted_imagegen import expression
        expression(r,frame,root_hash,anchor)
        return
    if r.get('status')!='complete' or r.get('targetPackUsed') is not False or r.get('posedGuideUsed') is not False:
        raise ValueError('Complete native source-only receipt required')
    legacy=r.get('schema') is None
    if legacy:
        if r.get('rawPhotoOnly') is not True or frame['channel']!='jawOpen' or frame['anchor']!=0:
            raise ValueError('Legacy receipt only supports original-only frontal mouth')
        hits=[x for x in r['rows'] if x['id']==frame['generationId']]
        if len(hits)!=1 or hits[0].get('mouthOpen') is not True or len(hits[0]['inputs'])!=1 or hits[0]['inputs'][0]['sha256']!=root_hash:
            raise ValueError('Original-only mouth generation lineage mismatch')
    else:
        if r.get('schema')!='queen.face.expression-generation.v1' or r['rootPhoto']['sha256']!=root_hash:
            raise ValueError('Expression receipt root lineage mismatch')
        hits=[x for x in r['frames'] if x['id']==frame['generationId']]
        if len(hits)!=1 or hits[0]['expression']!={frame['channel']:frame.get('amount',1)}:
            raise ValueError('Expression channel mismatch')
        inp=hits[0]['input'];role='original-photo' if frame['anchor']==0 else ('native-acquired-observation' if acquired else 'native-neutral-observation' if anchor.get('nativeCorrection') else 'native-head-observation')
        if inp['role']!=role or inp['sha256']!=(root_hash if frame['anchor']==0 else anchor_hash):
            raise ValueError('Expression input does not match its head anchor')
        if role=='native-acquired-observation':
            from native_acquisition import validate_reference
            bound=checked(acquired['receipt'],{'.json'})
            if acquired.get('schema')!='queen.head.acquired-observation.v1' or inp['receipt']!=str(bound) or inp['receiptSha256']!=acquired['receipt']['sha256']:
                raise ValueError('Acquired expression anchor receipt differs')
            validate_reference(inp,r['rootPhoto'])
        elif role in ('native-head-observation','native-neutral-observation'):
            native=Path(inp['receipt'])
            if sha(native)!=inp['receiptSha256']:raise ValueError('Native anchor receipt changed')
    if hits[0]['sha256']!=frame['rgb']['sha256']:raise ValueError('Native generated image hash mismatch')
    recipe=r if legacy else r['recipe']
    if not legacy and recipe.get('model')=='black-forest-labs/flux-3-image-klein':
        # Preparation consumes the native recipe; it must not relabel FLUX 3
        # as the historical four-step FLUX 2 operator. Reuse the acquisition
        # validator, including descriptor and quantization implementation pins.
        from flux3_backend import validate_recipe
        validate_recipe(recipe)
        if recipe['inputMode']!='source-native-expression-edit' or recipe['seed']!=86:
            raise ValueError('Pinned FLUX 3 expression recipe required')
    elif recipe.get('model')!='AbstractFramework/flux.2-klein-4b-4bit' or recipe.get('revision',recipe.get('modelRevision'))!='4540c0084d0bcfdd29b19a2b0f62c77bef18f5bd' or recipe.get('steps')!=4 or recipe.get('guidance')!=1 or recipe.get('seed')!=86:
        raise ValueError('Unexpected native inference recipe')

def prepare(manifest, out, cwebp):
    from head_matting import gray_plate, coarse_subject, recover_alpha
    if out.exists():raise FileExistsError('Fresh output required')
    source=json.loads(manifest.read_text())
    if source.get('schema')!='queen.face.expression-tracks-input.v1':raise ValueError('Expression track input required')
    obs_path=checked(source['headObservations'],{'.json'});head=json.loads(obs_path.read_text())
    base_media_path=checked(source['headMedia'],{'.json'});base_media=json.loads(base_media_path.read_text())
    checked(source['headArchive'],{'.queen'});checked(source['headFit'],{'.json'});checked(source['headFields'],{'.bin'})
    if base_media['observationsSha256']!=sha(obs_path) or base_media['status']!='complete':raise ValueError('Head media binding mismatch')
    rows=list(head['nodes']);tracks=[];routes={};measurements=[];root_hash=rows[0]['source']['sha256']
    independent={}
    if 'eyelidMeasurements' in source:
        from measure_native_expressions import MODEL_SHA256, MEDIAPIPE_VERSION
        measured=json.loads(checked(source['eyelidMeasurements'],{'.json'}).read_text())
        if measured.get('schema')!='queen.native-eyelids.measurements.v1' or measured.get('modelSha256')!=MODEL_SHA256 or measured.get('mediapipeVersion')!=MEDIAPIPE_VERSION or measured.get('sourceRgbEdited') is not False:
            raise ValueError('Pinned independent eyelid measurement required')
        independent={r['id']:r for r in measured['rows']}
        expected={**{'head-'+str(i):r['rgb']['sha256'] for i,r in enumerate(rows)},**{f['id']:f['rgb']['sha256'] for f in source['expressions'] if f['channel']=='blink'}}
        if len(independent)!=len(measured['rows']) or set(independent)!=set(expected) or any(independent[k]['imageSha256']!=v for k,v in expected.items()):
            raise ValueError('Independent eyelid measurements refer to different images')
    for f in source['expressions']:
        anchor=f['anchor'];generation(f,root_hash,rows[anchor],source.get('nativeValidatorNode'))
        p=checked(f['rgb'],{'.png'});load_points(f['landmarks'])
        if f['channel']=='blink':
            secondary=(independent['head-'+str(anchor)],independent[f['id']]) if independent else None
            measurement=require_blink(json.loads(checked(rows[anchor]['landmarks'],{'.json'}).read_text()),json.loads(checked(f['landmarks'],{'.json'}).read_text()),f.get('amount',1),secondary)
            measurements.append(dict(trackId=f['id'],**measurement))
        elif f['channel']=='jawOpen':
            measurement=require_mouth(json.loads(checked(rows[anchor]['landmarks'],{'.json'}).read_text()),json.loads(checked(f['landmarks'],{'.json'}).read_text()),f.get('amount',1))
            measurements.append(dict(trackId=f['id'],**measurement))
        with Image.open(p) as im:
            if im.mode!='RGB' or im.size!=(768,768):raise ValueError('Untouched native RGB 768 required')
        i=len(rows);rows.append(dict(pointId=i,textureId=i,label=f['label'],rgb=f['rgb'],landmarks=f['landmarks'],generationReceipt=f['generationReceipt'],generationId=f['generationId'],hiddenLandmarks=['leftPupil','rightPupil'] if f['channel']=='blink' and f.get('amount',1)==1 else []))
        tracks.append(dict(id=f['id'],anchor=anchor,node=i,channel=f['channel'],amount=f.get('amount',1),**{'from':routes.get((anchor,f['channel']),anchor)}));routes[(anchor,f['channel'])]=i
    bank=dict(schema=SCHEMA,head=head,grid=head['grid'],size=head['size'],nodes=rows,tracks=tracks,controlUnits='observation-relative',targetPackUsed=False,headArchive=source['headArchive'],headFit=source['headFit'],headFields=source['headFields'])
    if source.get('authoringProfile') is not None:
        if source['authoringProfile']!='portrait-v1-features':raise ValueError('Unknown authoring profile')
        bank['authoringProfile']=source['authoringProfile']
    validate_bank(bank);out.mkdir(parents=True);started=time.perf_counter();stats=[]
    for t in tracks:
        r=rows[t['node']];tick=time.perf_counter();rgb=cv2.imread(r['rgb']['path']);cv2.setRNGSeed(0)
        distance,plate=gray_plate(rgb);coarse,cs=coarse_subject(rgb,distance);alpha,details=recover_alpha(rgb,coarse)
        a=np.uint8(np.rint(alpha*255));rgba=np.zeros((768,768,4),np.uint8);rgba[:,:,3]=a
        if a[0,0]!=0 or a[384,384]==0 or a.max()!=255:raise ValueError('Invalid matte')
        p=out/f"{t['node']}.alpha.png";Image.fromarray(rgba).save(p)
        r['alpha']={**record(p),'decodedAlphaSha256':hashlib.sha256(a.tobytes()).hexdigest()}
        stats.append(dict(pointId=t['node'],seconds=time.perf_counter()-tick,**plate,**cs,**details))
    obs=out/'observations.json';json_write(obs,bank)
    recipe=encoder_recipe(cwebp,85);media_rows=[]
    for i,r in enumerate(rows):
        tick=time.perf_counter();file=out/f'{i}.webp'
        if i<len(head['nodes']):
            old=base_media['rows'][i];p=base_media_path.parent/old['file']
            if sha(p)!=old['webpSha256'] or old['originalRgbSha256']!=r['rgb']['sha256'] or old['sourceAlphaSha256']!=r['alpha']['sha256']:
                raise ValueError('Head media lineage mismatch')
            file.write_bytes(p.read_bytes());media_rows.append({**old,'file':file.name,'inheritedVerbatim':True});continue
        rgb=np.array(Image.open(r['rgb']['path']).convert('RGB'));a=np.array(Image.open(r['alpha']['path']))[:,:,3]
        rgba=recover_foreground(rgb,a);master=out/f'{i}.master.png';Image.fromarray(rgba).save(master)
        if not np.array_equal(rgba[:,:,:3][a==255],rgb[a==255]):raise ValueError('Opaque RGB edited')
        webp=subprocess.run([cwebp,'-quiet','-m','6','-sharp_yuv','-metadata','none','-q','85','-alpha_q','100','-alpha_filter','best',str(master),'-o','-'],capture_output=True,check=True,timeout=60).stdout
        decoded=np.array(Image.open(io.BytesIO(webp)).convert('RGBA'))
        if not np.array_equal(decoded[:,:,3],a):raise ValueError('WebP alpha changed')
        file.write_bytes(webp);delta=abs(decoded[:,:,:3].astype(float)-rgba[:,:,:3])
        media_rows.append(dict(textureId=i,file=file.name,webpSha256=sha(file),imageBytes=len(webp),originalRgbSha256=r['rgb']['sha256'],sourceAlphaSha256=r['alpha']['sha256'],decodedAlphaSha256=r['alpha']['decodedAlphaSha256'],masterSha256=sha(master),sourceOpaqueRgbMaxDelta=0,alphaMaxDelta=0,q85OpaqueRgbMAE=float(delta[a==255].mean()),q85OpaqueRgbP95=float(np.percentile(delta[a==255],95)),seconds=time.perf_counter()-tick,inheritedVerbatim=False))
    json_write(out/'media.json',dict(status='complete',observationsSha256=sha(obs),recipe=recipe,rows=media_rows,targetPackUsed=False,anatomyEdited=False,alphaEdited=False,headMedia=source['headMedia']))
    receipt=dict(schema='queen.face.expression-tracks-preparation.v1',status='complete',manifest=record(manifest),observations=record(obs),media=record(out/'media.json'),script=record(__file__),mattingCore=record(Path(__file__).with_name('head_matting.py')),mediaCore=record(Path(__file__).with_name('prepare_head_media.py')),inferenceRun=False,sourceRgbEdited=False,targetPackUsed=False,visualAccepted=False,expressionMeasurements=measurements,seconds=time.perf_counter()-started,rows=stats)
    json_write(out/'receipt.json',receipt);return receipt

if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__);ap.add_argument('--manifest',type=Path,required=True);ap.add_argument('--output',type=Path,required=True);ap.add_argument('--cwebp',required=True)
    a=ap.parse_args();r=prepare(a.manifest,a.output,a.cwebp);print(json.dumps({k:r[k] for k in ['status','seconds']}))
