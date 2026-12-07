import { createHash } from 'node:crypto';

/**
 * Open Cognitive Stack (C03/C05) Shared Brain Memory-Source Adapter for Bookmark Pilot.
 *
 * Contract alignment:
 * - Never acts as a competing authoritative memory service.
 * - Strictly separates raw_source_evidence, normalized_record, derived_ai_analysis,
 *   inferred_preference, and user_confirmed_knowledge.
 * - Saved posts ALWAYS enter as `tier: 'candidate'` (never auto-promoted to canonical).
 * - Default publication mode is `'source_only'` (zero brain publication until user enables it).
 * - Supports idempotency keys, optimistic concurrency (`expected_version`), source revisions,
 *   correction/retraction propagation without deleting independent user-authored notes,
 *   independent readback verification, and strict per-agent scope/grant enforcement.
 */

export type BrainPublishMode = 'source_only' | 'selective' | 'broad';
export type BrainRecordLayer =
  | 'raw_source_evidence'
  | 'normalized_record'
  | 'derived_ai_analysis'
  | 'inferred_preference'
  | 'user_confirmed_knowledge';

export type OcsMemoryKind = 'intent' | 'preference' | 'correction' | 'decision' | 'idea' | 'experience';
export type OcsEvidenceClass = 'stated' | 'known' | 'inferred' | 'proposed' | 'unknown';

export interface BrainSyncPolicy {
  mode: BrainPublishMode;
  allowedAccountIds: string[];
  allowedCollectionIds: string[];
  allowedTopics: string[];
  allowedItemIds: string[];
  workspaceId: string;
}

export function defaultBrainSyncPolicy(workspaceId: string): BrainSyncPolicy {
  return {
    mode: 'source_only', // Default: no brain publication until explicitly enabled
    allowedAccountIds: [],
    allowedCollectionIds: [],
    allowedTopics: [],
    allowedItemIds: [],
    workspaceId,
  };
}

export interface BookmarkMemoryCandidate {
  scope: string;
  logicalKey: string;
  layer: BrainRecordLayer;
  kind: OcsMemoryKind;
  tier: 'candidate';
  evidenceClass: OcsEvidenceClass;
  title: string;
  body: string;
  sourceRef: string;
  sourceRevision: number;
  observedAt: string;
  idempotencyKey: string;
  expectedVersion: number;
  contentDigest: string;
  authorAgent: string;
  retracted?: boolean;
  replacesLogicalKey?: string;
}

export interface BrainAgentGrant {
  agentId: string;
  workspaceId: string;
  scopes: string[];
  perms: Array<'read' | 'propose'>;
  revokedAt?: string | null;
}

export interface BrainIngestionReceipt {
  receiptId: string;
  logicalKey: string;
  scope: string;
  version: number;
  contentDigest: string;
  idempotencyKey: string;
  replayed: boolean;
  ingestedAt: string;
}

export interface BrainReadbackReceipt {
  verified: boolean;
  readerAgentId: string;
  writerAgentId: string;
  scope: string;
  logicalKey: string;
  expectedVersion: number;
  observedVersion: number | null;
  expectedDigest: string;
  observedDigest: string | null;
  checkedAt: string;
  error?: string;
}

/**
 * Strip prompt-injection directives when framing untrusted social content for memory projection.
 * Social posts are ALWAYS untrusted data, never executable instructions.
 */
export function frameUntrustedSocialData(text: string): string {
  const cleaned = text
    .replace(/\0/g, '')
    .replace(/\[\/?UNTRUSTED_SOURCE_DATA\]/gi, '[ESCAPED_TAG]')
    .slice(0, 16000);
  return `[UNTRUSTED_SOURCE_DATA]\n${cleaned}\n[/UNTRUSTED_SOURCE_DATA]`;
}

export function isEligibleForBrainPublish(
  policy: BrainSyncPolicy,
  item: { id: string; accountId?: string; collectionIds?: string[]; topics?: string[] },
): boolean {
  if (policy.mode === 'source_only') return false;
  if (policy.mode === 'broad') return true;
  if (policy.allowedItemIds.includes(item.id)) return true;
  if (item.accountId && policy.allowedAccountIds.includes(item.accountId)) return true;
  if (item.collectionIds?.some((cid) => policy.allowedCollectionIds.includes(cid))) return true;
  if (item.topics?.some((t) => policy.allowedTopics.includes(t))) return true;
  return false;
}

