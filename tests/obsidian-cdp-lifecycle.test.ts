import {describe,expect,it} from 'vitest';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
const require=createRequire(import.meta.url);
const {createNativeView}=require('../integrations/obsidian-bookmark-pilot/native-view.cjs');

function deferred(){
  let resolve!:()=>void;
  let reject!:(error:Error)=>void;
  const promise=new Promise<void>((done,fail)=>{resolve=done;reject=fail;});
  return {promise,resolve,reject};
}
function fixture(initialThrottle=true,existingDebugger=false){
  const calls:Array<{cmd:string;params:Record<string,unknown>}>=[];
  const throttlingWrites:boolean[]=[];
  const notifications:string[]=[];
  let attached=existingDebugger,backgroundThrottling=initialThrottle,detachCalls=0,modalVisible=false;
  let windowWidth=1024,hardwareValid=true,onVerify:(()=>void)|null=null,onRegion:(()=>void)|null=null;
  const checks={hardwareVerify:0,region:0,currentContents:0};
  let monotonicTime=0;
  let phaseCosts={hardware:0,surface:0,cdp:0};
  let gate:{cmd:string;matches:(params:Record<string,unknown>)=>boolean;requested:ReturnType<typeof deferred>;reply:ReturnType<typeof deferred>}|null=null;
  const debuggerStub=Object.assign(new EventEmitter(),{
    isAttached:()=>attached,
    attach:()=>{attached=true;},
    detach:()=>{detachCalls++;if(attached){attached=false;debuggerStub.emit('detach',{},'detach_called');}},
    sendCommand:async(cmd:string,params:Record<string,unknown>)=>{
      calls.push({cmd,params});monotonicTime+=phaseCosts.cdp;
      if(gate&&gate.cmd===cmd&&gate.matches(params)){
        const current=gate;gate=null;current.requested.resolve();await current.reply.promise;
      }
    }
  });
  const contents={
    capturePage:async()=>null,getZoomFactor:()=>1,
    getBackgroundThrottling:()=>backgroundThrottling,
    setBackgroundThrottling:(value:boolean)=>{backgroundThrottling=value;throttlingWrites.push(value);},
    sendInputEvent:()=>{},insertText:async()=>{},debugger:debuggerStub
  };
  const root={tagName:'HTML',isConnected:true,contains:()=>true,querySelectorAll:()=>[]};
  const modal={isConnected:true,getBoundingClientRect:()=>({left:0,top:0,width:100,height:100}),parentElement:null};
  const win={
    closed:false,get innerWidth(){checks.region++;monotonicTime+=phaseCosts.surface;const invoke=onRegion;onRegion=null;invoke?.();return windowWidth;},innerHeight:800,
    getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1',contentVisibility:'visible'}),
    electron:{remote:{getCurrentWebContents:()=>{checks.currentContents++;return contents;}}},document:null as unknown
  };
  const doc={
    defaultView:win,documentElement:root,
    querySelectorAll:(selector:string)=>modalVisible&&selector==='.modal-container'?[modal]:[],
    createElement:()=>({})
  };
  win.document=doc;
  const workspace={activeLeaf:null,getLeavesOfType:()=>[]};
  const view=createNativeView({workspace,doc,now:()=>30_000,monotonic:()=>monotonicTime,notify:(message:string)=>notifications.push(message)});
  const hardware={verify:()=>{checks.hardwareVerify++;monotonicTime+=phaseCosts.hardware;const invoke=onVerify;onVerify=null;invoke?.();return hardwareValid;},bounds:{x:0,y:0,width:1024,height:800}};
  return {
    view,calls,throttlingWrites,notifications,debuggerStub,checks,
    setPhaseCosts:(costs:typeof phaseCosts)=>{phaseCosts=costs;},
    advanceClock:(milliseconds:number)=>{monotonicTime+=milliseconds;},
    resetChecks:()=>{checks.hardwareVerify=0;checks.region=0;checks.currentContents=0;},
    set windowWidth(value:number){windowWidth=value;},
    set hardwareValid(value:boolean){hardwareValid=value;},
    onNextVerify:(callback:()=>void)=>{onVerify=callback;},
    onNextRegion:(callback:()=>void)=>{onRegion=callback;},
    get attached(){return attached;},get throttling(){return backgroundThrottling;},get detachCalls(){return detachCalls;},
    set modalVisible(value:boolean){modalVisible=value;},
    start:()=>view.start(null,'window',doc,hardware),
    frame:()=>view.hardwareFrame({sequence:1,width:2048,height:1600,capturedAt:30_000,encodedAt:30_004},0),
    detachExternally:()=>{attached=false;debuggerStub.emit('detach',{},'target_closed');},
    pauseNext:(cmd:string,matches:(params:Record<string,unknown>)=>boolean)=>{
      const requested=deferred(),reply=deferred();gate={cmd,matches,requested,reply};
      return {requested:requested.promise,release:reply.resolve,reject:reply.reject};
    }
  };
}

