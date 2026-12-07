import { normalizeTurn } from './context';
import { agentXConfig, unavailableRoute, type AgentXConfig } from './config';
import { routeModel } from './model-router';
import { AgentXError, turnSchema, type AgentXTurn, type AgentXAnswer, type BookmarkData, type ModelRoute } from './contracts';
import { RunBudget } from './trace';
import type { AgentSessionStore, AgentRun } from './session';
import type { AgentXManager } from './manager';
import type { RetrievalAdapter } from './retrieval-adapter';
import { compileCapabilities } from './capability-compiler';
import { retrievalAnswer } from './answer-policy';
import type { LibraryStatus } from '../library-inventory';

export class AgentXService {
  constructor(private readonly sessions: AgentSessionStore, private readonly manager: AgentXManager,
    private readonly data: BookmarkData, private readonly retrieval: RetrievalAdapter,
    private readonly config: AgentXConfig = agentXConfig(),
    private readonly route: (workload: ReturnType<typeof compileCapabilities>['workload']) => ModelRoute = w => routeModel(config, w)) {}
  async prepare(ownerId: string, raw: unknown) {
    if (!ownerId) throw new AgentXError('OWNER_REQUIRED');
    const turn = normalizeTurn(turnSchema.parse(raw)); compileCapabilities(turn);
    const budget = new RunBudget(this.config, new AbortController().signal);
    const run = await this.sessions.prepare(ownerId, turn, budget.traceId);
    return { turn, run };
  }
  async execute(ownerId: string, turn: AgentXTurn, run: AgentRun, outerSignal?: AbortSignal): Promise<AgentXAnswer | undefined> {
    if (!ownerId) throw new AgentXError('OWNER_REQUIRED');
    if (!await this.sessions.claim(ownerId, run.id)) return (await this.sessions.getRun(ownerId, run.id))?.answer;
    const controller = new AbortController();
    const onAbort = () => controller.abort('CANCELLED');
    if (outerSignal?.aborted) onAbort(); else outerSignal?.addEventListener('abort', onAbort, { once: true });
    const timer = setTimeout(() => controller.abort('TIMEOUT'), this.config.maxRunSeconds * 1000);
    // Durable cancel is effective across processes. Persistence failure stops new effects.
    const poll = setInterval(() => {
      void this.sessions.getRun(ownerId, run.id).then(r => { if (!r || r.status === 'cancelled') controller.abort('CANCELLED'); })
        .catch(() => controller.abort('STATE_UNAVAILABLE'));
    }, 750);
    const budget = new RunBudget(this.config, controller.signal, run.traceId);
    const ledger = new Map<string, import('./contracts').Evidence>();
    const modelRoute = turn.clientState?.online === false ? unavailableRoute('OFFLINE_LOCAL_RECALL') : this.route(compileCapabilities(turn).workload);
    let answer: AgentXAnswer;
    let library:LibraryStatus;
    try {
      library=await this.retrieval.status();
      const rows=(await this.sessions.history(ownerId,run.threadId)).slice(-8);
      const recalled=await this.retrieval.rehydrate(rows.flatMap(r=>r.answer?.evidence || []),turn.context);
      for(const e of recalled) ledger.set(e.evidenceId,e);
      const history = rows.map(r => ({ role: r.role, text: r.text.slice(0, 800) }));
      // Bound a runner even if an adapter neglects to honor AbortSignal.
      const task = this.manager.run({ ownerId, runId: run.id, turn, data: this.data, retrieval: this.retrieval, budget, ledger,
        journal: this.sessions.journal(ownerId, run.id) }, modelRoute, history);
      let rejectAbort: () => void;
      const aborted = new Promise<never>((_, reject) => { rejectAbort = () => reject(new AgentXError(controller.signal.reason === 'TIMEOUT' ? 'TIMEOUT' : 'CANCELLED')); controller.signal.addEventListener('abort', rejectAbort, { once: true }); });
      const result = await Promise.race([task, aborted]).finally(() => controller.signal.removeEventListener('abort', rejectAbort));
      budget.check();
      answer = { answer: result.answer, evidence: result.evidence, actions: result.actions, limitations: result.limitations,
        run: { runId: run.id, traceId: run.traceId, threadId: run.threadId, status: result.status },
        mode: modelRoute.available ? 'cloud' : turn.clientState?.online === false ? 'local-recall' : 'retrieval-only', route: modelRoute, events: budget.events,
        library };
    } catch (error) {
      const code = error instanceof AgentXError ? error.code : 'RUN_FAILED';
      const cancelled = controller.signal.aborted && controller.signal.reason !== 'TIMEOUT' && controller.signal.reason !== 'STATE_UNAVAILABLE';
      answer = { answer: cancelled ? '已取消；不會排隊在重連後執行。' : retrievalAnswer([...ledger.values()], turn.clientState?.locale, budget.events.some(event => event.type === 'model.completed')),
        evidence: [...ledger.values()], actions: [], limitations: [code], mode: 'retrieval-only', route: modelRoute,
        library:library || {loaded:0,totalStored:null,complete:false,lastSuccessAt:null,observedAt:new Date().toISOString(),stale:true,reason:'LIBRARY_UNAVAILABLE'},
        run: { runId: run.id, traceId: run.traceId, threadId: run.threadId, status: cancelled ? 'cancelled' : code === 'NEEDS_APPROVAL' || code === 'MUTATIONS_DISABLED' ? 'needs_approval' : 'failed' }, events: budget.events };
    } finally { clearTimeout(timer); clearInterval(poll); outerSignal?.removeEventListener('abort', onAbort); }
    if(answer.library?.stale)answer.limitations.push('LIBRARY_STALE');
    if(answer.library&&!answer.library.complete)answer.limitations.push('INVENTORY_INCOMPLETE');
    await this.sessions.finish(ownerId, run, answer);
    return answer;
  }
}
