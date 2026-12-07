import { describe, expect, it } from 'vitest';
import {
  countChanged,
  prepareBookmarkRows,
  type ExistingBookmark,
} from '../supabase/functions/bookmark-pilot-store/logic';

describe('bookmark persistence', () => {
  it('preserves first_seen_at for existing rows while updating last_seen_at', () => {
    const rows = prepareBookmarkRows(
      [{
        id: '1',
        source_url: 'https://x.com/i/status/1',
        author: '',
        title: 'A',
        text: 'new',
        topics: ['design'],
        first_seen_at: '2026-09-24T14:00:00.000Z',
        observed_at: '2026-09-24T15:00:00.000Z',
        published_at: null,
        coverage: 'post-only',
        content_hash: 'newhash',
        links: [],
        analysis_status: 'pending',
      }],
      [{
        id: '1',
        content_hash: 'oldhash',
        manual_classification: false,
        topics: ['old'],
        first_seen_at: '2026-09-24T13:00:00.000Z',
      }],
    );
    expect(rows[0].first_seen_at).toBe('2026-09-24T13:00:00.000Z');
    expect(rows[0].last_seen_at).toBe('2026-09-24T15:00:00.000Z');
  });

  it('does not requeue unchanged completed bookmarks for AI analysis', () => {
    const rows = prepareBookmarkRows(
      [{
        id: '1',
        source_url: 'https://x.com/i/status/1',
        author: '',
        title: 'A',
        text: 'same',
        topics: ['design'],
        first_seen_at: '2026-09-24T14:00:00.000Z',
        observed_at: '2026-09-25T15:00:00.000Z',
        published_at: null,
        coverage: 'post-only',
        content_hash: 'samehash',
        links: [],
        analysis_status: 'pending',
      }],
      [{
        id: '1',
        content_hash: 'samehash',
        manual_classification: false,
        topics: ['design'],
        first_seen_at: '2026-09-24T13:00:00.000Z',
        analysis_status: 'complete',
      }],
    );
    expect(rows[0].analysis_status).toBe('complete');
  });

  it('requeues a bookmark when its source content changes', () => {
    const rows = prepareBookmarkRows(
      [{
        id: '1',
        source_url: 'https://x.com/i/status/1',
        author: '',
        title: 'A',
        text: 'changed',
        topics: ['design'],
        first_seen_at: '2026-09-24T14:00:00.000Z',
        observed_at: '2026-09-25T15:00:00.000Z',
        published_at: null,
        coverage: 'post-only',
        content_hash: 'newhash',
        links: [],
        analysis_status: 'pending',
      }],
      [{
        id: '1',
        content_hash: 'oldhash',
        manual_classification: false,
        topics: ['design'],
        first_seen_at: '2026-09-24T13:00:00.000Z',
        analysis_status: 'complete',
      }],
    );
    expect(rows[0].analysis_status).toBe('pending');
  });
});

it('preserves completed AI analysis when source content is unchanged', () => {
  const rows = prepareBookmarkRows(
    [{
      id: '2',
      source_url: 'https://x.com/i/status/2',
      author: '',
      title: 'A',
      text: 'same',
      topics: ['design'],
      first_seen_at: '2026-09-24T14:00:00.000Z',
      observed_at: '2026-09-24T15:00:00.000Z',
      published_at: null,
      coverage: 'post-only',
      content_hash: 'samehash',
      links: [],
      analysis_status: 'pending',
    }],
    [{
      id: '2',
      content_hash: 'samehash',
      manual_classification: false,
      topics: ['design'],
      first_seen_at: '2026-09-24T13:00:00.000Z',
      analysis_status: 'complete',
    }],
  );
  expect(rows[0].analysis_status).toBe('complete');
});

it('resets AI analysis only when source content changes', () => {
  const rows = prepareBookmarkRows(
    [{
      id: '3',
      source_url: 'https://x.com/i/status/3',
      author: '',
      title: 'A',
      text: 'changed',
      topics: ['ai'],
      first_seen_at: '2026-09-24T14:00:00.000Z',
      observed_at: '2026-09-24T15:00:00.000Z',
      published_at: null,
      coverage: 'post-only',
      content_hash: 'newhash',
      links: [],
      analysis_status: 'pending',
    }],
    [{
      id: '3',
      content_hash: 'oldhash',
      manual_classification: false,
      topics: ['ai'],
      first_seen_at: '2026-09-24T13:00:00.000Z',
      analysis_status: 'complete',
    }],
  );
  expect(rows[0].analysis_status).toBe('pending');
  expect(rows[0].ai_summary).toBeNull();
});

