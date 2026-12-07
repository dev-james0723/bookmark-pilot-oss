'use client';

import * as Dialog from '@radix-ui/react-dialog';
import Link from 'next/link';
import { CirclesThree, ArrowLeft, ArrowSquareOut, ArrowsIn, ArrowsOut, DotsThree, MagnifyingGlassPlus, Minus, PlayCircle, Plus, X } from '@phosphor-icons/react';
import { LayoutGroup, motion, useReducedMotion } from 'motion/react';
import { Copy, Check, Sparkle } from '@phosphor-icons/react';
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { obsidianGraphHref } from '../../../lib/obsidian-graph';
import { displayDate } from '../../../lib/presentation';
import { loadOfflineVideo } from '../../../lib/offline-db';
import { categoryMeta, relevanceScore, type FocusSignal } from '../../../lib/taxonomy';
import { BookmarkActions } from './bookmark-actions';
import { ObsidianNoteEditor } from './obsidian-note-editor';
import { XPostEmbed } from './x-post-embed';
import type { LibraryBookmark } from './library-client';
import { momentStart } from '../../../lib/video-moments';
import { HighlightControls, TimelineHeatmap, WatchScoreBadge, useVideoHighlights } from './video-highlights';
import { AskXContextButton } from '../agent-x/page-context-button';
import './bookmark-reader.css';

function streamVideoUrl(item: LibraryBookmark) {
  if (!item.video_stream_token) return null;
  return '/api/video/stream/' + encodeURIComponent(item.id)
    + '?token=' + encodeURIComponent(item.video_stream_token);
}

function momentThumbnailUrl(item: LibraryBookmark, index: number, thumbnailPath?: string) {
  if (!thumbnailPath || !item.video_stream_token) return null;
  return '/api/video/thumbnail/' + encodeURIComponent(item.id) + '/' + index
    + '?token=' + encodeURIComponent(item.video_stream_token);
}

function statusLabel(status: string | null | undefined, video = false) {
  if (status === 'complete') return '分析完成';
  if (status === 'processing') return '正在分析';
  if (status === 'pending') return '等待分析';
  if (status === 'failed') return '分析失敗';
  if (status === 'unavailable') return video ? '影片無法取得' : '分析無法取得';
  return status || '尚未分析';
}

function validSeek(value: number | null | undefined) {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, value) : null;
}

type ReaderTab = 'content' | 'analysis' | 'video' | 'actions';
export type BookmarkReaderProps = {
  bookmark: LibraryBookmark;
  focus: FocusSignal[];
  onClose: () => void;
  initialSeekSeconds?: number;
  autoPlayOnOpen?: boolean;
  focusMode?: boolean;
  onToggleFocus?: () => void;
};

/** Persistent Mail reader. Its content stays mounted while changing tabs. */
export function BookmarkReader(props: BookmarkReaderProps) {
  return <BookmarkReaderSurface key={props.bookmark.id} {...props} />;
}

/** Compatibility for existing surfaces that still request a modal reader. */
export function BookmarkDetailDialog({ item, focus, onClose }: {
  item: LibraryBookmark | null; focus: FocusSignal[]; onClose: () => void;
}) {
  if (!item) return null;
  return <Dialog.Root open onOpenChange={open => { if (!open) onClose(); }}>
    <Dialog.Portal>
      <Dialog.Overlay className="pilot-reader-modal-overlay" />
      <Dialog.Content className="bookmark-dialog-content pilot-reader-dialog">
        <Dialog.Title className="pilot-visually-hidden">收藏詳情</Dialog.Title>
        <Dialog.Description className="pilot-visually-hidden">閱讀原帖、分析、影片及收藏行動。</Dialog.Description>
        <BookmarkReader bookmark={item} focus={focus} onClose={onClose}
          initialSeekSeconds={item.retrieval_seek_seconds ?? undefined} autoPlayOnOpen={item.retrieval_seek_seconds != null} />
      </Dialog.Content>
    </Dialog.Portal>
  </Dialog.Root>;
}

