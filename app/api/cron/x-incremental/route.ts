import { NextResponse } from 'next/server';
import { runMultiXSync, loadOwnerXMonitoringPolicy } from '../../../../lib/x-multi';

export const runtime='nodejs';
export const maxDuration=180;

/** Dedicated cost-gated private cron for both connected X user accounts. */
export async function GET(request:Request) {
  const secret=process.env.CRON_SECRET;
  if(!secret||request.headers.get('authorization')!=='Bearer '+secret)
    return NextResponse.json({error:'unauthorized'},{status:401});
  const policy=await loadOwnerXMonitoringPolicy();
  if(!policy.enabled||!policy.billingApproved||!policy.providerSpendGuardConfirmed
     ||!policy.requestCapPerDay) {
    return NextResponse.json({enabled:false,reason:'multi-account-cost-or-permission-gate'});
  }
  try {
    const result=await runMultiXSync(policy);
    return NextResponse.json(result,{headers:{'Cache-Control':'private, no-store'}});
  } catch {
    return NextResponse.json({error:'x-multi-sync-unavailable'},
      {status:503,headers:{'Cache-Control':'private, no-store'}});
  }
}
