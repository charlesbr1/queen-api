"""Build complete head-space oral materials from this subject's native photos.

Geometry calibration is explicit authoring input. It is never inferred from a
previous .queen file, nor silently transferred to another portrait.
"""
import copy
import hashlib
import json
from pathlib import Path
import numpy as np
import cv2
from PIL import Image
import mouth_chart as chart
import lip_boundaries as boundary
from oral_seam import measure as measure_seam
from incisal_edge import measure as measure_incisal
from lip_contours import closed_seam_chart


def smooth(a, b, x):
    t = np.clip((x-a)/(b-a), 0, 1)
    return t*t*(3-2*t)


def checked_photo(row):
    path = Path(row['rgb']['path'])
    if chart.sha(path) != row['rgb']['sha256']:
        raise ValueError('Native oral photograph changed: '+row['id'])
    image = Image.open(path)
    if image.mode != 'RGB' or image.size != (768, 768):
        raise ValueError('Expected a measured RGB768 oral photograph')
    return np.asarray(image)


def floor_material(source, preserve_detail=False):
    """Photographed soft tissue only, with normalized alpha-aware filtering.

    The caller supplies the final lower-oral photograph, after its measured
    seam registration. Enamel must not contaminate the recovered tongue.
    """
    raw = np.asarray(source, dtype=float)
    if raw.shape != (128, 256, 4) or not np.isfinite(raw).all():
        raise ValueError('A complete finite oral material band is required')
    rgb = raw[:, :, :3]
    luma = rgb @ [.2126, .7152, .0722]
    red = rgb[:, :, 0] - rgb[:, :, 1]
    coverage = np.maximum(np.clip((35-luma)/12, 0, 1),
        np.clip((red/(rgb[:, :, 0]+1)-.30)/.12, 0, 1) * np.clip((115-luma)/30, 0, 1))
    weight = raw[:, :, 3]/255 * coverage
    blurred = cv2.GaussianBlur(weight, (0, 0), sigmaX=2.4, sigmaY=.7)
    numerator = cv2.GaussianBlur(rgb*weight[:, :, None], (0, 0), sigmaX=2.4, sigmaY=.7)
    filtered = np.divide(numerator, blurred[:, :, None],
        out=np.zeros_like(numerator), where=blurred[:, :, None]>1e-6)
    result = np.empty((128, 256, 4), dtype=np.uint8)
    if preserve_detail:
        # The separate photographic donor already has a complete tissue image.
        # Preserve its resolved tissue texels; interpolate only uncertain
        # enamel/alpha boundaries, using the same tissue eligibility mask.
        detail = smooth(.75, .95, weight)
        filtered = filtered*(1-detail[:, :, None]) + rgb*detail[:, :, None]
    result[:, :, :3] = np.rint(np.clip(filtered, 0, 255)).astype(np.uint8)
    result[:, :, 3] = np.rint(blurred*255).astype(np.uint8)
    return result


def tongue_support(material, band, oral_origin=-.25):
    """Count the exact supported native tissue used by the reader's tongue.

    This is evaluated on the material after filtering and alpha quantization,
    not on a pose label or a promising-looking unexported source photograph.
    """
    pixels = np.asarray(material)
    yy, xx = np.mgrid[:128, :256]
    sy = oral_origin + yy / 127 * .65
    sx = -.65 + xx / 255 * 1.3
    r, g, b, a = [pixels[:, :, i].astype(float) for i in range(4)]
    valid = ((abs(sx) <= .32) & (sy >= band[0]+.25*(band[1]-band[0])) &
             (sy <= band[1]) & (a >= 180) & (r >= 65) & (r <= 190) &
             (r >= 1.28*g) & (r >= 1.18*b))
    return int(np.count_nonzero(valid))


def choose_tongue_source(candidates):
    """Choose measured material coverage, preserving a tied frontal source.

    Tongue texture is a colour/detail material on the common oral surface.
    Its silhouette and head pose are not copied from this donor observation.
    """
    if not candidates:
        raise ValueError('No photographed oral-floor candidate')
    chosen = max(candidates, key=lambda c: tongue_support(c['pixels'], c['band']))
    support = tongue_support(chosen['pixels'], chosen['band'])
    if support < 24:
        raise ValueError('Unusable tongue material: fewer than 24 supported tissue samples; a clearer oral-floor observation is required')
    return chosen, support


