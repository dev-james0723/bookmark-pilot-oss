'use client';
import Link from 'next/link';
import {useRef,useState} from 'react';
import {InstagramLogo,ArrowUpRight,UploadSimple} from '@phosphor-icons/react';
import {InstagramApiPairing} from './instagram-api-pairing';
import type {CollectionSnapshot} from '../../../lib/collection-intelligence';
import {readInstagramFiles,type InstagramPreview} from '../../../lib/instagram-saved-import';

type Props={snapshot:CollectionSnapshot;disabled:boolean;importBatch:(data:Record<string,unknown>)=>Promise<boolean>};
export function InstagramSavedPanel({snapshot,disabled,importBatch}:Props){
 const [account,setAccount]=useState('');
 const [files,setFiles]=useState<File[]>([]);
 const [preview,setPreview]=useState<InstagramPreview|null>(null);
 const [progress,setProgress]=useState(0);
 const [working,setWorking]=useState(false);
 const [error,setError]=useState('');
 const [done,setDone]=useState(false);
 const inFlight=useRef(false);
 const collections=snapshot.collections.filter(c=>c.platform==='instagram');
 const ids=new Set(collections.map(c=>c.id));
 const count=new Set(snapshot.memberships.filter(m=>m.active&&ids.has(m.collectionId)).map(m=>m.itemId)).size;
 async function inspect(){
  if(inFlight.current||disabled)return;
  inFlight.current=true;setWorking(true);setError('');setPreview(null);setDone(false);setProgress(0);
  try{setPreview(await readInstagramFiles(files,account));}catch(e){setError(e instanceof Error?e.message:'未能讀取匯出檔。');}
  finally{inFlight.current=false;setWorking(false);}
 }
 async function commit(){
  if(!preview||inFlight.current||disabled)return;
  inFlight.current=true;setWorking(true);setError('');
  try{
   for(let i=progress;i<preview.batches.length;i++){
    const data=preview.batches[i];
    if(!await importBatch(data as unknown as Record<string,unknown>)){setError('匯入暫停。已完成嘅批次保留；請重新載入後繼續。');return;}
    setProgress(i+1);
   }
   setDone(true);setFiles([]);setPreview(null);
  }finally{inFlight.current=false;setWorking(false);}
 }
 return <section className="pilot-section instagram-saved-panel" aria-labelledby="instagram-saved-title">
  <div className="pilot-section-heading">
   <div><div className="collection-tags"><InstagramLogo size={22} aria-hidden="true"/><span className="micro-label">Instagram · Saved</span></div>
    <h2 id="instagram-saved-title">Instagram 收藏整合</h2>
    <p>保留 Instagram 原始 Collections、收藏連結同可取得嘅來源文字。</p></div>
   <a className="pilot-button" href="https://www.instagram.com/" target="_blank" rel="noopener noreferrer">開啟 Instagram <ArrowUpRight size={14} aria-hidden="true"/></a>
  </div>
  <div className="collection-metrics" aria-label="Instagram 實際已匯入資料">
   <div><strong>{collections.length}</strong><span>已記錄 Collections</span></div>
   <div><strong>{count}</strong><span>不重複收藏</span></div>
   <div><strong>{collections.filter(c=>c.nativeAgentBinding.status==='verified').length}</strong><span>已驗證 AC Agents</span></div>
  </div>
  <p className="pilot-notice"><strong>{collections.length?'已有匯入資料 · 完整度未驗證':'尚未匯入 Instagram'}</strong>。API 同步狀態見下方；已儲存資料並唔代表完整收藏清單。</p>
  {collections.length>0&&<div className="collection-list">{collections.map(c=><article className="collection-list-row" key={c.id}><InstagramLogo size={20} aria-hidden="true"/><div className="collection-list-main"><h3><Link href={'/collections/'+encodeURIComponent(c.id)}>{c.name}</Link></h3><p className="collection-small">{c.nativeAgentBinding.status==='verified'?'AC 已驗證':c.connected?'等待 Agent 綁定':'未要求接通 Agent'} · {snapshot.memberships.filter(m=>m.active&&m.collectionId===c.id).length} 篇</p></div></article>)}</div>}
  <InstagramApiPairing disabled={disabled}/>
  {!disabled&&<details className="collection-details"><summary>備份匯入（可選）</summary><div className="collection-form">
   <h3>備份匯入 Instagram Saved</h3>
   <p>從 Meta Accounts Center 選擇 Instagram → 匯出資料 → Saved（JSON 格式）；下載 ZIP 後直接選取，或者選擇 Bookmark Pilot 本機擷取 JSON。檔案先喺瀏覽器解析，確認前不會上傳。沒有穩定分類 ID 嘅匯出紀錄會放入待確認分類。</p>
   <a className="pilot-button" href="https://accountscenter.instagram.com/info_and_permissions/" target="_blank" rel="noopener noreferrer">前往 Meta Accounts Center <ArrowUpRight size={14} aria-hidden="true"/></a>
   <label className="collection-field"><span>Instagram username</span><input autoComplete="off" value={account} disabled={working} onChange={e=>{setAccount(e.target.value);setPreview(null);setDone(false);setProgress(0);}} placeholder="your_username"/></label>
   <label className="collection-field"><span>選擇 Saved ZIP 或 JSON（總共最多 100 MB）</span><input type="file" multiple accept=".zip,.json,application/zip,application/json" disabled={working} onChange={e=>{setFiles(Array.from(e.target.files||[]));setPreview(null);setDone(false);setProgress(0);setError('');}}/></label>
   <button type="button" className="pilot-button" disabled={working||!files.length||!account.trim()} onClick={()=>void inspect()}><UploadSimple size={16} aria-hidden="true"/>{working&&!preview?'處理中…':'預覽 Instagram 匯入'}</button>
   {preview&&<div className="pilot-notice" role="status"><strong>待匯入：{preview.collections} 個 Collections、{preview.items} 篇收藏、{preview.memberships} 個分類關係</strong><p>{preview.unassigned} 篇原始分類待確認 · {preview.skipped} 筆未識別 · {progress}/{preview.batches.length} 批已完成</p><p>確認後，只有整理好嘅收藏資料會透過已登入嘅 Bookmark Pilot 帳戶儲存；唔會上傳原始 ZIP。</p><button type="button" className="pilot-button pilot-button-primary" disabled={working} onClick={()=>void commit()}>{working?'匯入中…':progress?'繼續匯入 Instagram':'確認匯入 Instagram'}</button></div>}
   {done&&<p className="pilot-notice" role="status">Instagram 資料匯入完成；即時同步同 AC Agent 綁定仍須另外核實。</p>}
   {error&&<p className="pilot-notice is-error" role="alert">{error}</p>}
  </div></details>}
 </section>;
}
