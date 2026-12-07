import type { ModelRoute } from './contracts';

export type AgentXConfig = {
  enabled: boolean; mutations: boolean; proactive: boolean;
  provider: 'gateway' | 'openai'; primaryModel?: string; fastModel?: string; researchModel?: string;
  gatewayAuth: 'api-key' | 'oidc';
  maxToolCalls: number; maxSpecialistCalls: number; maxRunSeconds: number;
  maxEvidence: number; maxModelCalls: number; maxOutputTokens: number; maxInputChars: number;
  maxTotalTokens: number;
};
function cap(value: string | undefined, fallback: number, ceiling: number) {
  const n = Number(value); return Number.isFinite(n) && n >= 1 ? Math.min(ceiling, Math.floor(n)) : fallback;
}
export function agentXConfig(env: Record<string, string | undefined> = process.env): AgentXConfig {
  if (env.BOOKMARK_AGENT_PROVIDER && !['gateway', 'openai'].includes(env.BOOKMARK_AGENT_PROVIDER)) throw new Error('AGENT_PROVIDER_INVALID');
  if (env.BOOKMARK_AGENT_GATEWAY_AUTH && !['api-key', 'oidc'].includes(env.BOOKMARK_AGENT_GATEWAY_AUTH)) throw new Error('GATEWAY_AUTH_INVALID');
  return {
    enabled: env.BOOKMARK_AGENT_X_ENABLED === '1', mutations: env.BOOKMARK_AGENT_X_MUTATIONS_ENABLED === '1',
    proactive: env.BOOKMARK_AGENT_X_PROACTIVE_ENABLED === '1',
    provider: env.BOOKMARK_AGENT_PROVIDER === 'openai' ? 'openai' : 'gateway',
    gatewayAuth: env.BOOKMARK_AGENT_GATEWAY_AUTH === 'oidc' ? 'oidc' : 'api-key',
    primaryModel: env.BOOKMARK_AGENT_PRIMARY_MODEL, fastModel: env.BOOKMARK_AGENT_FAST_MODEL,
    researchModel: env.BOOKMARK_AGENT_RESEARCH_MODEL,
    maxToolCalls: cap(env.BOOKMARK_AGENT_MAX_TOOL_CALLS, 12, 12),
    maxSpecialistCalls: cap(env.BOOKMARK_AGENT_MAX_SPECIALIST_CALLS, 3, 3),
    maxRunSeconds: cap(env.BOOKMARK_AGENT_MAX_RUN_SECONDS, 90, 90),
    maxEvidence: 20, maxModelCalls: 6, maxOutputTokens: 1400, maxInputChars: 28000, maxTotalTokens: 48000,
  };
}
export function unavailableRoute(reason: string): ModelRoute {
  return { workload: 'deterministic', provider: 'local', model: null, reason, available: false, blocker: reason };
}
