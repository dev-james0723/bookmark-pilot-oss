import type {
  CollectionSnapshot, CollectionItem, CollectionRecord, CollectionReceipt,
} from '../../../lib/collection-intelligence';

import { scopeCollectionText } from '../../../lib/collection-offline';

export type CollectionSearch = NonNullable<CollectionSnapshot['search']>;
export type CollectionsResponse = CollectionSnapshot & { search?: CollectionSearch };
export const MAX_IMPORT_BYTES = 4 * 1024 * 1024;

export function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

const strings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every(item => typeof item === 'string');

/** Reject an incompatible response instead of rendering invented empty records. */
export function parseCollectionsResponse(value: unknown): CollectionsResponse {
  if (!record(value) || value.schemaVersion !== 1 || !Number.isSafeInteger(value.revision) || Number(value.revision) < 0) {
    throw new Error('Collections 資料格式未就緒，請更新服務後再載入。');
  }
  const arrays = ['collections', 'items', 'memberships', 'rules', 'memories', 'artifacts', 'views', 'receipts', 'feedback', 'appliedKeys'];
  if (arrays.some(key => !Array.isArray(value[key]))) throw new Error('Collections 回應缺少必要資料，未有以空清單代替。');
  if (!record(value.coverage) || !strings(value.coverage.limitations) || typeof value.coverage.method !== 'string' ||
    !['unverified', 'partial', 'complete'].includes(String(value.coverage.enumeration))) {
    throw new Error('來源完整度資料未就緒，未有當成完整同步。');
  }
  const invalidCollection = (value.collections as unknown[]).some(item => !record(item) ||
    typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.platform !== 'string' ||
    !record(item.sync) || typeof item.sync.complete !== 'boolean' || typeof item.sync.observedCount !== 'number' ||
    !record(item.nativeAgentBinding) || !strings(item.authorizedWorkspaces));
  const invalidItem = (value.items as unknown[]).some(item => !record(item) ||
    typeof item.id !== 'string' || typeof item.title !== 'string' || typeof item.text !== 'string' ||
    !strings(item.tags) || !Array.isArray(item.evidence) || !record(item.coverage) ||
    item.evidence.some(e => !record(e) || typeof e.id !== 'string' || typeof e.text !== 'string' || typeof e.kind !== 'string'));
  const invalidMembership = (value.memberships as unknown[]).some(item => !record(item) ||
    typeof item.collectionId !== 'string' || typeof item.itemId !== 'string' || typeof item.active !== 'boolean');
  const invalidMemory = (value.memories as unknown[]).some(item => !record(item) ||
    typeof item.id !== 'string' || typeof item.text !== 'string' || !strings(item.sourceIds));
  const invalidArtifact = (value.artifacts as unknown[]).some(item => !record(item) ||
    typeof item.id !== 'string' || typeof item.title !== 'string' || typeof item.body !== 'string' || !strings(item.sourceIds));
  const invalidRule = (value.rules as unknown[]).some(item => !record(item) ||
    typeof item.id !== 'string' || typeof item.instruction !== 'string' || !strings(item.examples));
  const invalidView = (value.views as unknown[]).some(item => !record(item) ||
    typeof item.id !== 'string' || typeof item.name !== 'string' || typeof item.query !== 'string' || !strings(item.collectionIds));
  const invalidReceipt = (value.receipts as unknown[]).some(item => !record(item) ||
    typeof item.id !== 'string' || typeof item.stage !== 'string' || typeof item.status !== 'string' || !record(item.evidence));
  if (invalidCollection || invalidItem || invalidMembership || invalidMemory || invalidArtifact || invalidRule || invalidView || invalidReceipt) {
    throw new Error('Collections 紀錄格式不完整，請重新同步；未有將不完整紀錄當成完成。');
  }
  if (value.search !== undefined && (!record(value.search) || typeof value.search.mode !== 'string' ||
    !Array.isArray(value.search.results) || value.search.results.some(item => !record(item) ||
      typeof item.itemId !== 'string' || !strings(item.reasons) || !strings(item.evidenceIds)))) {
    throw new Error('搜尋回應格式不完整，請重新搜尋。');
  }
  return value as unknown as CollectionsResponse;
}

