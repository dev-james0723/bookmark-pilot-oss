import {describe,it,expect} from 'vitest';
import {createRequire} from 'node:module';
import {buildVaultGraph} from '../lib/obsidian-graph';
import {relatedPosts,uniquePostForNode,normalizedPoint} from '../lib/obsidian-native-view-contract';
const require=createRequire(import.meta.url);
const {createNativeView,activeGraphLeaf,graphCanvas}=require('../integrations/obsidian-bookmark-pilot/native-view.cjs');

function fixture({pendingPlay=false,videoReady=true}={}){
  let time=1000,connected=true,stopped=0,type='graph';
  const events:Array<{type:string;clientX?:number;clientY?:number}>=[];
  const callbacks=new Map<string,Set<()=>void>>();
  const track={readyState:'live',stop(){this.readyState='ended';stopped++;}};
  class FakeEvent{constructor(public type:string,params:Record<string,unknown>){Object.assign(this,params);}}
  const scratch={width:0,height:0,getContext:()=>({drawImage:()=>{},getImageData:()=>({data:new Uint8ClampedArray([0,0,0,255,255,255,255,255])})}),toDataURL:()=> 'data:image/jpeg;base64,AA=='};
  const video={readyState:videoReady?2:0,videoWidth:800,videoHeight:600,style:{cssText:''},srcObject:null,muted:false,playsInline:false,play:()=>pendingPlay?new Promise<void>(()=>{}):Promise.resolve(),remove:()=>{}};
  const doc={body:{appendChild:()=>{}},defaultView:{PointerEvent:FakeEvent,WheelEvent:FakeEvent},createElement:(kind:string)=>kind==='video'?video:scratch};
  const canvas={
    get isConnected(){return connected;},
    width:800,height:600,ownerDocument:doc,
    getBoundingClientRect:()=>({left:10,top:20,width:800,height:600}),
    captureStream:()=>({getTracks:()=>[track],getVideoTracks:()=>[track]}),
    addEventListener:(name:string,fn:()=>void)=>{if(!callbacks.has(name))callbacks.set(name,new Set());callbacks.get(name)!.add(fn);},
    removeEventListener:(name:string,fn:()=>void)=>callbacks.get(name)?.delete(fn),
    dispatchEvent:(e:FakeEvent)=>{events.push(e);callbacks.get(e.type)?.forEach(fn=>fn());return true;},
  };
  const leaf={view:{getViewType:()=>type,containerEl:{isConnected:true,querySelectorAll:()=>[canvas]}}};
  const workspace={activeLeaf:leaf};
  const controller=createNativeView({workspace,doc,now:()=>time});
  return {controller,canvas,leaf,workspace,events,advance:(ms:number)=>time+=ms,disconnect:()=>{connected=false;},changeType:(value:string)=>{type=value;},stops:()=>stopped};
}
describe('native graph canvas scope and event receipts',()=>{
  it('refuses non-graph views and arbitrary canvases',async()=>{
    const f=fixture();f.changeType('markdown');
    expect(activeGraphLeaf(f.workspace)).toBeNull();expect(graphCanvas(f.leaf)).toBeNull();
    await expect(f.controller.start()).rejects.toThrow('OPEN_NATIVE_GRAPH_FIRST');
  });
  it('makes an explicit approval observable even if video.play never resolves; static canvas fallback is the same original canvas',async()=>{
    const f=fixture({pendingPlay:true,videoReady:false}),v=f.controller;
    try{
      const start=await v.start();
      expect(start).toMatchObject({active:true,phase:'starting',expiresInMs:180000});
      f.advance(90000);
      expect(v.status().active).toBe(true);
      expect(v.read()).toMatchObject({width:800,height:600});
      expect(v.status().phase).toBe('live');
      f.advance(46000);
      expect(v.readiness()).toMatchObject({active:false,phase:'idle',reason:'share-expired'});
      expect(v.readiness()).not.toHaveProperty('lease');
    }finally{v.stop();}
  });
  it('selects a sole visible graph even when the command palette leaves another view active, but never guesses among several',()=>{
    const f=fixture();
    try{
      const workspace={activeLeaf:{view:{getViewType:()=> 'markdown'}},getLeavesOfType:(kind:string)=>kind==='graph'?[f.leaf]:[]};
      expect(activeGraphLeaf(workspace)).toBe(f.leaf);
      const other=fixture();
      expect(activeGraphLeaf({...workspace,getLeavesOfType:(kind:string)=>kind==='graph'?[f.leaf,other.leaf]:[]})).toBeNull();
      other.controller.stop();
    }finally{f.controller.stop();}
  });
  it('requires local share, current lease, current frame and canvas-relative gestures; emits only scoped file-open events',async()=>{
    const f=fixture(),v=f.controller;
    expect(v.status().active).toBe(false);expect(()=>v.read(0)).toThrow();
    try{
      const started=await v.start();expect(started.active).toBe(true);
      const frame=v.read();expect(frame.width).toBe(800);expect(frame.image).toContain('data:image/jpeg;');
      const down={lease:frame.lease,frame:frame.frame,kind:'down',x:.25,y:.5};
      expect(()=>v.input({...down,lease:'wrong'})).toThrow('STALE_NATIVE_FRAME');
      expect(()=>v.input({...down,x:1.1})).toThrow('INVALID_NATIVE_POINTER');
      expect(v.input(down)).toEqual({accepted:true});
      expect(f.events.find(e=>e.type==='pointerdown')).toMatchObject({type:'pointerdown',clientX:210,clientY:320});
      v.input({...down,kind:'up'});
      v.onFile({path:'Social Intelligence/Bookmarks/Real.md'});
      const selected=v.events(0);expect(selected.selections).toEqual([{seq:1,nodeId:'Social Intelligence/Bookmarks/Real'}]);
      v.onFile({path:'Private/Secret.md'});expect(v.events(1).selections).toEqual([]);
      v.input(down);v.input({...down,kind:'up'});v.onFile({path:'Private/Secret.md'});
      expect(v.events(1).selections).toEqual([{seq:2,outsideScope:true}]);
      expect(JSON.stringify(v.events(0))).not.toContain('Secret');
      f.advance(3000);expect(()=>v.input(down)).toThrow('STALE_NATIVE_FRAME');
      f.disconnect();expect(v.events(0)).toMatchObject({active:false,cursor:2});
      expect(f.stops()).toBe(1);
    }finally{v.stop();}
  });
});
describe('post mapping for native node selection',()=>{
  it('uses only actual linked posts and refuses ambiguous duplicate IDs',()=>{
    const make=(path:string,kind:string,id:string,title:string,links:string)=>({path,text:'---\nkind: "'+kind+'"\ntitle: "'+title+'"\n'+(id?'source_url: "https://x.com/a/status/'+id+'"\n':'')+'---\n'+links});
    const graph=buildVaultGraph([
      make('Social Intelligence/Topics/Topic.md','topic','','Topic','[[Social Intelligence/Bookmarks/A]]\n[[Social Intelligence/Bookmarks/B]]'),
      make('Social Intelligence/Bookmarks/A.md','bookmark','123','A',''),
      make('Social Intelligence/Bookmarks/B.md','bookmark','456','B',''),
      make('Social Intelligence/Bookmarks/Unrelated.md','bookmark','789','Unrelated','')
    ]);
    const topic=graph.nodes.find(n=>n.kind==='topic')!;
    expect(relatedPosts(graph,topic).map(n=>n.postId)).toEqual(['123','456']);
    const a=graph.nodes.find(n=>n.postId==='123')!;
    expect(uniquePostForNode(graph,a)).toBe('123');
    expect(uniquePostForNode({...graph,nodes:[...graph.nodes,{...a,id:'duplicate'}]},a)).toBeUndefined();
    expect(normalizedPoint({left:10,top:20,width:100,height:50},60,45)).toEqual({x:.5,y:.5});
  });
});
