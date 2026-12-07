/* eslint-disable @typescript-eslint/no-require-imports */
const {randomBytes}=require('node:crypto');
const {scoped}=require('./core.cjs');
const {compositorAvailable,captureGraph,region,windowRegion,windowBlockReason,isNativeGraphFrame,currentContents,createPresentationFeed,graphControl,sameRect,nativeControls,setNativeControl}=require('./native-compositor.cjs');
const NATIVE_TYPES=new Set(['graph','localgraph']);
const MAX_IMAGE_BYTES=1500000;
const CONNECT_GRACE_MS=180000, LIVE_IDLE_MS=45000, STARTUP_MS=15000;
function finiteUnit(value){return typeof value==='number'&&Number.isFinite(value)&&value>=0&&value<=1;}
function activeGraphLeaf(workspace){
  const leaf=workspace.activeLeaf||workspace.getMostRecentLeaf?.();
  if(leaf&&NATIVE_TYPES.has(leaf.view?.getViewType?.())&&graphCanvas(leaf))return leaf;
  // The protocol link or command palette can leave activeLeaf on another
  // view. A single visible graph is unambiguous; never guess between graphs.
  const leaves=[...new Set([...NATIVE_TYPES].flatMap(type=>workspace.getLeavesOfType?.(type)||[]))].filter(candidate=>graphCanvas(candidate));
  return leaves.length===1?leaves[0]:null;
}
function graphCanvas(leaf){
  if(!leaf||!NATIVE_TYPES.has(leaf.view?.getViewType?.()))return null;
  const root=leaf.view?.containerEl;
  if(!root||!root.isConnected)return null;
  // The real desktop renderer has a rendering iframe and a separate
  // interactive canvas. Prefer the exact original event target.
  const interactive=leaf.view?.renderer?.interactiveEl;
  if(interactive?.tagName==='CANVAS'&&interactive.isConnected&&root.contains?.(interactive)&&interactive.width>0&&interactive.height>0){
    const r=interactive.getBoundingClientRect();
    if(r.width>20&&r.height>20)return interactive;
  }
  // Compatibility for other versions without the native renderer property.
  const candidates=[...root.querySelectorAll('canvas')].filter(c=>{
    const rect=c.getBoundingClientRect();return c.isConnected&&c.width>0&&c.height>0&&rect.width>20&&rect.height>20;
  });
  return candidates.length===1?candidates[0]:null;
}
// A window approval belongs to a renderer document, not a particular leaf.
// Use the active workspace's actual document even if the active view is a
// markdown note, search, or welcome tab. Never switch to another window.
function appWindowDocument(workspace,fallback){
  const chosen=workspace.activeLeaf?.view?.containerEl?.ownerDocument||
    workspace.getMostRecentLeaf?.()?.view?.containerEl?.ownerDocument||fallback;
  try{
    if(!chosen?.defaultView||chosen.defaultView.closed||chosen.defaultView.document!==chosen||!chosen.documentElement?.isConnected||!currentContents(chosen.defaultView))return null;
    return chosen;
  }catch{return null;}
}
const ALLOWED_MODIFIERS=new Set(['shift','control','alt','meta']);
const ELECTRON_KEY_MAP={
  ArrowUp:'Up',ArrowDown:'Down',ArrowLeft:'Left',ArrowRight:'Right',
  Enter:'Return',Escape:'Escape',Backspace:'Backspace',Delete:'Delete',
  Tab:'Tab',Home:'Home',End:'End',PageUp:'PageUp',PageDown:'PageDown',
  ' ':'Space',Spacebar:'Space'
};
function mapElectronKey(key){
  if(typeof key!=='string'||!key.length||key.length>20)return null;
  if(Object.prototype.hasOwnProperty.call(ELECTRON_KEY_MAP,key))return ELECTRON_KEY_MAP[key];
  if(/^F(?:[1-9]|1[0-2])$/.test(key))return key;
  if(key.length===1&&key.charCodeAt(0)>=32&&key.charCodeAt(0)<=126)return key;
  return null;
}
function sanitizeModifiers(list){
  if(!Array.isArray(list))return [];
  const out=[];
  for(const item of list)if(ALLOWED_MODIFIERS.has(item)&&!out.includes(item))out.push(item);
  return out;
}
const CDP_KEY_TABLE={
  Enter:{key:'Enter',code:'Enter',vk:13,text:'\r'},
  Escape:{key:'Escape',code:'Escape',vk:27},
  Backspace:{key:'Backspace',code:'Backspace',vk:8},
  Delete:{key:'Delete',code:'Delete',vk:46},
  Tab:{key:'Tab',code:'Tab',vk:9},
  ' ':{key:' ',code:'Space',vk:32,text:' '},
  Spacebar:{key:' ',code:'Space',vk:32,text:' '},
  ArrowLeft:{key:'ArrowLeft',code:'ArrowLeft',vk:37},
  ArrowUp:{key:'ArrowUp',code:'ArrowUp',vk:38},
  ArrowRight:{key:'ArrowRight',code:'ArrowRight',vk:39},
  ArrowDown:{key:'ArrowDown',code:'ArrowDown',vk:40},
  Home:{key:'Home',code:'Home',vk:36},
  End:{key:'End',code:'End',vk:35},
  PageUp:{key:'PageUp',code:'PageUp',vk:33},
  PageDown:{key:'PageDown',code:'PageDown',vk:34}
};
function cdpKeySpec(key){
  if(typeof key!=='string'||!key.length||key.length>20)return null;
  if(Object.prototype.hasOwnProperty.call(CDP_KEY_TABLE,key))return CDP_KEY_TABLE[key];
  const fn=key.match(/^F([1-9]|1[0-2])$/);
  if(fn)return {key,code:key,vk:111+Number(fn[1])};
  if(key.length===1&&key.charCodeAt(0)>=32&&key.charCodeAt(0)<=126){
    const upper=key.toUpperCase();
    const code=/^[A-Z]$/.test(upper)?'Key'+upper:/^[0-9]$/.test(key)?'Digit'+key:'';
    return {key,code,vk:upper.charCodeAt(0),text:key};
  }
  return null;
}
function cdpEditingCommands(key,mods){
  if(process.platform!=='darwin'||!mods.includes('meta')||mods.includes('alt')||mods.includes('control'))return [];
  const lower=String(key).toLowerCase();
  if(lower==='a'&&!mods.includes('shift'))return ['selectAll'];
  if(lower==='z')return [mods.includes('shift')?'redo':'undo'];
  return [];
}
function cdpModifierMask(mods){
  let mask=0;
  for(const m of mods){
    if(m==='alt')mask|=1;
    else if(m==='control')mask|=2;
    else if(m==='meta')mask|=4;
    else if(m==='shift')mask|=8;
  }
  return mask;
}
function isBlockedShortcut(key,mods){
  const hasCmd=mods.includes('meta')||mods.includes('control');
  const lower=String(key).toLowerCase();
  return hasCmd&&(lower==='q'||lower===','||lower==='h'||lower==='m'||
    (lower==='i'&&(mods.includes('alt')||mods.includes('shift')))||
    (lower==='w'&&mods.includes('shift')));
}
// Timings cover this plugin instance's latest completed logical inputs. Each
// phase is summed across its physical commands; failed and throttled requests
// stay separate. No event payload or raw samples leave the instance.
function createInputTiming(clock){
  const sampleLimit=128,samples=[],phases=['totalMs','hardwareValidationMs','surfaceCheckMs','cdpAckMs'];
  const elapsed=started=>{const value=clock()-started;return Number.isFinite(value)?Math.max(0,value):0;};
  const addElapsed=(sample,key,started)=>{sample[key]=(sample[key]??0)+elapsed(started);};
  function measure(sample,key,operation){
    const started=clock();
    try{return operation();}finally{addElapsed(sample,key,started);}
  }
  function begin(){return {started:clock(),hardwareValidationMs:null,surfaceCheckMs:null,cdpAckMs:null};}
  function finish(sample,outcome){
    const completed={outcome,totalMs:elapsed(sample.started)};
    for(const key of phases.slice(1))completed[key]=sample[key];
    samples.push(completed);
    if(samples.length>sampleLimit)samples.shift();
  }
  function snapshot(){
    const result={sampleLimit,sampleCount:samples.length};
    for(const outcome of ['accepted','failed','throttled']){
      const group=samples.filter(sample=>sample.outcome===outcome),summary={count:group.length};
      for(const phase of phases){
        const values=group.map(sample=>sample[phase]).filter(Number.isFinite).sort((a,b)=>a-b);
        const percentile=fraction=>values.length?Math.round(values[Math.ceil(values.length*fraction)-1]*1000)/1000:null;
        summary[phase]={count:values.length,p50:percentile(.5),p95:percentile(.95),max:percentile(1)};
      }
      result[outcome]=summary;
    }
    return result;
  }
  return {begin,finish,measure,addElapsed,snapshot};
}
function createNativeView({workspace,now=()=>Date.now(),monotonic=()=>performance.now(),doc,notify=()=>{},openNote}){
  const inputTiming=createInputTiming(monotonic);
  let lease=null,leaf=null,canvas=null,stream=null,video=null,scratch=null,frame=0,lastFrameAt=0,armedUntil=0,pressed=false,point=null,seq=0,selections=[],lastEventAt=0,lastNode='',expiry=0,retired=null,timer=null,frameRect=null,rateStart=0,rateCount=0;
  let phase='idle',reason='not-shared',startedAt=0,firstFrame=false,playError=false;
  let method='canvas',capturePending=false,controlTarget=null,canvasPressed=false,frameSurface=null,sourceRect=null;
  let controlIds=new WeakMap(),controlBindings=new Map(),acceptedInputs=0,controlChanges=0;
  let shareScope='graph',windowDoc=null,presentation=null,gestureStart=null,gestureMoved=false,clicks=0,renderedFrames=0,lastCaptureMs=0;
  let recentFrames=new Map();
  let controlSnapshot=[],controlsAt=0;
  let hardware=null,hardwareGeometryChecked=0,hardwareHeartbeatAt=0,lastVideoSize=null;
  let nativeButton=null,lastNativePoint=null;
  let cdpContents=null,cdpReady=false,cdpSession=null,shareGeneration=0,closingCdp=Promise.resolve();
  let removeCanvasListeners=()=>{};
  function releaseCdpInputs(session){
    if(!session||session.closed||session.externalDetached||!session.owned)return Promise.resolve();
    if(session.releaseInFlight)return session.releaseInFlight;
    const mouse=session.mouseDown,key=session.keyDown;
    session.mouseDown=null;session.keyDown=null;
    if(!mouse&&!key)return Promise.resolve();
    if(mouse&&cdpSession===session){pressed=false;nativeButton=null;gestureStart=null;}
    const valid=()=>!session.closed&&!session.externalDetached;
    const document=session.document,dbg=session.contents.debugger;
    const eventRoot=typeof document?.defaultView?.addEventListener==='function'?document.defaultView:document;
    const suppressClick=event=>{
      const button=mouse?.button==='right'?2:mouse?.button==='middle'?1:0;
      if(mouse&&event.isTrusted&&event.clientX===-1&&event.clientY===-1&&event.button===button){
        event.preventDefault();event.stopImmediatePropagation();
      }
    };
    const clickEvents=['click','auxclick','contextmenu'];
    if(mouse)for(const name of clickEvents)eventRoot?.addEventListener?.(name,suppressClick,true);
    const removeListeners=()=>{
      if(mouse)for(const name of clickEvents)eventRoot?.removeEventListener?.(name,suppressClick,true);
      if(session.removeReleaseListeners===removeListeners)session.removeReleaseListeners=null;
    };
    session.removeReleaseListeners=removeListeners;
    const operation=(async()=>{
      try{
        if(mouse&&valid()){
          // A neutral move clears pointer capture before the release. Releasing
          // directly over a captured control can click it even with clickCount 0.
          await dbg.sendCommand('Input.dispatchMouseEvent',{type:'mouseMoved',x:-1,y:-1,button:'none',buttons:0,modifiers:0,pointerType:'mouse'});
          if(valid())await dbg.sendCommand('Input.dispatchMouseEvent',{type:'mouseReleased',x:-1,y:-1,button:mouse.button,buttons:0,clickCount:0,modifiers:0,pointerType:'mouse'});
        }
        if(key&&valid())await dbg.sendCommand('Input.dispatchKeyEvent',{...key,type:'keyUp'});
      }finally{
        removeListeners();
      }
    })();
    let timeout;
    const release=Promise.race([operation,new Promise((_,reject)=>{
      timeout=setTimeout(()=>reject(Error('NATIVE_INPUT_RELEASE_TIMEOUT')),500);
    })]).catch(error=>{
      session.releaseFailed=true;
      if(cdpSession===session)stop('Native input cleanup failed. Share again to reconnect.',false,'input-cleanup-failed');
      throw error;
    }).finally(()=>{clearTimeout(timeout);removeListeners();});
    session.releaseInFlight=release;
    void release.finally(()=>{if(session.releaseInFlight===release)session.releaseInFlight=null;}).catch(()=>{});
    return release;
  }
  function cleanupCdp(session,detached=false){
    if(!session)return;
    if(detached)session.externalDetached=true;
    if(session.cleaned)return;
    session.cleaned=true;
    if(cdpSession===session){cdpSession=null;cdpContents=null;cdpReady=false;}
    const c=session.contents;
    const finish=()=>{
      session.closed=true;session.removeReleaseListeners?.();
      if(session.listener){try{c.debugger.removeListener?.('detach',session.listener);}catch{/* ignored */}}
      if(session.throttlingChanged){try{c.setBackgroundThrottling(session.previousThrottling);}catch{/* destroyed contents */}}
      if(!session.externalDetached&&session.owned){
        if(session.focusEnabled){try{void c.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:false})?.catch?.(()=>{});}catch{/* ignored */}}
        try{c.debugger.detach();}catch{/* already detached or destroyed */}
      }
    };
    if(!detached&&!session.releaseFailed&&(session.mouseDown||session.keyDown||session.releaseInFlight)){
      // Stop revokes the lease synchronously. A newer share waits for bounded
      // release cleanup so old pointer/key events cannot reach its attachment.
      closingCdp=releaseCdpInputs(session).catch(()=>{}).then(finish);
    }else finish();
  }
  async function attachCdp(contents,generation,document){
    if(!contents?.debugger||typeof contents.debugger.sendCommand!=='function')return false;
    const session={contents,generation,document,owned:false,cleaned:false,closed:false,externalDetached:false,focusEnabled:false,previousThrottling:null,throttlingChanged:false,listener:null,mouseDown:null,keyDown:null,releaseInFlight:null,removeReleaseListeners:null,releaseFailed:false};
    try{
      // An existing debugger belongs to another consumer. Keep the Electron
      // fallback instead of altering that consumer's focus or attachment.
      if(contents.debugger.isAttached?.())return false;
      cdpSession=session;
      contents.debugger.attach('1.3');session.owned=true;
      session.listener=()=>cleanupCdp(session,true);
      contents.debugger.once?.('detach',session.listener);
      await contents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
      if(session.cleaned||generation!==shareGeneration||cdpSession!==session){cleanupCdp(session);return false;}
      session.focusEnabled=true;
      try{
        const previous=contents.getBackgroundThrottling?.();
        if(typeof previous==='boolean'&&previous){
          session.previousThrottling=previous;
          contents.setBackgroundThrottling(false);session.throttlingChanged=true;
        }
      }catch{/* preserve unknown or unavailable policy */}
      cdpContents=contents;cdpReady=true;
      return true;
    }catch{
      cleanupCdp(session);
      return false;
    }
  }
  function detachCdp(){cleanupCdp(cdpSession);}
  function stop(message='Native graph sharing stopped',preserve=false,why='stopped'){
    shareGeneration++;
    const had=!!lease;
    if(preserve&&lease)retired={lease,selections:[...selections],cursor:seq,until:now()+15000};else retired=null;
    if(timer){clearInterval(timer);timer=null;}
    hardware=null;hardwareGeometryChecked=0;hardwareHeartbeatAt=0;lastVideoSize=null;
    presentation?.stop();presentation=null;
    if(pressed&&!cdpSession){
      const contents=shareScope==='window'?currentContents(windowDoc?.defaultView):null;
      if(typeof contents?.sendInputEvent==='function'&&lastNativePoint){
        try{contents.sendInputEvent({type:'mouseUp',x:lastNativePoint.x,y:lastNativePoint.y,button:nativeButton||'left',clickCount:1,modifiers:[]});}catch{/* release best effort */}
      }else if(canvas){try{dispatch('cancel',point||{x:0,y:0});}catch{/* release best effort */}}
    }
    detachCdp();
    pressed=false;canvasPressed=false;controlTarget=null;point=null;nativeButton=null;lastNativePoint=null;removeCanvasListeners();removeCanvasListeners=()=>{};
    stream?.getTracks().forEach(track=>track.stop());
    if(video){video.srcObject=null;video.remove();}
    lease=null;leaf=null;canvas=null;stream=null;video=null;scratch=null;frame=0;lastFrameAt=0;armedUntil=0;selections=[];seq=0;lastNode='';lastEventAt=0;expiry=0;frameRect=null;rateStart=0;rateCount=0;
    phase='idle';reason=why;startedAt=0;firstFrame=false;playError=false;method='canvas';capturePending=false;frameSurface=null;sourceRect=null;controlIds=new WeakMap();controlBindings=new Map();acceptedInputs=0;controlChanges=0;shareScope='graph';windowDoc=null;gestureStart=null;gestureMoved=false;clicks=0;renderedFrames=0;lastCaptureMs=0;recentFrames.clear();controlSnapshot=[];controlsAt=0;
    if(had)notify(message);
  }
  function current(){
    if(!lease)return false;
    if(now()>expiry){stop('Native Graph sharing expired. Share again to reconnect.',true,'share-expired');return false;}
    if(shareScope==='window'){
      if(!windowDoc?.defaultView||windowDoc.defaultView.closed||!windowDoc.documentElement?.isConnected){stop('Native Obsidian window was closed.',true,'window-closed');return false;}
    }else if(graphCanvas(leaf)!==canvas){stop('Native Graph view was closed or changed.',true,'graph-changed');return false;}
    if(method==='canvas'&&!stream?.getVideoTracks().some(t=>t.readyState==='live')){
      stop('Native Graph capture ended.',true,'capture-ended');return false;
    }
    return true;
  }
  function status(includeDiagnostics=true){
    const active=current();
    const block=includeDiagnostics&&active&&shareScope==='window'?windowBlockReason(windowDoc,workspace):null;
    return active?{available:true,active:true,lease,phase,method,scope:shareScope,transport:hardware?'h264-v1':'binary-v1',reason:block?block.toLowerCase().replace(/_/g,'-'):phase==='live'?undefined:reason,expiresInMs:Math.max(0,expiry-now())}:{available:true,active:false,phase,reason};
  }
  function readiness(){
    const {active,phase,reason,method}=status();
    const inputEngine=cdpReady?'cdp':(shareScope==='window'&&typeof currentContents(windowDoc?.defaultView)?.sendInputEvent==='function'?'electron':'dom');
    return {active,phase,reason,method,scope:shareScope,inputEngine,frameSize:lastVideoSize,frameCount:frame,acceptedInputs,controlChanges,selectionCount:seq,clicks,presentationFrames:renderedFrames,lastCaptureMs,inputTiming:inputTiming.snapshot()};
  }
  function failure(why){stop('Native Graph sharing could not start.',false,why);}
  function arm(){armedUntil=now()+1500;}
  function onFile(file){
    if(!lease||now()>expiry||now()>armedUntil||!file)return;
    const path=typeof file.path==='string'?file.path:'';
    const nodeId=scoped(path)?path.replace(/\.md$/i,'').normalize('NFC'):null;
    const signature=nodeId||'outside';
    if(signature===lastNode&&now()-lastEventAt<150)return;
    lastNode=signature;lastEventAt=now();armedUntil=0;
    const selected=nodeId?{seq:++seq,nodeId,...(shareScope==='window'?{appWindow:true}:{})}:{seq:++seq,outsideScope:true,...(shareScope==='window'?{appWindow:true}:{})};
    selections.push(selected);if(selections.length>50)selections.shift();
  }
  async function start(chosen=activeGraphLeaf(workspace),scope='graph',approvedDocument=null,approvedHardware=null){
    stop();
    const generation=shareGeneration;
    await closingCdp;
    if(generation!==shareGeneration)throw Error('NATIVE_SHARE_CANCELLED');
    if(!['graph','window'].includes(scope))throw Error('INVALID_SHARE_SCOPE');
    const source=graphCanvas(chosen);
    if(scope==='graph'&&!source){failure('graph-canvas-unavailable');throw Error('OPEN_NATIVE_GRAPH_FIRST');}
    const document=scope==='window'?(approvedDocument||appWindowDocument(workspace,doc)):(source?.ownerDocument||doc);
    if(!document||scope==='window'&&(!document.defaultView||document.defaultView.closed||document.defaultView.document!==document||!document.documentElement?.isConnected)){
      failure(scope==='window'?'window-unavailable':'graph-document-unavailable');throw Error('NATIVE_DOCUMENT_UNAVAILABLE');
    }
    let capture,player;
    try{
      // Prefer Electron's compositor: WebGL's drawing buffer may be cleared
      // before canvas captureStream or drawImage reads it.
      method=(scope==='window'?!!currentContents(document.defaultView):compositorAvailable(chosen,source))?'compositor':'canvas';
      if(scope==='window'&&method!=='compositor')throw Error('WINDOW_COMPOSITOR_UNAVAILABLE');
      shareScope=scope;windowDoc=scope==='window'?document:null;
      if(approvedHardware){if(scope!=='window'||!approvedHardware.verify())throw Error('NATIVE_VIDEO_WINDOW_UNVERIFIED');hardware=approvedHardware;}
      if(scope==='window'){await attachCdp(currentContents(document.defaultView),generation,document);}
      if(generation!==shareGeneration)throw Error('NATIVE_SHARE_CANCELLED');
      if(windowDoc&&!hardware)presentation=createPresentationFeed(windowDoc,workspace);
      if(method==='canvas'){
        if(typeof source.captureStream!=='function')throw Error('NATIVE_CAPTURE_UNAVAILABLE');
        capture=source.captureStream(15);
        if(!capture.getVideoTracks().some(t=>t.readyState==='live'))throw Error('NATIVE_CAPTURE_UNAVAILABLE');
        player=document.createElement('video');player.muted=true;player.playsInline=true;player.srcObject=capture;
        player.style.cssText='position:fixed;width:1px;height:1px;opacity:0;pointer-events:none;left:-10px;top:-10px';
        document.body.appendChild(player);
      }
      leaf=chosen;canvas=source;stream=capture;video=player;scratch=document.createElement('canvas');
      lease=randomBytes(18).toString('base64url');expiry=now()+CONNECT_GRACE_MS;startedAt=now();
      phase='starting';reason='waiting-first-frame';
      const ownLease=lease;
      if(player)void Promise.resolve(player.play()).catch(()=>{if(lease===ownLease){playError=true;reason='video-play-rejected';}});
      for(const track of capture?.getVideoTracks()||[]){try{track.requestFrame?.();}catch{/* optional */}}
      timer=setInterval(()=>{current();},1000);
      const down=()=>arm(),up=()=>arm();
      if(source){source.addEventListener('pointerdown',down,true);source.addEventListener('pointerup',up,true);removeCanvasListeners=()=>{source.removeEventListener('pointerdown',down,true);source.removeEventListener('pointerup',up,true);};}
      notify(scope==='window'?'Obsidian window share approved. Return to Bookmark Pilot to connect.':'Native Graph share approved. Return to Bookmark Pilot to connect.');
      return status();
    }catch(error){
      capture?.getTracks().forEach(track=>track.stop());
      if(player){player.srcObject=null;player.remove();}
      if(generation===shareGeneration)failure('capture-start-failed');
      throw error;
    }
  }
  function graphAt(hit){
    if(shareScope!=='window')return {canvas,surface:frameSurface||canvas,renderer:leaf?.view?.renderer};
    const leaves=[...new Set([workspace.activeLeaf,...[...NATIVE_TYPES].flatMap(type=>workspace.getLeavesOfType?.(type)||[])])];
    for(const item of leaves){
      const candidate=graphCanvas(item),surface=candidate&&item.view.containerEl;
      if(candidate&&candidate.ownerDocument===windowDoc&&surface?.contains(hit))return {canvas:candidate,surface,renderer:item.view.renderer};
    }
    return null;
  }
  function navigationTarget(hit){
    if(shareScope!=='window'||!hit?.closest)return null;
    // Only ordinary Obsidian workspace navigation; no settings/security,
    // command palette, external links, arbitrary app buttons or note writes.
    const nav=hit.closest('.nav-file-title,.nav-folder-title,.workspace-tab-header,.workspace-tab-header-inner,.internal-link,.search-result-file-title,.search-result-file-match,.tree-item-self,.view-header-nav-buttons .clickable-icon');
    if(!nav||!nav.isConnected||!windowDoc.documentElement.contains(nav)||nav.closest('.modal-container,.prompt,.menu,.popover,.setting-item'))return null;
    if(nav.matches('.tree-item-self')&&!nav.closest('.nav-files-container,.search-results-children,.outgoing-link-pane,.backlink-pane'))return null;
    if(nav.matches('.view-header-nav-buttons .clickable-icon')&&!nav.closest('.workspace-leaf-content'))return null;
    if(nav.matches('.nav-file-title')){
      const path=nav.getAttribute('data-path')||nav.closest('.nav-file')?.getAttribute('data-path')||'';
      if(!/\.md$/i.test(path)||path.startsWith('/')||path.split('/').some(v=>v==='..'||v==='.')||path.includes('\\'))return null;
    }
    if(nav.matches('.internal-link')){
      const href=nav.getAttribute('href')||nav.getAttribute('data-href')||'';
      if(!href||/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href))return null;
    }
    if((nav.matches('.workspace-tab-header')||nav.matches('.workspace-tab-header-inner'))&&hit.closest('.workspace-tab-header-close-btn,.workspace-tab-header-inner-close-button'))return null;
    return nav;
  }
  function dispatchGuarded(el,event,pointerId){
    // Obsidian's native graph pan handler calls setPointerCapture(e.pointerId)
    // on pointerdown, which throws NotFoundError for synthetic PointerEvents.
    // Guard only that synthetic pointerId for the duration of this synchronous
    // dispatch, without leaving any modified method on the DOM element.
    const hasSet=typeof el.setPointerCapture==='function';
    const hasRel=typeof el.releasePointerCapture==='function';
    const ownSet=Object.prototype.hasOwnProperty.call(el,'setPointerCapture');
    const ownRel=Object.prototype.hasOwnProperty.call(el,'releasePointerCapture');
    const origSet=el.setPointerCapture,origRel=el.releasePointerCapture;
    if(hasSet){
      el.setPointerCapture=function(id){if(id===pointerId)return;return origSet.call(this,id);};
    }
    if(hasRel){
      el.releasePointerCapture=function(id){if(id===pointerId)return;return origRel.call(this,id);};
    }
    try{return el.dispatchEvent(event);}
    finally{
      if(hasSet){if(ownSet)el.setPointerCapture=origSet;else delete el.setPointerCapture;}
      if(hasRel){if(ownRel)el.releasePointerCapture=origRel;else delete el.releasePointerCapture;}
    }
  }
  function clampedPoint(rect,p){
    const maxX=Math.max(rect.left,rect.left+rect.width-1);
    const maxY=Math.max(rect.top,rect.top+rect.height-1);
    return {
      x:Math.min(maxX,Math.max(rect.left,rect.left+p.x*rect.width)),
      y:Math.min(maxY,Math.max(rect.top,rect.top+p.y*rect.height))
    };
  }
  function nativeNodeTap(p){
    if(method!=='compositor')return false;
    const document=windowDoc||canvas?.ownerDocument,rect=frameRect;
    if(!document||!rect)return false;
    const {x,y}=clampedPoint(rect,p);
    const hit=document.elementFromPoint(x,y),target=graphAt(hit),r=target?.renderer;
    if(!r||r.destroyed||!target.canvas||!(hit===target.canvas||hit===r.iframeEl&&isNativeGraphFrame(hit,workspace,document)))return false;
    const events=r.px?.renderer?.events,boundary=events?.rootBoundary;
    if(typeof events?.mapPositionToPoint!=='function'||typeof boundary?.hitTest!=='function'||typeof r.onNodeClick!=='function'||!Array.isArray(r.nodes))return false;
    const pos={x:0,y:0};
    let object;
    try{events.mapPositionToPoint(pos,x,y);object=boundary.hitTest(pos.x,pos.y);}catch{return false;}
    const node=r.nodes.find(n=>n?.renderer===r&&n.rendered===true&&(n.circle===object||n.text===object)&&typeof n.id==='string'&&typeof n.type==='string');
    if(!node)return false;
    arm();
    const view=document.defaultView;
    r.onNodeClick(new view.MouseEvent('click',{view,bubbles:true,button:0,clientX:x,clientY:y}),node.id,node.type);
    clicks++;
    return true;
  }
  function dispatch(kind,p){
    const document=windowDoc||canvas?.ownerDocument,view=document?.defaultView,rect=frameRect||canvas?.getBoundingClientRect();
    if(!document||!view||!rect)throw Error('NATIVE_WINDOW_UNAVAILABLE');
    const {x:clientX,y:clientY}=clampedPoint(rect,p);
    const surface=frameSurface||canvas;
    const hit=method==='compositor'?document.elementFromPoint(clientX,clientY):canvas;
    if(method==='compositor'&&(!hit||!surface.contains(hit)&&hit!==surface))throw Error('GRAPH_INPUT_OUTSIDE_SURFACE');
    const target=graphAt(hit),nativeCanvas=target?.canvas;
    const control=method==='compositor'&&target?graphControl(target.surface,hit):null;
    const navigation=!control&&navigationTarget(hit);
    const isCanvas=!!nativeCanvas&&(hit===nativeCanvas||hit===target?.renderer?.iframeEl&&isNativeGraphFrame(hit,workspace,document));
    if(kind==='wheel'){
      if(isCanvas||control){
        const wheelTarget=control||nativeCanvas;
        const wheelEvent=new view.WheelEvent('wheel',{bubbles:true,cancelable:true,clientX,clientY,deltaY:p.deltaY,deltaMode:0});
        // Ensure zoom-around-cursor offsetX/offsetY matches the canvas's own
        // coordinate box even when a sidebar shifts interactiveEl's left edge.
        if(wheelTarget===nativeCanvas&&typeof wheelTarget.getBoundingClientRect==='function'){
          const cb=wheelTarget.getBoundingClientRect();
          const ox=clientX-cb.left,oy=clientY-cb.top;
          try{
            Object.defineProperty(wheelEvent,'offsetX',{value:ox,configurable:true});
            Object.defineProperty(wheelEvent,'offsetY',{value:oy,configurable:true});
          }catch{/* non-configurable in some environments */}
        }
        wheelTarget.dispatchEvent(wheelEvent);
      }else if(shareScope==='window'){
        // Scroll only an actual scrollable reading/navigation area of the
        // approved window; do not synthesize keys or system mouse events.
        const scroller=hit.closest?.('.cm-scroller,.markdown-preview-view,.nav-files-container,.search-results-children,.view-content,.workspace-leaf-content');
        if(!scroller||!surface.contains(scroller)||scroller.closest('.modal-container,.prompt'))throw Error('GRAPH_INPUT_OUTSIDE_CANVAS');
        scroller.scrollBy({top:p.deltaY,behavior:'instant'});
      }else throw Error('GRAPH_INPUT_OUTSIDE_CANVAS');
      return;
    }
    if(kind==='down'){
      controlTarget=control||navigation;
      canvasPressed=!controlTarget&&isCanvas;
      if(!controlTarget&&!canvasPressed)throw Error('GRAPH_CONTROL_UNSUPPORTED');
      gestureStart={clientX,clientY};gestureMoved=false;
      if(canvasPressed)canvas=nativeCanvas;
    }
    if(gestureStart&&Math.hypot(clientX-gestureStart.clientX,clientY-gestureStart.clientY)>5)gestureMoved=true;
    if(controlTarget){
      let nativeAction;
      if(!surface.contains(controlTarget)||!controlTarget.isConnected)throw Error('GRAPH_CONTROL_CHANGED');
      if(controlTarget.tagName==='INPUT'&&controlTarget.type==='range'&&['down','move','up'].includes(kind)){
        const box=controlTarget.getBoundingClientRect(),min=Number(controlTarget.min||0),max=Number(controlTarget.max||100),step=Number(controlTarget.step||1);
        if(!isFinite(min)||!isFinite(max)||max<=min||box.width<=0)throw Error('GRAPH_SLIDER_INVALID');
        const raw=min+Math.max(0,Math.min(1,(clientX-box.left)/box.width))*(max-min);
        controlTarget.value=String(step>0?Math.max(min,Math.min(max,min+Math.round((raw-min)/step)*step)):raw);
        controlTarget.dispatchEvent(new view.Event('input',{bubbles:true}));
        if(kind==='up'){controlTarget.dispatchEvent(new view.Event('change',{bubbles:true}));controlChanges++;}
      }else if(kind==='up'&&!gestureMoved&&(control===controlTarget||navigation===controlTarget)&&!(controlTarget.tagName==='INPUT'&&['text','search','color'].includes(controlTarget.type))&&controlTarget.tagName!=='SELECT'){
        if(navigation)arm();
        // A file explorer entry is an actual Vault note, not a request to
        // run arbitrary input or open a filesystem path. Use Obsidian's
        // native workspace API when available and bind it to this window.
        if(navigation&&controlTarget.matches('.nav-file-title')&&typeof openNote==='function'){
          const targetPath=controlTarget.getAttribute('data-path')||controlTarget.closest('.nav-file')?.getAttribute('data-path')||'';
          nativeAction=openNote(targetPath,windowDoc);
        }else controlTarget.click();
        controlChanges++;clicks++;
      }
      if(kind==='up'||kind==='cancel')controlTarget=null;
      return nativeAction;
    }
    const destination=canvasPressed?canvas:nativeCanvas;
    if(!destination||(!canvasPressed&&!isCanvas))return;
    if(kind==='down'){
      // Establish the native engine's hover/hit-test position before a click.
      destination.dispatchEvent(new view.PointerEvent('pointermove',{bubbles:true,cancelable:true,pointerId:1,pointerType:'mouse',isPrimary:true,button:-1,buttons:0,clientX,clientY}));
      if(view.MouseEvent)destination.dispatchEvent(new view.MouseEvent('mousemove',{bubbles:true,cancelable:true,buttons:0,clientX,clientY}));
      arm();
    }
    if(kind==='up'&&!gestureMoved&&armedUntil>0)arm();
    const type={down:'pointerdown',move:'pointermove',up:'pointerup',cancel:'pointercancel'}[kind];
    const buttons=kind==='down'||(kind==='move'&&pressed)?1:0;
    const event=new view.PointerEvent(type,{bubbles:true,cancelable:true,pointerId:1,pointerType:'mouse',isPrimary:true,button:kind==='move'?-1:0,buttons,clientX,clientY,pressure:buttons ? .5 : 0});
    const accepted=dispatchGuarded(destination,event,1);
    if(accepted&&view.MouseEvent&&kind!=='cancel')destination.dispatchEvent(new view.MouseEvent({down:'mousedown',move:'mousemove',up:'mouseup'}[kind],{bubbles:true,cancelable:true,button:0,buttons,clientX,clientY}));
    // A stationary press/release is also a DOM click. Do not convert a drag
    // into a click, and do not fire after a graph already opened a note.
    if(kind==='up'&&!gestureMoved&&isCanvas&&destination===nativeCanvas&&armedUntil>0&&view.MouseEvent){
      destination.dispatchEvent(new view.MouseEvent('click',{bubbles:true,cancelable:true,button:0,buttons:0,detail:1,clientX,clientY}));clicks++;
    }
    if(kind==='up'||kind==='cancel'){if(gestureMoved||kind==='cancel')armedUntil=0;canvasPressed=false;gestureStart=null;}
  }
  async function cdpSendInput(kind,p,rect,context,timing){
    // Chrome DevTools Protocol Input.dispatch* targets Chromium's Blink input
    // router directly for this single approved WebContents. It works reliably
    // even when Obsidian is completely behind Chrome on macOS, without stealing
    // OS foreground focus or moving the system mouse cursor.
    const {contents,lease:ownLease,generation,session}=context;
    const dbg=contents.debugger;
    const bound=()=>generation===shareGeneration&&lease===ownLease&&cdpReady&&cdpContents===contents&&cdpSession===session&&!session?.cleaned;
    const assertCurrent=()=>{
      // current() may stop an expired share. Recheck the pinned identity after
      // any callback/remote lookup; an old input never adopts a new session.
      if(!bound()||!current()||!bound())throw Error('NATIVE_SHARE_CHANGED');
    };
    const send=async(cmd,params)=>{
      try{
        assertCurrent();
        if(hardware)inputTiming.measure(timing,'hardwareValidationMs',()=>{
          if(!hardware.verify())throw Error('NATIVE_VIDEO_WINDOW_CHANGED');
        });
        assertCurrent();
        inputTiming.measure(timing,'surfaceCheckMs',()=>{
          const currentRect=region(leaf,canvas,windowDoc,workspace)?.rect;
          if(!currentRect||!sameRect(rect,currentRect))throw Error('NATIVE_VIEW_RESIZED');
        });
        assertCurrent();
        if(cmd==='Input.dispatchMouseEvent'&&params.type==='mousePressed')session.mouseDown={button:params.button};
        if(cmd==='Input.dispatchKeyEvent'&&params.type==='rawKeyDown'){
          const {key,code,windowsVirtualKeyCode,nativeVirtualKeyCode,modifiers}=params;
          session.keyDown={key,code,windowsVirtualKeyCode,nativeVirtualKeyCode,modifiers};
        }
        const ackStarted=monotonic();
        try{await dbg.sendCommand(cmd,params);}
        finally{inputTiming.addElapsed(timing,'cdpAckMs',ackStarted);}
        if(cmd==='Input.dispatchMouseEvent'&&params.type==='mouseReleased')session.mouseDown=null;
        if(cmd==='Input.dispatchKeyEvent'&&params.type==='keyUp')session.keyDown=null;
        // A stopped or superseded operation cannot mutate a newer share.
        assertCurrent();
      }catch(error){
        await releaseCdpInputs(session).catch(()=>{});
        throw error;
      }
    };
    const baseMods=sanitizeModifiers(p.modifiers);
    const modMask=cdpModifierMask(baseMods);
    if(kind==='text'){
      await send('Input.insertText',{text:p.text});
      return;
    }
    if(kind==='key'){
      const spec=cdpKeySpec(p.key);
      if(!spec)throw Error('INVALID_NATIVE_KEY');
      if(isBlockedShortcut(p.key,baseMods))throw Error('NATIVE_SHORTCUT_BLOCKED');
      const hasCmd=baseMods.includes('meta')||baseMods.includes('control');
      await send('Input.dispatchKeyEvent',{
        type:'rawKeyDown',key:spec.key,code:spec.code||undefined,
        windowsVirtualKeyCode:spec.vk,nativeVirtualKeyCode:spec.vk,
        modifiers:modMask,commands:cdpEditingCommands(p.key,baseMods)
      });
      if(spec.text&&!hasCmd&&!baseMods.includes('alt')&&p.key!=='Enter'){
        await send('Input.dispatchKeyEvent',{type:'char',text:spec.text,unmodifiedText:spec.text,key:spec.key,modifiers:modMask});
      }else if(p.key==='Enter'&&!hasCmd&&!baseMods.includes('alt')){
        await send('Input.dispatchKeyEvent',{type:'char',text:'\r',unmodifiedText:'\r',key:'Enter',windowsVirtualKeyCode:13,modifiers:modMask});
      }
      await send('Input.dispatchKeyEvent',{
        type:'keyUp',key:spec.key,code:spec.code||undefined,
        windowsVirtualKeyCode:spec.vk,nativeVirtualKeyCode:spec.vk,
        modifiers:modMask
      });
      return;
    }
    const maxX=Math.max(0,Math.round(rect.width)-1),maxY=Math.max(0,Math.round(rect.height)-1);
    const x=Math.min(maxX,Math.max(0,Math.round(p.x*rect.width)));
    const y=Math.min(maxY,Math.max(0,Math.round(p.y*rect.height)));
    const btn=p.button==='right'||p.button==='middle'?p.button:'left';
    const btnBit=btn==='right'?2:btn==='middle'?4:1;
    const clickCount=p.clickCount===2||p.clickCount===3?p.clickCount:1;
    if(kind==='wheel'){
      const dx=Number.isFinite(p.deltaX)?Math.max(-1000,Math.min(1000,p.deltaX)):0;
      const dy=Number.isFinite(p.deltaY)?Math.max(-1000,Math.min(1000,p.deltaY)):0;
      await send('Input.dispatchMouseEvent',{type:'mouseWheel',x,y,deltaX:dx,deltaY:dy,modifiers:modMask,pointerType:'mouse'});
      return;
    }
    if(kind==='tap'){
      if(btn==='left')arm();
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:'none',buttons:0,modifiers:modMask,pointerType:'mouse'});
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:btn,buttons:btnBit,clickCount,modifiers:modMask,pointerType:'mouse'});
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:btn,buttons:0,clickCount,modifiers:modMask,pointerType:'mouse'});
      lastNativePoint={x,y};
      clicks++;
      return;
    }
    if(kind==='down'){
      nativeButton=btn;
      gestureStart={clientX:x,clientY:y};gestureMoved=false;
      if(btn==='left')arm();
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:'none',buttons:0,modifiers:modMask,pointerType:'mouse'});
      await send('Input.dispatchMouseEvent',{type:'mousePressed',x,y,button:btn,buttons:btnBit,clickCount,modifiers:modMask,pointerType:'mouse'});
      lastNativePoint={x,y};
      return;
    }
    if(kind==='move'){
      if(gestureStart&&Math.hypot(x-gestureStart.clientX,y-gestureStart.clientY)>5)gestureMoved=true;
      const heldBtn=pressed&&nativeButton?nativeButton:'none';
      const heldBits=pressed&&nativeButton?(nativeButton==='right'?2:nativeButton==='middle'?4:1):0;
      await send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y,button:heldBtn,buttons:heldBits,modifiers:modMask,pointerType:'mouse'});
      lastNativePoint={x,y};
      return;
    }
    if(kind==='up'||kind==='cancel'){
      const activeBtn=nativeButton||btn;
      if(kind==='up'&&!gestureMoved&&activeBtn==='left'){arm();clicks++;}
      else armedUntil=0;
      await send('Input.dispatchMouseEvent',{type:'mouseReleased',x,y,button:activeBtn,buttons:0,clickCount:1,modifiers:modMask,pointerType:'mouse'});
      lastNativePoint={x,y};
      nativeButton=null;gestureStart=null;
      return;
    }
  }
  function nativeSendInput(kind,p,rect,contents){
    // Fallback when CDP debugger is unavailable (e.g., DevTools already attached).
    const zoom=contents.getZoomFactor?.()??1;
    if(!Number.isFinite(zoom)||zoom<=0||zoom>4)throw Error('GRAPH_ZOOM_UNAVAILABLE');
    const dipW=Math.max(1,Math.round(rect.width*zoom));
    const dipH=Math.max(1,Math.round(rect.height*zoom));
    const baseMods=sanitizeModifiers(p.modifiers);
    if(kind==='text'){
      if(typeof contents.insertText!=='function')throw Error('NATIVE_TEXT_UNAVAILABLE');
      return contents.insertText(p.text);
    }
    if(kind==='key'){
      const keyCode=mapElectronKey(p.key);
      if(!keyCode)throw Error('INVALID_NATIVE_KEY');
      if(isBlockedShortcut(p.key,baseMods))throw Error('NATIVE_SHORTCUT_BLOCKED');
      const hasCmd=baseMods.includes('meta')||baseMods.includes('control');
      contents.sendInputEvent({type:'keyDown',keyCode,modifiers:baseMods});
      if(p.key.length===1&&!hasCmd&&!baseMods.includes('alt')){
        contents.sendInputEvent({type:'char',keyCode,modifiers:baseMods});
      }
      contents.sendInputEvent({type:'keyUp',keyCode,modifiers:baseMods});
      return;
    }
    const x=Math.min(dipW-1,Math.max(0,Math.round(p.x*dipW)));
    const y=Math.min(dipH-1,Math.max(0,Math.round(p.y*dipH)));
    const btn=p.button==='right'||p.button==='middle'?p.button:'left';
    const btnMod=btn==='right'?'rightbuttondown':btn==='middle'?'middlebuttondown':'leftbuttondown';
    const clickCount=p.clickCount===2||p.clickCount===3?p.clickCount:1;
    if(kind==='wheel'){
      const dx=Number.isFinite(p.deltaX)?Math.max(-1000,Math.min(1000,p.deltaX)):0;
      const dy=Number.isFinite(p.deltaY)?Math.max(-1000,Math.min(1000,p.deltaY)):0;
      contents.sendInputEvent({
        type:'mouseWheel',x,y,
        deltaX:-Math.round(dx),deltaY:-Math.round(dy),
        wheelTicksX:-dx/120,wheelTicksY:-dy/120,
        canScroll:true,modifiers:baseMods
      });
      return;
    }
    if(kind==='tap'){
      if(btn==='left')arm();
      contents.sendInputEvent({type:'mouseMove',x,y,modifiers:baseMods});
      contents.sendInputEvent({type:'mouseDown',x,y,button:btn,clickCount,modifiers:[...baseMods,btnMod]});
      contents.sendInputEvent({type:'mouseUp',x,y,button:btn,clickCount,modifiers:baseMods});
      lastNativePoint={x,y};
      clicks++;
      return;
    }
    if(kind==='down'){
      nativeButton=btn;
      gestureStart={clientX:x,clientY:y};gestureMoved=false;
      if(btn==='left')arm();
      contents.sendInputEvent({type:'mouseMove',x,y,modifiers:baseMods});
      contents.sendInputEvent({type:'mouseDown',x,y,button:btn,clickCount,modifiers:[...baseMods,btnMod]});
      lastNativePoint={x,y};
      return;
    }
    if(kind==='move'){
      if(gestureStart&&Math.hypot(x-gestureStart.clientX,y-gestureStart.clientY)>5)gestureMoved=true;
      const heldMod=pressed&&nativeButton?(nativeButton==='right'?'rightbuttondown':nativeButton==='middle'?'middlebuttondown':'leftbuttondown'):null;
      const mods=heldMod?[...baseMods,heldMod]:baseMods;
      const movementX=lastNativePoint?x-lastNativePoint.x:0;
      const movementY=lastNativePoint?y-lastNativePoint.y:0;
      contents.sendInputEvent({type:'mouseMove',x,y,movementX,movementY,modifiers:mods});
      lastNativePoint={x,y};
      return;
    }
    if(kind==='up'||kind==='cancel'){
      const activeBtn=nativeButton||btn;
      if(kind==='up'&&!gestureMoved&&activeBtn==='left'){arm();clicks++;}
      else armedUntil=0;
      contents.sendInputEvent({type:'mouseUp',x,y,button:activeBtn,clickCount:1,modifiers:baseMods});
      lastNativePoint={x,y};
      nativeButton=null;gestureStart=null;
      return;
    }
  }
  function input(payload){
    const timing=inputTiming.begin();
    const completed=result=>{
      inputTiming.finish(timing,result?.throttled?'throttled':'accepted');
      return result;
    };
    const failed=error=>{inputTiming.finish(timing,'failed');throw error;};
    try{
      const result=deliverInput(payload,timing);
      return result&&typeof result.then==='function'?result.then(completed,failed):completed(result);
    }catch(error){return failed(error);}
  }
  function deliverInput(payload,timing){
    const context={lease:payload?.lease,generation:shareGeneration,session:cdpSession,contents:cdpContents};
    const useCdp=cdpReady&&!!context.contents&&typeof context.contents.debugger?.sendCommand==='function';
    // CDP validates the live window immediately before every physical command.
    // Repeating those synchronous remote/DOM queries here adds input latency.
    // The non-CDP path still performs its own full live validation below.
    if(!useCdp&&hardware)inputTiming.measure(timing,'hardwareValidationMs',()=>{
      if(!hardware.verify())throw Error('NATIVE_VIDEO_WINDOW_CHANGED');
    });
    const frameWindow=hardware?90:12;
    const freshAt=hardware?Math.max(lastFrameAt,hardwareHeartbeatAt):lastFrameAt;
    if(!current()||payload?.lease!==lease||!Number.isSafeInteger(payload.frame)||payload.frame<Math.max(1,frame-frameWindow)||payload.frame>frame||now()-freshAt>2000)throw Error('STALE_NATIVE_FRAME');
    const rect=useCdp?(sourceRect||frameRect):inputTiming.measure(timing,'surfaceCheckMs',()=>
      method==='compositor'?region(leaf,canvas,windowDoc,workspace)?.rect:canvas.getBoundingClientRect());
    if(!frameRect||!rect||!sameRect(sourceRect||frameRect,rect))throw Error('NATIVE_VIEW_RESIZED');
    const received=recentFrames.get(payload.frame);
    if(received){
      const stale=hardware?now()-Math.max(received.at,hardwareHeartbeatAt)>2000:now()-received.at>1000;
      if(stale||!sameRect(received.rect,sourceRect||frameRect))throw Error('STALE_NATIVE_FRAME');
    }
    const isKey=payload.kind==='key',isText=payload.kind==='text';
    if(!['down','move','up','cancel','wheel','tap','key','text'].includes(payload.kind))throw Error('INVALID_NATIVE_POINTER');
    if(!isKey&&!isText&&(!finiteUnit(payload.x)||!finiteUnit(payload.y)))throw Error('INVALID_NATIVE_POINTER');
    if(payload.kind==='wheel'&&(!Number.isFinite(payload.deltaY)||Math.abs(payload.deltaY)>1000||(payload.deltaX!==undefined&&(!Number.isFinite(payload.deltaX)||Math.abs(payload.deltaX)>1000))))throw Error('INVALID_NATIVE_WHEEL');
    if(isKey&&!mapElectronKey(payload.key))throw Error('INVALID_NATIVE_KEY');
    if(isText&&(typeof payload.text!=='string'||payload.text.length<1||payload.text.length>200||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(payload.text)))throw Error('INVALID_NATIVE_TEXT');
    if(now()-rateStart>=1000){rateStart=now();rateCount=0;}
    const maxRate=hardware?150:90;
    if(++rateCount>maxRate&&payload.kind!=='up'&&payload.kind!=='cancel'){
      if(payload.kind==='move')return {accepted:false,throttled:true};
      throw Error('NATIVE_POINTER_RATE_LIMIT');
    }
    const nativeContents=!useCdp&&shareScope==='window'?currentContents(windowDoc?.defaultView):null;
    if(useCdp||typeof nativeContents?.sendInputEvent==='function'){
      if(payload.kind==='down'){if(pressed)throw Error('POINTER_BUSY');pressed=true;}
      if(payload.kind==='up'||payload.kind==='cancel'){if(!pressed)throw Error('POINTER_NOT_ACTIVE');}
      if(payload.kind==='tap'&&pressed)throw Error('POINTER_BUSY');
      const ownLease=lease;
      try{
        const result=useCdp?cdpSendInput(payload.kind,payload,rect,context,timing):nativeSendInput(payload.kind,payload,rect,nativeContents);
        if(result&&typeof result.then==='function'){
          return result.then(()=>{
            if(lease!==ownLease||!current())throw Error('NATIVE_SHARE_CHANGED');
            if(payload.kind==='up'||payload.kind==='cancel'){pressed=false;nativeButton=null;gestureStart=null;}
            acceptedInputs++;
            return {accepted:true};
          },error=>{
            if(lease===ownLease&&(payload.kind==='down'||payload.kind==='up'||payload.kind==='cancel')){pressed=false;nativeButton=null;gestureStart=null;}
            throw error;
          });
        }
        if(payload.kind==='up'||payload.kind==='cancel'){pressed=false;nativeButton=null;gestureStart=null;}
        acceptedInputs++;
        return {accepted:true};
      }catch(error){
        if(lease===ownLease&&(payload.kind==='down'||payload.kind==='up'||payload.kind==='cancel')){pressed=false;nativeButton=null;gestureStart=null;}
        throw error;
      }
    }
    if(isKey||isText)throw Error('NATIVE_KEYBOARD_UNAVAILABLE');
    if(payload.kind==='tap'){
      if(pressed)throw Error('POINTER_BUSY');
      const p={x:payload.x,y:payload.y};pressed=true;
      try{
        if(nativeNodeTap(p)){acceptedInputs++;return {accepted:true};}
        dispatch('down',p);
        const ownLease=lease,result=dispatch('up',p);
        if(result&&typeof result.then==='function')return result.then(()=>{if(lease!==ownLease||!current())throw Error('NATIVE_SHARE_CHANGED');acceptedInputs++;return {accepted:true};});
        acceptedInputs++;return {accepted:true};
      }
      finally{pressed=false;canvasPressed=false;controlTarget=null;gestureStart=null;point=null;}
    }
    if(payload.kind==='down'){if(pressed)throw Error('POINTER_BUSY');pressed=true;}
    if(payload.kind==='up'||payload.kind==='cancel'){if(!pressed)throw Error('POINTER_NOT_ACTIVE');}
    point={x:payload.x,y:payload.y,deltaY:payload.deltaY};
    try{
      const ownLease=lease,result=dispatch(payload.kind,point);
      if(result&&typeof result.then==='function')return result.then(()=>{if(lease!==ownLease||!current())throw Error('NATIVE_SHARE_CHANGED');acceptedInputs++;return {accepted:true};});
      acceptedInputs++;
    }catch(error){pressed=false;point=null;canvasPressed=false;controlTarget=null;throw error;}finally{if(payload.kind==='up'||payload.kind==='cancel'){pressed=false;point=null;canvasPressed=false;controlTarget=null;}}
    return {accepted:true}; // Delivery only, not evidence that Obsidian opened a note.
  }
  function read(after=0){
    if(!current())throw Error('NATIVE_GRAPH_NOT_SHARED');
    // Only real delivered frames extend the lease. Failed polling must not
    // make a local approval permanent. Allow a bounded startup grace period.
    const draw=(source,w,h)=>{
      if(!w||!h)return null;
      const factor=Math.min(1,1440/w,1000/h),width=Math.max(1,Math.round(w*factor)),height=Math.max(1,Math.round(h*factor));
      if(scratch.width!==width||scratch.height!==height){scratch.width=width;scratch.height=height;}
      const ctx=scratch.getContext('2d',{willReadFrequently:true});if(!ctx)return null;
      try{
        ctx.clearRect?.(0,0,width,height);
        ctx.drawImage(source,0,0,width,height);
        const pixels=ctx.getImageData(0,0,width,height).data,first=[pixels[0],pixels[1],pixels[2],pixels[3]];
        let varied=false;
        for(let i=0;i<pixels.length;i+=4){if(pixels[i+3]>0&&(Math.abs(pixels[i]-first[0])+Math.abs(pixels[i+1]-first[1])+Math.abs(pixels[i+2]-first[2])+Math.abs(pixels[i+3]-first[3])>12)){varied=true;break;}}
        if(!varied)return null;
        const image=scratch.toDataURL('image/jpeg',.75);
        return image.startsWith('data:image/jpeg;base64,')&&image.length<=MAX_IMAGE_BYTES?{width,height,image}:null;
      }catch{return null;}
    };
    for(const track of stream.getVideoTracks()){try{track.requestFrame?.();}catch{/* requestFrame is optional */}}
    // Prefer the original canvas stream. A direct copy of exactly the same
    // canvas is allowed for a static renderer which has not emitted a frame.
    // No synthetic graph, screenshot of other content, or fabricated pixels.
    const fromVideo=video.readyState>=2?draw(video,video.videoWidth,video.videoHeight):null;
    const value=fromVideo||draw(canvas,canvas.width,canvas.height);
    if(!value){
      reason=playError?'video-play-rejected':now()-startedAt>=STARTUP_MS?'graph-frame-stalled':'waiting-first-frame';
      phase=firstFrame?'stalled':'starting';
      throw Error('NATIVE_FRAME_UNAVAILABLE');
    }
    const rect=canvas.getBoundingClientRect();frameRect={left:rect.left,top:rect.top,width:rect.width,height:rect.height};frameSurface=canvas;sourceRect=frameRect;
    lastFrameAt=now();frame++;recentFrames.set(frame,{at:lastFrameAt,rect:sourceRect});if(recentFrames.size>40)recentFrames.delete(recentFrames.keys().next().value);firstFrame=true;phase='live';reason=undefined;expiry=now()+LIVE_IDLE_MS;
    return {lease,frame,...value,selections:selections.filter(e=>e.seq>after),cursor:seq};
  }
  async function readFrame(after=0,binary=false){
    if(hardware)throw Error('NATIVE_HARDWARE_VIDEO_ACTIVE');
    if(method!=='compositor')return read(after);
    if(!current())throw Error('NATIVE_GRAPH_NOT_SHARED');
    if(capturePending)throw Error('NATIVE_CAPTURE_BUSY');
    const ownLease=lease,ownLeaf=leaf,ownCanvas=canvas;capturePending=true;
    try{
      const started=now(),opts={binary,windowDoc,workspace,validatePixels:!firstFrame||frame%60===0};
      let value;
      try{value=presentation?.take(opts);}catch{presentation?.stop();presentation=null;}
      if(!value&&presentation&&firstFrame&&now()-lastFrameAt<200)throw Error('NATIVE_FRAME_PENDING');
      if(!value)value=await captureGraph(ownLeaf,ownCanvas,()=>lease===ownLease&&current(),opts);
      lastCaptureMs=Math.max(0,now()-started);
      if(value.presentation)renderedFrames++;
      if(lease!==ownLease||!current())throw Error('GRAPH_CAPTURE_TARGET_CHANGED');
      frameRect=value.rect;sourceRect=value.sourceRect;frameSurface=value.surface;
      // Native settings metadata is not video data. Keep its layout queries
      // off the per-frame hot path; every mutation still validates live DOM.
      if(!firstFrame||now()-controlsAt>=200){
        const controls=nativeControls(frameSurface,sourceRect,el=>{let id=controlIds.get(el);if(!id){id=randomBytes(12).toString('base64url');controlIds.set(el,id);}return id;});
        controlBindings=controls.bindings;controlSnapshot=controls.items;controlsAt=now();
      }
      lastFrameAt=now();frame++;recentFrames.set(frame,{at:lastFrameAt,rect:sourceRect});if(recentFrames.size>40)recentFrames.delete(recentFrames.keys().next().value);firstFrame=true;phase='live';reason=undefined;expiry=now()+LIVE_IDLE_MS;
      return {lease,frame,width:value.width,height:value.height,...(binary?{bytes:value.bytes}:{image:value.image}),method:'compositor',scope:shareScope,capturedAt:value.capturedAt||started,captureMs:lastCaptureMs,presentation:!!value.presentation,controls:controlSnapshot,selections:selections.filter(e=>e.seq>after),cursor:seq};
    }catch(error){
      if(lease===ownLease&&error?.message!=='NATIVE_FRAME_PENDING'){
        const safe=['GRAPH_SURFACE_OBSCURED','GRAPH_COMPOSITOR_UNAVAILABLE','GRAPH_CAPTURE_EMPTY','GRAPH_CAPTURE_BLANK','GRAPH_CAPTURE_SIZE_INVALID','GRAPH_CAPTURE_TARGET_CHANGED','WINDOW_UNAVAILABLE','WINDOW_GEOMETRY_UNAVAILABLE','WINDOW_PASSWORD_VISIBLE','WINDOW_FILE_INPUT_VISIBLE','WINDOW_EMBEDDED_CONTENT_VISIBLE','WINDOW_DIALOG_VISIBLE','WINDOW_PROMPT_VISIBLE','WINDOW_SUGGESTION_VISIBLE'];
        reason=safe.includes(error?.message)?error.message.toLowerCase().replace(/_/g,'-'):'graph-compositor-failed';
        phase=firstFrame?'stalled':'starting';
      }
      throw error;
    }finally{if(lease===ownLease)capturePending=false;}
  }
  function hardwareFrame(header,after=0){
    if(!hardware||!current())throw Error('NATIVE_VIDEO_NOT_APPROVED');
    const target=windowRegion(windowDoc,workspace);
    if(!target)throw Error('NATIVE_VIDEO_SURFACE_BLOCKED');
    if(now()-hardwareGeometryChecked>=200||!hardwareGeometryChecked){
      if(!hardware.verify())throw Error('NATIVE_VIDEO_WINDOW_CHANGED');
      hardwareGeometryChecked=now();
    }
    if(Math.abs(header.width/header.height-target.rect.width/target.rect.height)>.02)throw Error('NATIVE_VIDEO_GEOMETRY_MISMATCH');
    frameRect=target.rect;sourceRect=target.rect;frameSurface=target.surface;
    if(!firstFrame||now()-controlsAt>=250){
      const controls=nativeControls(frameSurface,sourceRect,el=>{let id=controlIds.get(el);if(!id){id=randomBytes(12).toString('base64url');controlIds.set(el,id);}return id;});
      controlBindings=controls.bindings;controlSnapshot=controls.items;controlsAt=now();
    }
    lastFrameAt=now();hardwareHeartbeatAt=lastFrameAt;frame++;recentFrames.set(frame,{at:lastFrameAt,rect:sourceRect});
    if(recentFrames.size>120)recentFrames.delete(recentFrames.keys().next().value);
    firstFrame=true;phase='live';reason=undefined;expiry=now()+LIVE_IDLE_MS;
    lastVideoSize=[header.width,header.height];
    lastCaptureMs=Math.max(0,header.encodedAt-header.capturedAt);
    return {lease,frame,width:header.width,height:header.height,scope:'window',method:'compositor',capturedAt:header.capturedAt,captureMs:lastCaptureMs,controls:controlSnapshot,selections:selections.filter(e=>e.seq>after),cursor:seq};
  }
  function hardwareHeartbeat(){
    if(!hardware||!current()||!firstFrame)return false;
    if(!hardware.verify()||!windowRegion(windowDoc,workspace))return false;
    hardwareHeartbeatAt=now();
    expiry=now()+LIVE_IDLE_MS;
    return true;
  }
  function hardwareSelection(){return current()&&hardware&&hardware.verify()?hardware:null;}
  function setControl(payload){
    if(hardware&&!hardware.verify())throw Error('NATIVE_VIDEO_WINDOW_CHANGED');
    const frameWindow=hardware?90:12;
    const freshAt=hardware?Math.max(lastFrameAt,hardwareHeartbeatAt):lastFrameAt;
    if(method!=='compositor'||!current()||payload?.lease!==lease||!Number.isSafeInteger(payload.frame)||payload.frame<Math.max(1,frame-frameWindow)||payload.frame>frame||now()-freshAt>2000||pressed)throw Error('STALE_GRAPH_CONTROL');
    if(typeof payload.id!=='string'||!/^[A-Za-z0-9_-]{16}$/.test(payload.id))throw Error('GRAPH_CONTROL_ID_INVALID');
    const target=region(leaf,canvas,windowDoc,workspace);
    if(!target||target.surface!==frameSurface||!sameRect(sourceRect,target.rect))throw Error('GRAPH_CONTROL_CHANGED');
    const binding=controlBindings.get(payload.id);if(!binding)throw Error('GRAPH_CONTROL_CHANGED');
    if(now()-rateStart>=1000){rateStart=now();rateCount=0;}
    if(++rateCount>(hardware?150:90))throw Error('NATIVE_POINTER_RATE_LIMIT');
    const value=setNativeControl(frameSurface,sourceRect,binding,payload.value);controlChanges++;controlsAt=0;
    return {accepted:true,value};
  }
  function events(after=0){
    current();
    const source=lease?{lease,selections,cursor:seq}:retired&&retired.until>=now()?retired:null;
    return source?{lease:source.lease,selections:source.selections.filter(e=>e.seq>after),cursor:source.cursor,active:!!lease}:{lease:null,selections:[],cursor:0,active:false};
  }
  return {start,stop,status,readiness,failure,read,readFrame,hardwareFrame,hardwareHeartbeat,hardwareSelection,input,setControl,onFile,events};
}
module.exports={createNativeView,activeGraphLeaf,appWindowDocument,graphCanvas,finiteUnit};
