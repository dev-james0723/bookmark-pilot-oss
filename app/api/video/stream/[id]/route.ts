import { NextRequest } from 'next/server';
import { getBookmarkVideoMedia } from '../../../../../lib/store';
import { verifyVideoStreamToken } from '../../../../../lib/video-stream';

export const runtime = 'nodejs';
export const maxDuration = 300;

type Variant = {
  bit_rate?: number | string | null;
  content_type?: string | null;
  url?: string | null;
};

function isVariant(value: unknown): value is Variant {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const variant = value as Record<string, unknown>;
  return typeof variant.url === 'string'
    && (variant.content_type == null || typeof variant.content_type === 'string')
    && (variant.bit_rate == null || typeof variant.bit_rate === 'number' || typeof variant.bit_rate === 'string');
}

function selectMp4(media: unknown[]) {
  const variants = media.flatMap(item => {
    if (!item || typeof item !== 'object' || !('variants' in item)) return [];
    return Array.isArray(item.variants) ? item.variants : [];
  }).filter(isVariant);
  const mp4 = variants
    .filter(v => typeof v.url === 'string' && (!v.content_type || v.content_type.includes('video/mp4')))
    .sort((a, b) => Number(b.bit_rate || 0) - Number(a.bit_rate || 0));
  return mp4.find(v => Number(v.bit_rate || 0) <= 1_500_000) ?? mp4[mp4.length - 1] ?? null;
}

function safeTwitterVideoUrl(value: string | null | undefined) {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.hostname !== 'video.twimg.com') return null;
    return url;
  } catch {
    return null;
  }
}

async function stream(
  request: NextRequest,
  params: Promise<{ id: string }>,
  headOnly = false,
) {
  const { id } = await params;
  const token = request.nextUrl.searchParams.get('token');
  if (!verifyVideoStreamToken(id, token)) {
    return new Response('Forbidden', { status: 403 });
  }

  const bookmark = await getBookmarkVideoMedia(id);
  if (!bookmark?.has_video || !Array.isArray(bookmark.media)) {
    return new Response('Not found', { status: 404 });
  }

  const variant = selectMp4(bookmark.media);
  const source = safeTwitterVideoUrl(variant?.url ?? null);
  if (!source) return new Response('Video source unavailable', { status: 404 });

  const headers: Record<string, string> = {};
  const range = request.headers.get('range');
  if (range) headers.Range = range;

  const upstream = await fetch(source, {
    method: headOnly ? 'HEAD' : 'GET',
    headers,
    cache: 'no-store',
    signal: request.signal,
  });

  const responseHeaders = new Headers();
  for (const name of [
    'content-type',
    'content-length',
    'content-range',
    'accept-ranges',
    'etag',
    'last-modified',
  ]) {
    const value = upstream.headers.get(name);
    if (value) responseHeaders.set(name, value);
  }

  responseHeaders.set('Cache-Control', 'private, max-age=3600');
  responseHeaders.set('Content-Disposition', 'inline');

  return new Response(headOnly ? null : upstream.body, {
    status: upstream.status,
    headers: responseHeaders,
  });
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return stream(request, context.params, false);
}

export async function HEAD(
  request: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  return stream(request, context.params, true);
}
