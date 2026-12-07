'use client';

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import Link from 'next/link';
import * as Dialog from '@radix-ui/react-dialog';
import {
  getOfflineVideoCacheStatus, loadOfflineLibrarySnapshot, loadOfflineVideo, offlineThumbnailUrl,
  type OfflineLibrarySnapshot, type OfflineFocusSignal,
} from '../../../lib/offline-db';
import { bookmarkExcerpt, displayDate } from '../../../lib/presentation';
import { momentStart } from '../../../lib/video-moments';
import { HighlightControls, TimelineHeatmap, WatchScoreBadge, useVideoHighlights } from '../library/video-highlights';
import type { LibraryBookmark } from '../library/library-client';

type OfflineSnapshot = Omit<OfflineLibrarySnapshot, 'bookmarks'> & { bookmarks: LibraryBookmark[] };
function subscribeOnline(listener: () => void) {
  window.addEventListener('online', listener);
  window.addEventListener('offline', listener);
  return () => { window.removeEventListener('online', listener); window.removeEventListener('offline', listener); };
}
function getOnline() { return navigator.onLine; }
function serverOnline() { return true; }

export function OfflineLibraryClient() {
  const [snapshot, setSnapshot] = useState<OfflineSnapshot | null>(null);
  const [cachedIds, setCachedIds] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [draftQuery, setDraftQuery] = useState('');
  const [selected, setSelected] = useState<LibraryBookmark | null>(null);
  const [ready, setReady] = useState(false);
  const composing = useRef(false);
  const opener = useRef<HTMLButtonElement | null>(null);
  const online = useSyncExternalStore(subscribeOnline, getOnline, serverOnline);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const data = await loadOfflineLibrarySnapshot().catch(() => null) as OfflineSnapshot | null;
      if (cancelled) return;
      setSnapshot(data);
      if (data) {
        const cache = await getOfflineVideoCacheStatus(data.bookmarks).catch(() => ({ cachedIds: [] as string[] }));
        if (!cancelled) setCachedIds(new Set(cache.cachedIds));
      }
      if (!cancelled) setReady(true);
    }
    void load();
    return () => { cancelled = true; };
  }, []);

  const visible = useMemo(() => {
    const rows = snapshot?.bookmarks ?? [];
    const needle = query.trim().toLowerCase();
    return !needle ? rows : rows.filter(item => [
      item.primary_tag, item.primary_category, item.ai_title, item.title, item.author, item.source_url,
      item.ai_summary, item.video_summary, item.text, ...(item.ai_tags ?? []),
      ...(item.video_tags ?? []), ...(item.ai_related_projects ?? []),
    ].filter(Boolean).join(' ').toLowerCase().includes(needle));
  }, [snapshot, query]);

  if (!ready) return <section className="pilot-page offline-page" aria-busy="true"><h1>離線收藏庫</h1><p role="status">正在載入離線副本…</p></section>;
  if (!snapshot) return <section className="pilot-page offline-page">
    <header className="page-header"><div><h1>尚未準備離線副本</h1>
      <p>連線時開啟收藏庫，可準備收藏、摘要、圖片及影片。實際可用內容視乎下載及儲存狀態。</p></div></header>
    {online ? <Link className="button" href="/library">前往收藏庫準備副本</Link> : <p>連線後再開啟收藏庫準備副本。</p>}
  </section>;

  const totalVideos = snapshot.bookmarks.filter(item => item.has_video).length;
  return <section className="pilot-page offline-page">
    <header className="page-header"><div><h1>離線收藏庫</h1>
      <p>副本更新於 {displayDate(snapshot.savedAt)} · {snapshot.bookmarks.length} 則收藏 · 已下載 {cachedIds.size}/{totalVideos} 則影片</p></div>
      {online ? <Link className="button" href="/library">返回收藏庫</Link> : <span className="offline-mode-pill">目前離線</span>}
    </header>
    <div className="offline-search-row">
      <input value={draftQuery} onChange={event => { setDraftQuery(event.target.value); if (!composing.current) setQuery(event.target.value); }}
        onCompositionStart={() => { composing.current = true; }}
        onCompositionEnd={event => { composing.current = false; setQuery(event.currentTarget.value); }}
        placeholder="搜尋已儲存的收藏…" aria-label="搜尋離線收藏" type="search" />
      <span role="status">{visible.length} 則</span>
    </div>
    {!visible.length && <div className="pilot-notice"><h2>{query ? '沒有相符的離線收藏' : '副本目前沒有收藏'}</h2>
      {query && <button className="button" type="button" onClick={() => { setQuery(''); setDraftQuery(''); }}>清除搜尋</button>}</div>}
    <div className="offline-bookmark-grid">
      {visible.map(item => {
        const videoCached = item.has_video && cachedIds.has(String(item.id));
        return <button className="offline-bookmark-card" key={item.id} type="button" aria-haspopup="dialog"
          onClick={event => { opener.current = event.currentTarget; setSelected(item); }}>
          <div className="offline-card-meta"><span>{item.primary_tag || item.primary_category || 'Reference'}</span>
            {item.has_video && <b className={videoCached ? 'is-cached' : 'is-missing'}>{videoCached ? '影片已儲存' : '影片尚未下載'}</b>}</div>
          <h2>{item.ai_title || item.title || '未命名收藏'}</h2>
          <p>{bookmarkExcerpt(item.ai_summary || item.video_summary || item.text || '', 170)}</p>
          <small>{item.author ? '@' + item.author : 'X 原帖'} · {displayDate(item.published_at)}</small>
        </button>;
      })}
    </div>
    <Dialog.Root open={!!selected} onOpenChange={open => { if (!open) setSelected(null); }}>
      <Dialog.Portal>
        <Dialog.Overlay className="offline-detail-overlay" />
        {selected && <OfflineReader key={selected.id} selected={selected} focus={snapshot.focus} cached={cachedIds.has(String(selected.id))} online={online} opener={opener} />}
      </Dialog.Portal>
    </Dialog.Root>
  </section>;
}

