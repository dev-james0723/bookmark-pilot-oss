import {describe,expect,it} from 'vitest';
import {createRequire} from 'node:module';
import {NativeFrameParser,type NativeBinaryFrame} from '../lib/obsidian-frame-stream';
const require=createRequire(import.meta.url);
const {packet}=require('../integrations/obsidian-bookmark-pilot/native-stream.cjs');
const base={lease:'L'.repeat(24),frame:1,width:640,height:360,scope:'window',method:'compositor',capturedAt:Date.now(),captureMs:4,controls:[],selections:[],cursor:0,bytes:Buffer.from([255,216,255,217])};
describe('native binary streaming protocol',()=>{
  it('decodes split and coalesced frames without base64 or duplicate metadata',()=>{
    const one=packet(base),two=packet({...base,frame:2});
    const source=Buffer.concat([one,two]);
    const seen:NativeBinaryFrame[]=[];
    const parser=new NativeFrameParser();
    for(let i=0;i<source.length;i+=7)parser.push(source.subarray(i,i+7),v=>seen.push(v));
    expect(seen.map(v=>v.frame.frame)).toEqual([1,2]);
    expect(seen[0].frame).toMatchObject({scope:'window',width:640,height:360,image:''});
    expect([...seen[0].bytes]).toEqual([255,216,255,217]);
  });
  it('fails closed on an oversized packet before allocation or invalid data',()=>{
    const parser=new NativeFrameParser(),header=Buffer.alloc(8);
    header.writeUInt32BE(70000,0);header.writeUInt32BE(4,4);
    expect(()=>parser.push(header,()=>{})).toThrow('invalid-native-packet');
    expect(()=>packet({...base,bytes:Buffer.from([0,0,0,0])})).toThrow('INVALID_NATIVE_JPEG');
    const bad=new NativeFrameParser();
    expect(()=>bad.push(packet({...base,scope:'desktop'}),()=>{})).toThrow('invalid-native-scope');
  });
});

it('streams actual loopback HTTP packets, keeps input independent, and stops when the approved lease is revoked',async()=>{
  const http=await import('node:http');
  const {serveNativeStream}=require('../integrations/obsidian-bookmark-pilot/native-stream.cjs');
  let live=true,readCount=0;
  const view={status:()=>({active:live,lease:base.lease}),readFrame:async()=>({...base,frame:++readCount,capturedAt:Date.now()})};
  const server=http.createServer((req,res)=>{
    if(req.url==='/input'){res.end('ok');return;}
    void serveNativeStream(res,{view,valid:()=>live,lease:base.lease});
  });
  await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));
  const address=server.address();if(!address||typeof address==='string')throw Error('fixture address');
  const url='http://127.0.0.1:'+address.port;
  const abort=new AbortController();
  try{
    const response=await fetch(url+'/stream',{signal:abort.signal});
    expect(response.headers.get('content-type')).toBe('application/x-bp-frame-stream');
    const reader=response.body!.getReader(),parser=new NativeFrameParser(),frames:number[]=[];
    while(frames.length<4){const next=await reader.read();if(next.done)throw Error('early close');parser.push(next.value,v=>frames.push(v.frame.frame));}
    expect(frames.slice(0,4)).toEqual([1,2,3,4]);
    expect(await(await fetch(url+'/input')).text()).toBe('ok');
    live=false;
    let ended=false;
    for(let i=0;i<10;i++){const next=await reader.read();if(next.done){ended=true;break;}}
    expect(ended).toBe(true);
    reader.releaseLock();
  }finally{live=false;abort.abort();server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
});
