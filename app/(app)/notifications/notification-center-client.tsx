'use client';

import { useId, useRef, useState } from 'react';

type Rules = {
  push_enabled: boolean; email_enabled: boolean; email_address?: string | null;
  daily_digest: boolean; weekly_review: boolean; high_relevance_only: boolean;
  resurfacing_enabled: boolean; quiet_start: string; quiet_end: string;
};
function b64ToUint8(value: string) {
  const padding = '='.repeat((4 - value.length % 4) % 4);
  const raw = atob((value + padding).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map(char => char.charCodeAt(0)));
}

export function NotificationCenterClient({ initialRules, vapidPublicKey, emailConfigured }: {
  initialRules: Rules; vapidPublicKey: string; emailConfigured: boolean;
}) {
  const [rules, setRules] = useState(initialRules);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const [unsaved, setUnsaved] = useState(false);
  const inFlight = useRef(false);
  const emailInput = useRef<HTMLInputElement>(null);
  const savedRules = useRef(initialRules);
  const id = useId();

  function begin() {
    if (inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    return true;
  }
  function finish() { inFlight.current = false; setBusy(false); }
  async function persist(next: Rules) {
    const response = await fetch('/api/notifications/rules', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(next),
    });
    if (!response.ok) throw new Error(String(response.status));
    savedRules.current = next;
    setUnsaved(false);
  }
  async function save(next = rules) {
    if (!begin()) return;
    setRules(next);
    setUnsaved(true);
    setStatus('正在儲存…');
    try {
      await persist(next);
      setStatus('已儲存通知設定。');
    } catch {
      setStatus('未能儲存。你的修改仍保留在這頁，可以重試。');
    } finally { finish(); }
  }
  async function sendTestEmail() {
    if (unsaved || rules.email_address !== savedRules.current.email_address) {
      setStatus('請先儲存電郵地址及設定，再寄出測試郵件。');
      return;
    }
    if (!begin()) return;
    setStatus('正在寄出測試郵件…');
    try {
      const response = await fetch('/api/notifications/test', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || data.status || String(response.status));
      setStatus('測試郵件已寄出。');
    } catch (error) {
      setStatus('未能寄出測試郵件：' + (error instanceof Error ? error.message : '請重試'));
    } finally { finish(); }
  }
  async function enablePush() {
    if (!vapidPublicKey || !('Notification' in window) || !('serviceWorker' in navigator) || !('PushManager' in window)) {
      setStatus('這個瀏覽器或目前設定不支援推送通知。');
      return;
    }
    if (!begin()) return;
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') { setStatus('尚未取得通知權限，可在瀏覽器設定更改。'); return; }
      const registration = await navigator.serviceWorker.register('/sw.js');
      const existing = await registration.pushManager.getSubscription();
      const subscription = existing || await registration.pushManager.subscribe({
        userVisibleOnly: true, applicationServerKey: b64ToUint8(vapidPublicKey),
      });
      const response = await fetch('/api/notifications/subscription', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(subscription.toJSON()),
      });
      if (!response.ok) throw new Error('未能儲存推送訂閱。');
      const next = { ...rules, push_enabled: true };
      await persist(next);
      setRules(next);
      setStatus('已啟用推送通知。');
    } catch {
      setStatus('未能完成推送設定，請重試。');
    } finally { finish(); }
  }
  function draft(next: Rules) { setRules(next); setUnsaved(true); }

  return <section className="notification-rules-card" aria-busy={busy} aria-label="通知設定">
    <div className="notification-rule-grid">
      <label><input type="checkbox" disabled={busy} checked={rules.daily_digest}
        onChange={e => save({ ...rules, daily_digest: e.target.checked })} />每日摘要</label>
      <label><input type="checkbox" disabled={busy} checked={rules.weekly_review}
        onChange={e => save({ ...rules, weekly_review: e.target.checked })} />每週回顧</label>
      <label><input type="checkbox" disabled={busy} checked={rules.high_relevance_only}
        onChange={e => save({ ...rules, high_relevance_only: e.target.checked })} />只推送高度相關內容</label>
      <label><input type="checkbox" disabled={busy} checked={rules.resurfacing_enabled}
        onChange={e => save({ ...rules, resurfacing_enabled: e.target.checked })} />重溫提醒</label>
    </div>
    <div className="notification-channel-row">
      <button type="button" disabled={busy} onClick={enablePush}>{rules.push_enabled ? '更新推送設定' : '啟用推送通知'}</button>
      <div className="email-rule">
        <label htmlFor={id + '-email'}>摘要電郵</label>
        <input id={id + '-email'} ref={emailInput} type="email" autoComplete="email" placeholder="you@example.com"
          disabled={busy} value={rules.email_address || ''}
          onChange={e => draft({ ...rules, email_address: e.target.value })} />
        <button type="button" disabled={busy || !emailConfigured || !rules.email_address}
          onClick={() => { if (emailInput.current?.reportValidity()) void save({ ...rules, email_enabled: true }); }}>
          {emailConfigured ? (rules.email_enabled ? '儲存電郵設定' : '啟用電郵摘要') : '尚未設定郵件服務'}
        </button>
        <button type="button" disabled={busy || !emailConfigured || !rules.email_address} onClick={sendTestEmail}>寄出測試郵件</button>
      </div>
    </div>
    <div className="quiet-row">
      <label htmlFor={id + '-start'}>勿擾開始</label>
      <input id={id + '-start'} type="time" disabled={busy} value={rules.quiet_start}
        onChange={e => draft({ ...rules, quiet_start: e.target.value })} />
      <label htmlFor={id + '-end'}>勿擾結束</label>
      <input id={id + '-end'} type="time" disabled={busy} value={rules.quiet_end}
        onChange={e => draft({ ...rules, quiet_end: e.target.value })} />
      <button type="button" disabled={busy} onClick={() => save()}>{busy ? '正在儲存…' : unsaved ? '儲存修改／重試' : '儲存設定'}</button>
    </div>
    {(status || unsaved) && <small className="settings-message" role="status">{status}{unsaved && !busy && ' 尚有未儲存的修改。'}</small>}
  </section>;
}