function BookmarkReaderSurface({ bookmark: item, focus, onClose, initialSeekSeconds, autoPlayOnOpen = false, focusMode = false, onToggleFocus }: BookmarkReaderProps) {
  const id = useId();
  const reduceMotion = useReducedMotion();
  const [titleExpanded, setTitleExpanded] = useState(false);
  const [copyMessage, setCopyMessage] = useState('');
  const [failedThumbnails, setFailedThumbnails] = useState<Set<string>>(() => new Set());
  const readerScroll = useRef<HTMLDivElement>(null);
  const readerHeader = useRef<HTMLElement>(null);
  const tabScrollPositions = useRef(new Map<ReaderTab, number>());
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const requestedSeek = validSeek(initialSeekSeconds ?? item.retrieval_seek_seconds);
  const player = useRef<HTMLVideoElement>(null);
  const pendingSeek = useRef<{ seconds: number; label: string; play: boolean } | null>(requestedSeek == null
    ? null : { seconds: requestedSeek, label: requestedSeek + 's', play: autoPlayOnOpen });
  const watchInFlight = useRef(false);
  const longPressTimer = useRef<number | null>(null);
  const delayedScroll = useRef<number | null>(null);
  const suppressMomentClick = useRef(false);
  const previewPointers = useRef(new Map<number, { x: number; y: number }>());
  const previewOpener = useRef<HTMLElement | null>(null);
  const pinchStartDistance = useRef(0);
  const pinchStartScale = useRef(1);
  const tabButtons = useRef<Partial<Record<ReaderTab, HTMLButtonElement | null>>>({});
  const [activeTab, setActiveTab] = useState<ReaderTab>(requestedSeek != null && item.has_video ? 'video' : 'content');
  const [activeMoment, setActiveMoment] = useState(-1);
  const [videoState, setVideoState] = useState(item.video_analysis_status || '');
  const [watchBusy, setWatchBusy] = useState(false);
  const [watchFailed, setWatchFailed] = useState(false);
  const [watchMessage, setWatchMessage] = useState('');
  const [playerMessage, setPlayerMessage] = useState('');
  const [playerFailed, setPlayerFailed] = useState(false);
  const [offlineVideoUrl, setOfflineVideoUrl] = useState<string | null>(null);
  const [videoCacheChecked, setVideoCacheChecked] = useState(!item.has_video);
  const [previewImage, setPreviewImage] = useState<{ url: string; title: string; timestamp: string } | null>(null);
  const [previewScale, setPreviewScale] = useState(1);
  const previewStageRef = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    const zoom = (event: WheelEvent) => {
      event.preventDefault();
      const delta = event.deltaY < 0 ? 0.25 : -0.25;
      setPreviewScale(value => Math.min(4, Math.max(1, value + delta)));
    };
    node.addEventListener('wheel', zoom, { passive: false });
    return () => node.removeEventListener('wheel', zoom);
  }, [setPreviewScale]);
  const highlights = useVideoHighlights(item, focus, player);
  const meta = categoryMeta(item.primary_category);
  const relevance = relevanceScore(item, focus);
  const moments = highlights.moments;
  // Resolve the offline source before mounting the player, so a late cache read cannot restart playback.
  const playbackUrl = videoCacheChecked ? offlineVideoUrl || streamVideoUrl(item) : null;
  const title = item.ai_title || item.title || '已儲存的 X 帖文';
  const tabs: Array<{ id: ReaderTab; label: string }> = [
    { id: 'content', label: '內容' }, { id: 'analysis', label: '分析' },
    ...(item.has_video ? [{ id: 'video' as const, label: '影片' }] : []), { id: 'actions', label: '行動' },
  ];

  const scrollPlayerIntoView = useCallback(() => {
    window.requestAnimationFrame(() => {
      const video = player.current;
      if (!video?.getClientRects().length) return;
      video.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
    });
  }, []);

  const applyPendingSeek = useCallback(() => {
    const video = player.current;
    const pending = pendingSeek.current;
    if (!video || !pending || video.readyState < 1) return;
    const maxTarget = Number.isFinite(video.duration) && video.duration > 0
      ? Math.max(0, video.duration - 0.05) : pending.seconds;
    video.currentTime = Math.max(0, Math.min(pending.seconds, maxTarget));
    pendingSeek.current = null;
    setPlayerFailed(false);
    setPlayerMessage('已跳至 ' + pending.label + '。');
    scrollPlayerIntoView();
    if (delayedScroll.current) window.clearTimeout(delayedScroll.current);
    delayedScroll.current = window.setTimeout(scrollPlayerIntoView, 180);
    if (pending.play) {
      void video.play().then(() => setPlayerMessage('正在播放 ' + pending.label + ' 起的片段。'))
        .catch(() => setPlayerMessage('已跳至 ' + pending.label + '。按播放即可繼續。'));
    }
  }, [scrollPlayerIntoView]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reflect a server-provided analysis update without resetting media or tabs
    setVideoState(item.video_analysis_status || '');
  }, [item.video_analysis_status]);

  useEffect(() => {
    if (requestedSeek == null) return;
    pendingSeek.current = { seconds: requestedSeek, label: requestedSeek + 's', play: autoPlayOnOpen };
    // eslint-disable-next-line react-hooks/set-state-in-effect -- explicit URL timestamp navigation must expose its video panel
    if (item.has_video) setActiveTab('video');
    applyPendingSeek();
  }, [requestedSeek, autoPlayOnOpen, item.has_video, applyPendingSeek]);

  useEffect(() => {
    if (!item.has_video) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    void loadOfflineVideo(item.id).then(record => {
      if (cancelled || !record?.blob?.size) return;
      objectUrl = URL.createObjectURL(record.blob);
      setOfflineVideoUrl(objectUrl);
    }).catch(() => {}).finally(() => { if (!cancelled) setVideoCacheChecked(true); });
    return () => {
      cancelled = true;
      if (longPressTimer.current) window.clearTimeout(longPressTimer.current);
      if (delayedScroll.current) window.clearTimeout(delayedScroll.current);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item.id, item.has_video]);

  useEffect(() => {
    const video = player.current;
    return () => { video?.pause(); };
  }, [playbackUrl]);

  async function watchNow() {
    if (watchInFlight.current || videoState === 'processing') return;
    watchInFlight.current = true;
    setWatchBusy(true);
    setWatchFailed(false);
    setWatchMessage('正在加入優先分析佇列…');
    try {
      const response = await fetch('/api/video/watch-now', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: item.id }),
      });
      if (response.ok) {
        setVideoState('pending');
        setWatchMessage('已加入優先佇列，等候 Mac worker 分析。');
      } else {
        setWatchFailed(true);
        setWatchMessage('未能加入分析佇列，請確認連線及權限後重試。');
      }
    } catch {
      setWatchFailed(true);
      setWatchMessage('連線中斷，未能確認排隊結果。請先更新狀態再重試。');
    } finally {
      watchInFlight.current = false;
      setWatchBusy(false);
    }
  }

  function selectTab(tab: ReaderTab, focusTab = false) {
    if (readerScroll.current) tabScrollPositions.current.set(activeTab, readerScroll.current.scrollTop);
    setActiveTab(tab);
    if (focusTab) tabButtons.current[tab]?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    const scroll = readerScroll.current;
    if (!scroll) return;
    // Keep the player and tab contents mounted; restore each tab's reading position.
    scroll.scrollTop = tabScrollPositions.current.get(activeTab)
      ?? Math.min(scroll.scrollTop, readerHeader.current?.offsetHeight ?? 0);
  }, [activeTab]);
  useEffect(() => () => { if (copyTimer.current) clearTimeout(copyTimer.current); }, []);
  async function copySource() {
    try {
      await navigator.clipboard.writeText(item.source_url);
      setCopyMessage('已複製來源連結');
    } catch { setCopyMessage('瀏覽器未允許複製，請使用「開啟原帖」。'); }
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopyMessage(''), 3500);
  }

  function handleTabKey(event: KeyboardEvent<HTMLButtonElement>, tab: ReaderTab) {
    const index = tabs.findIndex(candidate => candidate.id === tab);
    let next = index;
    if (event.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (event.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = tabs.length - 1;
    else return;
    event.preventDefault();
    selectTab(tabs[next].id, true);
  }

  function clearLongPressTimer() {
    if (longPressTimer.current) {
      window.clearTimeout(longPressTimer.current);
      longPressTimer.current = null;
    }
  }

  function openThumbnailPreview(url: string, title: string, timestamp: string, opener: HTMLElement | null) {
    previewOpener.current = opener;
    setPreviewScale(1);
    previewPointers.current.clear();
    setPreviewImage({ url, title, timestamp });
  }

  function startThumbnailLongPress(
    url: string,
    title: string,
    timestamp: string,
    opener: HTMLElement | null,
  ) {
    clearLongPressTimer();
    suppressMomentClick.current = false;
    longPressTimer.current = window.setTimeout(() => {
      suppressMomentClick.current = true;
      openThumbnailPreview(url, title, timestamp, opener);
      longPressTimer.current = null;
    }, 350);
  }

  function previewDistance() {
    const points = [...previewPointers.current.values()];
    if (points.length < 2) return 0;
    return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y);
  }

  function handlePreviewPointerDown(event: React.PointerEvent<HTMLDivElement>) {
    event.currentTarget.setPointerCapture?.(event.pointerId);
    previewPointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (previewPointers.current.size === 2) {
      pinchStartDistance.current = previewDistance();
      pinchStartScale.current = previewScale;
    }
  }

  function handlePreviewPointerMove(event: React.PointerEvent<HTMLDivElement>) {
    if (!previewPointers.current.has(event.pointerId)) return;
    previewPointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (previewPointers.current.size !== 2 || pinchStartDistance.current <= 0) return;
    const distance = previewDistance();
    if (!distance) return;
    const nextScale = pinchStartScale.current * (distance / pinchStartDistance.current);
    setPreviewScale(Math.min(4, Math.max(1, nextScale)));
  }

  function handlePreviewPointerEnd(event: React.PointerEvent<HTMLDivElement>) {
    previewPointers.current.delete(event.pointerId);
    if (previewPointers.current.size < 2) {
      pinchStartDistance.current = 0;
      pinchStartScale.current = previewScale;
    }
  }


  function jumpToMoment(index: number, timestamp: string, fromPlaylist = false) {
    if (!moments[index]) return;
    if (!fromPlaylist) highlights.stop();
    setActiveMoment(index);
    if (!player.current || !playbackUrl) {
      setPlayerMessage('這個片段暫時沒有可播放的影片來源。');
      return;
    }
    pendingSeek.current = { seconds: Math.max(0, momentStart(moments[index])), label: timestamp, play: true };
    setPlayerFailed(false);
    scrollPlayerIntoView();
    if (player.current.readyState >= 1) {
      applyPendingSeek();
      return;
    }
    setPlayerMessage('正在載入 ' + timestamp + ' 的影片…');
    player.current.load();
    void player.current.play().catch(() => {});
  }

  return <article className="pilot-reader" aria-labelledby={id + '-title'} data-bookmark-id={item.id}>
    <div className="pilot-reader-toolbar">
      <button type="button" className="pilot-reader-back pilot-toolbar-back" onClick={onClose} aria-label="返回收藏列表" title="返回收藏列表"><ArrowLeft size={17} aria-hidden="true" /><span>收藏庫</span></button>
      <span className="pilot-reader-breadcrumb" aria-hidden="true">{title}</span>
      <div className="pilot-reader-toolbar-actions"><Link className="pilot-icon-button" href={obsidianGraphHref(item.id)} title="開啟 Obsidian 關係圖" aria-label="開啟此收藏的 Obsidian 關係圖"><CirclesThree size={18} aria-hidden="true"/></Link>
        {onToggleFocus && <button type="button" className="pilot-button pilot-reader-focus" onClick={onToggleFocus} aria-label={focusMode ? '退出專注閱讀模式' : '開啟專注閱讀模式'} aria-pressed={focusMode} title={focusMode ? '退出專注閱讀模式' : '開啟專注閱讀模式'}>
          {focusMode ? <ArrowsIn size={16} aria-hidden="true" /> : <ArrowsOut size={16} aria-hidden="true" />}<span>{focusMode ? '退出專注' : '專注閱讀'}</span>
        </button>}
        <a className="pilot-icon-button pilot-toolbar-source" href={item.source_url} target="_blank" rel="noreferrer" aria-label="開啟原帖" title="開啟原帖"><ArrowSquareOut size={17} aria-hidden="true" /></a>
        <button type="button" className="pilot-icon-button" aria-label="更多收藏行動" onClick={() => selectTab('actions', true)}><DotsThree size={20} aria-hidden="true" /></button>
      </div>
    </div>
    <div className="pilot-reader-scroll" ref={readerScroll}>
    <header className="pilot-reader-header" ref={readerHeader}>
      <div className="pilot-reader-topics">
        <span className={'detail-primary-tag tone-' + meta.tone} title={item.primary_category || meta.label}>{meta.label}</span>
        {item.primary_tag && <span className="pilot-reader-topic-label">{item.primary_tag}</span>}
        {item.has_video && <span className="pilot-reader-video-label"><PlayCircle size={14} aria-hidden="true" />影片</span>}
      </div>
      <h2 id={id + '-title'} className={'pilot-reader-title' + (titleExpanded ? ' is-expanded' : '')} title={title}>{title}</h2>
      {title.length > 28 && <button type="button" className="pilot-reader-title-expand" aria-expanded={titleExpanded} aria-controls={id + '-title'} onClick={() => setTitleExpanded(value => !value)}>{titleExpanded ? '收起標題' : '顯示完整標題'}</button>}
      <p className="pilot-reader-meta">{item.author ? '@' + item.author.replace(/^@/, '') : 'X 原帖'}
        {item.published_at && <span>發佈 {displayDate(item.published_at)}</span>}
        {item.first_seen_at && <span>儲存 {displayDate(item.first_seen_at)}</span>}
      </p>
      <div className="pilot-reader-header-actions">
        <a className="pilot-button" href={item.source_url} target="_blank" rel="noreferrer"><ArrowSquareOut size={14} aria-hidden="true" />開啟原帖</a>
        <button type="button" className="pilot-button" onClick={() => void copySource()}>{copyMessage === '已複製來源連結' ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}複製連結</button>
        <AskXContextButton label="詢問這項收藏" context={[{ type: item.has_video ? 'video' : 'bookmark', id: item.id, label: title.slice(0, 180) }]} />
      </div>
      {copyMessage && <p className="pilot-reader-copy-status" role="status">{copyMessage}</p>}
    </header>
    <LayoutGroup id={id}>
      <div className="pilot-reader-tabs" role="tablist" aria-label="收藏詳情">
        {tabs.map(tab => <button key={tab.id} ref={node => { tabButtons.current[tab.id] = node; }} type="button" role="tab"
          id={id + '-tab-' + tab.id} aria-controls={id + '-panel-' + tab.id} aria-selected={activeTab === tab.id}
          tabIndex={activeTab === tab.id ? 0 : -1} onClick={() => selectTab(tab.id)} onKeyDown={event => handleTabKey(event, tab.id)}>
          <span className="pilot-reader-tab-label">{tab.label}</span>
          {activeTab === tab.id && <motion.span className="pilot-reader-tab-highlight" layoutId="active-tab" transition={{ duration: reduceMotion ? 0 : 0.17, ease: [0.2, 0.8, 0.2, 1] }} aria-hidden="true" />}
        </button>)}
      </div>
    </LayoutGroup>
    <section className="pilot-reader-panel" role="tabpanel" id={id + '-panel-content'} aria-labelledby={id + '-tab-content'} hidden={activeTab !== 'content'} tabIndex={0}>
      <div className="pilot-reader-content">
        <section className="pilot-reader-summary" aria-label="AI 摘要">
          <div className="pilot-reader-section-heading"><h3><Sparkle size={14} aria-hidden="true" />AI 摘要</h3><span className="pilot-reader-status">{statusLabel(item.analysis_status)}</span></div>
          {item.ai_summary ? <p className="detail-copy">{item.ai_summary}</p> : <p className="detail-muted">摘要尚未生成。下方仍可閱讀已儲存的原文。</p>}
          {!!item.ai_tags?.length && <div className="ai-tag-row" aria-label="分析標籤">{item.ai_tags.map(tag => <span key={tag}>{tag}</span>)}</div>}
        </section>
        <section className="pilot-source-section">
          <div className="pilot-reader-section-heading"><h3 className="detail-section-title">原帖與已儲存原文</h3><span className="pilot-source-attribution">來源 X</span></div>
          <XPostEmbed sourceUrl={item.source_url} author={item.author} text={item.text} />
        </section>
      </div>
    </section>
    <section className="pilot-reader-panel" role="tabpanel" id={id + '-panel-analysis'} aria-labelledby={id + '-tab-analysis'}
      hidden={activeTab !== 'analysis'} tabIndex={0}>
      <div className="pilot-reader-content">
        <section className="detail-section">
          <div className="pilot-reader-section-heading"><h3 className="detail-section-title">AI 分析</h3>
            <span className="pilot-reader-status">{statusLabel(item.analysis_status)}</span></div>
          {item.analysis_status !== 'complete' && <p className="pilot-notice" role="status">
            {item.analysis_status === 'failed' ? '上一次分析失敗。以下保留已有內容。' : '分析尚未完成。以下保留已有內容。'}
          </p>}
          <h4 className="pilot-reader-subtitle">與目前工作的關係</h4>
          {item.ai_why_useful ? <p className="detail-copy">{item.ai_why_useful}</p> : <p className="detail-muted">尚未有相關分析。</p>}
          <dl className="pilot-reader-facts">
            <div><dt>相關項目</dt><dd>{item.ai_related_projects?.length ? item.ai_related_projects.join(' · ') : '尚未連結項目'}</dd></div>
            <div><dt>工作關聯度</dt><dd>{focus.length ? Math.round(relevance * 100) + '%' : '尚未設定研究重點'}</dd></div>
            {item.content_type && <div><dt>內容類型</dt><dd>{item.content_type}</dd></div>}
            {item.suggested_action && <div><dt>建議行動</dt><dd>{item.suggested_action}</dd></div>}
          </dl>
          <p className="detail-muted">這裡顯示已儲存的 AI 分析；原始內容及來源連結保留在「內容」。</p>
        </section>
      </div>
    </section>
    {item.has_video && <section className="pilot-reader-panel" role="tabpanel" id={id + '-panel-video'} aria-labelledby={id + '-tab-video'}
      hidden={activeTab !== 'video'} tabIndex={0}>
      <div className="pilot-reader-content pilot-reader-video-content">
              <section className="detail-section video-detail-section">
                <div className="video-detail-heading">
                  <div>
                    <h3 className="detail-section-title">Watch It 影片分析</h3>
                  </div>
                  <span className={'video-status status-' + (videoState || 'pending')}>
                    {statusLabel(videoState, true)}
                  </span>
                </div>

                {!videoCacheChecked && <p className="pilot-notice" role="status">正在準備影片來源…</p>}
                {videoCacheChecked && !playbackUrl && <p className="pilot-notice">沒有可在此播放的影片來源；仍可閱讀已儲存的分析及開啟原帖。</p>}
                {playbackUrl && (
                  <>
                    <video
                      key={playbackUrl}
                      ref={player}
                      className="detail-video-player"
                      controls
                      preload="metadata"
                      playsInline
                      poster={item.media?.find(media => media.preview_image_url)?.preview_image_url || undefined}
                      src={playbackUrl}
                      onLoadedMetadata={() => { highlights.onMetadata(); applyPendingSeek(); }}
                      onDurationChange={highlights.onMetadata}
                      onTimeUpdate={() => highlights.onTimeUpdate(segment => jumpToMoment(segment.index, segment.moment.timestamp, true))}
                      onEnded={() => highlights.onTimeUpdate(segment => jumpToMoment(segment.index, segment.moment.timestamp, true), true)}
                      onSeeking={highlights.onSeeking}
                      onCanPlay={() => applyPendingSeek()}
                      onError={() => {
                        highlights.stop();
                        setPlayerFailed(true);
                        setPlayerMessage(
                          '影片暫時未能載入。可以重試播放器，或到內容頁開啟原帖。',
                        );
                      }}
                    />
                    {playerFailed && <button type="button" className="pilot-button" onClick={() => { setPlayerFailed(false); setPlayerMessage('正在重新載入影片…'); player.current?.load(); }}>重試播放器</button>}
                    <TimelineHeatmap highlights={highlights} onJump={index => jumpToMoment(index, moments[index].timestamp)} />
                    {playerMessage && (
                      <p role={playerFailed ? 'alert' : 'status'} className={playerFailed ? 'video-player-message is-error' : 'video-player-message'}>
                        {playerMessage}
                      </p>
                    )}
                  </>
                )}

                {!playbackUrl && playerMessage && (
                  <p role={playerFailed ? 'alert' : 'status'} className={playerFailed ? 'video-player-message is-error' : 'video-player-message'}>
                    {playerMessage}
                  </p>
                )}

                {item.video_summary ? (
                  <p className="detail-copy">{item.video_summary}</p>
                ) : (
                  <p className="detail-muted">
                    影片摘要尚未完成。Watch It 會根據字幕與畫面分析內容。
                  </p>
                )}

                {videoState !== 'processing' && (
                  <div className="watch-now-row">
                    <button type="button" className="watch-now-button pilot-button" disabled={watchBusy} onClick={() => void watchNow()}>
                      {watchBusy ? '加入佇列中…' : videoState === 'pending' ? '優先分析此影片' : videoState === 'complete' ? '重新分析影片' : '立即分析影片'}
                    </button>
                    {watchMessage && <p className={watchFailed ? "pilot-notice is-error" : "pilot-notice"} role={watchFailed ? "alert" : "status"}>{watchMessage}</p>}
                  </div>
                )}

                <div className="video-moments">
                  {!!moments.length ? (
                    <>
                    <HighlightControls highlights={highlights} canPlay={!!playbackUrl} onStart={() => highlights.start(segment => jumpToMoment(segment.index, segment.moment.timestamp, true))} />
                    <h3 className="detail-section-title">影片時間點</h3>
                    {moments.map((moment, index) => {
                      const thumbnailUrl = momentThumbnailUrl(
                        item,
                        index,
                        moment.thumbnail_path,
                      );
                      return (
                        <div className={'video-moment-row' + (highlights.selected.some(segment => segment.index === index) ? ' is-selected' : '')} key={moment.timestamp + index}>
                        <button
                          className={'video-moment' + ((highlights.activeIndex === index || (highlights.activeIndex < 0 && activeMoment === index)) ? ' is-active' : '')}
                          aria-label={'播放 ' + moment.timestamp + '：' + moment.title}
                          onClick={() => {
                            if (suppressMomentClick.current) {
                              suppressMomentClick.current = false;
                              return;
                            }
                            jumpToMoment(index, moment.timestamp);
                          }}
                          type="button"
                        >
                          <div
                            className="video-moment-thumbnail"
                            onPointerDown={event => {
                              if (!thumbnailUrl) return;
                              event.stopPropagation();
                              startThumbnailLongPress(
                                thumbnailUrl,
                                moment.title,
                                moment.timestamp,
                                event.currentTarget.closest('button'),
                              );
                            }}
                            onPointerUp={event => {
                              event.stopPropagation();
                              clearLongPressTimer();
                            }}
                            onPointerCancel={event => {
                              event.stopPropagation();
                              clearLongPressTimer();
                            }}
                            onPointerLeave={() => clearLongPressTimer()}
                            onContextMenu={event => event.preventDefault()}
                          >
                            {thumbnailUrl && !failedThumbnails.has(thumbnailUrl) ? (
                              <img
                                src={thumbnailUrl}
                                onError={() => setFailedThumbnails(previous => new Set(previous).add(thumbnailUrl))}
                                alt=""
                                loading="lazy"
                                decoding="async"
                                draggable={false}
                              />
                            ) : (
                              <span className="video-moment-placeholder">
                                {moment.timestamp}
                              </span>
                            )}
                          </div>
                          <div className="video-moment-copy">
                            <div className="video-moment-meta">
                              <time>{moment.timestamp}</time>
                              <span>{moment.for_you_score != null ? `For You ${moment.for_you_score} · ` : ''}{playbackUrl ? '播放片段' : '選取片段'}</span>
                            </div>
                            <strong>{moment.title}</strong>
                            {moment.detail && <p>{moment.detail}</p>}
                          </div>
                        </button>
                        <div className="pilot-moment-tools"><WatchScoreBadge moment={moment} />
                        {thumbnailUrl && !failedThumbnails.has(thumbnailUrl) && <button type="button" className="pilot-icon-button pilot-moment-preview" aria-label={'放大 ' + moment.timestamp + ' 的影片畫面'}
                          onClick={event => openThumbnailPreview(thumbnailUrl, moment.title, moment.timestamp, event.currentTarget)}>
                          <MagnifyingGlassPlus size={16} aria-hidden="true" />
                        </button>}</div>
                        </div>
                      );
                    })}
                    </>
                  ) : (
                    <>
                      <h3 className="detail-section-title">影片時間點</h3>
                      <div className="video-moments-empty" role="status">
                        <strong>
                          {videoState === 'failed'
                            ? '上一次分析失敗，尚未取得時間點。'
                            : videoState === 'processing'
                              ? '正在尋找影片時間點…'
                              : '尚未取得影片時間點。'}
                        </strong>
                        <p>
                          {videoState === 'failed'
                            ? '上一次 Watch It 分析失敗。可以重試，取得真正的影片時間點。'
                            : videoState === 'complete' ? '已有影片分析，但這項舊資料沒有時間點；可以重新分析補齊。' : '影片分析完成後，時間點會顯示在這裡。'}
                        </p>
                      </div>
                    </>
                  )}
                </div>

                {item.video_transcript_excerpt && (
                  <details className="video-transcript">
                    <summary>字幕節錄</summary>
                    <p>{item.video_transcript_excerpt}</p>
                  </details>
                )}
              </section>
      </div>
    </section>}
    <section className="pilot-reader-panel" role="tabpanel" id={id + '-panel-actions'} aria-labelledby={id + '-tab-actions'}
      hidden={activeTab !== 'actions'} tabIndex={0}>
      <div className="pilot-reader-content">
        <h3 className="detail-section-title">收藏行動</h3>
        <ObsidianNoteEditor key={item.id} id={item.id}/>
        <BookmarkActions bookmarkId={item.id} author={item.author} title={title} project={item.ai_related_projects?.[0]} />
      </div>
    </section>
    </div>
    <Dialog.Root open={!!previewImage} onOpenChange={open => {
      if (!open) { setPreviewImage(null); setPreviewScale(1); previewPointers.current.clear(); }
    }}>
      <Dialog.Portal>
        <Dialog.Overlay className="pilot-thumbnail-overlay" />
        <Dialog.Content className="pilot-thumbnail-dialog" aria-describedby={id + '-preview-hint'} onCloseAutoFocus={event => {
          event.preventDefault();
          previewOpener.current?.focus({ preventScroll: true });
        }}>
          <div className="pilot-thumbnail-toolbar">
            <div><time>{previewImage?.timestamp}</time><Dialog.Title>{previewImage?.title || '影片畫面'}</Dialog.Title></div>
            <Dialog.Close className="pilot-icon-button" aria-label="關閉影片畫面預覽"><X size={20} aria-hidden="true" /></Dialog.Close>
          </div>
          <div className="pilot-thumbnail-controls" role="group" aria-label="畫面縮放">
            <button type="button" className="pilot-icon-button" aria-label="縮小畫面" disabled={previewScale <= 1}
              onClick={() => setPreviewScale(value => Math.max(1, value - 0.5))}><Minus size={18} aria-hidden="true" /></button>
            <span aria-live="polite">{Math.round(previewScale * 100)}%</span>
            <button type="button" className="pilot-icon-button" aria-label="放大畫面" disabled={previewScale >= 4}
              onClick={() => setPreviewScale(value => Math.min(4, value + 0.5))}><Plus size={18} aria-hidden="true" /></button>
            <button type="button" className="pilot-button" onClick={() => setPreviewScale(1)}>重設縮放</button>
          </div>
          <div ref={previewStageRef} className="pilot-thumbnail-stage" onPointerDown={handlePreviewPointerDown} onPointerMove={handlePreviewPointerMove}
            onPointerUp={handlePreviewPointerEnd} onPointerCancel={handlePreviewPointerEnd}>
            {previewImage && <img src={previewImage.url} alt={previewImage.title + '（' + previewImage.timestamp + '）'} draggable={false}
              style={{ transform: 'scale(' + previewScale + ')' }} />}
          </div>
          <Dialog.Description id={id + '-preview-hint'} className="pilot-thumbnail-hint">雙指或按鈕縮放；按 Esc 或關閉按鈕返回影片。</Dialog.Description>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  </article>;
}
