import { randomUUID } from 'node:crypto';
import { AgentXError, type SafeEvent, type SpecialistName } from './contracts';
import type { AgentXConfig } from './config';

export class RunBudget {
  readonly traceId: string;
  readonly events: SafeEvent[] = [];
  tools = 0; specialists = 0; models = 0; tokens = 0;
  constructor(readonly config: AgentXConfig, readonly signal: AbortSignal, traceId?: string) { this.traceId = traceId || 'ax_' + randomUUID().replaceAll('-', ''); }
  check() { if (this.signal.aborted) throw new AgentXError(this.signal.reason === 'TIMEOUT' ? 'TIMEOUT' : 'CANCELLED'); }
  tool() { this.check(); if (++this.tools > this.config.maxToolCalls) throw new AgentXError('TOOL_BUDGET_EXCEEDED'); }
  specialist(name: SpecialistName) { this.check(); if (++this.specialists > this.config.maxSpecialistCalls) throw new AgentXError('SPECIALIST_BUDGET_EXCEEDED'); this.event('specialist.started', { specialist: name }); }
  model(inputChars: number) {
    this.check();
    const reservation = inputChars + this.config.maxOutputTokens; // conservative upper bound, also for CJK
    if (++this.models > this.config.maxModelCalls || this.tokens + reservation > this.config.maxTotalTokens) throw new AgentXError('MODEL_BUDGET_EXCEEDED');
    this.tokens += reservation;
  }
  event(type: string, data: Omit<SafeEvent, 'seq' | 'type' | 'at'> = {}) {
    this.events.push({ seq: this.events.length + 1, type, at: new Date().toISOString(), ...data });
  }
}
