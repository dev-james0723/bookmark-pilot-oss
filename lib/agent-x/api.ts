import 'server-only';
import { NextRequest, NextResponse } from 'next/server';
import { requireOwnerApi } from '../owner-api';
import { requireXConfig } from '../x-session';
import { decodeOwnerSession, expectedOwner, OWNER_COOKIE } from './owner-session';

export function requireAgentOwner(request: NextRequest): { response: NextResponse } | { ownerId: string } {
  const raw = request.cookies.get(OWNER_COOKIE)?.value;
  if (raw) {
    let config;
    try { config = requireXConfig(); } catch { return { response: agentJson({ error: 'not-configured' }, 503) }; }
    if (request.method !== 'GET' && request.headers.get('origin') !== new URL(config.appUrl).origin) return { response: agentJson({ error: 'invalid-origin' }, 403) };
    try {
      const session = decodeOwnerSession(raw, config.key);
      if (!expectedOwner(session.username, config.owner)) return { response: agentJson({ error: 'owner-required' }, 403) };
      return { ownerId: session.userId };
    } catch { return { response: agentJson({ error: 'sign-in-required' }, 401) }; }
  }
  const owner = requireOwnerApi(request); if (owner.response) return { response: owner.response };
  if (!expectedOwner(owner.session.username, owner.config.owner)) {
    return { response: NextResponse.json({ error:'owner-required' },{status:403}) };
  }
  if (owner.session.expiresAt <= Date.now()) return { response: agentJson({ error: 'sign-in-required' }, 401) };
  return { ownerId:owner.session.userId };
}
export function agentJson(data: unknown, status = 200) { return NextResponse.json(data,{status,headers:{'Cache-Control':'private, no-store'}}); }
export async function boundedBody(request: NextRequest) { const text=await request.text(); if (text.length>18000) throw new Error('INPUT_TOO_LARGE'); return JSON.parse(text); }
export function apiFailure(error: unknown) {
  const tooLarge = error instanceof Error && error.message === 'INPUT_TOO_LARGE';
  const invalid = error instanceof SyntaxError || (error instanceof Error && error.name === 'ZodError');
  return agentJson({error:tooLarge || invalid ? 'invalid-input' : 'agent-runtime-unavailable'}, tooLarge ? 413 : invalid ? 400 : 503);
}
