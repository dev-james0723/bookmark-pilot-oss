import {test,expect,type Page} from '@playwright/test';
import type {NativePointer} from '../../lib/obsidian-native-view-contract';
import {readFileSync} from 'node:fs';
import {createServer} from 'node:http';
import ts from 'typescript';
import {H264PacketParser} from '../../lib/obsidian-native-h264';

// Only an actual native hardware-encoded synthetic test fixture is served.
// No private Obsidian notes, real screen pixels, login or user session.
test('actual Glass VideoToolbox H264 packets decode and paint through WebCodecs on loopback',async({page})=>{
  const fixture=readFileSync('.local-ci/hardware-video-fixture.bin');
  const source=readFileSync('lib/obsidian-native-h264.ts','utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const frames:Buffer[]=[];let offset=0;
  const check=new H264PacketParser();let count=0;check.push(fixture,()=>count++);
  while(offset<fixture.length){
    const m=fixture.readUInt32BE(offset),a=fixture.readUInt32BE(offset+4),end=offset+8+m+a;
    frames.push(fixture.subarray(offset,end));offset=end;
  }
  expect(count).toBe(180);
  let timer:ReturnType<typeof setInterval>|undefined;
  const server=createServer((req,res)=>{
    if(req.url!=='/fixture'){res.setHeader('Content-Type','text/html');res.end('<canvas width="1920" height="1080"></canvas>');return}
    res.writeHead(200,{'Content-Type':'application/octet-stream','Cache-Control':'no-store'});
    let i=0;
    timer=setInterval(()=>{
      if(i>=frames.length){clearInterval(timer);res.end();return;}
      if(!res.destroyed)res.write(frames[i++]);
    },1000/60);
    res.on('close',()=>clearInterval(timer));
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();if(!address||typeof address==='string')throw Error('bad address');
  try{
    await page.goto('http://127.0.0.1:'+address.port);
    const result=await page.evaluate(async code=>{
      const m={exports:{} as Record<string,unknown>};
      new Function('module','exports',code)(m,m.exports);
      const Parser=m.exports.H264PacketParser as new()=>{push(b:Uint8Array,cb:(p:unknown)=>void):void};
      const Decoder=m.exports.H264CanvasDecoder as new(c:HTMLCanvasElement,onError:(s:string)=>void)=>{
        push(p:unknown):Promise<void>;flush():Promise<void>;close():void;stats:{decoded:number;displayed:number;rejected:number;lastDecodeMs:number;resets:number};
      };
      const canvas=document.querySelector('canvas')!,errors:string[]=[];
      const decoder=new Decoder(canvas,e=>errors.push(e)),parser=new Parser();
      const stream=await fetch('/fixture');const reader=stream.body!.getReader(),start=performance.now();
      try{
        while(true){
          const n=await reader.read();if(n.done)break;
          const packets:unknown[]=[];parser.push(n.value,p=>packets.push(p));
          for(const p of packets)await decoder.push(p);
        }
        await decoder.flush();await new Promise(r=>setTimeout(r,120));
        const elapsed=performance.now()-start;
        const pixels=canvas.getContext('2d')!.getImageData(0,0,100,100).data;
        const varied=pixels.some((v,i)=>i%4===0&&v!==pixels[0]);
        return {...decoder.stats,width:canvas.width,height:canvas.height,errors,elapsedMs:elapsed,varied};
      }finally{decoder.close();reader.releaseLock()}
    },compiled);
    console.log('BROWSER_H264_RECEIPT '+JSON.stringify(result));
    expect(result.errors).toEqual([]);
    expect(result.decoded).toBeGreaterThanOrEqual(162);
    expect(result.displayed).toBeGreaterThanOrEqual(100);
    expect(result.width).toBe(1920);expect(result.height).toBe(1080);
    expect(result.varied).toBe(true);
  }finally{clearInterval(timer);server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()))}
});

test('paired hardware viewer decodes real H264 fixture, forwards an atomic tap, opens Reader, and stops',async({page})=>{
  const fixture=readFileSync('.local-ci/hardware-video-fixture.bin');
  const parser=new H264PacketParser(),units:Array<{bytes:string;width:number;height:number;keyframe:boolean}>=[];
  parser.push(fixture,p=>units.push({bytes:Buffer.from(p.bytes).toString('base64'),width:p.header.width,height:p.header.height,keyframe:p.header.keyframe}));
  expect(units.length).toBe(180);
  const token='T'.repeat(32),workspace='a'.repeat(64),lease='L'.repeat(24);
  let active=false;
  const inputs:Array<{kind:string;frame:number;lease:string;x:number;y:number}>=[];
  // Actual encoded fixture data, simulated local authorization and node
  // receipt. Never point this fixture at a real vault or authenticated site.
  await page.addInitScript(({units,token,workspace,lease})=>{
    const original=window.fetch.bind(window);
    const state={selected:false,stopped:false,started:false};
    Object.defineProperty(window,'__bpHardwareFixture',{value:state});
    window.fetch=async(input,init)=>{
      const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
      if(!url.startsWith('http://127.0.0.1:27127/native-view/h264?'))return original(input,init);
      const headers=new Headers(init?.headers);
      if(headers.get('Authorization')!=='Bearer '+token||headers.get('X-BP-Workspace')!==workspace)return new Response(null,{status:403});
      state.started=true;
      let frame=0,timer=0,closed=false;
      const body=new ReadableStream<Uint8Array>({
        start(controller){
          function stop(){if(closed)return;closed=true;window.clearInterval(timer);state.stopped=true;try{controller.close();}catch{/* cancelled */}}
          init?.signal?.addEventListener('abort',stop,{once:true});
          timer=window.setInterval(()=>{
            if(init?.signal?.aborted){stop();return;}
            const unit=units[frame%units.length],capturedAt=Date.now(),seq=++frame;
            const cursor=state.selected?1:0;
            const meta={version:1,sequence:seq,width:unit.width,height:unit.height,keyframe:unit.keyframe,timestampUs:Math.round(seq*1000000/60),capturedAt,encodedAt:capturedAt+1,native:{lease,frame:seq,width:unit.width,height:unit.height,scope:'window',method:'compositor',capturedAt,captureMs:1,controls:[],selections:cursor?[{seq:1,nodeId:'Social Intelligence/Bookmarks/Readable Post',appWindow:true}]:[],cursor}};
            const header=new TextEncoder().encode(JSON.stringify(meta)),bytes=Uint8Array.from(atob(unit.bytes),c=>c.charCodeAt(0));
            const packet=new Uint8Array(8+header.length+bytes.length),view=new DataView(packet.buffer);
            view.setUint32(0,header.length);view.setUint32(4,bytes.length);
            packet.set(header,8);packet.set(bytes,8+header.length);
            controller.enqueue(packet);
          },1000/60);
        },
        cancel(){closed=true;window.clearInterval(timer);state.stopped=true;}
      });
      return new Response(body,{headers:{'content-type':'application/x-bp-h264-stream'}});
    };
  },{units,token,workspace,lease});
  await page.route('**/api/obsidian/sync?identity=1',r=>r.fulfill({json:{workspace}}));
  await page.route('**/api/library/bookmark?**',r=>r.fulfill({json:{bookmark:{id:'123',title:'Readable Post',text:'Saved original fixture',author:'fixture',source_url:'https://x.com/a/status/123',topics:[],first_seen_at:'2026-11-01T00:00:00Z'},focus:[]}}));
  await page.route('http://127.0.0.1:27127/**',async r=>{
    const req=r.request(),u=new URL(req.url());
    const headers={'access-control-allow-origin':'http://127.0.0.1:4337','access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type, X-BP-Workspace'};
    const reply=(json:unknown)=>r.fulfill({headers,json});
    if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
    if(u.pathname==='/status')return reply({version:1,ready:true});
    const info={version:1,activeVault:'Fixture Vault',syncAllowed:true,vaults:[{id:'a',name:'Fixture Vault',active:true}]};
    if(u.pathname==='/pair')return reply({token,...info});
    if(u.pathname==='/info')return reply(info);
    if(u.pathname==='/graph')return reply({notes:[{path:'Social Intelligence/Bookmarks/Readable Post.md',text:'---\nkind: "bookmark"\ntitle: "Readable Post"\nsource_url: "https://x.com/a/status/123"\n---\n'}]});
    if(u.pathname==='/native-view/status')return reply({available:true,active,lease:active?lease:undefined,phase:'live',scope:'window',transport:'h264-v1'});
    if(u.pathname==='/native-view/events')return reply({lease,active,cursor:0,selections:[]});
    if(u.pathname==='/native-view/input'){inputs.push(req.postDataJSON());return reply({accepted:true});}
    if(u.pathname==='/native-view/stop'){active=false;return reply({ok:true});}
    return reply({ok:true});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'偵測 Obsidian Bridge'}).click();
  await page.getByPlaceholder('Obsidian Bridge 顯示嘅一次性配對碼').fill('C'.repeat(32));
  await page.getByRole('button',{name:'配對現有 Vault'}).click();
  await expect(page.getByText('1 個已索引節點 · 0 條已解析 Wikilinks')).toBeVisible();
  await page.getByRole('button',{name:'連接已授權 App 視窗',exact:true}).click();
  active=true;
  const live=page.getByRole('img',{name:'Obsidian 原生 Graph 即時畫面'});
  await expect(live).toBeVisible({timeout:10000});
  await expect.poll(()=>live.evaluate((el:HTMLCanvasElement)=>{
    if(el.width!==1920||el.height!==1080)return false;
    const p=el.getContext('2d')!.getImageData(0,0,100,100).data;
    return p.some((v,i)=>i%4===0&&v!==p[0]);
  }),{timeout:10000}).toBe(true);
  await expect(page.getByText('完整 Obsidian 視窗 · 本機互動',{exact:true})).toBeVisible();
  await live.click({position:{x:40,y:40}});
  await expect.poll(()=>inputs.filter(x=>x.kind==='tap').length).toBe(1);
  expect(inputs.find(x=>x.kind==='tap')).toMatchObject({lease,frame:expect.any(Number)});
  expect(inputs.find(x=>x.kind==='tap')!.frame).toBeGreaterThan(0);
  await page.evaluate(()=>{(window as unknown as {__bpHardwareFixture:{selected:boolean}}).__bpHardwareFixture.selected=true;});
  const drawer=page.getByRole('region',{name:'關係圖收藏預覽'});
  await expect(drawer.getByText('Readable Post',{exact:true}).first()).toBeVisible();
  await drawer.getByRole('button',{name:'關閉收藏預覽'}).click();
  await page.getByRole('button',{name:'停止分享',exact:true}).click();
  await expect(live).toHaveCount(0);
  await expect.poll(()=>page.evaluate(()=>(window as unknown as {__bpHardwareFixture:{stopped:boolean}}).__bpHardwareFixture.stopped)).toBe(true);
  expect(active).toBe(false);
});

test('hardware viewer stays interactive when window is static, supports drag, wheel zoom, and browser resize coordinate mapping',async({page})=>{
  const fixture=readFileSync('.local-ci/hardware-video-fixture.bin');
  const parser=new H264PacketParser(),units:Array<{bytes:string;width:number;height:number;keyframe:boolean}>=[];
  parser.push(fixture,p=>units.push({bytes:Buffer.from(p.bytes).toString('base64'),width:p.header.width,height:p.header.height,keyframe:p.header.keyframe}));
  const token='T'.repeat(32),workspace='a'.repeat(64),lease='L'.repeat(24);
  let active=false;
  const inputs:Array<{kind:string;frame:number;lease:string;x?:number;y?:number;deltaY?:number;button?:string;key?:string;text?:string}>=[];
  await page.addInitScript(({units,token,workspace,lease})=>{
    const original=window.fetch.bind(window);
    const state={paused:false,stopped:false};
    Object.defineProperty(window,'__bpStaticFixture',{value:state});
    window.fetch=async(input,init)=>{
      const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
      if(!url.startsWith('http://127.0.0.1:27127/native-view/h264?'))return original(input,init);
      const headers=new Headers(init?.headers);
      if(headers.get('Authorization')!=='Bearer '+token||headers.get('X-BP-Workspace')!==workspace)return new Response(null,{status:403});
      let frame=0,timer=0,closed=false;
      const body=new ReadableStream<Uint8Array>({
        start(controller){
          function stop(){if(closed)return;closed=true;window.clearInterval(timer);state.stopped=true;try{controller.close();}catch{/* cancelled */}}
          init?.signal?.addEventListener('abort',stop,{once:true});
          timer=window.setInterval(()=>{
            if(init?.signal?.aborted){stop();return;}
            if(state.paused)return;
            const unit=units[frame%units.length],capturedAt=Date.now(),seq=++frame;
            const meta={version:1,sequence:seq,width:unit.width,height:unit.height,keyframe:unit.keyframe,timestampUs:Math.round(seq*1000000/60),capturedAt,encodedAt:capturedAt+1,native:{lease,frame:seq,width:unit.width,height:unit.height,scope:'window',method:'compositor',capturedAt,captureMs:1,controls:[],selections:[],cursor:0}};
            const header=new TextEncoder().encode(JSON.stringify(meta)),bytes=Uint8Array.from(atob(unit.bytes),c=>c.charCodeAt(0));
            const packet=new Uint8Array(8+header.length+bytes.length),view=new DataView(packet.buffer);
            view.setUint32(0,header.length);view.setUint32(4,bytes.length);
            packet.set(header,8);packet.set(bytes,8+header.length);
            controller.enqueue(packet);
          },1000/60);
        },
        cancel(){closed=true;window.clearInterval(timer);state.stopped=true;}
      });
      return new Response(body,{headers:{'content-type':'application/x-bp-h264-stream'}});
    };
  },{units,token,workspace,lease});
  await page.route('**/api/obsidian/sync?identity=1',r=>r.fulfill({json:{workspace}}));
  await page.route('http://127.0.0.1:27127/**',async r=>{
    const req=r.request(),u=new URL(req.url());
    const headers={'access-control-allow-origin':'http://127.0.0.1:4337','access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type, X-BP-Workspace'};
    const reply=(json:unknown)=>r.fulfill({headers,json});
    if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
    if(u.pathname==='/status')return reply({version:1,ready:true});
    const info={version:1,activeVault:'Fixture Vault',syncAllowed:true,vaults:[{id:'a',name:'Fixture Vault',active:true}]};
    if(u.pathname==='/pair')return reply({token,...info});
    if(u.pathname==='/info')return reply(info);
    if(u.pathname==='/graph')return reply({notes:[]});
    if(u.pathname==='/native-view/status')return reply({available:true,active,lease:active?lease:undefined,phase:'live',scope:'window',transport:'h264-v1'});
    if(u.pathname==='/native-view/events')return reply({lease,active,cursor:0,selections:[]});
    if(u.pathname==='/native-view/input'){inputs.push(req.postDataJSON());return reply({accepted:true});}
    if(u.pathname==='/native-view/stop'){active=false;return reply({ok:true});}
    return reply({ok:true});
  });
  await page.goto('/');
  await page.getByRole('button',{name:'偵測 Obsidian Bridge'}).click();
  await page.getByPlaceholder('Obsidian Bridge 顯示嘅一次性配對碼').fill('C'.repeat(32));
  await page.getByRole('button',{name:'配對現有 Vault'}).click();
  await page.getByRole('button',{name:'連接已授權 App 視窗',exact:true}).click();
  active=true;
  const live=page.getByRole('img',{name:'Obsidian 原生 Graph 即時畫面'});
  await expect(live).toBeVisible({timeout:10000});
  await expect.poll(()=>live.evaluate((el:HTMLCanvasElement)=>el.width===1920&&el.height===1080),{timeout:10000}).toBe(true);
  // Pause video frames to simulate a static ScreenCaptureKit window for >1.8s.
  await page.evaluate(()=>{(window as unknown as {__bpStaticFixture:{paused:boolean}}).__bpStaticFixture.paused=true;});
  await page.waitForTimeout(1800);
  await expect(page.getByText('硬件影片暫未更新；操作會等候新畫面。')).toHaveCount(0);
  // Resize the browser viewport and verify center tap maps cleanly to (0.5, 0.5).
  await page.setViewportSize({width:960,height:720});
  const box=await live.boundingBox();
  expect(box).not.toBeNull();
  await page.mouse.click(box!.x+box!.width/2,box!.y+box!.height/2);
  await expect.poll(()=>inputs.filter(i=>i.kind==='tap').length).toBe(1);
  const tap=inputs.find(i=>i.kind==='tap')!;
  expect(Math.abs((tap.x??-1)-0.5)).toBeLessThan(0.03);
  expect(Math.abs((tap.y??-1)-0.5)).toBeLessThan(0.03);
  // Right-click forwards button:'right', and keyboard/text input forwards when focused.
  await page.mouse.click(box!.x+box!.width*0.4,box!.y+box!.height*0.4,{button:'right'});
  await expect.poll(()=>inputs.some(i=>i.kind==='tap'&&i.button==='right')).toBe(true);
  await page.keyboard.type('hi');
  await page.keyboard.press('Enter');
  await expect.poll(()=>inputs.some(i=>i.kind==='text'&&i.text?.includes('h'))).toBe(true);
  await expect.poll(()=>inputs.some(i=>i.kind==='key'&&i.key==='Enter')).toBe(true);
  // Drag across the static canvas: must emit down -> move -> up (not tap).
  const beforeTaps=inputs.filter(i=>i.kind==='tap').length;
  await page.mouse.move(box!.x+box!.width*0.3,box!.y+box!.height*0.5);
  await page.mouse.down();
  await page.mouse.move(box!.x+box!.width*0.6,box!.y+box!.height*0.5,{steps:5});
  await page.mouse.up();
  await expect.poll(()=>inputs.filter(i=>i.kind==='up').length).toBe(1);
  expect(inputs.some(i=>i.kind==='down')).toBe(true);
  expect(inputs.some(i=>i.kind==='move')).toBe(true);
  expect(inputs.filter(i=>i.kind==='tap').length).toBe(beforeTaps);
  // Wheel zoom must be forwarded with clamped pixel deltaY.
  await page.mouse.move(box!.x+box!.width/2,box!.y+box!.height/2);
  await page.mouse.wheel(0,-120);
  await expect.poll(()=>inputs.filter(i=>i.kind==='wheel').length).toBe(1);
  expect(inputs.find(i=>i.kind==='wheel')!.deltaY).toBe(-120);
  await page.getByRole('button',{name:'停止分享',exact:true}).click();
  await expect(live).toHaveCount(0);
});

test('real Chromium CDP Input.dispatchMouseEvent + Input.insertText + Focus Emulation delivers trusted click, drag, wheel, and Chinese typing',async({page})=>{
  await page.setViewportSize({width:1024,height:800});
  await page.setContent(`<!doctype html><html><body style="margin:0;background:#111;color:#fff">
    <button id="btn" style="position:fixed;left:40px;top:40px;width:120px;height:40px">Click</button>
    <div id="drag" style="position:fixed;left:200px;top:40px;width:300px;height:300px;background:#222"></div>
    <input id="inp" style="position:fixed;left:40px;top:120px;width:200px;height:32px" />
  </body></html>`);
  await page.evaluate(()=>{
    const log:{clicks:number;trustedClick:boolean;dragMoves:number;wheelDeltaY:number;hasFocus:boolean}={clicks:0,trustedClick:false,dragMoves:0,wheelDeltaY:0,hasFocus:false};
    Object.defineProperty(window,'__cdpLog',{value:log});
    document.getElementById('btn')!.addEventListener('click',e=>{log.clicks++;log.trustedClick=e.isTrusted;log.hasFocus=document.hasFocus();});
    const drag=document.getElementById('drag')!;
    drag.addEventListener('pointermove',e=>{if(e.buttons===1&&e.isTrusted)log.dragMoves++;});
    drag.addEventListener('wheel',e=>{if(e.isTrusted)log.wheelDeltaY+=e.deltaY;},{passive:true});
  });
  const cdp=await page.context().newCDPSession(page);
  await cdp.send('Emulation.setFocusEmulationEnabled',{enabled:true});
  // Click button at (100, 60)
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:100,y:60,button:'none',buttons:0,modifiers:0,pointerType:'mouse'});
  await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x:100,y:60,button:'left',buttons:1,clickCount:1,modifiers:0,pointerType:'mouse'});
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:100,y:60,button:'left',buttons:0,clickCount:1,modifiers:0,pointerType:'mouse'});
  // Drag on drag area (250,100 -> 400,200) with buttons:1
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:250,y:100,button:'none',buttons:0,modifiers:0,pointerType:'mouse'});
  await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x:250,y:100,button:'left',buttons:1,clickCount:1,modifiers:0,pointerType:'mouse'});
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:320,y:150,button:'left',buttons:1,modifiers:0,pointerType:'mouse'});
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:400,y:200,button:'left',buttons:1,modifiers:0,pointerType:'mouse'});
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:400,y:200,button:'left',buttons:0,clickCount:1,modifiers:0,pointerType:'mouse'});
  // Wheel zoom on drag area
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseWheel',x:300,y:150,deltaX:0,deltaY:-120,modifiers:0,pointerType:'mouse'});
  // Click input box & insert Chinese text
  await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x:100,y:136,button:'left',buttons:1,clickCount:1,modifiers:0,pointerType:'mouse'});
  await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:100,y:136,button:'left',buttons:0,clickCount:1,modifiers:0,pointerType:'mouse'});
  await cdp.send('Input.insertText',{text:'直接控制 Obsidian'});
  const result=await page.evaluate(()=>({
    ...(window as unknown as {__cdpLog:Record<string,unknown>}).__cdpLog,
    inputValue:(document.getElementById('inp') as HTMLInputElement).value
  }));
  expect(result).toEqual({clicks:1,trustedClick:true,dragMoves:2,wheelDeltaY:-120,hasFocus:true,inputValue:'直接控制 Obsidian'});
  await cdp.send('Emulation.setFocusEmulationEnabled',{enabled:false});
});


