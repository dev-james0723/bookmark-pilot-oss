import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { deletePushSubscription, savePushSubscription } from '../../../../lib/store';

export async function POST(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;
  const body = await request.json().catch(() => ({}));
  const endpoint = String(body.endpoint || '');
  const p256dh = String(body.keys?.p256dh || '');
  const auth = String(body.keys?.auth || '');
  if (!endpoint.startsWith('https://') || !p256dh || !auth) {
    return NextResponse.json({ error: 'invalid-subscription' }, { status: 400 });
  }
  await savePushSubscription(
    { endpoint, p256dh, auth },
    request.headers.get('user-agent') || undefined,
  );
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;
  const body = await request.json().catch(() => ({}));
  const endpoint = String(body.endpoint || '');
  if (endpoint) await deletePushSubscription(endpoint);
  return NextResponse.json({ ok: true });
}
