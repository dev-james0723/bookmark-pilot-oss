import {expect,test,type Page} from '@playwright/test';

const workspace='a'.repeat(64),token='T'.repeat(32),lease='L'.repeat(24);
const graphNotes=[
  {path:'Social Intelligence/Bookmarks/Readable Post.md',text:'---\nkind: "bookmark"\ntitle: "Readable Post"\nsource_url: "https://x.com/a/status/123"\n---\n[[Social Intelligence/Topics/Design]]'},
  {path:'Social Intelligence/Bookmarks/Second Post.md',text:'---\nkind: "bookmark"\ntitle: "Second Post"\nsource_url: "https://x.com/a/status/456"\n---\n[[Social Intelligence/Topics/Design]]'},
  {path:'Social Intelligence/Topics/Design.md',text:'---\nkind: "topic"\ntitle: "Design"\n---\n'},
  {path:'Social Intelligence/Topics/Empty.md',text:'---\nkind: "topic"\ntitle: "Empty topic"\n---\n'}
];
const info={version:1,activeVault:'Existing Vault',syncAllowed:true,vaults:[{id:'a',name:'Existing Vault',active:true}]};
const row=(id:string)=>({id,title:id==='123'?'Readable Post':'Second Post',text:'Saved original content for '+id,author:'fixture',source_url:'https://x.com/a/status/'+id,topics:['Design'],published_at:null,first_seen_at:'2026-11-01T00:00:00Z'});
async function cloudRoutes(page:Page){
  await page.route('**/api/library/bookmark?**',async r=>{
    const id=new URL(r.request().url()).searchParams.get('id')||'';
    return r.fulfill(id==='123'||id==='456'?{json:{bookmark:row(id),focus:[]}}:{status:404,json:{error:'not-found'}});
  });
  await page.route('**/api/obsidian/sync?identity=1',r=>r.fulfill({json:{workspace}}));
}
test('direct post deep link uses the existing library reader drawer without an SVG graph',async({page})=>{
  await cloudRoutes(page);
  await page.goto('/?bookmark=123');
  const drawer=page.getByRole('region',{name:'關係圖收藏預覽'});
  await expect(drawer).toBeVisible();
  await expect(drawer.getByText('Readable Post',{exact:true}).first()).toBeVisible();
  await expect(drawer.getByRole('link',{name:'開啟收藏頁'})).toHaveAttribute('href','/library?bookmark=123');
  await drawer.getByText('已儲存的原文',{exact:true}).click();
  await expect(drawer.getByText('Saved original content for 123').first()).toBeVisible();
  await expect(page.getByText('直接顯示 Obsidian 本身')).toBeVisible();
  await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.body.scrollWidth)).toBeLessThanOrEqual(391);
  await drawer.getByRole('button',{name:'關閉收藏預覽'}).click();
  await expect(drawer).toHaveCount(0);
  await expect(page.getByRole('region',{name:'Obsidian 原生 Graph 畫面'})).toBeVisible();
});
test('paired native graph frame, canvas click selection, topic preview and missing mapping feedback',async({page})=>{
  await cloudRoutes(page);
  await page.goto('/');
  const image=await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=640;c.height=320;
    const ctx=c.getContext('2d')!;ctx.fillStyle='#202020';ctx.fillRect(0,0,640,320);ctx.fillStyle='#eeeeee';ctx.fillRect(50,50,100,100);
    return c.toDataURL('image/jpeg');
  });
  let active=false,frame=0,cursor=0,frameAttempts=0;let selected:string|undefined;const events:string[]=[];
  let filterValue='';const filterId='F'.repeat(16);
  await page.route('http://127.0.0.1:27127/**',async r=>{
    const req=r.request(),u=new URL(req.url());
    const headers={'access-control-allow-origin':'http://127.0.0.1:4337','access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type, X-BP-Workspace'};
    const reply=(json:unknown)=>r.fulfill({headers,json});
    if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
    if(u.pathname==='/status')return reply({version:1,ready:true});
    if(u.pathname==='/pair')return reply({token,...info});
    if(u.pathname==='/info')return reply(info);
    if(u.pathname==='/graph')return reply({notes:graphNotes});
    if(u.pathname==='/native-view/status')return reply({available:true,active,lease:active?lease:undefined,phase:active?'starting':'idle',reason:active?'waiting-first-frame':'not-shared'});
    if(u.pathname==='/native-view/events'){
      const after=Number(u.searchParams.get('after')||0);
      return reply({lease,active,cursor,selections:selected&&after<cursor?[{seq:cursor,nodeId:selected}]:[]});
    }
    if(u.pathname==='/native-view/frame'){
      if(++frameAttempts<=5)return r.fulfill({status:409,headers,json:{error:'native-frame-unavailable'}});
      return reply({lease,frame:++frame,width:640,height:320,image,method:'compositor',controls:[{id:filterId,label:'Filter files',kind:'text',value:filterValue}],selections:[],cursor});
    }
    if(u.pathname==='/native-view/input'){
      const body=req.postDataJSON();expect(body.lease).toBe(lease);expect(body.x).toBeGreaterThanOrEqual(0);expect(body.x).toBeLessThanOrEqual(1);
      events.push(body.kind);
      if(body.kind==='up'){selected='Social Intelligence/Bookmarks/Readable Post';cursor++;}
      return reply({accepted:true});
    }
    if(u.pathname==='/native-view/control'){
      const body=req.postDataJSON();expect(body.lease).toBe(lease);expect(body.id).toBe(filterId);expect(body.frame).toBeGreaterThan(0);
      filterValue=body.value;return reply({accepted:true,value:filterValue});
    }
    if(u.pathname==='/native-view/stop'){active=false;return reply({ok:true});}
    return reply({ok:true});
  });
  await page.getByRole('button',{name:'偵測 Obsidian Bridge'}).click();
  await page.getByPlaceholder('Obsidian Bridge 顯示嘅一次性配對碼').fill('C'.repeat(32));
  await page.getByRole('button',{name:'配對現有 Vault'}).click();
  await expect(page.getByText('4 個已索引節點 · 2 條已解析 Wikilinks')).toBeVisible();
  await page.getByText('其他模式',{exact:true}).click();
  await page.getByRole('button',{name:'連接原生 Graph',exact:true}).click();
  await expect(page.getByText('等待本機批准分享',{exact:true})).toBeVisible();
  active=true; // The owner confirms the native Obsidian modal after the browser is already waiting.
  const live=page.getByAltText('Obsidian 原生 Graph 即時畫面');
  await expect(live).toBeVisible({timeout:12000});
  expect(frameAttempts).toBeGreaterThan(5);
  await page.getByText('Obsidian 原生 Graph 設定（1）',{exact:true}).click();
  await page.getByLabel('Filter files',{exact:true}).fill('tag:#engineering');
  await page.getByRole('button',{name:'套用',exact:true}).click();
  await expect.poll(()=>filterValue).toBe('tag:#engineering');
  await live.click({position:{x:40,y:40}});
  const drawer=page.getByRole('region',{name:'關係圖收藏預覽'});
  await expect(drawer.getByText('Readable Post',{exact:true}).first()).toBeVisible();
  expect(events).toContain('down');expect(events).toContain('up');
  await drawer.getByRole('button',{name:'關閉收藏預覽'}).click();
  await expect(live).toBeVisible();
  await page.getByRole('button',{name:/^Design.*相關收藏/}).click();
  await expect(drawer.getByRole('heading',{name:'Design'})).toBeVisible();
  await drawer.getByRole('button',{name:/Second Post.*預覽原帖/}).click();
  await expect(drawer.getByText('Second Post',{exact:true}).first()).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(drawer).toHaveCount(0);
  await page.getByRole('button',{name:/^Empty topic.*相關收藏/}).click();
  await expect(drawer.getByText('目前未有可驗證嘅直接相關 X 收藏。')).toBeVisible();
  await drawer.getByRole('button',{name:'關閉收藏預覽'}).click();
  await page.getByRole('button',{name:'停止分享',exact:true}).click();
  await expect(live).toHaveCount(0);expect(active).toBe(false);
});

