'use client';

import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { motion, useReducedMotion } from 'motion/react';
import * as Dialog from '@radix-ui/react-dialog';
import { CirclesThree, MagnifyingGlass, SlidersHorizontal, DotsThree, ChatCircle, DownloadSimple, X, BookmarkSimple, WifiSlash, ArrowCounterClockwise } from '@phosphor-icons/react';
import { obsidianGraphHref } from '../../../lib/obsidian-graph';
import { bookmarkExcerpt, displayDate } from '../../../lib/presentation';
import { cacheOfflineLibraryAssets, getOfflineVideoCacheStatus, requestPersistentOfflineStorage, saveOfflineLibrarySnapshot } from '../../../lib/offline-db';
import { PARENT_CATEGORIES, categoryMeta, type FocusSignal } from '../../../lib/taxonomy';
import { bookmarkTags, DEFAULT_LIBRARY_VIEW, exportableLibrary, filterLibrary, LIBRARY_VIEWS, readLibraryView, VIDEO_STATES, writeLibraryView, type LibraryViewState } from '../../../lib/library-view';
import { AskLibrary } from './ask-library';
import { BookmarkReader } from './bookmark-detail-dialog';
import type { VideoMoment } from '../../../lib/video-moments';
export type { VideoMoment } from '../../../lib/video-moments';

export type LibraryBookmark = {
  id: string;
  account_ids?: string[];
  source_url: string;
  author: string;
  title: string;
  text: string;
  topics: string[];
  published_at: string | null;
  first_seen_at: string;
  reading_state?: string | null;
  analysis_status?: string | null;
  ai_title?: string | null;
  ai_summary?: string | null;
  ai_tags?: string[];
  video_tags?: string[];
  ai_related_projects?: string[];
  ai_why_useful?: string | null;
  ai_confidence?: number | null;
  primary_category?: string | null;
  primary_tag?: string | null;
  content_type?: string | null;
  suggested_action?: string | null;
  taxonomy_confidence?: number | null;
  media?: Array<{
    media_key?: string;
    type?: string;
    preview_image_url?: string | null;
    url?: string | null;
    duration_ms?: number | null;
    variants?: Array<{
      bit_rate?: number | null;
      content_type?: string | null;
      url: string;
    }>;
  }>;
  has_video?: boolean;
  video_analysis_status?: string | null;
  video_summary?: string | null;
  video_key_moments?: VideoMoment[];
  video_transcript_excerpt?: string | null;
  video_duration_seconds?: number | null;
  video_analyzed_at?: string | null;
  video_stream_token?: string | null;
  retrieval_seek_seconds?: number | null;
};


const BookmarkRow = memo(function BookmarkRow({ item, selected, onOpen, onKeyDown }: {
  item: LibraryBookmark; selected: boolean; onOpen: (id: string) => void;
  onKeyDown: (event: ReactKeyboardEvent<HTMLButtonElement>) => void;
}) {
            const topic = categoryMeta(item.primary_category);
            const title = item.ai_title || item.title || '已儲存的 X 原帖';
            const thumb = item.media?.find(media => media.preview_image_url || media.type === 'photo' && media.url);
            const summary = bookmarkExcerpt(item.ai_summary || item.text || item.video_summary || '', 160);
            return <li className="mail-row-item"><button type="button" className="mail-bookmark-row" data-bookmark-id={item.id} aria-current={selected ? 'true' : undefined}
              aria-label={'閱讀收藏：' + title} onClick={() => onOpen(item.id)}
              onKeyDown={onKeyDown}>
              <span className="mail-row-topic-line"><span className={'mail-topic tone-' + topic.tone} data-category={item.primary_category || 'Personal / Reference'}>{item.primary_tag || topic.label}</span>{(item.reading_state ?? 'unread') === 'unread' && <span className="mail-unread" aria-label="未讀" />}</span>
              <span className="mail-row-body"><span className="mail-row-copy"><strong className="mail-row-title">{title}</strong>{summary && <span className="mail-row-excerpt">{summary}</span>}</span>
                {thumb ? <img className="mail-row-thumbnail" src={thumb.preview_image_url || thumb.url || ''} alt="" loading="lazy" width={64} height={48} onError={event => { event.currentTarget.hidden = true; }} /> : <span className="mail-row-thumbnail mail-row-text-thumbnail" aria-label="文字收藏預覽"><span>{bookmarkExcerpt(title, 44)}</span></span>}</span>
              <span className="mail-row-metadata"><span>{item.author ? '@' + item.author.replace(/^@/, '') : 'X 原帖'}</span><span>{displayDate(item.published_at || item.first_seen_at)}</span>{item.has_video && <span>{item.video_analysis_status === 'complete' ? '影片已分析' : ['failed', 'unavailable'].includes(item.video_analysis_status || '') ? '影片不可用' : '影片待分析'}</span>}</span>
            </button><Link prefetch={false} className="mail-row-graph-link" href={obsidianGraphHref(item.id)} aria-label={'Obsidian 關係圖：'+title} title="開啟 Obsidian 關係圖"><CirclesThree size={17} aria-hidden="true"/><span>Graph</span></Link></li>;
});

