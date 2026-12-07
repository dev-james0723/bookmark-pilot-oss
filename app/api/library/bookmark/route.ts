import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { isExpectedOwner } from '../../../../lib/x-oauth';
import { getStoredConnection, getStoredBookmark, listFocusSignals } from '../../../../lib/store';
import { createVideoStreamToken } from '../../../../lib/video-stream';
const headers={'Cache-Control':'private, no-store'};
const reply=(body:unknown,status=200)=>NextResponse.json(body,{status,headers});
export const dynamic='force-dynamic';
export async function GET(request:NextRequest){
  const owner=requireOwnerApi(request);
  if('response' in owner)return owner.response;
  if(!isExpectedOwner(owner.session.username,owner.config.owner))return reply({error:'owner-required'},403);
  const id=request.nextUrl.searchParams.get('id');
  if(!id||!/^\d{1,25}$/.test(id))return reply({error:'invalid-id'},400);
  try{
    const registered=await getStoredConnection();
    if(!registered||registered.userId!==owner.session.userId)return reply({error:'owner-binding-mismatch'},403);
    const bookmark=await getStoredBookmark(id);
    if(!bookmark)return reply({error:'bookmark-not-found'},404);
    let focus:Awaited<ReturnType<typeof listFocusSignals>>=[];
    try{focus=await listFocusSignals();}catch{/* Reader is still usable without relevance scores. */}
    return reply({bookmark:{...bookmark,...(bookmark.has_video?{video_stream_token:createVideoStreamToken(id)}:{})},focus});
  }catch{return reply({error:'bookmark-unavailable'},503);}
}
