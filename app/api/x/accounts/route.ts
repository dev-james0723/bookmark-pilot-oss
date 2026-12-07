import { NextRequest, NextResponse } from 'next/server';
import { requireAgentOwner } from '../../../../lib/agent-x/api';
import { listStoredXAccounts } from '../../../../lib/store';
import { loadOwnerXMonitoringPolicy } from '../../../../lib/x-multi';

export const runtime='nodejs';

/** Owner-only metadata. Never return OAuth tokens or private bookmark text. */
export async function GET(request:NextRequest) {
  const owner=requireAgentOwner(request);
  if ('response' in owner) return owner.response;
  try {
    const accounts=await listStoredXAccounts();
    const config=await loadOwnerXMonitoringPolicy();
    return NextResponse.json({
      accounts:accounts.map(a=>({
        id:a.user_id,username:a.username,enabled:a.enabled,
        linkedAt:a.linked_at,
        lastSuccessAt:a.sync?.last_success_at??null,
        lastError:a.sync?.last_error??null,
        cursorActive:Boolean(a.sync&&!a.sync.bootstrap_complete),
        savedCount:a.sync?.synced_count??0,
      })),
      accountLimit:2,
      monitoringEnabled:config.enabled && config.billingApproved &&
        config.providerSpendGuardConfirmed && config.requestCapPerDay>0,
      monitoringGate:!config.enabled?'disabled':
        !config.billingApproved?'billing-approval-required':
        !config.providerSpendGuardConfirmed?'provider-budget-guard-required':
        !config.requestCapPerDay?'request-budget-required':'ready',
      intervalMinutes:config.minIntervalMinutes,
    },{headers:{'Cache-Control':'private, no-store'}});
  } catch {
    return NextResponse.json({error:'account-inventory-unavailable'},
      {status:503,headers:{'Cache-Control':'private, no-store'}});
  }
}
