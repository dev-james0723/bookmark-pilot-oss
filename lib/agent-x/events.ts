import { selectProjectRadar } from '../intelligence';
import type { BookmarkRecord, Evidence } from './contracts';
import type { NotificationRules } from '../store';
import { localDetroitDate } from '../notification-policy';
export const agentEventTypes = ['bookmark.ingested','x.sync.completed','analysis.completed','video.analysis.completed','focus.changed','daily.intelligence.requested','source.watch.due'] as const;
export type AgentEvent = { type:typeof agentEventTypes[number]; bookmarkIds?:string[]; now?:Date };
export type EventPorts = {
  bookmarks():Promise<BookmarkRecord[]>;focus():Promise<Array<{label:string;kind:'project'|'topic';weight:number}>>;
  rules():Promise<NotificationRules>; evidence(id:string,project:string):Promise<Evidence[]>;
  notify(input:{type:string;title:string;body:string;href:string;severity:'high';data:Record<string,unknown>;dedupe_key:string}):Promise<{duplicate:boolean}>;
};
export async function dispatchAgentXEvent(event:AgentEvent,ports:EventPorts,enabled:boolean) {
  if(!enabled) return {status:'disabled',insights:[],notified:false};
  const [items,focus,rules]=await Promise.all([ports.bookmarks(),ports.focus(),ports.rules()]);
  if(!rules.resurfacing_enabled || !rules.daily_digest) return {status:'ineligible',insights:[],notified:false};
  const candidates=event.bookmarkIds?.length?items.filter(i=>event.bookmarkIds.includes(i.id)):items;
  const hits=selectProjectRadar(candidates,focus,2).filter(h=>h.score>=.85);
  const insights:Array<{bookmarkId:string;project:string;reason:string;evidenceIds:string[]}>=[];
  for(const hit of hits) {
    const evidence=await ports.evidence(hit.item.id,hit.project);
    if(evidence.length) insights.push({bookmarkId:hit.item.id,project:hit.project,reason:hit.reason,evidenceIds:evidence.slice(0,3).map(e=>e.evidenceId)});
  }
  if(!insights.length) return {status:'ineligible',insights,notified:false};
  // Durable unique key reuses existing notification dedupe; maximum one Agent X digest per day.
  const result=await ports.notify({type:'agent_x_digest',title:'Agent X · 有收藏可幫到近期項目',
    body:insights.map(i=>i.project+': '+i.reason).join(' ').slice(0,500),href:'/today',severity:'high',
    data:{event_type:event.type,insights},dedupe_key:'agent-x:daily:'+localDetroitDate(event.now || new Date())});
  return {status:result.duplicate?'duplicate':'stored',insights,notified:!result.duplicate};
}
