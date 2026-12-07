'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import {
  cacheOfflineLibraryAssets,
  saveOfflineLibrarySnapshot,
  syncOfflineVideos,
  type OfflineVideoProgress,
} from '../lib/offline-db';

const REFRESH_MS = 30 * 60 * 1000;

function subscribeConnectivity(notify: () => void) {
  window.addEventListener('online', notify);
  window.addEventListener('offline', notify);
  return () => {
    window.removeEventListener('online', notify);
    window.removeEventListener('offline', notify);
  };
}
function onlineSnapshot() { return navigator.onLine; }
function serverOnlineSnapshot() { return true; }

export function OfflineRuntime() {
  const online = useSyncExternalStore(subscribeConnectivity, onlineSnapshot, serverOnlineSnapshot);
  const [progress, setProgress] = useState<OfflineVideoProgress | null>(null);
  const [status, setStatus] = useState('正在準備離線存取…');

  useEffect(() => {
    async function register() {
      if (!('serviceWorker' in navigator)) {
        setStatus('這個瀏覽器不支援離線模式。');
        return;
      }
      try {
        await navigator.serviceWorker.register('/sw.js', { scope: '/' });
        await navigator.serviceWorker.ready;
      } catch {
        setStatus('未能啟用離線支援。');
      }
    }

    void register();

    const handleOnline = () => {
      void refreshOfflineCopy(true);
    };
    const handleOffline = () => {
      setStatus('目前離線 · 可查看這部裝置已儲存的內容');
    };
    const handleProgress = (event: Event) => {
      const detail = (event as CustomEvent<OfflineVideoProgress>).detail;
      setProgress(detail);
      if (detail.total && detail.ready === detail.total && !detail.failed) {
        setStatus('離線副本已備妥 · 所有影片已儲存');
      } else if (detail.total) {
        setStatus(
          '正在儲存離線影片 · '
          + detail.ready + '/' + detail.total
          + (detail.failed ? ' · ' + detail.failed + ' 段稍後重試' : ''),
        );
      }
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('bookmark-pilot:offline-progress', handleProgress as EventListener);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('bookmark-pilot:offline-progress', handleProgress as EventListener);
    };
  }, []);

  async function refreshOfflineCopy(force = false) {
    if (!navigator.onLine) return;
    try {
      const key = 'bookmark-pilot-offline-last-refresh';
      const last = Number(localStorage.getItem(key) || '0');
      if (!force && Date.now() - last < REFRESH_MS) return;
      setStatus('正在更新離線副本…');
      const response = await fetch('/api/offline/snapshot', {
        cache: 'no-store',
        credentials: 'same-origin',
      });
      if (!response.ok) {
        setStatus('未能更新離線副本；請到離線收藏查看可用內容。');
        return;
      }
      const data = await response.json();
      const bookmarks = Array.isArray(data.bookmarks) ? data.bookmarks : [];
      const focus = Array.isArray(data.focus) ? data.focus : [];

      await saveOfflineLibrarySnapshot(bookmarks, focus);
      await cacheOfflineLibraryAssets(bookmarks);
      localStorage.setItem(key, String(Date.now()));
      setStatus('收藏副本已儲存 · 正在下載離線影片…');

      void syncOfflineVideos(bookmarks).catch(() => {
        setStatus('收藏副本已儲存；部分影片會稍後重試。');
      });
    } catch {
      setStatus('未能更新離線副本；請到離線收藏查看可用內容。');
    }
  }

  useEffect(() => {
    if (!online) return;
    void refreshOfflineCopy(false);
  }, [online]);

  const ready = progress?.total && progress.ready === progress.total && !progress.failed;

  return (
    <footer
      role="status"
      aria-live="polite"
      className={
        'offline-runtime-status '
        + (!online ? 'is-offline ' : '')
        + (ready ? 'is-ready' : '')
      }
      title={progress?.quota
        ? '瀏覽器儲存配額：' + Math.round(progress.quota / 1024 / 1024) + ' MB'
        : undefined}
    >
      <span className="offline-runtime-dot" aria-hidden="true" />
      <span>{online ? status : '目前離線 · 可查看這部裝置已儲存的內容'}</span>
      <Link href="/offline">離線收藏 →</Link>
      {progress?.total ? (
        <small>{progress.ready}/{progress.total} 段影片</small>
      ) : null}
    </footer>
  );
}