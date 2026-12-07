import { frontDoor } from './approvals';
import { enforceAnswer, retrievalAnswer } from './answer-policy';
import { compileCapabilities } from './capability-compiler';
import { AgentXError, modelOutputSchema, type AgentHarness, type AgentXAnswer, type ModelOutput, type ModelRoute, type SuggestedAction } from './contracts';
import { RUNTIME_INSTRUCTIONS } from './harness';
import { specialists } from './specialists';
import type { ApprovedResearchAdapter } from './specialists/researcher';
import type { ToolContext, ToolRegistry } from './tool-registry';

export class AgentXManager {
  constructor(private readonly tools: ToolRegistry, private readonly harness: AgentHarness, private readonly research?: ApprovedResearchAdapter) {}
  async run(ctx: ToolContext, route: ModelRoute, history: Array<{ role: string; text: string }> = []) {
    const compiled = compileCapabilities(ctx.turn);
    const actions: SuggestedAction[] = []; const observations: unknown[] = [];
    const limitations: string[] = [];
    const blocked = frontDoor(ctx.turn.message);
    if (blocked) return { answer: 'Agent X P0 只會提供建議；刪除及外部發送／發布未開放。', evidence: [], actions, limitations: [blocked], status: 'needs_approval' as const };
    const call = async (name: string, input: unknown, allowed: string[]) => {
      const result = await this.tools.call(name, input, ctx, allowed);
      // Retrieved excerpts already live in the evidence ledger; avoid duplicating private text and token cost.
      const observation = result && typeof result === 'object' && 'evidence' in result
        ? { mode: (result as { mode?: string }).mode, evidenceIds: ((result as { evidence: Array<{ evidenceId: string }> }).evidence).map(e => e.evidenceId) } : result;
      observations.push({ tool: name, result: observation });
      if (this.tools.get(name).effect !== 'READ') actions.push({ label: '已重讀驗證：' + name, tool: name, input: input as Record<string, unknown>, state: 'verified', id: (result as { id?: string })?.id });
      return result;
    };
    if (ctx.turn.mutation) {
      await call(ctx.turn.mutation.tool, ctx.turn.mutation.input, compiled.tools);
      return { answer: '已透過 Bookmark Pilot 儲存，並重讀驗證完成。', evidence: [], actions, limitations, status: 'completed' as const };
    }
    await call('library.retrieveEvidence', { query: ctx.turn.message.replace(/^\/[\w-]+\s*/, '').slice(0, 500),
      videoOnly: compiled.command === 'watch', limit: 12 }, compiled.tools);
    if (ctx.turn.context.some(c => c.type === 'project')) await call('project.listFocus', {}, compiled.tools);
    if (!route.available || ctx.turn.clientState?.online === false) {
      return { answer: retrievalAnswer([...ctx.ledger.values()], ctx.turn.clientState?.locale), evidence: [...ctx.ledger.values()], actions,
        limitations: [route.blocker || 'OFFLINE_LOCAL_RECALL'], status: 'unavailable' as const };
    }
    if (compiled.workload === 'research') {
      if (!this.research) limitations.push('CURRENT_WEB_RESEARCH_UNAVAILABLE');
      else {
        ctx.budget.tool();
        const external = await this.research.search(ctx.turn.message.slice(0, 500), ctx.budget.signal);
        for (const e of external.slice(0, 6)) if (e.origin === 'external' && e.sourceUrl && ctx.ledger.size < ctx.budget.config.maxEvidence) ctx.ledger.set(e.evidenceId, e);
      }
    }
    const step = async (agent: 'manager' | typeof compiled.specialists[number], instructions: string, allowed: string[]) => {
      ctx.budget.check();
      const evidence = [...ctx.ledger.values()];
      const catalog = this.tools.catalog(allowed);
      const inputChars = JSON.stringify({ message: ctx.turn.message, evidence, context: ctx.turn.context, history, toolCatalog: catalog, observations }).length;
      if (inputChars > ctx.budget.config.maxInputChars) throw new AgentXError('MODEL_INPUT_TOO_LARGE');
      ctx.budget.model(inputChars);
      const startedAt = Date.now();
      const result = await this.harness.step({ agent, instructions: RUNTIME_INSTRUCTIONS + '\n' + instructions,
        message: ctx.turn.message, evidence, context: ctx.turn.context, history, toolCatalog: catalog,
        observations, library:await ctx.retrieval.status(), route, signal: ctx.budget.signal, maxOutputTokens: ctx.budget.config.maxOutputTokens, maxInputChars: ctx.budget.config.maxInputChars });
      ctx.budget.check();
      ctx.budget.event('model.completed', { durationMs: Date.now() - startedAt, ...(result.usage || {}) });
      return modelOutputSchema.parse(result.output);
    };
    const consume = async (output: ModelOutput, allowed: string[], isSpecialist = false) => {
      if (isSpecialist && output.specialists.length) throw new AgentXError('SPECIALIST_RECURSION_BLOCKED');
      for (const tool of output.toolCalls) await call(tool.name, tool.input, allowed);
      for (const proposal of output.actions) {
        const tool = this.tools.get(proposal.tool);
        const input = tool.input.parse(proposal.input) as Record<string, unknown>;
        actions.push({ label: '建議：' + proposal.tool, tool: proposal.tool, input, state: 'suggested' });
      }
    };
    let output = await step('manager', 'Choose only needed specialists from: ' + compiled.specialists.join(', ') + '. You own the conversation. Answer the user directly with 3 to 5 concise, useful cited claims in their language. Use existing evidence when sufficient; call a specialist or tool only if needed.', compiled.tools);
    await consume(output, compiled.tools);
    const selected = output.specialists;
    for (const name of selected) {
      if (!compiled.specialists.includes(name)) throw new AgentXError('SPECIALIST_NOT_SELECTED_FOR_TURN');
      ctx.budget.specialist(name);
      const specialist = specialists[name]; const allowed = specialist.tools.filter(t => compiled.tools.includes(t));
      let result = await step(name, specialist.instructions, allowed);
      await consume(result, allowed, true);
      if (result.toolCalls.length) { result = await step(name, specialist.instructions + ' Return cited findings now.', allowed); if (result.toolCalls.length) throw new AgentXError('SPECIALIST_STEP_BUDGET_EXCEEDED'); await consume(result, allowed, true); }
      observations.push({ specialist: name, findings: enforceAnswer(result, ctx.ledger) });
      ctx.budget.event('specialist.completed', { specialist: name });
    }
    if (selected.length || output.toolCalls.length) {
      output = await step('manager', 'Synthesize final cited answer. No more specialist or tool calls.', compiled.tools);
      if (output.toolCalls.length || output.specialists.length) throw new AgentXError('FINAL_STEP_HAS_ACTIONS');
      await consume(output, compiled.tools);
    }
    const answer = enforceAnswer(output, ctx.ledger);
    return { answer: answer.answer || retrievalAnswer([...ctx.ledger.values()], ctx.turn.clientState?.locale),
      evidence: answer.evidence.length ? answer.evidence : [...ctx.ledger.values()], actions, limitations,
      status: actions.some(a => a.state === 'suggested') ? 'needs_approval' as const : 'completed' as const };
  }
}
export type ManagerResult = Pick<AgentXAnswer, 'answer' | 'evidence' | 'actions' | 'limitations'> & { status: AgentXAnswer['run']['status'] };
