/**
 * User-owned AI Model Provider abstraction.
 * Ensures Bookmark Pilot works:
 *   1. With NO AI provider configured ('none') — full bookmark management, collections, search, offline, Obsidian export.
 *   2. With local models ('ollama', 'openai-compatible' local endpoint) — zero cloud spend.
 *   3. With user-owned cloud API keys ('openai', 'anthropic', 'gateway') — explicit cost summary before enabling.
 */

export type AiProviderKind =
  | 'none'
  | 'ollama'
  | 'openai'
  | 'openai-compatible'
  | 'anthropic'
  | 'gateway';

export interface AiProviderConfig {
  provider: AiProviderKind;
  baseUrl?: string;
  model: string | null;
  fastModel: string | null;
  metered: boolean;
  configured: boolean;
  costSummary: string;
}

export function resolveAiProviderConfig(env: NodeJS.ProcessEnv = process.env): AiProviderConfig {
  const raw = (env.BOOKMARK_AI_PROVIDER || env.BOOKMARK_AGENT_PROVIDER || 'none').trim().toLowerCase();

  if (raw === 'ollama') {
    const baseUrl = (env.OLLAMA_BASE_URL || 'http://127.0.0.1:11434').trim();
    const model = (env.OLLAMA_MODEL || 'llama3.2').trim();
    return {
      provider: 'ollama',
      baseUrl,
      model,
      fastModel: env.OLLAMA_FAST_MODEL?.trim() || model,
      metered: false,
      configured: true,
      costSummary: 'Local Ollama inference ($0 API cost; uses local compute only).',
    };
  }

  if (raw === 'openai-compatible') {
    const baseUrl = env.OPENAI_COMPATIBLE_BASE_URL?.trim();
    const model = env.OPENAI_COMPATIBLE_MODEL?.trim() || null;
    const isLocal = Boolean(baseUrl && /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\b/i.test(baseUrl));
    return {
      provider: 'openai-compatible',
      baseUrl,
      model,
      fastModel: env.OPENAI_COMPATIBLE_FAST_MODEL?.trim() || model,
      metered: !isLocal,
      configured: Boolean(baseUrl && model),
      costSummary: isLocal
        ? 'Local OpenAI-compatible server ($0 cloud API cost).'
        : 'User-owned OpenAI-compatible remote endpoint (billed directly by your chosen provider).',
    };
  }

  if (raw === 'openai') {
    const hasKey = Boolean(env.OPENAI_API_KEY?.trim());
    return {
      provider: 'openai',
      model: env.BOOKMARK_AGENT_PRIMARY_MODEL?.trim() || 'gpt-4o-mini',
      fastModel: env.BOOKMARK_AGENT_FAST_MODEL?.trim() || 'gpt-4o-mini',
      metered: true,
      configured: hasKey,
      costSummary: 'Metered OpenAI API (billed to your own OPENAI_API_KEY; bounded by per-run token caps).',
    };
  }

  if (raw === 'anthropic') {
    const hasKey = Boolean(env.ANTHROPIC_API_KEY?.trim());
    return {
      provider: 'anthropic',
      model: env.BOOKMARK_AGENT_PRIMARY_MODEL?.trim() || 'claude-3-5-sonnet-latest',
      fastModel: env.BOOKMARK_AGENT_FAST_MODEL?.trim() || 'claude-3-5-haiku-latest',
      metered: true,
      configured: hasKey,
      costSummary: 'Metered Anthropic API (billed to your own ANTHROPIC_API_KEY; bounded by per-run token caps).',
    };
  }

  if (raw === 'gateway') {
    const hasKey = Boolean(env.AI_GATEWAY_API_KEY?.trim() || env.BOOKMARK_AGENT_GATEWAY_AUTH === 'oidc');
    return {
      provider: 'gateway',
      model: env.BOOKMARK_AGENT_PRIMARY_MODEL?.trim() || null,
      fastModel: env.BOOKMARK_AGENT_FAST_MODEL?.trim() || null,
      metered: true,
      configured: hasKey,
      costSummary: 'Metered AI Gateway (billed to your configured gateway account).',
    };
  }

  return {
    provider: 'none',
    model: null,
    fastModel: null,
    metered: false,
    configured: false,
    costSummary: 'No AI provider configured ($0 cost). Bookmark management, search, collections, offline PWA, and Obsidian export remain fully usable.',
  };
}