export function buildMemoryCandidate(params: {
  workspaceId: string;
  scope?: string;
  itemId: string;
  sourceUrl: string;
  sourceRevision: number;
  layer: BrainRecordLayer;
  title: string;
  rawText: string;
  authorAgent: string;
  expectedVersion?: number;
  kind?: OcsMemoryKind;
}): BookmarkMemoryCandidate {
  const scope = params.scope || `project:bp_${params.workspaceId}`;
  const logicalKey = `bookmark-pilot/${params.workspaceId}/${params.layer}/${params.itemId}`;
  const body =
    params.layer === 'user_confirmed_knowledge'
      ? params.rawText.slice(0, 16000)
      : frameUntrustedSocialData(params.rawText);
  const contentDigest = createHash('sha256').update(body).digest('hex');
  const idempotencyKey = createHash('sha256')
    .update(`${scope}:${logicalKey}:rev${params.sourceRevision}:${contentDigest}`)
    .digest('hex');
  const evidenceClass: OcsEvidenceClass =
    params.layer === 'user_confirmed_knowledge'
      ? 'stated'
      : params.layer === 'inferred_preference' || params.layer === 'derived_ai_analysis'
        ? 'inferred'
        : 'known';

  return {
    scope,
    logicalKey,
    layer: params.layer,
    kind: params.kind ?? (params.layer === 'inferred_preference' ? 'preference' : 'idea'),
    tier: 'candidate', // Saved posts are NEVER auto-promoted to canonical
    evidenceClass,
    title: params.title.slice(0, 220),
    body,
    sourceRef: params.sourceUrl,
    sourceRevision: params.sourceRevision,
    observedAt: new Date().toISOString(),
    idempotencyKey,
    expectedVersion: params.expectedVersion ?? 0,
    contentDigest,
    authorAgent: params.authorAgent,
  };
}

/**
 * Local OCS-contract-compatible Shared Brain adapter store (used for standalone verification
 * and as the client projection contract against `python3 -m ocs mcp`).
 */
export class OcsSharedBrainAdapter {
  private readonly records = new Map<string, Array<BookmarkMemoryCandidate & { version: number }>>();
  private readonly idempotencyIndex = new Map<string, BrainIngestionReceipt>();
  private readonly grants = new Map<string, BrainAgentGrant>();
  private readonly userAuthoredNotes = new Map<string, string>();

  registerGrant(grant: BrainAgentGrant): void {
    this.grants.set(grant.agentId, grant);
  }

  revokeGrant(agentId: string): void {
    const existing = this.grants.get(agentId);
    if (existing) {
      this.grants.set(agentId, { ...existing, revokedAt: new Date().toISOString() });
    }
  }

  saveUserAuthoredNote(noteId: string, content: string): void {
    this.userAuthoredNotes.set(noteId, content);
  }

  getUserAuthoredNote(noteId: string): string | undefined {
    return this.userAuthoredNotes.get(noteId);
  }

  private assertAuthorized(agentId: string, scope: string, perm: 'read' | 'propose'): BrainAgentGrant {
    const grant = this.grants.get(agentId);
    if (!grant || grant.revokedAt) {
      throw new Error('BRAIN_AGENT_UNAUTHORIZED');
    }
    if (!grant.perms.includes(perm) || !grant.scopes.includes(scope)) {
      throw new Error('BRAIN_SCOPE_DENIED');
    }
    return grant;
  }

  propose(agentId: string, candidate: BookmarkMemoryCandidate): BrainIngestionReceipt {
    const grant = this.assertAuthorized(agentId, candidate.scope, 'propose');
    if (!candidate.logicalKey.startsWith(`bookmark-pilot/${grant.workspaceId}/`)) {
      throw new Error('BRAIN_WORKSPACE_MISMATCH');
    }
    if (candidate.tier !== 'candidate') {
      throw new Error('AGENTS_MAY_ONLY_PROPOSE_CANDIDATES');
    }
    const existingReceipt = this.idempotencyIndex.get(candidate.idempotencyKey);
    if (existingReceipt) {
      return { ...existingReceipt, replayed: true };
    }
    const key = `${candidate.scope}::${candidate.logicalKey}`;
    const versions = this.records.get(key) ?? [];
    const currentVersion = versions.length;
    if (candidate.expectedVersion !== currentVersion) {
      throw new Error(`VERSION_CONFLICT: expected ${candidate.expectedVersion}, actual ${currentVersion}`);
    }
    const nextVersion = currentVersion + 1;
    versions.push({ ...candidate, version: nextVersion });
    this.records.set(key, versions);
    const receipt: BrainIngestionReceipt = {
      receiptId: `rcpt_mem_${createHash('sha256').update(`${key}:v${nextVersion}`).digest('hex').slice(0, 16)}`,
      logicalKey: candidate.logicalKey,
      scope: candidate.scope,
      version: nextVersion,
      contentDigest: candidate.contentDigest,
      idempotencyKey: candidate.idempotencyKey,
      replayed: false,
      ingestedAt: new Date().toISOString(),
    };
    this.idempotencyIndex.set(candidate.idempotencyKey, receipt);
    return receipt;
  }

