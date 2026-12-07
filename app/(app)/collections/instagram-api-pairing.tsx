'use client';
import {useEffect,useState,useRef} from 'react';
import {LinkSimple,ArrowClockwise,ShieldCheck} from '@phosphor-icons/react';
type SourceStatus={paired:boolean;account?:string;expiresAt?:string;lastReceivedAt?:string|null;lastSavedRevision?:number|null};
export function InstagramApiPairing({disabled}:{disabled:boolean}){
 const [status,setStatus]=useState<SourceStatus|null>(null);
 const [username,setUsername]=useState('');
 const [fingerprint,setFingerprint]=useState('');
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const locked=useRef(false);
 async function refresh(){
  if(disabled)return;
  try{
   const res=await fetch('/api/collections/instagram',{credentials:'same-origin',cache:'no-store'});
   const data=await res.json();
   if(!res.ok||typeof data.paired!=='boolean')throw new Error('未能確認 Instagram connector 狀態。');
   setStatus(data);
  }catch{setStatus(null);setError('未能確認 Instagram connector 狀態。');}
 }
 useEffect(()=>{
  if(disabled)return;
  let active=true;
  fetch('/api/collections/instagram',{credentials:'same-origin',cache:'no-store'}).then(async r=>{
   const d=await r.json();
   if(!r.ok||typeof d.paired!=='boolean')throw new Error('unavailable');
   if(active)setStatus(d);
  }).catch(()=>{if(active)setError('未能確認 Instagram connector 狀態。');});
  return()=>{active=false;};
 },[disabled]);
 async function act(action:'pair'|'revoke'){
  if(disabled||locked.current)return;
  locked.current=true;setBusy(true);setError('');
  try{
   const res=await fetch('/api/collections/instagram',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(action==='pair'?{action,account:username.trim().toLowerCase(),fingerprint:fingerprint.trim().toLowerCase()}:{action})});
   const data=await res.json();
   if(!res.ok||(action==='pair'?data.paired!==true:data.revoked!==true))throw new Error('未確認操作成功（HTTP '+res.status+'）。');
   setFingerprint('');await refresh();
  }catch(e){setError(e instanceof Error?e.message:'操作未確認。');}
  finally{locked.current=false;setBusy(false);}
 }
 if(disabled)return null;
 return <section className="collection-form" aria-label="Instagram API 連接">
  <div className="pilot-section-heading"><div><h3>直接連接 Instagram API</h3><p>Instagrapi · 本機唯讀 connector · 非官方 Instagram API</p></div>
   <button type="button" className="pilot-button" disabled={busy} onClick={()=>void refresh()}><ArrowClockwise size={15}/>檢查連接</button></div>
  <p className="pilot-notice" role="status"><strong>{!status?'連接未核實':status.paired?(status.lastReceivedAt?'已收到 API 同步資料':'已配對 · 等待首次 API 同步'):'尚未配對'}</strong>{status?.account?' · @'+status.account:''}{status?.lastReceivedAt?' · 最近收到資料：'+new Date(status.lastReceivedAt).toLocaleString():''}</p>
  <p>一次喺你嘅 Mac 登入 Instagram，登入 session 保留喺本機 Keychain。網站只接收專屬配對指紋，唔會要求 Instagram 密碼。配對後本機 connector 可以定期讀取收藏，遇到登入驗證或平台限制會暫停。</p>
  {!status?.paired&&<>
   <p>先開啟 Mac 嘅 Connect Instagram.command，完成本機登入，再將程式提供嘅配對指紋貼入以下欄位。呢個唔係登入密碼或者 bearer token。</p>
   <label className="collection-field"><span>連接 Instagram 帳戶 username</span><input autoComplete="off" value={username} disabled={busy} onChange={e=>setUsername(e.target.value)}/></label>
   <label className="collection-field"><span>本機配對指紋</span><input spellCheck={false} autoComplete="off" value={fingerprint} disabled={busy} onChange={e=>setFingerprint(e.target.value)}/></label>
   <button type="button" className="pilot-button pilot-button-primary" disabled={busy||!(/^[a-z0-9_.]{1,30}$/).test(username.trim().toLowerCase())||!(/^[a-f0-9]{64}$/i).test(fingerprint.trim())} onClick={()=>void act('pair')}><LinkSimple size={16}/>配對 Instagram Connector</button>
  </>}
  {status?.paired&&<button type="button" className="pilot-button" disabled={busy} onClick={()=>void act('revoke')}><ShieldCheck size={15}/>撤銷 Instagram Connector 授權</button>}
  {error&&<p role="alert" className="pilot-notice is-error">{error}</p>}
 </section>;
}