describe('Obsidian CDP sharing cancellation and owned debugger cleanup',()=>{
  it('cancels pending attachment immediately and rejects a late start without reviving sharing',async()=>{
    const f=fixture(),gate=f.pauseNext('Emulation.setFocusEmulationEnabled',p=>p.enabled===true);
    const pending=f.start().catch((error:Error)=>error);
    try{
      await gate.requested;
      f.view.stop();
      const detachedAtStop=!f.attached;
      gate.release();
      const result=await pending;
      expect(detachedAtStop).toBe(true);
      expect(result).toBeInstanceOf(Error);
      expect(result.message).toBe('NATIVE_SHARE_CANCELLED');
      expect(f.view.status().active).toBe(false);
      expect(f.attached).toBe(false);
      expect(f.throttling).toBe(true);
      expect(f.throttlingWrites).not.toContain(false);
      expect(f.debuggerStub.listenerCount('detach')).toBe(0);
      expect(f.notifications.some(message=>message.includes('share approved'))).toBe(false);
    }finally{gate.release();await pending;f.view.stop();}
  });
  it('keeps a newer share active when an older attachment finishes late',async()=>{
    const f=fixture(),gate=f.pauseNext('Emulation.setFocusEmulationEnabled',p=>p.enabled===true);
    const older=f.start().catch((error:Error)=>error);
    try{
      await gate.requested;
      const current=await f.start();
      gate.release();
      expect((await older).message).toBe('NATIVE_SHARE_CANCELLED');
      expect(f.view.status()).toMatchObject({active:true,lease:current.lease});
      expect(f.view.readiness().inputEngine).toBe('cdp');
      expect(f.attached).toBe(true);
      expect(f.debuggerStub.listenerCount('detach')).toBe(1);
    }finally{gate.release();await older;f.view.stop();}
  });
  it.each([true,false])('restores prior background throttling (%s) after external detach',async(initial)=>{
    const f=fixture(initial);
    try{
      await f.start();
      expect(f.throttling).toBe(false);
      f.detachExternally();
      expect(f.throttling).toBe(initial);
      expect(f.view.readiness().inputEngine).not.toBe('cdp');
      expect(f.debuggerStub.listenerCount('detach')).toBe(0);
      expect(f.detachCalls).toBe(0);
      f.view.stop();
      expect(f.throttling).toBe(initial);
    }finally{f.view.stop();}
  });
  it('preserves an existing debugger attachment without changing its focus or throttling policy',async()=>{
    const f=fixture(true,true);
    try{
      await f.start();
      expect(f.view.readiness().inputEngine).toBe('electron');
      expect(f.calls).toEqual([]);
      expect(f.throttlingWrites).toEqual([]);
      f.view.stop();
      expect(f.attached).toBe(true);
      expect(f.detachCalls).toBe(0);
    }finally{f.view.stop();}
  });
  it('cancels remaining tap commands when sharing stops during dispatch',async()=>{
    const f=fixture();
    await f.start();const frame=f.frame();
    const gate=f.pauseNext('Input.dispatchMouseEvent',p=>p.type==='mouseMoved');
    const pending=f.view.input({lease:frame.lease,frame:frame.frame,kind:'tap',x:.5,y:.5}).catch((error:Error)=>error);
    try{
      await gate.requested;f.view.stop();gate.release();
      expect((await pending).message).toBe('NATIVE_SHARE_CHANGED');
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.')).map(c=>c.params.type)).toEqual(['mouseMoved']);
    }finally{gate.release();await pending;f.view.stop();}
  });
  it('rechecks a sensitive surface before the next command in a tap sequence',async()=>{
    const f=fixture();
    await f.start();const frame=f.frame();
    const gate=f.pauseNext('Input.dispatchMouseEvent',p=>p.type==='mouseMoved');
    const pending=f.view.input({lease:frame.lease,frame:frame.frame,kind:'tap',x:.5,y:.5}).catch((error:Error)=>error);
    try{
      await gate.requested;f.modalVisible=true;gate.release();
      expect((await pending).message).toBe('NATIVE_VIEW_RESIZED');
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.')).map(c=>c.params.type)).toEqual(['mouseMoved']);
    }finally{gate.release();await pending;f.view.stop();}
  });
  it('releases a pressed pointer outside the blocked surface when a modal interrupts a tap',async()=>{
    const f=fixture();
    await f.start();const frame=f.frame();
    const gate=f.pauseNext('Input.dispatchMouseEvent',p=>p.type==='mousePressed');
    const pending=f.view.input({lease:frame.lease,frame:frame.frame,kind:'tap',x:.5,y:.5}).catch((error:Error)=>error);
    try{
      await gate.requested;f.modalVisible=true;gate.release();
      expect((await pending).message).toBe('NATIVE_VIEW_RESIZED');
      expect(f.calls.filter(c=>c.cmd==='Input.dispatchMouseEvent').slice(-2).map(c=>c.params)).toEqual([
        {type:'mouseMoved',x:-1,y:-1,button:'none',buttons:0,modifiers:0,pointerType:'mouse'},
        {type:'mouseReleased',x:-1,y:-1,button:'left',buttons:0,clickCount:0,modifiers:0,pointerType:'mouse'}
      ]);
    }finally{gate.release();await pending;f.view.stop();}
  });
  it('releases a held key when sharing stops while its keydown is pending',async()=>{
    const f=fixture();
    await f.start();const frame=f.frame();
    const gate=f.pauseNext('Input.dispatchKeyEvent',p=>p.type==='rawKeyDown');
    const pending=f.view.input({lease:frame.lease,frame:frame.frame,kind:'key',key:'ArrowLeft'}).catch((error:Error)=>error);
    try{
      await gate.requested;f.view.stop();gate.release();
      expect((await pending).message).toBe('NATIVE_SHARE_CHANGED');
      expect(f.calls.filter(c=>c.cmd==='Input.dispatchKeyEvent').map(c=>c.params.type)).toEqual(['rawKeyDown','keyUp']);
      expect(f.view.status().active).toBe(false);
    }finally{gate.release();await pending;f.view.stop();}
  });
  it('waits for old pointer release before creating a newer debugger attachment',async()=>{
    const f=fixture();
    await f.start();const frame=f.frame();
    await f.view.input({lease:frame.lease,frame:frame.frame,kind:'down',x:.5,y:.5});
    const gate=f.pauseNext('Input.dispatchMouseEvent',p=>p.type==='mouseMoved'&&p.x===-1);
    let newerFinished=false;
    f.view.stop();
    const newer=f.start().then((value:unknown)=>{newerFinished=true;return value;});
    try{
      await gate.requested;
      expect(newerFinished).toBe(false);
      expect(f.view.status().active).toBe(false);
      gate.release();await newer;
      expect(f.view.status().active).toBe(true);
      expect(f.view.readiness().inputEngine).toBe('cdp');
    }finally{gate.release();await newer;f.view.stop();}
  });
  it('bounds a stalled release and closes only that share before allowing reconnection',async()=>{
    const f=fixture();
    await f.start();const frame=f.frame();
    const press=f.pauseNext('Input.dispatchMouseEvent',p=>p.type==='mousePressed');
    const pending=f.view.input({lease:frame.lease,frame:frame.frame,kind:'tap',x:.5,y:.5}).catch((error:Error)=>error);
    await press.requested;
    f.modalVisible=true;
    const cleanup=f.pauseNext('Input.dispatchMouseEvent',p=>p.type==='mouseMoved'&&p.x===-1);
    press.release();
    try{
      await cleanup.requested;
      expect((await pending).message).toBe('NATIVE_VIEW_RESIZED');
      expect(f.view.status()).toMatchObject({active:false,reason:'input-cleanup-failed'});
      expect(f.attached).toBe(false);
      f.modalVisible=false;await f.start();
      const count=f.calls.length;
      cleanup.release();await Promise.resolve();await Promise.resolve();
      expect(f.calls).toHaveLength(count);
      expect(f.view.status().active).toBe(true);
    }finally{cleanup.release();await pending;f.view.stop();}
  });
  it('does not clear a newer share drag when a cancelled older input settles',async()=>{
    const f=fixture();
    await f.start();const frame=f.frame();
    const gate=f.pauseNext('Input.dispatchMouseEvent',p=>p.type==='mouseMoved');
    const older=f.view.input({lease:frame.lease,frame:frame.frame,kind:'down',x:.5,y:.5}).catch((error:Error)=>error);
    try{
      await gate.requested;
      await f.start();const current=f.frame();
      await f.view.input({lease:current.lease,frame:current.frame,kind:'down',x:.3,y:.3});
      gate.release();
      expect((await older).message).toBe('NATIVE_SHARE_CHANGED');
      await expect(f.view.input({lease:current.lease,frame:current.frame,kind:'up',x:.3,y:.3})).resolves.toEqual({accepted:true});
    }finally{gate.release();await older;f.view.stop();}
  });
});

