import { describe, expect, it } from 'vitest';
import { DEFAULT_LIBRARY_VIEW, exportableLibrary, filterLibrary, readLibraryView, writeLibraryView } from '../lib/library-view';
import type { LibraryBookmark } from '../app/(app)/library/library-client';

const item = (id: string, patch: Partial<LibraryBookmark> = {}): LibraryBookmark => ({
  id, source_url: 'https://x.com/researcher/status/' + id, author: 'researcher',
  title: '鋼琴研究 ' + id, text: 'A source about piano and 記憶工作流程', topics: [],
  first_seen_at: '2026-10-18T12:00:00Z', published_at: null,
  primary_category: 'Music & Teaching', primary_tag: 'Piano', analysis_status: 'complete',
  taxonomy_confidence: .9, ...patch,
});

describe('Mail Library state and existing taxonomy contracts', () => {
  it('round-trips Chinese queries and every independent filter while keeping timestamp zero and unrelated params', () => {
    const next = writeLibraryView('utm_source=receipt&bookmark=one&t=0', {
      q: '中文 IME + piano', view: 'inbox', category: 'Music & Teaching', tag: 'Piano',
      project: 'D Festival', type: 'Tutorial', video: 'watched', sort: 'relevance', density: 'comfortable',
    });
    expect(new URLSearchParams(next).get('utm_source')).toBe('receipt');
    expect(readLibraryView(next)).toEqual({ q: '中文 IME + piano', view: 'inbox',
      category: 'Music & Teaching', tag: 'Piano', project: 'D Festival', type: 'Tutorial',
      video: 'watched', sort: 'relevance', density: 'comfortable', bookmark: 'one', t: 0 });
  });
  it('normalizes invalid route enums and timestamps without losing valid filter text', () => {
    expect(readLibraryView('view=sent&video=fake&sort=random&t=-1&tag=中文')).toEqual({ ...DEFAULT_LIBRARY_VIEW, tag: '中文' });
    expect(readLibraryView('t=Infinity').t).toBeNull();
    expect(readLibraryView('t=0.25').t).toBe(.25);
  });
  it('searches source URL, author and CJK without changing original records', () => {
    const rows = [item('one'), item('two', { author: 'Different', source_url: 'https://example.com/reference' })];
    expect(filterLibrary(rows, { ...DEFAULT_LIBRARY_VIEW, q: 'EXAMPLE.COM/reference' }, []).map(x => x.id)).toEqual(['two']);
    expect(filterLibrary(rows, { ...DEFAULT_LIBRARY_VIEW, q: 'different' }, []).map(x => x.id)).toEqual(['two']);
    expect(filterLibrary(rows, { ...DEFAULT_LIBRARY_VIEW, q: '記憶' }, [])).toHaveLength(2);
    expect(rows.map(x => x.id)).toEqual(['one', 'two']);
  });
  it('keeps Inbox unread and watched analysis-complete semantics independent of read state', () => {
    const rows = [item('unread', { reading_state: null, has_video: true, video_analysis_status: 'pending' }),
      item('read-analyzed', { reading_state: 'read', has_video: true, video_analysis_status: 'complete' })];
    expect(filterLibrary(rows, { ...DEFAULT_LIBRARY_VIEW, view: 'inbox' }, []).map(x => x.id)).toEqual(['unread']);
    expect(filterLibrary(rows, { ...DEFAULT_LIBRARY_VIEW, video: 'watched' }, []).map(x => x.id)).toEqual(['read-analyzed']);
    expect(filterLibrary(rows, { ...DEFAULT_LIBRARY_VIEW, view: 'inbox', video: 'watched' }, [])).toEqual([]);
  });
  it('keeps relevance Smart Views, original input order and independent tag/project/type predicates', () => {
    const rows = [item('unrelated', { primary_tag: 'Other' }), item('matched', { ai_related_projects: ['D Festival'], content_type: 'Tutorial' })];
    const focus = [{ label: 'Piano', kind: 'topic' as const, weight: 1 }];
    expect(filterLibrary(rows, { ...DEFAULT_LIBRARY_VIEW, view: 'hot-now' }, focus).map(x => x.id)).toEqual(['matched']);
    expect(filterLibrary(rows, { ...DEFAULT_LIBRARY_VIEW, project: 'D Festival', tag: 'Piano', type: 'Tutorial' }, focus).map(x => x.id)).toEqual(['matched']);
    expect(filterLibrary(rows, DEFAULT_LIBRARY_VIEW, focus)).toEqual(rows);
  });
  it('removes ephemeral playback credentials from a genuine loaded-record export without mutating state', () => {
    const row = item('private', { video_stream_token: 'test-ephemeral-not-a-real-token', retrieval_seek_seconds: 12 });
    const [exported] = exportableLibrary([row]);
    expect(exported).not.toHaveProperty('video_stream_token');
    expect(exported).not.toHaveProperty('retrieval_seek_seconds');
    expect(exported.source_url).toBe(row.source_url);
    expect(row.video_stream_token).toBe('test-ephemeral-not-a-real-token');
  });
});
