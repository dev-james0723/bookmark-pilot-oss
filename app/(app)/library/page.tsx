import { Suspense } from 'react';
import { getStoredBookmark, listFocusSignals, listStoredBookmarkPage } from '../../../lib/store';
import { createVideoStreamToken } from '../../../lib/video-stream';
import { LibraryClient, type LibraryBookmark } from './library-client';

export const dynamic = 'force-dynamic';

export default async function Library({ searchParams }: { searchParams?: Promise<{ bookmark?: string }> } = {}) {
  let bookmarks: LibraryBookmark[] = [];
  let focus: Array<{ label: string; kind: 'project' | 'topic'; weight: number }> = [];
  let error = '';
  let nextCursor: string | null = null;
  let totalStored: number | null = null;

  try {
    const [page, signals] = await Promise.all([
      listStoredBookmarkPage(null, 100, 'desc'),
      listFocusSignals(),
    ]);
    bookmarks = page.data as LibraryBookmark[];
    focus = signals;
    nextCursor = page.next_cursor;
    totalStored = page.total_count;
    const params = await searchParams;
    if (params?.bookmark && /^[a-zA-Z0-9_-]{1,160}$/.test(params.bookmark) && !bookmarks.some(row => row.id === params.bookmark)) {
      const cited = await getStoredBookmark(params.bookmark);
      if (cited) bookmarks.push(cited as LibraryBookmark);
    }
    bookmarks = bookmarks.map(item => item.has_video
      ? { ...item, video_stream_token: createVideoStreamToken(item.id) }
      : item);
  } catch {
    error = 'Live bookmark storage is temporarily unavailable.';
  }

  return (
    <Suspense fallback={<div className="mail-loading" role="status" aria-label="正在載入收藏"><h1>收藏庫</h1><div className="mail-skeleton" /><div className="mail-skeleton" /><div className="mail-skeleton" /></div>}>
      <LibraryClient bookmarks={bookmarks} nextCursor={nextCursor} totalStored={totalStored} focus={focus} unavailable={!!error} />
    </Suspense>
  );
}
