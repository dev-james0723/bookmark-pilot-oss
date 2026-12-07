import { privateContextFeed } from '../../../lib/context-feed';
import { NextRequest, NextResponse } from 'next/server';
import { readProfessionalSocialFeed,verifySocialFeedToken } from '../../../lib/store';
import { filterProfessionalFeed,feedSecretHash,parseFeedCursor,encodeFeedCursor } from '../../../lib/social-feed';
import { runMultiXSync,loadOwnerXMonitoringPolicy } from '../../../lib/x-multi';

export const runtime='nodejs';
export const maxDuration=120;

/** This API accepts only a revocable, short-scope Mac bridge token. */
async function allowed(request:NextRequest):Promise<'read'|'read_wake'|null>{
  const header=request.headers.get('authorization')||'';
  const token=header.startsWith('Bearer ')?header.slice(7):'';
  if(!/^[a-zA-Z0-9_-]{50,110}$/.test(token))return null;
  try{return await verifySocialFeedToken(feedSecretHash(token));}
  catch{return null;}
}

/** Return only relevance-filtered, non-sensitive public X post metadata. */
export async function GET(request:NextRequest){
  if(request.nextUrl.searchParams.get('mode')==='context') return privateContextFeed(request);
  if(!await allowed(request))
    return NextResponse.json({error:'unauthorized'},{status:401});
  const cursor=parseFeedCursor(request.nextUrl.searchParams.get('cursor'));
  if(!cursor)return NextResponse.json({error:'invalid-cursor'},{status:400});
  try{
    const rows=await readProfessionalSocialFeed(cursor.after,cursor.afterId,50);
    const next=rows.length?encodeFeedCursor(rows[rows.length-1]):request.nextUrl.searchParams.get('cursor');
    const items=rows.map(filterProfessionalFeed).filter((x)=>x!==null);
    return NextResponse.json({items,nextCursor:next,count:items.length,
      scanned:rows.length,pollOnly:true},
      {headers:{'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'}});
  }catch{
    return NextResponse.json({error:'source-feed-unavailable'},{status:503});
  }
}

/** Owner-authorized wake-up, still subject to X provider cost and request budgets. */
export async function POST(request:NextRequest){
  const scope=await allowed(request);
  if(scope!=='read_wake')
    return NextResponse.json({error:'wake-not-authorized'},{status:403});
  const policy=await loadOwnerXMonitoringPolicy();
  if(!policy.enabled||!policy.billingApproved||!policy.providerSpendGuardConfirmed||
     !policy.requestCapPerDay)
    return NextResponse.json({enabled:false,reason:'cost-approval-or-provider-guard-required'});
  try {
    const result=await runMultiXSync(policy);
    return NextResponse.json(result,{headers:{'Cache-Control':'private, no-store'}});
  }catch {
    return NextResponse.json({error:'multi-account-sync-unavailable'},{status:503});
  }
}