test('native bridge capture pipeline reads live pixels from an actual Chromium canvas',async({page})=>{
  await page.goto('/');
  const {readFileSync}=await import('node:fs');
  const source=readFileSync('integrations/obsidian-bookmark-pilot/native-view.cjs','utf8');
  const compositorSource=readFileSync('integrations/obsidian-bookmark-pilot/native-compositor.cjs','utf8');
  const result=await page.evaluate(async ({source,compositorSource})=>{
    // Test only: execute our authored capture module in a Chromium renderer.
    // The synthetic canvas is an isolated graphics fixture, not Obsidian.
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
    canvas.style.cssText='position:fixed;left:0;top:0;width:320px;height:180px';
    document.body.appendChild(canvas);
    const context=canvas.getContext('2d')!;
    let n=0;
    const render=()=>{context.fillStyle='#152035';context.fillRect(0,0,320,180);context.fillStyle=n%2?'#77ccbb':'#d8bd72';context.fillRect(40+(n%10),30,150,120);n++;};
    render();const interval=window.setInterval(render,30);
    const nodeModule:{exports:Record<string,unknown>}={exports:{}};
    const compositorModule:{exports:Record<string,unknown>}={exports:{}};
    new Function('module',compositorSource)(compositorModule);
    const localRequire=(name:string)=>{
      if(name==='./native-compositor.cjs')return compositorModule.exports;
      if(name==='node:crypto')return {randomBytes:()=>({toString:()=> 'L'.repeat(24)})};
      if(name==='./core.cjs')return {scoped:(path:string)=>path.startsWith('Social Intelligence/')&&path.endsWith('.md')};
      throw Error('unexpected test dependency');
    };
    new Function('require','module',source)(localRequire,nodeModule);
    const make=nodeModule.exports.createNativeView as (x:unknown)=>{
      start:()=>Promise<{active:boolean}>;read:()=>{image:string;width:number;height:number;lease:string;frame:number};
      input:(x:unknown)=>unknown;stop:()=>void;events:(x:number)=>{selections:unknown[]};onFile:(x:unknown)=>void;
    };
    const leaf={view:{getViewType:()=> 'graph',containerEl:document.body}};
    const view=make({workspace:{activeLeaf:leaf},doc:document});
    const got:Array<{type:string;clientX:number;clientY:number}>=[];
    canvas.addEventListener('pointerdown',e=>got.push({type:e.type,clientX:e.clientX,clientY:e.clientY}));
    canvas.addEventListener('pointerup',()=>view.onFile({path:'Social Intelligence/Bookmarks/Fixture.md'}));
    try{
      const status=await view.start();let frame;
      for(let i=0;i<40;i++){await new Promise(r=>setTimeout(r,50));try{frame=view.read();break;}catch{/* wait for actual captured frame */}}
      if(!frame)throw Error('No live captured pixels');
      const p={lease:frame.lease,frame:frame.frame,x:.5,y:.5};
      view.input({...p,kind:'down'});view.input({...p,kind:'up'});
      await new Promise(r=>setTimeout(r,100));const next=view.read();
      return {active:status.active,width:frame.width,height:frame.height,jpeg:frame.image.startsWith('data:image/jpeg;base64,'),changed:frame.image!==next.image,events:got,selections:view.events(0).selections};
    }finally{view.stop();clearInterval(interval);canvas.remove();}
  },{source,compositorSource});
  expect(result).toMatchObject({active:true,width:320,height:180,jpeg:true,changed:true,events:[{type:'pointerdown',clientX:160,clientY:90}],selections:[{seq:1,nodeId:'Social Intelligence/Bookmarks/Fixture'}]});
});