it('queues Watch It only when media becomes a video', () => {
  const rows = prepareBookmarkRows(
    [{
      id: 'video-1',
      source_url: 'https://x.com/i/status/4',
      author: '',
      title: 'Video',
      text: 'same',
      topics: ['video'],
      first_seen_at: '2026-09-24T14:00:00.000Z',
      observed_at: '2026-09-25T15:00:00.000Z',
      published_at: null,
      coverage: 'post-only',
      content_hash: 'samehash',
      links: [],
      media: [{ type: 'video' }],
      has_video: true,
      video_analysis_status: 'pending',
      analysis_status: 'complete',
    }],
    [{
      id: 'video-1',
      content_hash: 'samehash',
      manual_classification: false,
      topics: ['video'],
      first_seen_at: '2026-09-24T13:00:00.000Z',
      analysis_status: 'complete',
      has_video: false,
      video_analysis_status: 'not_video',
    }],
  );
  expect(rows[0].has_video).toBe(true);
  expect(rows[0].video_analysis_status).toBe('pending');
  expect(rows[0].analysis_status).toBe('complete');
});


it('preserves existing non-null AI metadata during unchanged bookmark sync', () => {
  const rows = prepareBookmarkRows(
    [{
      id: 'preserve-ai',
      source_url: 'https://x.com/i/status/preserve-ai',
      author: 'author',
      title: 'Same',
      text: 'same',
      topics: ['ai'],
      first_seen_at: '2026-09-24T14:00:00.000Z',
      observed_at: '2026-09-26T09:00:00.000Z',
      published_at: null,
      coverage: 'post-only',
      content_hash: 'samehash',
      links: [],
      analysis_status: 'pending',
    }],
    [{
      id: 'preserve-ai',
      content_hash: 'samehash',
      manual_classification: false,
      topics: ['ai'],
      first_seen_at: '2026-09-24T13:00:00.000Z',
      analysis_status: 'complete',
      ai_tags: ['design'],
      ai_related_projects: ['Bookmark Pilot'],
      ai_summary: 'Keep me',
      category_path: ['AI'],
      video_key_moments: [],
      video_tags: [],
    }],
  );

  expect(rows[0].analysis_status).toBe('complete');
  expect(rows[0].ai_tags).toEqual(['design']);
  expect(rows[0].ai_related_projects).toEqual(['Bookmark Pilot']);
  expect(rows[0].ai_summary).toBe('Keep me');
});


it('normalizes legacy null non-nullable metadata during unchanged sync', () => {
  const rows = prepareBookmarkRows(
    [{
      id: 'legacy-null',
      source_url: 'https://x.com/i/status/legacy-null',
      author: 'author',
      title: 'Same',
      text: 'same',
      topics: ['ai'],
      first_seen_at: '2026-09-24T14:00:00.000Z',
      observed_at: '2026-09-27T09:00:00.000Z',
      published_at: null,
      coverage: 'post-only',
      content_hash: 'samehash',
      links: [],
      media: [],
      has_video: false,
      video_analysis_status: 'not_video',
      analysis_status: 'pending',
    }],
    [{
      id: 'legacy-null',
      content_hash: 'samehash',
      manual_classification: false,
      topics: ['ai'],
      first_seen_at: '2026-09-24T13:00:00.000Z',
      analysis_status: 'complete',
      ai_tags: null,
      ai_related_projects: null,
      category_path: null,
      projects: null,
      video_key_moments: null,
      video_tags: null,
      media: null,
    } as unknown as ExistingBookmark],
  );

  expect(rows[0].analysis_status).toBe('complete');
  expect(rows[0].ai_tags).toEqual([]);
  expect(rows[0].ai_related_projects).toEqual([]);
  expect(rows[0].category_path).toEqual([]);
  expect(rows[0].projects).toEqual([]);
  expect(rows[0].video_key_moments).toEqual([]);
  expect(rows[0].video_tags).toEqual([]);
  expect(rows[0].media).toEqual([]);
});

