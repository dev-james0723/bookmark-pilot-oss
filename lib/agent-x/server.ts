import 'server-only';
import * as store from '../store';
import { retrieveLibraryEvidence } from '../library-retrieval';
import { AgentXError, type AgentXAnswer, type AgentXTurn, type BookmarkData, type BookmarkRecord } from './contracts';
import { agentXConfig } from './config';
import { RetrievalAdapter } from './retrieval-adapter';
import { createToolRegistry } from './tools';
import { OpenAISdkHarness } from './providers/openai-sdk';
import { AgentXManager } from './manager';
import { AgentXService } from './service';
import { safeRunSummary, type AgentRun, type AgentSessionStore } from './session';
import { bookmarkObservedAt } from '../bookmark-metadata';

function bookmarkProjection(row: BookmarkRecord): BookmarkRecord {
  return { id: row.id, title: row.title, ai_title: row.ai_title, text: row.text, source_url: row.source_url,
    first_seen_at: row.first_seen_at, author: row.author, content_type: row.content_type, has_video: row.has_video,
    primary_tag: row.primary_tag, primary_category: row.primary_category, ai_tags: row.ai_tags,
    ai_related_projects: row.ai_related_projects, ai_summary: row.ai_summary, ai_why_useful: row.ai_why_useful,
    video_summary: row.video_summary, video_key_moments: row.video_key_moments, video_transcript_excerpt: row.video_transcript_excerpt,
    published_at:row.published_at,observed_at:bookmarkObservedAt(row),coverage:row.coverage,content_hash:row.content_hash,
    notes:row.notes,projects:row.projects,topics:row.topics,reading_state:row.reading_state };
}
export const bookmarkData: BookmarkData = {
  bookmarks: async () => (await store.listBookmarkInventory()).items.map(bookmarkProjection),
  inventory: async () => { const snapshot=await store.listBookmarkInventory(); return {...snapshot,items:snapshot.items.map(bookmarkProjection)}; },
  focus: store.listFocusSignals, actions: store.listActions, decisions: store.listDecisions, watchedSources: store.listWatchedSources,
  createAction: input => store.createAction(input as Parameters<typeof store.createAction>[0]),
  rememberDecision: input => store.saveDecision(input as Parameters<typeof store.saveDecision>[0]),
  watchSource: input => store.watchSource(input as Parameters<typeof store.watchSource>[0]),
};
export class SupabaseAgentSessions implements AgentSessionStore {
  private async call(action: Parameters<typeof store.agentRuntimeStore>[0], ownerId: string, payload: Record<string, unknown> = {}) {
    if (!ownerId) throw new AgentXError('OWNER_REQUIRED');
    return store.agentRuntimeStore(action, { owner_id: ownerId, ...payload });
  }
  async prepare(ownerId: string, turn: AgentXTurn, traceId: string): Promise<AgentRun> {
    return (await this.call('agent_prepare', ownerId, { turn, trace_id: traceId })).run;
  }
  async claim(ownerId: string, runId: string) { return !!(await this.call('agent_claim', ownerId, { run_id: runId })).claimed; }
  async getRun(ownerId: string, runId: string) { return (await this.call('agent_get_run', ownerId, { run_id: runId })).run ?? null; }
  async finish(ownerId: string, run: AgentRun, answer: AgentXAnswer) {
    await this.call('agent_finish', ownerId, { run_id: run.id, answer, safe_summary: safeRunSummary(answer) });
    const reread = await this.getRun(ownerId, run.id);
    if (!reread?.answer && reread?.status !== 'cancelled') throw new AgentXError('RUN_PERSISTENCE_NOT_VERIFIED');
  }
  async cancel(ownerId: string, runId: string) { return !!(await this.call('agent_cancel', ownerId, { run_id: runId })).cancelled; }
  async threads(ownerId: string) { return (await this.call('agent_threads', ownerId)).threads; }
  async history(ownerId: string, threadId: string) { return (await this.call('agent_history', ownerId, { thread_id: threadId })).messages; }
  journal(ownerId: string, runId: string) {
    return {
      reserve: async (key: string, inputHash: string) => (await this.call('agent_reserve', ownerId, { run_id: runId, key, input_hash: inputHash })).operation,
      settle: async (key: string, state: 'verified' | 'unknown', result?: unknown) => { await this.call('agent_settle', ownerId, { run_id: runId, key, state, result }); },
    };
  }
}
export function agentXServer() {
  const config = agentXConfig(); const sessions = new SupabaseAgentSessions(); const retrieval = new RetrievalAdapter(bookmarkData, retrieveLibraryEvidence);
  const tools = createToolRegistry(); const manager = new AgentXManager(tools, new OpenAISdkHarness(config));
  return { sessions, service: new AgentXService(sessions, manager, bookmarkData, retrieval, config), tools, config };
}
