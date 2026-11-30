import {validateBodyFoundation,encodeBodyMask,isBodyCut} from '../../../../packages/queen-client/src/body/body-foundation.mjs';
/** Add only the common neck, skin and numeric junction fields. Head chunks stay
 * at their original indexes, so all photographed head materials are unchanged. */
export function encodeBodyFoundation(input,add){
 const images={},alternate=input.images.alternateCut?['alternateCut','alternateSkinGuide']:[];
 for(const name of['neck','cut','skinGuide',...alternate,...(input.manifest.hair??[]).map(h=>h.image)]){const p=input.images[name];if(!p)throw Error('Missing foundation '+name);
  const mask=isBodyCut(name),bytes=mask?encodeBodyMask(p.pixels):p.bytes;images[name]={chunk:add(bytes,mask?5:7),rect:p.rect,encoding:mask?'premultiplied-rgba8-rle':'webp90'};
 }
 return validateBodyFoundation({...input.manifest,images});
}