const WIDE_QUERY = '(min-width: 1024px)';
function subscribeWide(callback: () => void) {
  const media = window.matchMedia(WIDE_QUERY);
  media.addEventListener('change', callback);
  return () => media.removeEventListener('change', callback);
}
function isWide() { return window.matchMedia(WIDE_QUERY).matches; }
function serverWide() { return false; }

export function LibraryClient({ bookmarks: initialBookmarks, focus, unavailable = false, nextCursor: initialCursor = null, totalStored = null }: {
  bookmarks: LibraryBookmark[]; focus: FocusSignal[]; unavailable?: boolean;
  nextCursor?: string | null; totalStored?: number | null;
}) {
  const [bookmarks, setBookmarks] = useState(initialBookmarks);
  const [accountFilter, setAccountFilter] = useState('all');
  const [xAccounts, setXAccounts] = useState<Array<{id:string;username:string}>>([]);
  useEffect(() => {
    let active=true;
    fetch('/api/x/accounts',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('accounts-unavailable');return r.json();})
      .then(data=>{if(active&&Array.isArray(data.accounts))setXAccounts(data.accounts.filter((a:{id:unknown;username:unknown})=>typeof a.id==='string'&&typeof a.username==='string'));})
      .catch(()=>{});
    return ()=>{active=false;};
  },[]);
  const [nextCursor, setNextCursor] = useState(initialCursor);
  const [pageBusy, setPageBusy] = useState(false);
  const [pageError, setPageError] = useState('');
  const pageInFlight = useRef(false);
  useEffect(() => {
    // Server navigation can bring a cited bookmark from outside the first page.
    // Keep already loaded pages while incorporating the authoritative server props.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- server-prop reconciliation preserves already fetched pages
    setBookmarks(rows => [...new Map([...rows, ...initialBookmarks].map(row => [row.id, row])).values()]);
    setNextCursor(initialCursor);
  }, [initialBookmarks, initialCursor]);
  async function loadMore() {
    if (pageInFlight.current || !nextCursor || unavailable) return;
    pageInFlight.current = true;
    setPageBusy(true);
    setPageError('');
    try {
      const response = await fetch('/api/library/bookmarks?cursor=' + encodeURIComponent(nextCursor), { cache: 'no-store' });
      if (!response.ok) throw new Error('page-unavailable');
      const page = await response.json();
      if (!Array.isArray(page.data) || typeof page.next_cursor !== 'string' && page.next_cursor !== null || page.next_cursor === nextCursor) throw new Error('page-invalid');
      setBookmarks(rows => [...new Map([...rows, ...page.data].map((row: LibraryBookmark) => [row.id, row])).values()]);
      setNextCursor(page.next_cursor);
    } catch { setPageError('未能載入下一頁；可重試。'); }
    finally { pageInFlight.current = false; setPageBusy(false); }
  }
  const router = useRouter();
  const searchParams = useSearchParams();
  const searchKey = searchParams.toString();
  const state = useMemo(() => readLibraryView(searchKey), [searchKey]);
  const desktop = useSyncExternalStore(subscribeWide, isWide, serverWide);
  const [searchInput, setSearchInput] = useState({ route: state.q, draft: state.q });
  if (searchInput.route !== state.q) setSearchInput({ route: state.q, draft: state.q });
  const [composing, setComposing] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const reduceMotion = useReducedMotion();
  const [notice, setNotice] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const askRef = useRef<HTMLElement>(null);
  const askTriggerRef = useRef<HTMLButtonElement>(null);
  const askOpenedEvidence = useRef(false);
  const previousAskOpen = useRef(false);
  const previousSelection = useRef('');
  const scrollByFilter = useRef(new Map<string, number>());
  const filterKey = writeLibraryView(searchKey, { bookmark: '', t: null });
  const [offlineState, setOfflineState] = useState({
    online: true, cached: 0, total: bookmarks.filter(item => item.has_video).length,
    failed: 0, preparing: false, snapshotReady: false, persistent: false, usage: 0, quota: 0,
  });

  const navigate = useCallback((patch: Partial<LibraryViewState>, mode: 'push' | 'replace' = 'push', resetScroll = false) => {
    const current = readLibraryView(window.location.search);
    const scroll = listRef.current?.scrollTop ?? 0;
    const currentFilter = writeLibraryView(window.location.search, { bookmark: '', t: null });
    if (listRef.current?.offsetParent !== null) scrollByFilter.current.set(currentFilter, scroll);
    window.history.replaceState({ ...window.history.state, pilotListScroll: scrollByFilter.current.get(currentFilter) ?? scroll }, '', window.location.href);
    const nextSearch = writeLibraryView(window.location.search, patch);
    const nextFilter = writeLibraryView(nextSearch, { bookmark: '', t: null });
    if (resetScroll) scrollByFilter.current.set(nextFilter, 0);
    // Next.js copies its own history markers. Passing those markers ourselves
    // bypasses its URL notification and leaves useSearchParams unchanged.
    const nextHistory = {
      pilotListScroll: resetScroll ? 0 : scrollByFilter.current.get(nextFilter) ?? scroll,
      pilotReaderEntry: mode === 'push' && !!patch.bookmark && patch.bookmark !== current.bookmark,
      pilotReturnFocus: patch.bookmark || current.bookmark,
    };
    window.history[mode === 'push' ? 'pushState' : 'replaceState'](nextHistory, '', window.location.pathname + (nextSearch ? '?' + nextSearch : ''));
  }, []);

  useEffect(() => {
    if (composing || searchInput.draft === state.q) return;
    const timer = window.setTimeout(() => navigate({ q: searchInput.draft, bookmark: '', t: null }, 'replace', true), 250);
    return () => window.clearTimeout(timer);
  }, [composing, navigate, searchInput.draft, state.q]);

  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (askOpen) askRef.current?.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea')?.focus();
      else if (previousAskOpen.current) {
        if (askOpenedEvidence.current) {
          document.querySelector<HTMLButtonElement>('.mail-reader-pane .pilot-reader-back')?.focus();
          askOpenedEvidence.current = false;
        } else askTriggerRef.current?.focus();
      }
      previousAskOpen.current = askOpen;
    });
    return () => cancelAnimationFrame(frame);
  }, [askOpen]);

  // Selection and draft typing do not change the filtering inputs.
  const filteringKey = writeLibraryView(searchKey, { bookmark: '', t: null, density: 'compact' });
  const filteringState = useMemo(() => readLibraryView(filteringKey), [filteringKey]);
  const visible = useMemo(() => filterLibrary(bookmarks, filteringState, focus)
    .filter(item=>accountFilter==='all'||(item.account_ids||[]).includes(accountFilter)),
    [bookmarks, focus, filteringState, accountFilter]);
  const automaticKey = JSON.stringify([state.view, state.category, state.tag, state.project, state.type, state.video, state.q, accountFilter]);
  const [automaticSelection, setAutomaticSelection] = useState({ key: automaticKey, id: visible[0]?.id ?? '' });
  const automaticId = automaticSelection.key === automaticKey && visible.some(item => item.id === automaticSelection.id)
    ? automaticSelection.id : visible[0]?.id ?? '';
  if (automaticSelection.key !== automaticKey || automaticSelection.id !== automaticId) {
    setAutomaticSelection({ key: automaticKey, id: automaticId });
  }
  const selected = state.bookmark
    ? bookmarks.find(item => item.id === state.bookmark) ?? null
    : desktop ? visible.find(item => item.id === automaticId) ?? null : null;
  const requestedCitedBookmark = useRef<string | null>(null);
  useEffect(() => {
    if (!state.bookmark || selected || unavailable) {
      requestedCitedBookmark.current = null;
      return;
    }
    // Links from Ask X may point beyond the currently loaded page. Refresh only
    // once for that ID so the server can look it up through the owner-scoped store.
    if (requestedCitedBookmark.current === state.bookmark) return;
    requestedCitedBookmark.current = state.bookmark;
    router.refresh();
  }, [state.bookmark, selected, unavailable, router]);
  const openBookmark = useCallback((id: string) => navigate({ bookmark: id, t: null }), [navigate]);
  const handleRowKey = useCallback((event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const direction = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0;
    if (!direction) return;
    const rows = Array.from(listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-bookmark-id]') ?? []);
    const index = rows.indexOf(event.currentTarget);
    const next = rows[index + direction];
    if (next) { event.preventDefault(); next.focus(); }
  }, []);
  const selectedId = selected?.id;
  const renderedRows = useMemo(() => visible.map(item => <BookmarkRow key={item.id} item={item}
    selected={selectedId === item.id} onOpen={openBookmark} onKeyDown={handleRowKey} />),
  [visible, selectedId, openBookmark, handleRowKey]);
  const readerOpen = !!state.bookmark;
  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => {
      if (listRef.current && (desktop || !readerOpen)) {
        const saved = window.history.state?.pilotListScroll ?? scrollByFilter.current.get(filterKey) ?? 0;
        listRef.current.scrollTop = saved;
        if (previousSelection.current && !readerOpen && !desktop) {
          const button = Array.from(listRef.current.querySelectorAll<HTMLButtonElement>('button[data-bookmark-id]'))
            .find(item => item.dataset.bookmarkId === previousSelection.current);
          button?.focus({ preventScroll: true });
          listRef.current.scrollTop = saved;
        }
      }
      previousSelection.current = state.bookmark || previousSelection.current;
    });
    return () => cancelAnimationFrame(frame);
  }, [desktop, filterKey, readerOpen, searchKey, state.bookmark]);

  useEffect(() => {
    window.dispatchEvent(new CustomEvent('bookmark-pilot:agent-context', { detail: selected
      ? [{ type: selected.has_video ? 'video' : 'bookmark', id: selected.id, label: (selected.ai_title || selected.title || selected.id).slice(0, 180) }]
      : state.project !== 'all' ? [{ type: 'project', id: state.project, label: state.project }] : [] }));
    return () => { window.dispatchEvent(new CustomEvent('bookmark-pilot:agent-context', { detail: [] })); };
  }, [selected, state.project]);

  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Escape' && askOpen) { event.preventDefault(); setAskOpen(false); return; }
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k' && !event.altKey) {
        event.preventDefault();
        setFocusMode(false);
        if (!desktop && readerOpen) navigate({ bookmark: '', t: null }, 'replace');
        requestAnimationFrame(() => searchRef.current?.focus());
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, [askOpen, desktop, navigate, readerOpen]);

  useEffect(() => {
    const focusSearch = () => {
      setFocusMode(false);
      if (!desktop && readerOpen) navigate({ bookmark: '', t: null }, 'replace');
      requestAnimationFrame(() => searchRef.current?.focus());
    };
    window.addEventListener('bookmark-pilot:focus-search', focusSearch);
    return () => window.removeEventListener('bookmark-pilot:focus-search', focusSearch);
  }, [desktop, readerOpen, navigate]);

  useEffect(() => {
    // A failed live load must never replace the last successful offline snapshot.
    if (unavailable) return;
    let cancelled = false;

    const updateConnectivity = () => {
      if (cancelled) return;
      setOfflineState(state => ({ ...state, online: navigator.onLine }));
    };

    const onOfflineProgress = (event: Event) => {
      const data = (event as CustomEvent<Record<string, unknown>>).detail || {};
      const total = Number(data.total) || bookmarks.filter(item => item.has_video).length;
      const cached = Math.min(Number(data.ready) || 0, total);
      const failed = Number(data.failed) || 0;
      setOfflineState(state => ({
        ...state,
        cached,
        total,
        failed,
        preparing: cached < total && navigator.onLine,
        persistent: typeof data.persistent === 'boolean'
          ? data.persistent
          : state.persistent,
        usage: Number(data.usage) || state.usage,
        quota: Number(data.quota) || state.quota,
      }));
    };

    async function prepareOfflineLibrary() {
      try {
        await saveOfflineLibrarySnapshot(bookmarks, focus);
        const [storage, cacheStatus] = await Promise.all([
          requestPersistentOfflineStorage(),
          getOfflineVideoCacheStatus(bookmarks),
        ]);
        if (cancelled) return;
        setOfflineState(state => ({
          ...state,
          online: navigator.onLine,
          cached: cacheStatus.cached,
          snapshotReady: true,
          total: cacheStatus.total,
          persistent: storage.persistent,
          usage: storage.usage,
          quota: storage.quota,
          preparing: navigator.onLine && cacheStatus.cached < cacheStatus.total,
        }));

        if (navigator.onLine) {
          await cacheOfflineLibraryAssets(bookmarks);
          const refreshed = await getOfflineVideoCacheStatus(bookmarks);
          if (!cancelled) {
            setOfflineState(state => ({
              ...state,
              cached: refreshed.cached,
              total: refreshed.total,
              preparing: refreshed.cached < refreshed.total,
            }));
          }
        }
      } catch {
        if (!cancelled) {
          setOfflineState(state => ({
            ...state,
            online: navigator.onLine,
            preparing: false,
          }));
        }
      }
    }

    window.addEventListener('online', updateConnectivity);
    window.addEventListener('offline', updateConnectivity);
    window.addEventListener(
      'bookmark-pilot:offline-progress',
      onOfflineProgress as EventListener,
    );
    void prepareOfflineLibrary();

    return () => {
      cancelled = true;
      window.removeEventListener('online', updateConnectivity);
      window.removeEventListener('offline', updateConnectivity);
      window.removeEventListener(
        'bookmark-pilot:offline-progress',
        onOfflineProgress as EventListener,
      );
    };
  }, [bookmarks, focus, unavailable]);


  const projects = useMemo(() => [...new Set(bookmarks.flatMap(item => item.ai_related_projects ?? []))].sort(), [bookmarks]);
  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    bookmarks.forEach(item => bookmarkTags(item).forEach(tag => counts.set(tag, (counts.get(tag) ?? 0) + 1)));
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [bookmarks]);
  const types = useMemo(() => [...new Set(bookmarks.map(item => item.content_type).filter((value): value is string => !!value))].sort(), [bookmarks]);
  const chips: Array<{ key: keyof LibraryViewState; label: string }> = [
    ...(state.category !== 'all' ? [{ key: 'category' as const, label: categoryMeta(state.category).label }] : []),
    ...(state.tag !== 'all' ? [{ key: 'tag' as const, label: state.tag }] : []),
    ...(state.project !== 'all' ? [{ key: 'project' as const, label: state.project }] : []),
    ...(state.type !== 'all' ? [{ key: 'type' as const, label: state.type }] : []),
    ...(state.video !== 'all' ? [{ key: 'video' as const, label: VIDEO_STATES.find(item => item.id === state.video)!.label }] : []),
  ];
  const currentView = LIBRARY_VIEWS.find(item => item.id === state.view)!.label;
  const offlineReady = offlineState.snapshotReady && (offlineState.total === 0 || (offlineState.cached >= offlineState.total && offlineState.failed === 0));
  const filtered = chips.length > 0 || !!state.q || state.view !== 'all';
  function changeFilter(patch: Partial<LibraryViewState>) { navigate({ ...patch, bookmark: '', t: null }, 'push', true); }
  function clearFilters() { navigate({ ...DEFAULT_LIBRARY_VIEW, density: state.density }, 'push', true); }
  function closeReader() {
    if (desktop) {
      if (focusMode) setFocusMode(false);
      requestAnimationFrame(() => {
        const row = listRef.current?.querySelector<HTMLButtonElement>('[aria-current="true"]');
        row?.focus({ preventScroll: true });
      });
    } else if (window.history.state?.pilotReaderEntry) window.history.back();
    else navigate({ bookmark: '', t: null }, 'replace');
  }
  function downloadLibrary() {
    try {
      const records = exportableLibrary(bookmarks);
      const url = URL.createObjectURL(new Blob([JSON.stringify({ exported_at: new Date().toISOString(), scope: 'currently_loaded', count: records.length, bookmarks: records }, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url; link.download = 'bookmark-pilot-loaded-' + new Date().toISOString().slice(0, 10) + '.json';
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      setNotice('已準備 ' + records.length + ' 則已載入收藏的 JSON 下載。');
    } catch { setNotice('未能準備匯出檔案，請重試。'); }
  }

  return (
    <div className={'mail-library' + (readerOpen ? ' mail-reader-open' : '') + (askOpen ? ' mail-ask-open' : '')} data-density={state.density} data-focus={focusMode && desktop ? 'true' : 'false'} data-template="shadcn-mail-v3">
      <motion.section className="mail-list-pane" aria-label="收藏列表"
        inert={focusMode && desktop} aria-hidden={focusMode && desktop}
        initial={false} animate={{ opacity: focusMode && desktop ? 0 : 1 }}
        transition={{ duration: reduceMotion ? 0 : 0.18, ease: [0.2, 0.8, 0.2, 1] }}>
        <header className="mail-list-header">
          <h1>收藏庫</h1>
          <div className="mail-header-actions">
            <button ref={askTriggerRef} type="button" className="pilot-icon-button" aria-label="向整個收藏庫提問（Ask Library）" aria-expanded={askOpen} aria-controls="library-ask-panel" onClick={() => setAskOpen(value => !value)}><ChatCircle size={20} aria-hidden="true" /></button>
            <details className="mail-more">
              <summary className="pilot-icon-button" aria-label="更多收藏庫操作"><DotsThree size={24} aria-hidden="true" /></summary>
              <div className="mail-more-menu">
                <button className="pilot-button" type="button" onClick={downloadLibrary} disabled={unavailable || !bookmarks.length}><DownloadSimple size={18} aria-hidden="true" />匯出已載入收藏（JSON）</button>
                <a className="pilot-button" href="/api/library/export" download>下載完整 Markdown／Obsidian 匯出</a>
                <label htmlFor="library-density">列表密度</label>
                <select id="library-density" value={state.density} onChange={event => navigate({ density: event.target.value as LibraryViewState['density'] }, 'replace')}>
                  <option value="compact">緊湊</option><option value="comfortable">寬鬆</option>
                </select>
                <Link className="pilot-button" href="/offline">離線收藏與快取</Link>
              </div>
            </details>
          </div>
        </header>
        <div className="mail-quick-filters" aria-label="X 帳戶收藏篩選">
          <button type="button" aria-pressed={accountFilter==='all'} onClick={()=>setAccountFilter('all')}>兩個帳戶 · 全部</button>
          {xAccounts.map(account=><button key={account.id} type="button" aria-pressed={accountFilter===account.id}
            onClick={()=>setAccountFilter(account.id)}>@{account.username}</button>)}
        </div>
        <div className="mail-searchbar">
          <label className="mail-search" htmlFor="library-search"><MagnifyingGlass size={18} aria-hidden="true" />
            <input ref={searchRef} id="library-search" name="bookmark-search" type="search" autoComplete="off" placeholder="搜尋收藏、作者或網址…" value={searchInput.draft}
              onChange={event => setSearchInput({ route: state.q, draft: event.target.value })}
              onCompositionStart={() => setComposing(true)}
              onCompositionEnd={event => { setComposing(false); setSearchInput({ route: state.q, draft: event.currentTarget.value }); }}
              onKeyDown={event => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && !composing) { event.preventDefault(); navigate({ q: searchInput.draft, bookmark: '', t: null }, 'replace', true); } }}
              aria-label="搜尋收藏、作者或網址" disabled={unavailable} />
          </label>
          <Dialog.Root open={filtersOpen} onOpenChange={setFiltersOpen}>
            <Dialog.Trigger asChild><button className="pilot-icon-button mail-filter-trigger" type="button" aria-label={'篩選收藏' + (chips.length ? '，' + chips.length + ' 個條件' : '')}><SlidersHorizontal size={20} aria-hidden="true" />{chips.length > 0 && <span className="mail-filter-count">{chips.length}</span>}</button></Dialog.Trigger>
            <Dialog.Portal><Dialog.Overlay className="pilot-overlay" /><Dialog.Content className="pilot-dialog mail-filter-dialog">
              <div className="pilot-dialog-heading"><Dialog.Title>篩選收藏</Dialog.Title><Dialog.Close asChild><button className="pilot-icon-button" aria-label="關閉篩選"><X size={20} aria-hidden="true" /></button></Dialog.Close></div>
              <Dialog.Description>條件會一同套用；關閉後保留目前結果。</Dialog.Description>
              <div className="mail-filter-fields">
                <label>智慧分類<select name="view" value={state.view} onChange={event => changeFilter({ view: event.target.value as LibraryViewState['view'] })}>{LIBRARY_VIEWS.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
                <label>主題<select name="category" value={state.category} onChange={event => changeFilter({ category: event.target.value })}><option value="all">所有主題</option>{PARENT_CATEGORIES.map(value => <option key={value} value={value}>{categoryMeta(value).label}</option>)}</select></label>
                <label>標籤<select name="tag" value={state.tag} onChange={event => changeFilter({ tag: event.target.value })}><option value="all">所有標籤</option>{tags.map(([value, count]) => <option key={value} value={value}>{value}（{count}）</option>)}</select></label>
                <label>關聯項目<select name="project" value={state.project} onChange={event => changeFilter({ project: event.target.value })}><option value="all">所有項目</option>{projects.map(value => <option key={value}>{value}</option>)}</select></label>
                <label>內容類型<select name="type" value={state.type} onChange={event => changeFilter({ type: event.target.value })}><option value="all">所有類型</option>{types.map(value => <option key={value}>{value}</option>)}</select></label>
                <label>影片狀態<select name="video" value={state.video} onChange={event => changeFilter({ video: event.target.value })}>{VIDEO_STATES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</select></label>
              </div>
              {!!focus.length && <p className="pilot-help">目前關注：{focus.slice(0, 6).map(item => item.label).join('、')}</p>}
              <footer className="mail-filter-footer"><button className="pilot-button" type="button" onClick={clearFilters}>清除所有條件</button><Dialog.Close asChild><button className="pilot-button pilot-button-primary">查看 {visible.length} 則結果</button></Dialog.Close></footer>
            </Dialog.Content></Dialog.Portal>
          </Dialog.Root>
        </div>
        <div className="mail-quick-filters" aria-label="快速篩選收藏">
          <button type="button" aria-pressed={!filtered} onClick={clearFilters}>全部</button>
          <button type="button" aria-pressed={state.category === 'Technology'} onClick={() => changeFilter({ category: state.category === 'Technology' ? 'all' : 'Technology' })}>Technology</button>
          <button type="button" aria-pressed={state.category === 'Design'} onClick={() => changeFilter({ category: state.category === 'Design' ? 'all' : 'Design' })}>Design</button>
          <button type="button" aria-pressed={state.video === 'video'} onClick={() => changeFilter({ video: state.video === 'video' ? 'all' : 'video' })}>影片</button>
          <button type="button" aria-pressed={state.view === 'inbox'} onClick={() => changeFilter({ view: state.view === 'inbox' ? 'all' : 'inbox' })}>未讀</button>
        </div>
        <div className="mail-result-strip">
          <span role="status">{unavailable ? '未能載入' : visible.length + ' / ' + bookmarks.length + ' 已載入'}{!unavailable && totalStored !== null && <span> · 共 {totalStored} 篇</span>}<span className="mail-view-label"> · {currentView}</span></span>
          <label className="mail-sort"><span className="sr-only">收藏排序</span><select name="sort" value={state.sort} onChange={event => navigate({ sort: event.target.value as LibraryViewState['sort'] }, 'replace')}><option value="default">預設順序</option><option value="relevance">關聯性</option></select></label>
        </div>
        {chips.length > 0 && <div className="mail-filter-chips" aria-label="已套用篩選">{chips.map(chip => <button type="button" key={chip.key} onClick={() => changeFilter({ [chip.key]: 'all' })} aria-label={'移除篩選：' + chip.label}>{chip.label}<X size={12} aria-hidden="true" /></button>)}</div>}
        <div className="mail-list-scroll" ref={listRef} onScroll={() => { if (listRef.current) scrollByFilter.current.set(filterKey, listRef.current.scrollTop); }} tabIndex={-1}>
          {unavailable ? <div className="mail-empty" role="status"><WifiSlash size={28} aria-hidden="true" /><h2>暫時無法載入收藏</h2><p>重新連線後再試，或開啟這部裝置已儲存的離線副本。</p><Link className="pilot-button pilot-button-primary" href="/offline">開啟離線收藏</Link><a className="pilot-button" href="/library">重新載入</a></div>
          : !visible.length ? <div className="mail-empty"><BookmarkSimple size={28} aria-hidden="true" /><h2>{bookmarks.length ? '沒有符合條件的收藏' : '還沒有收藏'}</h2><p>{bookmarks.length ? '調整關鍵字或清除篩選，再查看收藏。' : '完成 X 連線及同步後，收藏會出現在這裡。'}</p>{filtered ? <button className="pilot-button" onClick={clearFilters}><ArrowCounterClockwise size={16} aria-hidden="true" />清除搜尋與篩選</button> : <Link className="pilot-button" href="/settings">查看連線設定</Link>}</div>
          : <ul className="mail-bookmark-list">{renderedRows}</ul>}
          {!unavailable && nextCursor && <div className="mail-page-more"><p className="pilot-help">目前搜尋及篩選已載入的 {bookmarks.length} 篇；更多收藏請載入下一頁。全庫證據檢索可用 Ask X。</p><button className="pilot-button" type="button" disabled={pageBusy} onClick={() => void loadMore()}>{pageBusy ? '載入中…' : '載入更多收藏'}</button></div>}
          {pageError && <p role="alert" className="pilot-notice is-error">{pageError}</p>}
        </div>
        <details className="mail-offline-status"><summary>{!offlineState.online ? '離線模式' : offlineReady ? '離線副本已備妥' : offlineState.preparing ? '正在準備離線副本' : '離線副本未齊備'}</summary><div><p>{offlineState.cached} / {offlineState.total} 段影片已儲存{offlineState.failed ? '；' + offlineState.failed + ' 段未能儲存' : ''}</p><p>{offlineState.persistent ? '已啟用持久儲存' : '快取可能由瀏覽器清除'}</p><Link href="/offline">查看離線收藏</Link></div></details>
      </motion.section>
      <motion.section className="mail-reader-pane" aria-label="收藏內容" inert={askOpen}
        initial={false}
        animate={{ opacity: desktop || readerOpen ? 1 : 0, x: desktop || readerOpen ? 0 : 14 }}
        transition={{ duration: reduceMotion ? 0 : 0.2, ease: [0.2, 0.8, 0.2, 1] }}>
        {selected ? <BookmarkReader key={selected.id} bookmark={selected} focus={focus} focusMode={focusMode && desktop} onToggleFocus={() => setFocusMode(value => !value)} initialSeekSeconds={state.t ?? undefined} autoPlayOnOpen={!!state.bookmark && state.t !== null} onClose={closeReader} />
        : <div className="mail-empty mail-reader-empty"><BookmarkSimple size={32} aria-hidden="true" /><h2>{state.bookmark ? '這則收藏目前未能載入' : '選取收藏開始閱讀'}</h2><p>{state.bookmark ? '收藏可能尚未載入或已變更。返回列表後再試。' : '原帖、分析、影片時間點與行動會顯示在這裡。'}</p>{state.bookmark && <button className="pilot-button" onClick={() => navigate({ bookmark: '', t: null }, 'replace')}>返回收藏列表</button>}</div>}
        {selected && <aside className="mail-focus-context" aria-label="目前收藏的研究脈絡">
          <h2>研究脈絡</h2><h3>分類</h3><p>{categoryMeta(selected.primary_category).label}{selected.primary_tag ? ' · ' + selected.primary_tag : ''}</p>
          <h3>建議行動</h3><p>{selected.suggested_action || '尚未提供建議'}</p>
          <h3>關聯項目</h3>{selected.ai_related_projects?.length ? selected.ai_related_projects.map(project => <a key={project} href={'/library?project=' + encodeURIComponent(project)}>{project}</a>) : <p>尚未連結項目</p>}
          {selected.ai_why_useful && <><h3>與目前工作的關係</h3><p>{selected.ai_why_useful}</p></>}
          <h3>來源</h3><a href={selected.source_url} target="_blank" rel="noreferrer">查看 X 原帖</a>
        </aside>}
      </motion.section>
      <section ref={askRef} id="library-ask-panel" className="mail-ask-panel" hidden={!askOpen} aria-label="Ask Library：整個收藏庫" onKeyDown={event => { if (event.key === 'Escape') { event.stopPropagation(); setAskOpen(false); } }}>
        <div className="mail-ask-heading"><div><h2>Ask Library</h2><p>搜尋整個收藏庫的證據與來源</p></div><button className="pilot-icon-button" aria-label="收起 Ask Library" onClick={() => setAskOpen(false)}><X size={20} aria-hidden="true" /></button></div>
        <AskLibrary onOpenEvidence={(bookmarkId, timestampSeconds) => {
          askOpenedEvidence.current = true;
          navigate({ bookmark: bookmarkId, t: typeof timestampSeconds === 'number' && Number.isFinite(timestampSeconds) ? Math.max(0, timestampSeconds) : null });
          setAskOpen(false);
        }} />
      </section>
      {notice && <div className="mail-notice" role="status">{notice}<button className="pilot-icon-button" aria-label="關閉提示" onClick={() => setNotice('')}><X size={16} aria-hidden="true" /></button></div>}
    </div>
  );
}
