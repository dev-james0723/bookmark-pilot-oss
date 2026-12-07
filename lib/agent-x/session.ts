import type { AgentXAnswer, AgentXTurn, ModelRoute, RunStatus } from './contracts';
import type { OperationJournal } from './tool-registry';
export type AgentThread = { id: string; title: string; updated_at?: string };
export type AgentRun = { id: string; threadId: string; traceId: string; status: RunStatus; answer?: AgentXAnswer; startedAt?: string; errorCode?: string };
export type AgentHistoryMessage = { role: string; text: string; answer?: AgentXAnswer };
export interface AgentSessionStore {
  prepare(ownerId: string, turn: AgentXTurn, traceId: string): Promise<AgentRun>;
  claim(ownerId: string, runId: string): Promise<boolean>;
  getRun(ownerId: string, runId: string): Promise<AgentRun | null>;
  finish(ownerId: string, run: AgentRun, answer: AgentXAnswer): Promise<void>;
  cancel(ownerId: string, runId: string): Promise<boolean>;
  threads(ownerId: string): Promise<AgentThread[]>;
  history(ownerId: string, threadId: string): Promise<AgentHistoryMessage[]>;
  journal(ownerId: string, runId: string): OperationJournal;
}
export function safeRunSummary(answer: AgentXAnswer) {
  const route: ModelRoute = answer.route;
  return { route, evidenceIds: answer.evidence.map(e => e.evidenceId), toolCount: answer.events.filter(e => e.type === 'tool.started').length,
    specialistCount: answer.events.filter(e => e.type === 'specialist.started').length, limitations: answer.limitations };
}
