import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../lib/owner-api';
import { watchSource } from '../../../lib/store';

export async function POST(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;
  const body = await request.json().catch(() => ({}));
  if (!['x_author','domain','repo'].includes(body.source_type)) {
    return NextResponse.json({ error: 'invalid-source-type' }, { status: 400 });
  }
  const key = String(body.source_key || '').trim().slice(0, 500);
  if (!key) return NextResponse.json({ error: 'source-key-required' }, { status: 400 });
  await watchSource({
    source_type: body.source_type,
    source_key: key,
    label: String(body.label || key).slice(0, 500),
    enabled: body.enabled !== false,
  });
  return NextResponse.json({ ok: true });
}
