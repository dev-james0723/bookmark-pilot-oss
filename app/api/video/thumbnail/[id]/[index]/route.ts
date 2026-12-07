import { NextRequest, NextResponse } from 'next/server';
import { getBookmarkVideoMedia, signVideoThumbnail } from '../../../../../../lib/store';
import { verifyVideoStreamToken } from '../../../../../../lib/video-stream';

export const runtime = 'nodejs';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string; index: string }> },
) {
  const { id, index: rawIndex } = await context.params;
  const token = request.nextUrl.searchParams.get('token');
  if (!verifyVideoStreamToken(id, token)) {
    return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  }

  const index = Number(rawIndex);
  if (!Number.isInteger(index) || index < 0 || index > 20) {
    return NextResponse.json({ error: 'invalid-index' }, { status: 400 });
  }

  const bookmark = await getBookmarkVideoMedia(id);
  const moments = Array.isArray(bookmark?.video_key_moments)
    ? bookmark.video_key_moments
    : [];
  const path = moments[index]?.thumbnail_path;
  if (typeof path !== 'string' || !path.startsWith(id + '/moments/')) {
    return NextResponse.json({ error: 'thumbnail-not-found' }, { status: 404 });
  }

  const signedUrl = await signVideoThumbnail(id, path);
  if (!signedUrl) {
    return NextResponse.json({ error: 'thumbnail-sign-failed' }, { status: 503 });
  }

  return NextResponse.redirect(signedUrl, {
    status: 307,
    headers: {
      'Cache-Control': 'private, max-age=300',
    },
  });
}
