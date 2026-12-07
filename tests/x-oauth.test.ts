import { describe, expect, it } from 'vitest';
import {
  basicClientAuth,
  exchangeBody,
  isExpectedOwner,
  normalizeTokenResponse,
  refreshBody,
} from '../lib/x-oauth';

describe('X OAuth 2.0 helpers', () => {
  it('uses confidential-client basic authentication', () => {
    expect(basicClientAuth('client', 'secret')).toBe(
      'Basic ' + Buffer.from('client:secret').toString('base64'),
    );
  });

  it('builds an authorization-code exchange without leaking the secret', () => {
    const body = exchangeBody('code', 'verifier', 'https://example.com/callback');
    expect(Object.fromEntries(body)).toEqual({
      code: 'code',
      grant_type: 'authorization_code',
      redirect_uri: 'https://example.com/callback',
      code_verifier: 'verifier',
    });
  });

  it('builds a refresh request', () => {
    expect(Object.fromEntries(refreshBody('refresh'))).toEqual({
      refresh_token: 'refresh',
      grant_type: 'refresh_token',
    });
  });

  it('matches the single allowed owner case-insensitively', () => {
    expect(isExpectedOwner('DemoOwner', 'demoowner')).toBe(true);
    expect(isExpectedOwner('someone-else', 'demoowner')).toBe(false);
  });

  it('normalizes token lifetime and keeps a rotated refresh token', () => {
    const token = normalizeTokenResponse({
      token_type: 'bearer',
      expires_in: 7200,
      access_token: 'access',
      refresh_token: 'refresh-2',
      scope: 'tweet.read users.read bookmark.read offline.access',
    }, 1_000);
    expect(token.expiresAt).toBe(7_201_000);
    expect(token.refreshToken).toBe('refresh-2');
  });
});