test('compositor clips the actual graph surface and native DOM controls, refuses overlays and stale control references',async({page})=>{
  await page.goto('/');
  const {readFileSync}=await import('node:fs');
  const source=readFileSync('integrations/obsidian-bookmark-pilot/native-view.cjs','utf8');
  const compositorSource=readFileSync('integrations/obsidian-bookmark-pilot/native-compositor.cjs','utf8');
  // The Electron API is a contract fixture; DOM hit testing and event delivery
  // are real Chromium. A live Obsidian acceptance test is separate.
  const result=await page.evaluate(async ({source,compositorSource})=>{
    const root=document.createElement('div');root.className='view-content';
    root.style.cssText='position:fixed;z-index:100000;left:20px;top:30px;width:400px;height:220px;background:#152035;';
    document.body.appendChild(root);
    const canvas=document.createElement('canvas');canvas.width=400;canvas.height=220;
    canvas.style.cssText='position:absolute;inset:0;width:400px;height:220px;';
    root.appendChild(canvas);
    const ctx=canvas.getContext('2d')!;
    ctx.fillStyle='#152035';ctx.fillRect(0,0,400,220);ctx.fillStyle='#77ccbb';ctx.fillRect(50,50,100,100);
    const controls=document.createElement('div');controls.className='graph-controls';
    controls.style.cssText='position:absolute;right:0;top:0;width:170px;height:160px;background:white;';
    root.appendChild(controls);
    const button=document.createElement('button');button.textContent='Filters';controls.appendChild(button);
    const filter=document.createElement('input');filter.type='search';filter.setAttribute('aria-label','Filter files');filter.style.width='140px';controls.appendChild(filter);
    const range=document.createElement('input');range.type='range';range.min='0';range.max='100';range.value='50';range.setAttribute('aria-label','Repel force');range.style.width='140px';controls.appendChild(range);
    const privateButton=document.createElement('button');privateButton.textContent='Outside';
    privateButton.style.cssText='position:fixed;top:0;left:0;z-index:100001;';document.body.appendChild(privateButton);
    let clicks=0,filterValue='',force='',outside=0,canvasDown=0,canvasUp=0,wheels=0;
    button.addEventListener('click',()=>clicks++);
    filter.addEventListener('input',()=>filterValue=filter.value);
    range.addEventListener('input',()=>force=range.value);
    privateButton.addEventListener('click',()=>outside++);
    canvas.addEventListener('pointerdown',()=>canvasDown++);
    canvas.addEventListener('pointerup',()=>canvasUp++);
    canvas.addEventListener('wheel',()=>wheels++);
    const captures:unknown[]=[];
    const bitmap=new Uint8Array([0,0,0,255,0,0,0,255,200,100,50,255,0,0,0,255]);
    const image={isEmpty:()=>false,getSize:()=>({width:400,height:220}),toBitmap:()=>bitmap,toJPEG:()=>[255,216,255,217]};
    Object.defineProperty(window,'electron',{configurable:true,value:{remote:{getCurrentWebContents:()=>({
      getZoomFactor:()=>1,capturePage:async(rect:unknown,options:unknown)=>{captures.push({rect,options});return image;}
    })}}});
    const compositorModule:{exports:Record<string,unknown>}={exports:{}};
    new Function('module','Buffer',compositorSource)(compositorModule,{from:(value:number[])=>({toString:()=>btoa(String.fromCharCode(...value))})});
    const nodeModule:{exports:Record<string,unknown>}={exports:{}};
    let counter=0;
    const require=(name:string)=>{
      if(name==='node:crypto')return {randomBytes:(n:number)=>({toString:()=>String(++counter).padStart(n===18?24:16,'L')})};
      if(name==='./core.cjs')return {scoped:()=>true};
      if(name==='./native-compositor.cjs')return compositorModule.exports;
      throw Error('unexpected fixture dependency');
    };
    new Function('require','module',source)(require,nodeModule);
    type Descriptor={id:string;label:string;kind:string;value:string};
    type Frame={lease:string;frame:number;width:number;height:number;method:string;controls:Descriptor[];image:string};
    const make=nodeModule.exports.createNativeView as (x:unknown)=>{
      start:()=>Promise<{active:boolean;method:string}>;readFrame:()=>Promise<Frame>;readiness:()=>{frameCount:number;controlChanges:number;acceptedInputs:number};input:(x:unknown)=>unknown;setControl:(x:unknown)=>unknown;onFile:(x:unknown)=>void;events:(x:number)=>{selections:unknown[]};stop:()=>void;
    };
    const leaf={view:{getViewType:()=> 'graph',containerEl:root}};
    const view=make({workspace:{activeLeaf:leaf},doc:document});
    try{
      const start=await view.start(),first=await view.readFrame();
      const pos=(el:HTMLElement)=>{const r=el.getBoundingClientRect();return{x:(r.left+r.width/2-20)/400,y:(r.top+r.height/2-30)/220};};
      const click={lease:first.lease,frame:first.frame,...pos(button)};
      view.input({...click,kind:'down'});view.input({...click,kind:'up'});
      const point={lease:first.lease,frame:first.frame,x:.15,y:.75};
      view.input({...point,kind:'down'});view.input({...point,kind:'move',x:.2});view.input({...point,kind:'up',x:.2});
      view.input({...point,kind:'wheel',deltaY:100});
      // A drag must not arm a subsequent file-open or create a false Post preview.
      view.onFile({path:'Social Intelligence/Bookmarks/NotSelected.md'});
      const dragSelections=view.events(0).selections.length;
      canvas.addEventListener('click',()=>view.onFile({path:'Social Intelligence/Bookmarks/Real.md'}),{once:true});
      view.input({...point,kind:'tap'});
      const search=first.controls.find(c=>c.label==='Filter files')!,slider=first.controls.find(c=>c.label==='Repel force')!;
      view.setControl({lease:first.lease,frame:first.frame,id:search.id,value:'tag:#engineering'});
      view.setControl({lease:first.lease,frame:first.frame,id:slider.id,value:'70'});
      const next=await view.readFrame();
      filter.remove();
      let stale=false;try{view.setControl({lease:next.lease,frame:next.frame,id:search.id,value:'ignored'});}catch{stale=true;}
      const overlay=document.createElement('div');overlay.className='modal-container';overlay.style.cssText='position:fixed;left:0;top:0;width:500px;height:500px;z-index:100002;background:white;';document.body.appendChild(overlay);
      let blocked=false;try{await view.readFrame();}catch{blocked=true;}overlay.remove();
      return {start,first:{method:first.method,width:first.width,height:first.height,controls:first.controls.map(c=>c.label)},captures,clicks,filterValue,force,outside,canvasDown,canvasUp,wheels,dragSelections,stale,blocked,receipt:view.readiness(),selections:view.events(0).selections};
    }finally{view.stop();root.remove();privateButton.remove();Reflect.deleteProperty(window,'electron');}
  },{source,compositorSource});
  expect(result).toMatchObject({
    start:{active:true,method:'compositor'},
    first:{method:'compositor',width:400,height:220,controls:['Filter files','Repel force']},
    clicks:1,filterValue:'tag:#engineering',force:'70',outside:0,canvasDown:2,canvasUp:2,wheels:1,dragSelections:0,stale:true,blocked:true,
    receipt:{frameCount:2,controlChanges:3,acceptedInputs:7},
    selections:[{seq:1,nodeId:'Social Intelligence/Bookmarks/Real'}]
  });
  expect(result.captures).toEqual([
    {rect:{x:20,y:30,width:400,height:220},options:{stayHidden:true,stayAwake:false}},
    {rect:{x:20,y:30,width:400,height:220},options:{stayHidden:true,stayAwake:false}}
  ]);
});

