import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Universal Agent Runtime & Collection Intelligence Adapter.
 * Replaces James-specific native AC workspace/agent IDs with runtime-agnostic
 * capability discovery for Claude Code, Codex, Antigravity, and any MCP-capable client.
 */

export type AgentRuntimeKind = 'claude-code' | 'codex' | 'antigravity' | 'mcp-generic' | 'local-fallback';

export interface DiscoveredAgentRuntime {
  runtime: AgentRuntimeKind;
  available: boolean;
  supportsMcp: boolean;
  supportsNativeProvisioning: boolean;
  version?: string;
  detail: string;
}

export interface CollectionAgentBinding {
  agentId: string;
  workspaceId: string;
  collectionId: string;
  runtime: AgentRuntimeKind;
  role: string;
  objective: string;
  provisioningMode: 'native_verified' | 'local_mcp_fallback';
  allowedScopes: string[];
  tokenHash: string;
  scheduleCron: string | null;
  revokedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export class UniversalCollectionAgentRegistry {
  private readonly bindings = new Map<string, CollectionAgentBinding>();

  /**
   * Idempotently register or update a dedicated agent binding for a collection.
   * Preserves stable `agentId` across renames and reconnects; never creates duplicates.
   */
  private static compositeKey(workspaceId: string, collectionId: string): string {
    if (!/^[a-zA-Z0-9_-]{1,120}$/.test(workspaceId) || !/^[a-zA-Z0-9_.-]{1,160}$/.test(collectionId)) {
      throw new Error('INVALID_AGENT_BINDING_ID');
    }
    return `${workspaceId}:${collectionId}`;
  }

  registerCollectionAgent(params: {
    workspaceId: string;
    collectionId: string;
    runtime: AgentRuntimeKind;
    nativeProvisioningAvailable: boolean;
    role: string;
    objective: string;
    scheduleCron?: string | null;
  }): { binding: CollectionAgentBinding; oneTimeToken?: string; created: boolean } {
    const key = UniversalCollectionAgentRegistry.compositeKey(params.workspaceId, params.collectionId);
    const existing = this.bindings.get(key);
    const now = new Date().toISOString();

    if (existing && !existing.revokedAt) {
      const updated: CollectionAgentBinding = {
        ...existing,
        role: params.role,
        objective: params.objective,
        scheduleCron: params.scheduleCron ?? existing.scheduleCron,
        updatedAt: now,
      };
      this.bindings.set(key, updated);
      return { binding: updated, created: false };
    }

    const stableHash = createHash('sha256').update(key).digest('hex').slice(0, 16);
    const agentId = `bp_agent_${stableHash}`;
    const oneTimeToken = `bp_agent_${randomBytes(24).toString('base64url')}`;
    const tokenHash = createHash('sha256').update(oneTimeToken).digest('hex');

    const binding: CollectionAgentBinding = {
      agentId,
      workspaceId: params.workspaceId,
      collectionId: params.collectionId,
      runtime: params.nativeProvisioningAvailable ? params.runtime : 'local-fallback',
      role: params.role,
      objective: params.objective,
      provisioningMode: params.nativeProvisioningAvailable ? 'native_verified' : 'local_mcp_fallback',
      allowedScopes: [`collection:${params.workspaceId}:${params.collectionId}`],
      tokenHash,
      scheduleCron: params.scheduleCron ?? null,
      revokedAt: null,
      createdAt: now,
      updatedAt: now,
    };

    this.bindings.set(key, binding);
    return { binding, oneTimeToken, created: true };
  }

  revokeCollectionAgent(workspaceId: string, collectionId: string): boolean {
    const key = `${workspaceId}:${collectionId}`;
    const existing = this.bindings.get(key);
    if (!existing || existing.revokedAt) return false;
    this.bindings.set(key, {
      ...existing,
      revokedAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    return true;
  }

  authorizeAgentToken(rawToken: string, workspaceId: string, collectionId: string): CollectionAgentBinding | null {
    const key = UniversalCollectionAgentRegistry.compositeKey(workspaceId, collectionId);
    const binding = this.bindings.get(key);
    if (!binding || binding.revokedAt) return null;
    const hashBuf = createHash('sha256').update(rawToken).digest();
    const expectedBuf = Buffer.from(binding.tokenHash, 'hex');
    if (hashBuf.length !== expectedBuf.length || !timingSafeEqual(hashBuf, expectedBuf)) return null;
    return binding;
  }

  listBindings(workspaceId: string): CollectionAgentBinding[] {
    return [...this.bindings.values()].filter((b) => b.workspaceId === workspaceId);
  }
}