def atlas_partition(measured, origin, depth):
    """Export the sampled lower support, preserving the anatomical measurement.

    Registration may put the observed lower lip beyond the fixed oral atlas.
    That boundary limits available texels; it must not move the measured split
    or the tongue's sampling band. Those still require complete atlas support.
    """
    split, lower = measured['splitY'], measured['lowerY']
    band = measured['cavityBand']
    end = origin + depth
    if (not np.isfinite([origin, depth, split, lower, *band]).all()
            or depth <= 0 or len(band) != 2
            or not origin <= split <= end or lower < split + .005
            or not origin <= band[0] or band[1] > end
            or band[1] < band[0] + .005):
        raise ValueError('Oral partition lacks complete atlas support')
    supported = min(lower, end)
    if supported < split + .005:
        raise ValueError('No distinct lower oral region inside atlas')
    return dict(measured, lowerY=supported, cavityBand=band[:])


def build(measurements, frames, calibration, destination, evidence_sha, refine_lip_support=False, labial_attachment=None):
    if calibration.get('oralStrategy') == 'photographic-oral-observations-v1':
        from photographic_oral_materials import build as build_photographic
        return build_photographic(measurements, frames, calibration, destination,
                                 evidence_sha, refine_lip_support=refine_lip_support, labial_attachment=labial_attachment)
    if labial_attachment is not None:
        raise ValueError('Labial attachment requires photographic lips')
    if not isinstance(refine_lip_support, bool):
        raise ValueError("Boolean lip support option required")
    out = Path(destination)
    out.mkdir()
    if len(measurements) != 5 or len(frames) != 5:
        raise ValueError('Five native mouth anchors are required')
    meta = dict(schema='queen.native-mouth-grid.atlas.v2', version=2,
                layout='oral-three-band-head-v2', tileSize=256,
                xRange=[-.65, .65], oralDepth=.65, oralOrigin=-.25, anchors=[])
    for key in ['lowerLipBend', 'lowerLipThickness', 'upperLipDrape', 'upperDentalRegistration']:
        meta[key] = copy.deepcopy(calibration[key])
    local = np.stack(np.meshgrid(np.linspace(-.65, .65, 256), np.linspace(-.25, .40, 128)), -1)
    tiles = []
    evidence = []
    frontal = None
    floor_candidates = []
    separated = calibration.get("oralStrategy") == "separate-oral-materials-v1"
    donor = calibration["oralDonor"]["evidence"] if separated else None
    for index, measured in enumerate(measurements):
        rows = sorted(measured['rows'], key=lambda r: (r['width'], r['opening']))
        if len(rows) != 9 or {(r['width'], r['opening']) for r in rows} != {(w,o) for w in [-1,0,1] for o in [0,.5,1]}:
            raise ValueError('Incomplete native 3x3 mouth grid')
        neutral = next(r for r in rows if r['reference'])
        if (neutral['width'], neutral['opening']) != (0,0):
            raise ValueError('Wrong neutral coordinate')
        frame = np.asarray(frames[index]['frame'])
        observed = np.array(neutral['vision']['regions']['outerLips'])[[13,7]]
        observed = observed[np.argsort(observed[:,0])]
        mf = np.r_[observed.mean(0), observed[1]-observed[0]]
        if np.linalg.norm(frame[:2]-mf[:2]) > 1 or np.linalg.norm(frame[2:]-mf[2:]) > 1:
            raise ValueError('Mouth observation does not match this native rig')
        reference = dict(frame=frame, inner8=np.array(frames[index]['inner8']),
                         inner20=chart.to_local(neutral['mouth']['inner20']['points'], frame),
                         outer20=chart.to_local(neutral['mouth']['outer20']['points'], frame))
        contour_audit = None
        if index == 0:
            inner, contour_audit = closed_seam_chart(reference['inner20'], frame)
            reference['inner20'] = np.array(inner)
        if frontal is None:
            from reader_external_curve import canthal_frame
            frontal = {**reference, 'canthalFrame': canthal_frame(neutral)}
        upper_row = next(r for r in rows if (r['width'], r['opening']) == (0,1))
        if separated:
            incisal=None;offset=0;split=donor['splitY']
        else:
            seam = measure_seam(upper_row)
            incisal = measure_incisal(upper_row, seam)
            offset = calibration['upperDentalRegistration']['sourceY'][index]-incisal['medianIncisalYInSourceMouthFrame']
            split = max(seam['sourceDarkSplitY'], max(p['sourceFrameLocal'][1] for p in incisal['points'])+1/incisal['sourceMouthWidth'])
        anchor = dict(index=index, referenceRgbSha256=neutral['rgb']['sha256'],
                      evidenceSha256=evidence_sha, reference={k:v.tolist() for k,v in reference.items()},
                      oralFallbackRgb=[.055,.018,.021], nodes=[])
        oral_pixels = []
        anchor_tiles = []
        lip_support_audit = []
        labial_crosschecks = []
        final_external_contours = []
        for row in rows:
            photo = checked_photo(row)
            tile, _, opaque = chart.chart(row, reference, frame, 'vision', frontal)
            if len(opaque): oral_pixels.append(opaque)
            if not row['reference'] or row.get('observedMobileLabialBoundary') is not None:
                lips, source_frame, x, upper, lower, diag = boundary.lip_material(photo, row, reference, frontal, refine_outer_support=refine_lip_support)
                if diag.get('nativePhotometricCrosscheck') is not None:
                    labial_crosschecks.append(diag['nativePhotometricCrosscheck'])
                if diag.get('finalExternalContour') is not None:
                    final_external_contours.append(diag['finalExternalContour'])
                if refine_lip_support and not row['reference'] and not row.get('observedExternalLipBoundary', {}).get('fullContourReviewed', False):
                    lip_support_audit.append(dict(sourceRgbSha256=row['rgb']['sha256'], **diag['outerSupport']))
                tile[:128] = lips
                uv = local.copy()
                uv[:,:,1] -= offset
                coords = chart.to_pixels(uv, source_frame)
                tile[128:,:,:3] = chart.remap(photo, coords)
                alpha = np.zeros((128,256))
                if row['opening'] > 0:
                    alpha = chart.remap(boundary.oral_mask(source_frame,x,upper,lower),coords)*(abs(local[:,:,0])<=.5)
                tile[128:,:,3] = np.rint(alpha*255).astype(np.uint8)
                if row is upper_row:
                    keep = abs(x)<.3
                    lower_y = donor['lowerY'] if separated else float(np.interp(0,lower[keep,0],lower[keep,1]))
                    if lower_y <= split+.005:
                        raise ValueError('No distinct lower oral region')
                    anchor['oralPartition'] = dict(splitY=split+offset, lowerY=lower_y+offset)
            if separated: tile[128:]=0  # The pose supplies lips only.
            anchor_tiles.append(tile)
            anchor['nodes'].append(dict(id=row['id'],width=row['width'],opening=row['opening'],
                                        sourceRgbSha256=row['rgb']['sha256'],oralDepth=.65))
        if oral_pixels:
            pixels=np.concatenate(oral_pixels)/255
            lum=pixels@[.2126,.7152,.0722]
            anchor['oralFallbackRgb']=np.median(pixels[lum<=np.percentile(lum,20)],axis=0).tolist()
        part = anchor['oralPartition']
        band = [part['splitY'] + .005, part['splitY'] + (part['lowerY'] - part['splitY']) * .82]
        floor_candidates.append(dict(anchor=index, source=upper_row['rgb']['sha256'],
                                     pixels=floor_material(anchor_tiles[5][128:]), band=band))
        evidence.append(dict(anchor=index,incisal=incisal,registrationOffset=offset,oralPartition=anchor['oralPartition'],
                             closedSeamChart=contour_audit, outerLipSupport=lip_support_audit,
                             nativeLabialPhotometricCrosschecks=labial_crosschecks,
                             finalExternalContours=final_external_contours))
        tiles.append(anchor_tiles)
        meta['anchors'].append(anchor)
    if separated:
        for anchor in meta['anchors']:
            anchor['oralPartition']=dict(splitY=donor['splitY'],lowerY=donor['lowerY'],cavityBand=donor['cavityBand'][:])
        for role,index in [('upper',5),('lower',8),('tissue',4)]:
            layer=calibration['oralDonor']['layers'][role];p=Path(layer['path'])
            if chart.sha(p)!=layer['sha256']: raise ValueError('Donor layer changed')
            with Image.open(p) as im:
                if im.mode!='RGBA' or im.size!=(256,128):raise ValueError('Separate oral band shape differs')
                tiles[0][index][128:]=np.asarray(im)
        from lower_registration import lower_registration
        registration=lower_registration(donor['lowerArch'])
        meta['mandibularPlane']=dict(kind='shared-native-mandible-v1',splitY=donor['lowerArch']['cutY']-.65/127,lowerY=registration['lowerY'],openingAttachmentY=registration['openingAttachmentY'])
        generated=calibration['oralDonor']['generatedRgbSha256']
        meta['anchors'][0]['nodes'][8]['mandibularSourceRgbSha256']=generated
        for index,anchor in enumerate(meta['anchors']):
            anchor['nodes'][4]['cavitySourceRgbSha256']=generated
            if index: tiles[index][4][128:]=tiles[0][4][128:].copy()
        evidence[0]['separateMaterial']=dict(donor=calibration['oralDonor']['record'],poseEnamelUsed=False)
    else:
        # Retain the separately photographed lower oral region of each anchor.
        # Only samples below its measured dark seam change; the upper arch and
        # vermilion keep their original image and incisal registration.
        for entry in calibration['lowerOralObservations']:
            index=entry['anchor'];row=entry['observation'];photo=checked_photo(row)
            anchor=meta['anchors'][index];ref=anchor['reference']
            _,frame,x,upper,lower,_=boundary.lip_material(photo,row,ref,frontal)
            seam=measure_seam(row);incisal=measure_incisal(row,seam)
            source_split=max(seam['sourceDarkSplitY'],max(p['sourceFrameLocal'][1] for p in incisal['points'])+1/incisal['sourceMouthWidth'])
            split=anchor['oralPartition']['splitY'];offset=split-source_split
            keep=abs(x)<.3;source_lower=float(np.interp(0,lower[keep,0],lower[keep,1]))
            if source_lower-source_split<.005:raise ValueError('No separated lower oral region')
            uv=local.copy();uv[:,:,1]-=offset;coords=chart.to_pixels(uv,frame)
            rgb=chart.remap(photo,coords)
            alpha=chart.remap(boundary.oral_mask(frame,x,upper,lower),coords)*(abs(local[:,:,0])<=.5)
            region=local[:,:,1]>split;tile=tiles[index][5]
            tile[128:,:,:3][region]=rgb[region]
            tile[128:,:,3][region]=np.rint(alpha[region]*255).astype(np.uint8)
            anchor['oralPartition']['lowerY']=source_lower+offset
            anchor['nodes'][5]['lowerOralSourceRgbSha256']=row['rgb']['sha256']
            evidence[index]['lowerOralRegistration'] = dict(
                sourceRgbSha256=row['rgb']['sha256'], sourceLowerY=source_lower,
                sourceSplitY=source_split, registrationOffset=offset,
                registeredLowerY=source_lower+offset)
        # Build the floor only after the independently observed lower oral region
        # has replaced the incomplete upper-arch photograph. Building it earlier
        # silently discarded that evidence (and could yield no tongue at runtime).
        for anchor, group in zip(meta['anchors'], tiles):
            part = anchor['oralPartition']
            part['cavityBand'] = [part['splitY'] + .005,
                                 part['splitY'] + (part['lowerY'] - part['splitY']) * .82]
            group[4][128:] = floor_material(group[5][128:])
            anchor['nodes'][4]['cavitySourceRgbSha256'] = anchor['nodes'][5].get(
                'lowerOralSourceRgbSha256', anchor['nodes'][5]['sourceRgbSha256'])
            floor_candidates.append(dict(anchor=anchor['index'],
                source=anchor['nodes'][4]['cavitySourceRgbSha256'],
                pixels=group[4][128:].copy(), band=part['cavityBand'][:]))
        donor, support = choose_tongue_source(floor_candidates)
        tiles[0][4][128:] = donor['pixels']
        meta['anchors'][0]['oralPartition']['cavityBand'] = donor['band'][:]
        meta['anchors'][0]['nodes'][4]['cavitySourceRgbSha256'] = donor['source']
        evidence[0]['tongueMaterial'] = dict(sourceRgbSha256=donor['source'],
            sourceAnchor=donor['anchor'], supportedPixels=support,
            candidates=[dict(sourceRgbSha256=c['source'], sourceAnchor=c['anchor'],
                             supportedPixels=tongue_support(c['pixels'], c['band'])) for c in floor_candidates])
        # One rigid lower arch, measured independently from the upper arch.
        row=calibration['mandibleObservation']
        photo=checked_photo(row)
        ref=meta['anchors'][0]['reference']
        _,frame,x,upper,lower,_=boundary.lip_material(photo,row,ref,ref)
        length=np.linalg.norm(frame[2:])
        incisal = calibration['mandibleIncisalY']
        cut_y=calibration['mandibleCutY']
        attachment=incisal+calibration['lowerVisibleHeight']
        source_lower=float(np.interp(0,lower[:,0],lower[:,1]))
        if not cut_y+.005<attachment<source_lower:raise ValueError('Lower arch attachment outside photographed crown')
        mask=chart.remap(boundary.oral_mask(frame,x,upper,lower),chart.to_pixels(local,frame))
        mask*=smooth(-.5/length,.5/length,local[:,:,1]-cut_y)*(1-smooth(.35,.43,abs(local[:,:,0])))
        tile=tiles[0][8]
        tile[128:,:,:3]=chart.remap(photo,chart.to_pixels(local,frame))
        tile[128:,:,3]=np.rint(np.clip(mask,0,1)*255).astype(np.uint8)
        rgb=tile[128:,:,:3].astype(float);luma=rgb@[.2126,.7152,.0722]
        enamel=smooth(70,120,luma)*(1-smooth(.20,.34,(rgb[:,:,0]-rgb[:,:,1])/(rgb[:,:,0]+1)))
        shade=1-.08*smooth(.21,.37,abs(local[:,:,0]))*enamel
        tile[128:,:,:3]=np.rint(rgb*shade[:,:,None]).astype(np.uint8)
        meta['anchors'][0]['nodes'][8]['mandibularSourceRgbSha256']=row['rgb']['sha256']
        # The measured base stays in photo coordinates. Invert V1's existing
        # recession/reveal when registering its rigid material attachment.
        from lower_registration import lower_registration
        arch = calibration['lowerArchEvidence']
        if arch['incisalY'] != incisal or arch['visibleHeight'] != calibration['lowerVisibleHeight']:
            raise ValueError('Lower crown evidence differs from material coordinates')
        registration = lower_registration(arch)
        evidence[0]['lowerCrownRegistration'] = dict(sourceRgbSha256=row['rgb']['sha256'], **registration)
        meta['mandibularPlane']=dict(kind='shared-native-mandible-v1',splitY=cut_y-.65/127,
                                    lowerY=registration['lowerY'],
                                    openingAttachmentY=registration['openingAttachmentY'])
    for anchor, group in zip(meta['anchors'],tiles):
        # Evidence retains the measured partition. Only exported texture support
        # is bounded; the shared mandibular attachment and all pixels stay exact.
        anchor['oralPartition'] = atlas_partition(
            anchor['oralPartition'], meta['oralOrigin'], meta['oralDepth'])
        for node,tile in zip(anchor['nodes'],group):
            dest=out/(node['id']+'.webp')
            Image.fromarray(tile).save(dest,format='WEBP',lossless=True,exact=True,method=6)
            node['tile']=dict(path=str(dest.resolve()),sha256=chart.sha(dest))
    (out/'metadata.json').write_text(json.dumps(meta,indent=2,allow_nan=False)+'\n')
    (out/'measurements.json').write_text(json.dumps(evidence,indent=2,allow_nan=False)+'\n')
    return meta
