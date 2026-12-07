/**
 * Generalized X (Twitter) Provider Adapter for Bookmark Pilot Open Source Edition.
 * Supports user-owned BYO developer apps, official OAuth 2.0 Authorization Code + PKCE,
 * multi-account isolation, explicit daily request budgets, spending controls, and
 * truthful separation between observed browser/share clicks and verified X Bookmark API records.
 */

export interface XProviderCapabilities {
  provider: 'x';
  officialApi: true;
  authFlow: 'oauth2_pkce_byo_app';
  supportsMultipleAccounts: true;
  supportsHistoricalBackfill: true;
  supportsIncrementalPolling: true;
  supportsBookmarkFolders: 'tier_dependent';
  supportsNativeSaveWebhook: false;
  freeUnlimitedApi: false;
  limitations: string[];
}

export const X_PROVIDER_CAPABILITIES: XProviderCapabilities = {
  provider: 'x',
  officialApi: true,
  authFlow: 'oauth2_pkce_byo_app',
  supportsMultipleAccounts: true,
  supportsHistoricalBackfill: true,
  supportsIncrementalPolling: true,
  supportsBookmarkFolders: 'tier_dependent',
  supportsNativeSaveWebhook: false,
  freeUnlimitedApi: false,
  limitations: [
    'Requires a user-owned X Developer App (Client ID & Client Secret) with bookmark.read, tweet.read, users.read, and offline.access scopes.',
    'X API usage is metered by X; Bookmark Pilot does not provide free unlimited X API access.',
    'X does not provide a native personal bookmark save webhook; synchronization uses bounded incremental polling.',
    'Browser extension or iOS Share captures are recorded as user-authorized observations until verified by the official X Bookmark API.',
  ],
};

export interface XByoAppConfig {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  maxAccounts: number;
  dailyRequestCap: number;
  minIntervalMinutes: number;
}

export function validateXByoAppConfig(env: Record<string, string | undefined> = process.env): {
  configured: boolean;
  missing: string[];
  config?: XByoAppConfig;
} {
  const missing: string[] = [];
  if (!env.X_CLIENT_ID?.trim()) missing.push('X_CLIENT_ID');
  if (!env.X_CLIENT_SECRET?.trim()) missing.push('X_CLIENT_SECRET');
  const appUrl = env.APP_URL?.trim() || 'http://localhost:3000';
  if (missing.length > 0) {
    return { configured: false, missing };
  }
  const rawMaxAccounts = Number(env.X_MAX_ACCOUNTS ?? 10);
  const maxAccounts = Number.isInteger(rawMaxAccounts) && rawMaxAccounts >= 1 && rawMaxAccounts <= 50 ? rawMaxAccounts : 10;
  const rawCap = Number(env.X_MULTI_REQUESTS_PER_DAY ?? 50);
  const dailyRequestCap = Number.isInteger(rawCap) && rawCap >= 1 && rawCap <= 600 ? rawCap : 50;
  const rawInterval = Number(env.X_MULTI_MIN_INTERVAL_MINUTES ?? 15);
  const minIntervalMinutes = Number.isInteger(rawInterval) && rawInterval >= 5 && rawInterval <= 1440 ? rawInterval : 15;

  return {
    configured: true,
    missing: [],
    config: {
      clientId: env.X_CLIENT_ID!.trim(),
      clientSecret: env.X_CLIENT_SECRET!.trim(),
      redirectUri: `${appUrl.replace(/\/$/, '')}/api/x/callback`,
      maxAccounts,
      dailyRequestCap,
      minIntervalMinutes,
    },
  };
}

export interface XBookmarkObservation {
  postId: string;
  workspaceId: string;
  observedAt: string;
  channel: 'browser_extension' | 'ios_share' | 'manual_url';
  verifiedByOfficialApi: false;
}

export function createXBookmarkObservation(
  workspaceId: string,
  postId: string,
  channel: XBookmarkObservation['channel'],
): XBookmarkObservation {
  if (!/^\d{1,25}$/.test(postId)) {
    throw new Error('INVALID_X_POST_ID');
  }
  return {
    postId,
    workspaceId,
    observedAt: new Date().toISOString(),
    channel,
    verifiedByOfficialApi: false,
  };
}
