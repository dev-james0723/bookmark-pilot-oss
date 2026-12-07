'use client';
import { useCallback, useEffect, useRef, useState, type ClipboardEvent as ReactClipboardEvent, type CompositionEvent as ReactCompositionEvent, type FormEvent as ReactFormEvent, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from 'react';
import { nativeViewStatus,nativeViewFrame,nativeViewEvents,nativeViewInput,nativeViewStop,nativeViewSetControl,nativeViewStream,nativeViewH264Stream } from '../../../lib/obsidian-bridge-browser';
import { H264CanvasDecoder } from '../../../lib/obsidian-native-h264';
import { NativeInputQueue } from '../../../lib/obsidian-native-input-queue';
import type { NativeBinaryFrame } from '../../../lib/obsidian-frame-stream';
import { NativeGraphControls } from './native-graph-controls';
import { normalizedPoint, type NativeFrame, type NativePointer, type NativeSelection, type NativeViewStatus } from '../../../lib/obsidian-native-view-contract';

function captureBlockMessage(reason?:string){
  switch(reason){
    case 'window-dialog-visible':return 'Obsidian 有對話框未關閉。請喺原 App 完成或關閉對話框，分享會自動恢復。';
    case 'window-prompt-visible':return 'Obsidian 指令選單仍然開啟。請喺原 App 按 Esc 關閉；唔需要重新配對。';
    case 'window-suggestion-visible':return 'Obsidian 有搜尋建議選單開啟。請喺原 App 關閉選單，分享會自動恢復。';
    case 'window-password-visible':return '為保護密碼，分享已暫停。請喺原 App 完成敏感輸入。';
    case 'window-file-input-visible':return 'Obsidian 正等待檔案選擇。請喺原 App 完成或取消。';
    case 'window-embedded-content-visible':return 'Obsidian 有未能核實為原生 Graph 嘅嵌入內容。請切返一般筆記或 Graph；外部網頁仍會隔離。';
    case 'window-unavailable':case 'window-geometry-unavailable':return '請確認已授權嘅 Obsidian 視窗仍然開啟，並未最小化。';
    case 'graph-surface-obscured':return 'Obsidian 畫面被其他原生元件遮擋。請關閉原 App 入面嘅對話框或選單。';
    case 'graph-capture-blank':case 'graph-frame-stalled':return '原生擷取尚未提供有效像素。';
    default:return '';
  }
}

function contentRect(el:HTMLElement,frame:NativeFrame|null){
  const rect=el.getBoundingClientRect();
  if(rect.width<=0||rect.height<=0||!frame||frame.width<=0||frame.height<=0)return rect;
  const frameAspect=frame.width/frame.height,boxAspect=rect.width/rect.height;
  if(Math.abs(frameAspect-boxAspect)<=0.005)return rect;
  if(boxAspect>frameAspect){
    const width=rect.height*frameAspect,left=rect.left+(rect.width-width)/2;
    return {left,top:rect.top,width,height:rect.height};
  }
  const height=rect.width/frameAspect,top=rect.top+(rect.height-height)/2;
  return {left:rect.left,top,width:rect.width,height};
}

function eventModifiers(e:{shiftKey?:boolean;ctrlKey?:boolean;altKey?:boolean;metaKey?:boolean}):Array<'shift'|'control'|'alt'|'meta'>{
  const mods:Array<'shift'|'control'|'alt'|'meta'>=[];
  if(e.shiftKey)mods.push('shift');
  if(e.ctrlKey)mods.push('control');
  if(e.altKey)mods.push('alt');
  if(e.metaKey)mods.push('meta');
  return mods;
}
function pointerButton(button:number):'left'|'right'|'middle'|null{
  if(button===0)return 'left';
  if(button===1)return 'middle';
  if(button===2)return 'right';
  return null;
}
const BROWSER_RESERVED_CMD_KEYS=new Set(['r','t','w','n','l','q',',','h','m']);

export function NativeGraphViewport({connected,onSelection}:{connected:boolean;onSelection:(selection:NativeSelection)=>void}){
  const [mode,setMode]=useState<'idle'|'waiting'|'native'|'window'>('idle');
  const [frame,setFrame]=useState<NativeFrame|null>(null);
  const [streaming,setStreaming]=useState(false);
  const [metrics,setMetrics]=useState<{fps:number;lag:number;capture:number;presentation:boolean;hardware?:boolean}|null>(null);
  const displayCanvas=useRef<HTMLCanvasElement>(null);
  const imeInput=useRef<HTMLTextAreaElement>(null);
  const composing=useRef(false);
  const [keyboardFocused,setKeyboardFocused]=useState(false);
  const [dragging,setDragging]=useState(false);
  const streamAbort=useRef<AbortController|null>(null);
  const latestPacket=useRef<NativeBinaryFrame|null>(null);
  const painting=useRef(false);
  const signature=useRef('');
  const [status,setStatus]=useState('');
  const [busy,setBusy]=useState(false);
  const [controlMessage,setControlMessage]=useState('');
  const frameRef=useRef<NativeFrame|null>(null);
  const hardwareMode=useRef(false);
  const hardwareLive=useRef(false);
  const stream=useRef<MediaStream|null>(null);
  const video=useRef<HTMLVideoElement>(null);
  const active=useRef(false);
  const generation=useRef(0);
  const pending=useRef<'auto'|'manual'|null>(null);
  const suppressAuto=useRef(false);
  const preferredScope=useRef<'window'|'graph'>('window');
  const viewportRef=useRef<HTMLElement>(null);
  const pointer=useRef<number|null>(null);
  const gesture=useRef<{x:number;y:number;button:'left'|'right'|'middle';clickCount:number;modifiers:Array<'shift'|'control'|'alt'|'meta'>;started:boolean;dragging:boolean;lastX:number;lastY:number;lastModifiers:string}|null>(null);
  const viewImage=useRef<HTMLImageElement>(null);
  const queue=useRef(new NativeInputQueue(nativeViewInput));
  useEffect(()=>{queue.current.setPacing({intervalMs:()=>hardwareMode.current?1000/120:1000/60});},[]);
  const selected=useRef(onSelection);
  useEffect(()=>{selected.current=onSelection;},[onSelection]);
  const stopLocal=useCallback(()=>{
    generation.current++;
    pending.current=null;setBusy(false);setControlMessage('');
    active.current=false;hardwareMode.current=false;hardwareLive.current=false;pointer.current=null;gesture.current=null;setDragging(false);
    queue.current.reset();
    stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;
    streamAbort.current?.abort();streamAbort.current=null;latestPacket.current=null;painting.current=false;signature.current='';
    frameRef.current=null;setFrame(null);setStreaming(false);setMetrics(null);setMode('idle');
  },[]);
  useEffect(()=>()=>{generation.current++;pending.current=null;active.current=false;hardwareMode.current=false;hardwareLive.current=false;queue.current.reset();stream.current?.getTracks().forEach(t=>t.stop());stream.current=null;streamAbort.current?.abort();latestPacket.current=null;},[]);
  useEffect(()=>{if(!connected&&(mode==='native'||mode==='waiting')){void Promise.resolve().then(()=>{stopLocal();setStatus('本機配對已中斷。');});}},[connected,mode,stopLocal]);
  useEffect(()=>{
    if(mode==='window'&&video.current&&stream.current)video.current.srcObject=stream.current;
  },[mode]);
  function shareMessage(state:NativeViewStatus){
    if(state.reason==='share-expired')return '上次分享已過期。請重新批准 Obsidian App 分享。';
    if(state.reason==='select-one-graph'||state.reason==='graph-canvas-unavailable'||state.reason==='graph-changed')return '請喺 Obsidian 保留一個可見嘅 Graph View，然後重新批准分享。';
    if(state.reason==='window-unavailable'||state.reason==='window-closed')return '請保留要分享嘅 Obsidian App 視窗，再批准分享。';
    if(state.reason==='capture-start-failed'||state.reason==='capture-ended')return 'Obsidian 原生擷取未成功。請確認 Graph View 仍然開啟，再重新批准。';
    return '等待 Obsidian 批准分享。請點擊下方授權按鈕；批准後會自動接駁，無需再次點擊連接。';
  }
  async function startNative(waitForApproval=true,expectedScope?:'graph'|'window',expectedTransport?:'h264-v1'){
    if(!connected||active.current||stream.current||pending.current==='manual'||(!waitForApproval&&(pending.current||suppressAuto.current)))return;
    if(waitForApproval)suppressAuto.current=false;
    const attempt=++generation.current;
    pending.current=waitForApproval?'manual':'auto';
    if(waitForApproval){setBusy(true);setMode('waiting');setStatus('正在確認本機原生 Graph…');}
    const isCurrent=()=>attempt===generation.current;
    try{
      let state=await nativeViewStatus();
      if(!isCurrent())return;
      if(!state.available){
        if(waitForApproval){setMode('idle');setStatus('目前 Bridge 版本未支援原生畫面。請更新至 v0.3.0；亦可先分享原生視窗觀看。');}
        return;
      }
      const ready=(s:NativeViewStatus)=>s.active&&(!expectedTransport||s.transport===expectedTransport)&&(!expectedScope||s.scope===expectedScope||expectedScope==='graph'&&!s.scope);
      if(!ready(state)&&!waitForApproval)return;
      const deadline=Date.now()+180000;
      while(!ready(state)&&Date.now()<deadline){
        if(!isCurrent())return;
        setStatus(expectedScope==='window'?'等待你喺 Obsidian 批准完整視窗分享…':shareMessage(state));
        await new Promise(resolve=>window.setTimeout(resolve,1400));
        if(!isCurrent())return;
        state=await nativeViewStatus();
      }
      if(!isCurrent())return;
      if(!ready(state)){
        setMode('idle');setStatus('等候授權已逾時。請重新按連接原生 Graph。');return;
      }
      active.current=true;setMode('native');setStatus('分享已批准，正在接收第一幀…');
      let lease=state.lease||'',cursor=0,errors=0;
      const started=await nativeViewEvents(0);
      if(!isCurrent())return;
      cursor=started.lease===lease?started.cursor:0;
      if(state.transport==='h264-v1'){
        if(typeof VideoDecoder==='undefined'){stopLocal();setStatus('此瀏覽器不支援 WebCodecs；請用原有分享模式。');return;}
        hardwareMode.current=true;hardwareLive.current=false;
        setStreaming(true);
        const controller=new AbortController();streamAbort.current=controller;
        let rendered=0,statsAt=performance.now(),lags:number[]=[];
        const startedAt=Date.now();
        let lastPaint=0,checking=false;
        const watchdog=window.setInterval(()=>{
          if(!isCurrent()||controller.signal.aborted||checking)return;
          if(!lastPaint&&Date.now()-startedAt>18000){
            stopLocal();setStatus('硬件影片未能在限時內送達第一幀；分享已停止，請核對本機視窗及 helper。');return;
          }
          if(lastPaint&&hardwareLive.current&&Date.now()-lastPaint<1500)return;
          checking=true;
          void Promise.all([nativeViewStatus(),nativeViewEvents(cursor).catch(()=>null)]).then(([detail,events])=>{
            if(!isCurrent()||controller.signal.aborted)return;
            if(!detail.active||detail.lease!==lease){stopLocal();setStatus('硬件影片分享已停止。');return;}
            if(events&&events.lease===lease){
              for(const event of events.selections)if(event.seq>cursor)selected.current(event);
              cursor=Math.max(cursor,events.cursor);
            }
            if(detail.reason){
              hardwareLive.current=false;
              setStatus(captureBlockMessage(detail.reason)||'硬件影片暫未更新；操作會等候新畫面。');
            }else if(!lastPaint){
              setStatus('分享已批准，正在接收第一幀…');
            }else if(!hardwareLive.current){
              setStatus('正在同步最新硬件畫面；同步完成前暫停互動。');
            }else if(detail.phase==='live'){
              // ScreenCaptureKit is damage-driven: a static Obsidian window
              // does not emit redundant frames while healthy and interactive.
              setStatus(prev=>prev?'':prev);
            }
          }).catch(()=>{if(isCurrent()&&!controller.signal.aborted){hardwareLive.current=false;setStatus('未能讀取本機硬件影片狀態。');}})
            .finally(()=>{checking=false;});
        },1000);
        const onVis=()=>{if(document.visibilityState!=='visible')hardwareLive.current=false;};
        document.addEventListener('visibilitychange',onVis);
        controller.signal.addEventListener('abort',()=>{window.clearInterval(watchdog);document.removeEventListener('visibilitychange',onVis);},{once:true});
        const attach=async()=>{
          let player:H264CanvasDecoder|undefined;
          try{
            for(let i=0;i<100&&!displayCanvas.current;i++){
              if(!isCurrent()||controller.signal.aborted)return;
              await new Promise<void>(r=>window.setTimeout(r,16));
            }
            if(!displayCanvas.current||!isCurrent()||controller.signal.aborted)return;
            player=new H264CanvasDecoder(displayCanvas.current,error=>{if(isCurrent()){hardwareLive.current=false;setStatus('H.264 解碼暫未完成：'+error);}},header=>{
              if(!isCurrent()||controller.signal.aborted)return;
              const meta=header.native as NativeFrame;
              if(!meta||meta.lease!==lease)return;
              frameRef.current=meta;hardwareLive.current=true;lastPaint=Date.now();rendered++;
              lags.push(Math.max(0,Date.now()-header.capturedAt));
              const sig=JSON.stringify([meta.width,meta.height,meta.controls||[]]);
              if(signature.current!==sig){signature.current=sig;setFrame(meta);}
              const elapsed=performance.now()-statsAt;
              if(elapsed>=1000){
                const sorted=lags.sort((a,b)=>a-b);
                setMetrics({fps:Math.round(rendered*1000/elapsed),lag:sorted[Math.max(0,Math.ceil(sorted.length*.95)-1)]||0,capture:Math.max(0,header.encodedAt-header.capturedAt),presentation:false,hardware:true});
                rendered=0;lags=[];statsAt=performance.now();
              }
              setStatus(prev=>prev?'':prev);
            },()=>{
              if(isCurrent()&&!controller.signal.aborted)hardwareLive.current=false;
            });
            const activeDecoder=player;
            controller.signal.addEventListener('abort',()=>activeDecoder.close(),{once:true});
            await nativeViewH264Stream(cursor,controller.signal,async(packet,meta,decode)=>{
              if(!isCurrent()||controller.signal.aborted||meta.lease!==lease)throw Error('native-video-lease-changed');
              for(const event of meta.selections)if(event.seq>cursor)selected.current(event);
              cursor=Math.max(cursor,meta.cursor);
              if(decode)await activeDecoder.push(packet);
            });
            if(isCurrent()&&!controller.signal.aborted){stopLocal();setStatus('硬件視窗分享已結束。重新分享需要原 App 確認。');}
          }catch{
            if(isCurrent()&&!controller.signal.aborted){stopLocal();setStatus('硬件影片接駁失敗；請核對本機 helper、視窗尺寸及分享授權。');}
          }finally{window.clearInterval(watchdog);document.removeEventListener('visibilitychange',onVis);player?.close();}
        };
        void attach();
        return;
      }
      if(state.transport==='binary-v1'){
        setStreaming(true);
        // Decode at most one image at a time; newer packets overwrite the
        // pending slot. Do not rerender the React component for every pixel.
        const controller=new AbortController();streamAbort.current=controller;
        let rendered=0,statsAt=performance.now(),lags:number[]=[];
        let lastPaint=Date.now();
        let checking=false;
        const watchdog=window.setInterval(()=>{
          if(!isCurrent()||controller.signal.aborted||Date.now()-lastPaint<=1500||checking)return;
          checking=true;
          void nativeViewStatus().then(detail=>{
            if(!isCurrent()||controller.signal.aborted||Date.now()-lastPaint<=1500)return;
            if(!detail.active||detail.lease!==lease){stopLocal();setStatus('原生分享已停止。請重新批准完整 App 分享。');return;}
            setStatus(captureBlockMessage(detail.reason)||'暫停更新：原生畫面暫未送達。操作會等候新畫面。');
          }).catch(()=>{
            if(isCurrent()&&!controller.signal.aborted&&Date.now()-lastPaint>1500)setStatus('暫時未能讀取本機串流狀態。');
          }).finally(()=>{checking=false;});
        },2000);
        controller.signal.addEventListener('abort',()=>window.clearInterval(watchdog),{once:true});
        const paint=async()=>{
          if(painting.current)return;
          painting.current=true;
          try{
            while(latestPacket.current&&isCurrent()&&!controller.signal.aborted){
              const packet=latestPacket.current;latestPacket.current=null;
              // Keep the newest live packet, not a delayed queue.
              if(packet.frame.capturedAt&&Date.now()-packet.frame.capturedAt>900)continue;
              if(!displayCanvas.current){
                latestPacket.current=packet;
                await new Promise<void>(r=>window.setTimeout(r,16));
                continue;
              }
              let bitmap:ImageBitmap|undefined;
              try{
                bitmap=await createImageBitmap(new Blob([packet.bytes.slice().buffer as ArrayBuffer],{type:'image/jpeg'}));
                if(!isCurrent()||controller.signal.aborted||!displayCanvas.current)continue;
                const surface=displayCanvas.current;
                if(!bitmap.width||!bitmap.height||bitmap.width>2880||bitmap.height>2000||Math.abs(bitmap.width/bitmap.height-packet.frame.width/packet.frame.height)>.04)throw Error('native-frame-size');
                if(surface.width!==packet.frame.width||surface.height!==packet.frame.height){surface.width=packet.frame.width;surface.height=packet.frame.height;}
                const context=surface.getContext('2d',{alpha:false});
                if(!context)throw Error('native-display-unavailable');
                context.drawImage(bitmap,0,0,surface.width,surface.height);
                frameRef.current=packet.frame;
                lastPaint=Date.now();rendered++;
                if(packet.frame.capturedAt)lags.push(Math.max(0,Date.now()-packet.frame.capturedAt));
                const sig=JSON.stringify([packet.frame.scope,packet.frame.method,packet.frame.width,packet.frame.height,packet.frame.controls||[]]);
                if(signature.current!==sig){signature.current=sig;setFrame(packet.frame);}
                const elapsed=performance.now()-statsAt;
                if(elapsed>=1000){
                  const sorted=lags.sort((a,b)=>a-b),lag=sorted[Math.max(0,Math.ceil(sorted.length*.95)-1)]||0;
                  setMetrics({fps:Math.round(rendered*1000/elapsed),lag:Math.round(lag),capture:Math.round(packet.frame.captureMs||0),presentation:!!packet.frame.presentation});
                  rendered=0;statsAt=performance.now();lags=[];
                }
                setStatus('');
              }catch{if(isCurrent())setStatus('收到原生畫面，但瀏覽器解碼未成功；正在重試。');}
              finally{bitmap?.close();}
            }
          }finally{if(isCurrent())painting.current=false;}
        };
        const receive=(packet:NativeBinaryFrame)=>{
          if(!isCurrent()||controller.signal.aborted||packet.frame.lease!==lease)return;
          for(const event of packet.frame.selections)if(event.seq>cursor)selected.current(event);
          cursor=Math.max(cursor,packet.frame.cursor);
          latestPacket.current=packet;
          void paint();
        };
        const run=async()=>{
          let retries=0;
          while(isCurrent()&&!controller.signal.aborted){
            try{
              await nativeViewStream(cursor,controller.signal,receive);
              if(!isCurrent()||controller.signal.aborted)return;
              const events=await nativeViewEvents(cursor);
              if(events.lease===lease){for(const event of events.selections)if(event.seq>cursor)selected.current(event);cursor=Math.max(cursor,events.cursor);}
              const state=await nativeViewStatus();
              if(!state.active||state.lease!==lease){stopLocal();setStatus('原生分享已停止或更換視窗。');return;}
              const blocked=captureBlockMessage(state.reason);
              if(blocked&&state.reason!=='graph-frame-stalled'&&state.reason!=='graph-capture-blank'){
                // Existing local consent remains bounded by the Bridge lease.
                // Don't exhaust transport retries while the owner closes a
                // real dialog; the browser is not allowed to dismiss it.
                setStatus(blocked);retries=0;
                await new Promise(r=>window.setTimeout(r,800));
                continue;
              }
              if(!frameRef.current&&++retries>=2)throw Error('native-first-frame-unavailable');
              if(frameRef.current)retries=0;
            }catch{
              if(!isCurrent()||controller.signal.aborted)return;
              if(++retries>=3){stopLocal();setStatus('連續畫面傳輸中斷。請確認 Obsidian 視窗未被敏感對話框遮住，再重新連接。');return;}
            }
            await new Promise(r=>window.setTimeout(r,250));
          }
        };
        void run();
        return;
      }
      let firstFrameDeadline=Date.now()+25000;
      const poll=async()=>{
        if(!active.current||!isCurrent())return;
        try{
          const events=await nativeViewEvents(cursor);
          if(!active.current||!isCurrent())return;
          if(events.lease!==lease){
            if(events.lease){lease=events.lease;cursor=events.cursor;firstFrameDeadline=Date.now()+25000;}
            else{stopLocal();setStatus('原生 Graph 分享已停止。');return;}
          }else{
            for(const event of events.selections)if(event.seq>cursor)selected.current(event);
            cursor=events.cursor;
          }
          if(!events.active){stopLocal();setStatus('原生 Graph 已關閉或分享已失效。請重新分享。');return;}
          const next=await nativeViewFrame(cursor);
          if(!active.current||!isCurrent())return;
          if(next.lease!==lease)throw new Error('native-lease-changed');
          frameRef.current=next;setFrame(next);errors=0;setStatus('');
        }catch{
          if(!isCurrent())return;
          errors++;
          if(!frameRef.current&&Date.now()<firstFrameDeadline){
            setStatus('Obsidian 已批准分享，正在等待有效畫面…');
            if(errors%5===0){
              try{
                const detail=await nativeViewStatus();
                if(isCurrent()&&detail.reason==='graph-surface-obscured')setStatus('原生 Graph 暫時被 Obsidian 內其他視窗或設定對話框遮住；關閉該對話框後自動重試。');
                else if(isCurrent()&&detail.reason==='graph-capture-blank')setStatus('原生合成畫面仍未輸出有效像素，正在重試。');
              }catch{/* preserve the current diagnostic */}
            }
          }else if(errors>=8){
            let detail='';
            try{const result=await nativeViewStatus();if(result.reason)detail='（'+result.reason+'）';}catch{/* connection error */}
            if(!isCurrent())return;
            stopLocal();setStatus('原生 Graph 擷取失敗，互動尚未可用'+detail+'。請保留原本 Graph View；觀看模式唔等於互動。');return;
          }
        }
        if(active.current&&isCurrent())window.setTimeout(()=>void poll(),frameRef.current?120:450);
      };
      void poll();
    }catch{
      if(isCurrent()){
        stopLocal();setStatus('未能連接原生 Graph；請確認 Bridge 已配對及本機網絡權限。');
      }
    }finally{if(isCurrent()){pending.current=null;setBusy(false);}}
  }
  const checkNative=useRef(startNative);
  useEffect(()=>{checkNative.current=startNative;});
  useEffect(()=>{
    if(!connected)return;
    function resume(){if(document.visibilityState==='visible')void checkNative.current(false,preferredScope.current);}
    resume();
    window.addEventListener('focus',resume);
    document.addEventListener('visibilitychange',resume);
    return()=>{window.removeEventListener('focus',resume);document.removeEventListener('visibilitychange',resume);};
  },[connected]);
  async function startWindow(){
    if(active.current||stream.current||(busy&&!pending.current))return;
    suppressAuto.current=true;
    if(pending.current)stopLocal();
    if(!navigator.mediaDevices?.getDisplayMedia){setStatus('呢個瀏覽器未支援原生視窗分享。請使用支援 Screen Capture 嘅桌面瀏覽器。');return;}
    setBusy(true);setStatus('');
    try{
      const options:DisplayMediaStreamOptions & {monitorTypeSurfaces?:string;selfBrowserSurface?:string;surfaceSwitching?:string}={
        video:{displaySurface:'window',frameRate:{ideal:20,max:30}} as MediaTrackConstraints,audio:false,
        monitorTypeSurfaces:'exclude',selfBrowserSurface:'exclude',surfaceSwitching:'exclude'};
      const source=await navigator.mediaDevices.getDisplayMedia(options);
      const track=source.getVideoTracks()[0];
      if(!track||track.getSettings().displaySurface!=='window'){source.getTracks().forEach(t=>t.stop());setStatus('請選擇獨立 Obsidian Graph 視窗，唔好分享整個螢幕或瀏覽器分頁。');return;}
      stopLocal();stream.current=source;setMode('window');
      track.addEventListener('ended',()=>{if(stream.current===source){stopLocal();setStatus('原生視窗分享已停止。');}},{once:true});
    }catch{setStatus('視窗分享未開始，請選擇 Obsidian Graph 視窗並允許擷取。');}
    finally{setBusy(false);}
  }
  async function stop(){
    const native=mode==='native';
    suppressAuto.current=true;
    stopLocal();if(native)try{await nativeViewStop();}catch{setStatus('本機畫面已清除；請喺 Obsidian 停止分享。');}
  }
  async function setControl(id:string,value:string){
    const current=frameRef.current;if(!current||!active.current)return;
    try{await nativeViewSetControl({lease:current.lease,frame:current.frame,id,value});setControlMessage('已將設定傳送至原生 Graph；以下畫面會反映實際結果。');}
    catch{setControlMessage('原生設定已變更或未接受操作；請重新操作。');}
  }
  function send(
    kind:NativePointer['kind'],
    el:HTMLElement,
    x:number,
    y:number,
    extra?:{deltaX?:number;deltaY?:number;button?:'left'|'right'|'middle';clickCount?:number;modifiers?:Array<'shift'|'control'|'alt'|'meta'>},
    allowOutside=false
  ){
    const current=frameRef.current;
    if(!current||!active.current)return;
    if(hardwareMode.current?!hardwareLive.current:(current.capturedAt&&Date.now()-current.capturedAt>1000))return;
    const rect=contentRect(el,current);
    if(!allowOutside&&(x<rect.left||x>rect.left+rect.width||y<rect.top||y>rect.top+rect.height))return;
    const p=normalizedPoint(rect,x,y);
    if(!p)return;
    const attempt=generation.current;
    const payload:NativePointer={
      lease:current.lease,frame:current.frame,kind,...p,
      ...(extra?.deltaX?{deltaX:extra.deltaX}:{}),
      ...(extra?.deltaY!==undefined?{deltaY:extra.deltaY}:{}),
      ...(extra?.button&&extra.button!=='left'?{button:extra.button}:{}),
      ...(extra?.clickCount&&extra.clickCount>1?{clickCount:extra.clickCount}:{}),
      ...(extra?.modifiers&&extra.modifiers.length?{modifiers:extra.modifiers}:{})
    };
    queue.current.enqueue(payload,{
      target:JSON.stringify([attempt,pointer.current,el.tagName,rect.left,rect.top,rect.width,rect.height,current.width,current.height]),
      valid:()=>active.current&&attempt===generation.current&&frameRef.current?.lease===current.lease&&
        (kind==='up'||kind==='cancel'||(hardwareMode.current?hardwareLive.current:!(current.capturedAt&&Date.now()-current.capturedAt>1000))),
      onError:()=>{if(kind!=='move')setStatus('原生操作暫未接受；請確認 Obsidian 視窗未有設定對話框開啟。');}
    });
  }
  function sendKeyboard(payload:Pick<NativePointer,'kind'|'key'|'text'|'modifiers'>){
    const current=frameRef.current;
    if(!current||!active.current||current.scope!=='window')return;
    if(hardwareMode.current?!hardwareLive.current:(current.capturedAt&&Date.now()-current.capturedAt>1000))return;
    const attempt=generation.current;
    const full:NativePointer={lease:current.lease,frame:current.frame,...payload};
    queue.current.enqueue(full,{
      target:'keyboard',
      valid:()=>active.current&&attempt===generation.current&&frameRef.current?.lease===current.lease&&
        (hardwareMode.current?hardwareLive.current:!(current.capturedAt&&Date.now()-current.capturedAt>1000))
    });
  }
  function down(e:ReactPointerEvent<HTMLImageElement|HTMLCanvasElement>){
    const btn=pointerButton(e.button);
    if(!btn||pointer.current!==null||!frameRef.current)return;
    const rect=contentRect(e.currentTarget,frameRef.current);
    if(e.clientX<rect.left||e.clientX>rect.left+rect.width||e.clientY<rect.top||e.clientY>rect.top+rect.height)return;
    e.preventDefault();setDragging(false);
    if(frameRef.current.scope==='window')imeInput.current?.focus({preventScroll:true});
    const modifiers=eventModifiers(e),clickCount=Math.min(3,Math.max(1,e.detail||1));
    pointer.current=e.pointerId;e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current={x:e.clientX,y:e.clientY,button:btn,clickCount,modifiers,started:!streaming,dragging:false,lastX:e.clientX,lastY:e.clientY,lastModifiers:modifiers.join(',')};
    if(!streaming)send('down',e.currentTarget,e.clientX,e.clientY,{button:btn,clickCount,modifiers});
  }
  function move(e:ReactPointerEvent<HTMLImageElement|HTMLCanvasElement>){
    if(pointer.current!==null&&pointer.current!==e.pointerId)return;
    const dragging=pointer.current!==null;
    const modifiers=eventModifiers(e);
    const g=gesture.current;
    if(g&&!g.dragging&&g.button==='left'&&Math.hypot(e.clientX-g.x,e.clientY-g.y)>5){g.dragging=true;setDragging(true);}
    if(g&&!g.started){
      if(Math.hypot(e.clientX-g.x,e.clientY-g.y)<=5)return;
      g.started=true;
      send('down',e.currentTarget,g.x,g.y,{button:g.button,clickCount:g.clickCount,modifiers:g.modifiers},true);
    }
    // The ordered queue retains the latest sample and applies a shared
    // continuous-input budget. A fixed timestamp cutoff loses trailing moves.
    send('move',e.currentTarget,e.clientX,e.clientY,{modifiers},dragging);
    if(g){g.lastX=e.clientX;g.lastY=e.clientY;g.lastModifiers=modifiers.join(',');}
  }
  function release(e:ReactPointerEvent<HTMLImageElement|HTMLCanvasElement>,kind:'up'|'cancel'){
    if(pointer.current!==e.pointerId)return;setDragging(false);
    const g=gesture.current;gesture.current=null;
    const modifiers=eventModifiers(e);
    if(g?.started){
      // Native drag handlers often update only on move. Keep the final point
      // before up, in the same gesture context so it replaces a pending move.
      // Cancellation releases the gesture without inventing another movement.
      if(kind==='up'&&(g.lastX!==e.clientX||g.lastY!==e.clientY||g.lastModifiers!==modifiers.join(',')))
        send('move',e.currentTarget,e.clientX,e.clientY,{modifiers},true);
      send(kind,e.currentTarget,e.clientX,e.clientY,{button:g.button,modifiers},true);
    }else if(kind==='up'&&g)send('tap',e.currentTarget,e.clientX,e.clientY,{button:g.button,clickCount:g.clickCount,modifiers:g.modifiers});
    pointer.current=null;
    if(e.currentTarget.hasPointerCapture(e.pointerId))e.currentTarget.releasePointerCapture(e.pointerId);
  }
  function handleKeyDown(e:ReactKeyboardEvent<HTMLTextAreaElement>){
    if(composing.current||e.nativeEvent.isComposing||e.keyCode===229)return;
    if(['Shift','Control','Alt','Meta','CapsLock'].includes(e.key))return;
    const hasCmd=e.metaKey||e.ctrlKey;
    const lower=e.key.toLowerCase();
    if(hasCmd&&BROWSER_RESERVED_CMD_KEYS.has(lower))return;
    if(hasCmd&&lower==='v')return; // Let onPaste deliver clipboard text cleanly.
    const modifiers=eventModifiers(e);
    if(hasCmd||e.altKey||e.key.length>1){
      e.preventDefault();
      sendKeyboard({kind:'key',key:e.key,modifiers});
    }
  }
  function handleTextInput(e:ReactFormEvent<HTMLTextAreaElement>){
    if(composing.current)return;
    const value=e.currentTarget.value;
    if(!value)return;
    e.currentTarget.value='';
    sendKeyboard({kind:'text',text:value.slice(0,200)});
  }
  function handleCompositionStart(){composing.current=true;}
  function handleCompositionEnd(e:ReactCompositionEvent<HTMLTextAreaElement>){
    composing.current=false;
    const value=e.currentTarget.value||e.data;
    e.currentTarget.value='';
    if(value)sendKeyboard({kind:'text',text:value.slice(0,200)});
  }
  function handlePaste(e:ReactClipboardEvent<HTMLTextAreaElement>){
    const text=e.clipboardData.getData('text');
    if(!text)return;
    e.preventDefault();
    e.currentTarget.value='';
    sendKeyboard({kind:'text',text:text.slice(0,200)});
  }
  const hasFrame=!!frame;
  useEffect(()=>{
    const element=streaming?displayCanvas.current:viewImage.current;if(!element||!hasFrame)return;
    function wheel(e:WheelEvent){
      if(!element)return;
      e.preventDefault();
      const mult=e.deltaMode===1?40:e.deltaMode===2?400:1;
      const rawX=e.deltaX*mult,rawY=e.deltaY*mult,modifiers=eventModifiers(e);
      if(!Number.isFinite(rawX)||!Number.isFinite(rawY))return;
      // Send the leading wheel immediately. The queue coalesces only while
      // waiting for native delivery/cadence, preserving all ordering boundaries.
      if(rawX!==0||rawY!==0)send('wheel',element,e.clientX,e.clientY,{deltaX:rawX,deltaY:rawY,modifiers});
    }
    element.addEventListener('wheel',wheel,{passive:false});
    return()=>element.removeEventListener('wheel',wheel);
    // The handler reads the live frame/queue refs, not stale React frame state.
  },[hasFrame,streaming]);
  function requestShare(scope:'window'|'graph'){
    preferredScope.current=scope;
    suppressAuto.current=true;stopLocal();
    void startNative(true,scope);
  }
  function requestHardware(){
    preferredScope.current='window';suppressAuto.current=true;stopLocal();
    void startNative(true,'window','h264-v1');
  }
  function reconnectWindow(){
    preferredScope.current='window';
    void startNative(true,'window');
  }
  async function expand(){
    try{if(document.fullscreenElement===viewportRef.current)await document.exitFullscreen();else await viewportRef.current?.requestFullscreen();}
    catch{setStatus('瀏覽器未能進入全螢幕；仍可正常使用視窗。');}
  }
  return <section ref={viewportRef} className="bp-native-viewport" aria-label="Obsidian 原生 Graph 畫面">
    <div className="bp-native-toolbar">
      <div><strong>Obsidian App</strong><p>{mode==='native'?(frame?.scope==='window'?(keyboardFocused?'完整 Obsidian 視窗 · 直接控制中（滑鼠＋鍵盤已連結）':'完整 Obsidian 視窗 · 本機互動'):frame?.method==='compositor'?'原生 Graph View · 本機互動':'本機原生 canvas · 互動傳送至 Obsidian'):mode==='waiting'?'等待本機批准分享':mode==='window'?'你選取嘅視窗即時畫面 · 觀看模式':'未分享原生畫面'}</p></div>
      <div className="obsidian-buttons">
        {mode==='native'&&frame?.scope==='window'?<>
          <button className="pilot-button" onClick={()=>void expand()}>全螢幕</button>
          <button className="pilot-button" onClick={()=>void stop()}>停止分享</button>
        </>:mode==='waiting'?<button className="pilot-button" onClick={()=>{suppressAuto.current=true;stopLocal();setStatus('已取消等候。');}}>取消等候</button>:<>
          {connected&&<a className="pilot-button pilot-button-primary" href="obsidian://bookmark-pilot-share-hardware" onClick={requestHardware}>硬件影片分享（實驗）</a>}
          {connected&&<a className="pilot-button" href="obsidian://bookmark-pilot-share-window" onClick={()=>requestShare('window')}>分享完整 Obsidian App（互動）</a>}
          {mode==='idle'&&<button className="pilot-button" disabled={!connected||busy} onClick={reconnectWindow}>連接已授權 App 視窗</button>}
          {mode==='native'||mode==='window'?<button className="pilot-button" onClick={()=>void stop()}>停止分享</button>:null}
        </>}
      </div>
    </div>
    {metrics&&mode==='native'&&<div className="bp-native-metrics" aria-label="本機畫面效能">{frame?`${frame.width}×${frame.height} · `:''}{metrics.fps} FPS（實際顯示） · 畫面延遲 P95 {metrics.lag} ms · 擷取 {metrics.capture} ms · {metrics.hardware?'原生 H.264 硬件影片':metrics.presentation?'原生 presentation feed':'合成畫面擷取'}</div>}
    {status&&<p role="status" className="pilot-notice">{status}</p>}
    {mode==='idle'||mode==='waiting'?<div className="bp-native-empty"><h3>直接顯示 Obsidian 本身</h3><p>分享整個已選定 Obsidian App 內容視窗，唔需要事先開 Graph。可以在同一個分享連線切換筆記、原生 Graph、分頁及側欄。按上方主要按鈕後，在 Obsidian 批准完整視窗分享。系統對話框、敏感畫面及未支援操作仍需直接喺原 App 處理。</p>
      {mode==='idle'&&<details className="bp-native-alternatives"><summary>其他模式</summary>
        <button className="pilot-button" disabled={!connected||busy} onClick={()=>{preferredScope.current='graph';void startNative(true,'graph');}}>連接原生 Graph</button>
        {connected&&<a className="pilot-button" href="obsidian://bookmark-pilot-share" onClick={()=>requestShare('graph')}>只分享 Graph View（互動）</a>}
        <button className="pilot-button" onClick={()=>void startWindow()}>分享原生視窗（只觀看）</button>
      </details>}
    </div>:
      mode==='window'?<video ref={video} autoPlay muted playsInline className="bp-native-video" aria-label="原生 Obsidian 視窗分享"/>:
      <div className="bp-native-stage">
        <textarea ref={imeInput} className="bp-native-ime" aria-hidden="true" tabIndex={-1} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} onFocus={()=>setKeyboardFocused(true)} onBlur={()=>setKeyboardFocused(false)} onKeyDown={handleKeyDown} onInput={handleTextInput} onCompositionStart={handleCompositionStart} onCompositionEnd={handleCompositionEnd} onPaste={handlePaste}/>
        {streaming?<><canvas ref={displayCanvas} className="bp-native-frame" data-dragging={dragging?'true':undefined} style={frame?{aspectRatio:`${frame.width} / ${frame.height}`}:undefined} role="img" aria-label="Obsidian 原生 Graph 即時畫面" width={640} height={360} onContextMenu={e=>e.preventDefault()} onPointerDown={down} onPointerMove={move} onPointerUp={e=>release(e,'up')} onPointerCancel={e=>release(e,'cancel')} onLostPointerCapture={e=>release(e,'cancel')}/>{!frame&&<p role="status">正在接收原生視窗畫面…</p>}</>:frame?<img ref={viewImage} className="bp-native-frame" data-dragging={dragging?'true':undefined} style={{aspectRatio:`${frame.width} / ${frame.height}`}} src={frame.image} width={frame.width} height={frame.height} alt="Obsidian 原生 Graph 即時畫面" draggable={false} onContextMenu={e=>e.preventDefault()} onPointerDown={down} onPointerMove={move} onPointerUp={e=>release(e,'up')} onPointerCancel={e=>release(e,'cancel')} onLostPointerCapture={e=>release(e,'cancel')}/>:<p role="status">正在接收原生 Graph 畫面…</p>}
      </div>}
      {mode==='native'&&frame?.controls&&frame.controls.length>0&&<NativeGraphControls controls={frame.controls} onSet={setControl}/>}
    {mode==='native'&&controlMessage&&<p role="status" className="pilot-notice">{controlMessage}</p>}
  </section>;
}
