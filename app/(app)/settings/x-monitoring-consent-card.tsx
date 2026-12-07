'use client';

import { useEffect,useState } from 'react';

type Monitoring={
  enabled:boolean;
  ownerApprovedAt:string|null;
  confirmedLimitUsd:number|null;
  intervalMinutes:number;
  dailyRequestCap:number;
  monthlyUsdCapIndependentlyVerified:boolean;
};

/** Financial consent is explicit; never auto-enable paid X requests. */
export function XMonitoringConsentCard() {
  const [current,setCurrent]=useState<Monitoring|null>(null);
  const [loading,setLoading]=useState(true);
  const [working,setWorking]=useState(false);
  const [confirmedLimit,setConfirmedLimit]=useState('5');
  const [unlimited,setUnlimited]=useState(true);
  const [confirmLimit,setConfirmLimit]=useState(false);
  const [confirmAutorecharge,setConfirmAutorecharge]=useState(false);
  const [confirmPaid,setConfirmPaid]=useState(false);
  const [message,setMessage]=useState('');

  async function refresh() {
    const result=await fetch('/api/x/monitoring',{cache:'no-store'});
    if(!result.ok)throw new Error('owner-session-unavailable');
    setCurrent(await result.json());
  }
  useEffect(()=>{
    let alive=true;
    fetch('/api/x/monitoring',{cache:'no-store'})
      .then(async r=>{if(!r.ok)throw new Error('offline');return r.json();})
      .then(d=>{if(alive)setCurrent(d);})
      .catch(()=>{if(alive)setMessage('請先登入原本的 Owner 帳戶，才能管理 X 收費監察。');})
      .finally(()=>{if(alive)setLoading(false);});
    return ()=>{alive=false;};
  },[]);

  async function change(enabled:boolean) {
    if(working)return;
    const cap=Number(confirmedLimit);
    if(enabled && (!confirmPaid||(!unlimited && (!confirmLimit||!confirmAutorecharge||
       !Number.isFinite(cap)||cap<1||cap>10)))) {
      setMessage('請先在 X Developer Console 設定 Spending Limit，關閉 Auto-recharge，再確認三項條件。');
      return;
    }
    const daily=enabled?576:2;
    if(enabled&&!window.confirm(
      unlimited
       ?'確認啟用 Unlimited Spending：兩個 X 帳戶會約每五分鐘自動讀取，X API 會按實際用量收費，而且本 App 不設美元金額上限。繼續？'
       :'確認已於 X Developer Console 設定支出上限。這會允許兩個 X 帳戶每約五分鐘輪詢；若達支出上限將會停止。繼續？')) {
      return;
    }
    setWorking(true);setMessage('');
    try {
      const result=await fetch('/api/x/monitoring',{
        method:'POST',credentials:'same-origin',cache:'no-store',
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({
          enabled,unlimitedSpending:enabled&&unlimited,
          confirmedLimitUsd:enabled&&!unlimited?cap:0,
          providerCapSetInConsole:enabled&&!unlimited&&confirmLimit,
          autoRechargeDisabledInConsole:enabled&&!unlimited&&confirmAutorecharge,
          ownerApprovesMeteredXReads:enabled&&confirmPaid,
          intervalMinutes:5,dailyRequestCap:daily,
        }),
      });
      if(!result.ok)throw new Error('settings-refused');
      await refresh();
      setMessage(enabled
        ?'已提交兩帳戶增量監察設定，約每五分鐘檢查；Unlimited Spending 不設美元上限，請留意實際 X API 收費。'
        :'已停用兩帳戶付費 X API 自動輪詢，原有 Bookmarks／OAuth 均保留。');
    }catch{
      setMessage('無法確認更改，請檢查原 Owner 登入狀態，唔好重複提交可能收費的設定。');
    }finally{setWorking(false);}
  }

  return <section className="source-card" aria-label="X Developer billing and two-account polling">
    <p className="micro-label">兩個 X 帳戶 · 自動監察</p>
    <h2>X API 收費保護與增量同步</h2>
    {loading?<p>正在核對現有設定…</p>:
      <p role="status"><b>{current?.enabled?'已獲 Owner 授權輪詢':'付費 X 輪詢目前關閉'}</b>
        {current?.enabled?' · 每日 API 請求上限 '+current.dailyRequestCap:''}</p>}
    <p>Bookmark Pilot 已連接兩個 X 帳戶。要繼續監察新 Save，你可以在
      {' '}<a href="https://console.x.com/" target="_blank" rel="noreferrer noopener">
        X Developer Console
      </a>{' '}管理 X API 收費。</p>
    <p>Unlimited Spending 不設 App 美元金額上限；X 仍按讀取內容收費。保留 API 節流、防重複輪詢同緊急停止。以下記錄 Owner 授權。</p>
    <label style={{display:"block",marginTop:12}}><input type="checkbox" checked={unlimited} onChange={e=>setUnlimited(e.target.checked)}/> Unlimited Spending（不設定 App 美元上限）</label>
    {!unlimited&&<><label htmlFor="x-limit-usd">X API 每 Billing Cycle Spending Limit（美元；最多 US$10）</label>
    <input id="x-limit-usd" type="number" min="1" max="10" step="1"
      value={confirmedLimit} onChange={e=>setConfirmedLimit(e.target.value)}
      style={{maxWidth:160,padding:9}}/>
    <label style={{display:'block',marginTop:14}}>
      <input type="checkbox" checked={confirmLimit}
        onChange={e=>setConfirmLimit(e.target.checked)}/>
      我已在 X Developer Console 將 Spending Limit 設為相同金額（適用整個相關開發者帳戶）
    </label>
    <label style={{display:'block',marginTop:8}}>
      <input type="checkbox" checked={confirmAutorecharge}
        onChange={e=>setConfirmAutorecharge(e.target.checked)}/>
      我已關閉自動充值（Auto-recharge）
    </label></>}
    <label style={{display:'block',marginTop:8}}>
      <input type="checkbox" checked={confirmPaid}
        onChange={e=>setConfirmPaid(e.target.checked)}/>
      我批准 Bookmark Pilot 使用該帳戶已有 X API Credits 作官方 Bookmarks 讀取
    </label>
    <p style={{marginTop:16}}>兩帳戶每約五分鐘自動監察；每日最多 576 次 API Request 係技術節流，唔係金額上限。</p>
    <button type="button" className="primary-action" disabled={working||loading||!current}
      onClick={()=>change(true)}>{working?'更新中…':'啟用兩帳戶自動監察'}</button>
    <button type="button" className="secondary-control" disabled={working||loading||!current}
      onClick={()=>change(false)}>立即停止付費 X 輪詢</button>
    {message&&<p role="status">{message}</p>}
  </section>;
}