test('binary live window paints native pixels, uses a single tap, and opens the selected saved post',async({page})=>{
  await cloudRoutes(page);
  await page.goto('/');
  const jpeg=Buffer.from(await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=640;c.height=320;
    const ctx=c.getContext('2d')!;ctx.fillStyle='#142035';ctx.fillRect(0,0,640,320);ctx.fillStyle='#77ccbb';ctx.fillRect(10,10,100,100);
    return c.toDataURL('image/jpeg').split(',')[1];
  }),'base64');
  let active=false,cursor=0,frame=0;
  const events:string[]=[];
  const packet=()=>{
    const json=Buffer.from(JSON.stringify({lease,frame:++frame,width:640,height:320,scope:'window',method:'compositor',capturedAt:Date.now(),captureMs:4,presentation:true,controls:[],selections:cursor?[{seq:cursor,nodeId:'Social Intelligence/Bookmarks/Readable Post'}]:[],cursor}));
    const header=Buffer.alloc(8);header.writeUInt32BE(json.length,0);header.writeUInt32BE(jpeg.length,4);
    return Buffer.concat([header,json,jpeg]);
  };
  await page.route('http://127.0.0.1:27127/**',async r=>{
    const req=r.request(),u=new URL(req.url());
    const headers={'access-control-allow-origin':'http://127.0.0.1:4337','access-control-allow-methods':'GET, POST, OPTIONS','access-control-allow-headers':'Authorization, Content-Type, X-BP-Workspace'};
    const reply=(json:unknown)=>r.fulfill({headers,json});
    if(req.method()==='OPTIONS')return r.fulfill({status:204,headers});
    if(u.pathname==='/status')return reply({version:1,ready:true});
    if(u.pathname==='/pair')return reply({token,...info});
    if(u.pathname==='/info')return reply(info);
    if(u.pathname==='/graph')return reply({notes:graphNotes});
    if(u.pathname==='/native-view/status')return reply({available:true,active,lease:active?lease:undefined,phase:'live',scope:'window',transport:'binary-v1'});
    if(u.pathname==='/native-view/events')return reply({lease,active,cursor,selections:[]});
    if(u.pathname==='/native-view/stream')return r.fulfill({headers:{...headers,'content-type':'application/x-bp-frame-stream'},body:Buffer.concat([packet(),packet()])});
    if(u.pathname==='/native-view/input'){const value=req.postDataJSON();events.push(value.kind);if(value.kind==='tap')cursor++;return reply({accepted:true});}
    if(u.pathname==='/native-view/stop'){active=false;return reply({ok:true});}
    return reply({ok:true});
  });
  await page.getByRole('button',{name:'偵測 Obsidian Bridge'}).click();
  await page.getByPlaceholder('Obsidian Bridge 顯示嘅一次性配對碼').fill('C'.repeat(32));
  await page.getByRole('button',{name:'配對現有 Vault'}).click();
  await expect(page.getByText('4 個已索引節點 · 2 條已解析 Wikilinks')).toBeVisible();
  await page.getByRole('button',{name:'連接已授權 App 視窗',exact:true}).click();
  active=true;
  const live=page.getByRole('img',{name:'Obsidian 原生 Graph 即時畫面'});
  await expect(live).toBeVisible({timeout:10000});
  await expect.poll(()=>live.evaluate((el:HTMLCanvasElement)=>el.getContext('2d')!.getImageData(30,30,1,1).data[1])).toBeGreaterThan(150);
  await expect(page.getByText('完整 Obsidian 視窗 · 本機互動',{exact:true})).toBeVisible();
  await live.click({position:{x:40,y:40}});
  await expect.poll(()=>events.filter(e=>e==='tap').length).toBe(1);
  const drawer=page.getByRole('region',{name:'關係圖收藏預覽'});
  await expect(drawer.getByText('Readable Post',{exact:true}).first()).toBeVisible();
  await drawer.getByRole('button',{name:'關閉收藏預覽'}).click();
  await page.getByRole('button',{name:'停止分享',exact:true}).click();
  await expect(live).toHaveCount(0);
});

