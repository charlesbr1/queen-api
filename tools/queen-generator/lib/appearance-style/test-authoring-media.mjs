import test from 'node:test';
import assert from 'node:assert/strict';
import {describeAuthoringMedia} from './authoring-media.mjs';

test('inventory includes every media group and distinguishes atlas/virtual/native oral sizes',()=>{
 const doc={images:{portrait:1,expressions:[{image:2,size:[9,4],regions:[{source:[0,0,9,4],destination:[3,4]}]}],mouth:[{image:3,size:[256,128],regions:[{source:[0,0,256,128],destination:[0,0]}]}],hair:[4,5],face:[6,7],volume:[8,9],oral:[{image:10,size:[43,19]}]}};
 const decoded={manifest:{size:[768,768],mouthBank:{preparedMaterials:{observations:[{id:'observation',role:'support',texture:{bounds:[-1,0,1,1]}}]}}}};
 const rows=describeAuthoringMedia(doc,decoded);
 assert.equal(rows.length,10);
 const mouth=rows.find(r=>r.group==='mouth');assert.deepEqual(mouth.sourceSize,[256,128]);assert.deepEqual(mouth.virtualSize,[256,256]);
 const eyes=rows.find(r=>r.group==='expressions');assert.deepEqual(eyes.virtualSize,[768,768]);assert.deepEqual(eyes.regions[0].destination,[3,4]);
 const oral=rows.find(r=>r.group==='oral');assert.deepEqual(oral.virtualSize,[43,19]);assert.equal(oral.observation.id,'observation');
 assert.equal(rows.filter(r=>r.group==='hair').length,2);assert.equal(rows.filter(r=>r.group==='volume').length,2);
});
test('the attachment texture is inventoried as jewelry, outside the lip continuity check',()=>{
 const doc={images:{mouth:[{image:1,size:[256,128],regions:[{source:[0,0,256,128],destination:[0,0]}]}]}};
 const decoded={manifest:{size:[768,768],mouthBank:{labialAttachment:{textureId:0}}}};
 const rows=describeAuthoringMedia(doc,decoded);assert.equal(rows[0].role,'labial-attachment');
});
