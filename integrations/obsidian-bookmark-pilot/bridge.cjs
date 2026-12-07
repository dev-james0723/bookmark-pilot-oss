/* eslint-disable @typescript-eslint/no-require-imports */
const http=require('node:http');
const {randomBytes,timingSafeEqual,createHash}=require('node:crypto');
const {normalizedOrigin}=require('./discovery.cjs');
const {syncBatch,graphProjection}=require('./core.cjs');
const {serveNativeStream}=require('./native-stream.cjs');
const {serveHardwareVideo}=require('./native-video-host.cjs');
const PORT=27127;
const MAX_BODY=2*1024*1024;
const sha=value=>createHash('sha256').update(value).digest('hex');
const secret=()=>randomBytes(24).toString('base64url');
const safeEqual=(a,b)=>typeof a==='string'&&typeof b==='string'&&a.length===b.length&&timingSafeEqual(Buffer.from(a),Buffer.from(b));
function json(req){
  return new Promise((resolve,reject)=>{
    let size=0;const chunks=[];
    if(req.headers['content-type']?.split(';')[0]!=='application/json'){reject(new Error('JSON_REQUIRED'));return;}
    req.on('data',chunk=>{size+=chunk.length;if(size<=MAX_BODY)chunks.push(chunk);});
    req.on('end',()=>{if(size>MAX_BODY)return reject(new Error('BODY_TOO_LARGE'));try{resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));}catch{reject(new Error('INVALID_JSON'));}});
    req.on('error',reject);
  });
}
function createBridge({vault,cache,data,save,info,nativeView,runtime,port=PORT,now=()=>Date.now()}){
  const origin=normalizedOrigin(data.origin);
  const buildId=runtime?.buildId,loadedAt=runtime?.loadedAt;
  // Capture the loaded instance once. Later file replacement or mutation of
  // caller metadata must never relabel code that is already running.
  const loadedRuntime=Object.freeze({
    buildId:typeof buildId==='string'&&/^[a-f0-9]{64}$/.test(buildId)?buildId:null,
    loadedAt:Number.isSafeInteger(loadedAt)&&loadedAt>0?loadedAt:now()
  });
  let code=null,codeExpires=0,failures=0,busy=false,streamActive=false;
  function newPairCode(){code=secret();codeExpires=now()+5*60*1000;failures=0;return code;}
  async function revoke(){nativeView?.stop();data.pairing=null;code=null;await save();}
  const server=http.createServer(async(req,res)=>{
    const reply=(status,value)=>{res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(JSON.stringify(value));};
    // Reject DNS rebinding, missing/null origins and arbitrary remote webpages.
    if(req.headers.host!=='127.0.0.1:'+port||req.headers.origin!==origin||req.socket.remoteAddress!=='127.0.0.1')return reply(403,{error:'origin-denied'});
    res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');
    res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type, X-BP-Workspace');
    if(req.method==='OPTIONS'){res.writeHead(204,{'Cache-Control':'no-store'});return res.end();}
    try{
      if(!req.url?.startsWith('/')||req.url.startsWith('//'))return reply(400,{error:'invalid-path'});
      const url=new URL(req.url,'http://127.0.0.1:'+port);const route=url.pathname;
      if(req.method==='GET'&&route==='/status')return reply(200,{version:1,ready:true,runtime:loadedRuntime,...(nativeView?{nativeShare:nativeView.readiness()}: {})});
      if(req.method==='POST'&&route==='/pair'){
        const body=await json(req);
        if(!code||codeExpires<=now()||failures>=5||typeof body?.code!=='string'||!safeEqual(sha(body.code),sha(code))){failures++;return reply(403,{error:'pairing-denied'});}
        if(typeof body.workspace!=='string'||!/^[a-f0-9]{64}$/.test(body.workspace))return reply(400,{error:'invalid-workspace'});
        if(data.workspace&&data.workspace!==body.workspace)return reply(409,{error:'vault-bound-to-another-workspace'});
        nativeView?.stop();const token=secret();data.workspace=body.workspace;data.pairing={hash:sha(token),expires:now()+7*86400000};
        code=null;await save();
        return reply(200,{token,...await info()});
      }
      const token=(req.headers.authorization||'').match(/^Bearer ([A-Za-z0-9_-]{32})$/)?.[1];
      const valid=()=>token&&data.pairing&&data.pairing.expires>now()&&safeEqual(sha(token),data.pairing.hash)&&req.headers['x-bp-workspace']===data.workspace;
      if(!valid())return reply(401,{error:'not-paired'});
      if(req.method==='GET'&&route==='/info')return reply(200,await info());
      if(req.method==='GET'&&route==='/native-view/status')return reply(200,{...(nativeView?nativeView.status():{available:false,active:false}),runtime:loadedRuntime});
      if(req.method==='GET'&&route==='/native-view/events'){
        if(!nativeView)return reply(404,{error:'native-view-not-supported'});
        const after=Number(url.searchParams.get('after')||0);
        if(!Number.isSafeInteger(after)||after<0)return reply(400,{error:'invalid-cursor'});
        return reply(200,nativeView.events(after));
      }
      if(req.method==='GET'&&route==='/native-view/h264'){
        if(!nativeView)return reply(404,{error:'native-view-not-supported'});
        const status=nativeView.status(),after=Number(url.searchParams.get('after')||0);
        const selection=nativeView.hardwareSelection();
        if(!status.active||status.transport!=='h264-v1'||!selection||!Number.isSafeInteger(after)||after<0)return reply(409,{error:'native-hardware-video-not-ready'});
        if(streamActive)return reply(409,{error:'native-stream-already-connected'});
        streamActive=true;
        try{await serveHardwareVideo(res,{selection,view:nativeView,valid,lease:status.lease,after});}
        catch{if(!res.headersSent)return reply(409,{error:'native-hardware-video-failed'});if(!res.writableEnded&&!res.destroyed)res.end();}
        finally{streamActive=false;}
        return;
      }
      if(req.method==='GET'&&route==='/native-view/stream'){
        if(!nativeView)return reply(404,{error:'native-view-not-supported'});
        const status=nativeView.status(),after=Number(url.searchParams.get('after')||0);
        if(!status.active||status.transport==='h264-v1'||!Number.isSafeInteger(after)||after<0)return reply(409,{error:'native-stream-not-ready'});
        if(streamActive)return reply(409,{error:'native-stream-already-connected'});
        streamActive=true;
        try{await serveNativeStream(res,{view:nativeView,valid,lease:status.lease,after});}
        catch{if(!res.headersSent)return reply(409,{error:'native-stream-failed'});if(!res.writableEnded&&!res.destroyed)res.end();}
        finally{streamActive=false;}
        return;
      }
      if(req.method==='GET'&&route==='/native-view/frame'){
        if(!nativeView)return reply(404,{error:'native-view-not-supported'});
        const after=Number(url.searchParams.get('after')||0);
        if(!Number.isSafeInteger(after)||after<0)return reply(400,{error:'invalid-cursor'});
        try{return reply(200,await nativeView.readFrame(after));}catch{return reply(409,{error:'native-frame-unavailable'});}
      }
      if(req.method==='POST'&&route==='/native-view/input'){
        if(!nativeView)return reply(404,{error:'native-view-not-supported'});
        const body=await json(req);
        try{return reply(200,await nativeView.input(body));}catch{return reply(409,{error:'native-input-rejected'});}
      }
      if(req.method==='POST'&&route==='/native-view/control'){
        if(!nativeView)return reply(404,{error:'native-view-not-supported'});
        const body=await json(req);
        try{return reply(200,nativeView.setControl(body));}catch{return reply(409,{error:'native-control-rejected'});}
      }
      if(req.method==='POST'&&route==='/native-view/stop'){nativeView?.stop();return reply(200,{ok:true});}

      if(req.method==='GET'&&route==='/graph'){
        if(busy)return reply(409,{error:'sync-in-progress'});
        return reply(200,{notes:await graphProjection(vault,cache)});
      }
      if(req.method==='POST'&&route==='/disconnect'){if(busy)return reply(409,{error:'sync-in-progress'});await revoke();return reply(200,{ok:true});}
      if(req.method==='POST'&&route==='/sync'){
        if(!data.syncAllowed)return reply(403,{error:'vault-write-not-enabled'});
        if(busy)return reply(409,{error:'sync-in-progress'});
        const body=await json(req);
        if(busy)return reply(409,{error:'sync-in-progress'});
        busy=true;
        try{const result=await syncBatch(vault,data,body?.items);await save();return reply(200,result);}
        finally{busy=false;}
      }
      return reply(404,{error:'unknown-route'});
    }catch(error){return reply(error?.message==='BODY_TOO_LARGE'?413:400,{error:'local-operation-failed'});}
  });
  server.requestTimeout=60000;server.headersTimeout=5000;server.maxHeadersCount=40;
  return {server,newPairCode,revoke,listen:()=>new Promise((resolve,reject)=>{
    const onError=error=>reject(error);server.once('error',onError);
    server.listen(port,'127.0.0.1',()=>{server.removeListener('error',onError);resolve();});
  }),close:()=>new Promise(resolve=>server.close(()=>resolve()))};
}
module.exports={PORT,createBridge};
