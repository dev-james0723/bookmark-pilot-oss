import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../lib/owner-api';
import { createAction, updateAction } from '../../../lib/store';

export async function POST(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;
  const body = await request.json().catch(() => ({}));
  const allowed = new Set(['task','project_note','implementation','prompt','research_question','send_to_agent']);
  if (!allowed.has(body.action_type)) {
    return NextResponse.json({ error: 'invalid-action-type' }, { status: 400 });
  }
  const data = await createAction({
    bookmark_id: body.bookmark_id || null,
    action_type: body.action_type,
    target_project: body.target_project || null,
    notes: String(body.notes || '').slice(0, 4000),
  });
  return NextResponse.json({ data });
}

export async function PATCH(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;
  const body = await request.json().catch(() => ({}));
  if (!['open','done','archived'].includes(body.status)) {
    return NextResponse.json({ error: 'invalid-status' }, { status: 400 });
  }
  await updateAction(String(body.id || ''), body.status);
  return NextResponse.json({ ok: true });
}