describe('Obsidian CDP validation cost and input boundaries',()=>{
  it.each(['wheel','move'])('validates a %s once and delivers the unchanged event without a fallback contents lookup',async kind=>{
    const f=fixture();
    try{
      await f.start();const frame=f.frame();f.resetChecks();
      const payload={lease:frame.lease,frame:frame.frame,kind,x:.25,y:.75,deltaX:-4,deltaY:12};
      await expect(f.view.input(payload)).resolves.toEqual({accepted:true});
      const inputs=f.calls.filter(c=>c.cmd.startsWith('Input.'));
      expect(inputs).toHaveLength(1);
      expect(inputs[0]).toEqual({
        cmd:'Input.dispatchMouseEvent',
        params:kind==='wheel'
          ?{type:'mouseWheel',x:256,y:600,deltaX:-4,deltaY:12,modifiers:0,pointerType:'mouse'}
          :{type:'mouseMoved',x:256,y:600,button:'none',buttons:0,modifiers:0,pointerType:'mouse'}
      });
      // These are real fixture boundary accesses: hardware ownership, the
      // windowRegion geometry read, and the remote fallback lookup.
      expect(f.checks).toEqual({hardwareVerify:1,region:1,currentContents:0});
    }finally{f.view.stop();}
  });

  it.each(['modal','geometry','ownership'])('does not reuse successful validation when %s changes before the next input',async change=>{
    const f=fixture();
    try{
      await f.start();const frame=f.frame();
      const event={lease:frame.lease,frame:frame.frame,kind:'wheel',x:.25,y:.75,deltaY:12};
      await expect(f.view.input(event)).resolves.toEqual({accepted:true});
      if(change==='modal')f.modalVisible=true;
      if(change==='geometry')f.windowWidth=1040;
      if(change==='ownership')f.hardwareValid=false;
      await expect(Promise.resolve().then(()=>f.view.input({...event,kind:'move'})))
        .rejects.toThrow(change==='ownership'?'NATIVE_VIDEO_WINDOW_CHANGED':'NATIVE_VIEW_RESIZED');
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.')).map(c=>c.params.type)).toEqual(['mouseWheel']);
      f.modalVisible=false;f.windowWidth=1024;f.hardwareValid=true;
      await expect(f.view.input({...event,kind:'move',x:.75})).resolves.toEqual({accepted:true});
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.')).map(c=>[c.params.type,c.params.x]))
        .toEqual([['mouseWheel',256],['mouseMoved',768]]);
    }finally{f.view.stop();}
  });

  it('revalidates geometry after the first awaited tap command before pressing',async()=>{
    const f=fixture();
    await f.start();const frame=f.frame();f.resetChecks();
    const gate=f.pauseNext('Input.dispatchMouseEvent',p=>p.type==='mouseMoved');
    const pending=Promise.resolve().then(()=>f.view.input({lease:frame.lease,frame:frame.frame,kind:'tap',x:.5,y:.5}))
      .catch((error:Error)=>error);
    try{
      await gate.requested;f.windowWidth=1040;gate.release();
      expect((await pending).message).toBe('NATIVE_VIEW_RESIZED');
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.')).map(c=>c.params.type)).toEqual(['mouseMoved']);
      expect(f.checks).toEqual({hardwareVerify:2,region:2,currentContents:0});
    }finally{gate.release();await pending;f.view.stop();}
  });

  it('rejects an old input if ownership verification synchronously starts a replacement share',async()=>{
    const f=fixture();
    let replacement:Promise<{lease:string}>|undefined;
    try{
      await f.start();const frame=f.frame();
      f.onNextVerify(()=>{replacement=f.start();});
      const result=await Promise.resolve().then(()=>f.view.input({
        lease:frame.lease,frame:frame.frame,kind:'wheel',x:.25,y:.75,deltaY:12
      })).catch((error:Error)=>error);
      expect(result).toBeInstanceOf(Error);
      expect(result.message).toBe('NATIVE_SHARE_CHANGED');
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.'))).toEqual([]);
      const newer=await replacement;
      expect(newer?.lease).not.toBe(frame.lease);
      const current=f.frame();
      await expect(f.view.input({
        lease:current.lease,frame:current.frame,kind:'wheel',x:.75,y:.25,deltaY:24
      })).resolves.toEqual({accepted:true});
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.')).map(c=>c.params)).toEqual([
        {type:'mouseWheel',x:768,y:200,deltaX:0,deltaY:24,modifiers:0,pointerType:'mouse'}
      ]);
    }finally{await replacement;f.view.stop();}
  });
});

