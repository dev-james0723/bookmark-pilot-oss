import { createHash } from 'node:crypto';
import {
  normalizeInstagramExport,
  normalizeInstagramCapture,
  type InstagramPreview,
} from '../instagram-saved-import';

/**
 * Capability-based Instagram Saved Collections Provider Abstraction.
 * Decoupled from X identity; works in standalone, Instagram-only, and dual-platform installations.
 *
 * Supported methods:
 *   A. meta_export          — Official user-provided Meta Accounts Center JSON/ZIP export.
 *   B. share_capture        — User-invoked share sheet / URL ingestion.
 *   C. instagram_graph_api  — Official Meta Instagram Graph API (limited to professional media metadata;
 *                             Meta does NOT expose personal Saved Collections via official OAuth API).
 *   D. instagrapi_local     — Optional local read-only Instagrapi connector (UNOFFICIAL; requires local
 *                             owner consent, local Keychain/secret storage, and pauses on challenges).
 */

export type InstagramSourceMethod =
  | 'meta_export'
  | 'share_capture'
  | 'instagram_graph_api'
  | 'instagrapi_local';

export interface InstagramMethodCapability {
  method: InstagramSourceMethod;
  official: boolean;
  requiresXIdentity: false;
  supportsCollectionEnumeration: boolean | 'partial';
  supportsIncrementalSync: boolean;
  supportsOriginalCollectionMembership: boolean | 'partial';
  credentialsStayLocal: true;
  bypassesChallenges: false;
  grantsSharedBrainAccess: false;
  limitations: string[];
}

export const INSTAGRAM_PROVIDER_MATRIX: Record<InstagramSourceMethod, InstagramMethodCapability> = {
  meta_export: {
    method: 'meta_export',
    official: true,
    requiresXIdentity: false,
    supportsCollectionEnumeration: 'partial',
    supportsIncrementalSync: false,
    supportsOriginalCollectionMembership: 'partial',
    credentialsStayLocal: true,
    bypassesChallenges: false,
    grantsSharedBrainAccess: false,
    limitations: [
      'Manual export from Meta Accounts Center (JSON/ZIP); does not automatically sync incrementally.',
      'Meta export files may omit collection folder names for some items, which are preserved as unassigned.',
    ],
  },
  share_capture: {
    method: 'share_capture',
    official: true,
    requiresXIdentity: false,
    supportsCollectionEnumeration: false,
    supportsIncrementalSync: false,
    supportsOriginalCollectionMembership: false,
    credentialsStayLocal: true,
    bypassesChallenges: false,
    grantsSharedBrainAccess: false,
    limitations: [
      'User-invoked per-item URL or share-sheet capture; does not enumerate existing saved collections.',
    ],
  },
  instagram_graph_api: {
    method: 'instagram_graph_api',
    official: true,
    requiresXIdentity: false,
    supportsCollectionEnumeration: false,
    supportsIncrementalSync: false,
    supportsOriginalCollectionMembership: false,
    credentialsStayLocal: true,
    bypassesChallenges: false,
    grantsSharedBrainAccess: false,
    limitations: [
      'Official Meta Instagram Graph API supports professional-account media metadata and save counts, NOT personal Saved Collections.',
    ],
  },
  instagrapi_local: {
    method: 'instagrapi_local',
    official: false,
    requiresXIdentity: false,
    supportsCollectionEnumeration: true,
    supportsIncrementalSync: true,
    supportsOriginalCollectionMembership: true,
    credentialsStayLocal: true,
    bypassesChallenges: false,
    grantsSharedBrainAccess: false,
    limitations: [
      'Unofficial local read-only connector (NOT an official Meta OAuth integration).',
      'Subject to Meta/Instagram terms of service and account-owner consent.',
      'Automatically pauses on rate limits, 2FA, or provider challenges; never bypasses challenges or uses proxy evasion.',
      'Source synchronization does not grant Shared Brain publication permission.',
    ],
  },
};

export interface InstagramSyncState {
  workspaceId: string;
  account: string;
  method: InstagramSourceMethod;
  status: 'not_connected' | 'active' | 'challenge_paused' | 'revoked' | 'error';
  lastAcceptedReceiptId: string | null;
  lastAcceptedAt: string | null;
  observedCollections: number;
  observedItems: number;
  inventoryComplete: boolean;
  lastError: string | null;
  brainPublishAuthorized: boolean;
}

export function normalizeInstagramUrlShare(
  workspaceId: string,
  account: string,
  rawUrl: string,
  note = '',
) {
  const cleanedAccount = account.trim().toLowerCase();
  if (!/^[a-z0-9_.]{1,30}$/.test(cleanedAccount)) {
    throw new Error('INVALID_INSTAGRAM_ACCOUNT');
  }
  const u = new URL(rawUrl);
  if (u.protocol !== 'https:' || !['instagram.com', 'www.instagram.com'].includes(u.hostname)) {
    throw new Error('INVALID_INSTAGRAM_URL');
  }
  const m = u.pathname.match(/^\/(p|reel|tv)\/([A-Za-z0-9_-]{1,100})\/?$/);
  if (!m) {
    throw new Error('UNSUPPORTED_INSTAGRAM_PATH');
  }
  const kind = m[1] as 'p' | 'reel' | 'tv';
  const code = m[2];
  const canonicalUrl = `https://www.instagram.com/${kind}/${code}/`;
  const receiptId = `rcpt_ig_${createHash('sha256').update(`${workspaceId}:${cleanedAccount}:${code}`).digest('hex').slice(0, 16)}`;
  return {
    receiptId,
    workspaceId,
    method: 'share_capture' as const,
    official: true,
    item: {
      id: `ig_${code}`,
      platform: 'instagram' as const,
      sourceId: code,
      sourceUrl: canonicalUrl,
      text: note.slice(0, 16000),
      author: '',
      capturedAt: new Date().toISOString(),
    },
  };
}

export function previewInstagramImport(
  documents: unknown[],
  account: string,
  mode: 'meta_export' | 'owner_capture',
): InstagramPreview {
  return mode === 'meta_export'
    ? normalizeInstagramExport(documents, account)
    : normalizeInstagramCapture(documents, account);
}

/**
 * Pause handler for provider challenges/rate-limits.
 * Strictly fails closed (never retries login, never bypasses challenges).
 */
export function handleInstagramProviderChallenge(
  state: InstagramSyncState,
  challengeCode: 'challenge_required' | 'login_required' | 'rate_limited' | 'two_factor_required',
): InstagramSyncState {
  return {
    ...state,
    status: 'challenge_paused',
    lastError: `PAUSED_ON_PROVIDER_${challengeCode.toUpperCase()}: manual owner resolution required; no automatic bypass`,
  };
}
