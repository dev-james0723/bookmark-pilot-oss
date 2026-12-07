import {afterEach,expect,it,describe,vi} from 'vitest';
import {H264PacketParser,codecFromAnnexB,latestH264GopStart,type H264Packet} from '../lib/obsidian-native-h264';
const header={version:1,sequence:1,width:1920,height:1080,keyframe:true,timestampUs:1,capturedAt:1,encodedAt:2};
const sps=Uint8Array.from([0,0,0,1,0x67,0x64,0x00,0x28,0,0,0,1,0x65,1]);
function packet(h=header,bytes=sps){
  const meta=Buffer.from(JSON.stringify(h));const prefix=Buffer.alloc(8);
  prefix.writeUInt32BE(meta.length);prefix.writeUInt32BE(bytes.length,4);
  return Buffer.concat([prefix,meta,bytes]);
}
describe('H.264 local native video protocol',()=>{
  it('handles split/coalesced frame boundaries and original SPS codec',()=>{
    const parser=new H264PacketParser(),out:H264Packet[]=[];
    const both=Buffer.concat([packet(),packet({...header,sequence:2,timestampUs:2})]);
    for(let i=0;i<both.length;i+=7)parser.push(both.subarray(i,i+7),v=>out.push(v));
    expect(out.map(v=>v.header.sequence)).toEqual([1,2]);
    expect(codecFromAnnexB(out[0].bytes)).toBe('avc1.640028');
  });
  it('rejects oversized/invalid headers and non-Annex B packets',()=>{
    const invalid=Buffer.alloc(8);invalid.writeUInt32BE(65537);invalid.writeUInt32BE(8,4);
    expect(()=>new H264PacketParser().push(invalid,()=>{})).toThrow('invalid H264 packet size');
    expect(()=>new H264PacketParser().push(packet({...header,width:1921}),()=>{})).toThrow('invalid H264 metadata');
    expect(()=>new H264PacketParser().push(packet(header,new Uint8Array(12)),()=>{})).toThrow('invalid Annex B');
    expect(codecFromAnnexB(new Uint8Array(10))).toBeNull();
  });
});


