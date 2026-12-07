import { NextRequest } from 'next/server';
import { requireAgentOwner, agentJson } from '../../../../lib/agent-x/api';
import { agentXConfig } from '../../../../lib/agent-x/config';
import { routeModel } from '../../../../lib/agent-x/model-router';
import { encodeOwnerSession, expectedOwner, OWNER_COOKIE } from '../../../../lib/agent-x/owner-session';
import { requireOwnerApi } from '../../../../lib/owner-api';
import { encodeSession, sessionCookie } from '../../../../lib/x-session';
import { fetchXMe, refreshAccessToken } from '../../../../lib/x-oauth';

export const runtime = 'nodejs';
function connected() {
  const route = routeModel(agentXConfig(), 'standard_reasoning');
  return agentJson({ connected: true, reasoningAvailable: route.available, blocker: route.blocker });
}
// One renewal before parallel context/thread requests. Never expose OAuth credentials.
export async function POST(request: NextRequest) {
  if (request.cookies.has(OWNER_COOKIE)) {
    const owner = requireAgentOwner(request);
    return 'response' in owner ? owner.response : connected();
  }
  const owner = requireOwnerApi(request);
  if (owner.response) return owner.response;
  if (!expectedOwner(owner.session.username, owner.config.owner)) return agentJson({ error: 'owner-required' }, 403);
  try {
    const signal = AbortSignal.timeout(10000);
    let session = owner.session;
    if (session.expiresAt <= Date.now() + 60000) {
      if (!session.refreshToken) return agentJson({ error: 'sign-in-required' }, 401);
      const token = await refreshAccessToken(session.refreshToken, owner.config.clientId, owner.config.clientSecret, signal);
      session = { ...session, ...token };
    }
    const user = await fetchXMe(session.accessToken, signal);
    if (user.id !== owner.session.userId || !expectedOwner(user.username, owner.config.owner)) return agentJson({ error: 'owner-required' }, 403);
    const response = connected();
    const options = { ...sessionCookie, secure: process.env.NODE_ENV === 'production' };
    response.cookies.set('bp_x_session', encodeSession(session, owner.config.key), options);
    response.cookies.set(OWNER_COOKIE, encodeOwnerSession(user, owner.config.key), options);
    return response;
  } catch { return agentJson({ error: 'sign-in-required' }, 401); }
}