// Exercise the production viewport and its input scheduler. Only the local
// transport response is gated; no real Obsidian session or screen is involved.
async function openInputBackpressureFixture(page:Page){
  const parser=new H264PacketParser(),units:Array<{bytes:string;width:number;height:number;keyframe:boolean}>=[];
  parser.push(readFileSync('.local-ci/hardware-video-fixture.bin'),p=>units.push({
    bytes:Buffer.from(p.bytes).toString('base64'),width:p.header.width,height:p.header.height,keyframe:p.header.keyframe
  }));
  const token='T'.repeat(32),workspace='a'.repeat(64),lease='L'.repeat(24);
  let active=false;
  const inputs:NativePointer[]=[];
  const wheelGates:Array<Promise<void>>=[];
  function holdNextWheel(){
    let release!:()=>void;
    wheelGates.push(new Promise<void>(resolve=>{release=resolve;}));
    return release;
  }
  await page.addInitScript(({units,token,workspace,lease})=>{
    const original=window.fetch.bind(window);
    window.fetch=async(input,init)=>{
      const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
      if(!url.startsWith('http://127.0.0.1:27127/native-view/h264?'))return original(input,init);
      const headers=new Headers(init?.headers);
      if(headers.get('Authorization')!=='Bearer '+token||headers.get('X-BP-Workspace')!==workspace)return new Response(null,{status:403});
      let frame=0,timer=0,closed=false;
      const body=new ReadableStream<Uint8Array>({
        start(controller){
          function stop(){if(closed)return;closed=true;window.clearInterval(timer);try{controller.close();}catch{/* cancelled */}}
          init?.signal?.addEventListener('abort',stop,{once:true});
          timer=window.setInterval(()=>{
            if(init?.signal?.aborted){stop();return;}
            const unit=units[frame%units.length],capturedAt=Date.now(),seq=++frame;
            const meta={version:1,sequence:seq,width:unit.width,height:unit.height,keyframe:unit.keyframe,timestampUs:Math.round(seq*1000000/60),capturedAt,encodedAt:capturedAt+1,native:{lease,frame:seq,width:unit.width,height:unit.height,scope:'window',method:'compositor',capturedAt,captureMs:1,controls:[],selections:[],cursor:0}};
            const header=new TextEncoder().encode(JSON.stringify(meta)),bytes=Uint8Array.from(atob(unit.bytes),c=>c.charCodeAt(0));
            const packet=new Uint8Array(8+header.length+bytes.length),view=new DataView(packet.buffer);
            view.setUint32(0,header.length);view.setUint32(4,bytes.length);
            packet.set(header,8);packet.set(bytes,8+header.length);controller.enqueue(packet);
          },1000/60);
        },
        cancel(){closed=true;window.clearInterval(timer);}
      });
      return new Response(body,{headers:{'content-type':'application/x-bp-h264-stream'}});
    };
  },{units,token,workspace,lease});
  await page.route('**/api/obsidian/sync?identity=1',r=>r.fulfill({json:{workspace}}));
  await page.route('http://127.0.0.1:27127/**',async r=>{
    const req=r.request(),u=new URL(req.url());
    const headers={'access-control-allow-origin':'http://127.0.0.1:4337','access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type, X-BP-Workspace'};
    const reply=(json:unknown)=>r.fulfill({headers,json});
    if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
    if(u.pathname==='/status')return reply({version:1,ready:true});
    const info={version:1,activeVault:'Fixture Vault',syncAllowed:true,vaults:[{id:'a',name:'Fixture Vault',active:true}]};
    if(u.pathname==='/pair')return reply({token,...info});
    if(u.pathname==='/info')return reply(info);
    if(u.pathname==='/graph')return reply({notes:[]});
    if(u.pathname==='/native-view/status')return reply({available:true,active,lease:active?lease:undefined,phase:'live',scope:'window',transport:'h264-v1'});
    if(u.pathname==='/native-view/events')return reply({lease,active,cursor:0,selections:[]});
    if(u.pathname==='/native-view/input'){
      const value=req.postDataJSON() as NativePointer;inputs.push(value);
      if(value.kind==='wheel'&&wheelGates.length)await wheelGates.shift();
      return reply({accepted:true});
    }
    if(u.pathname==='/native-view/stop'){active=false;return reply({ok:true});}
    return reply({ok:true});
  });
  await page.setViewportSize({width:1100,height:900});
  await page.goto('/');
  await page.getByRole('button',{name:'偵測 Obsidian Bridge'}).click();
  await page.getByPlaceholder('Obsidian Bridge 顯示嘅一次性配對碼').fill('C'.repeat(32));
  await page.getByRole('button',{name:'配對現有 Vault'}).click();
  await expect(page.getByRole('button',{name:'連接已授權 App 視窗',exact:true})).toBeVisible();
  await page.getByRole('button',{name:'連接已授權 App 視窗',exact:true}).click();
  active=true;
  const live=page.getByRole('img',{name:'Obsidian 原生 Graph 即時畫面'});
  await expect(live).toBeVisible({timeout:10000});
  await expect.poll(()=>live.evaluate((el:HTMLCanvasElement)=>el.width===1920&&el.height===1080),{timeout:10000}).toBe(true);
  await live.scrollIntoViewIfNeeded();
  return {live,inputs,holdNextWheel};
}

