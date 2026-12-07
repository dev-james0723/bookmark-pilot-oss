import { z } from 'zod';
import { createHash } from 'node:crypto';
import { enforceEffect } from './approvals';
import { AgentXError, type AgentXTurn, type BookmarkData, type EffectClass, type Evidence } from './contracts';
import type { RunBudget } from './trace';
import type { RetrievalAdapter } from './retrieval-adapter';

export type OperationJournal = {
  reserve(key: string, inputHash: string): Promise<{ state: 'reserved' | 'verified' | 'unknown'; result?: unknown }>;
  settle(key: string, state: 'verified' | 'unknown', result?: unknown): Promise<void>;
};
export type ToolContext = { ownerId: string; runId: string; turn: AgentXTurn; data: BookmarkData;
  retrieval: RetrievalAdapter; budget: RunBudget; ledger: Map<string, Evidence>; journal: OperationJournal };
export type ToolDefinition = {
  name: string; description: string; input: z.ZodType; effect: EffectClass;
  permission: 'owner'; approval: 'none' | 'explicit_owner_request'; idempotency: 'read' | 'durable_run_operation';
  execute(input: Record<string, unknown>, ctx: ToolContext): Promise<unknown>;
  verify(input: Record<string, unknown>, result: unknown, ctx: ToolContext): Promise<boolean>;
};
export function defineTool(definition: ToolDefinition) { return definition; }
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical((value as Record<string, unknown>)[key])).join(',') + '}';
  return JSON.stringify(value);
}
export class ToolRegistry {
  private readonly tools = new Map<string, ToolDefinition>();
  constructor(tools: ToolDefinition[]) { for (const tool of tools) { if (this.tools.has(tool.name)) throw new AgentXError('DUPLICATE_TOOL'); this.tools.set(tool.name, tool); } }
  names() { return [...this.tools.keys()]; }
  get(name: string) { const tool = this.tools.get(name); if (!tool) throw new AgentXError('TOOL_NOT_REGISTERED'); return tool; }
  catalog(names: string[]) { return names.map(name => { const tool = this.get(name); return { name, description: tool.description, schema: z.toJSONSchema(tool.input) }; }); }
  async call(name: string, raw: unknown, ctx: ToolContext, allowed: string[]) {
    ctx.budget.tool();
    if (!allowed.includes(name)) throw new AgentXError('TOOL_NOT_ALLOWED_FOR_CAPABILITY');
    const tool = this.get(name);
    const parsed = tool.input.safeParse(raw); if (!parsed.success) throw new AgentXError('TOOL_INPUT_INVALID');
    const input = parsed.data as Record<string, unknown>;
    enforceEffect(tool.effect, name, ctx.turn, ctx.budget.config.mutations, ctx.ownerId);
    // Confirmed mutation payload is immutable: a model cannot substitute different content.
    if (tool.effect !== 'READ' && ctx.turn.mutation && canonical(input) !== canonical(tool.input.parse(ctx.turn.mutation.input))) throw new AgentXError('APPROVAL_PAYLOAD_MISMATCH');
    const key = ctx.runId + ':' + name;
    if (tool.effect !== 'READ') {
      const reserved = await ctx.journal.reserve(key, createHash('sha256').update(canonical(input)).digest('hex'));
      if (reserved.state === 'verified') {
        if (!await tool.verify(input, reserved.result, ctx)) throw new AgentXError('MUTATION_NOT_VERIFIED');
        ctx.budget.event('tool.idempotent', { tool: name, outcome: 'verified' }); return reserved.result;
      }
      if (reserved.state === 'unknown') throw new AgentXError('MUTATION_OUTCOME_UNKNOWN');
    }
    const started = Date.now(); ctx.budget.event('tool.started', { tool: name });
    try {
      ctx.budget.check();
      const result = await tool.execute(input, ctx);
      if (JSON.stringify(result).length > 30000) throw new AgentXError('TOOL_RESULT_TOO_LARGE');
      // Verification always runs even if cancellation arrived after the write.
      if (!await tool.verify(input, result, ctx)) throw new AgentXError('MUTATION_NOT_VERIFIED');
      if (tool.effect !== 'READ') await ctx.journal.settle(key, 'verified', result);
      const evidence = (result as { evidence?: Evidence[] })?.evidence;
      if (Array.isArray(evidence)) for (const e of evidence) if (ctx.ledger.size < ctx.budget.config.maxEvidence) ctx.ledger.set(e.evidenceId, e);
      ctx.budget.event('tool.verified', { tool: name, outcome: 'verified', durationMs: Date.now() - started, evidenceIds: evidence?.map(e => e.evidenceId) });
      ctx.budget.check(); return result;
    } catch (error) {
      if (tool.effect !== 'READ') await ctx.journal.settle(key, 'unknown').catch(() => undefined);
      ctx.budget.event('tool.failed', { tool: name, outcome: error instanceof AgentXError ? error.code : 'TOOL_FAILED', durationMs: Date.now() - started });
      throw error instanceof AgentXError ? error : new AgentXError('TOOL_FAILED');
    }
  }
}