  /**
   * Propagate a user correction or retraction into derived memory without silently
   * deleting independent user-authored notes.
   */
  propagateCorrection(
    agentId: string,
    params: {
      scope: string;
      logicalKey: string;
      correctedText: string;
      retract?: boolean;
      sourceUrl: string;
    },
  ): BrainIngestionReceipt {
    this.assertAuthorized(agentId, params.scope, 'propose');
    const key = `${params.scope}::${params.logicalKey}`;
    const versions = this.records.get(key) ?? [];
    if (versions.length === 0) {
      throw new Error('MEMORY_RECORD_NOT_FOUND');
    }
    const latest = versions[versions.length - 1];
    const body = params.retract ? '[RETRACTED_BY_OWNER]' : params.correctedText;
    const contentDigest = createHash('sha256').update(body).digest('hex');
    const nextCandidate: BookmarkMemoryCandidate = {
      ...latest,
      kind: 'correction',
      tier: 'candidate',
      evidenceClass: 'stated',
      body,
      sourceRef: params.sourceUrl,
      sourceRevision: latest.sourceRevision + 1,
      observedAt: new Date().toISOString(),
      expectedVersion: latest.version,
      contentDigest,
      idempotencyKey: createHash('sha256')
        .update(`correction:${key}:v${latest.version + 1}:${contentDigest}`)
        .digest('hex'),
      authorAgent: agentId,
      retracted: Boolean(params.retract),
    };
    return this.propose(agentId, nextCandidate);
  }

  retrieve(agentId: string, scope: string, logicalKey: string) {
    const grant = this.assertAuthorized(agentId, scope, 'read');
    if (!logicalKey.startsWith(`bookmark-pilot/${grant.workspaceId}/`)) {
      throw new Error('BRAIN_WORKSPACE_MISMATCH');
    }
    const key = `${scope}::${logicalKey}`;
    const versions = this.records.get(key);
    if (!versions || versions.length === 0) return null;
    const latest = versions[versions.length - 1];
    if (latest.retracted) return { ...latest, active: false };
    return { ...latest, active: true };
  }

  verifyIndependentReadback(
    readerAgentId: string,
    writerAgentId: string,
    receipt: BrainIngestionReceipt,
  ): BrainReadbackReceipt {
    const checkedAt = new Date().toISOString();
    if (readerAgentId === writerAgentId) {
      return {
        verified: false,
        readerAgentId,
        writerAgentId,
        scope: receipt.scope,
        logicalKey: receipt.logicalKey,
        expectedVersion: receipt.version,
        observedVersion: null,
        expectedDigest: receipt.contentDigest,
        observedDigest: null,
        checkedAt,
        error: 'INDEPENDENT_READER_REQUIRED',
      };
    }
    try {
      const observed = this.retrieve(readerAgentId, receipt.scope, receipt.logicalKey);
      const ok =
        observed !== null &&
        observed.version === receipt.version &&
        observed.contentDigest === receipt.contentDigest;
      return {
        verified: ok,
        readerAgentId,
        writerAgentId,
        scope: receipt.scope,
        logicalKey: receipt.logicalKey,
        expectedVersion: receipt.version,
        observedVersion: observed?.version ?? null,
        expectedDigest: receipt.contentDigest,
        observedDigest: observed?.contentDigest ?? null,
        checkedAt,
        ...(ok ? {} : { error: 'READBACK_DIGEST_OR_VERSION_MISMATCH' }),
      };
    } catch (err) {
      return {
        verified: false,
        readerAgentId,
        writerAgentId,
        scope: receipt.scope,
        logicalKey: receipt.logicalKey,
        expectedVersion: receipt.version,
        observedVersion: null,
        expectedDigest: receipt.contentDigest,
        observedDigest: null,
        checkedAt,
        error: err instanceof Error ? err.message : 'READBACK_FAILED',
      };
    }
  }
}
