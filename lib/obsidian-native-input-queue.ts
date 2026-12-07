import type { NativePointer } from './obsidian-native-view-contract';

type Context={
  target:string;
  valid:()=>boolean;
  onError?:(error:unknown)=>void;
};
type Work={input:NativePointer;context:Context;queuedAt:number};
type Pacing={
  intervalMs:()=>number;
  schedule?:(resume:()=>void,ms:number)=>()=>void;
};
const schedule=(resume:()=>void,ms:number)=>{const timer=setTimeout(resume,ms);return()=>clearTimeout(timer);};
const MAX_CONTINUOUS_AGE_MS=500,MAX_PENDING_CONTINUOUS=16;
const MAX_WHEEL_PENDING=4000,MAX_WHEEL_PACKET=1000;
const continuous=(input:NativePointer)=>input.kind==='wheel'||input.kind==='move';
const sameDirection=(a=0,b=0)=>a===0||b===0||Math.sign(a)===Math.sign(b);
const clamp=(n:number,max:number)=>Math.max(-max,Math.min(max,n));

/** One ordered channel, with coalescing only for adjacent continuous input.
 * Discrete actions and release events are never merged or discarded.
 * Old wheel distance retains its original frame and age; it is not relabelled
 * with a new frame to defeat the Bridge's stale-input checks.
 */
export class NativeInputQueue{
  private pending:Work[]=[];
  private generation=0;
  private running:number|null=null;
  private inFlight=new Map<string,Promise<void>>();
  private lastContinuousAt=-Infinity;
  private wake:(()=>void)|null=null;
  readonly stats={sent:0,coalesced:0,discarded:0,discardedWheelDistance:0,maxPendingContinuous:0};
  constructor(
    private dispatch:(input:NativePointer)=>Promise<unknown>,
    private now:()=>number=()=>performance.now(),
    private pacing?:Pacing
  ){}
  get pendingCount(){return this.pending.length;}
  setPacing(pacing:Pacing){this.pacing=pacing;}
  reset(){
    this.generation++;
    this.pending=[];
    this.lastContinuousAt=-Infinity;
    this.wake?.();
    // Never replay an already dispatched request. A different lease may
    // proceed immediately; a reconnect to the same lease still waits for its
    // outstanding request, so multi-command inputs cannot interleave.
    this.running=null;
  }
  private discard(work:Work){
    this.stats.discarded++;
    if(work.input.kind==='wheel')this.stats.discardedWheelDistance+=Math.abs(work.input.deltaX||0)+Math.abs(work.input.deltaY||0);
  }
  private prune(){
    const now=this.now();
    this.pending=this.pending.filter(work=>{
      if(!work.context.valid()||continuous(work.input)&&now-work.queuedAt>MAX_CONTINUOUS_AGE_MS){
        this.discard(work);return false;
      }
      return true;
    });
  }
  enqueue(input:NativePointer,context:Context){
    if(!context.valid())return;
    this.prune();
    const value={...input,modifiers:input.modifiers?[...input.modifiers]:undefined};
    const work:Work={input:value,context,queuedAt:this.now()};
    const tail=this.pending.at(-1);
    const compatible=tail&&tail.context.target===context.target&&tail.input.lease===input.lease&&
      (tail.input.modifiers||[]).join(',')===(input.modifiers||[]).join(',');
    if(compatible&&tail.input.kind==='move'&&input.kind==='move'){
      // A pending move describes the latest desired pointer position.
      this.pending[this.pending.length-1]=work;this.stats.coalesced++;return;
    }
    if(compatible&&tail.input.kind==='wheel'&&input.kind==='wheel'&&
       tail.input.x===input.x&&tail.input.y===input.y&&
       sameDirection(tail.input.deltaX,input.deltaX)&&sameDirection(tail.input.deltaY,input.deltaY)){
      const x=(tail.input.deltaX||0)+(input.deltaX||0),y=(tail.input.deltaY||0)+(input.deltaY||0);
      tail.input.deltaX=clamp(x,MAX_WHEEL_PENDING);tail.input.deltaY=clamp(y,MAX_WHEEL_PENDING);
      this.stats.discardedWheelDistance+=Math.abs(x-tail.input.deltaX)+Math.abs(y-tail.input.deltaY);
      this.stats.coalesced++;return;
    }
    if(continuous(input)){
      const indices=this.pending.flatMap((item,index)=>continuous(item.input)?[index]:[]);
      if(indices.length>=MAX_PENDING_CONTINUOUS){
        const [old]=this.pending.splice(indices[0],1);this.discard(old);
      }
      if(input.kind==='wheel'){
        value.deltaX=clamp(input.deltaX||0,MAX_WHEEL_PENDING);
        value.deltaY=clamp(input.deltaY||0,MAX_WHEEL_PENDING);
        this.stats.discardedWheelDistance+=Math.abs((input.deltaX||0)-value.deltaX)+Math.abs((input.deltaY||0)-value.deltaY);
      }
    }
    this.pending.push(work);
    this.stats.maxPendingContinuous=Math.max(this.stats.maxPendingContinuous,this.pending.filter(item=>continuous(item.input)).length);
    this.pump();
  }
  private waitForCadence(ms:number){
    return new Promise<void>(resolve=>{
      let cancel=()=>{};
      const resume=()=>{cancel();if(this.wake===resume)this.wake=null;resolve();};
      this.wake=resume;
      cancel=(this.pacing?.schedule||schedule)(resume,ms);
    });
  }
  private pump(){
    const generation=this.generation;
    if(this.running===generation)return;
    this.running=generation;
    void (async()=>{
      while(generation===this.generation){
        this.prune();
        const next=this.pending[0];
        if(!next)break;
        const outstanding=this.inFlight.get(next.input.lease);
        if(outstanding){await outstanding;continue;}
        if(continuous(next.input)){
          // Start immediately, then share one budget across wheel and move.
          // Slow native acknowledgements already consume this interval; do
          // not add another full-frame delay after a completed request.
          const interval=Math.max(0,Math.min(100,this.pacing?.intervalMs()||0));
          const delay=this.lastContinuousAt+interval-this.now();
          if(delay>0){await this.waitForCadence(delay);continue;}
        }
        const work=this.pending.shift()!;
        let input=work.input;
        if(input.kind==='wheel'){
          const x=input.deltaX||0,y=input.deltaY||0;
          const dx=clamp(x,MAX_WHEEL_PACKET),dy=clamp(y,MAX_WHEEL_PACKET);
          input={...input,deltaX:dx,deltaY:dy};
          if(x!==dx||y!==dy)this.pending.unshift({...work,input:{...work.input,deltaX:x-dx,deltaY:y-dy}});
        }
        let settle!:()=>void;
        const fence=new Promise<void>(resolve=>{settle=resolve;});
        this.inFlight.set(input.lease,fence);
        try{
          if(continuous(input))this.lastContinuousAt=this.now();
          this.stats.sent++;await this.dispatch(input);
        }
        catch(error){if(generation===this.generation&&work.context.valid())work.context.onError?.(error);}
        finally{
          if(this.inFlight.get(input.lease)===fence)this.inFlight.delete(input.lease);
          settle();
        }
      }
    })().finally(()=>{
      if(this.running===generation)this.running=null;
      if(generation===this.generation&&this.pending.length)this.pump();
    });
  }
}
