import {test,expect,type Page,type CDPSession} from '@playwright/test';
import {readFileSync} from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';

type NativeFrame={lease:string;frame:number};
type NativeInput={kind:'key'|'text'|'tap'|'move';key?:string;text?:string;modifiers?:string[];x?:number;y?:number};
type NativeView={
  start:(leaf:null,scope:string,doc:Document,hardware:unknown)=>Promise<unknown>;
  stop:()=>unknown;
  input:(payload:Record<string,unknown>)=>Promise<unknown>|unknown;
  hardwareFrame:(header:Record<string,number>,after:number)=>NativeFrame;
  readiness:()=>Record<string,unknown>;
};
type BrowserFixture={
  view:NativeView;frame:NativeFrame;clock:number;sequence:number;
};
type Metrics={
  sourceClicks:number;modalClicks:number;ordinaryClicks:number;globalClicks:number;
  earlierDocumentCaptureClicks:number;pointerUps:number;dragActive:boolean;
  pointerId:number|null;captureEstablished:boolean;lastMoveButtons:number|null;
};
type FixtureWindow=Window&{
  __bpNativeFixture:BrowserFixture;
  __bpSendCdp:(command:string,params:Record<string,unknown>)=>Promise<unknown>;
  __bpMetrics:Metrics;
};

test.use({browserName:'chromium',headless:true,viewport:{width:1024,height:800}});

async function installNativeView(page:Page,markup:string){
  const integration=path.join(process.cwd(),'integrations/obsidian-bookmark-pilot');
  const nativeSource=readFileSync(path.join(integration,'native-view.cjs'),'utf8');
  const compositorSource=readFileSync(path.join(integration,'native-compositor.cjs'),'utf8');
  const coreLines=readFileSync(path.join(integration,'core.cjs'),'utf8').split('\n');
  // Evaluate the actual scoped helper only; the rest of core is unrelated here.
  const scopedSource=['const SCOPE=','const DIRS=','function scoped(']
    .map(prefix=>{const line=coreLines.find(value=>value.startsWith(prefix));if(!line)throw Error('Missing scoped helper declaration: '+prefix);return line;})
    .join('\n')+'\nmodule.exports={scoped};';
  const hashes={
    nativeView:createHash('sha256').update(nativeSource).digest('hex'),
    nativeCompositor:createHash('sha256').update(compositorSource).digest('hex')
  };
  const cdp:CDPSession=await page.context().newCDPSession(page);
  const commands:Array<{command:string;params:Record<string,unknown>}>=[];
  const pending=new Set<Promise<unknown>>();
  const allowed=new Set(['Emulation.setFocusEmulationEnabled','Input.dispatchMouseEvent','Input.dispatchKeyEvent','Input.insertText','Input.cancelDragging']);
  await page.setContent(markup);
  await page.exposeFunction('__bpSendCdp',(command:string,params:Record<string,unknown>)=>{
    if(!allowed.has(command))throw Error('Unexpected CDP command in isolated fixture: '+command);
    commands.push({command,params:structuredClone(params||{})});
    const request=cdp.send(command as Parameters<CDPSession['send']>[0],params);
    pending.add(request);
    void request.then(()=>pending.delete(request),()=>pending.delete(request));
    return request;
  });
  await page.evaluate(async({nativeSource,compositorSource,scopedSource})=>{
    const fixtureWindow=window as unknown as FixtureWindow;
    const load=(source:string,requireModule:(id:string)=>unknown)=>{
      const loadedModule={exports:{} as Record<string,unknown>};
      new Function('require','module','exports','process',source)(requireModule,loadedModule,loadedModule.exports,{platform:'darwin'});
      return loadedModule.exports;
    };
    const deny=(id:string):never=>{throw Error('Unexpected fixture dependency: '+id);};
    const compositor=load(compositorSource,deny);
    const core=load(scopedSource,deny);
    const cryptoShim={randomBytes:(size:number)=>{
      const bytes=crypto.getRandomValues(new Uint8Array(size));
      return {toString:(encoding:string)=>{
        if(encoding!=='base64url')throw Error('Unexpected randomBytes encoding');
        return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
      }};
    }};
    const native=load(nativeSource,id=>{
      if(id==='node:crypto')return cryptoShim;
      if(id==='./core.cjs')return core;
      if(id==='./native-compositor.cjs')return compositor;
      return deny(id);
    }) as unknown as {createNativeView:(args:Record<string,unknown>)=>NativeView};
    let attached=false,backgroundThrottling=true;
    const listeners=new Map<string,Set<(event:unknown,reason:string)=>void>>();
    const debuggerShim={
      isAttached:()=>attached,
      attach:()=>{if(attached)throw Error('Debugger already attached');attached=true;},
      detach:()=>{
        attached=false;
        const once=[...(listeners.get('detach')||[])];listeners.delete('detach');
        for(const listener of once)listener({},'fixture-detach');
      },
      once:(name:string,listener:(event:unknown,reason:string)=>void)=>{
        const set=listeners.get(name)||new Set();set.add(listener);listeners.set(name,set);
      },
      removeListener:(name:string,listener:(event:unknown,reason:string)=>void)=>{listeners.get(name)?.delete(listener);},
      sendCommand:(command:string,params:Record<string,unknown>)=>fixtureWindow.__bpSendCdp(command,params)
    };
    const contents={
      id:31,isDestroyed:()=>false,capturePage:async()=>null,getZoomFactor:()=>1,
      getBackgroundThrottling:()=>backgroundThrottling,
      setBackgroundThrottling:(value:boolean)=>{backgroundThrottling=value;},
      debugger:debuggerShim
    };
    Object.defineProperty(window,'electron',{configurable:true,value:{remote:{getCurrentWebContents:()=>contents}}});
    const state={clock:100_000,sequence:1} as BrowserFixture;
    state.view=native.createNativeView({
      workspace:{activeLeaf:null,getLeavesOfType:()=>[]},doc:document,now:()=>state.clock
    });
    fixtureWindow.__bpNativeFixture=state;
    await state.view.start(null,'window',document,{verify:()=>true,bounds:{x:0,y:0,width:innerWidth,height:innerHeight}});
    state.frame=state.view.hardwareFrame({sequence:1,width:innerWidth,height:innerHeight,capturedAt:state.clock,encodedAt:state.clock+1},0);
  },{nativeSource,compositorSource,scopedSource});
  expect(await page.evaluate(()=>(window as unknown as FixtureWindow).__bpNativeFixture.view.readiness())).toMatchObject({active:true,inputEngine:'cdp'});
  return {
    hashes,commands,
    input:(payload:NativeInput)=>page.evaluate(async payload=>{
      const state=(window as unknown as FixtureWindow).__bpNativeFixture;
      return await state.view.input({...payload,lease:state.frame.lease,frame:state.frame.frame});
    },payload),
    refresh:()=>page.evaluate(()=>{
      const state=(window as unknown as FixtureWindow).__bpNativeFixture;state.clock+=16;state.sequence++;
      state.frame=state.view.hardwareFrame({sequence:state.sequence,width:innerWidth,height:innerHeight,capturedAt:state.clock,encodedAt:state.clock+1},0);
    }),
    close:async()=>{
      await page.evaluate(async()=>{await (window as unknown as FixtureWindow).__bpNativeFixture.view.stop();}).catch(()=>{});
      await Promise.allSettled([...pending]);
      await cdp.detach().catch(()=>{});
    }
  };
}

