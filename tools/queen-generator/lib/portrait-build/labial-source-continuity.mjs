/** A photographed lip band may have transparent exterior margins, but not
 * unsupported vertical cuts between its supported columns. Never repair alpha
 * here: a failed source must be replayed/reviewed before archive generation. */
export function assertLabialSourceContinuity(pixels,label='lip atlas'){
 if(!(pixels instanceof Uint8Array)||pixels.length!==256*256*4)throw new RangeError('Expected 256px labial RGBA atlas');
 for(let band=0;band<2;band++){
  const supported=Array(256).fill(false);
  for(let y=band*64;y<(band+1)*64;y++)for(let x=0;x<256;x++)if(pixels[(y*256+x)*4+3]>0)supported[x]=true;
  const first=supported.indexOf(true),last=supported.lastIndexOf(true);
  if(first<0)throw new RangeError(`${label}: missing ${band?'lower':'upper'} photographed lip band`);
  const gaps=[];for(let x=first;x<=last;x++)if(!supported[x])gaps.push(x);
  if(gaps.length)throw new RangeError(`${label}: internal alpha gaps in ${band?'lower':'upper'} lip columns ${gaps.join(',')}; repair the native source before encoding`);
 }
 return true;
}
