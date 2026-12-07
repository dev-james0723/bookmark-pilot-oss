import 'server-only';
import { createNotification,getNotificationRules } from '../store';
import { retrieveLibraryEvidence } from '../library-retrieval';
import { bookmarkData } from './server';
import { agentXConfig } from './config';
import { dispatchAgentXEvent,type AgentEvent } from './events';
import { RetrievalAdapter } from './retrieval-adapter';
export async function emitAgentXEvent(event:AgentEvent) {
  const enabled=agentXConfig().proactive;
  if(!enabled) return {status:'disabled',insights:[],notified:false};
  const adapter=new RetrievalAdapter(bookmarkData,retrieveLibraryEvidence);
  return dispatchAgentXEvent(event,{bookmarks:bookmarkData.bookmarks,focus:bookmarkData.focus,rules:getNotificationRules,
    evidence:async(id,project)=>(await adapter.search({query:project,bookmarkIds:[id],limit:3},[{type:'bookmark',id}])).evidence,
    notify:createNotification},enabled);
}
