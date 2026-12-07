'use client';
import {useState,useRef} from 'react';
import {ShieldCheck,Copy} from '@phosphor-icons/react';
import type {CollectionRecord} from '../../../lib/collection-intelligence';

type Props={collection:CollectionRecord;revision:number;disabled:boolean;reload:()=>Promise<boolean>};
type Proof={proof:string;signature:string};
function parseProof(text:string,collectionId:string,revision:number):Proof{
 if(new TextEncoder().encode(text).length>8192)throw new Error('核實檔案太大。');
 const p=JSON.parse(text);
 if(!p||typeof p.proof!=='string'||p.proof.length>4096||typeof p.signature!=='string'||!(/^[A-Za-z0-9_-]{86}$/).test(p.signature))throw new Error('需要可信任 native verifier 簽署嘅 proof。');
 const value=JSON.parse(p.proof);
 if(value.collectionId!==collectionId||value.expectedRevision!==revision)throw new Error('核實檔案嘅 Collection 或版本不符，請重新取得 proof。');
 return {proof:p.proof,signature:p.signature};
}
export function CollectionPairing({collection,revision,disabled,reload}:Props){
 const verified=collection.nativeAgentBinding.status==='verified'&&!!collection.nativeAgentBinding.verifiedAt&&!!collection.nativeAgentBinding.workspaceId&&!!collection.nativeAgentBinding.agentId;
 const [proof,setProof]=useState<Proof|null>(null);
 const [working,setWorking]=useState(false);
 const [message,setMessage]=useState('');
 const [error,setError]=useState('');
 const [token,setToken]=useState('');
 const [tokenScope,setTokenScope]=useState('');
 const [copied,setCopied]=useState(false);
 const locked=useRef(false);
 async function act(action:'verify_binding'|'issue_worker'|'issue'|'revoke'){
  if(locked.current||disabled||!collection.connected||(action!=='verify_binding'&&!verified&&action!=='revoke'))return;
  if(action==='verify_binding'&&!proof)return;
  locked.current=true;setWorking(true);setError('');setMessage('');setToken('');setCopied(false);
  try{
   const payload=action==='verify_binding'?{action,...proof}:{action,collectionId:collection.id};
   const res=await fetch('/api/collections/token',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload)});
   const result:unknown=await res.json().catch(()=>null);
   if(!res.ok||!result||typeof result!=='object')throw new Error('操作未獲確認（HTTP '+res.status+'）。請核實擁有人登入、服務同可信任 verifier。');
   const r=result as Record<string,unknown>;
   if(action==='verify_binding'){
    if(r.verified!==true||r.collectionId!==collection.id||!Number.isSafeInteger(r.revision))throw new Error('伺服器未確認綁定。');
    setProof(null);setMessage(await reload()?'已核實原生綁定並重新載入。':'已收到核實回條，但未能重新載入，請重試載入。');
   }else if(action==='revoke'){
    if(typeof r.revoked!=='number'||r.revoked<0)throw new Error('未確認撤銷結果。');
    setMessage('已撤銷此 Collection 授權；worker 需要新授權先可以繼續。');
   }else{
    const scope=action==='issue_worker'?'collection_worker':'collection_read';
    const pattern=action==='issue_worker'?/^bp_collection_worker_[A-Za-z0-9_-]{43}$/:/^bp_collection_read_[A-Za-z0-9_-]{43}$/;
    if(r.scope!==scope||r.collectionId!==collection.id||r.workspaceId!==collection.nativeAgentBinding.workspaceId||r.agentId!==collection.nativeAgentBinding.agentId||typeof r.token!=='string'||!pattern.test(r.token)||r.expiresInHours!==24)throw new Error('授權回應與已核實綁定不符，未有顯示 token。');
    setToken(r.token);setTokenScope(scope);setMessage('已發出 24 小時限定授權。請立即配對至你控制嘅本機 Keychain；呢個頁面唔會儲存 token。');
   }
  }catch(e){setError(e instanceof Error?e.message:'操作未完成。');}
  finally{locked.current=false;setWorking(false);}
 }
 if(disabled||!collection.connected)return null;
 return <details className="collection-details">
  <summary>專屬 Agent 安全配對</summary>
  <div className="collection-form" aria-label="專屬 Agent 安全配對">
   <p><ShieldCheck size={16} aria-hidden="true"/> 原生 Agent 建立、伺服器綁定同 worker 授權係三個獨立步驟。只接受目前版本嘅可信任簽署證明。</p>
   {!verified?<><label className="collection-field"><span>已簽署 native binding proof JSON</span><input type="file" accept=".json,application/json" disabled={working} onChange={async e=>{
     setProof(null);setError('');const f=e.target.files?.[0];if(!f)return;
     try{if(f.size>8192)throw new Error('核實檔案太大。');setProof(parseProof(await f.text(),collection.id,revision));}catch(e){setError(e instanceof Error?e.message:'核實檔案無效。');}
    }}/></label><button type="button" className="pilot-button" disabled={!proof||working} onClick={()=>void act('verify_binding')}>核實專屬 Agent 綁定</button></>:<>
    <p>發出新授權會取代此 Collection 舊授權。只讀同草稿 worker 授權均限制為呢一個 Agent；唔會開放其他主題。</p>
    <div className="collection-actions"><button type="button" className="pilot-button" disabled={working} onClick={()=>void act('issue')}>發出只讀授權</button><button type="button" className="pilot-button pilot-button-primary" disabled={working} onClick={()=>void act('issue_worker')}>發出 Worker 授權</button><button type="button" className="pilot-button" disabled={working} onClick={()=>void act('revoke')}>撤銷授權</button></div>
   </>}
   {token&&<div className="pilot-notice"><p>{tokenScope==='collection_worker'?'Worker 草稿授權':'只讀授權'} · 24 小時</p><label className="collection-field"><span>一次性顯示嘅配對 token</span><input type="password" readOnly value={token} autoComplete="off" spellCheck={false}/></label><div className="collection-actions"><button type="button" className="pilot-button" onClick={async()=>{try{await navigator.clipboard.writeText(token);setCopied(true);}catch{setError('未能複製，請使用本機安全配對工具。');}}}><Copy size={15} aria-hidden="true"/>{copied?'已複製':'複製至剪貼簿'}</button><button type="button" className="pilot-button" onClick={()=>{setToken('');setCopied(false);}}>清除顯示</button></div><p>唔好將 token 貼入 AI 對話、共享文件或者公開位置。配對後請清除剪貼簿。</p></div>}
   {message&&<p role="status">{message}</p>}{error&&<p role="alert" className="pilot-notice is-error">{error}</p>}
  </div>
 </details>;
}
