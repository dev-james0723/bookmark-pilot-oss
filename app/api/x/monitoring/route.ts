import { NextRequest,NextResponse } from 'next/server';
import { requireAgentOwner } from '../../../../lib/agent-x/api';
import { getOwnerXMonitoringControl,setOwnerXMonitoringControl } from '../../../../lib/store';
import { loadOwnerXMonitoringPolicy } from '../../../../lib/x-multi';

export const runtime='nodejs';

function privateJson(data:unknown,status=200) {
  return NextResponse.json(data,{status,headers:{
    'Cache-Control':'private, no-store',
    'Referrer-Policy':'no-referrer',
  }});
}

/** Read-only owner inventory. Actual X provider billing cap is NOT API verified. */
export async function GET(request:NextRequest) {
  const actor=requireAgentOwner(request);
  if('response' in actor)return actor.response;
  try {
    const record=await getOwnerXMonitoringControl();
    const live=await loadOwnerXMonitoringPolicy();
    return privateJson({
      enabled:live.enabled,
      ownerApprovedAt:record.owner_approved_at,
      confirmedLimitUsd:record.owner_attested_console_spend_limit_usd,
      autoRechargeOffAttested:record.owner_attested_auto_recharge_off,
      intervalMinutes:record.min_interval_minutes,
      dailyRequestCap:record.daily_request_cap,
      monthlyUsdCapIndependentlyVerified:false,
      unlimitedSpending:live.enabled && Number(record.owner_attested_console_spend_limit_usd)===0,
      currentBackend:'owner-controlled-Supabase',
      billingOnlyAfterExplicitOwnerConfirmation:true,
    });
  } catch {
    return privateJson({error:'monitoring-settings-unavailable'},503);
  }
}

/** High-impact financial change. Explicit owner action required, default OFF. */
export async function POST(request:NextRequest) {
  const actor=requireAgentOwner(request);
  if('response' in actor)return actor.response;
  try {
    const type=request.headers.get('content-type')?.split(';')[0];
    if(type!=='application/json')return privateJson({error:'json-only'},415);
    const raw=await request.text();
    if(raw.length>1400)return privateJson({error:'input-too-large'},413);
    const body=JSON.parse(raw) as Record<string,unknown>;
    if(!body||typeof body!=='object'||Array.isArray(body))
      return privateJson({error:'invalid-settings'},400);

    const enabled=body.enabled===true;
    const unlimited=body.unlimitedSpending===true;
    const limit=unlimited?0:Number(body.confirmedLimitUsd);
    const interval=Number(body.intervalMinutes);
    const daily=Number(body.dailyRequestCap);
    const acknowledged=(unlimited || (body.providerCapSetInConsole===true &&
      body.autoRechargeDisabledInConsole===true)) &&
      body.ownerApprovesMeteredXReads===true;

    if(!Number.isInteger(interval)||interval<5||interval>1440 ||
       !Number.isInteger(daily)||daily<1||daily>600)
      return privateJson({error:'invalid-sync-frequency-or-budget'},400);
    if(enabled && (!acknowledged||(!unlimited&&(!Number.isFinite(limit)||limit<1||limit>10))))
      return privateJson({error:'x-provider-spending-cap-confirmation-required'},400);
    const ok=await setOwnerXMonitoringControl(actor.ownerId,{
      enabled,spendLimitUsd:enabled?limit:0,unlimitedSpending:enabled&&unlimited,
      autoRechargeOffConfirmed:enabled&&(unlimited||acknowledged),
      intervalMinutes:interval,dailyRequestCap:daily,
    });
    if(!ok)return privateJson({error:'owner-or-two-account-verification-failed'},403);
    return privateJson({
      saved:true,
      enabled,
      providerCap:unlimited?'owner-authorized-unlimited-spending':'owner-attested-not-independently-verified',
      spendLimitUsd:enabled&&!unlimited?limit:null,
      noPaidXCallPerformedByThisAction:true,
    });
  } catch {
    return privateJson({error:'settings-update-unavailable'},503);
  }
}
