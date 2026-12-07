import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';

// Called only after the Store's existing authentication gate. Read-only actions.
export async function handleLibraryRead(db:SupabaseClient,body:Record<string,unknown>):Promise<Response|null> {
  if(body.action!=='get_bookmark'&&body.action!=='list_bookmark_page')return null;
  async function hydrated(rows:Array<Record<string,unknown>>) {
    if(!rows.length)return rows;
    const {data,error}=await db.from('bookmark_pilot_video_analysis')
      .select('bookmark_id,status,duration_ms,summary_zh_hant,key_points,visual_highlights,spoken_highlights,why_useful,analysis_limitations')
      .in('bookmark_id',rows.map(row=>row.id));
    if(error)throw error;
    const video=new Map((data || []).map(row=>[row.bookmark_id,row]));
    const {data:provenance,error:provenanceError}=await db.from('bookmark_pilot_x_account_saves')
      .select('bookmark_id,user_id').in('bookmark_id',rows.map(row=>row.id));
    if(provenanceError)throw provenanceError;
    const accountIds=new Map<string,string[]>();
    for(const saved of provenance||[]) {
      const ids=accountIds.get(saved.bookmark_id)||[];
      if(!ids.includes(saved.user_id))ids.push(saved.user_id);
      accountIds.set(saved.bookmark_id,ids);
    }
    return rows.map(row=>({...row,observed_at:row.observed_at??row.last_seen_at??null,
      account_ids:accountIds.get(String(row.id))||[],video_analysis:video.get(row.id)||null}));
  }
  if(body.action==='get_bookmark') {
    if(typeof body.id!=='string'||!/^[a-zA-Z0-9_-]{1,160}$/.test(body.id))return Response.json({error:'invalid-bookmark-id'},{status:400});
    const {data,error}=await db.from('bookmark_pilot_bookmarks').select('*').eq('id',body.id).maybeSingle();
    if(error)throw error;
    return Response.json({data:data?(await hydrated([data]))[0]:null});
  }
  const limit=Math.max(1,Math.min(500,Math.floor(Number(body.limit)||100)));
  if(body.after_id!=null&&(typeof body.after_id!=='string'||!/^[a-zA-Z0-9_-]{1,160}$/.test(body.after_id)))return Response.json({error:'invalid-cursor'},{status:400});
  const descending=body.direction==='desc';
  let query=db.from('bookmark_pilot_bookmarks').select('*').order('id',{ascending:!descending}).limit(limit+1);
  if(body.after_id)query=descending?query.lt('id',body.after_id):query.gt('id',body.after_id);
  const {data,error}=await query;if(error)throw error;
  const count=await db.from('bookmark_pilot_bookmarks').select('id',{count:'exact',head:true});if(count.error)throw count.error;
  const page=(data || []).slice(0,limit);
  return Response.json({data:await hydrated(page),next_cursor:(data || []).length>limit?page.at(-1)?.id:null,total_count:count.count});
}
