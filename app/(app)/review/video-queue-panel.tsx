'use client';

import { useRef, useState } from 'react';
import type { VideoQueueStats } from '../../../lib/store';

export function VideoQueuePanel({ initial }: { initial: VideoQueueStats }) {
  const [stats, setStats] = useState(initial);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const inFlight = useRef(false);

  async function action(name: 'pause' | 'resume' | 'process-next' | 'retry-unavailable') {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setMessage('正在更新…');
    try {
      const response = await fetch('/api/video/control', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: name, count: name === 'process-next' ? 5 : undefined }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || String(response.status));
      setStats(data);
      setMessage(name === 'process-next' ? '已提高下 5 則影片的優先次序，等候工作程式處理。' : '已更新佇列。');
    } catch (error) {
      setMessage('未能更新佇列：' + (error instanceof Error ? error.message : '請重試'));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  return <article className="review-card span-two video-queue-card" aria-busy={busy}>
    <div className="video-queue-heading">
      <div><p className="source-label">Watch It 佇列</p><h2>影片分析</h2></div>
      <span className={'queue-state ' + (stats.paused ? 'is-paused' : 'is-live')}>{stats.paused ? '已暫停' : '運作中'}</span>
    </div>
    <div className="video-queue-stats">
      <div><strong>{stats.total}</strong><span>影片收藏</span></div>
      <div><strong>{stats.complete}</strong><span>已完成分析</span></div>
      <div><strong>{stats.pending}</strong><span>等候分析</span></div>
      <div><strong>{stats.processing}</strong><span>分析中</span></div>
      <div><strong>{stats.unavailable + stats.failed}</strong><span>暫不可用</span></div>
      <div><strong>{stats.urgent}</strong><span>優先處理</span></div>
    </div>
    <div className="video-queue-actions">
      <button type="button" disabled={busy} onClick={() => action('process-next')}>優先處理下 5 則</button>
      <button type="button" disabled={busy} onClick={() => action(stats.paused ? 'resume' : 'pause')}>{stats.paused ? '恢復佇列' : '暫停佇列'}</button>
      <button type="button" onClick={() => action('retry-unavailable')} disabled={busy || (!stats.unavailable && !stats.failed)}>重試不可用影片</button>
    </div>
    {message && <small className="settings-message" role="status">{message}</small>}
  </article>;
}
