import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../lib/owner-api';
import { saveDecision } from '../../../lib/store';

export async function POST(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;
  const body = await request.json().catch(() => ({}));
  const subject = String(body.subject || '').trim().slice(0, 500);
  const decision = String(body.decision || '').trim().slice(0, 1000);
  if (!subject || !decision) {
    return NextResponse.json({ error: 'subject-and-decision-required' }, { status: 400 });
  }
  const data = await saveDecision({
    bookmark_id: body.bookmark_id || null,
    subject,
    decision,
    reason: String(body.reason || '').slice(0, 4000),
  });
  return NextResponse.json({ data });
}