type WheelSample={dx?:number;dy:number;shift?:boolean;x?:number};
async function sendWheelFrames(page:Page,samples:WheelSample[]){
  await page.getByRole('img',{name:'Obsidian 原生 Graph 即時畫面'}).evaluate(async(el,events)=>{
    const rect=el.getBoundingClientRect();
    for(const sample of events){
      await new Promise<void>(resolve=>requestAnimationFrame(()=>resolve()));
      el.dispatchEvent(new WheelEvent('wheel',{
        bubbles:true,cancelable:true,clientX:rect.left+rect.width*(sample.x??0.5),clientY:rect.top+rect.height*0.5,
        deltaX:sample.dx??0,deltaY:sample.dy,deltaMode:0,shiftKey:sample.shift??false
      }));
    }
    // Let the viewport flush its final rAF sample before a later discrete input.
    await new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())));
  },samples);
}

test('scroll regression: cursor is neutral until a real left drag and resets on release, cancel and capture loss',async({page})=>{
  const {live}=await openInputBackpressureFixture(page);
  await expect(live).toHaveCSS('cursor','default');
  const box=(await live.boundingBox())!;
  const x=box.x+box.width*0.45,y=box.y+box.height*0.5;
  await live.evaluate(el=>el.addEventListener('pointerdown',e=>el.setAttribute('data-fixture-pointer-id',String((e as PointerEvent).pointerId))));
  await page.mouse.move(x,y);
  await page.mouse.down();
  await expect(live).toHaveCSS('cursor','default');
  await page.mouse.move(x+2,y+1);
  await expect(live).toHaveCSS('cursor','default');
  await page.mouse.move(x+30,y);
  await expect(live).toHaveCSS('cursor','grabbing');
  await page.mouse.up();
  await expect(live).toHaveCSS('cursor','default');
  for(const button of ['right','middle'] as const){
    await page.mouse.move(x,y);await page.mouse.down({button});
    await page.mouse.move(x+30,y);
    await expect(live).toHaveCSS('cursor','default');
    await page.mouse.up({button});
  }
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+30,y);
  await expect(live).toHaveCSS('cursor','grabbing');
  const pointerId=Number(await live.getAttribute('data-fixture-pointer-id'));
  await live.dispatchEvent('pointercancel',{pointerId,clientX:x+30,clientY:y});
  await expect(live).toHaveCSS('cursor','default');
  await page.mouse.up();
  await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+30,y);
  await expect(live).toHaveCSS('cursor','grabbing');
  await live.evaluate((el,id)=>el.releasePointerCapture(id),Number(await live.getAttribute('data-fixture-pointer-id')));
  await page.mouse.move(x+31,y);
  await expect(live).toHaveCSS('cursor','default');
  await page.mouse.up();
});