async function editorState(page:Page){
  return page.locator('#editor').evaluate((node:HTMLTextAreaElement)=>({
    value:node.value,start:node.selectionStart,end:node.selectionEnd
  }));
}

test('actual native view performs macOS selection, undo, redo and ordinary editing through CDP',async({page})=>{
  const native=await installNativeView(page,'<textarea id="editor" style="width:500px;height:160px"></textarea>');
  try{
    const reset=async(value:string,at=value.length)=>page.locator('#editor').evaluate((node:HTMLTextAreaElement,{value,at})=>{
      node.value=value;node.focus();node.setSelectionRange(at,at);
    },{value,at});
    const cases=[
      {name:'Backspace',key:'Backspace',at:3,modifiers:[],expected:{value:'ab',start:2,end:2}},
      {name:'ArrowLeft',key:'ArrowLeft',at:3,modifiers:[],expected:{value:'abc',start:2,end:2}},
      {name:'ArrowRight',key:'ArrowRight',at:0,modifiers:[],expected:{value:'abc',start:1,end:1}},
      {name:'Shift+ArrowLeft',key:'ArrowLeft',at:3,modifiers:['shift'],expected:{value:'abc',start:2,end:3}},
      {name:'Cmd+A',key:'a',at:1,modifiers:['meta'],expected:{value:'abc',start:0,end:3}}
    ];
    for(const item of cases){
      await reset('abc',item.at);
      await expect(native.input({kind:'key',key:item.key,modifiers:item.modifiers})).resolves.toEqual({accepted:true});
      expect(await editorState(page),item.name).toEqual(item.expected);
    }
    await reset('base');
    await native.input({kind:'text',text:'XYZ'});
    expect(await editorState(page)).toEqual({value:'baseXYZ',start:7,end:7});
    await native.input({kind:'key',key:'z',modifiers:['meta']});
    expect(await editorState(page)).toEqual({value:'base',start:4,end:4});
    await native.input({kind:'key',key:'z',modifiers:['shift','meta']});
    expect(await editorState(page)).toEqual({value:'baseXYZ',start:7,end:7});
    console.log('NATIVE_INPUT_EDITING_RECEIPT',JSON.stringify({...native.hashes,cases:cases.map(item=>item.name),undo:true,redo:true,realDocument:true}));
  }finally{await native.close();}
});

