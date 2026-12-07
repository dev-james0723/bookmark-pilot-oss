import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { saveNotificationRules } from '../../../../lib/store';

export async function POST(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;
  const body = await request.json().catch(() => ({}));
  await saveNotificationRules({
    push_enabled: !!body.push_enabled,
    email_enabled: !!body.email_enabled,
    email_address: body.email_address ? String(body.email_address).slice(0, 320) : null,
    daily_digest: body.daily_digest !== false,
    weekly_review: body.weekly_review !== false,
    high_relevance_only: body.high_relevance_only !== false,
    resurfacing_enabled: body.resurfacing_enabled !== false,
    quiet_start: /^\d\d:\d\d$/.test(body.quiet_start || '') ? body.quiet_start : '23:00',
    quiet_end: /^\d\d:\d\d$/.test(body.quiet_end || '') ? body.quiet_end : '08:00',
  });
  return NextResponse.json({ ok: true });
}
