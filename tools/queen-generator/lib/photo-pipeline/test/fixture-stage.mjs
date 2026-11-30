// CPU-only stand-ins. These files never import Python, MLX, torch or a model.
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {deflateSync} from 'node:zlib';
import {spawn} from 'node:child_process';
import {NODES} from '../lib/stages.mjs';
export const hash=b=>createHash('sha256').update(b).digest('hex');
function crc(bytes) {let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return (c^0xffffffff)>>>0;}
function chunk(kind,data) {const tag=Buffer.from(kind),head=Buffer.alloc(4),tail=Buffer.alloc(4);head.writeUInt32BE(data.length);tail.writeUInt32BE(crc(Buffer.concat([tag,data])));return Buffer.concat([head,tag,data,tail]);}
export function png(size,color=128,alpha=false) {
  const channels=alpha?4:3,ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(size,0);ihdr.writeUInt32BE(size,4);ihdr[8]=8;ihdr[9]=alpha?6:2;
  const raw=Buffer.alloc((size*channels+1)*size,color);
  for(let y=0;y<size;y++) {raw[y*(size*channels+1)]=0;if(alpha)for(let x=0;x<size;x++)raw[y*(size*channels+1)+1+x*4+3]=255;}
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
const json=(p,v)=>fs.writeFile(p,JSON.stringify(v));
const read=p=>fs.readFile(p,'utf8').then(JSON.parse);
const fileHash=p=>fs.readFile(p).then(hash);
export function flags(args) {const o={};for(let i=0;i<args.length;i++){const a=args[i];if(a.includes('=')){const j=a.indexOf('=');o[a.slice(2,j)]=a.slice(j+1);}else if(['--resume'].includes(a))o[a.slice(2)]=true;else o[a.slice(2)]=args[++i];}return o;}
export async function fixture(role,config={}) {
  const args=flags(process.argv.slice(2));
  if(role==='vision') {
    const regions={faceContour:17,leftEye:6,rightEye:6,leftPupil:1,rightPupil:1,leftEyebrow:6,rightEyebrow:6,nose:8,noseCrest:6,outerLips:14,innerLips:6,medianLine:10};
    await json(process.argv[3],{imageSize:[768,768],regions:Object.fromEntries(Object.entries(regions).map(([k,n])=>[k,Array.from({length:n},(_,i)=>[100+i,150+i])]))});return;
  }
  if(role==='prepare'&&config.hold) {
    await fs.mkdir(args.output);
    await json(path.join(args.output,'started.json'),{pid:process.pid});
    const grandchild=spawn(process.execPath,['-e',"process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"],{stdio:'ignore'});
    await json(path.join(args.output,'descendant.json'),{pid:grandchild.pid});
    // This process also ignores TERM; group cancellation must escalate.
    process.on('SIGTERM',()=>{});await new Promise(()=>{});return;
  }
  const out=args.output;
  if(role==='compile') {
    const bytes=Buffer.from('CPU TEST FIXTURE, NOT A QUEEN ARCHIVE');await fs.writeFile(out,bytes,{flag:'wx'});
    await json(out+'.receipt.json',{diagnostic:true,headOnly:true,visualAccepted:false,publicIntegration:false,fullExpressionsValidated:false,output:{file:out,sha256:hash(bytes),bytes:bytes.length},
      inputs:{observations:{sha256:await fileHash(args.observations)},fields:{sha256:await fileHash(args.fields)},fitReceipt:{sha256:await fileHash(args['fit-receipt'])}}});return;
  }
  if(!args.resume) await fs.mkdir(out);
  process.stdout.write('NEVER_PERSIST_THIS_TOKEN\n');process.stderr.write('NEVER_PERSIST_THIS_TOKEN\n');
  await json(path.join(out,'fixture-invocation.json'),{role,args,credentialInherited:!!process.env.QUEEN_TEST_SECRET,
    environment:Object.fromEntries(['CC','CXX','MACOSX_DEPLOYMENT_TARGET','MFLUX_MLX_CACHE_LIMIT_GB','NUMBA_CACHE_DIR','TMPDIR'].map(key=>[key,process.env[key]??null]))});
  if(role==='prepare'&&config.failFirst&&(await fs.readdir(path.dirname(path.dirname(out)))).length===1) throw Error('NEVER_PERSIST_THIS_TOKEN');
  if(role==='prepare') {
    await fs.writeFile(path.join(out,'neutral-guide-gray1024.png'),png(1024));
    await json(path.join(out,'receipt.json'),{headOnly:true,gatePass:true});return;
  }
  if(role==='flux') {
    const manifest=await read(args.manifest),recipe={fixture:true,helperSha256:await fileHash(process.argv[1])};let receipt={recipe,frames:[]};
    if(args.resume) {
      receipt=await read(path.join(out,'receipt.json'));
      if(JSON.stringify(receipt.recipe)!==JSON.stringify(recipe))throw Error('Bad cache recipe');
      for(const row of receipt.frames) {const guide=manifest.frames.find(f=>f.yaw===row.yaw&&f.pitch===row.pitch);
        if(!guide||guide.sha256!==row.guideSha256||await fileHash(path.join(out,`yaw${row.yaw}-pitch${row.pitch}.png`))!==row.sha256)throw Error('Cache mismatch');}
    }
    const pending=manifest.frames.filter(f=>!receipt.frames.some(r=>r.yaw===f.yaw&&r.pitch===f.pitch));
    for(const frame of pending) {
      if(await fileHash(frame.guide)!==frame.sha256)throw Error('Guide changed');
      const rgb=path.join(out,`yaw${frame.yaw}-pitch${frame.pitch}.png`),data=png(768,80+NODES.findIndex(p=>p[0]===frame.yaw&&p[1]===frame.pitch));
      await fs.writeFile(rgb,data,{flag:'wx'});receipt.frames.push({yaw:frame.yaw,pitch:frame.pitch,rgb,sha256:hash(data),guideSha256:frame.sha256});
    }
    receipt.status='complete';receipt.finishedUtc=new Date().toISOString();await json(path.join(out,'receipt.json'),receipt);
    await json(path.join(out,'fixture-pending.json'),{poses:pending.map(f=>[f.yaw,f.pitch]),count:pending.length});return;
  }
  if(role==='rawFlux') {
    const manifest=await read(args.manifest),frames=args.resume?(await read(path.join(out,'receipt.json'))).frames:[];
    const pending=manifest.frames.filter(f=>!frames.some(r=>r.pointId===f.pointId));
    const save=async status=>json(path.join(out,'receipt.json'),{schema:'queen.head.raw-photo-generation.v1',status,
      ...(status==='complete'?{finishedUtc:new Date().toISOString()}:{}),
      recipe:{fixture:true,inputMode:'original-photo-only',helperSha256:await fileHash(process.argv[1]),fixedHelperSha256:await fileHash(new URL(import.meta.url))},
      sourceSha256:manifest.source.sha256,manifestSha256:await fileHash(args.manifest),frames,
      rawPhotoOnly:true,posedGuideUsed:false,targetPackUsed:false,visualAccepted:false,requestedPoseIsMeasured:false});
    await json(path.join(out,'fixture-pending'+(args.resume?'-resume':'')+'.json'),{pointIds:pending.map(f=>f.pointId)});
    for(const frame of pending) {
      if(await fileHash(manifest.source.path)!==manifest.source.sha256)throw Error('Original changed');
      const rgb=path.join(out,'node'+frame.pointId+'.png'),data=png(768,80+frame.pointId);
      await fs.writeFile(rgb,data,{flag:'wx'});frames.push({...frame,rgb,sha256:hash(data),sourceSha256:manifest.source.sha256});
      await save('running');
      if(config.holdAfterFirst&&!args.resume) {
        const timer=setInterval(()=>{},1000);try {await new Promise(()=>{});} finally {clearInterval(timer);}
      }
    }
    if(config.wrongPrompt)frames[0].prompt='A different unrequested pose';
    await save('complete');return;
  }
  if(role==='matting') {
    const generation=await read(args.generation),rows=[];
    for(const frame of generation.frames) {
      const pointId=NODES.findIndex(p=>p[0]===frame.yaw&&p[1]===frame.pitch),file=pointId+'.alpha.png',data=png(768,0,true);
      await fs.writeFile(path.join(out,file),data,{flag:'wx'});rows.push({pointId,yaw:frame.yaw,pitch:frame.pitch,file,sha256:hash(data),bytes:data.length,sourceRgbSha256:frame.sha256});
    }
    await json(path.join(out,'receipt.json'),{status:'complete',rows,generationReceiptSha256:await fileHash(args.generation)});return;
  }
  if(role==='guides') {
    const frames=[];
    for(let i=0;i<17;i++) {const file=path.join(out,i+'.png'),data=png(1024,160+i);await fs.writeFile(file,data,{flag:'wx'});frames.push({pointId:i,yaw:NODES[i][0],pitch:NODES[i][1],guide:file,sha256:hash(data)});}
    const neutral=await read(args.neutral);
    await json(path.join(out,'receipt.json'),{status:'complete',sampling:'nodes',frames,sourceRgbSha256:neutral.rgb.sha256,sourceAlphaSha256:neutral.alpha.sha256,sourceLandmarksSha256:neutral.landmarks.sha256,
      templateResourceSha256:await fileHash(args['template-resources']),templateLandmarksSha256:await fileHash(args['template-landmarks'])});return;
  }
  if(role==='fit') {
    const bytes=Buffer.from('CPU FIELD FIXTURE');await fs.writeFile(path.join(out,'node-fields.bin'),bytes,{flag:'wx'});
    await json(path.join(out,'receipt.json'),{postQuantizationGeometryValid:true,targetPackUsed:false,imagePixelsModified:false,nodeFieldsSha256:hash(bytes),sourceSha256:await fileHash(args.observations)});return;
  }
  if(role==='media') {
    const rows=[];
    for(let i=0;i<17;i++) {const file=i+'.webp',data=Buffer.from('CPU MEDIA FIXTURE '+i);await fs.writeFile(path.join(out,file),data,{flag:'wx'});rows.push({textureId:i,file,webpSha256:hash(data),imageBytes:data.length,alphaMaxDelta:0});}
    await json(path.join(out,'receipt.json'),{status:'complete',anatomyEdited:false,alphaEdited:false,rows,observationsSha256:await fileHash(args.observations)});return;
  }
  throw Error('Unknown CPU fixture role');
}