it('clears stale AI taxonomy together with summary when source content changes', () => {
  const rows = prepareBookmarkRows(
    [{
      id: 'taxonomy-reset',
      source_url: 'https://x.com/i/status/taxonomy-reset',
      author: 'author',
      title: 'Changed',
      text: 'changed source text',
      topics: ['development'],
      first_seen_at: '2026-09-24T14:00:00.000Z',
      observed_at: '2026-09-27T09:00:00.000Z',
      published_at: null,
      coverage: 'post-only',
      content_hash: 'newhash',
      links: [],
      media: [],
      has_video: false,
      video_analysis_status: 'not_video',
      analysis_status: 'pending',
    }],
    [{
      id: 'taxonomy-reset',
      content_hash: 'oldhash',
      manual_classification: false,
      topics: ['ai'],
      first_seen_at: '2026-09-24T13:00:00.000Z',
      analysis_status: 'complete',
      ai_summary: 'old summary',
      ai_tags: ['old'],
      ai_related_projects: ['Bookmark Pilot'],
      primary_category: 'Technology',
      primary_tag: 'Old topic',
      category_path: ['Technology', 'Old topic'],
      content_type: 'Reference',
      suggested_action: 'Reference',
      taxonomy_confidence: 0.9,
      media: [],
    } as unknown as ExistingBookmark],
  );

  expect(rows[0].analysis_status).toBe('pending');
  expect(rows[0].ai_summary).toBeNull();
  expect(rows[0].ai_tags).toEqual([]);
  expect(rows[0].ai_related_projects).toEqual([]);
  expect(rows[0].primary_category).toBeNull();
  expect(rows[0].primary_tag).toBeNull();
  expect(rows[0].category_path).toEqual([]);
  expect(rows[0].content_type).toBeNull();
  expect(rows[0].suggested_action).toBeNull();
  expect(rows[0].taxonomy_confidence).toBeNull();
});

it('requeues Watch It and clears stale video output when X media identity changes', () => {
  const rows = prepareBookmarkRows(
    [{
      id: 'video-change',
      source_url: 'https://x.com/i/status/video-change',
      author: 'author',
      title: 'Video',
      text: 'same text',
      topics: ['video'],
      first_seen_at: '2026-09-24T14:00:00.000Z',
      observed_at: '2026-09-27T09:00:00.000Z',
      published_at: null,
      coverage: 'post-only',
      content_hash: 'samehash',
      links: [],
      media: [{ media_key: 'new-media', type: 'video', duration_ms: 9000 }],
      has_video: true,
      video_analysis_status: 'pending',
      analysis_status: 'pending',
    }],
    [{
      id: 'video-change',
      content_hash: 'samehash',
      manual_classification: false,
      topics: ['video'],
      first_seen_at: '2026-09-24T13:00:00.000Z',
      analysis_status: 'complete',
      has_video: true,
      video_analysis_status: 'complete',
      media: [{ media_key: 'old-media', type: 'video', duration_ms: 9000 }],
      video_summary: 'stale',
      video_key_moments: [{ timestamp: '00:02' }],
      video_tags: ['old'],
    } as unknown as ExistingBookmark],
  );

  expect(rows[0].analysis_status).toBe('complete');
  expect(rows[0].video_analysis_status).toBe('pending');
  expect(rows[0].video_summary).toBeNull();
  expect(rows[0].video_key_moments).toEqual([]);
  expect(rows[0].video_tags).toEqual([]);
});


it('counts changed media as a sync change even when post text hash is unchanged', () => {
  const incoming = [{
    id: 'media-count',
    source_url: 'https://x.com/i/status/media-count',
    author: 'author',
    title: 'Video',
    text: 'same text',
    topics: ['video'],
    first_seen_at: '2026-09-24T14:00:00.000Z',
    observed_at: '2026-09-27T09:00:00.000Z',
    published_at: null,
    coverage: 'post-only',
    content_hash: 'samehash',
    links: [],
    media: [{ media_key: 'new-media', type: 'video', duration_ms: 9000 }],
    has_video: true,
    video_analysis_status: 'pending',
    analysis_status: 'pending',
  }];

  const existing = [{
    id: 'media-count',
    content_hash: 'samehash',
    manual_classification: false,
    topics: ['video'],
    first_seen_at: '2026-09-24T13:00:00.000Z',
    media: [{ media_key: 'old-media', type: 'video', duration_ms: 9000 }],
  } as unknown as ExistingBookmark];

  expect(countChanged(incoming, existing)).toBe(1);
});