test('app-first sharing starts on a markdown view with no graph and keeps the same approved window across navigation',async({page})=>{
  await page.goto('/');
  const {readFileSync}=await import('node:fs');
  const source=readFileSync('integrations/obsidian-bookmark-pilot/native-view.cjs','utf8');
  const compositorSource=readFileSync('integrations/obsidian-bookmark-pilot/native-compositor.cjs','utf8');
  const result=await page.evaluate(async ({source,compositorSource})=>{
    const root=document.createElement('main');
    root.className='view-content';
    root.style.cssText='position:fixed;inset:0;z-index:99999;background:#25272c';
    const side=document.createElement('div');side.className='nav-files-container';
    side.style.cssText='position:absolute;top:10px;left:10px;width:200px;height:200px';
    const file=document.createElement('button');file.className='nav-file-title';
    file.setAttribute('data-path','Social Intelligence/Bookmarks/Readable Post.md');
    file.textContent='Open saved post';side.appendChild(file);root.appendChild(side);document.body.appendChild(root);
    let captures=0,opened=0,nativeClicks=0,mode='markdown';
    file.addEventListener('click',()=>nativeClicks++);
    const size={width:window.innerWidth,height:window.innerHeight};
    const ratio=Math.min(1,1440/size.width,1000/size.height);
    const scaled={width:Math.max(1,Math.round(size.width*ratio)),height:Math.max(1,Math.round(size.height*ratio))};
    const image={isEmpty:()=>false,getSize:()=>scaled,toBitmap:()=>new Uint8Array([0,0,0,255,200,100,50,255,0,0,0,255,200,100,50,255]),toJPEG:()=>[255,216,255,217]};
    Object.defineProperty(window,'electron',{configurable:true,value:{remote:{getCurrentWebContents:()=>({
      getZoomFactor:()=>1,capturePage:async()=>{captures++;return image;}
    })}}});
    const cm:{exports:Record<string,unknown>}={exports:{}};
    new Function('module','Buffer',compositorSource)(cm,{from:(v:number[])=>({length:v.length,toString:()=>btoa(String.fromCharCode(...v))})});
    const nm:{exports:Record<string,unknown>}={exports:{}};
    const require=(name:string)=>{
      if(name==='node:crypto')return {randomBytes:(n:number)=>({toString:()=> 'L'.repeat(n===18?24:16)})};
      if(name==='./core.cjs')return {scoped:(p:string)=>p.startsWith('Social Intelligence/')};
      if(name==='./native-compositor.cjs')return cm.exports;
      throw Error('unexpected dependency');
    };
    new Function('require','module',source)(require,nm);
    type Frame={lease:string;frame:number;scope:string};
    type Controller={start:(leaf:unknown,scope:string,doc:Document)=>Promise<{lease:string;active:boolean;scope:string}>;readFrame:()=>Promise<Frame>;status:()=>{active:boolean;lease:string;scope:string};input:(x:unknown)=>Promise<unknown>|unknown;onFile:(f:unknown)=>void;events:(x:number)=>{selections:unknown[]};stop:()=>void};
    const make=nm.exports.createNativeView as (options:unknown)=>Controller;
    const leaf={view:{getViewType:()=>mode,containerEl:root}};
    const workspace={activeLeaf:leaf,getLeavesOfType:()=>[]};
    const resolve=nm.exports.appWindowDocument as (w:unknown,f:Document)=>Document|null;
    const approved=resolve(workspace,document);
    const view:Controller=make({workspace,doc:document,openNote:async (p:string,d:Document)=>{
      if(d!==approved||p!==file.getAttribute('data-path'))throw Error('wrong scope');
      opened++;mode='markdown';view.onFile({path:p});
    }});
    try{
      const first=await view.start(null,'window',approved!);
      const initial=await view.readFrame();
      const b=file.getBoundingClientRect();
      await view.input({lease:initial.lease,frame:initial.frame,kind:'tap',x:(b.left+b.width/2)/size.width,y:(b.top+b.height/2)/size.height});
      mode='graph';const graphFrame=await view.readFrame();
      mode='markdown';const noteFrame=await view.readFrame();
      const modal=document.createElement('div');modal.className='modal-container';modal.style.cssText='position:fixed;inset:0;z-index:100000;background:white';document.body.appendChild(modal);
      let paused=false;try{await view.readFrame();}catch{paused=true;}modal.remove();
      const resumed=await view.readFrame();
      return {approved:approved===document,first,leases:[initial.lease,graphFrame.lease,noteFrame.lease,resumed.lease],status:view.status(),opened,nativeClicks,captures,paused,selections:view.events(0).selections};
    }finally{view.stop();root.remove();Reflect.deleteProperty(window,'electron');}
  },{source,compositorSource});
  expect(result).toMatchObject({approved:true,first:{active:true,scope:'window'},status:{active:true,scope:'window'},opened:1,nativeClicks:0,captures:4,paused:true,selections:[{seq:1,nodeId:'Social Intelligence/Bookmarks/Readable Post',appWindow:true}]});
  expect(new Set(result.leases).size).toBe(1);
});

