import { z } from 'zod';

const tokenSchema = z.object({
  token_type: z.string(),
  expires_in: z.number().positive(),
  access_token: z.string().min(1),
  refresh_token: z.string().min(1).optional(),
  scope: z.string().optional(),
});

export type XTokenBundle = {
  accessToken: string;
  refreshToken?: string;
  expiresAt: number;
  scope: string;
};

export function basicClientAuth(clientId: string, clientSecret: string) {
  return 'Basic ' + Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
}

export function exchangeBody(
  code: string,
  verifier: string,
  redirectUri: string,
) {
  return new URLSearchParams({
    code,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
    code_verifier: verifier,
  });
}
export function refreshBody(refreshToken: string) {
  return new URLSearchParams({
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
}

export function isExpectedOwner(actual: string, expected: string) {
  return actual.trim().toLowerCase() === expected.trim().toLowerCase();
}

export function normalizeTokenResponse(
  input: unknown,
  nowMs = Date.now(),
): XTokenBundle {
  const value = tokenSchema.parse(input);
  return {
    accessToken: value.access_token,
    refreshToken: value.refresh_token,
    expiresAt: nowMs + value.expires_in * 1000,
    scope: value.scope ?? '',
  };
}

async function tokenRequest(
  body: URLSearchParams,
  clientId: string,
  clientSecret: string,
  signal?: AbortSignal,
) {
  const response = await fetch('https://api.x.com/2/oauth2/token', {
    method: 'POST',
    headers: {
      Authorization: basicClientAuth(clientId, clientSecret),
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body,
    cache: 'no-store',
    signal,
  });
  const data = await response.json();
  if (!response.ok) {
    throw new Error(`X_TOKEN_EXCHANGE_FAILED_${response.status}`);
  }
  return normalizeTokenResponse(data);
}

export function exchangeCode(
  code: string,
  verifier: string,
  redirectUri: string,
  clientId: string,
  clientSecret: string,
) {
  return tokenRequest(
    exchangeBody(code, verifier, redirectUri),
    clientId,
    clientSecret,
  );
}

export async function refreshAccessToken(
  refreshToken: string,
  clientId: string,
  clientSecret: string,
  signal?: AbortSignal,
) {
  const next = await tokenRequest(
    refreshBody(refreshToken),
    clientId,
    clientSecret,
    signal,
  );
  return {
    ...next,
    refreshToken: next.refreshToken ?? refreshToken,
  };
}
export async function fetchXMe(accessToken: string, signal?: AbortSignal) {
  const response = await fetch(
    'https://api.x.com/2/users/me?user.fields=id,name,username,profile_image_url',
    {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: 'no-store',
      signal,
    },
  );
  const payload = await response.json();
  if (!response.ok || !payload?.data?.id || !payload?.data?.username) {
    throw new Error(`X_USER_LOOKUP_FAILED_${response.status}`);
  }
  return payload.data as {
    id: string;
    name?: string;
    username: string;
    profile_image_url?: string;
  };
}

export async function fetchBookmarksPage(
  accessToken: string,
  userId: string,
  paginationToken?: string | null,
  maxResults = 10,
) {
  const url = new URL(`https://api.x.com/2/users/${userId}/bookmarks`);
  url.searchParams.set('max_results', String(Math.max(1, Math.min(100, maxResults))));
  url.searchParams.set('tweet.fields', 'created_at,author_id,entities,attachments');
  url.searchParams.set('expansions', 'author_id,attachments.media_keys');
  url.searchParams.set('user.fields', 'username,name');
  url.searchParams.set('media.fields', 'url,preview_image_url,type,width,height,duration_ms,variants');
  if (paginationToken) url.searchParams.set('pagination_token', paginationToken);
  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: 'no-store',
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(`X_BOOKMARKS_FAILED_${response.status}`);
  return payload;
}
