import type {NativeFrame,NativeGraphControl,NativeSelection} from './obsidian-native-view-contract';

const MAX_HEADER=65536,MAX_JPEG=1000000;
export type NativeBinaryFrame={frame:NativeFrame;bytes:Uint8Array};
const decoder=new TextDecoder('utf-8',{fatal:true});
function validControl(c:NativeGraphControl){
  if(!c||!/^[A-Za-z0-9_-]{16}$/.test(c.id)||typeof c.label!=='string'||c.label.length>100||!['text','range','checkbox','color','select'].includes(c.kind)||typeof c.value!=='string'||c.value.length>512)return false;
  if(c.kind==='range'&&(!Number.isFinite(c.min)||!Number.isFinite(c.max)||!Number.isFinite(c.step)||c.min!>=c.max!||c.step!<=0))return false;
  return c.options===undefined||Array.isArray(c.options)&&c.options.length<=40&&c.options.every(o=>o&&typeof o.value==='string'&&o.value.length<=200&&typeof o.label==='string'&&o.label.length<=100);
}
function validSelection(s:NativeSelection,cursor:number){
  return !!s&&Number.isSafeInteger(s.seq)&&s.seq>0&&s.seq<=cursor&&(s.outsideScope===true||typeof s.nodeId==='string'&&s.nodeId.length<=1024);
}
export function parseNativeFrameMetadata(value:unknown,hardware=false):NativeFrame{
  const f=value as NativeFrame;
  if(!f||!/^[-_a-zA-Z0-9]{24}$/.test(f.lease)||!Number.isSafeInteger(f.frame)||f.frame<1||!Number.isSafeInteger(f.width)||f.width<1||f.width>(hardware?3840:1440)||!Number.isSafeInteger(f.height)||f.height<1||f.height>(hardware?2160:1000)||!Number.isSafeInteger(f.cursor)||f.cursor<0||!Array.isArray(f.selections)||f.selections.length>50||f.selections.some(s=>!validSelection(s,f.cursor)))throw Error('invalid-native-frame');
  if(f.controls!==undefined&&(!Array.isArray(f.controls)||f.controls.length>48||f.controls.some(c=>!validControl(c))))throw Error('invalid-native-controls');
  if(f.scope!==undefined&&!['graph','window'].includes(f.scope))throw Error('invalid-native-scope');
  if(f.capturedAt!==undefined&&(!Number.isFinite(f.capturedAt)||f.capturedAt<=0))throw Error('invalid-native-clock');
  if(f.captureMs!==undefined&&(!Number.isFinite(f.captureMs)||f.captureMs<0))throw Error('invalid-native-clock');
  return {...f,image:''};
}
/** Incremental binary parser. Chunk boundaries are not frame boundaries. */
export class NativeFrameParser{
  private header=new Uint8Array(8);
  private headerUsed=0;
  private payload:Uint8Array|null=null;
  private payloadUsed=0;
  private metaLength=0;
  push(chunk:Uint8Array,emit:(value:NativeBinaryFrame)=>void){
    let cursor=0;
    while(cursor<chunk.length){
      if(!this.payload){
        const n=Math.min(8-this.headerUsed,chunk.length-cursor);
        this.header.set(chunk.subarray(cursor,cursor+n),this.headerUsed);
        cursor+=n;this.headerUsed+=n;
        if(this.headerUsed!==8)continue;
        const view=new DataView(this.header.buffer),m=view.getUint32(0),j=view.getUint32(4);
        if(m<2||m>MAX_HEADER||j<4||j>MAX_JPEG)throw Error('invalid-native-packet');
        this.metaLength=m;this.payload=new Uint8Array(m+j);this.payloadUsed=0;
      }
      const n=Math.min(this.payload.length-this.payloadUsed,chunk.length-cursor);
      this.payload.set(chunk.subarray(cursor,cursor+n),this.payloadUsed);
      this.payloadUsed+=n;cursor+=n;
      if(this.payloadUsed===this.payload.length){
        const raw=this.payload,jpg=raw.subarray(this.metaLength);
        if(jpg[0]!==255||jpg[1]!==216)throw Error('invalid-native-jpeg');
        const frame=parseNativeFrameMetadata(JSON.parse(decoder.decode(raw.subarray(0,this.metaLength))));
        this.payload=null;this.headerUsed=0;this.payloadUsed=0;
        emit({frame,bytes:jpg});
      }
    }
  }
}
