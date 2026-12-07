import { randomUUID } from 'node:crypto';
import type { AgentXAnswer, AgentXTurn, BookmarkData, BookmarkRecord, NativeRow } from '../../lib/agent-x/contracts';
import type { AgentSessionStore, AgentRun } from '../../lib/agent-x/session';
import type { LibraryRetriever } from '../../lib/agent-x/retrieval-adapter';
export const items:BookmarkRecord[]=[
  {id:'agent-memory',title:'Agent memory layers',text:'Agents should not use a vector database for all memory. Explicit decisions and episodic context have distinct provenance.',source_url:'https://example.com/memory',first_seen_at:'2026-09-24T12:00:00Z',ai_tags:['agent memory'],ai_related_projects:['Rafii'],primary_tag:'Memory'},
  {id:'video-memory',title:'Video: evidence and memory',text:'Agent memory demonstration',source_url:'https://x.com/i/status/22',first_seen_at:'2026-09-25T12:00:00Z',has_video:true,ai_related_projects:['PonderBean'],video_transcript_excerpt:'Partial transcript: the memory problem.',video_key_moments:[{timestamp:'02:15',title:'Memory problem',detail:'Explicit decisions stay outside a vector store.'}]},
  {id:'unrelated',title:'CSS animation',text:'Smooth scroll animation',source_url:'https://example.com/css',first_seen_at:'2026-09-20T12:00:00Z'},
];
export class FakeData implements BookmarkData {
  savedActions:NativeRow[]=[];savedDecisions:NativeRow[]=[];savedSources:NativeRow[]=[];writes=0;reads=0;failVerification=false;
  async bookmarks(){return items;}
  async focus(){return [{label:'Rafii',kind:'project' as const,weight:1},{label:'PonderBean',kind:'project' as const,weight:.9}];}
  async actions(){this.reads++;return this.failVerification?[]:this.savedActions;}
  async decisions(){this.reads++;return this.savedDecisions;}
  async watchedSources(){this.reads++;return this.savedSources;}
  async createAction(input:Record<string,unknown>){this.writes++;const row={id:randomUUID(),...input};this.savedActions.push(row);return row;}
  async rememberDecision(input:Record<string,unknown>){this.writes++;const row={id:randomUUID(),...input};this.savedDecisions.push(row);return row;}
  async watchSource(input:Record<string,unknown>){this.writes++;this.savedSources=[{...input,label:input.label||input.source_key}];}
}
export class MemorySessions implements AgentSessionStore {
  runs=new Map<string,AgentRun&{ownerId:string}>();operations=new Map<string,{state:'reserved'|'verified'|'unknown';inputHash:string;result?:unknown}>();
  async prepare(ownerId:string,turn:AgentXTurn,traceId:string){const prior=this.runs.get(turn.requestId);if(prior){if(prior.ownerId!==ownerId)throw new Error('owner');return prior;}
    const run={id:turn.requestId,threadId:turn.threadId||randomUUID(),traceId,status:'queued' as const,ownerId};this.runs.set(run.id,run);return run;}
  async claim(ownerId:string,id:string){const row=this.runs.get(id);if(row?.ownerId!==ownerId||row.status!=='queued')return false;row.status='running';return true;}
  async getRun(ownerId:string,id:string){const r=this.runs.get(id);return r?.ownerId===ownerId?r:null;}
  async finish(ownerId:string,run:AgentRun,answer:AgentXAnswer){const r=await this.getRun(ownerId,run.id);if(r){r.answer=answer;if(r.status!=='cancelled')r.status=answer.run.status;}}
  async cancel(ownerId:string,id:string){const r=await this.getRun(ownerId,id);if(r&&['queued','running'].includes(r.status)){r.status='cancelled';return true;}return false;}
  async threads(){return [];}
  async history(){return [];}
  journal(ownerId:string,runId:string){return {
    reserve:async(key:string,inputHash:string)=>{if(!await this.getRun(ownerId,runId))throw new Error('owner');const op=this.operations.get(key);if(op)return op.state==='verified'&&op.inputHash===inputHash?{state:'verified' as const,result:op.result}:{state:'unknown' as const};this.operations.set(key,{state:'reserved',inputHash});return {state:'reserved' as const};},
    settle:async(key:string,state:'verified'|'unknown',result?:unknown)=>{const op=this.operations.get(key);if(op&&op.state!=='verified'){op.state=state;op.result=result;}},
  };}
}
export const lexicalRetriever:LibraryRetriever=async(query)=>({mode:'lexical-fallback',evidence:items.filter(i=>query.toLowerCase().split(/\s+/).some(t=>t.length>2&&i.text.toLowerCase().includes(t))).map(i=>({bookmark_id:i.id,chunk_id:'chunk-'+i.id,score:.9,semantic_score:0,lexical_score:.9,title:i.title,source_url:i.source_url,excerpt:i.text,chunk_kind:'post',start_seconds:null,end_seconds:null,project:i.ai_related_projects?.[0]||null,category:null,tags:[],reason:'Fixture keyword match'}))});
export function turn(patch:Partial<AgentXTurn>={}):AgentXTurn{return {requestId:randomUUID(),message:'Recall agent memory',modality:'text',context:[],page:{pathname:'/library'},clientState:{online:true,locale:'zh-Hant'},...patch};}
export const emptyOutput={claims:[],toolCalls:[],specialists:[],actions:[]};
