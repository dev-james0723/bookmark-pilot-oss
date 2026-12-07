/* eslint-disable @typescript-eslint/no-require-imports */
// Use the selected Graph view's own Electron compositor, not the OS desktop.
// Only locally approved graph pixels may leave this module.
const MAX_IMAGE=1500000;
const OVERLAYS='.modal-container,.modal,.prompt,.menu,.popover,.suggestion-container';
const CONTROL_ROOT='.graph-controls,.graph-controls-container,.graph-control-section,.graph-controls-button,.graph-control-section-header';
const SAFE_INPUTS=new Set(['text','search','range','checkbox','color']);
const isRect=r=>r&&[r.left,r.top,r.width,r.height].every(Number.isFinite)&&r.width>20&&r.height>20;
const overlaps=(a,b)=>a.left<b.left+b.width&&a.left+a.width>b.left&&a.top<b.top+b.height&&a.top+a.height>b.top;
function graphSurface(leaf,canvas){
  const root=leaf?.view?.containerEl;
  if(!root?.isConnected||!canvas?.isConnected||!root.contains?.(canvas))return null;
  const content=canvas.closest?.('.view-content');
  return content&&root.contains(content)?content:canvas;
}
function region(leaf,canvas,windowDoc=null,workspace=null){
  if(windowDoc)return windowRegion(windowDoc,workspace);
  const surface=graphSurface(leaf,canvas);
  if(!surface)return null;
  const document=canvas.ownerDocument,win=document?.defaultView;
  const r=surface.getBoundingClientRect();
  if(!win||!isRect(r)||r.left<0||r.top<0||r.left+r.width>win.innerWidth+0.5||r.top+r.height>win.innerHeight+0.5)return null;
  // A modal or popup may contain unrelated private data. Pause rather than
  // capture it. Never widen the capture rectangle to make a capture succeed.
  for(const el of document.querySelectorAll(OVERLAYS)){
    const b=el.getBoundingClientRect();
    if(!surface.contains(el)&&b.width>0&&b.height>0&&overlaps(r,b)&&win.getComputedStyle(el).visibility!=='hidden'&&win.getComputedStyle(el).display!=='none')return null;
  }
  for(const x of [.02,.25,.5,.75,.98])for(const y of [.02,.25,.5,.75,.98]){
    const hit=document.elementFromPoint(r.left+r.width*x,r.top+r.height*y);
    if(!hit||!surface.contains(hit)&&hit!==surface)return null;
  }
  return {surface,rect:{left:r.left,top:r.top,width:r.width,height:r.height},win};
}
// Whole-window mode is a distinct, explicit local approval. The original
// renderer document is pinned; a different window, login or file dialog is
// never substituted for it. Pause while a sensitive form/dialog is visible.
// Report only fixed categories, never a dialog's text, fields or note data.
// An invisible cached overlay must not block an otherwise approved window.
// Do not rely on pointer-events: a visible noninteractive overlay can
// still contain sensitive pixels.
function visibleOverlay(el,win,rect){
  if(!el?.isConnected)return false;
  const r=el.getBoundingClientRect();
  if(r.width<=0||r.height<=0||!overlaps(rect,r))return false;
  const own=win.getComputedStyle(el);
  if(own.visibility==='hidden'||own.visibility==='collapse')return false;
  for(let node=el;node;node=node.parentElement){
    const style=win.getComputedStyle(node);
    if(style.display==='none'||Number(style.opacity)===0||style.contentVisibility==='hidden')return false;
  }
  return true;
}
// Obsidian desktop 1.15.1 renders its core Graph in an about:blank
// iframe, with a sibling canvas that receives native pointer events.
// Trust only the exact renderer-owned frame of a live graph leaf, never
// an iframe merely because its URL or CSS class looks similar.
function isNativeGraphFrame(frame,workspace,document){
  try{
    if(!frame?.isConnected||frame.ownerDocument!==document||frame.tagName!=='IFRAME'||frame.hasAttribute('srcdoc')||frame.hasAttribute('sandbox'))return false;
    const src=frame.getAttribute('src');
    if(src!==null&&src!==''&&src!=='about:blank')return false;
    const leaves=new Set([workspace?.activeLeaf,...['graph','localgraph'].flatMap(type=>workspace?.getLeavesOfType?.(type)||[])]);
    for(const leaf of leaves){
      const view=leaf?.view,renderer=view?.renderer;
      if(!['graph','localgraph'].includes(view?.getViewType?.())||!renderer||renderer.destroyed||renderer.iframeEl!==frame)continue;
      const root=view.containerEl,host=renderer.containerEl,interactive=renderer.interactiveEl;
      if(!root?.isConnected||root.ownerDocument!==document||!root.contains(host)||frame.parentElement!==host||interactive?.tagName!=='CANVAS'||!interactive.isConnected||interactive.parentElement!==host)continue;
      const inner=frame.contentDocument;
      if(!inner||inner.URL!=='about:blank'||frame.contentWindow?.frameElement!==frame||inner.body?.children.length!==1||inner.body.firstElementChild?.tagName!=='CANVAS')continue;
      if(inner.querySelector('iframe,frame,webview,input,textarea,select,form,object,embed,video,audio,script'))continue;
      return true;
    }
    return false;
  }catch{return false;}
}
function windowState(document,workspace){
  const win=document?.defaultView,surface=document?.documentElement;
  if(!win||!surface?.isConnected||win.closed||win.document!==document)return {reason:'WINDOW_UNAVAILABLE'};
  const rect={left:0,top:0,width:win.innerWidth,height:win.innerHeight};
  if(!isRect(rect))return {reason:'WINDOW_GEOMETRY_UNAVAILABLE'};
  const checks=[
    ['input[type="password"]','WINDOW_PASSWORD_VISIBLE'],
    ['input[type="file"]','WINDOW_FILE_INPUT_VISIBLE'],
    ['iframe,webview,embed,object,frame','WINDOW_EMBEDDED_CONTENT_VISIBLE'],
    ['.modal-container','WINDOW_DIALOG_VISIBLE'],
    ['.prompt','WINDOW_PROMPT_VISIBLE']
  ];
  for(const [selector,reason] of checks){
    for(const el of document.querySelectorAll(selector)){
      if(visibleOverlay(el,win,rect)){
        if(el.tagName==='IFRAME'&&isNativeGraphFrame(el,workspace,document))continue;
        return {reason};
      }
    }
  }
  return {target:{surface,rect,win}};
}
function windowRegion(document,workspace){return windowState(document,workspace).target||null;}
function windowBlockReason(document,workspace){return windowState(document,workspace).reason||null;}
function currentContents(win){
  // Obsidian already exposes the Electron current-webContents interface.
  // Do not request a different BrowserWindow, debug port, or new privilege.
  const contents=win?.electron?.remote?.getCurrentWebContents?.();
  return contents&&typeof contents.capturePage==='function'?contents:null;
}
function sameRect(a,b){return a&&b&&['left','top','width','height'].every(k=>Math.abs(a[k]-b[k])<1.5);}
function compositorAvailable(leaf,canvas){
  try{return !!currentContents(canvas?.ownerDocument?.defaultView)&&!!graphSurface(leaf,canvas);}catch{return false;}
}
async function captureGraph(leaf,canvas,stillCurrent,options={}){
  const target=region(leaf,canvas,options.windowDoc,options.workspace);
  if(!target)throw Error(options.windowDoc?(windowBlockReason(options.windowDoc,options.workspace)||'GRAPH_SURFACE_OBSCURED'):'GRAPH_SURFACE_OBSCURED');
  const contents=currentContents(target.win);
  if(!contents)throw Error('GRAPH_COMPOSITOR_UNAVAILABLE');
  const z=contents.getZoomFactor?.()??1;
  if(!Number.isFinite(z)||z<=0||z>4)throw Error('GRAPH_ZOOM_UNAVAILABLE');
  const r=target.rect;
  // Electron's capture rectangle is in device-independent pixels. Round
  // inward and map input to precisely the rectangle that was captured.
  const x=Math.ceil(r.left*z),y=Math.ceil(r.top*z),right=Math.floor((r.left+r.width)*z),bottom=Math.floor((r.top+r.height)*z);
  const clip={x,y,width:right-x,height:bottom-y};
  if(clip.width<20||clip.height<20)throw Error('GRAPH_CAPTURE_RECT_INVALID');
  let image=await contents.capturePage(clip,{stayHidden:true,stayAwake:false});
  // Discard a result if consent expired or the selected leaf changed.
  const after=region(leaf,canvas,options.windowDoc,options.workspace);
  if(!stillCurrent()||!after||after.surface!==target.surface||!sameRect(r,after.rect)||(contents.getZoomFactor?.()??1)!==z)throw Error('GRAPH_CAPTURE_TARGET_CHANGED');
  if(!image||image.isEmpty?.())throw Error('GRAPH_CAPTURE_EMPTY');
  let size=image.getSize();
  if(!size||size.width<=0||size.height<=0||Math.abs(size.width/size.height-clip.width/clip.height)>.04)throw Error('GRAPH_CAPTURE_SIZE_INVALID');
  const factor=Math.min(1,1440/size.width,1000/size.height);
  if(factor<1){image=image.resize({width:Math.max(1,Math.round(size.width*factor)),height:Math.max(1,Math.round(size.height*factor)),quality:'good'});size=image.getSize();}
  const encoded=encodeFrame(image,options);
  return {...encoded,rect:{left:x/z,top:y/z,width:clip.width/z,height:clip.height/z},sourceRect:r,surface:target.surface};
}
function encodeFrame(image,{binary=false,validatePixels=true}={}){
  if(!image||image.isEmpty?.())throw Error('GRAPH_CAPTURE_EMPTY');
  let size=image.getSize();
  const factor=Math.min(1,1440/size.width,1000/size.height);
  if(factor<1){image=image.resize({width:Math.max(1,Math.round(size.width*factor)),height:Math.max(1,Math.round(size.height*factor)),quality:'good'});size=image.getSize();}
  if(validatePixels){
    const bytes=image.toBitmap?.();
    if(!bytes||bytes.length<16||bytes.length%4!==0)throw Error('GRAPH_CAPTURE_PIXELS_UNAVAILABLE');
    let varied=false;
    const stride=Math.max(4,Math.floor(bytes.length/40000/4)*4);
    for(let i=0;i<bytes.length-3;i+=stride){
      if(Math.abs(bytes[i]-bytes[0])+Math.abs(bytes[i+1]-bytes[1])+Math.abs(bytes[i+2]-bytes[2])>12){varied=true;break;}
    }
    if(!varied)throw Error('GRAPH_CAPTURE_BLANK');
  }
  const encoded=image.toJPEG(76);
  if(!encoded||!encoded.length)throw Error('GRAPH_CAPTURE_EMPTY');
  const bytes=Buffer.from(encoded);
  if(bytes.length>1000000)throw Error('GRAPH_CAPTURE_TOO_LARGE');
  return {width:size.width,height:size.height,...(binary?{bytes}:{image:'data:image/jpeg;base64,'+bytes.toString('base64')})};
}
// Presentation callbacks deliver the same native compositor image. No new
// renderer or screen-capture permission is installed. Keep only the newest
// frame; fallback to bounded capturePage if subscription isn't supported.
function createPresentationFeed(document,workspace){
  const contents=currentContents(document?.defaultView);
  if(!contents||typeof contents.beginFrameSubscription!=='function'||typeof contents.endFrameSubscription!=='function')return null;
  let latest=null,stopped=false,serial=0,seen=0;
  let enabled=false;
  try{
    contents.beginFrameSubscription(false,image=>{
      if(stopped)return;
      try{
        const target=windowRegion(document,workspace);
        if(!target){latest=null;return;}
        const now=Date.now();
        if(latest&&now-latest.at<25)return;
        // Keep at most one native image reference; don't encode on the callback.
        latest={image,at:now,rect:target.rect,serial:++serial,zoom:contents.getZoomFactor?.()??1};
      }catch{latest=null;}
    });
    enabled=true;
  }catch{return null;}
  return {
    take(options){
      const item=latest,target=windowRegion(document,workspace);
      if(!item||item.serial===seen||Date.now()-item.at>500||!target||!sameRect(target.rect,item.rect)||(contents.getZoomFactor?.()??1)!==item.zoom)return null;
      seen=item.serial;
      const size=item.image.getSize();
      if(!size?.width||!size?.height||Math.abs(size.width/size.height-target.rect.width/target.rect.height)>.04)return null;
      const value=encodeFrame(item.image,options);
      return {...value,rect:target.rect,sourceRect:target.rect,surface:target.surface,capturedAt:item.at,presentation:true};
    },
    stop(){stopped=true;latest=null;if(enabled){enabled=false;try{contents.endFrameSubscription();}catch{/* window may already be closed */}}}
  };
}
function graphControl(surface,target){
  if(!target||!surface?.contains(target)||!target.closest)return null;
  const section=target.closest(CONTROL_ROOT);
  if(!section||!surface.contains(section))return null;
  const control=target.closest('button,input,select,[role="button"],[role="checkbox"],.clickable-icon,.checkbox-container,.graph-control-section-header,.graph-controls-button');
  if(!control||!section.contains(control)&&control!==section||control.disabled||control.getAttribute?.('aria-disabled')==='true')return null;
  if(control.tagName==='INPUT'&&!SAFE_INPUTS.has(control.type))return null;
  if(control.tagName==='BUTTON'&&control.type==='submit'&&control.form)return null;
  return control;
}
function visibleControl(surface,el,rect){
  if(graphControl(surface,el)!==el||!el.isConnected)return false;
  const b=el.getBoundingClientRect(),doc=el.ownerDocument;
  if(b.width<=1||b.height<=1||b.left<rect.left-1||b.top<rect.top-1||b.left+b.width>rect.left+rect.width+1||b.top+b.height>rect.top+rect.height+1)return false;
  const hit=doc.elementFromPoint(b.left+b.width/2,b.top+b.height/2);
  return hit===el||el.contains(hit);
}
function nativeControls(surface,rect,idFor){
  const items=[],bindings=new Map();
  for(const el of surface.querySelectorAll('input,select')){
    if(items.length>=48||!visibleControl(surface,el,rect))continue;
    const label=String(el.getAttribute('aria-label')||el.closest('.setting-item')?.querySelector('.setting-item-name')?.textContent||el.placeholder||el.getAttribute('title')||'').trim().replace(/\s+/g,' ').slice(0,100);
    const kind=el.tagName==='SELECT'?'select':el.type==='search'?'text':el.type;
    if(!label||!['text','range','checkbox','color','select'].includes(kind))continue;
    const id=idFor(el);
    const descriptor={id,label,kind,value:kind==='checkbox'?String(el.checked):String(el.value).slice(0,512)};
    if(kind==='range'){
      const min=Number(el.min||0),max=Number(el.max||100),step=Number(el.step||1);
      if(!Number.isFinite(min)||!Number.isFinite(max)||max<=min)continue;
      Object.assign(descriptor,{min,max,step:Number.isFinite(step)&&step>0?step:1});
    }
    if(kind==='select'){
      const options=[...el.options].filter(o=>!o.disabled).slice(0,40).map(o=>({value:String(o.value).slice(0,200),label:String(o.textContent||o.label||o.value).trim().slice(0,100)}));
      if(!options.length)continue;descriptor.options=options;
    }
    items.push(descriptor);bindings.set(id,{el,descriptor});
  }
  return {items,bindings};
}
function setNativeControl(surface,rect,binding,value){
  if(typeof value!=='string'||value.length>512||/[\u0000-\u001f]/.test(value))throw Error('GRAPH_CONTROL_VALUE_INVALID');
  const {el,descriptor:d}=binding;
  if(!visibleControl(surface,el,rect))throw Error('GRAPH_CONTROL_CHANGED');
  const view=el.ownerDocument.defaultView;
  if(d.kind==='checkbox'){
    if(value!=='true'&&value!=='false')throw Error('GRAPH_CONTROL_VALUE_INVALID');
    if(el.checked!==(value==='true'))el.click();
    return String(el.checked);
  }
  if(d.kind==='range'){
    const n=Number(value);if(!Number.isFinite(n)||n<d.min||n>d.max)throw Error('GRAPH_CONTROL_VALUE_INVALID');
    value=String(Math.max(d.min,Math.min(d.max,d.min+Math.round((n-d.min)/d.step)*d.step)));
  }else if(d.kind==='color'){
    if(!/^#[0-9a-f]{6}$/i.test(value))throw Error('GRAPH_CONTROL_VALUE_INVALID');
  }else if(d.kind==='select'){
    if(!d.options.some(o=>o.value===value)||![...el.options].some(o=>!o.disabled&&o.value===value))throw Error('GRAPH_CONTROL_VALUE_INVALID');
  }else if(d.kind!=='text')throw Error('GRAPH_CONTROL_VALUE_INVALID');
  el.value=value;
  el.dispatchEvent(new view.Event('input',{bubbles:true}));
  el.dispatchEvent(new view.Event('change',{bubbles:true}));
  return String(el.value).slice(0,512);
}
module.exports={graphSurface,region,windowRegion,windowBlockReason,isNativeGraphFrame,visibleOverlay,currentContents,compositorAvailable,captureGraph,createPresentationFeed,graphControl,sameRect,nativeControls,setNativeControl};
