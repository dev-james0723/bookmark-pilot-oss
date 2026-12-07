import { buildVaultGraph, type VaultGraph, type VaultNote } from './obsidian-graph';
import type { NativeViewStatus, NativeFrame, NativePointer, NativeSelection } from './obsidian-native-view-contract';
import {NativeFrameParser,parseNativeFrameMetadata,type NativeBinaryFrame} from './obsidian-frame-stream';
import {H264PacketParser,latestH264GopStart,type H264Packet} from './obsidian-native-h264';
import type { SyncPage, SyncUpload, SyncResult } from './obsidian-sync-contract';

const BASE='http://127.0.0.1:27127';
const KEY='bp:obsidian-local-connection:v1';
const API='/api/obsidian/sync';
export type NativeInfo={version:1;activeVault:string;vaults:Array<{id:string;name:string;active:boolean}>;syncAllowed:boolean};
type Connection={token:string;workspace:string;auto:boolean};
export type SyncReceipt={scanned:number;eligible:number;created:number;downloaded:number;uploaded:number;unchanged:number;conflicts:number;skipped:number;complete:boolean;at:string;issues:SyncResult[]};
type State={connection:Connection|null;info:NativeInfo|null;graph:VaultGraph|null;busy:boolean;error:string;receipt:SyncReceipt|null};
let state:State={connection:null,info:null,graph:null,busy:false,error:'',receipt:null};
const empty=state;
const listeners=new Set<()=>void>();
let initialized=false,activation=false,generation=0;
function emit(patch:Partial<State>){state={...state,...patch};listeners.forEach(fn=>fn());}
export function subscribeNative(fn:()=>void){listeners.add(fn);return()=>{listeners.delete(fn);};}
export function nativeSnapshot(){return state;}
export function nativeServerSnapshot(){return empty;}
function validConnection(c:unknown):c is Connection{
  if(!c||typeof c!=='object')return false;
  const v=c as Connection;return /^[A-Za-z0-9_-]{32}$/.test(v.token)&&/^[a-f0-9]{64}$/.test(v.workspace)&&typeof v.auto==='boolean';
}
function persist(c:Connection|null){
  try{if(c)localStorage.setItem(KEY,JSON.stringify(c));else localStorage.removeItem(KEY);}catch{/* connection can remain session-only */}
}
function init(){
  if(initialized)return;initialized=true;
  try{const c=JSON.parse(localStorage.getItem(KEY)||'null');if(validConnection(c))emit({connection:c});}catch{/* ignored */}
}
async function cloud(path:string,init?:RequestInit){
  const res=await fetch(API+path,{...init,credentials:'same-origin',cache:'no-store',redirect:'error'});
  if(!res.ok)throw new Error('cloud-'+res.status);
  return res.json();
}
async function identity(){
  const result=await cloud('?identity=1');
  if(!/^[a-f0-9]{64}$/.test(result?.workspace))throw new Error('identity-unavailable');
  return result.workspace as string;
}
async function local(path:string,method='GET',body?:unknown,c?:Connection|null){
  const headers:Record<string,string>={};
  if(c){headers.Authorization='Bearer '+c.token;headers['X-BP-Workspace']=c.workspace;}
  if(body!==undefined)headers['Content-Type']='application/json';
  const options:RequestInit & {targetAddressSpace?:string}={method,headers,body:body===undefined?undefined:JSON.stringify(body),
    mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',signal:AbortSignal.timeout(65000),targetAddressSpace:'loopback'};
  const res=await fetch(BASE+path,options);
  if(!res.ok)throw new Error('bridge-'+res.status);
  return res.json();
}
async function canAuto(){
  if(activation)return true;
  try{return (await navigator.permissions.query({name:'loopback-network' as PermissionName})).state==='granted';}
  catch{return false;}
}
function checkedInfo(data:unknown):NativeInfo{
  const d=data as NativeInfo;
  if(!d||d.version!==1||typeof d.activeVault!=='string'||typeof d.syncAllowed!=='boolean'||!Array.isArray(d.vaults)||
    d.vaults.length>200||d.vaults.some(v=>typeof v.id!=='string'||typeof v.name!=='string'||typeof v.active!=='boolean'))throw new Error('invalid-bridge-response');
  return {version:1,activeVault:d.activeVault,vaults:d.vaults,syncAllowed:d.syncAllowed};
}
async function readGraph(c:Connection){
  const result=await local('/graph','GET',undefined,c);
  if(!Array.isArray(result.notes)||result.notes.length>20000||result.notes.some((n:VaultNote)=>typeof n.path!=='string'||typeof n.text!=='string'))throw new Error('invalid-graph');
  return buildVaultGraph(result.notes);
}
function errorText(error:unknown){
  const msg=error instanceof Error?error.message:'';
  if(msg==='bridge-401'||msg==='bridge-403')return '本機授權未完成、已過期或同步未啟用。請在 Obsidian 檢查 Bridge 設定。';
  if(msg==='bridge-409')return '本機 Vault 正忙、或已綁定其他工作區。請先完成原本工作區嘅操作。';
  if(msg==='cloud-401'||msg==='cloud-403')return '網站帳戶未獲授權，請重新登入正確嘅 Bookmark Pilot。';
  if(msg==='cloud-409')return '兩邊註釋有衝突，未有覆蓋任何資料。';
  return '未能完成連接或同步；請確認 Obsidian Bridge 正運行，以及瀏覽器允許本機連線。';
}
export async function detectNative(){
  init();
  try{const status=await local('/status');activation=true;return status.version===1&&status.ready===true;}
  catch{return false;}
}
export async function pairNative(code:string){
  init();if(state.busy)return false;
  emit({busy:true,error:''});
  const attempt=++generation;
  try{
    const workspace=await identity();
    const result=await local('/pair','POST',{code:code.trim(),workspace});
    const c={token:result.token,workspace,auto:false};
    if(!validConnection(c))throw new Error('invalid-token');
    const info=checkedInfo(result),graph=await readGraph(c);
    if(attempt!==generation)return false;
    activation=true;persist(c);emit({connection:c,info,graph,error:''});return true;
  }catch(error){if(attempt===generation)emit({error:errorText(error)});return false;}
  finally{if(attempt===generation)emit({busy:false});}
}
export async function reconnectNative(userGesture=false){
  init();if(state.busy||!state.connection)return false;
  if(!userGesture&&!await canAuto())return false;
  const c=state.connection;const attempt=++generation;emit({busy:true,error:''});
  try{
    if(await identity()!==c.workspace){persist(null);emit({connection:null,info:null,graph:null,error:'網站帳戶已變更，請重新授權。'});return false;}
    const info=checkedInfo(await local('/info','GET',undefined,c));
    const graph=await readGraph(c);
    if(attempt!==generation)return false;
    activation=true;emit({info,graph});return true;
  }catch(error){if(attempt===generation)emit({info:null,graph:null,error:errorText(error)});return false;}
  finally{if(attempt===generation)emit({busy:false});}
}
export function setNativeAuto(auto:boolean){
  if(!state.connection)return;
  const c={...state.connection,auto};persist(c);emit({connection:c});
}
export async function disconnectNative(){
  init();if(state.busy)return;
  const c=state.connection;generation++;
  emit({busy:true,error:''});
  let revoked=false;
  try{if(c){await local('/disconnect','POST',undefined,c);revoked=true;}}
  catch{/* user must revoke from plugin if local bridge is unavailable */}
  finally{persist(null);emit({connection:null,info:null,graph:null,receipt:null,busy:false,error:c&&!revoked?'網站已移除本機憑證；如要撤銷原有授權，請在 Obsidian 按 Revoke pairing。':''});}
}
export async function syncNative(){
  init();if(state.busy||!state.connection||!state.info?.syncAllowed)return;
  const c=state.connection;const attempt=++generation;emit({busy:true,error:''});
  const receipt:SyncReceipt={scanned:0,eligible:0,created:0,downloaded:0,uploaded:0,unchanged:0,conflicts:0,skipped:0,complete:false,at:new Date().toISOString(),issues:[]};
  try{
    if(await identity()!==c.workspace)throw new Error('cloud-403');
    let cursor:string|null=null,total:number|null=null,consistent=true;
    for(let page=0;page<5000;page++){
      const data:SyncPage=await cloud(cursor?'?cursor='+encodeURIComponent(cursor):'');
      if(data.workspace!==c.workspace||!Array.isArray(data.items)||data.items.length>10||!Number.isSafeInteger(data.scanned)||data.scanned<data.items.length||data.scanned>10)throw new Error('invalid-sync-page');
      if(page===0)total=data.total;else if(data.total!==total)consistent=false;
      receipt.scanned+=data.scanned;receipt.eligible+=data.items.length;receipt.skipped+=data.scanned-data.items.length;
      if(data.items.length){
        // Keep each native request below its 2 MiB bound even for Unicode-heavy posts.
        const batch=await local('/sync','POST',{items:data.items},c);
        if(!Array.isArray(batch.results)||!Array.isArray(batch.uploads)||batch.results.length!==data.items.length)throw new Error('invalid-sync-receipt');
        for(const item of batch.results as SyncResult[]){
          if(item.status==='created')receipt.created++;
          else if(item.status==='created-annotation-conflict'){receipt.created++;receipt.conflicts++;if(receipt.issues.length<100)receipt.issues.push(item);}
          else if(item.status==='downloaded')receipt.downloaded++;
          else if(item.status==='unchanged')receipt.unchanged++;
          else if(item.status!=='upload-pending'){receipt.conflicts++;if(receipt.issues.length<100)receipt.issues.push(item);}
        }
        for(const upload of batch.uploads as SyncUpload[]){
          if(!data.items.some(item=>item.id===upload.id&&item.notes===upload.expected))throw new Error('invalid-upload-binding');
          try{
            await cloud('',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({...upload,workspace:c.workspace})});receipt.uploaded++;
          }catch{receipt.conflicts++;if(receipt.issues.length<100)receipt.issues.push({id:upload.id,status:'cloud-write-unconfirmed'});}
        }
      }
      if(data.next===null){receipt.complete=consistent&&total!==null&&receipt.scanned===total;break;}
      if(typeof data.next!=='string'||(cursor!==null&&data.next<=cursor))throw new Error('invalid-cursor');
      cursor=data.next;
    }
    const graph=await readGraph(c);
    if(attempt===generation)emit({graph,receipt:{...receipt,at:new Date().toISOString()},error:receipt.complete?'':'未能確認已掃描完整收藏庫，唔會以缺少嘅資料作為刪除指令。'});
  }catch(error){if(attempt===generation)emit({receipt:{...receipt,at:new Date().toISOString()},error:errorText(error)});}
  finally{if(attempt===generation)emit({busy:false});}
}
export async function tickNative(){
  init();
  if(!state.connection||state.busy||!await canAuto())return;
  if(!state.info){if(!await reconnectNative())return;}
  if(state.connection?.auto&&state.info?.syncAllowed)await syncNative();
}