test('scroll regression: delayed acknowledgement coalesces wheel backlog without losing distance or delaying a later tap and key',async({page})=>{
  const {live,inputs,holdNextWheel}=await openInputBackpressureFixture(page);
  const box=(await live.boundingBox())!,x=box.x+box.width/2,y=box.y+box.height/2;
  await page.mouse.move(x,y);
  const release=holdNextWheel();
  try{
    await sendWheelFrames(page,[{dx:3,dy:24}]);
    await expect.poll(()=>inputs.filter(i=>i.kind==='wheel').length).toBe(1);
    await sendWheelFrames(page,Array.from({length:12},()=>({dx:2,dy:18})));
    expect(inputs.filter(i=>i.kind==='wheel')).toHaveLength(1);
    await page.mouse.click(x,y);
    await page.keyboard.press('Enter');
    release();
    await expect.poll(()=>inputs.some(i=>i.kind==='key'&&i.key==='Enter')).toBe(true);
    const wheels=inputs.filter(i=>i.kind==='wheel');
    expect(wheels).toHaveLength(2);
    expect(wheels.reduce((sum,i)=>sum+(i.deltaX??0),0)).toBe(27);
    expect(wheels.reduce((sum,i)=>sum+(i.deltaY??0),0)).toBe(240);
    expect(inputs.filter(i=>i.kind!=='move').map(i=>i.kind)).toEqual(['wheel','wheel','tap','key']);
    console.log('NATIVE_SCROLL_BACKPRESSURE_RECEIPT '+JSON.stringify({wheelSamples:13,wheelRequests:wheels.length,deltaX:27,deltaY:240,order:inputs.filter(i=>i.kind!=='move').map(i=>i.kind),transport:'explicit-ack-gate'}));
  }finally{release();}
});