test('whole-window capture ignores invisible cached overlays but reports and blocks visible dialogs and sensitive fields',async({page})=>{
  await page.goto('/');
  const {readFileSync}=await import('node:fs');
  const source=readFileSync('integrations/obsidian-bookmark-pilot/native-compositor.cjs','utf8');
  const result=await page.evaluate(source=>{
    const m:{exports:Record<string,unknown>}={exports:{}};
    new Function('module',source)(m);
    const block=m.exports.windowBlockReason as (doc:Document)=>string|null;
    const region=m.exports.windowRegion as (doc:Document)=>unknown;
    const hidden=document.createElement('div');
    hidden.style.cssText='position:fixed;inset:0;opacity:0;z-index:100000';
    const cached=document.createElement('div');cached.className='modal-container';cached.style.cssText='position:absolute;inset:0;';
    hidden.appendChild(cached);document.body.appendChild(hidden);
    const hiddenAllowed=!!region(document),hiddenReason=block(document);
    hidden.style.opacity='1';
    const modalBlocked=!region(document),modalReason=block(document);
    hidden.style.display='none';
    const displayNoneAllowed=!!region(document);
    const password=document.createElement('input');password.type='password';password.style.cssText='position:fixed;top:10px;left:10px;width:150px;height:30px;z-index:100001';
    document.body.appendChild(password);
    const passwordBlocked=!region(document),passwordReason=block(document);
    password.remove();hidden.remove();
    return {hiddenAllowed,hiddenReason,modalBlocked,modalReason,displayNoneAllowed,passwordBlocked,passwordReason,resumed:!!region(document)};
  },source);
  expect(result).toEqual({hiddenAllowed:true,hiddenReason:null,modalBlocked:true,modalReason:'WINDOW_DIALOG_VISIBLE',displayNoneAllowed:true,passwordBlocked:true,passwordReason:'WINDOW_PASSWORD_VISIBLE',resumed:true});
});