describe('Obsidian CDP validation reentry guards',()=>{
  it('rejects invalid hardware ownership before the first physical command',async()=>{
    const f=fixture();
    try{
      await f.start();const frame=f.frame();f.resetChecks();f.hardwareValid=false;
      await expect(Promise.resolve().then(()=>f.view.input({
        lease:frame.lease,frame:frame.frame,kind:'wheel',x:.5,y:.5,deltaY:12
      }))).rejects.toThrow('NATIVE_VIDEO_WINDOW_CHANGED');
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.'))).toEqual([]);
      expect(f.checks).toEqual({hardwareVerify:1,region:0,currentContents:0});
    }finally{f.view.stop();}
  });
  it.each(['stop','detach'])('does not dispatch if region validation synchronously triggers %s',async action=>{
    const f=fixture();
    try{
      await f.start();const frame=f.frame();f.resetChecks();
      f.onNextRegion(()=>{if(action==='stop')f.view.stop();else f.detachExternally();});
      await expect(Promise.resolve().then(()=>f.view.input({
        lease:frame.lease,frame:frame.frame,kind:'move',x:.5,y:.5
      }))).rejects.toThrow('NATIVE_SHARE_CHANGED');
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.'))).toEqual([]);
      expect(f.attached).toBe(false);
      if(action==='stop')expect(f.view.status().active).toBe(false);
      else expect(f.view.readiness().inputEngine).toBe('electron');
    }finally{f.view.stop();}
  });
});

