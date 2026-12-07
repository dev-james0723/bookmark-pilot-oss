import { NextResponse } from 'next/server';
import { collectDashboardTelemetry } from '../../../../lib/integrations/ocs-dashboard';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Open Cognitive Stack (C14) Capability Health & Runtime Telemetry endpoint.
 * Exposes non-sensitive operational status only — never returns tokens, secrets, or private bookmark text.
 */
export async function GET() {
  const telemetry = collectDashboardTelemetry();
  return NextResponse.json(telemetry, {
    status: 200,
    headers: {
      'Cache-Control': 'private, no-store',
      'Referrer-Policy': 'no-referrer',
    },
  });
}