test('scroll regression: coalescing preserves wheel modifier and target boundaries',async({page})=>{
  const {inputs,holdNextWheel}=await openInputBackpressureFixture(page);
  const release=holdNextWheel();
  try{
    await sendWheelFrames(page,[{dy:1}]);
    await expect.poll(()=>inputs.filter(i=>i.kind==='wheel').length).toBe(1);
    await sendWheelFrames(page,[
      ...Array.from({length:3},()=>({dy:10})),
      ...Array.from({length:3},()=>({dy:20,shift:true})),
      ...Array.from({length:3},()=>({dy:30,shift:true,x:0.7})),
      ...Array.from({length:3},()=>({dy:-5,x:0.7}))
    ]);
    release();
    await expect.poll(()=>inputs.filter(i=>i.kind==='wheel').reduce((sum,i)=>sum+(i.deltaY??0),0)).toBe(166);
    const wheels=inputs.filter(i=>i.kind==='wheel');
    expect(wheels.map(i=>({deltaY:i.deltaY,modifiers:i.modifiers??[]}))).toEqual([
      {deltaY:1,modifiers:[]},{deltaY:30,modifiers:[]},{deltaY:60,modifiers:['shift']},
      {deltaY:90,modifiers:['shift']},{deltaY:-15,modifiers:[]}
    ]);
    expect(wheels[2].x).toBeCloseTo(0.5,2);
    expect(wheels[3].x).toBeCloseTo(0.7,2);
  }finally{release();}
});

