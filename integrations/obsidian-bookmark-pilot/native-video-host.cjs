/* eslint-disable @typescript-eslint/no-require-imports */
// Video-only subprocess adapter. The browser cannot supply a binary path,
// process ID, window ID or capture scope. Only the local Obsidian consent
// handler constructs a selection for the exact approved renderer.
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFile,spawn}=require('node:child_process');
const {promisify}=require('node:util');
const exec=promisify(execFile);
const MAX_AU=4*1024*1024,MAX_HEADER=2048,MAX_WIRE_HEADER=65536;
const sameBounds=(a,b)=>a&&b&&['x','y','width','height'].every(k=>Number.isFinite(a[k])&&Number.isFinite(b[k])&&Math.abs(a[k]-b[k])<=1);
function checkedHelper(pluginRoot,expectedSha256=null){
  const base=fs.realpathSync(pluginRoot),folder=path.join(base,'native-video');
  if(fs.realpathSync(folder)!==folder)throw Error('NATIVE_VIDEO_HELPER_UNSAFE');
  const file=path.join(folder,'bookmark-pilot-native-video'),manifest=path.join(folder,'helper.json');
  for(const p of [file,manifest])if(fs.realpathSync(p)!==p||!fs.statSync(p).isFile())throw Error('NATIVE_VIDEO_HELPER_UNSAFE');
  if(fs.statSync(file).size>50*1024*1024||fs.statSync(manifest).size>8192)throw Error('NATIVE_VIDEO_HELPER_INVALID');
  const meta=JSON.parse(fs.readFileSync(manifest,'utf8'));
  const digest=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  if(meta.version!==1||meta.glass!=='v0.16.0'||!/^[a-f0-9]{64}$/.test(meta.sha256)||digest!==meta.sha256)throw Error('NATIVE_VIDEO_HELPER_UNVERIFIED');
  if(expectedSha256&&digest!==expectedSha256)throw Error('NATIVE_VIDEO_HELPER_UNVERIFIED');
  fs.accessSync(file,fs.constants.X_OK);
  return {file,sha256:digest};
}
async function selectApprovedWindow(document,pluginRoot){
  if(process.platform!=='darwin')throw Error('NATIVE_VIDEO_MACOS_REQUIRED');
  const {file:binary,sha256}=checkedHelper(pluginRoot);
  const win=document?.defaultView,remote=win?.electron?.remote;
  const browser=remote?.getCurrentWindow?.(),contents=remote?.getCurrentWebContents?.();
  if(!browser||!contents||browser.webContents?.id!==contents.id||!browser.isVisible?.()||browser.isMinimized?.())throw Error('NATIVE_VIDEO_WINDOW_UNVERIFIED');
  const pid=remote?.process?.pid;
  if(!Number.isSafeInteger(pid)||pid<=1)throw Error('NATIVE_VIDEO_OWNER_UNVERIFIED');
  const bounds=browser.getBounds(),content=browser.getContentBounds(),zoom=contents.getZoomFactor?.()??1;
  // This candidate has no crop guessing. If system titlebar/content bounds
  // differ, stop before the video or pointer mapping can select another area.
  if(!sameBounds(bounds,content)||!sameBounds(content,{x:content.x,y:content.y,width:win.innerWidth*zoom,height:win.innerHeight*zoom}))throw Error('NATIVE_VIDEO_GEOMETRY_UNVERIFIED');
  const {stdout}=await exec(binary,['--list-obsidian-windows',String(pid)],{timeout:10000,maxBuffer:65536,windowsHide:true});
  const list=JSON.parse(stdout).windows;
  if(!Array.isArray(list))throw Error('NATIVE_VIDEO_WINDOW_UNVERIFIED');
  const matched=list.filter(w=>w.pid===pid&&Number.isSafeInteger(w.id)&&w.id>0&&sameBounds(w,bounds));
  if(matched.length!==1)throw Error('NATIVE_VIDEO_WINDOW_AMBIGUOUS');
  const selected=matched[0];
  const geometry=()=>{
    try{
      if(document.defaultView!==win||win.closed||win.document!==document||!document.documentElement?.isConnected||
        remote.getCurrentWindow()?.id!==browser.id||browser.isDestroyed?.()||!browser.isVisible?.()||browser.isMinimized?.())return null;
      const curBounds=browser.getBounds(),curContent=browser.getContentBounds(),curZoom=contents.getZoomFactor?.()??1;
      if(!Number.isFinite(curZoom)||curZoom<=0||curZoom>4||curBounds.width<200||curBounds.height<150)return null;
      if(!sameBounds(curBounds,curContent)||
        Math.abs(win.innerWidth*curZoom-curContent.width)>2||Math.abs(win.innerHeight*curZoom-curContent.height)>2)return null;
      return {bounds:curBounds,content:curContent,zoom:curZoom};
    }catch{return null;}
  };
  const verify=()=>!!geometry();
  const verifyBinary=()=>{
    try{return checkedHelper(pluginRoot,sha256).file===binary;}
    catch{return false;}
  };
  if(!verify())throw Error('NATIVE_VIDEO_WINDOW_CHANGED');
  return {binary,sha256,windowId:selected.id,pid,bounds,geometry,verify,verifyBinary};
}
class HostPacketParser{
  constructor(){this.buf=Buffer.alloc(0);this.sequence=0;}
  push(chunk,emit){
    if(!Buffer.isBuffer(chunk)||chunk.length>MAX_AU+MAX_HEADER+8)throw Error('NATIVE_VIDEO_INVALID_CHUNK');
    this.buf=Buffer.concat([this.buf,chunk]);
    if(this.buf.length>2*(MAX_AU+MAX_HEADER+8))throw Error('NATIVE_VIDEO_BUFFER_LIMIT');
    while(this.buf.length>=8){
      const n=this.buf.readUInt32BE(0),m=this.buf.readUInt32BE(4);
      if(n<2||n>MAX_HEADER||m<5||m>MAX_AU)throw Error('NATIVE_VIDEO_INVALID_PACKET');
      const end=8+n+m;if(this.buf.length<end)return;
      const h=JSON.parse(this.buf.subarray(8,8+n).toString('utf8')),bytes=this.buf.subarray(8+n,end);
      this.buf=this.buf.subarray(end);
      if(h.version!==1||!Number.isSafeInteger(h.sequence)||h.sequence<=this.sequence||!Number.isSafeInteger(h.width)||h.width<2||h.width>3840||h.width%2||!Number.isSafeInteger(h.height)||h.height<2||h.height>2160||h.height%2||typeof h.keyframe!=='boolean'||!Number.isSafeInteger(h.timestampUs)||h.timestampUs<0||!Number.isSafeInteger(h.capturedAt)||h.capturedAt<=0||!Number.isSafeInteger(h.encodedAt)||bytes.readUInt32BE(0)!==1)throw Error('NATIVE_VIDEO_INVALID_METADATA');
      this.sequence=h.sequence;
      emit({header:h,bytes});
    }
  }
}
function wirePacket(header,bytes,native){
  const meta=Buffer.from(JSON.stringify({...header,native}));
  if(meta.length>MAX_WIRE_HEADER||bytes.length>MAX_AU)throw Error('NATIVE_VIDEO_METADATA_TOO_LARGE');
  const prefix=Buffer.alloc(8);prefix.writeUInt32BE(meta.length,0);prefix.writeUInt32BE(bytes.length,4);
  return Buffer.concat([prefix,meta,bytes]);
}
async function serveHardwareVideo(res,{selection,view,valid,lease,after=0,spawnImpl=spawn,now=()=>Date.now(),resizeDebounceMs=180,monitorMs=100}){
  // This is a single existing authenticated loopback response, not a new
  // service. Local approval remains bounded, and disconnect revokes it.
  if(!selection||!selection.verify()||!valid())throw Error('NATIVE_VIDEO_NOT_APPROVED');
  const maxDeadline=now()+600000;
  const currentGeometry=()=>typeof selection.geometry==='function'?selection.geometry():(selection.verify()?{bounds:selection.bounds,content:selection.bounds,zoom:1}:null);
  let activeGeometry=currentGeometry();
  if(!activeGeometry)throw Error('NATIVE_VIDEO_NOT_APPROVED');
  let stopped=false,cursor=after,geometryOK=true,respawning=false,blocked=false,lastBlockedAt=0,childAwaitingKey=true,generation=0;
  let seqBase=0,lastEmittedSeq=0,tsBase=0,lastEmittedTs=-1;
  let activeChild=null,monitor=null,resizeTimer=null,finishStream=()=>{};
  const permitted=()=>{
    if(stopped||res.destroyed||!valid()||!geometryOK)return false;
    const s=view.status(false);return s.active&&s.lease===lease&&s.transport==='h264-v1';
  };
  const stopChild=child=>{
    if(!child)return;
    try{child.stdin.end();}catch{/* own pipe already closed */}
    // This child only, not Obsidian or an OS capture service.
    const timer=setTimeout(()=>{if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM');},1200);timer.unref?.();
  };
  const close=()=>{
    if(stopped)return;stopped=true;clearInterval(monitor);clearTimeout(resizeTimer);
    stopChild(activeChild);activeChild=null;
    if(view.status(false).lease===lease)view.stop('Hardware video sharing stopped.',true,'hardware-video-ended');
    if(!res.destroyed&&!res.writableEnded)res.end();
    finishStream();
  };
  const spawnChild=()=>{
    const remaining=Math.ceil((maxDeadline-now())/1000);
    if(stopped||!permitted()||remaining<1||(typeof selection.verifyBinary==='function'&&!selection.verifyBinary())){close();return;}
    respawning=false;
    childAwaitingKey=true;
    const gen=++generation;
    const parser=new HostPacketParser();
    const child=spawnImpl(selection.binary,['--capture-window',String(selection.windowId),String(selection.pid),String(Math.min(600,remaining))],{stdio:['pipe','pipe','pipe'],windowsHide:true});
    activeChild=child;
    let lastSequence=0,awaitingKey=true;
    child.on('error',()=>{if(gen===generation)close();});
    child.stdin.on('error',()=>{if(gen===generation)close();});
    child.stdout.on('error',()=>{if(gen===generation)close();});
    // Consume diagnostics without sending local window titles/content to site.
    child.stderr.resume();
    child.stdout.on('data',chunk=>{
      if(stopped||gen!==generation)return;
      try{parser.push(chunk,({header,bytes})=>{
        if(stopped||gen!==generation)return;
        if(!permitted()){close();return;}
        // Never emit frames while a resize respawn or sensitive UI block is active,
        // or if pixels were captured before/during a recently cleared sensitive block.
        if(respawning||blocked||header.capturedAt<=lastBlockedAt+100){
          awaitingKey=true;childAwaitingKey=true;return;
        }
        if(lastSequence&&header.sequence!==lastSequence+1){awaitingKey=true;childAwaitingKey=true;}
        lastSequence=header.sequence;
        const age=now()-header.capturedAt;
        // Never accumulate old media, or deliver deltas after loss.
        if(age>500||age<-1000||res.writableLength>MAX_AU){awaitingKey=true;childAwaitingKey=true;return;}
        if(awaitingKey&&!header.keyframe)return;
        const mappedSequence=Math.max(lastEmittedSeq+1,seqBase+header.sequence);
        const mappedTimestamp=Math.max(lastEmittedTs+1,tsBase+header.timestampUs);
        const mapped={...header,sequence:mappedSequence,timestampUs:mappedTimestamp};
        let meta;
        try{meta=view.hardwareFrame(mapped,cursor);}
        catch(err){
          if(err?.message==='NATIVE_VIDEO_GEOMETRY_MISMATCH'){awaitingKey=true;childAwaitingKey=true;return;}
          if(err?.message==='NATIVE_VIDEO_SURFACE_BLOCKED'){
            blocked=true;lastBlockedAt=now();awaitingKey=true;childAwaitingKey=true;return;
          }
          close();return;
        }
        if(!permitted()||!meta||meta.lease!==lease){close();return;}
        if(header.keyframe){awaitingKey=false;childAwaitingKey=false;}
        const packet=wirePacket(mapped,bytes,meta);
        if(!permitted()){close();return;}
        lastEmittedSeq=mappedSequence;lastEmittedTs=mappedTimestamp;
        res.write(packet);cursor=meta.cursor;
      });}catch{if(gen===generation)close();}
    });
    child.once('close',()=>{if(gen===generation&&!respawning)close();});
    child.stdin.write('START\n');
  };
  res.on('close',close);res.on('error',close);
  try{
    if(!permitted())throw Error('NATIVE_VIDEO_NOT_APPROVED');
    res.writeHead(200,{'Content-Type':'application/x-bp-h264-stream','Cache-Control':'no-store, no-transform','X-Content-Type-Options':'nosniff','X-Accel-Buffering':'no'});
    res.flushHeaders?.();
    const done=new Promise(resolve=>{finishStream=resolve;});
    spawnChild();
    monitor=setInterval(()=>{
      const cur=currentGeometry();
      geometryOK=!!cur;
      if(!permitted()||now()>=maxDeadline){close();return;}
      const detail=view.status(true);
      if(!detail.active||detail.lease!==lease){close();return;}
      if(detail.reason?.startsWith('window-')){
        // Pause emission and heartbeat while a routine dialog, command prompt,
        // suggestion menu, or password input is visible; do not revoke the lease.
        blocked=true;lastBlockedAt=now();childAwaitingKey=true;
        return;
      }
      if(blocked){
        // Sensitive overlay cleared: respawn cleanly so the browser receives
        // an immediate post-block IDR keyframe rather than stale pixels.
        blocked=false;
        respawning=true;
        clearTimeout(resizeTimer);
        resizeTimer=setTimeout(()=>{
          if(stopped||!permitted()||blocked)return;
          const prev=activeChild;
          seqBase=lastEmittedSeq+1;
          tsBase=Math.max(0,lastEmittedTs+16667);
          spawnChild();
          stopChild(prev);
        },60);
        return;
      }
      const resized=Math.abs(cur.content.width-activeGeometry.content.width)>1||
        Math.abs(cur.content.height-activeGeometry.content.height)>1||
        Math.abs(cur.zoom-activeGeometry.zoom)>0.001;
      if(resized){
        activeGeometry=cur;
        respawning=true;
        childAwaitingKey=true;
        clearTimeout(resizeTimer);
        resizeTimer=setTimeout(()=>{
          if(stopped||!permitted()||blocked)return;
          const prev=activeChild;
          // Leave a sequence gap of 1 so WebCodecs resets cleanly for the new encoder.
          seqBase=lastEmittedSeq+1;
          tsBase=Math.max(0,lastEmittedTs+16667);
          spawnChild();
          stopChild(prev);
        },resizeDebounceMs);
      }else if(!respawning&&!childAwaitingKey&&activeChild&&activeChild.exitCode===null&&activeChild.signalCode===null){
        view.hardwareHeartbeat?.();
      }
    },monitorMs);
    await done;
  }finally{close();res.removeListener('close',close);res.removeListener('error',close);}
}
module.exports={sameBounds,checkedHelper,selectApprovedWindow,HostPacketParser,wirePacket,serveHardwareVideo};
