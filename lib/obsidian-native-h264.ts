// Experimental hardware-video transport for the existing local bridge.
// H.264 access units depend on preceding frames; do not treat them like JPEGs.
// This module has no network, OS input, or capture permissions.
const MAX_HEADER=65536,MAX_AU=4*1024*1024;
const textDecoder=new TextDecoder('utf-8',{fatal:true});
export type H264Header={version:1;sequence:number;width:number;height:number;keyframe:boolean;timestampUs:number;capturedAt:number;encodedAt:number;native?:unknown};
export type H264Packet={header:H264Header;bytes:Uint8Array};
function parseHeader(value:unknown):H264Header{
  const h=value as H264Header;
  if(!h||h.version!==1||!Number.isSafeInteger(h.sequence)||h.sequence<1||
     !Number.isSafeInteger(h.width)||h.width<2||h.width>3840||h.width%2!==0||
     !Number.isSafeInteger(h.height)||h.height<2||h.height>2160||h.height%2!==0||
     typeof h.keyframe!=='boolean'||!Number.isSafeInteger(h.timestampUs)||h.timestampUs<0||
     !Number.isSafeInteger(h.capturedAt)||h.capturedAt<=0||!Number.isSafeInteger(h.encodedAt)||h.encodedAt<h.capturedAt-1000)throw Error('invalid H264 metadata');
  return h;
}
export class H264PacketParser{
  private prefix=new Uint8Array(8);
  private prefixUsed=0;
  private buffer:Uint8Array|null=null;
  private used=0;
  private metaLength=0;
  push(chunk:Uint8Array,emit:(packet:H264Packet)=>void){
    let offset=0;
    while(offset<chunk.length){
      if(!this.buffer){
        const n=Math.min(8-this.prefixUsed,chunk.length-offset);
        this.prefix.set(chunk.subarray(offset,offset+n),this.prefixUsed);
        offset+=n;this.prefixUsed+=n;
        if(this.prefixUsed!==8)continue;
        const d=new DataView(this.prefix.buffer),m=d.getUint32(0),a=d.getUint32(4);
        if(m<2||m>MAX_HEADER||a<5||a>MAX_AU)throw Error('invalid H264 packet size');
        this.metaLength=m;this.buffer=new Uint8Array(m+a);this.used=0;
      }
      const n=Math.min(this.buffer.length-this.used,chunk.length-offset);
      this.buffer.set(chunk.subarray(offset,offset+n),this.used);offset+=n;this.used+=n;
      if(this.used===this.buffer.length){
        const b=this.buffer;
        this.buffer=null;this.prefixUsed=0;this.used=0;
        const header=parseHeader(JSON.parse(textDecoder.decode(b.subarray(0,this.metaLength))));
        const bytes=b.subarray(this.metaLength);
        if(bytes[0]!==0||bytes[1]!==0||bytes[2]!==0||bytes[3]!==1)throw Error('invalid Annex B access unit');
        emit({header,bytes});
      }
    }
  }
}
function* annexBNals(bytes:Uint8Array){
  let start=-1;
  for(let i=0;i+2<bytes.length;i++){
    const four=bytes[i]===0&&bytes[i+1]===0&&bytes[i+2]===0&&bytes[i+3]===1;
    const three=bytes[i]===0&&bytes[i+1]===0&&bytes[i+2]===1;
    if(!four&&!three)continue;
    if(start>=0)yield bytes.subarray(start,i);
    start=i+(four?4:3);i=start-1;
  }
  if(start>=0)yield bytes.subarray(start);
}
export function codecFromAnnexB(bytes:Uint8Array):string|null{
  // SPS NAL: profile_idc, constraint flags, level_idc. Do not read codec
  // bytes from the next NAL when a malformed SPS ends prematurely.
  for(const nal of annexBNals(bytes)){
    if(nal.length>=4&&(nal[0]&128)===0&&(nal[0]&31)===7){
      return 'avc1.'+[nal[1],nal[2],nal[3]].map(v=>v.toString(16).padStart(2,'0')).join('');
    }
  }
  return null;
}
// A buffered batch can start again at its newest self-contained IDR. Keep all
// dependent delta frames after it; dropping arbitrary interframes corrupts H.264.
// The native encoder repeats SPS/PPS with every IDR, so no earlier packet is
// needed when all three NAL types are present in the same access unit.
export function latestH264GopStart(packets:readonly H264Packet[]):number{
  for(let index=packets.length-1;index>0;index--){
    const packet=packets[index];
    if(!packet.header.keyframe||!codecFromAnnexB(packet.bytes))continue;
    let sps=false,pps=false,idr=false;
    for(const nal of annexBNals(packet.bytes)){
      // Require payload inside this NAL, not bytes from the next start code.
      // Emulation-prevention bytes keep start codes out of encoded payloads.
      if(nal.length<2||(nal[0]&128)!==0)continue;
      const type=nal[0]&31;
      sps||=type===7&&nal.length>=4;pps||=type===8;idr||=type===5;
      if(sps&&pps&&idr)return index;
    }
  }
  return 0;
}
type Stats={decoded:number;rejected:number;resets:number;displayed:number;lastDecodeMs:number};
export class H264CanvasDecoder{
  private decoder:VideoDecoder|null=null;
  private sequence=0;
  private timestamp=-1;
  private codec='';
  private width=0;
  private height=0;
  private generation=0;
  private awaitingKey=true;
  private latest:{frame:VideoFrame;header:H264Header}|null=null;
  private scheduled=0;
  private closed=false;
  private submitted=new Map<number,{at:number;header:H264Header}>();
  readonly stats:Stats={decoded:0,rejected:0,resets:0,displayed:0,lastDecodeMs:0};
  constructor(
    private canvas:HTMLCanvasElement,
    private onError:(error:string)=>void=()=>{},
    private onPaint:(header:H264Header)=>void=()=>{},
    private onSyncLoss:(reason:string)=>void=()=>{}
  ){}
  private reset(reason='decoder-reset'){
    this.generation++;
    const decoder=this.decoder;this.decoder=null;
    // WebCodecs closes a decoder before invoking its error callback. Calling
    // close() again can throw and prevent recovery at the next keyframe.
    if(decoder&&decoder.state!=='closed')decoder.close();
    this.awaitingKey=true;this.codec='';
    if(this.scheduled)cancelAnimationFrame(this.scheduled);
    this.scheduled=0;
    this.latest?.frame.close();this.latest=null;this.submitted.clear();this.stats.resets++;
    if(!this.closed)this.onSyncLoss(reason);
  }
  private output(frame:VideoFrame,gen:number){
    if(this.closed||gen!==this.generation){frame.close();return}
    this.stats.decoded++;
    const t=this.submitted.get(frame.timestamp);
    if(!t){frame.close();return;}
    this.stats.lastDecodeMs=performance.now()-t.at;this.submitted.delete(frame.timestamp);
    this.latest?.frame.close();this.latest={frame,header:t.header};
    if(this.scheduled)return;
    this.scheduled=requestAnimationFrame(()=>{
      this.scheduled=0;
      const item=this.latest;this.latest=null;
      if(!item)return;
      const f=item.frame;
      try{
        if(this.closed)return;
        // Always paint the newest decoded pixels so the canvas never remains
        // stuck on even older content, but refuse to mark a >1s delayed live
        // frame as interactive until a fresh frame arrives.
        if(this.canvas.width!==f.displayWidth||this.canvas.height!==f.displayHeight){this.canvas.width=f.displayWidth;this.canvas.height=f.displayHeight;}
        const context=this.canvas.getContext('2d',{alpha:false});
        if(!context)throw Error('canvas unavailable');
        context.drawImage(f,0,0);
        if(item.header.native!==undefined&&Date.now()-item.header.capturedAt>1000){
          this.stats.rejected++;
          this.onSyncLoss('stale-frame');
          return;
        }
        this.stats.displayed++;this.onPaint(item.header);
      }catch(e){this.onError(String(e))}
      finally{f.close()}
    });
  }
  async push(packet:H264Packet){
    if(this.closed)return;
    const h=packet.header;
    if(h.sequence<=this.sequence||h.timestampUs<=this.timestamp){this.stats.rejected++;return}
    if(this.sequence&&h.sequence!==this.sequence+1)this.reset();
    this.sequence=h.sequence;this.timestamp=h.timestampUs;
    // Read the stream sequentially and give the hardware decoder a bounded
    // chance to drain. Do not throw away valid interframes during normal
    // startup or a short browser scheduling stall.
    const pendingDecoder=this.decoder;
    if(pendingDecoder&&(pendingDecoder.decodeQueueSize>8||this.submitted.size>24)){
      const deadline=performance.now()+160;
      while(!this.closed&&this.decoder===pendingDecoder&&
        (pendingDecoder.decodeQueueSize>6||this.submitted.size>20)&&performance.now()<deadline){
        await new Promise<void>(resolve=>setTimeout(resolve,4));
      }
      if(this.closed)return;
      if(this.decoder===pendingDecoder&&(pendingDecoder.decodeQueueSize>8||this.submitted.size>24))this.reset();
    }
    if(this.awaitingKey&&!h.keyframe){this.stats.rejected++;return}
    if(h.keyframe){
      const codec=codecFromAnnexB(packet.bytes);
      if(!codec){this.stats.rejected++;this.reset();return}
      if(!this.decoder||codec!==this.codec||h.width!==this.width||h.height!==this.height){
        this.reset();
        const gen=this.generation;
        const config:VideoDecoderConfig={codec,codedWidth:h.width,codedHeight:h.height,optimizeForLatency:true,hardwareAcceleration:'prefer-hardware'};
        const supported=await VideoDecoder.isConfigSupported(config);
        if(this.closed||gen!==this.generation)return;
        if(!supported.supported){this.onError('H.264 WebCodecs configuration unsupported');this.stats.rejected++;return}
        this.decoder=new VideoDecoder({output:f=>this.output(f,gen),error:e=>{
          if(gen===this.generation&&!this.closed){this.onError(String(e));this.reset()}
        }});
        this.decoder.configure(config);this.codec=codec;this.width=h.width;this.height=h.height;
      }
      this.awaitingKey=false;
    }
    if(!this.decoder||this.awaitingKey){this.stats.rejected++;return}
    this.submitted.set(h.timestampUs,{at:performance.now(),header:h});
    if(this.submitted.size>32){this.reset();this.stats.rejected++;return}
    try{this.decoder.decode(new EncodedVideoChunk({type:h.keyframe?'key':'delta',timestamp:h.timestampUs,data:packet.bytes}));}
    catch(e){this.onError(String(e));this.reset();this.stats.rejected++}
  }
  async flush(){if(this.decoder&&this.decoder.state==='configured')await this.decoder.flush()}
  close(){
    if(this.closed)return;
    this.closed=true;
    if(this.scheduled)cancelAnimationFrame(this.scheduled);
    this.scheduled=0;this.reset();
  }
}
