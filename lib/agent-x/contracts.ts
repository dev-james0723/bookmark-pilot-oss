import { z } from 'zod';
import type { BookmarkInventory, LibraryStatus } from '../library-inventory';

export const specialistNames = ['reader', 'librarian', 'watch-it', 'recall', 'researcher', 'synthesizer', 'operator'] as const;
export type SpecialistName = typeof specialistNames[number];
export type EffectClass = 'READ' | 'INTERNAL_REVERSIBLE_WRITE' | 'INTERNAL_STATEFUL_WRITE' | 'EXTERNAL_SIDE_EFFECT' | 'DESTRUCTIVE';
export type Workload = 'deterministic' | 'fast_language' | 'standard_reasoning' | 'deep_synthesis' | 'research';
export type RunStatus = 'queued' | 'running' | 'completed' | 'needs_approval' | 'unavailable' | 'failed' | 'cancelled';

const boundedId = z.string().trim().min(1).max(160);
export const contextRefSchema = z.object({
  type: z.enum(['bookmark', 'video', 'project', 'topic', 'tag', 'graph-node']),
  id: boundedId,
  label: z.string().max(180).optional(),
}).strict();
export type ContextRef = z.infer<typeof contextRefSchema>;
export const mutationSchema = z.object({
  tool: z.enum(['action.create', 'decision.remember', 'watchedSource.create']),
  input: z.record(z.string(), z.unknown()),
}).strict();
export const turnSchema = z.object({
  requestId: z.uuid(),
  threadId: z.uuid().optional(),
  message: z.string().trim().min(1).max(4000),
  modality: z.literal('text').default('text'),
  context: z.array(contextRefSchema).max(12).default([]),
  requestedSkill: z.string().max(40).optional(),
  page: z.object({ pathname: z.string().startsWith('/').max(500) }).strict(),
  clientState: z.object({ online: z.boolean(), locale: z.string().max(40).optional() }).strict().optional(),
  mutation: mutationSchema.optional(),
}).strict();
export type AgentXTurn = z.infer<typeof turnSchema>;
export type Evidence = {
  evidenceId: string; bookmarkId: string; title: string; excerpt: string;
  sourceUrl?: string; startSeconds?: number; endSeconds?: number;
  whyRelevant: string; coverage: 'source' | 'analysis' | 'partial' | 'key_moment' | 'full' | 'annotation';
  author?: string; publishedAt?: string | null; firstSeenAt?: string; observedAt?: string | null;
  captureCoverage?: string; contentHash?: string; lastSyncSuccessAt?: string | null;
  origin: 'library' | 'external';
};
export type SuggestedAction = { label: string; tool: string; input: Record<string, unknown>; state: 'suggested' | 'verified'; id?: string };
export type ModelRoute = { workload: Workload; provider: 'gateway' | 'openai' | 'scripted' | 'local'; model: string | null; reason: string; available: boolean; blocker?: string };
export type SafeEvent = { seq: number; type: string; at: string; specialist?: SpecialistName; tool?: string; outcome?: string; evidenceIds?: string[]; durationMs?: number; inputTokens?: number; outputTokens?: number };
export type AgentXAnswer = {
  answer: string; evidence: Evidence[]; actions: SuggestedAction[];
  run: { runId: string; traceId: string; threadId?: string; status: RunStatus };
  mode: 'cloud' | 'local-recall' | 'retrieval-only';
  route: ModelRoute; events: SafeEvent[]; limitations: string[];
  library?: LibraryStatus;
};
export const modelOutputSchema = z.object({
  // Claims are separately cited and checked. Free-form model prose is never rendered.
  claims: z.array(z.object({ text: z.string().max(1800), evidenceIds: z.array(boundedId).min(1).max(8) }).strict()).max(12).default([]),
  toolCalls: z.array(z.object({ name: z.string().max(80), input: z.record(z.string(), z.unknown()) }).strict()).max(12).default([]),
  specialists: z.array(z.enum(specialistNames)).max(3).default([]),
  actions: z.array(mutationSchema).max(3).default([]),
}).strict();
export type ModelOutput = z.infer<typeof modelOutputSchema>;
export type ModelInput = {
  agent: 'manager' | SpecialistName; instructions: string; message: string;
  evidence: Evidence[]; context: ContextRef[]; history: Array<{ role: string; text: string }>;
  toolCatalog: Array<{ name: string; description: string; schema: unknown }>;
  observations: unknown[]; route: ModelRoute; signal: AbortSignal;
  library?: LibraryStatus;
  maxOutputTokens: number; maxInputChars: number;
};
export interface AgentHarness { step(input: ModelInput): Promise<{ output: ModelOutput; usage?: { inputTokens: number; outputTokens: number } }> }
export type BookmarkRecord = {
  id: string; title?: string; ai_title?: string; text?: string; source_url: string;
  first_seen_at: string; author?: string; content_type?: string; has_video?: boolean;
  primary_tag?: string; primary_category?: string; ai_tags?: string[]; ai_related_projects?: string[];
  ai_summary?: string; ai_why_useful?: string; video_summary?: string;
  video_key_moments?: Array<{ timestamp?: string; start_seconds?: number; title?: string; detail?: string }>;
  video_transcript_excerpt?: string;
  published_at?: string | null; observed_at?: string | null; last_seen_at?: string | null; coverage?: string; content_hash?: string;
  notes?: string; projects?: string[]; topics?: string[]; reading_state?: string;
};
export type NativeRow = Record<string, unknown> & { id?: string };
export interface BookmarkData {
  bookmarks(): Promise<BookmarkRecord[]>;
  inventory?(): Promise<BookmarkInventory<BookmarkRecord>>;
  focus(): Promise<Array<{ label: string; kind: 'project' | 'topic'; weight: number }>>;
  actions(): Promise<NativeRow[]>; decisions(): Promise<NativeRow[]>; watchedSources(): Promise<NativeRow[]>;
  createAction(input: Record<string, unknown>): Promise<NativeRow>;
  rememberDecision(input: Record<string, unknown>): Promise<NativeRow>;
  watchSource(input: Record<string, unknown>): Promise<void>;
}
export class AgentXError extends Error {
  constructor(public code: string) { super(code); this.name = 'AgentXError'; }
}
