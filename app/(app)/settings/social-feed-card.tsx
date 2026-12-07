'use client';

import { useState } from 'react';
import { ShieldCheck, CopySimple } from '@phosphor-icons/react';

/** One-time owner authorization for the existing Mac Social Intelligence Worker. */
export function SocialIntelligenceFeedCard() {
  const [token,setToken]=useState('');
  const [status,setStatus]=useState('');
  const [pending,setPending]=useState(false);

  async function issue(scope:'read_wake'|'share_execute'|'context_read') {
    if(pending)return;
    const notices = {
      share_execute:'授權此 iPhone 提交執行要求，包括整合工具、建立技能及分派代理。繼續？',
      context_read:'授權 Mac 讀取所有已儲存收藏的私人文字及連結，包括非專業內容。繼續？',
      read_wake:'只建立一次性 Social Intelligence 專用憑證，可讀取已過濾的專業收藏；喚醒 X 同步仍會受現有每日 API 費用與權限關卡限制。繼續？',
    };
    if(!window.confirm(notices[scope]))
      return;
    setPending(true);setToken('');setStatus('');
    try {
      const result=await fetch('/api/social-feed/issue',{
        method:'POST',headers:{'Content-Type':'application/json'},
        body:JSON.stringify({scope}),
        credentials:'same-origin',cache:'no-store',
      });
      const body=await result.json();
      if(!result.ok || typeof body.token!=='string')
        throw new Error('Bookmark Pilot 無法授權獨立 Feed。');
      setToken(body.token);
      setStatus(scope==='share_execute'?'已建立 iPhone Share 執行憑證，請直接輸入 Share Extension。':'已建立 Mac 憑證，請存入對應的 Keychain 項目。');
    }catch{
      setStatus('授權失敗，請先確認已登入原本的 Owner X 帳戶及後台設定。');
    }finally{setPending(false);}
  }

  async function revokeAll() {
    if(pending)return;
    if(!window.confirm('呢個操作會撤銷全部 Mac Feed、私人收藏及 iPhone Share 執行憑證。所有接收器會失去授權，但 X 帳戶、Bookmarks、Obsidian Notes 同 AC 任務不受影響。確定重置嗎？'))
      return;
    setPending(true);
    try {
      const response=await fetch('/api/social-feed/revoke',{
        method:'POST',credentials:'same-origin',cache:'no-store',
      });
      if(!response.ok)throw new Error('revoke-failed');
      const result=await response.json();
      setToken('');
      setStatus('已撤銷 '+String(Number(result.revoked)||0)+' 個 Feed 授權。可以重新建立一次性 Token。');
    }catch{
      setStatus('未能核實撤銷結果，請重新檢查帳戶登入，不要盲目重複。');
    }finally{setPending(false);}
  }

  async function copy() {
    if(!token)return;
    try {
      await navigator.clipboard.writeText(token);
      setStatus('已複製。請存入已授權裝置的相應安全設定，勿貼入 AI 聊天。');
    }catch{setStatus('無法寫入剪貼簿，請使用本機安全密碼管理器。');}
  }

  return <section className="source-card" aria-label="Social Intelligence direct feed">
    <div className="source-card-main">
      <div className="settings-logo" aria-hidden="true"><ShieldCheck size={28}/></div>
      <div><p className="micro-label">Social Intelligence</p>
        <h2>將兩個 X 帳戶連到 Obsidian／AC</h2>
        <p>由 Bookmark Pilot 作為唯一 X OAuth 來源；M3 Max 只取得可撤銷的最小權限 Feed Token，不會接觸 X App Secret。</p>
      </div>
    </div>
    <p>兩帳戶 OAuth 批准後，需另行確認 X API 收費限制及同步頻率。未批准前不會開始付費輪詢。</p>
    <button className="primary-action" type="button" disabled={pending} onClick={()=>issue('read_wake')}>
      {pending?'正在處理…':'建立一次性 Mac Feed 授權'}
    </button>
    <button className="secondary-control" type="button" disabled={pending} onClick={()=>issue('share_execute')}>授權 iPhone Share 執行</button>
    <button className="secondary-control" type="button" disabled={pending} onClick={()=>issue('context_read')}>授權 Mac 讀取所有私人收藏</button>
    <button className="secondary-control" type="button" disabled={pending} onClick={revokeAll}>
      撤銷全部 Mac 及 iPhone Share 授權
    </button>
    {token && <div className="connection-feedback">
      <p>只會顯示一次，請不要截圖或貼入聊天。</p>
      <input type="password" readOnly value={token} aria-label="One-time Social Intelligence feed token"
             style={{width:'100%',padding:'12px'}}/>
      <button className="secondary-control" type="button" onClick={copy}>
        <CopySimple size={16}/> 複製到本機密碼管理器
      </button>
    </div>}
    {status && <p role="status">{status}</p>}
  </section>;
}
