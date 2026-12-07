import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { retrieveLibraryEvidence } from '../../../../lib/library-retrieval';
import { deterministicAnswer, videoEvidenceHref } from '../../../../lib/library-evidence';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;

  const body = await request.json().catch(() => ({}));
  const query = String(body.query || '').trim().slice(0, 500);
  if (!query) return NextResponse.json({ error: 'query-required' }, { status: 400 });

  const result = await retrieveLibraryEvidence(query, {
    limit: Math.min(20, Math.max(1, Number(body.limit) || 8)),
    project: typeof body.project === 'string' ? body.project.slice(0, 120) : undefined,
    contentType: typeof body.content_type === 'string' ? body.content_type.slice(0, 80) : undefined,
    videoOnly: !!body.video_only,
  });
  const evidence = result.evidence.map(row => ({ ...row,
    timestamp_seconds: row.start_seconds, internal_url: videoEvidenceHref(row), why_relevant: row.reason }));
  return NextResponse.json({
    query, mode: result.mode, answer: deterministicAnswer(evidence), evidence,library:result.library,
  });
}
