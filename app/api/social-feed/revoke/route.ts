import { NextRequest,NextResponse } from 'next/server';
import { requireAgentOwner } from '../../../../lib/agent-x/api';
import { requireXConfig } from '../../../../lib/x-session';
import { revokeAllSocialFeedTokens } from '../../../../lib/store';
export const runtime='nodejs';

export async function POST(request:NextRequest) {
  let origin;
  try{origin=new URL(requireXConfig().appUrl).origin;}
  catch{return NextResponse.json({error:'owner-config-unavailable'},{status:503});}
  if(request.headers.get('origin')!==origin)
    return NextResponse.json({error:'invalid-origin'},{status:403});
  const owner=requireAgentOwner(request);
  if('response' in owner)return owner.response;
  try{
    const revoked=await revokeAllSocialFeedTokens(owner.ownerId);
    return NextResponse.json({revoked,otherOauthAccountsUnaffected:true},
      {headers:{'Cache-Control':'private, no-store'}});
  }catch{
    return NextResponse.json({error:'revocation-unavailable'},{status:503});
  }
}