test('scroll regression: stopping a share discards pending wheel input behind an in-flight request',async({page})=>{
  const {live,inputs,holdNextWheel}=await openInputBackpressureFixture(page);
  const release=holdNextWheel();
  try{
    await sendWheelFrames(page,[{dy:24}]);
    await expect.poll(()=>inputs.filter(i=>i.kind==='wheel').length).toBe(1);
    await sendWheelFrames(page,Array.from({length:8},()=>({dy:18})));
    await page.getByRole('button',{name:'停止分享',exact:true}).click();
    await expect(live).toHaveCount(0);
    release();
    await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
    expect(inputs.filter(i=>i.kind==='wheel')).toHaveLength(1);
  }finally{release();}
});


test('latency regression: an idle wheel starts transport in the input turn without a preliminary animation frame',async({page})=>{
  const {live,inputs,holdNextWheel}=await openInputBackpressureFixture(page);
  const release=holdNextWheel();
  try{
    const result=await live.evaluate(el=>{
      const original=window.fetch;
      let synchronousStarts=0;
      window.fetch=(input,init)=>{
        const url=typeof input==='string'?input:input instanceof URL?input.href:input.url;
        if(url==='http://127.0.0.1:27127/native-view/input'&&typeof init?.body==='string'){
          const payload=JSON.parse(init.body);
          if(payload.kind==='wheel')synchronousStarts++;
        }
        return original(input,init);
      };
      try{
        const rect=el.getBoundingClientRect();
        el.dispatchEvent(new WheelEvent('wheel',{bubbles:true,cancelable:true,clientX:rect.left+rect.width/2,clientY:rect.top+rect.height/2,deltaY:12}));
        return {synchronousStarts};
      }finally{window.fetch=original;}
    });
    expect(result.synchronousStarts).toBe(1);
    await expect.poll(()=>inputs.filter(i=>i.kind==='wheel').length).toBe(1);
    console.log('NATIVE_FIRST_WHEEL_RECEIPT '+JSON.stringify({synchronousTransportStarts:result.synchronousStarts,preliminaryAnimationFrames:0}));
  }finally{release();}
});

