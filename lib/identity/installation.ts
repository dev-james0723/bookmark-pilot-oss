import { randomBytes, createHash } from 'node:crypto';
import { z } from 'zod';

/**
 * Generalized Open Source Identity, Installation, Workspace & Provider Account model.
 * Decouples application identity from any single social provider (such as X).
 *
 * A user may run Bookmark Pilot:
 *   - standalone (no social accounts connected)
 *   - with X only
 *   - with Instagram only (no X identity required)
 *   - with both X and Instagram (and additional permitted accounts)
 *   - in isolated multi-user mode when explicitly enabled
 */

export type AuthMode = 'local' | 'x_oauth' | 'multi_user';
export type ProviderKind = 'x' | 'instagram' | 'threads' | 'web' | 'local';
export type WorkspaceRole = 'owner' | 'member' | 'viewer';

export const installationConfigSchema = z.object({
  schemaVersion: z.literal(1),
  installationId: z.string().regex(/^ins_[a-z0-9]{16,40}$/),
  authMode: z.enum(['local', 'x_oauth', 'multi_user']),
  multiUserEnabled: z.boolean(),
  defaultWorkspaceId: z.string().regex(/^ws_[a-z0-9_-]{4,64}$/),
  appUrl: z.string().url(),
  displayName: z.string().trim().min(1).max(64),
  createdAt: z.string(),
});

export type InstallationConfig = z.infer<typeof installationConfigSchema>;

export interface UserRecord {
  id: string;
  handle: string;
  displayName: string;
  authMethod: 'local' | 'x_oauth' | 'oidc';
  createdAt: string;
}

export interface WorkspaceRecord {
  id: string;
  name: string;
  ownerUserId: string;
  isolationMode: 'single_user' | 'multi_tenant';
  createdAt: string;
}

export interface ProviderAccountRecord {
  id: string;
  workspaceId: string;
  userId: string;
  provider: ProviderKind;
  externalAccountId: string;
  handle: string;
  status: 'connected' | 'disconnected' | 'revoked' | 'challenge_paused';
  connectedAt: string;
  revokedAt?: string;
}

export interface AuthorizedPrincipal {
  userId: string;
  workspaceId: string;
  displayName: string;
  role: WorkspaceRole;
  authMethod: 'local' | 'x_oauth' | 'oidc';
  /** Provider-specific account ID if authenticated via X OAuth; optional for standalone/Instagram-only users. */
  xUserId?: string;
  xUsername?: string;
}

export function generateStableId(prefix: 'ins' | 'usr' | 'ws' | 'acct' | 'grant'): string {
  return `${prefix}_${randomBytes(12).toString('hex')}`;
}

export function resolveAuthMode(env: NodeJS.ProcessEnv = process.env): AuthMode {
  const explicit = env.BOOKMARK_PILOT_AUTH_MODE?.trim().toLowerCase();
  if (explicit === 'local' || explicit === 'x_oauth' || explicit === 'multi_user') {
    return explicit;
  }
  if (env.BOOKMARK_PILOT_MULTI_USER === 'true') {
    return 'multi_user';
  }
  if (env.X_CLIENT_ID && env.X_CLIENT_SECRET && env.X_OWNER_USERNAME) {
    return 'x_oauth';
  }
  return 'local';
}

export function getInstallationDisplayName(env: NodeJS.ProcessEnv = process.env): string {
  const configured = env.BOOKMARK_PILOT_DISPLAY_NAME?.trim();
  if (configured && configured.length <= 64) return configured;
  const xOwner = env.X_OWNER_USERNAME?.trim().replace(/^@/, '');
  if (xOwner) return `@${xOwner}`;
  return 'Personal Library';
}

export function getAppUrl(env: NodeJS.ProcessEnv = process.env): string {
  return env.APP_URL?.trim() || 'http://localhost:3000';
}

/**
 * Deterministic tenant-scoped namespace key for records, collections, sync cursors,
 * grants, jobs, media, embeddings, caches, and Shared Brain memory projections.
 */
export function namespaceKey(
  workspaceId: string,
  resource: 'bookmark' | 'collection' | 'cursor' | 'grant' | 'job' | 'media' | 'embedding' | 'cache' | 'memory',
  resourceId: string,
): string {
  if (!/^[a-zA-Z0-9_-]{2,80}$/.test(workspaceId)) {
    throw new Error('INVALID_WORKSPACE_ID');
  }
  if (!/^[a-zA-Z0-9_.:-]{1,180}$/.test(resourceId)) {
    throw new Error('INVALID_RESOURCE_ID');
  }
  return `ws:${workspaceId}:${resource}:${resourceId}`;
}

/**
 * Server-side tenant isolation check. Never trusts client-supplied owner/workspace IDs.
 */