function OfflineReader({ selected, focus, cached, online, opener }: {
  selected: LibraryBookmark; focus: OfflineFocusSignal[]; cached: boolean; online: boolean; opener: RefObject<HTMLButtonElement | null>;
}) {
  const [selectedVideoUrl, setSelectedVideoUrl] = useState<string | null>(null);
  const [activeMoment, setActiveMoment] = useState(-1);
  const [loadError, setLoadError] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const player = useRef<HTMLVideoElement | null>(null);
  const pendingSeek = useRef<number | null>(null);
  const highlights = useVideoHighlights(selected, focus, player);
  const setPlayer = useCallback((node: HTMLVideoElement | null) => {
    if (!node) player.current?.pause();
    player.current = node;
  }, []);

  useEffect(() => {
    if (!selected.has_video || !cached) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    void loadOfflineVideo(String(selected.id)).then(record => {
      if (cancelled) return;
      if (!record?.blob?.size) { setLoadError(true); return; }
      objectUrl = URL.createObjectURL(record.blob);
      setSelectedVideoUrl(objectUrl);
    }).catch(() => { if (!cancelled) setLoadError(true); });
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [selected.id, selected.has_video, cached, attempt]);

  function applyPendingSeek() {
    const video = player.current;
    if (!video || video.readyState < 1 || pendingSeek.current == null) return;
    video.currentTime = Math.max(0, Math.min(pendingSeek.current,
      Number.isFinite(video.duration) && video.duration > 0 ? Math.max(0, video.duration - 0.05) : pendingSeek.current));
    pendingSeek.current = null;
    video.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    void video.play().catch(() => {});
  }
  function jumpToMoment(index: number, fromPlaylist = false) {
    if (!fromPlaylist) highlights.stop();
    if (!player.current || !selectedVideoUrl || !highlights.moments[index]) return;
    setActiveMoment(index);
    pendingSeek.current = momentStart(highlights.moments[index]);
    applyPendingSeek();
  }

  return <Dialog.Content className="offline-detail-card"
    onCloseAutoFocus={event => { event.preventDefault(); opener.current?.focus({ preventScroll: true }); }}>
    <div className="offline-detail-toolbar">
      <div><span>{selected.primary_tag || selected.primary_category || 'Reference'}</span>
        <Dialog.Title asChild><h2>{selected.ai_title || selected.title || '未命名收藏'}</h2></Dialog.Title></div>
      <Dialog.Close asChild><button type="button" aria-label="關閉離線閱讀器">×</button></Dialog.Close>
    </div>
    <Dialog.Description className="pilot-visually-hidden">閱讀已儲存的收藏、影片和時間點。按 Escape 返回列表。</Dialog.Description>
            <div className="offline-detail-scroll">
              <section>
                <p className="detail-kicker">收藏摘要</p>
                <p>{selected.ai_summary || selected.text || '尚未儲存摘要。'}</p>
              </section>

              {selected.has_video && (
                <section>
                  <p className="detail-kicker">離線影片</p>
                  {cached ? (selectedVideoUrl ? (
                    <video
                      ref={setPlayer}
                      onLoadedMetadata={() => { highlights.onMetadata(); applyPendingSeek(); }}
                      onCanPlay={applyPendingSeek}
                      onDurationChange={highlights.onMetadata}
                      onTimeUpdate={() => highlights.onTimeUpdate(segment => jumpToMoment(segment.index, true))}
                      onEnded={() => highlights.onTimeUpdate(segment => jumpToMoment(segment.index, true), true)}
                      onSeeking={highlights.onSeeking}
                      onError={highlights.stop}
                      className="detail-video-player"
                      controls
                      playsInline
                      preload="metadata"
                      src={selectedVideoUrl || undefined}
                      poster={offlineThumbnailUrl(selected, 0) || undefined}
                    />
                  ) : loadError ? <p className="offline-warning">未能讀取已儲存的影片。<button type="button" onClick={() => { setLoadError(false); setAttempt(value => value + 1); }}>重試讀取</button></p> : <p role="status">正在載入離線影片…</p>) : (
                    <p className="offline-warning">離線副本未包含完整影片。連線後可返回收藏庫準備副本。</p>
                  )}

                  <TimelineHeatmap highlights={highlights} onJump={jumpToMoment} />

                  {selected.video_summary && (
                    <div className="offline-video-summary">
                      <h3>Watch It 摘要</h3>
                      <p>{selected.video_summary}</p>
                    </div>
                  )}

                  {!!selected.video_key_moments?.length && (
                    <div className="offline-moments">
                      <HighlightControls highlights={highlights} canPlay={!!selectedVideoUrl} onStart={() => highlights.start(segment => jumpToMoment(segment.index, true))} />
                      {highlights.moments.map((moment, index) => {
                        const thumb = offlineThumbnailUrl(selected, index);
                        return (
                          <div className={'video-moment-row offline-moment-row' + (highlights.selected.some(segment => segment.index === index) ? ' is-selected' : '')} key={moment.timestamp + index}>
                          <button
                            type="button"
                            className={(highlights.activeIndex === index || (highlights.activeIndex < 0 && activeMoment === index)) ? 'offline-moment is-active' : 'offline-moment'}
                            onClick={() => jumpToMoment(index)}
                            disabled={!selectedVideoUrl}
                          >
                            <div className="offline-moment-thumb">
                              {thumb
                                ? <img src={thumb} alt="" loading="lazy" />
                                : <span>{moment.timestamp}</span>}
                            </div>
                            <div>
                              <time>{moment.timestamp}{moment.for_you_score != null ? ` · For You ${moment.for_you_score}` : ''}</time>
                              <strong>{moment.title}</strong>
                              {moment.detail && <p>{moment.detail}</p>}
                            </div>
                          </button>
                          <WatchScoreBadge moment={moment} />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </section>
              )}

              {!!selected.ai_related_projects?.length && (
                <section>
                  <p className="detail-kicker">相關項目</p>
                  <p>{selected.ai_related_projects.join(' · ')}</p>
                </section>
              )}

              {online
                ? <a className="source-link" href={selected.source_url} target="_blank" rel="noreferrer">在 X 開啟原帖 →</a>
                : <p className="offline-muted">連線後才可開啟 X 原帖；已儲存的內容仍可在這裏閱讀。</p>}
            </div>

  </Dialog.Content>;
}
