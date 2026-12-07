import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { listFocusSignals, listStoredBookmarks } from '../../../../lib/store';
import { createVideoStreamToken } from '../../../../lib/video-stream';
import type { BookmarkRecord } from '../../../../lib/agent-x/contracts';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;

  const [bookmarks, focus] = await Promise.all([
    listStoredBookmarks(1000),
    listFocusSignals(),
  ]);

  const withTokens = bookmarks.map((item: BookmarkRecord) => item?.has_video
    ? { ...item, video_stream_token: createVideoStreamToken(String(item.id)) }
    : item);

  return NextResponse.json({
    savedAt: new Date().toISOString(),
    bookmarks: withTokens,
    focus,
  }, {
    headers: {
      'Cache-Control': 'private, no-store',
    },
  });
}