test('Obsidian native renderer-owned graph iframe is allowed but a similar arbitrary frame is not',async({page})=>{
  await page.goto('/');
  const {readFileSync}=await import('node:fs');
  const source=readFileSync('integrations/obsidian-bookmark-pilot/native-compositor.cjs','utf8');
  const result=await page.evaluate(source=>{
    const m:{exports:Record<string,unknown>}={exports:{}};
    new Function('module',source)(m);
    const block=m.exports.windowBlockReason as (doc:Document,workspace:unknown)=>string|null;
    const host=document.createElement('div');host.className='view-content';host.style.cssText='position:fixed;inset:0;z-index:100000;background:black;';
    const interactive=document.createElement('canvas');interactive.style.cssText='position:absolute;inset:0;width:100%;height:100%';host.appendChild(interactive);
    const iframe=document.createElement('iframe');iframe.style.cssText='position:absolute;inset:0;width:100%;height:100%;border:0';host.appendChild(iframe);document.body.appendChild(host);
    iframe.contentDocument!.body.appendChild(iframe.contentDocument!.createElement('canvas'));
    const renderer={containerEl:host,interactiveEl:interactive,iframeEl:iframe,destroyed:false};
    const leaf={view:{containerEl:host,getViewType:()=> 'graph',renderer}};
    const workspace={activeLeaf:leaf,getLeavesOfType:(kind:string)=>kind==='graph'?[leaf]:[]};
    try{
      const deniedWithoutIdentity=block(document,null);
      const actualGraph=block(document,workspace);
      const fake=document.createElement('iframe');fake.style.cssText='position:absolute;inset:0;width:100%;height:100%';host.appendChild(fake);
      fake.contentDocument!.body.appendChild(fake.contentDocument!.createElement('canvas'));
      const arbitraryFrame=block(document,workspace);fake.remove();
      const sensitive=iframe.contentDocument!.createElement('input');sensitive.type='password';iframe.contentDocument!.body.appendChild(sensitive);
      const extraContent=block(document,workspace);sensitive.remove();
      renderer.destroyed=true;const destroyed=block(document,workspace);renderer.destroyed=false;
      iframe.setAttribute('srcdoc','<canvas></canvas>');const srcdoc=block(document,workspace);iframe.removeAttribute('srcdoc');
      return {deniedWithoutIdentity,actualGraph,arbitraryFrame,extraContent,destroyed,srcdoc};
    }finally{host.remove();}
  },source);
  expect(result).toEqual({deniedWithoutIdentity:'WINDOW_EMBEDDED_CONTENT_VISIBLE',actualGraph:null,arbitraryFrame:'WINDOW_EMBEDDED_CONTENT_VISIBLE',extraContent:'WINDOW_EMBEDDED_CONTENT_VISIBLE',destroyed:'WINDOW_EMBEDDED_CONTENT_VISIBLE',srcdoc:'WINDOW_EMBEDDED_CONTENT_VISIBLE'});
});

