import type { BookmarkRecord } from './agent-x/contracts';
import { xPostId } from './obsidian-graph';

export const MAX_SYNC_ANNOTATION_BYTES = 2000;
export type SyncItem = {id:string;source_url:string;title:string;text:string;summary:string;tags:string[];notes:string};
export type SyncPage = {workspace:string;items:SyncItem[];scanned:number;total:number|null;next:string|null};
export type SyncResult = {id:string;status:string};
export type SyncUpload = {id:string;expected:string;notes:string};
export function validAnnotation(value:unknown):value is string {
  return typeof value==='string'&&new TextEncoder().encode(value).length<=MAX_SYNC_ANNOTATION_BYTES&&
    !/<!--\s*bp:(?:annotation|managed):/i.test(value)&&!value.includes('\0');
}
export function validSyncId(value:unknown):value is string{return typeof value==='string'&&/^\d{1,25}$/.test(value);}
export function validMultiSourceSyncId(value:unknown):value is string{
  return typeof value==='string'&&/^(?:\d{1,25}|(?:x|ig|threads|web|note)_[A-Za-z0-9_-]{1,120})$/.test(value);
}
export function projectSyncItem(row:BookmarkRecord):SyncItem|null {
  if(!validSyncId(row.id)||xPostId(row.source_url)!==row.id)return null;
  return {id:row.id,source_url:row.source_url,title:String(row.ai_title||row.title||'Saved X post '+row.id).slice(0,220),
    text:String(row.text||'').slice(0,16000),summary:String(row.ai_summary||'').slice(0,6000),
    tags:[...new Set([row.primary_category,...(row.topics||[]),...(row.ai_tags||[])].filter((v):v is string=>typeof v==='string'&&v.trim().length>0).map(v=>v.trim().slice(0,90)))].slice(0,25),
    notes:String(row.notes||'')};
}
export function projectMultiSourceSyncItem(row:{
  id:string;platform:'x'|'instagram'|'threads'|'web'|'note';source_url:string;
  title?:string|null;text?:string|null;summary?:string|null;tags?:string[];notes?:string|null;
}):SyncItem|null {
  if(!validMultiSourceSyncId(row.id))return null;
  if(row.platform==='x'&&validSyncId(row.id)&&xPostId(row.source_url)!==row.id)return null;
  return {
    id:row.id,
    source_url:row.source_url,
    title:String(row.title||`Saved ${row.platform} item ${row.id}`).slice(0,220),
    text:String(row.text||'').slice(0,16000),
    summary:String(row.summary||'').slice(0,6000),
    tags:[...new Set((row.tags||[]).filter((v):v is string=>typeof v==='string'&&v.trim().length>0).map(v=>v.trim().slice(0,90)))].slice(0,25),
    notes:String(row.notes||''),
  };
}
