import {test} from 'node:test';import assert from 'node:assert/strict';
import {lipTissueGain,lipTissuePhotoY} from '../src/head/stable-appearance/lip-tissue.mjs';
test('Tissue adjustment is absent at rest, closed contacts and narrow rounded vowels',()=>{
 for(const opening of [-.16,0,.1])for(const width of [-1,0,1])assert.equal(lipTissueGain(opening,width),0);
 for(const opening of [.2,.5,1])assert.equal(lipTissueGain(opening,-.6),0);
 for(let o=-.16;o<=1;o+=.01)for(let w=-1;w<=1;w+=.05){const gain=lipTissueGain(o,w);assert(gain>=0&&gain<=1);}
});
test('Inverse thickness map cannot move a tooth or fold the tissue on either lip',()=>{
 const live=[-.04,.14],outer=[-.13,.29],floor=-.4;
 for(const gain of [0,.2,.5,1]){
  const delta=[-.12*(live[0]-outer[0])*gain,-.16*(outer[1]-live[1]-.02)*gain];
  assert.equal(lipTissuePhotoY(outer[0]+delta[0],live,outer,delta,floor),outer[0]);
  assert.equal(lipTissuePhotoY(outer[1]+delta[1],live,outer,delta,floor),outer[1]);
  for(let y=live[0];y<=live[1];y+=.001)assert.equal(lipTissuePhotoY(y,live,outer,delta,floor),y);
  let last=lipTissuePhotoY(-.5,live,outer,delta,floor);
  for(let y=-.4999;y<=.9;y+=.0001){const now=lipTissuePhotoY(y,live,outer,delta,floor);assert(now>last);assert(Math.abs(now-last)<.0002);last=now;}
 }
 assert.equal(lipTissuePhotoY(-.2,live,[-.3,.29],[0,-.01],-.4),-.2);
});
