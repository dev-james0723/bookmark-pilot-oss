import { createHash } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { isExpectedOwner } from '../../../../lib/x-oauth';
import { getStoredConnection, getStoredBookmark, listStoredBookmarkPage, compareAndSetObsidianNote } from '../../../../lib/store';
import { validAnnotation, validSyncId, projectSyncItem } from '../../../../lib/obsidian-sync-contract';

export const runtime='nodejs';
export const dynamic='force-dynamic';
const headers={'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'};
function reply(value:unknown,status=200){return NextResponse.json(value,{status,headers});}
async function scope(request:NextRequest){
  const owner=requireOwnerApi(request);
  if('response' in owner)return {response:owner.response};
  if(!isExpectedOwner(owner.session.username,owner.config.owner))return {response:reply({error:'owner-required'},403)};
  // Existing deployment is single-owner, including the owner's linked X accounts.
  // Never infer shared SaaS tenancy from a cookie or a client-supplied owner ID.
  const registered=await getStoredConnection();
  if(!registered||registered.userId!==owner.session.userId)return {response:reply({error:'owner-binding-mismatch'},403)};
  const workspace=createHash('sha256').update(new URL(owner.config.appUrl).origin+'\0'+registered.userId).digest('hex');
  return {workspace,userId:registered.userId};
}
export async function GET(request:NextRequest){
  try{
    const owner=await scope(request);if('response' in owner)return owner.response;
    const query=request.nextUrl.searchParams;
    if(query.get('identity')==='1')return reply({workspace:owner.workspace});
    const id=query.get('id');
    if(id!==null){
      if(!validSyncId(id))return reply({error:'invalid-id'},400);
      const bookmark=await getStoredBookmark(id);
      return bookmark?reply({workspace:owner.workspace,id,notes:String(bookmark.notes||'')}):reply({error:'not-found'},404);
    }
    const cursor=query.get('cursor');
    if(cursor&&!/^[a-zA-Z0-9_-]{1,160}$/.test(cursor))return reply({error:'invalid-cursor'},400);
    const page=await listStoredBookmarkPage(cursor,10,'asc');
    return reply({workspace:owner.workspace,items:page.data.flatMap(row=>{const item=projectSyncItem(row);return item?[item]:[];}),
      scanned:page.data.length,total:page.total_count,next:page.next_cursor});
  }catch{return reply({error:'sync-source-unavailable'},503);}
}
export async function PATCH(request:NextRequest){
  try{
    const owner=await scope(request);if('response' in owner)return owner.response;
    if(request.headers.get('content-type')?.split(';')[0]!=='application/json')return reply({error:'json-required'},415);
    const raw=await request.text();
    if(new TextEncoder().encode(raw).length>12000)return reply({error:'body-too-large'},413);
    let body;try{body=JSON.parse(raw);}catch{return reply({error:'invalid-json'},400);}
    if(!body||body.workspace!==owner.workspace||!validSyncId(body.id)||!validAnnotation(body.expected)||!validAnnotation(body.notes))
      return reply({error:'invalid-or-unbound-annotation'},400);
    const result=await compareAndSetObsidianNote(owner.userId,body.id,body.expected,body.notes);
    if(!result.updated)return reply({error:'annotation-conflict'},409);
    return reply({updated:true,id:body.id,notes:body.notes});
  }catch{return reply({error:'annotation-store-unavailable'},503);}
}
