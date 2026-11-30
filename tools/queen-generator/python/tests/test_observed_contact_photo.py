import sys,unittest,json,os,tempfile,hashlib
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from prepare_observed_contact_photo import forward_chart,prepare
from PIL import Image

class ContactPhotoTest(unittest.TestCase):
    def test_pixel_centres_and_shared_triangle_edge(self):
        ref=np.array([[0.,0.],[8.,0.],[8.,8.],[0.,8.]])
        triangles=np.array([[0,1,2],[0,2,3]])
        uv=forward_chart(ref,ref,triangles,8)
        yy,xx=np.mgrid[:8,:8]
        np.testing.assert_array_equal(uv,np.stack([xx,yy],axis=-1))
        target=ref@np.array([[.9,.1],[-.1,.9]])+np.array([2.,3.])
        out=forward_chart(ref,target,triangles,8)
        expected=(np.stack([xx,yy],axis=-1)+.5)@np.array([[.9,.1],[-.1,.9]])+np.array([2.,3.])-.5
        np.testing.assert_allclose(out,expected,atol=1e-6)
    def test_uncovered_chart_is_not_invented(self):
        ref=np.array([[0.,0.],[4.,0.],[0.,4.]])
        out=forward_chart(ref,ref,np.array([[0,1,2]]),8)
        self.assertTrue(np.isnan(out[7,7]).all())
    def test_degenerate_mesh_rejected(self):
        ref=np.array([[0.,0.],[1.,1.],[2.,2.]])
        with self.assertRaises(ValueError):forward_chart(ref,ref,np.array([[0,1,2]]),8)

    def test_native_exterior_guard_removes_background_confidence_without_repainting(self):
        with tempfile.TemporaryDirectory() as temporary:
            root=Path(temporary).resolve();old=os.environ.get('QUEEN_OFFLINE_STAGE_ROOT');os.environ['QUEEN_OFFLINE_STAGE_ROOT']=str(root)
            try:
                def record(file):
                    raw=file.read_bytes();return dict(path=str(file),sha256=hashlib.sha256(raw).hexdigest(),bytes=len(raw))
                def put(name,value):
                    p=root/name;p.write_text(json.dumps(value));return record(p)
                rgb=np.empty((64,64,3),np.uint8);rgb[:]=[120,80,40];Image.fromarray(rgb).save(root/'source.png')
                base=np.full((64,64,4),255,np.uint8);Image.fromarray(base).save(root/'base.png')
                labels=np.zeros((64,64),np.uint8);Image.fromarray(labels).save(root/'labels.png')
                for side in ['high','low']:
                    source_labels=np.full((64,64),17,np.uint8)
                    if side=='high':source_labels[:,32:]=0
                    else:source_labels[:,:32]=0
                    Image.fromarray(source_labels).save(root/'aligned.png')
                    source=record(root/'source.png')
                    spec=dict(kind='queen.observed-contact-photo-input.v1',projection=put('projection.json',dict(reference=[0,0,64,0,64,64,0,64],front=[0,0,64,0,64,64,0,64],indices=[0,1,2,0,2,3])),canthalComparison=put('comparison.json',dict(source=source,irisUsed=False,sourceAnatomyWarp=False,apparentAngleErrorsDegrees=dict(yaw=0,pitch=0),uniformDisplaySimilarity=[[1,0,0],[0,1,0]])),sourceNormalized=source,actualLabels=record(root/'labels.png'),baseRgba=record(root/'base.png'),sourceAlignedLabels=record(root/'aligned.png'),protectedSemanticClasses=[2,3,4,5,6,10,11,12,13],protectedFeatherPixels=16,regions=[dict(box=[0,0,64,64],feather=[8,8],outerHairGuard=dict(axis=0,side=side,coordinateSupport=[24,40]))])
                    input=put(side+'.json',spec);r=prepare(input['path'],root/side);x,y,w,h=r['crop'];rgba=np.fromfile(r['rgba']['path'],np.uint8).reshape(h,w,4);full=np.zeros((64,64,4),np.uint8);full[y:y+h,x:x+w]=rgba
                    inside,outside=(16,48)if side=='high'else(48,16)
                    np.testing.assert_array_equal(full[32,inside],[120,80,40,255]);np.testing.assert_array_equal(full[32,outside],[0,0,0,0]);self.assertIs(r['outputCoverageChanged'],False)
            finally:
                if old is None:os.environ.pop('QUEEN_OFFLINE_STAGE_ROOT',None)
                else:os.environ['QUEEN_OFFLINE_STAGE_ROOT']=old

if __name__=='__main__':unittest.main()