test('latency regression: rapid pointer samples retain the newest position while transport is busy',async({page})=>{
  const {live,inputs,holdNextWheel}=await openInputBackpressureFixture(page);
  const box=(await live.boundingBox())!,x=box.x+box.width*0.4,y=box.y+box.height/2;
  await live.evaluate(el=>el.addEventListener('pointerdown',e=>el.setAttribute('data-fixture-pointer-id',String((e as PointerEvent).pointerId))));
  await page.mouse.move(x,y);
  const release=holdNextWheel();
  try{
    await sendWheelFrames(page,[{dy:1}]);
    await expect.poll(()=>inputs.filter(i=>i.kind==='wheel').length).toBe(1);
    await page.mouse.down();
    const sample=await live.evaluate(el=>{
      const rect=el.getBoundingClientRect(),pointerId=Number(el.getAttribute('data-fixture-pointer-id'));
      const started=performance.now();
      for(const fraction of [0.5,0.6])el.dispatchEvent(new PointerEvent('pointermove',{
        bubbles:true,cancelable:true,pointerId,pointerType:'mouse',isPrimary:true,button:-1,buttons:1,
        clientX:rect.left+rect.width*fraction,clientY:rect.top+rect.height/2
      }));
      return {sampleIntervalMs:performance.now()-started,expectedX:0.6};
    });
    release();
    await expect.poll(()=>inputs.filter(i=>i.kind==='move').at(-1)?.x).toBeCloseTo(sample.expectedX,2);
    console.log('NATIVE_RAPID_MOVE_RECEIPT '+JSON.stringify({...sample,lastDeliveredX:inputs.filter(i=>i.kind==='move').at(-1)?.x}));
  }finally{release();await page.mouse.up();}
});

