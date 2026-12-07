import { relevanceScore, smartViewMatch, type FocusSignal, type SmartView } from './taxonomy';
import type { LibraryBookmark } from '../app/(app)/library/library-client';

export const LIBRARY_VIEWS: Array<{ id: SmartView; label: string }> = [
  { id: 'all', label: '全部收藏' }, { id: 'inbox', label: '未讀' },
  { id: 'for-you', label: '為你精選' }, { id: 'hot-now', label: '高度相關' },
  { id: 'try-next', label: '下一步嘗試' }, { id: 'needs-review', label: '待整理' },
];
export const VIDEO_STATES = [
  { id: 'all', label: '所有媒體' }, { id: 'video', label: '有影片' },
  { id: 'watched', label: '影片分析完成' }, { id: 'pending', label: '影片待分析／處理中' },
  { id: 'unavailable', label: '影片無法取得／分析失敗' },
];
export type LibraryViewState = {
  view: SmartView; category: string; tag: string; project: string; type: string;
  video: string; q: string; sort: 'default' | 'relevance';
  density: 'compact' | 'comfortable'; bookmark: string; t: number | null;
};
export const DEFAULT_LIBRARY_VIEW: LibraryViewState = {
  view: 'all', category: 'all', tag: 'all', project: 'all', type: 'all', video: 'all',
  q: '', sort: 'default', density: 'compact', bookmark: '', t: null,
};

export function readLibraryView(search: string | URLSearchParams): LibraryViewState {
  const p = typeof search === 'string' ? new URLSearchParams(search) : search;
  const view = p.get('view');
  const timestamp = p.get('t');
  const seconds = timestamp === null || timestamp.trim() === '' ? NaN : Number(timestamp);
  return {
    view: LIBRARY_VIEWS.some(item => item.id === view) ? view as SmartView : 'all',
    category: p.get('category') || 'all', tag: p.get('tag') || 'all',
    project: p.get('project') || 'all', type: p.get('type') || 'all',
    video: VIDEO_STATES.some(item => item.id === p.get('video')) ? p.get('video')! : 'all',
    q: p.get('q') || '', sort: p.get('sort') === 'relevance' ? 'relevance' : 'default',
    density: p.get('density') === 'comfortable' ? 'comfortable' : 'compact',
    bookmark: p.get('bookmark') || '', t: Number.isFinite(seconds) && seconds >= 0 ? seconds : null,
  };
}

export function writeLibraryView(search: string, patch: Partial<LibraryViewState>) {
  const params = new URLSearchParams(search);
  const next = { ...readLibraryView(params), ...patch };
  for (const key of Object.keys(DEFAULT_LIBRARY_VIEW) as Array<keyof LibraryViewState>) {
    const value = next[key];
    if (value === DEFAULT_LIBRARY_VIEW[key] || value === null || value === '') params.delete(key);
    else params.set(key, String(value));
  }
  return params.toString();
}

export function bookmarkTags(item: LibraryBookmark): string[] {
  const values: unknown[] = [item.primary_tag, ...(Array.isArray(item.ai_tags) ? item.ai_tags : []),
    ...(Array.isArray(item.video_tags) ? item.video_tags : [])];
  return [...new Set(values.filter((value): value is string => typeof value === 'string' && !!value.trim()).map(value => value.trim()))];
}

export function filterLibrary(bookmarks: LibraryBookmark[], state: LibraryViewState, focus: FocusSignal[]) {
  const needle = state.q.trim().toLocaleLowerCase();
  const rows = bookmarks.filter(item => {
    if (!smartViewMatch(item, state.view, focus)) return false;
    if (state.category !== 'all' && item.primary_category !== state.category) return false;
    if (state.tag !== 'all' && !bookmarkTags(item).includes(state.tag)) return false;
    if (state.project !== 'all' && !(item.ai_related_projects ?? []).includes(state.project)) return false;
    if (state.type !== 'all' && item.content_type !== state.type) return false;
    if (state.video === 'video' && !item.has_video) return false;
    if (state.video === 'watched' && item.video_analysis_status !== 'complete') return false;
    if (state.video === 'pending' && !['pending', 'processing'].includes(item.video_analysis_status || '')) return false;
    if (state.video === 'unavailable' && !['unavailable', 'failed'].includes(item.video_analysis_status || '')) return false;
    return !needle || [item.title, item.ai_title, item.primary_tag, item.ai_summary, item.video_summary,
      item.text, item.author, item.source_url, ...(item.ai_tags ?? []), ...(item.video_tags ?? [])]
      .filter(Boolean).join(' ').toLocaleLowerCase().includes(needle);
  });
  if (state.sort === 'relevance' || state.view === 'for-you' || state.view === 'hot-now') {
    return [...rows].sort((a, b) => relevanceScore(b, focus) - relevanceScore(a, focus));
  }
  return rows;
}

/** Export only currently loaded records, with temporary playback credentials removed. */
export function exportableLibrary(bookmarks: LibraryBookmark[]) {
  return bookmarks.map(bookmark => {
    const record = { ...bookmark };
    delete record.video_stream_token;
    delete record.retrieval_seek_seconds;
    return record;
  });
}