test('native renderer iframe maps a stationary tap to the exact original graph node hit-test',async({page})=>{
  await page.goto('/');
  const {readFileSync}=await import('node:fs');
  const source=readFileSync('integrations/obsidian-bookmark-pilot/native-view.cjs','utf8');
  const compositorSource=readFileSync('integrations/obsidian-bookmark-pilot/native-compositor.cjs','utf8');
  const result=await page.evaluate(async ({source,compositorSource})=>{
    const host=document.createElement('div');host.className='view-content';host.style.cssText='position:fixed;inset:0;z-index:100000;background:black;';
    const interactive=document.createElement('canvas');interactive.width=800;interactive.height=600;
    interactive.style.cssText='position:absolute;inset:0;width:100%;height:100%;';
    host.appendChild(interactive);
    const iframe=document.createElement('iframe');iframe.style.cssText='position:absolute;inset:0;width:100%;height:100%;border:0';host.appendChild(iframe);document.body.appendChild(host);
    iframe.contentDocument!.body.appendChild(iframe.contentDocument!.createElement('canvas'));
    const rect={width:window.innerWidth,height:window.innerHeight};
    const factor=Math.min(1,1440/rect.width,1000/rect.height);
    const image={isEmpty:()=>false,getSize:()=>({width:Math.round(rect.width*factor),height:Math.round(rect.height*factor)}),toBitmap:()=>new Uint8Array([0,0,0,255,150,100,0,255,0,0,0,255,150,100,0,255]),toJPEG:()=>[255,216,255,217]};
    Object.defineProperty(window,'electron',{configurable:true,value:{remote:{getCurrentWebContents:()=>({getZoomFactor:()=>1,capturePage:async()=>image})}}});
    const cm:{exports:Record<string,unknown>}={exports:{}};
    new Function('module','Buffer',compositorSource)(cm,{from:(v:number[])=>({length:v.length,toString:()=>btoa(String.fromCharCode(...v))})});
    const nm:{exports:Record<string,unknown>}={exports:{}};
    const require=(name:string)=>{
      if(name==='node:crypto')return {randomBytes:(n:number)=>({toString:()=> 'L'.repeat(n===18?24:16)})};
      if(name==='./core.cjs')return {scoped:(p:string)=>p.startsWith('Social Intelligence/')};
      if(name==='./native-compositor.cjs')return cm.exports;
      throw Error('unexpected dependency');
    };
    new Function('require','module',source)(require,nm);
    const circle={},calls:string[]=[];
    let nodeHit:unknown=circle;
    const renderer={
      containerEl:host,interactiveEl:interactive,iframeEl:iframe,destroyed:false,
      nodes:[] as unknown[],
      px:{renderer:{events:{mapPositionToPoint:(p:{x:number;y:number},x:number,y:number)=>{p.x=x;p.y=y;},rootBoundary:{hitTest:()=>nodeHit}}}},
      onNodeClick:(_e:MouseEvent,id:string,type:string)=>{calls.push(id+':'+type);view.onFile({path:id});}
    };
    renderer.nodes.push({renderer,circle,rendered:true,id:'Social Intelligence/Bookmarks/Exact.md',type:'file'});
    const leaf={view:{containerEl:host,getViewType:()=> 'graph',renderer}};
    const workspace={activeLeaf:leaf,getLeavesOfType:(kind:string)=>kind==='graph'?[leaf]:[]};
    type Controller={start:(a:unknown,s:string,d:Document)=>Promise<unknown>;readFrame:()=>Promise<{lease:string;frame:number}>;input:(x:unknown)=>unknown;onFile:(f:unknown)=>void;events:(x:number)=>{selections:unknown[]};stop:()=>void};
    const make=nm.exports.createNativeView as (o:unknown)=>Controller;
    const view=make({workspace,doc:document});
    try{
      await view.start(null,'window',document);
      const frame=await view.readFrame();
      const point={lease:frame.lease,frame:frame.frame,kind:'tap',x:.5,y:.5};
      view.input(point);
      nodeHit={unrelated:true};
      view.input(point);
      return {calls,selections:view.events(0).selections};
    }finally{view.stop();host.remove();Reflect.deleteProperty(window,'electron');}
  },{source,compositorSource});
  expect(result).toEqual({calls:['Social Intelligence/Bookmarks/Exact.md:file'],selections:[{seq:1,nodeId:'Social Intelligence/Bookmarks/Exact',appWindow:true}]});
});