// The native view uses the same paired origin and owner workspace as the existing
// sync bridge. Every fresh view session must first verify the signed-in identity.
let nativeIdentityCheck:{token:string;workspace:string;at:number}|null=null;
export async function nativeViewStatus():Promise<NativeViewStatus>{
  init();const c=state.connection;
  if(!c||!state.info)throw new Error('native-connection-required');
  if(!nativeIdentityCheck||nativeIdentityCheck.token!==c.token||nativeIdentityCheck.workspace!==c.workspace||Date.now()-nativeIdentityCheck.at>10000){
    if(await identity()!==c.workspace){nativeIdentityCheck=null;throw new Error('cloud-403');}
    nativeIdentityCheck={token:c.token,workspace:c.workspace,at:Date.now()};
  }
  if(state.connection?.token!==c.token||state.connection.workspace!==c.workspace||!state.info)throw new Error('native-connection-changed');
  try{return await local('/native-view/status','GET',undefined,c);}
  catch(error){if(error instanceof Error&&error.message==='bridge-404')return {available:false,active:false};throw error;}
}
export async function nativeViewFrame(after:number):Promise<NativeFrame>{
  const c=state.connection;if(!c||!state.info)throw new Error('native-connection-required');
  const value=await local('/native-view/frame?after='+encodeURIComponent(String(after)),'GET',undefined,c);
  if(!value||!/^[-_a-zA-Z0-9]{24}$/.test(value.lease)||!Number.isSafeInteger(value.frame)||value.frame<1||!Number.isSafeInteger(value.width)||value.width<1||value.width>1440||!Number.isSafeInteger(value.height)||value.height<1||value.height>1000||typeof value.image!=='string'||!/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(value.image)||value.image.length>1500000)throw new Error('invalid-native-frame');
  if(value.controls!==undefined&&(!Array.isArray(value.controls)||value.controls.length>48||value.controls.some((c:{id:string;label:string;kind:string;value:string;options?:unknown[]})=>!c||!/^[A-Za-z0-9_-]{16}$/.test(c.id)||typeof c.label!=='string'||c.label.length>100||!['text','range','checkbox','color','select'].includes(c.kind)||typeof c.value!=='string'||c.value.length>512||c.options!==undefined&&(!Array.isArray(c.options)||c.options.length>40))))throw new Error('invalid-native-controls');
  return value;
}
export async function nativeViewStream(after:number,signal:AbortSignal,onFrame:(packet:NativeBinaryFrame)=>void){
  const c=state.connection;if(!c||!state.info)throw Error('native-connection-required');
  const options:RequestInit & {targetAddressSpace?:string}={
    method:'GET',headers:{Authorization:'Bearer '+c.token,'X-BP-Workspace':c.workspace},
    mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',signal,targetAddressSpace:'loopback'
  };
  const res=await fetch(BASE+'/native-view/stream?after='+encodeURIComponent(String(after)),options);
  if(!res.ok||!res.body||res.headers.get('content-type')?.split(';')[0]!=='application/x-bp-frame-stream')throw Error('native-stream-unavailable');
  const reader=res.body.getReader(),parser=new NativeFrameParser();
  try{
    while(!signal.aborted){
      const next=await reader.read();
      if(next.done)break;
      if(state.connection?.token!==c.token||state.connection.workspace!==c.workspace||!state.info)throw Error('native-connection-changed');
      parser.push(next.value,onFrame);
    }
  }finally{try{await reader.cancel();}catch{/* already closed */}reader.releaseLock();}
}
export async function nativeViewH264Stream(after:number,signal:AbortSignal,onFrame:(packet:H264Packet,frame:NativeFrame,decode:boolean)=>Promise<void>){
  const c=state.connection;if(!c||!state.info)throw Error('native-connection-required');
  if(await identity()!==c.workspace)throw Error('cloud-403');
  if(signal.aborted||state.connection?.token!==c.token||state.connection.workspace!==c.workspace||!state.info)throw Error('native-connection-changed');
  const options:RequestInit&{targetAddressSpace?:string}={method:'GET',headers:{Authorization:'Bearer '+c.token,'X-BP-Workspace':c.workspace},mode:'cors',credentials:'omit',cache:'no-store',redirect:'error',signal,targetAddressSpace:'loopback'};
  const res=await fetch(BASE+'/native-view/h264?after='+encodeURIComponent(String(after)),options);
  if(!res.ok||!res.body||res.headers.get('content-type')?.split(';')[0]!=='application/x-bp-h264-stream')throw Error('native-h264-unavailable');
  const reader=res.body.getReader(),parser=new H264PacketParser();
  let sequence=0,timestamp=-1;
  try{
    while(!signal.aborted){
      const next=await reader.read();if(next.done)break;
      if(state.connection?.token!==c.token||state.connection.workspace!==c.workspace||!state.info)throw Error('native-connection-changed');
      const packets:H264Packet[]=[];
      parser.push(next.value,p=>packets.push(p));
      // Validate the entire batch, including any obsolete decode prefix.
      // Selection events and lease checks still visit every packet below.
      const frames=packets.map(packet=>{
        const header=packet.header;
        if(header.sequence<=sequence||header.timestampUs<=timestamp)throw Error('native-video-frame-order');
        const frame=parseNativeFrameMetadata(header.native,true);
        if(frame.scope!=='window'||frame.width!==header.width||frame.height!==header.height||frame.capturedAt!==header.capturedAt)throw Error('native-video-frame-mismatch');
        header.native=frame;sequence=header.sequence;timestamp=header.timestampUs;
        return frame;
      });
      const start=latestH264GopStart(packets);
      for(let index=0;index<packets.length;index++){
        if(signal.aborted)break;
        if(state.connection?.token!==c.token||state.connection.workspace!==c.workspace||!state.info)throw Error('native-connection-changed');
        await onFrame(packets[index],frames[index],index>=start);
      }
    }
  }finally{try{await reader.cancel();}catch{/* closed */}reader.releaseLock();}
}
export async function nativeViewEvents(after:number):Promise<{lease:string|null;selections:NativeSelection[];cursor:number;active:boolean}>{
  const c=state.connection;if(!c||!state.info)throw new Error('native-connection-required');
  const value=await local('/native-view/events?after='+encodeURIComponent(String(after)),'GET',undefined,c);
  if(!value||!(value.lease===null||/^[-_a-zA-Z0-9]{24}$/.test(value.lease))||typeof value.active!=='boolean'||!Number.isSafeInteger(value.cursor)||value.cursor<0||!Array.isArray(value.selections)||value.selections.length>50||
    value.selections.some((e:NativeSelection)=>!Number.isSafeInteger(e.seq)||e.seq<1||e.seq>value.cursor||!(e.outsideScope===true||typeof e.nodeId==='string'&&e.nodeId.length<=1024)))throw new Error('invalid-native-selection');
  return value;
}
export async function nativeViewInput(pointer:NativePointer){
  const c=state.connection;if(!c||!state.info)throw new Error('native-connection-required');
  return local('/native-view/input','POST',pointer,c);
}
export async function nativeViewSetControl(control:{lease:string;frame:number;id:string;value:string}){
  const c=state.connection;if(!c||!state.info)throw new Error('native-connection-required');
  return local('/native-view/control','POST',control,c);
}
export async function nativeViewStop(){
  const c=state.connection;if(c&&state.info)await local('/native-view/stop','POST',undefined,c);
}
