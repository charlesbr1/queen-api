/** Encoded recordings need byte ranges for browser seeking. Serve the original
 * bytes unchanged; no transcoding, frame insertion or timing rewrite occurs. */
export function sendRecording(req,res,bytes){
 const size=bytes.length;res.setHeader('Accept-Ranges','bytes');
 if(!req.headers.range){res.setHeader('Content-Length',size);return res.end(bytes);}
 const match=/^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
 let start,end;
 if(match&&(match[1]||match[2])){
  if(match[1]){start=Number(match[1]);end=match[2]?Number(match[2]):size-1;}
  else{const suffix=Number(match[2]);if(Number.isSafeInteger(suffix)&&suffix>0){start=Math.max(0,size-suffix);end=size-1;}}
 }
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||start>=size||end<start){res.statusCode=416;res.setHeader('Content-Range',`bytes */${size}`);res.setHeader('Content-Length',0);return res.end();}
 end=Math.min(end,size-1);res.statusCode=206;res.setHeader('Content-Range',`bytes ${start}-${end}/${size}`);res.setHeader('Content-Length',end-start+1);return res.end(bytes.subarray(start,end+1));
}
