/** Canonical versioned contract. A connected flag is intent; a native receipt is proof. */
export type CollectionPlatform = 'instagram' | 'x' | 'threads' | 'web' | 'screenshot' | 'note';
export type CollectionPrivacy = 'personal' | 'selected';
export type CollectionStage = 'ingest' | 'capture' | 'analysis' | 'index' | 'native_binding' | 'memory_sync' | 'readback' | 'source_sync' | 'verification' | 'resurface';
export type CollectionMemoryStatus = 'observed' | 'confirmed' | 'uncertain' | 'retracted';
export interface CollectionRecord {
  id: string; name: string; platform: CollectionPlatform;
  sourceAccountId: string; providerCollectionId: string;
  purpose: string; outcome: string; privacyScope: CollectionPrivacy;
  authorizedWorkspaces: string[]; connected: boolean;
  resurfaceMode: 'on_demand' | 'important' | 'occasional' | 'learning';
  nativeAgentBinding: {
    status: 'not_requested' | 'pending' | 'verified' | 'blocked' | 'unknown';
    workspaceId?: string; agentId?: string; url?: string; verifiedAt?: string; error?: string;
  };
  sync: {
    status: 'not_connected' | 'partial' | 'complete' | 'blocked'; method: string;
    complete: boolean; observedCount: number; lastSuccessAt?: string; error?: string;
  };
  createdAt: string; updatedAt: string;
}
export interface CollectionEvidence {
  id: string;
  kind: 'caption' | 'alt_text' | 'ocr' | 'transcript' | 'visual' | 'owner_note' | 'original_prompt' | 'generated';
  text: string; collectionId?: string; sourceUrl?: string; slide?: number; startSeconds?: number; endSeconds?: number;
}
export interface CollectionItem {
  id: string; platform: CollectionPlatform; sourceId: string; sourceUrl: string;
  /** Server-derived origin for private local sources; never accepted from imports. */
  originCollectionId?: string;
  title: string; text: string; author: string; tags: string[]; capturedAt: string; sourceSavedAt?: string;
  evidence: CollectionEvidence[];
  coverage: { text: boolean; images: boolean; transcript: boolean; video: boolean };
}
export interface CollectionMembership { collectionId: string; itemId: string; active: boolean }
export interface CollectionRule {
  id: string; collectionId: string; instruction: string; examples: string[];
  version: number; active: boolean; createdAt: string;
}
export interface CollectionMemory {
  id: string; collectionId: string; text: string; sourceIds: string[];
  status: CollectionMemoryStatus; revision: number; updatedAt: string; stale?: boolean;
}
export interface CollectionArtifact {
  id: string; collectionId: string; kind: string; title: string; body: string; sourceIds: string[];
  revision: number; createdAt: string; provenance: 'source' | 'extracted' | 'generated' | 'owner';
  status: 'draft' | 'verified'; stale?: boolean;
}
export interface CollectionView { id: string; name: string; query: string; collectionIds: string[] }
export interface CollectionReceipt {
  id: string; collectionId: string; itemId?: string; stage: CollectionStage;
  status: 'pending' | 'ok' | 'blocked' | 'error'; sourceRevision: number;
  readerAgentId?: string; writerAgentId?: string; evidence: Record<string, unknown>; createdAt: string;
}
export interface CollectionFeedback {
  id: string; itemId: string; collectionId: string; value: 'useful' | 'later' | 'never'; createdAt: string;
}
export interface CollectionSearchResult { itemId: string; score: number; reasons: string[]; evidenceIds: string[] }
export interface CollectionCoverage {
  enumeration: 'unverified' | 'partial' | 'complete';
  method: string; observedCollections: number; observedItems: number;
  providerCollectionCount?: number; lastImportAt?: string; limitations: string[];
}
export interface CollectionSnapshot {
  schemaVersion: 1; revision: number;
  collections: CollectionRecord[]; items: CollectionItem[]; memberships: CollectionMembership[];
  rules: CollectionRule[]; memories: CollectionMemory[]; artifacts: CollectionArtifact[];
  views: CollectionView[]; receipts: CollectionReceipt[]; feedback: CollectionFeedback[];
  coverage: CollectionCoverage; appliedKeys: string[];
  search?: { mode: 'lexical_fuzzy' | 'semantic' | 'model_assisted'; results: CollectionSearchResult[]; limitations: string[] };
}
export interface CollectionMutation {
  expectedRevision: number; action: string; payload: Record<string, unknown>;
  idempotencyKey?: string;
}
export function emptyCollectionSnapshot(): CollectionSnapshot {
  return {
    schemaVersion: 1, revision: 0, collections: [], items: [], memberships: [],
    rules: [], memories: [], artifacts: [], views: [], receipts: [], feedback: [], appliedKeys: [],
    coverage: { enumeration: 'unverified', method: 'not_connected', observedCollections: 0,
      observedItems: 0, limitations: ['Instagram collection enumeration has not been verified.'] },
  };
}
