/* eslint-disable @typescript-eslint/no-require-imports */
// Versioned binary frames over the already authenticated loopback connection.
// No unbounded image queue, no cloud relay, no audio, no credential in URL.
const MAX_HEADER=64*1024,MAX_JPEG=1000000;
function packet(value){
  const {bytes,image,...metadata}=value;
  const jpg=bytes?Buffer.from(bytes):typeof image==='string'&&image.startsWith('data:image/jpeg;base64,')?Buffer.from(image.slice(23),'base64'):null;
  if(!jpg||jpg.length<4||jpg.length>MAX_JPEG||jpg[0]!==255||jpg[1]!==216)throw Error('INVALID_NATIVE_JPEG');
  const header=Buffer.from(JSON.stringify(metadata),'utf8');
  if(header.length<2||header.length>MAX_HEADER)throw Error('INVALID_NATIVE_METADATA');
  const lengths=Buffer.alloc(8);lengths.writeUInt32BE(header.length,0);lengths.writeUInt32BE(jpg.length,4);
  return Buffer.concat([lengths,header,jpg]);
}
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function serveNativeStream(res,{view,valid,lease,after=0,fps=30}){
  const maxRate=Math.max(1,Math.min(30,fps));
  let closed=false,cursor=after,errorsAt=0;
  const onClose=()=>{closed=true;};
  res.on('close',onClose);res.on('error',onClose);
  res.writeHead(200,{'Content-Type':'application/x-bp-frame-stream','Cache-Control':'no-store, no-transform','X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'});
  res.flushHeaders?.();
  const deadline=Date.now()+10*60*1000;
  const permitted=()=>{if(closed||res.destroyed||Date.now()>=deadline||!valid())return false;const status=view.status(false);return status.active&&status.lease===lease;};
  try{
    while(permitted()){
      const started=Date.now();
      try{
        // Do not capture while a previous frame is backed up. A blocked
        // socket must not build an ever-growing queue of private frames.
        if(res.writableLength>MAX_JPEG){await sleep(25);continue;}
        const frame=await view.readFrame(cursor,true);
        if(!permitted()||frame.lease!==lease)break;
        const payload=packet({...frame,capturedAt:frame.capturedAt||started,captureMs:frame.captureMs??Math.max(0,Date.now()-started)});
        if(!permitted())break;
        res.write(payload);
        cursor=frame.cursor;
        errorsAt=0;
      }catch{
        if(!errorsAt)errorsAt=Date.now();
        if(Date.now()-errorsAt>18000)break;
        await sleep(50);
      }
      await sleep(Math.max(1,Math.ceil(1000/maxRate)-(Date.now()-started)));
    }
  }finally{
    res.removeListener('close',onClose);res.removeListener('error',onClose);
    if(!res.destroyed&&!res.writableEnded)res.end();
  }
}
module.exports={packet,serveNativeStream};
