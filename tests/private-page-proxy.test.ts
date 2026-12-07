import { afterEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { randomBytes } from 'node:crypto';
import { encodeSession } from '../lib/x-session';
import { proxy } from '../proxy';

const key = randomBytes(32).toString('base64');

function withSession(username?: string) {
  const request = new NextRequest('https://bookmarks.example.test/library?bookmark=x_101');
  if (username) request.cookies.set('bp_x_session', encodeSession({
    accessToken: 'synthetic-test-only', expiresAt: Date.now() + 3600000,
    scope: 'bookmark.read', userId: 'owner-test-id', username,
  }, key));
  return request;
}

function mockConfig() {
  vi.stubEnv('X_CLIENT_ID', 'synthetic-client-id');
  vi.stubEnv('X_CLIENT_SECRET', 'synthetic-client-secret');
  vi.stubEnv('TOKEN_ENCRYPTION_KEY', key);
  vi.stubEnv('APP_URL', 'https://bookmarks.example.test');
  vi.stubEnv('X_OWNER_USERNAME', 'expected_owner');
}
afterEach(() => vi.unstubAllEnvs());

describe('private page request barrier', () => {
  it('rejects unauthenticated bookmark RSC before any private page renders, preserving the deep link', () => {
    mockConfig();
    const response = proxy(withSession());
    expect(response.status).toBe(307);
    const url = new URL(response.headers.get('location')!);
    expect(url.pathname).toBe('/signin');
    expect(url.searchParams.get('next')).toBe('/library?bookmark=x_101');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
  });
  it('blocks every private page and RSC-prefetch URL before rendering data', () => {
    mockConfig();
    for (const pathname of ['/today', '/library', '/review', '/projects', '/graph', '/offline', '/settings', '/notifications']) {
      const request = new NextRequest('https://bookmarks.example.test' + pathname + '?_rsc=read', {
        headers: { RSC: '1' },
      });
      const response = proxy(request);
      expect(response.status, pathname).toBe(307);
      expect(new URL(response.headers.get('location')!).pathname).toBe('/signin');
    }
  });
  it('grants a correctly authenticated owner and refuses a different signed account', () => {
    mockConfig();
    const good = proxy(withSession('ExPeCtEd_OwNeR'));
    expect(good.status).toBe(200);
    expect(good.headers.get('x-middleware-next')).toBe('1');
    const wrong = proxy(withSession('another_account'));
    expect(wrong.status).toBe(307);
  });
  it('refuses malformed, tampered and config-less cookies', () => {
    mockConfig();
    const malformed = withSession();
    malformed.cookies.set('bp_x_session', 'bad.envelope');
    expect(proxy(malformed).status).toBe(307);
    const good = withSession('expected_owner');
    vi.stubEnv('TOKEN_ENCRYPTION_KEY', 'invalid');
    expect(proxy(good).status).toBe(307);
  });
  it('leaves public OAuth callback, login route and API auth layer untouched', () => {
    mockConfig();
    for (const route of ['/signin', '/api/x/connect', '/api/library/bookmarks']) {
      expect(proxy(new NextRequest('https://bookmarks.example.test' + route)).status).toBe(200);
    }
  });
});