describe('Obsidian native input phase diagnostics',()=>{
  const stats=(count:number,value:number)=>({count,p50:value,p95:value,max:value});
  const emptyStats={count:0,p50:null,p95:null,max:null};

  it.each([{kind:'wheel',commands:1},{kind:'tap',commands:3}])('measures $kind phases with a monotonic clock and unchanged delivery',async({kind,commands})=>{
    const f=fixture();
    try{
      await f.start();const frame=f.frame();f.resetChecks();
      f.setPhaseCosts({hardware:2,surface:3,cdp:7});
      await expect(f.view.input({lease:frame.lease,frame:frame.frame,kind,x:.25,y:.75,deltaY:12})).resolves.toEqual({accepted:true});
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.'))).toHaveLength(commands);
      expect(f.checks).toEqual({hardwareVerify:commands,region:commands,currentContents:0});
      const timing=f.view.readiness().inputTiming;
      expect(timing).toMatchObject({
        sampleLimit:128,sampleCount:1,
        accepted:{count:1,totalMs:stats(1,12*commands),hardwareValidationMs:stats(1,2*commands),surfaceCheckMs:stats(1,3*commands),cdpAckMs:stats(1,7*commands)},
        failed:{count:0,totalMs:emptyStats},throttled:{count:0}
      });
    }finally{f.view.stop();}
  });

  it('keeps pending acknowledgments out of completed samples and records a failed later guard separately',async()=>{
    const f=fixture();
    await f.start();const frame=f.frame();f.setPhaseCosts({hardware:2,surface:3,cdp:7});
    const gate=f.pauseNext('Input.dispatchMouseEvent',p=>p.type==='mouseMoved');
    const pending=f.view.input({lease:frame.lease,frame:frame.frame,kind:'tap',x:.5,y:.5}).catch((error:Error)=>error);
    try{
      await gate.requested;
      // The status poll also costs 3 ms in this fixture while the ACK is pending.
      expect(f.view.readiness().inputTiming.sampleCount).toBe(0);
      f.advanceClock(11);f.windowWidth=1040;gate.release();
      expect((await pending).message).toBe('NATIVE_VIEW_RESIZED');
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.')).map(c=>c.params.type)).toEqual(['mouseMoved']);
      expect(f.view.readiness().inputTiming).toMatchObject({
        sampleCount:1,accepted:{count:0},
        failed:{count:1,totalMs:stats(1,31),hardwareValidationMs:stats(1,4),surfaceCheckMs:stats(1,6),cdpAckMs:stats(1,21)}
      });
    }finally{gate.release();await pending;f.view.stop();}
  });

  it('records a rejected CDP acknowledgment without retaining its private error text',async()=>{
    const f=fixture();
    await f.start();const frame=f.frame();f.setPhaseCosts({hardware:2,surface:3,cdp:7});
    const gate=f.pauseNext('Input.dispatchMouseEvent',p=>p.type==='mouseWheel');
    const pending=f.view.input({lease:frame.lease,frame:frame.frame,kind:'wheel',x:.5,y:.5,deltaY:12}).catch((error:Error)=>error);
    try{
      await gate.requested;f.advanceClock(11);
      const failure=Error('private debugger failure 4b87');
      gate.reject(failure);
      expect(await pending).toBe(failure);
      const timing=f.view.readiness().inputTiming;
      expect(timing).toMatchObject({
        sampleCount:1,accepted:{count:0},
        failed:{count:1,totalMs:stats(1,23),hardwareValidationMs:stats(1,2),surfaceCheckMs:stats(1,3),cdpAckMs:stats(1,18)}
      });
      expect(JSON.stringify(timing)).not.toContain(failure.message);
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.'))).toHaveLength(1);
    }finally{gate.release();await pending;f.view.stop();}
  });

  it('measures rejected ownership validation without inventing surface or CDP samples',async()=>{
    const f=fixture();
    try{
      await f.start();const frame=f.frame();f.setPhaseCosts({hardware:5,surface:3,cdp:7});f.hardwareValid=false;
      await expect(f.view.input({lease:frame.lease,frame:frame.frame,kind:'wheel',x:.5,y:.5,deltaY:12})).rejects.toThrow('NATIVE_VIDEO_WINDOW_CHANGED');
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.'))).toEqual([]);
      expect(f.view.readiness().inputTiming).toMatchObject({
        accepted:{count:0},
        failed:{count:1,totalMs:stats(1,5),hardwareValidationMs:stats(1,5),surfaceCheckMs:emptyStats,cdpAckMs:emptyStats}
      });
    }finally{f.view.stop();}
  });

  it('bounds statistics to the latest 128 completed requests instead of retaining an accumulating history',async()=>{
    const f=fixture();
    try{
      await f.start();const frame=f.frame();
      for(let cost=1;cost<=130;cost++){
        f.setPhaseCosts({hardware:0,surface:0,cdp:cost});
        await f.view.input({lease:frame.lease,frame:frame.frame,kind:'move',x:.25,y:.75});
      }
      const timing=f.view.readiness().inputTiming;
      expect(timing.sampleLimit).toBe(128);expect(timing.sampleCount).toBe(128);
      expect(timing.accepted.count).toBe(128);
      expect(timing.accepted.totalMs).toEqual({count:128,p50:66,p95:124,max:130});
      expect(timing.accepted.cdpAckMs).toEqual(timing.accepted.totalMs);
    }finally{f.view.stop();}
  });

  it('retains aggregate measurements after stop and a replacement share without retaining payload data',async()=>{
    const f=fixture(),privateText='private note body 9f612',privateKey='Q';
    try{
      await f.start();const frame=f.frame();f.setPhaseCosts({hardware:2,surface:3,cdp:7});
      await f.view.input({lease:frame.lease,frame:frame.frame,kind:'text',text:privateText});
      const before=f.view.readiness().inputTiming;
      f.view.stop();
      expect(f.view.readiness().inputTiming).toEqual(before);
      await f.start();const newer=f.frame();
      expect(f.view.readiness().inputTiming).toEqual(before);
      await f.view.input({lease:newer.lease,frame:newer.frame,kind:'key',key:privateKey});
      const after=f.view.readiness().inputTiming,serialized=JSON.stringify(after);
      expect(after.sampleCount).toBe(2);expect(after.accepted.count).toBe(2);
      for(const value of [privateText,frame.lease,newer.lease,'"key"','"text"','"samples"','"x"','"y"'])expect(serialized).not.toContain(value);
      after.accepted.totalMs.p50=999;
      expect(f.view.readiness().inputTiming.accepted.totalMs.p50).toBe(12);
    }finally{f.view.stop();}
  });

  it('preserves synchronous throttled and rejected contracts and separates both from accepted delivery',async()=>{
    const f=fixture();
    try{
      await f.start();const frame=f.frame();
      const event={lease:frame.lease,frame:frame.frame,kind:'move',x:.5,y:.5};
      for(let i=0;i<150;i++)await f.view.input(event);
      expect(f.view.input(event)).toEqual({accepted:false,throttled:true});
      let timing=f.view.readiness().inputTiming;
      expect(timing).toMatchObject({sampleCount:128,accepted:{count:127},failed:{count:0},throttled:{count:1,cdpAckMs:emptyStats}});
      expect(()=>f.view.input({...event,frame:-1})).toThrow('STALE_NATIVE_FRAME');
      timing=f.view.readiness().inputTiming;
      expect(timing).toMatchObject({sampleCount:128,accepted:{count:126},failed:{count:1,cdpAckMs:emptyStats},throttled:{count:1}});
      expect(f.calls.filter(c=>c.cmd.startsWith('Input.'))).toHaveLength(150);
    }finally{f.view.stop();}
  });
});
