import type { AgentXConfig } from './config';
import type { ModelRoute, Workload } from './contracts';

export function routeModel(config: AgentXConfig, workload: Workload, env: Record<string, string | undefined> = process.env): ModelRoute {
  const model = workload === 'research' ? config.researchModel : workload === 'fast_language' ? config.fastModel : config.primaryModel;
  const route: ModelRoute = { workload, provider: config.provider, model: model ?? null,
    reason: workload === 'fast_language' ? 'Focused saved-item reading' : workload === 'research' ? 'Explicit current-research request' : 'Library synthesis', available: true };
  let blocker: string | undefined;
  if (!config.enabled) blocker = 'AGENT_X_DISABLED';
  else if (!model) blocker = 'MODEL_NOT_CONFIGURED';
  else if (config.provider === 'gateway') {
    route.reason += config.gatewayAuth === 'oidc' ? ' via Vercel OIDC' : ' via Gateway API key';
    if (config.gatewayAuth === 'oidc' ? env.VERCEL !== '1' && !env.VERCEL_OIDC_TOKEN : !env.AI_GATEWAY_API_KEY) blocker = config.gatewayAuth === 'oidc' ? 'GATEWAY_OIDC_UNAVAILABLE' : 'GATEWAY_SECRET_NOT_BOUND';
    else if (!model.includes('/') || !/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:/-]+$/.test(model)) blocker = 'GATEWAY_MODEL_MUST_BE_QUALIFIED';
    else {
      try { const endpoint = new URL(env.AI_GATEWAY_ENDPOINT || 'https://ai-gateway.vercel.sh/v1');
        if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) blocker = 'GATEWAY_ENDPOINT_INVALID';
        if (config.gatewayAuth === 'oidc' && (endpoint.origin !== 'https://ai-gateway.vercel.sh' || endpoint.pathname.replace(/\/$/, '') !== '/v1')) blocker = 'GATEWAY_OIDC_ENDPOINT_INVALID';
      } catch { blocker = 'GATEWAY_ENDPOINT_INVALID'; }
    }
  } else if (!env.OPENAI_API_KEY) blocker = 'OPENAI_SECRET_NOT_CONFIGURED';
  if (blocker) return { ...route, available: false, blocker };
  return route;
}
