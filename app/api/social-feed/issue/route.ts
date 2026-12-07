import { NextRequest, NextResponse } from 'next/server';
import { requireAgentOwner } from '../../../../lib/agent-x/api';
import { issueSocialFeedToken } from '../../../../lib/store';
import { opaqueFeedSecret,feedSecretHash } from '../../../../lib/social-feed';
import { requireXConfig } from '../../../../lib/x-session';

export const runtime='nodejs';

/** Owner-authenticated one-time issuance; raw token never stored on server. */
export async function POST(request:NextRequest) {
  let config;
  try {config=requireXConfig();}
  catch {return NextResponse.json({error:'owner-config-unavailable'},{status:503});}
  if(request.headers.get('origin')!==new URL(config.appUrl).origin)
    return NextResponse.json({error:'invalid-origin'},{status:403});
  const owner=requireAgentOwner(request);
  if('response' in owner)return owner.response;
  try {
    const body=await request.json();
    const scope=body?.scope ?? 'read';
    if (!['read','read_wake','share_execute','context_read'].includes(scope))
      return NextResponse.json({error:'invalid-scope'},{status:400});
    const secret=opaqueFeedSecret();
    const issued=await issueSocialFeedToken(owner.ownerId,feedSecretHash(secret),scope);
    if(!issued)return NextResponse.json({error:'token-limit-or-owner-verification-failed'},
      {status:409,headers:{'Cache-Control':'private, no-store'}});
    return NextResponse.json({
      token:secret,scope,
      notice:scope==='share_execute'?'Shown once. Enter in the iPhone Share extension.':'Shown once. Store in the Mac Keychain entry for this scope.',
      expiresInDays:60,
    },{headers:{
      'Cache-Control':'private, no-store',
      'Content-Security-Policy':"default-src 'none'",
      'Referrer-Policy':'no-referrer',
    }});
  } catch {
    return NextResponse.json({error:'token-issuance-failed'},
      {status:503,headers:{'Cache-Control':'private, no-store'}});
  }
}
