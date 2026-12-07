import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { runProactiveLibrary } from '../../../../lib/proactive';

export const runtime = 'nodejs';
export const maxDuration = 300;

export async function POST(request: NextRequest) {
  const owner = requireOwnerApi(request);
  if ('response' in owner) return owner.response;
  try {
    return NextResponse.json(await runProactiveLibrary(new Date()));
  } catch (error) {
    return NextResponse.json({
      error: error instanceof Error ? error.message : 'intelligence-failed',
    }, { status: 503 });
  }
}