for(const pointerCapture of [false,true]){
  test('actual native view aborts modal-opening tap without clicks; pointer capture '+pointerCapture,async({page})=>{
    const native=await installNativeView(page,
      '<style>body{margin:0}button{position:absolute;width:120px;height:60px;top:40px}#source,#modal-action{left:40px}#ordinary{left:240px}.modal-container{position:fixed;inset:0;z-index:10;background:#ddd}</style>'+
      '<button id="source">Open modal</button><button id="ordinary">Next action</button>'+
      '<div class="modal-container" hidden><button id="modal-action">Modal action</button></div>');
    try{
      await page.evaluate(pointerCapture=>{
        const w=window as unknown as FixtureWindow;
        const source=document.getElementById('source')!;
        const modal=document.querySelector<HTMLElement>('.modal-container')!;
        const metrics:Metrics={
          sourceClicks:0,modalClicks:0,ordinaryClicks:0,globalClicks:0,earlierDocumentCaptureClicks:0,
          pointerUps:0,dragActive:false,pointerId:null,captureEstablished:false,lastMoveButtons:null
        };
        w.__bpMetrics=metrics;
        // Registered before production cleanup. Window capture must shield this listener too.
        document.addEventListener('click',()=>metrics.earlierDocumentCaptureClicks++,true);
        document.addEventListener('click',()=>metrics.globalClicks++);
        document.addEventListener('pointerup',()=>{metrics.pointerUps++;metrics.dragActive=false;},true);
        document.addEventListener('pointercancel',()=>{metrics.dragActive=false;},true);
        document.addEventListener('mousemove',event=>{metrics.lastMoveButtons=event.buttons;},true);
        source.addEventListener('pointerdown',event=>{
          const pointer=event as PointerEvent;metrics.pointerId=pointer.pointerId;metrics.dragActive=true;
          if(pointerCapture){source.setPointerCapture(pointer.pointerId);metrics.captureEstablished=source.hasPointerCapture(pointer.pointerId);}
        });
        source.addEventListener('mousedown',()=>{modal.hidden=false;});
        source.addEventListener('click',()=>metrics.sourceClicks++);
        document.getElementById('modal-action')!.addEventListener('click',()=>metrics.modalClicks++);
        document.getElementById('ordinary')!.addEventListener('click',()=>metrics.ordinaryClicks++);
      },pointerCapture);
      await expect(native.input({kind:'tap',x:80/1024,y:70/800})).rejects.toThrow('NATIVE_VIEW_RESIZED');
      const aborted=await page.evaluate(()=>{
        const w=window as unknown as FixtureWindow,m=w.__bpMetrics;
        return {...m,captureHeld:m.pointerId!==null&&document.getElementById('source')!.hasPointerCapture(m.pointerId)};
      });
      expect(aborted).toMatchObject({
        sourceClicks:0,modalClicks:0,ordinaryClicks:0,globalClicks:0,earlierDocumentCaptureClicks:0,
        pointerUps:1,dragActive:false,captureHeld:false,captureEstablished:pointerCapture
      });
      expect(native.commands.some(entry=>entry.command==='Input.dispatchMouseEvent'&&entry.params.type==='mouseMoved'&&entry.params.x===-1&&entry.params.y===-1&&entry.params.buttons===0)).toBe(true);
      expect(native.commands.some(entry=>entry.command==='Input.dispatchMouseEvent'&&entry.params.type==='mouseReleased'&&entry.params.x===-1&&entry.params.y===-1&&entry.params.clickCount===0)).toBe(true);
      // Resolve the fixture's modal, then exercise the real bridge again.
      await page.locator('.modal-container').evaluate((node:HTMLElement)=>{node.hidden=true;});
      await native.refresh();
      await native.input({kind:'move',x:300/1024,y:70/800});
      expect(await page.evaluate(()=>(window as unknown as FixtureWindow).__bpMetrics.lastMoveButtons)).toBe(0);
      await expect(native.input({kind:'tap',x:300/1024,y:70/800})).resolves.toEqual({accepted:true});
      const resumed=await page.evaluate(()=>(window as unknown as FixtureWindow).__bpMetrics);
      expect(resumed).toMatchObject({
        sourceClicks:0,modalClicks:0,ordinaryClicks:1,globalClicks:1,earlierDocumentCaptureClicks:1,dragActive:false
      });
      console.log('NATIVE_INPUT_MODAL_ABORT_RECEIPT',JSON.stringify({...native.hashes,pointerCapture,aborted,resumed,realDocument:true}));
    }finally{await native.close();}
  });
}
