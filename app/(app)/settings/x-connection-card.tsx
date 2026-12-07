'use client';

import { useEffect, useRef, useState } from 'react';
import { ArrowUpRight, ShieldCheck, XLogo } from '@phosphor-icons/react';
import { clearCollectionOffline } from '../../../lib/collection-offline';

type Status = { configured: boolean; connected: boolean; username?: string; expiresAt?: number };
type XAccount = {id:string;username:string;enabled:boolean;lastSuccessAt:string|null;lastError:string|null};
type XAccounts = {accounts:XAccount[];accountLimit:number;monitoringEnabled:boolean;monitoringGate:string;intervalMinutes:number};
type XConnectionCardProps = { importEnabled: boolean; callbackUrl: string; initialMessage?: string };

export function XConnectionCard({ importEnabled, callbackUrl, initialMessage = '' }: XConnectionCardProps) {
  const [status, setStatus] = useState<Status | null>(null);
  const [linked, setLinked] = useState<XAccounts | null>(null);
  const [message, setMessage] = useState(initialMessage);
  const [preview, setPreview] = useState('');
  const [checking, setChecking] = useState(true);
  const [statusError, setStatusError] = useState(false);
  const [busy, setBusy] = useState('');
  const inFlight = useRef(false);

  async function refreshStatus() {
    setChecking(true);
    setStatusError(false);
    try {
      const response = await fetch('/api/x/status', { cache: 'no-store' });
      if (!response.ok) throw new Error(String(response.status));
      setStatus(await response.json());
      const inventory=await fetch('/api/x/accounts',{cache:'no-store'});
      if (inventory.ok) setLinked(await inventory.json());
    } catch {
      setStatusError(true);
    } finally {
      setChecking(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/x/status', { cache: 'no-store', signal: controller.signal })
      .then(response => {
        if (!response.ok) throw new Error(String(response.status));
        return response.json() as Promise<Status>;
      })
      .then(next => { if (!controller.signal.aborted) setStatus(next); })
      .then(async () => {
        const inventory=await fetch('/api/x/accounts',{cache:'no-store',signal:controller.signal});
        if(inventory.ok&&!controller.signal.aborted)setLinked(await inventory.json());
      })
      .catch(() => { if (!controller.signal.aborted) setStatusError(true); })
      .finally(() => { if (!controller.signal.aborted) setChecking(false); });
    return () => controller.abort();
  }, []);

  async function disconnect() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy('disconnect');
    setMessage('正在中斷連接…');
    try {
      const response = await fetch('/api/x/disconnect', { method: 'POST' });
      if (!response.ok) throw new Error(String(response.status));
      if (response.headers.get('x-bookmark-collection-cache-clear-required') === '1') {
        await clearCollectionOffline();
      }
      setStatus(current => current ? { ...current, connected: false } : current);
      setMessage('已中斷本機 X 工作階段。');
      setPreview('');
      await refreshStatus();
    } catch {
      setMessage('未能中斷連接，請重試。');
    } finally {
      inFlight.current = false;
      setBusy('');
    }
  }

  async function previewTen() {
    if (inFlight.current || !importEnabled || !status?.connected) return;
    if (!window.confirm('這會呼叫一次 X API，讀取最多 10 則收藏，可能產生 API 費用。繼續？')) return;
    inFlight.current = true;
    setBusy('preview');
    setPreview('正在讀取…');
    try {
      const response = await fetch('/api/x/bookmarks', { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || String(response.status));
      setPreview(`已讀取 ${data.count} 則；涵蓋範圍：${data.coverage}。`);
    } catch (error) {
      setPreview('讀取失敗：' + (error instanceof Error ? error.message : '請重試'));
    } finally {
      inFlight.current = false;
      setBusy('');
    }
  }

  const configured = !!status?.configured;
  const connected = !!status?.connected;

  return <div className="settings-layout">
    <article className="source-card">
      <div className="source-card-main">
        <div className="settings-logo" aria-hidden="true"><XLogo size={28} weight="bold" /></div>
        <div><p className="micro-label">主要來源</p><h2>X 帳戶</h2>
          <p>匯入自己的收藏，保留原帖連結及來源資料。</p></div>
      </div>
      <div className="permission-grid" aria-label="X 授權範圍">
        <span>bookmark.read</span><span>tweet.read</span><span>users.read</span><span>offline.access</span>
      </div>
      <div className="connection-row">
        <div className="connection-state" aria-live="polite">
          <span className={'connection-indicator' + (connected ? ' is-connected' : '')} aria-hidden="true" />
          <div><b>{checking ? '正在檢查連接…' : statusError ? '暫時無法確認 X 連接狀態'
            : connected ? (status?.username ? '已連接 @' + status.username : '已連接 X')
              : configured ? '可以授權連接 X 帳戶' : '尚未設定 OAuth 憑證'}</b>
            <small>{connected ? '擁有者工作階段已啟用。' : '成功授權後才可讀取收藏。'}</small></div>
        </div>
        <div className="connection-actions-v2">
          {statusError && <button type="button" className="secondary-control" disabled={checking || !!busy} onClick={refreshStatus}>重新檢查</button>}
          {!connected && configured && <a className="primary-action" href="/api/x/connect?next=/settings">連接 X <ArrowUpRight size={15} aria-hidden="true" /></a>}
          {!configured && !statusError && <button type="button" className="disabled-connect" disabled>連接 X</button>}
          {connected && configured && (!linked||linked.accounts.length<linked.accountLimit) &&
            <a className="primary-action" href="/api/x/connect?mode=additional&next=/settings">
              連接第二個 X 帳戶 <ArrowUpRight size={15} aria-hidden="true" />
            </a>}
          {connected && <button className="secondary-control" type="button" disabled={!!busy} onClick={disconnect}>{busy === 'disconnect' ? '正在中斷…' : '中斷連接'}</button>}
          {connected && importEnabled && <button className="primary-action" type="button" disabled={!!busy} onClick={previewTen}>{busy === 'preview' ? '正在讀取…' : '測試最新 10 則'}</button>}
        </div>
      </div>
      {linked && <div className="connection-feedback" aria-live="polite">
        <p><b>已登記 X 帳戶：{linked.accounts.length}／{linked.accountLimit}</b></p>
        {linked.accounts.map(account=><p key={account.id}>
          @{account.username} · {account.lastSuccessAt
            ? '上次同步 '+new Date(account.lastSuccessAt).toLocaleString('zh-HK')
            : '等待第一次驗證同步'}{account.lastError?' · 有待處理同步錯誤':''}
        </p>)}
        <p>{linked.monitoringEnabled
          ? '增量監察已獲授權；同步頻率約每 '+linked.intervalMinutes+' 分鐘（實際由 Cron 決定）。'
          : '自動 API 監察尚待成本及平台授權驗收：'+linked.monitoringGate}</p>
      </div>}
      {(message || preview) && <div className="connection-feedback" role="status">{message && <p>{message}</p>}{preview && <p>{preview}</p>}</div>}
    </article>
    <aside className="security-card">
      <span className="security-icon" aria-hidden="true"><ShieldCheck size={24} weight="fill" /></span>
      <p className="micro-label">OAuth 2.0</p><h2>憑證保存在伺服器</h2>
      <p>在 X Developer Console 使用以下回呼網址；權杖及密鑰不會放進瀏覽器程式。</p>
      <div className="callback-box"><span>OAuth 回呼網址</span><code>{callbackUrl}</code></div>
      {!importEnabled && <p className="import-lock-note">啟用手動 API 費用測試前，收藏讀取維持關閉。</p>}
    </aside>
  </div>;
}
