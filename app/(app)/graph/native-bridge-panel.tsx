'use client';
import { useEffect, useState, useSyncExternalStore } from 'react';
import { detectNative, pairNative, reconnectNative, disconnectNative, setNativeAuto, syncNative, subscribeNative, nativeSnapshot, nativeServerSnapshot, tickNative } from '../../../lib/obsidian-bridge-browser';
export function NativeSyncRunner(){
  useEffect(()=>{
    void tickNative();
    const timer=window.setInterval(()=>{if(document.visibilityState==='visible')void tickNative();},120000);
    return()=>window.clearInterval(timer);
  },[]);
  return null;
}
export function useNativeBridge(){return useSyncExternalStore(subscribeNative,nativeSnapshot,nativeServerSnapshot);}
export function NativeBridgePanel(){
  const native=useNativeBridge();
  const [detecting,setDetecting]=useState(false);
  const [detected,setDetected]=useState<boolean|null>(null);
  const [code,setCode]=useState('');
  async function detect(){
    setDetecting(true);
    try{if(native.connection&&await reconnectNative(true)){setDetected(true);return;}setDetected(await detectNative());}
    finally{setDetecting(false);}
  }
  const active=native.info;
  return <section className="pilot-section obsidian-native-panel">
    <h2>Obsidian 本機連接與同步</h2>
    <p>使用已安裝嘅 Bookmark Pilot Bridge 自動偵測已註冊 Vault。一次配對後可重用連接；只會同步你選定 Vault 嘅 Social Intelligence 範圍。</p>
    {active?<><p><strong>已連接：{active.activeVault}</strong> · {active.syncAllowed?'雙向同步已授權':'唯讀模式'}</p>
      <div className="obsidian-buttons"><button className="pilot-button pilot-button-primary" disabled={native.busy||!active.syncAllowed} onClick={()=>void syncNative()}>{native.busy?'同步中…':'同步全部已儲存 X Bookmarks'}</button>
        <label><input type="checkbox" checked={!!native.connection?.auto} disabled={!active.syncAllowed||native.busy} onChange={e=>{setNativeAuto(e.target.checked);if(e.target.checked)void syncNative();}}/> 網站開啟時每兩分鐘自動同步</label>
        <button className="pilot-button" disabled={native.busy} onClick={()=>void disconnectNative()}>中斷本機連接</button>
      </div>
      {!active.syncAllowed&&<p>如需雙向同步，請在 Obsidian Bridge 設定啟用 Enable two-way synchronization，再重新整理連接。</p>}
      <details><summary>已偵測 Vault（{active.vaults.length}）</summary>
        {active.vaults.map(v=><p key={v.id}>{v.name} {v.active?'（目前已連接）':<a href={'obsidian://open?vault='+encodeURIComponent(v.id)}>在 Obsidian 開啟</a>}</p>)}
        <p>切換 Vault 前先中斷目前連接，喺另一個 Vault 啟用 Bridge，再配對。唔會自行寫入另一個 Vault。</p>
      </details>
      <button className="pilot-button" disabled={native.busy} onClick={()=>void reconnectNative(true)}>重新讀取 Graph</button>
    </>:<>
      <div className="obsidian-buttons"><button className="pilot-button pilot-button-primary" disabled={detecting||native.busy} onClick={()=>void detect()}>{detecting?'偵測中…':native.connection?'重新連接已配對 Vault':'偵測 Obsidian Bridge'}</button></div>
      {detected===true&&<form onSubmit={async e=>{e.preventDefault();if(await pairNative(code)){setCode('');}}}>
        <label>配對碼 <input type="password" autoComplete="off" value={code} onChange={e=>setCode(e.target.value)} placeholder="Obsidian Bridge 顯示嘅一次性配對碼"/></label>
        <button className="pilot-button" disabled={native.busy||code.trim().length!==32}>配對現有 Vault</button>
      </form>}
      {detected===false&&<p role="status">未偵測到正在運行嘅 Bridge。唔代表 Obsidian 未安裝；請先啟動或安裝本機 Bridge。</p>}
      <details><summary>未有 Obsidian 或第一次設定？</summary>
        <p>先由 <a href="https://obsidian.md/download" target="_blank" rel="noreferrer">Obsidian 官方網站下載</a>。開啟已有 Vault；未有 Vault 可在 Obsidian 建立一個。</p>
        <p>在 Bookmark Pilot 原始碼根目錄執行 <code>node integrations/obsidian-bookmark-pilot/setup.cjs list</code>，安裝程式會列出已註冊 Vault，包括 vault2 等其他名稱。選定 Vault 後，按 README 指示安裝 Bridge，然後在 Obsidian Community plugins 啟用。</p>
        <p>在 Bridge 設定填寫你自己 Bookmark Pilot 網站 origin，按 Start / pair，再回到此頁輸入配對碼。瀏覽器可能要求一次本機網絡權限。</p>
      </details>
    </>}
    {native.error&&<p className="pilot-notice" role="status">{native.error}</p>}
    {native.receipt&&<div className="pilot-notice" role="status">
      <p>{native.receipt.complete?'完整庫掃描':'部分掃描'}：{native.receipt.scanned} 條網站紀錄，{native.receipt.eligible} 篇可同步 X Posts。</p>
      <p>新增 {native.receipt.created} · 網站 → Obsidian 註釋 {native.receipt.downloaded} · Obsidian → 網站註釋 {native.receipt.uploaded} · 已一致 {native.receipt.unchanged} · 待處理 {native.receipt.conflicts} · 非 X／未驗證 {native.receipt.skipped}</p>
      {!!native.receipt.issues.length&&<details><summary>查看需人工處理嘅紀錄（最多顯示 100 項）</summary>{native.receipt.issues.map((i,n)=><p key={i.id+'-'+n}>{i.id}：{i.status}</p>)}</details>}
    </div>}
  </section>;
}
