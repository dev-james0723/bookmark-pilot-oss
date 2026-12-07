import {NextRequest,NextResponse} from 'next/server';
import {captureXInstantEvent,listVerifiedXInstantEvents,readVerifiedXEventBookmarks,verifySocialFeedToken} from '../../../../lib/store';
import {feedSecretHash,filterProfessionalFeed} from '../../../../lib/social-feed';
import {loadOwnerXMonitoringPolicy,runMultiXSync} from '../../../../lib/x-multi';

export const runtime='nodejs';
export const maxDuration=120;

async function scope(request:NextRequest) {
  const auth=request.headers.get('authorization')||'';
  const token=auth.startsWith('Bearer ')?auth.slice(7):'';
  if(!/^[a-zA-Z0-9_-]{50,110}$/.test(token))return null;
  try{return await verifySocialFeedToken(feedSecretHash(token));}
  catch{return null;}
}
const privateHeaders={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
function response(payload:unknown,status=200) {
  return NextResponse.json(payload,{status,headers:privateHeaders});
}

/** An observed click is not a verified X Bookmark. Persistent but untrusted. */
export async function POST(request:NextRequest) {
  if(await scope(request)!=='read_wake')return response({error:'wake-not-authorized'},403);
  if(request.headers.get('content-type')?.split(';')[0]!=='application/json')
    return response({error:'json-only'},415);
  const raw=await request.text();
  if(raw.length>300)return response({error:'input-too-large'},413);
  let data:unknown;
  try {data=JSON.parse(raw);}catch{return response({error:'invalid-json'},400);}
  const body=data as {postId?:unknown;source?:unknown};
  if(!body||typeof body!=='object'||Array.isArray(body)||
      typeof body.postId!=='string'||!/^\d{1,25}$/.test(body.postId)||
      !['mac_browser','ios_share'].includes(String(body.source)))
    return response({error:'invalid-event'},400);
  try {
    const accepted=await captureXInstantEvent(body.postId,body.source as 'mac_browser'|'ios_share');
    if(!accepted)return response({error:'event-not-accepted'},503);
  } catch {return response({error:'event-store-unavailable'},503);}
  // Reuse existing official X verification and metered budget; never bypass it.
  let wake:'ok'|'blocked'|'unavailable'='blocked';
  try {
    const policy=await loadOwnerXMonitoringPolicy();
    if(policy.enabled&&policy.billingApproved&&policy.providerSpendGuardConfirmed&&policy.requestCapPerDay>0){
      const result=await runMultiXSync(policy,undefined,{instantProbe:true});
      wake=result.accounts.some(a=>a.status==='ok')?'ok':'blocked';
    }
  }catch{wake='unavailable';}
  return response({accepted:true,status:'observed_not_verified',wake},202);
}

type Cursor={at:string;id:string;account:string};
function parse(raw:string|null):Cursor|null {
  if(!raw)return {at:'',id:'',account:''};
  if(raw.length>300)return null;
  try {
    const value=JSON.parse(Buffer.from(raw,'base64url').toString('utf8'));
    return typeof value?.at==='string'&&Number.isFinite(Date.parse(value.at))&&
      typeof value?.id==='string'&&/^\d{1,25}$/.test(value.id)&&
      typeof value?.account==='string'&&/^\d{1,25}$/.test(value.account)?value:null;
  }catch{return null;}
}
/** Verified event metadata only. The full filtered feed remains separate. */
export async function GET(request:NextRequest) {
  if(await scope(request)!=='read_wake')return response({error:'wake-not-authorized'},403);
  const cursor=parse(request.nextUrl.searchParams.get('cursor'));
  if(!cursor)return response({error:'invalid-cursor'},400);
  try {
    const rows=await listVerifiedXInstantEvents(cursor.at||null,cursor.id||null,cursor.account||null);
    const safe=rows.filter(r=>/^\d{1,25}$/.test(r.post_id)&&/^\d{1,25}$/.test(r.account_id)&&Number.isFinite(Date.parse(r.verified_at)));
    const last=safe.at(-1);
    const nextCursor=last?Buffer.from(JSON.stringify({at:last.verified_at,id:last.post_id,account:last.account_id})).toString('base64url'):
      request.nextUrl.searchParams.get('cursor');
    const details=await readVerifiedXEventBookmarks([...new Set(safe.map(r=>r.post_id))]);
    const filtered=new Map(details.map(filterProfessionalFeed).filter((v)=>v!==null).map(v=>[v.id,v]));
    return response({events:safe.map(r=>({postId:r.post_id,accountId:r.account_id,verifiedAt:r.verified_at,source:r.source, item:filtered.get(r.post_id)||null})),nextCursor});
  }catch{return response({error:'event-feed-unavailable'},503);}
}