export function assertWorkspaceAccess(
  principal: AuthorizedPrincipal,
  targetWorkspaceId: string,
  requiredRole: WorkspaceRole = 'viewer',
): void {
  if (!principal.workspaceId || principal.workspaceId !== targetWorkspaceId) {
    throw new Error('TENANT_ACCESS_DENIED');
  }
  const rank: Record<WorkspaceRole, number> = { viewer: 1, member: 2, owner: 3 };
  if (rank[principal.role] < rank[requiredRole]) {
    throw new Error('INSUFFICIENT_WORKSPACE_ROLE');
  }
}

export function assertProviderAccountOwnership(
  principal: AuthorizedPrincipal,
  account: ProviderAccountRecord,
): void {
  assertWorkspaceAccess(principal, account.workspaceId, 'member');
  if (principal.role !== 'owner' && account.userId !== principal.userId) {
    throw new Error('PROVIDER_ACCOUNT_ACCESS_DENIED');
  }
}

/**
 * In-memory / portable workspace registry for local-first operation and deterministic testing.
 * Supports disconnecting or replacing one provider account without damaging other provider data.
 */
export class TenantWorkspaceRegistry {
  private readonly workspaces = new Map<string, WorkspaceRecord>();
  private readonly accounts = new Map<string, ProviderAccountRecord>();
  private readonly records = new Map<string, Map<string, { workspaceId: string; provider: ProviderKind; accountId: string | null; payload: unknown }>>();

  createWorkspace(ownerUserId: string, name: string, isolationMode: 'single_user' | 'multi_tenant' = 'single_user'): WorkspaceRecord {
    const ws: WorkspaceRecord = {
      id: generateStableId('ws'),
      name: name.trim().slice(0, 80) || 'Personal Workspace',
      ownerUserId,
      isolationMode,
      createdAt: new Date().toISOString(),
    };
    this.workspaces.set(ws.id, ws);
    this.records.set(ws.id, new Map());
    return ws;
  }

  connectProviderAccount(
    principal: AuthorizedPrincipal,
    provider: ProviderKind,
    externalAccountId: string,
    handle: string,
  ): ProviderAccountRecord {
    assertWorkspaceAccess(principal, principal.workspaceId, 'owner');
    const acct: ProviderAccountRecord = {
      id: generateStableId('acct'),
      workspaceId: principal.workspaceId,
      userId: principal.userId,
      provider,
      externalAccountId,
      handle,
      status: 'connected',
      connectedAt: new Date().toISOString(),
    };
    this.accounts.set(acct.id, acct);
    return acct;
  }

  disconnectProviderAccount(principal: AuthorizedPrincipal, accountId: string): ProviderAccountRecord {
    const acct = this.accounts.get(accountId);
    if (!acct) throw new Error('PROVIDER_ACCOUNT_NOT_FOUND');
    assertProviderAccountOwnership(principal, acct);
    const updated: ProviderAccountRecord = {
      ...acct,
      status: 'revoked',
      revokedAt: new Date().toISOString(),
    };
    this.accounts.set(accountId, updated);
    // Intentionally preserves records belonging to other accounts and existing imported data.
    return updated;
  }

  listProviderAccounts(principal: AuthorizedPrincipal): ProviderAccountRecord[] {
    return [...this.accounts.values()].filter(
      (a) => a.workspaceId === principal.workspaceId && (principal.role === 'owner' || a.userId === principal.userId),
    );
  }

  putScopedRecord(
    principal: AuthorizedPrincipal,
    recordId: string,
    provider: ProviderKind,
    accountId: string | null,
    payload: unknown,
  ): string {
    assertWorkspaceAccess(principal, principal.workspaceId, 'member');
    if (accountId) {
      const acct = this.accounts.get(accountId);
      if (!acct) throw new Error('PROVIDER_ACCOUNT_NOT_FOUND');
      assertProviderAccountOwnership(principal, acct);
    }
    const key = namespaceKey(principal.workspaceId, 'bookmark', recordId);
    const bucket = this.records.get(principal.workspaceId);
    if (!bucket) throw new Error('WORKSPACE_NOT_FOUND');
    bucket.set(key, { workspaceId: principal.workspaceId, provider, accountId, payload });
    return key;
  }

  readScopedRecord(principal: AuthorizedPrincipal, targetWorkspaceId: string, recordId: string): unknown {
    assertWorkspaceAccess(principal, targetWorkspaceId, 'viewer');
    const key = namespaceKey(targetWorkspaceId, 'bookmark', recordId);
    return this.records.get(targetWorkspaceId)?.get(key)?.payload ?? null;
  }

  listWorkspaceRecords(principal: AuthorizedPrincipal, targetWorkspaceId: string) {
    assertWorkspaceAccess(principal, targetWorkspaceId, 'viewer');
    return [...(this.records.get(targetWorkspaceId)?.values() ?? [])];
  }
}

export function hashHighEntropyToken(rawToken: string): string {
  return createHash('sha256').update(rawToken).digest('hex');
}