export function safeSourceUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 4096) return undefined;
  try {
    const url = new URL(value);
    if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

export function collectionItems(snapshot: CollectionSnapshot, collectionId: string): CollectionItem[] {
  const ids = new Set(snapshot.memberships.filter(m => m.collectionId === collectionId && m.active).map(m => m.itemId));
  return snapshot.items.filter(item => ids.has(item.id)).map(item => scopeCollectionText(item, collectionId));
}

export function bindingIsVerified(collection: CollectionRecord): boolean {
  const binding = collection.nativeAgentBinding;
  return binding.status === 'verified' && !!binding.agentId && !!binding.workspaceId && !!binding.verifiedAt;
}

export function independentReadback(receipt: CollectionReceipt): boolean {
  return receipt.stage === 'readback' && receipt.status === 'ok' &&
    !!receipt.readerAgentId && !!receipt.writerAgentId && receipt.readerAgentId !== receipt.writerAgentId &&
    receipt.evidence.nativeAgentReadback === true && receipt.evidence.retrievedSourceRevision === receipt.sourceRevision &&
    strings(receipt.evidence.sourceIds) && receipt.evidence.sourceIds.length > 0;
}

export function displayCollectionDate(value?: string): string {
  if (!value) return '未有紀錄';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '日期未確認' : date.toLocaleString('zh-HK', {
    year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}

export function sourceSyncLabel(collection: CollectionRecord): string {
  if (collection.sync.status === 'blocked') return '需要處理';
  if (collection.sync.status === 'complete' && collection.sync.complete) return '來源回報完整';
  if (collection.sync.status === 'not_connected') return '未接入來源';
  return '只取得部分內容';
}

export function coverageLabel(item: CollectionItem): string {
  const names = [
    item.coverage.text && '文字',
    item.coverage.images && '圖片',
    item.coverage.transcript && '影片逐字稿',
    item.coverage.video && '影片',
  ].filter(Boolean);
  return names.length ? '已取得：' + names.join('、') : '只記錄來源，內容未取得';
}

export function httpFailure(status: number): string {
  if (status === 401) return '請先用擁有人帳戶登入，再載入私人 collections。';
  if (status === 403) return '目前請求未獲授權；請由 Bookmark Pilot 網站重新開啟。';
  if (status === 409) return '資料版本剛更新。已重新載入最新版本；你嘅草稿仍然保留，請核對後再儲存。';
  if (status === 503) return 'Collections 服務或儲存結構尚未就緒。現階段無法讀取或寫入，請稍後重新載入。';
  return '未能完成請求。請保留草稿並重新嘗試。';
}

export type ImportPreview = {
  data: Record<string, unknown>;
  collectionCount: number;
  itemCount: number;
  membershipCount: number;
  names: string[];
  itemsWithoutEvidence: number;
};

export function previewOwnerImport(text: string): ImportPreview {
  if (new TextEncoder().encode(text).length > MAX_IMPORT_BYTES) throw new Error('JSON 超過 4 MB，請分批匯入。');
  let value: unknown;
  try { value = JSON.parse(text); } catch { throw new Error('JSON 格式有錯，未有提交任何資料。'); }
  if (!record(value) || value.schemaVersion !== 1 || !Array.isArray(value.collections) ||
    !Array.isArray(value.items) || !Array.isArray(value.memberships)) {
    throw new Error('需要 schemaVersion: 1，以及 collections、items、memberships 三個陣列。');
  }
  if (value.collections.some(c => !record(c) || typeof c.id !== 'string' || typeof c.name !== 'string')) {
    throw new Error('每個 collection 都需要 id 同 name。');
  }
  if (value.items.some(i => !record(i) || typeof i.id !== 'string' || !Array.isArray(i.evidence) ||
    i.evidence.some(e => !record(e) || typeof e.kind !== 'string' || typeof e.text !== 'string'))) {
    throw new Error('每篇 item 都需要 id 同 evidence 陣列；來源文字要清楚標明 kind 同 text。');
  }
  if (value.memberships.some(m => !record(m) || typeof m.collectionId !== 'string' || typeof m.itemId !== 'string')) {
    throw new Error('每個 membership 都需要 collectionId 同 itemId。');
  }
  const collectionIds = (value.collections as Record<string, unknown>[]).map(c => String(c.id));
  const itemIds = (value.items as Record<string, unknown>[]).map(i => String(i.id));
  if (new Set(collectionIds).size !== collectionIds.length || new Set(itemIds).size !== itemIds.length) {
    throw new Error('同一批匯入有重複 id，請先合併重複紀錄。');
  }
  return {
    data: value, collectionCount: value.collections.length, itemCount: value.items.length,
    membershipCount: value.memberships.length,
    names: (value.collections as Record<string, unknown>[]).map(c => String(c.name)),
    itemsWithoutEvidence: (value.items as Record<string, unknown>[]).filter(i => !(i.evidence as unknown[]).length).length,
  };
}

export function sourceNames(snapshot: CollectionSnapshot, ids: string[], collectionId?: string): string {
  return ids.map(id => {
    const item = snapshot.items.find(item => item.id === id);
    return item ? (collectionId ? scopeCollectionText(item, collectionId) : item).title : id;
  }).join('、');
}

/** Worker receipts are evidence, never a credential delivery surface. */
export function displayReceiptEvidence(value: unknown, depth = 0): unknown {
  if (depth > 6) return '[nested detail omitted]';
  if (Array.isArray(value)) return value.slice(0, 200).map(item => displayReceiptEvidence(item, depth + 1));
  if (record(value)) return Object.fromEntries(Object.entries(value).slice(0, 100).map(([key, item]) => [
    key, /token|secret|password|cookie|authorization|credential|bearer|session/i.test(key) ?
      '[private credential omitted]' : displayReceiptEvidence(item, depth + 1),
  ]));
  if (typeof value === 'string') return value
    .replace(/\bBearer\s+\S+/gi, 'Bearer [omitted]')
    .replace(/([?&](?:access_token|token|key|secret)=)[^&\s]+/gi, '$1[omitted]')
    .slice(0, 12000);
  return value;
}

export function evidenceKindLabel(kind: string): string {
  const labels: Record<string, string> = {
    caption: '來源文字', alt_text: '圖片替代文字（未做視覺分析）', ocr: '圖片文字辨識',
    transcript: '影片逐字稿', visual: '視覺分析紀錄', owner_note: '你嘅筆記',
    original_prompt: '來源原始 prompt', generated: '生成文字（非來源原文）',
  };
  return labels[kind] || kind;
}
