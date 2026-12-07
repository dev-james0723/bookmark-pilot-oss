// Executed only behind the existing store secret. Explicit owner binding
// prevents a second X account or another self-hosted instance from writing.
type Row = {user_id?:string;id?:string;notes?:string};
type Result = {data:Row|null;error:unknown};
type Query = {select:(columns:string)=>Query;update:(value:{notes:string})=>Query;eq:(column:string,value:string)=>Query;maybeSingle:()=>PromiseLike<Result>};
export type AnnotationDb={from:(table:string)=>Query};
const valid=(value:unknown):value is string=>typeof value==='string'&&new TextEncoder().encode(value).length<=2000&&!/<!--\s*bp:(?:annotation|managed):/i.test(value)&&!value.includes('\0');
export async function handleObsidianNote(db:AnnotationDb,body:Record<string,unknown>):Promise<Response|null>{
  if(body.action!=='compare_and_set_obsidian_note')return null;
  if(typeof body.owner_user_id!=='string'||!/^\d{1,25}$/.test(body.owner_user_id)||
    typeof body.id!=='string'||!/^\d{1,25}$/.test(body.id)||!valid(body.expected)||!valid(body.notes))
    return Response.json({error:'invalid-annotation'},{status:400});
  const owner=await db.from('bookmark_pilot_x_connection').select('user_id').eq('id','owner').maybeSingle();
  if(owner.error)throw owner.error;
  if(owner.data?.user_id!==body.owner_user_id)return Response.json({error:'owner-mismatch'},{status:403});
  const result=await db.from('bookmark_pilot_bookmarks').update({notes:body.notes})
    .eq('id',body.id).eq('notes',body.expected).select('id,notes').maybeSingle();
  if(result.error)throw result.error;
  return Response.json({updated:result.data?.id===body.id&&result.data.notes===body.notes});
}
