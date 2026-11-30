"""Pack observed feature pixels without resampling or a second lossy encoding."""
import hashlib,io,json,sys
from pathlib import Path
from PIL import Image

request=json.loads(Path(sys.argv[1]).read_text());rows=[]
for row in request['rows']:
    data=Path(row['source']).read_bytes()
    assert hashlib.sha256(data).hexdigest()==row['sourceSha256']
    with Image.open(io.BytesIO(data)) as source:
        image=source.convert('RGBA');assert list(image.size)==row['sourceSize']
        boxes=row['rectangles'];assert 1<=len(boxes)<=4
        patches=[]
        for box in boxes:
            assert len(box)==4 and all(type(v)is int for v in box)
            x0,y0,x1,y1=box;assert 0<=x0<x1<=image.width and 0<=y0<y1<=image.height
            patches.append(image.crop(box))
        layouts=[('vertical',max(p.width for p in patches),sum(p.height for p in patches)+4*(len(patches)-1)),
                 ('horizontal',sum(p.width for p in patches)+4*(len(patches)-1),max(p.height for p in patches))]
        layouts=[layout for layout in layouts if max(layout[1:])<=768]
        result=dict(key=row['key'],sourceSha256=row['sourceSha256'],originalBytes=len(data),selected='unchanged',bytes=len(data))
        if not layouts:
            raise ValueError('Required feature regions do not fit the native atlas')
        if layouts:
            direction,w,h=min(layouts,key=lambda l:(l[1]*l[2],l[0]))
            atlas=Image.new('RGBA',(w,h));regions=[];x=y=0
            for box,patch in zip(boxes,patches):
                atlas.paste(patch,(x,y));regions.append(dict(source=[x,y,patch.width,patch.height],destination=box[:2]))
                if direction=='vertical':y+=patch.height+4
                else:x+=patch.width+4
            encoded=io.BytesIO();atlas.save(encoded,format='WEBP',lossless=True,exact=True,method=6);packed=encoded.getvalue()
            decoded=Image.open(io.BytesIO(packed)).convert('RGBA');assert decoded.tobytes()==atlas.tobytes()
            for region,patch in zip(regions,patches):
                x,y,w,h=region['source'];assert decoded.crop((x,y,x+w,y+h)).tobytes()==patch.tobytes()
            # Required donors are regions, not a second complete portrait.
            # A smaller lossy full image is not a reason to retain it.
            with Path(row['output']).open('xb') as handle:handle.write(packed)
            result.update(selected='lossless-regions',bytes=len(packed),size=list(atlas.size),regions=regions,
                          encodedSha256=hashlib.sha256(packed).hexdigest(),regionPixelsExact=True)
            if row.get('master'):
                native = Path(row['sourceMaster']).read_bytes()
                with Image.open(io.BytesIO(native)) as master:
                    assert master.format == 'PNG' and master.size == image.size
                    atlas_master = Image.new('RGBA', atlas.size)
                    for box, region in zip(boxes, regions):
                        atlas_master.paste(master.crop(box), tuple(region['source'][:2]))
                path = Path(row['master'])
                with path.open('xb') as handle:
                    atlas_master.save(handle, format='PNG')
                result['master'] = dict(file=path.name, size=list(atlas_master.size),
                    sha256=hashlib.sha256(path.read_bytes()).hexdigest(), sourceSha256=hashlib.sha256(native).hexdigest())
        rows.append(result)
report=dict(schema='queen.runtime-feature-regions.v1',rows=rows,sourcePixelsResampled=False,selectionPolicy='required-feature-regions-v1',
            secondLossyEncoding=False,visualAccepted=False,savedBytes=sum(r['originalBytes']-r['bytes'] for r in rows))
with Path(request['report']).open('x') as handle:json.dump(report,handle,indent=2);handle.write('\n')
