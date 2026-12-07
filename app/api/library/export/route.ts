import { NextRequest,NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { listBookmarkInventory } from '../../../../lib/store';
import { projectKnowledgeBookmark } from '../../../../lib/knowledge-markdown';
export const runtime='nodejs';
export async function GET(request:NextRequest) {
  const owner=requireOwnerApi(request);if('response' in owner)return owner.response;
  try {
    const snapshot=await listBookmarkInventory();
    if(!snapshot.status.complete)return NextResponse.json({error:'inventory-incomplete',status:snapshot.status},{status:409,headers:{'Cache-Control':'private, no-store'}});
    return NextResponse.json({format:'bookmark-pilot.markdown/v1',items:snapshot.items.map(projectKnowledgeBookmark),status:snapshot.status},
      {headers:{'Cache-Control':'private, no-store','Content-Disposition':'attachment; filename="bookmark-pilot-snapshot.json"'}});
  } catch {return NextResponse.json({error:'export-unavailable'},{status:503,headers:{'Cache-Control':'private, no-store'}});}
}
