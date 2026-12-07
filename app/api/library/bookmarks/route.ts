import { NextRequest,NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { listStoredBookmarkPage } from '../../../../lib/store';
import { createVideoStreamToken } from '../../../../lib/video-stream';
export async function GET(request:NextRequest) {
  const owner=requireOwnerApi(request);if('response' in owner) return owner.response;
  const cursor=request.nextUrl.searchParams.get('cursor');
  if(cursor&&!/^[a-zA-Z0-9_-]{1,160}$/.test(cursor)) return NextResponse.json({error:'invalid-cursor'},{status:400});
  try {
    const page=await listStoredBookmarkPage(cursor,100,'desc');
    const data=page.data.map(row=>({...row,video_stream_token:row.has_video?createVideoStreamToken(row.id):undefined}));
    return NextResponse.json({...page,data},{headers:{'Cache-Control':'private, no-store'}});
  }
  catch {return NextResponse.json({error:'library-page-unavailable'},{status:503});}
}
