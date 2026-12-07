import {describe,expect,it} from 'vitest';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import {H264PacketParser} from '../lib/obsidian-native-h264';
import {parseNativeFrameMetadata} from '../lib/obsidian-frame-stream';
const require=createRequire(import.meta.url);
const {HostPacketParser,wirePacket,sameBounds,serveHardwareVideo}=require('../integrations/obsidian-bookmark-pilot/native-video-host.cjs');
const header={version:1,sequence:1,width:1382,height:1080,keyframe:true,timestampUs:10,capturedAt:100,encodedAt:105};
const raw=Buffer.from([0,0,0,1,0x65,3]);
function hostPacket(h=header){
  const meta=Buffer.from(JSON.stringify(h)),p=Buffer.alloc(8);
  p.writeUInt32BE(meta.length);p.writeUInt32BE(raw.length,4);
  return Buffer.concat([p,meta,raw]);
}
describe('native hardware video transport and exact window identity',()=>{
  it('preserves access units across arbitrary pipe fragmentation',()=>{
    const p=new HostPacketParser(),seen:Array<{header:{sequence:number};bytes:Buffer}>=[];
    const bytes=Buffer.concat([hostPacket(),hostPacket({...header,sequence:2,timestampUs:20})]);
    for(let i=0;i<bytes.length;i+=5)p.push(bytes.subarray(i,i+5),(v:typeof seen[number])=>seen.push(v));
    expect(seen.map(x=>x.header.sequence)).toEqual([1,2]);
    expect(seen.every(x=>x.bytes.equals(raw))).toBe(true);
  });
  it('rejects duplicate and oversized packets; window matching is never approximate beyond one point',()=>{
    const p=new HostPacketParser();p.push(hostPacket(),()=>{});
    expect(()=>p.push(hostPacket(),()=>{})).toThrow('NATIVE_VIDEO_INVALID_METADATA');
    const bad=Buffer.alloc(8);bad.writeUInt32BE(2049);bad.writeUInt32BE(5,4);
    expect(()=>new HostPacketParser().push(bad,()=>{})).toThrow('NATIVE_VIDEO_INVALID_PACKET');
    const b={x:138,y:156,width:1024,height:800};
    expect(sameBounds(b,{...b,width:1024.5})).toBe(true);
    expect(sameBounds(b,{...b,width:1026})).toBe(false);
    expect(sameBounds(b,{...b,x:NaN})).toBe(false);
  });
  it('binds encoded frame to the same validated native interaction metadata',()=>{
    const native={lease:'L'.repeat(24),frame:9,width:1382,height:1080,scope:'window',method:'compositor',capturedAt:100,captureMs:5,controls:[],selections:[],cursor:0};
    const p=new H264PacketParser();
    let count=0;
    p.push(wirePacket(header,raw,native),packet=>{
      const metadata=parseNativeFrameMetadata(packet.header.native,true);
      expect(metadata).toMatchObject({frame:9,width:1382,height:1080,lease:'L'.repeat(24)});
      expect([...packet.bytes]).toEqual([...raw]);count++;
      expect(()=>parseNativeFrameMetadata(packet.header.native)).toThrow('invalid-native-frame');
    });
    expect(count).toBe(1);
  });
  it('supports hardware heartbeat for static windows, 60fps drag with setPointerCapture guard, sidebar-offset wheel zoom, resize rejection, and safe tab/history navigation',async()=>{
    const {createNativeView}=require('../integrations/obsidian-bookmark-pilot/native-view.cjs');
    let now=10_000,winW=1200,winH=800,verified=true,captureThrown=0,panActive=false,tabClicks=0,backClicks=0,closeClicks=0;
    const wheelOffsets:Array<{offsetX:number;offsetY:number;deltaY:number}>=[];
    class FakeEvent{constructor(public type:string,params:Record<string,unknown>={}){Object.assign(this,params);}}
    const makeEl=(tag:string,classes:string[],rect:{left:number;top:number;width:number;height:number},extra:Record<string,unknown>={})=>{
      const listeners=new Map<string,Array<(e:FakeEvent)=>void>>();
      const el:Record<string,unknown>={
        tagName:tag.toUpperCase(),isConnected:true,width:rect.width,height:rect.height,
        getBoundingClientRect:()=>rect,
        contains:(other:unknown)=>other===el,
        matches:(sel:string)=>sel.split(',').some(s=>{
          const t=s.trim();
          if(t.startsWith('.'))return classes.includes(t.slice(1));
          return false;
        }),
        closest:(sel:string)=>{
          for(const s of sel.split(',')){
            const t=s.trim();
            if(t==='.view-header-nav-buttons .clickable-icon'&&extra.inNavButtons&&classes.includes('clickable-icon'))return el;
            if(t==='.workspace-leaf-content'&&extra.inLeaf)return el;
            if(t.startsWith('.')&&classes.includes(t.slice(1)))return el;
          }
          return null;
        },
        addEventListener:(name:string,fn:(e:FakeEvent)=>void)=>{const list=listeners.get(name)||[];list.push(fn);listeners.set(name,list);},
        removeEventListener:(name:string,fn:(e:FakeEvent)=>void)=>{listeners.set(name,(listeners.get(name)||[]).filter(f=>f!==fn));},
        dispatchEvent:(e:FakeEvent)=>{(listeners.get(e.type)||[]).forEach(fn=>fn(e));return true;},
        click:()=>{if(typeof extra.onClick==='function')(extra.onClick as ()=>void)();},
        ...extra
      };
      return el;
    };
    const canvasRect={left:240,top:40,width:960,height:760};
    const canvas=makeEl('canvas',['graph-canvas'],canvasRect,{
      setPointerCapture:()=>{captureThrown++;throw new Error('NotFoundError');},
      releasePointerCapture:()=>{throw new Error('NotFoundError');}
    });
    (canvas.addEventListener as (n:string,fn:(e:FakeEvent)=>void)=>void)('pointerdown',e=>{
      (canvas.setPointerCapture as (id:number)=>void)((e as unknown as {pointerId:number}).pointerId);
      panActive=true;
    });
    (canvas.addEventListener as (n:string,fn:(e:FakeEvent)=>void)=>void)('wheel',e=>{
      const w=e as unknown as {offsetX:number;offsetY:number;deltaY:number};
      wheelOffsets.push({offsetX:w.offsetX,offsetY:w.offsetY,deltaY:w.deltaY});
    });
    const tab=makeEl('div',['workspace-tab-header'],{left:0,top:0,width:120,height:32},{onClick:()=>{tabClicks++;}});
    const tabClose=makeEl('div',['workspace-tab-header-inner-close-button'],{left:100,top:0,width:20,height:32},{
      closest:(sel:string)=>sel.includes('.workspace-tab-header-inner-close-button')?tabClose:sel.includes('.workspace-tab-header')?tab:null,
      onClick:()=>{closeClicks++;}
    });
    const backBtn=makeEl('button',['clickable-icon'],{left:250,top:8,width:24,height:24},{inNavButtons:true,inLeaf:true,onClick:()=>{backClicks++;}});
    const root=makeEl('div',['view-content'],{left:0,top:0,width:1200,height:800},{
      contains:(other:unknown)=>[root,canvas,tab,tabClose,backBtn].includes(other as Record<string,unknown>),
      querySelectorAll:()=>[]
    });
    let hitTarget:Record<string,unknown>=canvas;
    const win={
      closed:false,get innerWidth(){return winW;},get innerHeight(){return winH;},
      PointerEvent:FakeEvent,MouseEvent:FakeEvent,WheelEvent:FakeEvent,Event:FakeEvent,
      getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',contentVisibility:'visible'}),
      electron:{remote:{getCurrentWebContents:()=>({capturePage:async()=>null,getZoomFactor:()=>1})}},
      document:null as unknown
    };
    const doc={
      defaultView:win,documentElement:root,
      querySelectorAll:()=>[],
      createElement:()=>({}),
      elementFromPoint:()=>hitTarget
    };
    win.document=doc;
    canvas.ownerDocument=doc;root.ownerDocument=doc;tab.ownerDocument=doc;tabClose.ownerDocument=doc;backBtn.ownerDocument=doc;
    const leaf={view:{getViewType:()=>'graph',containerEl:root,renderer:{interactiveEl:canvas}}};
    const workspace={activeLeaf:leaf,getLeavesOfType:(k:string)=>k==='graph'?[leaf]:[]};
    const view=createNativeView({workspace,doc,now:()=>now});
    const hwSelection={verify:()=>verified,bounds:{x:0,y:0,width:winW,height:winH}};
    try{
      await view.start(null,'window',doc,hwSelection);
      let meta=view.hardwareFrame({sequence:1,width:1200,height:800,capturedAt:now,encodedAt:now+3},0);
      // Advance 30 frames at 60fps: frame-12 would reject, hardware 90-frame window accepts.
      const firstFrame=meta.frame;
      for(let i=2;i<=32;i++){now+=16;meta=view.hardwareFrame({sequence:i,width:1200,height:800,capturedAt:now,encodedAt:now+3},0);}
      // Drag across canvas: setPointerCapture must not throw, and panActive must become true.
      expect(view.input({lease:meta.lease,frame:firstFrame,kind:'down',x:.5,y:.5})).toEqual({accepted:true});
      expect(panActive).toBe(true);
      expect(captureThrown).toBe(0);
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'move',x:1,y:1})).toEqual({accepted:true});
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'up',x:1,y:1})).toEqual({accepted:true});
      // Static window > 1.5s stays interactive when hardwareHeartbeat confirms live stream.
      now+=1600;
      expect(view.hardwareHeartbeat()).toBe(true);
      // Wheel zoom maps offsetX/offsetY relative to interactiveEl (240px sidebar offset).
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'wheel',x:.5,y:.5,deltaY:-120})).toEqual({accepted:true});
      expect(wheelOffsets).toEqual([{offsetX:360,offsetY:360,deltaY:-120}]);
      // Tab header & back button navigation work; close button is rejected.
      hitTarget=tab;
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'tap',x:.05,y:.02})).toEqual({accepted:true});
      expect(tabClicks).toBe(1);
      hitTarget=backBtn;
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'tap',x:.22,y:.02})).toEqual({accepted:true});
      expect(backClicks).toBe(1);
      hitTarget=tabClose;
      expect(()=>view.input({lease:meta.lease,frame:meta.frame,kind:'tap',x:.09,y:.02})).toThrow('GRAPH_CONTROL_UNSUPPORTED');
      expect(closeClicks).toBe(0);
      // Window resize rejects stale-geometry input until a frame matching the new size arrives.
      hitTarget=canvas;
      winW=1000;winH=700;
      expect(()=>view.input({lease:meta.lease,frame:meta.frame,kind:'tap',x:.5,y:.5})).toThrow('NATIVE_VIEW_RESIZED');
      // New frame matching the resized aspect ratio immediately restores exact input.
      now+=20;
      const resized=view.hardwareFrame({sequence:33,width:1000,height:700,capturedAt:now,encodedAt:now+3},0);
      expect(view.input({lease:resized.lease,frame:resized.frame,kind:'tap',x:.5,y:.5})).toEqual({accepted:true});
      // Unverified selection immediately rejects.
      verified=false;
      expect(()=>view.input({lease:resized.lease,frame:resized.frame,kind:'tap',x:.5,y:.5})).toThrow('NATIVE_VIDEO_WINDOW_CHANGED');
    }finally{view.stop();}
  });
  it('serveHardwareVideo respawns monotonically on resize, pauses and resumes around sensitive blocks, and rejects tampered helper on respawn',async()=>{
    let clock=10_000,curW=1200,curH=800,blockedReason:string|undefined,binaryValid=true;
    let active=true,heartbeats=0,stops=0;
    const lease='L'.repeat(24);
    const spawned:Array<{
      args:string[];stdout:EventEmitter;stderr:{resume:()=>void};
      stdin:EventEmitter&{ended:boolean;writes:string[];write:(s:string)=>void;end:()=>void};
      exitCode:number|null;signalCode:string|null;killed:string[];
      kill:(sig:string)=>void;emitClose:()=>void;
    }&EventEmitter>=[];
    const fakeSpawn=(_bin:string,args:string[])=>{
      const child=Object.assign(new EventEmitter(),{
        args,stdout:new EventEmitter(),stderr:{resume:()=>{}},
        stdin:Object.assign(new EventEmitter(),{ended:false,writes:[] as string[],write(s:string){this.writes.push(s);},end(){this.ended=true;}}),
        exitCode:null as number|null,signalCode:null as string|null,killed:[] as string[],
        kill(sig:string){this.killed.push(sig);this.signalCode=sig;},
        emitClose(){this.exitCode=0;this.emit('close',0);}
      });
      spawned.push(child);
      return child;
    };
    const written:Buffer[]=[];
    const res=Object.assign(new EventEmitter(),{
      destroyed:false,writableEnded:false,writableLength:0,headersSent:false,
      writeHead:()=>{res.headersSent=true;},
      flushHeaders:()=>{},
      write:(b:Buffer)=>{written.push(b);return true;},
      end:()=>{res.writableEnded=true;}
    });
    let frameNum=0;
    const view={
      status:(diag=true)=>({active,lease,transport:'h264-v1',reason:diag?blockedReason:undefined}),
      hardwareFrame:(h:{width:number;height:number;capturedAt:number;encodedAt:number})=>{
        if(blockedReason)throw Error('NATIVE_VIDEO_SURFACE_BLOCKED');
        if(Math.abs(h.width/h.height-curW/curH)>0.02)throw Error('NATIVE_VIDEO_GEOMETRY_MISMATCH');
        return {lease,frame:++frameNum,width:h.width,height:h.height,scope:'window',method:'compositor',capturedAt:h.capturedAt,captureMs:1,controls:[],selections:[],cursor:0};
      },
      hardwareHeartbeat:()=>{heartbeats++;return true;},
      stop:()=>{active=false;stops++;}
    };
    const selection={
      binary:'/fake/helper',windowId:42,pid:999,
      bounds:{x:0,y:0,width:1200,height:800},
      geometry:()=>({bounds:{x:0,y:0,width:curW,height:curH},content:{x:0,y:0,width:curW,height:curH},zoom:1}),
      verify:()=>true,
      verifyBinary:()=>binaryValid
    };
    const pkt=(seq:number,w:number,h:number,keyframe:boolean,ts:number,cap:number)=>{
      const meta=Buffer.from(JSON.stringify({version:1,sequence:seq,width:w,height:h,keyframe,timestampUs:ts,capturedAt:cap,encodedAt:cap+2}));
      const prefix=Buffer.alloc(8);prefix.writeUInt32BE(meta.length);prefix.writeUInt32BE(raw.length,4);
      return Buffer.concat([prefix,meta,raw]);
    };
    const serve=serveHardwareVideo(res,{selection,view,valid:()=>true,lease,spawnImpl:fakeSpawn,now:()=>clock,resizeDebounceMs:20,monitorMs:15});
    await new Promise(r=>setTimeout(r,20));
    expect(spawned).toHaveLength(1);
    expect(spawned[0].stdin.writes).toEqual(['START\n']);
    // Before first keyframe, heartbeat must not advance while awaitingKey is true.
    expect(heartbeats).toBe(0);
    // Emit keyframe + delta from child 1.
    spawned[0].stdout.emit('data',pkt(1,1200,800,true,1000,clock));
    spawned[0].stdout.emit('data',pkt(2,1200,800,false,17667,clock));
    await new Promise(r=>setTimeout(r,25));
    expect(heartbeats).toBeGreaterThan(0);
    // Trigger routine dialog block: lease must stay active, frames captured before/during block dropped.
    blockedReason='window-dialog-visible';
    await new Promise(r=>setTimeout(r,25));
    expect(active).toBe(true);
    const hbWhileBlocked=heartbeats;
    spawned[0].stdout.emit('data',pkt(3,1200,800,true,34000,clock));
    await new Promise(r=>setTimeout(r,25));
    expect(heartbeats).toBe(hbWhileBlocked);
    // Clear dialog block: host respawns cleanly with post-block IDR keyframe.
    blockedReason=undefined;
    clock+=250;
    await new Promise(r=>setTimeout(r,110));
    expect(spawned.length).toBeGreaterThanOrEqual(2);
    expect(spawned[0].stdin.ended).toBe(true);
    const child2=spawned[spawned.length-1];
    // Pre-block capturedAt must be dropped even after clear.
    child2.stdout.emit('data',pkt(1,1200,800,true,1000,clock-200));
    const countBeforeFresh=written.length;
    child2.stdout.emit('data',pkt(2,1200,800,true,17000,clock));
    expect(written.length).toBe(countBeforeFresh+1);
    // Resize window: host drops old frames and respawns with monotonic sequence/timestampUs.
    curW=900;curH=600;
    clock+=100;
    await new Promise(r=>setTimeout(r,60));
    expect(spawned.length).toBeGreaterThanOrEqual(3);
    const child3=spawned[spawned.length-1];
    child3.stdout.emit('data',pkt(1,900,600,true,1000,clock));
    // Tampered helper on next resize must close the stream instead of executing it.
    binaryValid=false;curW=800;curH=600;
    await serve;
    expect(stops).toBe(1);
    expect(res.writableEnded).toBe(true);
    const parsed:Array<{sequence:number;timestampUs:number;width:number;height:number}>=[];
    const parser=new H264PacketParser();
    for(const buf of written)parser.push(buf,p=>parsed.push({sequence:p.header.sequence,timestampUs:p.header.timestampUs,width:p.header.width,height:p.header.height}));
    expect(parsed.length).toBe(4);
    for(let i=1;i<parsed.length;i++){
      expect(parsed[i].sequence).toBeGreaterThan(parsed[i-1].sequence);
      expect(parsed[i].timestampUs).toBeGreaterThan(parsed[i-1].timestampUs);
    }
    expect(parsed[parsed.length-1]).toMatchObject({width:900,height:600});
  });
  it('routes window-scope pointer, drag, wheel, key, and IME text through Electron webContents.sendInputEvent without stealing focus',async()=>{
    const {createNativeView}=require('../integrations/obsidian-bookmark-pilot/native-view.cjs');
    const sent:Array<Record<string,unknown>>=[];
    const inserted:string[]=[];
    const now=20_000;
    let modalVisible=false;
    const modalEl={isConnected:true,getBoundingClientRect:()=>({left:0,top:0,width:100,height:100}),parentElement:null};
    const root={tagName:'HTML',isConnected:true,contains:()=>true,querySelectorAll:()=>[]};
    const win={
      closed:false,innerWidth:1000,innerHeight:800,
      getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',contentVisibility:'visible'}),
      electron:{remote:{getCurrentWebContents:()=>({
        capturePage:async()=>null,
        getZoomFactor:()=>1.25,
        sendInputEvent:(ev:Record<string,unknown>)=>{sent.push(ev);},
        insertText:async(text:string)=>{inserted.push(text);}
      })}},
      document:null as unknown
    };
    const doc={
      defaultView:win,documentElement:root,
      querySelectorAll:(sel:string)=>modalVisible&&sel==='.modal-container'?[modalEl]:[],
      createElement:()=>({})
    };
    win.document=doc;
    const workspace={activeLeaf:null,getLeavesOfType:()=>[]};
    const view=createNativeView({workspace,doc,now:()=>now});
    const hw={verify:()=>true,bounds:{x:0,y:0,width:1250,height:1000}};
    try{
      await view.start(null,'window',doc,hw);
      const meta=view.hardwareFrame({sequence:1,width:1250,height:1000,capturedAt:now,encodedAt:now+2},0);
      // Left tap at (0.5, 0.5) -> DIP (625, 500) at 1.25 zoom, arms Reader selection.
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'tap',x:.5,y:.5,clickCount:2})).toEqual({accepted:true});
      expect(sent.slice(0,3)).toEqual([
        {type:'mouseMove',x:625,y:500,modifiers:[]},
        {type:'mouseDown',x:625,y:500,button:'left',clickCount:2,modifiers:['leftbuttondown']},
        {type:'mouseUp',x:625,y:500,button:'left',clickCount:2,modifiers:[]}
      ]);
      view.onFile({path:'Social Intelligence/Bookmarks/Opened.md'});
      expect(view.events(0).selections).toEqual([{seq:1,nodeId:'Social Intelligence/Bookmarks/Opened',appWindow:true}]);
      // Right-click sends button:'right' and rightbuttondown.
      sent.length=0;
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'tap',x:.2,y:.2,button:'right'})).toEqual({accepted:true});
      expect(sent[1]).toMatchObject({type:'mouseDown',button:'right',modifiers:['rightbuttondown']});
      // Drag includes leftbuttondown modifier & movement deltas, and clears armedUntil.
      sent.length=0;
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'down',x:.1,y:.1})).toEqual({accepted:true});
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'move',x:.2,y:.2})).toEqual({accepted:true});
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'up',x:.2,y:.2})).toEqual({accepted:true});
      expect(sent.find(e=>e.type==='mouseMove'&&Array.isArray(e.modifiers)&&e.modifiers.includes('leftbuttondown'))).toMatchObject({x:250,y:200,movementX:125,movementY:100});
      view.onFile({path:'Social Intelligence/Bookmarks/ShouldIgnoreAfterDrag.md'});
      expect(view.events(1).selections).toEqual([]);
      // Wheel inverts deltaY/deltaX sign for Electron mouseWheel.
      sent.length=0;
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'wheel',x:.5,y:.5,deltaX:60,deltaY:120})).toEqual({accepted:true});
      expect(sent[0]).toEqual({type:'mouseWheel',x:625,y:500,deltaX:-60,deltaY:-120,wheelTicksX:-0.5,wheelTicksY:-1,canScroll:true,modifiers:[]});
      // Keyboard keys + Unicode/Chinese text insertion + dangerous shortcut blocking.
      sent.length=0;
      expect(view.input({lease:meta.lease,frame:meta.frame,kind:'key',key:'ArrowDown',modifiers:['shift']})).toEqual({accepted:true});
      expect(sent).toEqual([
        {type:'keyDown',keyCode:'Down',modifiers:['shift']},
        {type:'keyUp',keyCode:'Down',modifiers:['shift']}
      ]);
      await expect(view.input({lease:meta.lease,frame:meta.frame,kind:'text',text:'搜尋筆記'})).resolves.toEqual({accepted:true});
      expect(inserted).toEqual(['搜尋筆記']);
      expect(()=>view.input({lease:meta.lease,frame:meta.frame,kind:'key',key:'q',modifiers:['meta']})).toThrow('NATIVE_SHORTCUT_BLOCKED');
      expect(()=>view.input({lease:meta.lease,frame:meta.frame,kind:'key',key:',',modifiers:['meta']})).toThrow('NATIVE_SHORTCUT_BLOCKED');
      // Modal blocks all input immediately.
      modalVisible=true;
      expect(()=>view.input({lease:meta.lease,frame:meta.frame,kind:'key',key:'Enter'})).toThrow('NATIVE_VIEW_RESIZED');
    }finally{view.stop();}
  });
  it('prefers CDP Input.dispatch* + Emulation focus emulation for background windows and supports 2x Retina 4K frames',async()=>{
    const {createNativeView}=require('../integrations/obsidian-bookmark-pilot/native-view.cjs');
    const cdpCalls:Array<{cmd:string;params:Record<string,unknown>}>=[];
    let attached=false,throttling:boolean|null=null;
    const now=30_000;
    const root={tagName:'HTML',isConnected:true,contains:()=>true,querySelectorAll:()=>[]};
    const win={
      closed:false,innerWidth:1024,innerHeight:800,
      getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',contentVisibility:'visible'}),
      electron:{remote:{getCurrentWebContents:()=>({
        capturePage:async()=>null,
        getZoomFactor:()=>1,
        getBackgroundThrottling:()=>throttling??true,
        setBackgroundThrottling:(v:boolean)=>{throttling=v;},
        debugger:{
          isAttached:()=>attached,
          attach:()=>{attached=true;},
          detach:()=>{attached=false;},
          once:()=>{},
          removeListener:()=>{},
          sendCommand:async(cmd:string,params:Record<string,unknown>)=>{cdpCalls.push({cmd,params});}
        }
      })}},
      document:null as unknown
    };
    const doc={defaultView:win,documentElement:root,querySelectorAll:()=>[],createElement:()=>({})};
    win.document=doc;
    const workspace={activeLeaf:null,getLeavesOfType:()=>[]};
    const view=createNativeView({workspace,doc,now:()=>now});
    const hw={verify:()=>true,bounds:{x:0,y:0,width:1024,height:800}};
    try{
      await view.start(null,'window',doc,hw);
      expect(attached).toBe(true);
      expect(throttling).toBe(false);
      expect(cdpCalls[0]).toEqual({cmd:'Emulation.setFocusEmulationEnabled',params:{enabled:true}});
      // Accept 2x Retina 2048x1600 frame metadata cleanly.
      const meta=view.hardwareFrame({sequence:1,width:2048,height:1600,capturedAt:now,encodedAt:now+4},0);
      expect(view.readiness()).toMatchObject({inputEngine:'cdp',frameSize:[2048,1600]});
      cdpCalls.length=0;
      await expect(view.input({lease:meta.lease,frame:meta.frame,kind:'tap',x:.5,y:.5})).resolves.toEqual({accepted:true});
      expect(cdpCalls.map(c=>[c.cmd,c.params.type,c.params.x,c.params.y,c.params.buttons])).toEqual([
        ['Input.dispatchMouseEvent','mouseMoved',512,400,0],
        ['Input.dispatchMouseEvent','mousePressed',512,400,1],
        ['Input.dispatchMouseEvent','mouseReleased',512,400,0]
      ]);
      cdpCalls.length=0;
      await expect(view.input({lease:meta.lease,frame:meta.frame,kind:'down',x:.25,y:.5})).resolves.toEqual({accepted:true});
      await expect(view.input({lease:meta.lease,frame:meta.frame,kind:'move',x:.5,y:.5})).resolves.toEqual({accepted:true});
      await expect(view.input({lease:meta.lease,frame:meta.frame,kind:'up',x:.5,y:.5})).resolves.toEqual({accepted:true});
      expect(cdpCalls.find(c=>c.params.type==='mouseMoved'&&c.params.buttons===1)).toMatchObject({params:{x:512,y:400,button:'left',buttons:1}});
      cdpCalls.length=0;
      await expect(view.input({lease:meta.lease,frame:meta.frame,kind:'wheel',x:.5,y:.5,deltaX:0,deltaY:-120})).resolves.toEqual({accepted:true});
      expect(cdpCalls[0]).toEqual({cmd:'Input.dispatchMouseEvent',params:{type:'mouseWheel',x:512,y:400,deltaX:0,deltaY:-120,modifiers:0,pointerType:'mouse'}});
      cdpCalls.length=0;
      await expect(view.input({lease:meta.lease,frame:meta.frame,kind:'text',text:'測試輸入'})).resolves.toEqual({accepted:true});
      expect(cdpCalls[0]).toEqual({cmd:'Input.insertText',params:{text:'測試輸入'}});
      await expect(view.input({lease:meta.lease,frame:meta.frame,kind:'key',key:'q',modifiers:['meta']})).rejects.toThrow('NATIVE_SHORTCUT_BLOCKED');
    }finally{view.stop();}
    expect(attached).toBe(false);
    expect(throttling).toBe(true);
    expect(cdpCalls.some(c=>c.cmd==='Emulation.setFocusEmulationEnabled'&&c.params.enabled===false)).toBe(true);
  });
});