// A random-access access unit must carry SPS, PPS, and an IDR. The bytes here
// exercise stream validation only; real decoder equivalence is covered below
// the browser suite with the native VideoToolbox fixture.
const completeIdr=Uint8Array.from([0,0,0,1,0x67,0x64,0,0x28,0,0,0,1,0x68,0xee,0x3c,0x80,0,0,0,1,0x65,0x88]);
const delta=Uint8Array.from([0,0,0,1,0x41,0x9a]);
const lease='L'.repeat(24);
function nativePacket(sequence:number,keyframe=false,nativePatch:Record<string,unknown>={},headerPatch:Record<string,unknown>={}){
  const native={lease,frame:sequence,width:1920,height:1080,scope:'window',method:'compositor',capturedAt:1,controls:[],selections:[],cursor:0,...nativePatch};
  const metadata={...header,sequence,timestampUs:sequence,keyframe,native,...headerPatch};
  return packet(metadata,keyframe?completeIdr:delta);
}
function parsed(...bytes:Uint8Array[]){
  const out:H264Packet[]=[];const parser=new H264PacketParser();
  for(const b of bytes)parser.push(b,p=>out.push(p));
  return out;
}
afterEach(()=>{vi.unstubAllGlobals();vi.resetModules();});
async function pairedStream(chunks:Uint8Array[]){
  vi.resetModules();
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
    const url=String(input);
    if(url==='/api/obsidian/sync?identity=1')return Response.json({workspace:'a'.repeat(64)});
    if(url.endsWith('/pair'))return Response.json({token:'T'.repeat(32),version:1,activeVault:'Fixture',syncAllowed:true,vaults:[]});
    if(url.endsWith('/graph'))return Response.json({notes:[]});
    if(url.includes('/native-view/h264?'))return new Response(new ReadableStream<Uint8Array>({start(controller){for(const c of chunks)controller.enqueue(c);controller.close();}}),{headers:{'content-type':'application/x-bp-h264-stream'}});
    throw Error('unexpected fixture URL '+url);
  }));
  const bridge=await import('../lib/obsidian-bridge-browser');
  expect(await bridge.pairNative('123456')).toBe(true);
  return bridge;
}
describe('H.264 GOP-safe backlog catch-up',()=>{
  it('selects the newest complete IDR and retains its entire following chain',()=>{
    const frames=parsed(nativePacket(1,true),nativePacket(2),nativePacket(3,true),nativePacket(4),nativePacket(5,true),nativePacket(6));
    expect(latestH264GopStart(frames)).toBe(4);
    expect(frames.slice(latestH264GopStart(frames)).map(p=>p.header.sequence)).toEqual([5,6]);
  });
  it('keeps every delta when there is no newer independently decodable keyframe',()=>{
    expect(latestH264GopStart([])).toBe(0);
    const frames=parsed(nativePacket(1,true),nativePacket(2),nativePacket(3));
    expect(latestH264GopStart(frames)).toBe(0);
    expect(latestH264GopStart(frames.slice(1))).toBe(0);
  });
  it('does not trust a keyframe flag without SPS, PPS, IDR and a usable codec',()=>{
    const first=parsed(nativePacket(1,true))[0];
    const candidates=[
      {header:{...first.header,sequence:2,timestampUs:2},bytes:sps}, // SPS+IDR, missing PPS.
      {header:{...first.header,sequence:2,timestampUs:2},bytes:completeIdr.slice(8)}, // Missing SPS.
      {header:{...first.header,sequence:2,timestampUs:2},bytes:completeIdr.slice(0,16)}, // Missing IDR.
      {header:{...first.header,sequence:2,timestampUs:2,keyframe:false},bytes:completeIdr},
    ];
    for(const candidate of candidates)expect(latestH264GopStart([first,candidate])).toBe(0);
  });
  it('accepts three-byte Annex B prefixes after the initial four-byte SPS prefix',()=>{
    const frames=parsed(nativePacket(1,true),nativePacket(2,true));
    frames[1].bytes=Uint8Array.from([...completeIdr.slice(0,8),0,0,1,0x68,0xee,0x3c,0x80,0,0,1,0x65,0x88]);
    expect(latestH264GopStart(frames)).toBe(1);
  });
  it('does not treat emulation-prevention bytes inside a payload as PPS or IDR NALs',()=>{
    const frames=parsed(nativePacket(1,true),nativePacket(2,true));
    for(const bytes of [
      [...completeIdr.slice(0,8),0,0,3,1,0x68,0xee,0,0,0,1,0x65,0x88],
      [...completeIdr.slice(0,16),0,0,3,1,0x65,0x88],
    ]){
      frames[1].bytes=Uint8Array.from(bytes);
      expect(latestH264GopStart(frames)).toBe(0);
    }
  });
  it.each([
    {label:'SPS missing codec bytes before the next NAL',bytes:[0,0,0,1,0x67,0x64,...completeIdr.slice(8)]},
    {label:'PPS header immediately followed by another start code',bytes:[...completeIdr.slice(0,8),0,0,0,1,0x68,...completeIdr.slice(16)]},
    {label:'IDR header immediately followed by another start code',bytes:[...completeIdr.slice(0,16),0,0,0,1,0x65,0,0,0,1,0x09,0xf0]},
    {label:'IDR header without any trailing payload',bytes:[...completeIdr.slice(0,16),0,0,0,1,0x65]},
  ])('rejects a truncated $label as a random-access point',({bytes})=>{
    const frames=parsed(nativePacket(1,true),nativePacket(2,true));
    frames[1].bytes=Uint8Array.from(bytes);
    expect(latestH264GopStart(frames)).toBe(0);
  });
  it('validates and delivers all metadata and selections while skipping only the old decode prefix',async()=>{
    const chunks=[Buffer.concat([
      nativePacket(1,true,{selections:[{seq:1,nodeId:'old-selection'}],cursor:1}),
      nativePacket(2,false,{selections:[{seq:2,nodeId:'new-selection'}],cursor:2}),
      nativePacket(3,true,{cursor:2}),nativePacket(4,false,{cursor:2}),
    ])];
    const bridge=await pairedStream(chunks),seen:Array<{sequence:number;decode:boolean|undefined;selections:number[]}>=[];
    await bridge.nativeViewH264Stream(0,new AbortController().signal,async(p,f,decode)=>{seen.push({sequence:p.header.sequence,decode,selections:f.selections.map(s=>s.seq)});});
    expect(seen).toEqual([
      {sequence:1,decode:false,selections:[1]},{sequence:2,decode:false,selections:[2]},
      {sequence:3,decode:true,selections:[]},{sequence:4,decode:true,selections:[]},
    ]);
  });
  it.each([
    {label:'malformed selection',nativePatch:{selections:[{seq:1,nodeId:'bad'}],cursor:0},headerPatch:{}},
    {label:'mismatched dimensions',nativePatch:{width:1800},headerPatch:{}},
    {label:'mismatched capture clock',nativePatch:{capturedAt:2},headerPatch:{}},
    {label:'backwards sequence',nativePatch:{},headerPatch:{sequence:0}},
  ])('does not hide $label in the skipped prefix',async({nativePatch,headerPatch})=>{
    const bridge=await pairedStream([Buffer.concat([nativePacket(1,true,nativePatch,headerPatch),nativePacket(2,true)])]);
    const seen:number[]=[];
    await expect(bridge.nativeViewH264Stream(0,new AbortController().signal,async p=>{seen.push(p.header.sequence);})).rejects.toThrow();
    expect(seen).toEqual([]);
  });
  it.each([{sequence:1,timestampUs:2},{sequence:2,timestampUs:1}])('rejects non-monotonic buffered headers before delivering metadata: %j',async patch=>{
    const bridge=await pairedStream([Buffer.concat([nativePacket(1,true),nativePacket(2,false,{},patch),nativePacket(3,true)])]);
    const seen:number[]=[];
    await expect(bridge.nativeViewH264Stream(0,new AbortController().signal,async p=>{seen.push(p.header.sequence);})).rejects.toThrow();
    expect(seen).toEqual([]);
  });
  it.each([
    {label:'duplicate sequence',patch:{sequence:2,timestampUs:3}},
    {label:'backwards sequence',patch:{sequence:1,timestampUs:3}},
    {label:'duplicate timestamp',patch:{sequence:3,timestampUs:2}},
    {label:'backwards timestamp',patch:{sequence:3,timestampUs:1}},
  ])('rejects $label across separate reader chunks',async({patch})=>{
    const bridge=await pairedStream([nativePacket(2,true),nativePacket(3,true,{},patch)]);
    const seen:number[]=[];
    await expect(bridge.nativeViewH264Stream(0,new AbortController().signal,async p=>{seen.push(p.header.sequence);})).rejects.toThrow('native-video-frame-order');
    expect(seen).toEqual([2]);
  });
  it('still lets the consumer reject a changed lease in a skipped packet',async()=>{
    const bridge=await pairedStream([Buffer.concat([nativePacket(1,true,{lease:'X'.repeat(24)}),nativePacket(2,true)])]);
    const decoded:number[]=[];
    await expect(bridge.nativeViewH264Stream(0,new AbortController().signal,async(p,f,decode)=>{
      if(f.lease!==lease)throw Error('native-video-lease-changed');
      if(decode)decoded.push(p.header.sequence);
    })).rejects.toThrow('native-video-lease-changed');
    expect(decoded).toEqual([]);
  });
  it('preserves single-GOP chunks and stops before later callbacks after cancellation',async()=>{
    const bridge=await pairedStream([Buffer.concat([nativePacket(1,true),nativePacket(2)]),nativePacket(3)]);
    const controller=new AbortController(),seen:Array<[number,boolean|undefined]>=[];
    await bridge.nativeViewH264Stream(0,controller.signal,async(p,_f,decode)=>{seen.push([p.header.sequence,decode]);if(p.header.sequence===2)controller.abort();});
    expect(seen).toEqual([[1,true],[2,true]]);
  });
});
