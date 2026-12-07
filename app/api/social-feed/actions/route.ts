import { NextRequest, NextResponse } from 'next/server';
import { feedPage } from '../../../../lib/feed-page';
import { feedSecretHash } from '../../../../lib/social-feed';
import { captureOwnerShare, listOwnerShares } from '../../../../lib/store';

export const runtime = 'nodejs';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function respond(body: unknown, status = 200) {
  return NextResponse.json(body, {status,headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
}
function bearer(request: NextRequest) {
  const match = /^Bearer ([A-Za-z0-9_-]{50,110})$/.exec(request.headers.get('authorization') || '');
  return match && feedSecretHash(match[1]);
}

export async function POST(request: NextRequest) {
  const hash = bearer(request);
  if (!hash) return respond({error:'share-not-authorized'},403);
  if (request.headers.get('content-type')?.split(';')[0] !== 'application/json') return respond({error:'json-only'},415);
  const raw = await request.text();
  if (raw.length > 300) return respond({error:'input-too-large'},413);
  let body;
  try { body = JSON.parse(raw); } catch { return respond({error:'invalid-json'},400); }
  if (!body || typeof body !== 'object' || Object.keys(body).length !== 2 ||
      typeof body.eventId !== 'string' || !uuid.test(body.eventId) ||
      typeof body.postId !== 'string' || !/^[0-9]{1,25}$/.test(body.postId)) return respond({error:'invalid-share'},400);
  try {
    const status = await captureOwnerShare(hash,body.eventId,body.postId);
    if (status === 'denied') return respond({error:'share-not-authorized'},403);
    if (status === 'conflict') return respond({error:'event-id-conflict'},409);
    if (status !== 'accepted' && status !== 'replayed') throw new Error('unknown-receipt');
    return respond({eventId:body.eventId,status},status === 'accepted' ? 201 : 200);
  } catch { return respond({error:'action-store-unavailable'},503); }
}

export async function GET(request: NextRequest) {
  const hash = bearer(request);
  if (!hash) return respond({error:'reader-not-authorized'},403);
  const cursor = request.nextUrl.searchParams.get('cursor');
  if (cursor !== null && !/^[0-9]{1,18}$/.test(cursor)) return respond({error:'invalid-cursor'},400);
  try {
    const rows = await listOwnerShares(hash,cursor || '0');
    if (rows === null) return respond({error:'reader-not-authorized'},403);
    const page=feedPage(rows,8,900*1024,row=>({
      schemaVersion:1,eventId:row.event_id,postId:row.post_id,sourceUrl:'https://x.com/i/status/'+row.post_id,
      source:'ios_share',intent:'adopt_capability',receivedAt:row.received_at,
      authorization:{scope:'share_execute',ownerId:row.owner_user_id,grantId:row.grant_id},item:row.item,
    }));
    return respond({schemaVersion:1,events:page.items,nextCursor:page.last?.seq??cursor,hasMore:page.hasMore});
  } catch { return respond({error:'action-feed-unavailable'},503); }
}