for(const finish of ['up','cancel'] as const){
  test('latency regression: '+finish+' preserves the correct final drag position without a stale move or tap',async({page})=>{
    const {live,inputs,holdNextWheel}=await openInputBackpressureFixture(page);
    const box=(await live.boundingBox())!,x=box.x+box.width*0.3,y=box.y+box.height/2;
    await live.evaluate(el=>el.addEventListener('pointerdown',e=>el.setAttribute('data-fixture-pointer-id',String((e as PointerEvent).pointerId))));
    await page.mouse.move(x,y);
    const release=holdNextWheel();
    try{
      await sendWheelFrames(page,[{dy:1}]);
      await expect.poll(()=>inputs.filter(i=>i.kind==='wheel').length).toBe(1);
      await page.mouse.down();
      await page.mouse.move(box.x+box.width*0.5,y);
      await live.evaluate((el,finish)=>{
        const rect=el.getBoundingClientRect(),pointerId=Number(el.getAttribute('data-fixture-pointer-id'));
        el.dispatchEvent(new PointerEvent(finish==='up'?'pointerup':'pointercancel',{
          bubbles:true,cancelable:true,pointerId,pointerType:'mouse',isPrimary:true,button:0,buttons:0,
          clientX:rect.left+rect.width*0.7,clientY:rect.top+rect.height/2
        }));
      },finish);
      await expect(live).toHaveCSS('cursor','default');
      release();
      await expect.poll(()=>inputs.some(i=>i.kind===finish)).toBe(true);
      const drag=inputs.slice(inputs.findIndex(i=>i.kind==='down'));
      const moves=drag.filter(i=>i.kind==='move');
      expect(moves).toHaveLength(1);
      expect(moves[0].x).toBeCloseTo(finish==='up'?0.7:0.5,2);
      expect(drag.map(i=>i.kind)).toEqual(['down','move',finish]);
      expect(drag.some(i=>i.kind==='tap')).toBe(false);
      console.log('NATIVE_DRAG_RELEASE_RECEIPT '+JSON.stringify({finish,lastMoveX:moves[0].x,releaseX:drag.at(-1)?.x,order:drag.map(i=>i.kind)}));
    }finally{release();await page.mouse.up();}
  });
}


test('GOP catch-up decodes only the latest complete native H264 chain with identical final pixels',async({page})=>{
  const fixture=readFileSync('.local-ci/hardware-video-fixture.bin');
  const source=readFileSync('lib/obsidian-native-h264.ts','utf8');
  const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
  const server=createServer((req,res)=>{
    if(req.url==='/fixture'){res.setHeader('Content-Type','application/octet-stream');res.end(fixture);return;}
    res.setHeader('Content-Type','text/html');res.end('<!doctype html><body></body>');
  });
  await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));
  const address=server.address();if(!address||typeof address==='string')throw Error('bad address');
  try{
    await page.goto('http://127.0.0.1:'+address.port);
    const result=await page.evaluate(async code=>{
      type Packet={header:{sequence:number;keyframe:boolean};bytes:Uint8Array};
      type Decoder={push(packet:Packet):Promise<void>;flush():Promise<void>;close():void;stats:{decoded:number;displayed:number;rejected:number}};
      const m={exports:{} as Record<string,unknown>};
      new Function('module','exports',code)(m,m.exports);
      const Parser=m.exports.H264PacketParser as new()=>{push(b:Uint8Array,cb:(p:Packet)=>void):void};
      const Decoder=m.exports.H264CanvasDecoder as new(c:HTMLCanvasElement,onError:(s:string)=>void,onPaint:(h:Packet['header'])=>void)=>Decoder;
      const latestGop=m.exports.latestH264GopStart as (p:readonly Packet[])=>number;
      const packets:Packet[]=[];
      new Parser().push(new Uint8Array(await(await fetch('/fixture')).arrayBuffer()),p=>packets.push(p));
      const start=latestGop(packets);
      const retained=packets.slice(start);
      const decode=async(selected:Packet[])=>{
        const canvas=document.createElement('canvas');document.body.append(canvas);
        let resolveFinal!:()=>void,rejectFinal!:(e:Error)=>void;
        const finalPaint=new Promise<void>((resolve,reject)=>{resolveFinal=resolve;rejectFinal=reject;});
        const errors:string[]=[];
        const decoder=new Decoder(canvas,e=>{errors.push(e);rejectFinal(Error(e));},h=>{if(h.sequence===packets.at(-1)!.header.sequence)resolveFinal();});
        try{
          for(const p of selected)await decoder.push(p);
          await decoder.flush();await finalPaint;
          const pixels=canvas.getContext('2d')!.getImageData(0,0,canvas.width,canvas.height).data;
          const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',pixels))).map(b=>b.toString(16).padStart(2,'0')).join('');
          return {stats:{...decoder.stats},errors,digest,width:canvas.width,height:canvas.height,first:selected[0].header.sequence,last:selected.at(-1)!.header.sequence};
        }finally{decoder.close();canvas.remove();}
      };
      return {available:packets.length,start,retained:retained.length,startsOnKey:retained[0].header.keyframe,all:await decode(packets),caughtUp:await decode(retained)};
    },compiled);
    console.log('BROWSER_H264_GOP_RECEIPT '+JSON.stringify(result));
    expect(result.available).toBe(180);
    expect(result.start).toBe(120);
    expect(result.retained).toBe(60);
    expect(result.startsOnKey).toBe(true);
    expect(result.all.errors).toEqual([]);
    expect(result.caughtUp.errors).toEqual([]);
    expect(result.all.stats.decoded).toBe(180);
    expect(result.caughtUp.stats.decoded).toBe(60);
    expect(result.all.stats.rejected).toBe(0);
    expect(result.caughtUp.stats.rejected).toBe(0);
    expect(result.caughtUp.last).toBe(result.all.last);
    expect(result.caughtUp.width).toBe(1920);
    expect(result.caughtUp.height).toBe(1080);
    expect(result.caughtUp.digest).toBe(result.all.digest);
  }finally{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()));}
});
