'use client';

import type { CollectionSnapshot, CollectionItem, CollectionSearchResult } from './collection-intelligence';

export const COLLECTION_OFFLINE_LIMITS = {
  collections: 12,
  itemsPerCollection: 250,
  bytesPerCollection: 1024 * 1024,
  totalBytes: 8 * 1024 * 1024,
  itemTextBytes: 12000,
  evidenceTextBytes: 6000,
  evidencePerItem: 12,
} as const;

export interface CollectionOfflineEntry {
  version: 1;
  collectionId: string;
  name: string;
  sourceRevision: number;
  cachedAt: string;
  bytes: number;
  itemCount: number;
  omittedItems: number;
  textTruncated: boolean;
  snapshot: CollectionSnapshot;
}
export type CollectionOfflineSummary = Omit<CollectionOfflineEntry, 'snapshot' | 'version'>;
export type CollectionOfflineBundle = { snapshot: CollectionSnapshot; entries: CollectionOfflineSummary[] };
const DB_NAME = 'bookmark-pilot-collection-text';
const STORE = 'collections';
const encoder = new TextEncoder();
let cacheEpoch = 0;

export function textBytes(text: string): number { return encoder.encode(text).length; }
function serializedBytes(value: unknown) { return textBytes(JSON.stringify(value)); }

/** Bound multilingual strings without splitting a surrogate or UTF-8 character. */
export function boundedText(text: string, maximum: number): string {
  if (textBytes(text) <= maximum) return text;
  if (maximum < 3) return '';
  let low = 0, high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (textBytes(text.slice(0, mid)) <= maximum - 3) low = mid;
    else high = mid - 1;
  }
  if (low && /[\uD800-\uDBFF]/.test(text[low - 1])) low--;
  return text.slice(0, low) + '…';
}

function emptySnapshot(revision = 0): CollectionSnapshot {
  return {
    schemaVersion: 1, revision, collections: [], items: [], memberships: [], rules: [], memories: [],
    artifacts: [], views: [], receipts: [], feedback: [], appliedKeys: [],
    coverage: { enumeration: 'partial', method: 'offline_text_cache', observedCollections: 0, observedItems: 0,
      limitations: ['離線副本只包括選定主題已取得嘅文字與證據。圖片同影片檔案未存入呢個快取。'] },
  };
}

export function scopeCollectionText(item: CollectionItem, collectionId: string): CollectionItem {
  const evidence = item.evidence.filter(part => (!part.collectionId || part.collectionId === collectionId) &&
    (!['owner_note', 'generated'].includes(part.kind) || part.collectionId === collectionId));
  const unavailable = ['note','screenshot'].includes(item.platform) &&
    (item.originCollectionId ? item.originCollectionId !== collectionId : !evidence.some(part => part.kind === 'owner_note'));
  if (unavailable) return { ...item, originCollectionId: undefined, sourceSavedAt: undefined,
    sourceId: '', sourceUrl: '', author: '', text: '', title: '呢個 collection 未獲提供呢份私人筆記',
    tags: [], evidence: [], coverage: { text: false, images: false, transcript: false, video: false } };
  return { ...item, evidence };
}

function compactItem(item: CollectionItem): { item: CollectionItem; truncated: boolean } {
  let truncated = item.evidence.length > COLLECTION_OFFLINE_LIMITS.evidencePerItem;
  const text = boundedText(item.text, COLLECTION_OFFLINE_LIMITS.itemTextBytes);
  if (text !== item.text) truncated = true;
  const evidence = item.evidence.slice(0, COLLECTION_OFFLINE_LIMITS.evidencePerItem).map(part => {
    const body = boundedText(part.text, COLLECTION_OFFLINE_LIMITS.evidenceTextBytes);
    if (body !== part.text) truncated = true;
    return { ...part, text: body };
  });
  return { item: { ...item, title: boundedText(item.title, 2000), text, tags: item.tags.slice(0, 20),
    evidence, coverage: { text: !!text || evidence.some(part => !!part.text), images: false,
      transcript: !truncated && item.coverage.transcript && evidence.some(part => part.kind === 'transcript'), video: false },
  }, truncated };
}

/** Build a replacement snapshot, never an append-only cache of superseded personal understanding. */
export function buildCollectionOfflineEntry(source: CollectionSnapshot, collectionId: string, at = new Date().toISOString()): CollectionOfflineEntry {
  const original = source.collections.find(collection => collection.id === collectionId);
  if (!original) throw new Error('呢個 collection 已經唔喺最新資料入面，未有保存舊副本。');
  const snapshot = emptySnapshot(source.revision);
  snapshot.collections = [{ ...original, purpose: boundedText(original.purpose, 8000), outcome: boundedText(original.outcome, 8000),
    nativeAgentBinding: { ...original.nativeAgentBinding, status: 'unknown' },
    sync: { ...original.sync, method: 'offline_text_cache', status: 'partial', complete: false },
  }];
  const ids = new Set(source.memberships.filter(m => m.collectionId === collectionId && m.active).map(m => m.itemId));
  const candidates = source.items.filter(item => ids.has(item.id)).sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  let textTruncated = false;
  // Leave room for the entry envelope, cache limitations and counters.
  const payloadCap = COLLECTION_OFFLINE_LIMITS.bytesPerCollection - 4096;
  for (const originalItem of candidates.slice(0, COLLECTION_OFFLINE_LIMITS.itemsPerCollection)) {
    const compact = compactItem(scopeCollectionText(originalItem, collectionId));
    snapshot.items.push(compact.item);
    snapshot.memberships.push({ collectionId, itemId: compact.item.id, active: true });
    if (serializedBytes(snapshot) > payloadCap) {
      snapshot.items.pop(); snapshot.memberships.pop();
      break;
    }
    textTruncated ||= compact.truncated;
  }
  const savedIds = new Set(snapshot.items.filter(item => !(['note','screenshot'].includes(item.platform) && !item.sourceId)).map(item => item.id));
  for (const memory of source.memories.filter(m => m.collectionId === collectionId && m.status !== 'retracted' && !m.stale &&
    m.sourceIds.every(id => savedIds.has(id))).slice(0, 100)) {
    const text = boundedText(memory.text, 8000);
    snapshot.memories.push({ ...memory, text });
    if (serializedBytes(snapshot) > payloadCap) { snapshot.memories.pop(); break; }
    textTruncated ||= text !== memory.text;
  }
  for (const artifact of source.artifacts.filter(a => a.collectionId === collectionId && !a.stale &&
    a.sourceIds.every(id => savedIds.has(id))).slice(-50)) {
    const body = boundedText(artifact.body, 16000);
    snapshot.artifacts.push({ ...artifact, body });
    if (serializedBytes(snapshot) > payloadCap) { snapshot.artifacts.pop(); break; }
    textTruncated ||= body !== artifact.body;
  }
  for (const rule of source.rules.filter(r => r.collectionId === collectionId && r.active).slice(-10)) {
    snapshot.rules.push({ ...rule, instruction: boundedText(rule.instruction, 6000), examples: rule.examples.slice(0, 10).map(example => boundedText(example, 1000)) });
    if (serializedBytes(snapshot) > payloadCap) { snapshot.rules.pop(); break; }
  }
  snapshot.views = source.views.filter(v => v.collectionIds.length === 1 && v.collectionIds[0] === collectionId).slice(0, 20);
  snapshot.feedback = source.feedback.filter(f => f.collectionId === collectionId && savedIds.has(f.itemId)).slice(-250);
  if (serializedBytes(snapshot) > payloadCap) { snapshot.views = []; snapshot.feedback = []; }
  const omittedItems = candidates.length - snapshot.items.length;
  snapshot.collections[0].sync.observedCount = snapshot.items.length;
  snapshot.coverage.observedCollections = 1;
  snapshot.coverage.observedItems = snapshot.items.length;
  snapshot.coverage.limitations.push('本機文字副本：' + at + '，來源版本 ' + source.revision + '。連線恢復後先重新核實同步同 agent 狀態。');
  if (omittedItems) snapshot.coverage.limitations.push(omittedItems + ' 篇超出本機儲存上限，未保存在呢份副本。');
  if (textTruncated) snapshot.coverage.limitations.push('部分長文字或證據只保存節錄；完整內容需要連線讀取。');
  const entry: CollectionOfflineEntry = {
    version: 1, collectionId, name: original.name, sourceRevision: source.revision, cachedAt: at, bytes: 0,
    itemCount: snapshot.items.length, omittedItems, textTruncated, snapshot,
  };
  // Include the envelope in the logical byte count; 3 passes stabilize its own numeric length.
  for (let i = 0; i < 3; i++) entry.bytes = serializedBytes(entry);
  if (entry.bytes > COLLECTION_OFFLINE_LIMITS.bytesPerCollection) throw new Error('呢個主題嘅文字超出離線上限，未有保存。');
  return entry;
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('瀏覽器未提供離線儲存；仍然可以下載文字 JSON。'));
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains(STORE)) request.result.createObjectStore(STORE, { keyPath: 'collectionId' }); };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(new Error('未能開啟本機離線儲存。'));
    request.onblocked = () => reject(new Error('另一個分頁暫時鎖住離線儲存，請稍後再試。'));
  });
}

function isEntry(value: unknown): value is CollectionOfflineEntry {
  if (!value || typeof value !== 'object') return false;
  const entry = value as CollectionOfflineEntry;
  return entry.version === 1 && typeof entry.collectionId === 'string' && Number.isSafeInteger(entry.sourceRevision) &&
    typeof entry.cachedAt === 'string' && Number.isFinite(entry.bytes) && entry.bytes <= COLLECTION_OFFLINE_LIMITS.bytesPerCollection &&
    entry.snapshot?.schemaVersion === 1 && Array.isArray(entry.snapshot.collections) && Array.isArray(entry.snapshot.items) &&
    Array.isArray(entry.snapshot.memberships) && Array.isArray(entry.snapshot.memories) && Array.isArray(entry.snapshot.artifacts);
}

async function entries(): Promise<CollectionOfflineEntry[]> {
  const db = await openDatabase();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, 'readonly');
      const request = tx.objectStore(STORE).getAll();
      tx.oncomplete = () => resolve((request.result as unknown[]).filter(isEntry));
      tx.onerror = () => reject(new Error('未能讀取離線資料。'));
      tx.onabort = () => reject(new Error('離線讀取已中止。'));
    });
  } finally { db.close(); }
}

function summary(entry: CollectionOfflineEntry): CollectionOfflineSummary {
  return { collectionId: entry.collectionId, name: entry.name, sourceRevision: entry.sourceRevision,
    cachedAt: entry.cachedAt, bytes: entry.bytes, itemCount: entry.itemCount, omittedItems: entry.omittedItems, textTruncated: entry.textTruncated };
}
export async function listCollectionOfflineEntries(): Promise<CollectionOfflineSummary[]> { return (await entries()).map(summary); }

export async function saveCollectionOffline(source: CollectionSnapshot, collectionId: string): Promise<CollectionOfflineSummary> {
  const epoch = cacheEpoch;
  const entry = buildCollectionOfflineEntry(source, collectionId);
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      const store = tx.objectStore(STORE);
      const request = store.getAll();
      let failure = '';
      request.onsuccess = () => {
        const all = (request.result as unknown[]).filter(isEntry);
        const existing = all.find(c => c.collectionId === collectionId);
        const others = all.filter(c => c.collectionId !== collectionId);
        if (epoch !== cacheEpoch) failure = '本機副本已清除，未有重新寫入舊資料。';
        else if (existing && existing.sourceRevision > source.revision) failure = '已有更新嘅離線版本，未有用舊資料覆蓋。';
        else if (others.length >= COLLECTION_OFFLINE_LIMITS.collections) failure = '最多保存 12 個主題，請先移除一個本機副本。';
        else if (others.reduce((bytes, item) => bytes + item.bytes, entry.bytes) > COLLECTION_OFFLINE_LIMITS.totalBytes) failure = '本機文字已達 8 MB 上限，請先移除唔需要嘅副本。';
        if (failure) { tx.abort(); return; }
        store.put(entry);
      };
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(new Error(failure || '未能保存離線文字，可能係瀏覽器空間不足。'));
      tx.onerror = () => reject(new Error('未能保存離線文字，可能係瀏覽器空間不足。'));
    });
  } finally { db.close(); }
  return summary(entry);
}

export async function removeCollectionOffline(collectionId: string, maximumRevision = Number.MAX_SAFE_INTEGER): Promise<void> {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite'), store = tx.objectStore(STORE);
      const request = store.get(collectionId);
      request.onsuccess = () => { if (!isEntry(request.result) || request.result.sourceRevision <= maximumRevision) store.delete(collectionId); };
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(new Error('未能移除本機副本，請再試。'));
    });
  } finally { db.close(); }
}

export async function clearCollectionOffline(): Promise<void> {
  cacheEpoch++;
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () => reject(new Error('未能清除本機副本。'));
    });
  } finally { db.close(); }
}

/** Only refresh already-selected caches; a failed replacement removes the old revision. */
export async function refreshCollectionOffline(source: CollectionSnapshot): Promise<{ entries: CollectionOfflineSummary[]; removed: number }> {
  const epoch = cacheEpoch;
  const previous = await entries();
  let removed = 0;
  for (const entry of previous) {
    if (epoch !== cacheEpoch) break;
    if (entry.sourceRevision > source.revision) continue;
    if (!source.collections.some(c => c.id === entry.collectionId)) {
      await removeCollectionOffline(entry.collectionId, source.revision); removed++; continue;
    }
    if (entry.sourceRevision === source.revision) continue;
    try { await saveCollectionOffline(source, entry.collectionId); }
    catch { await removeCollectionOffline(entry.collectionId, source.revision); removed++; }
  }
  return { entries: await listCollectionOfflineEntries(), removed };
}

export async function loadCollectionOffline(): Promise<CollectionOfflineBundle | null> {
  const cached = (await entries()).sort((a, b) => a.sourceRevision - b.sourceRevision);
  if (!cached.length) return null;
  const snapshot = emptySnapshot(Math.max(...cached.map(c => c.sourceRevision)));
  for (const key of ['collections', 'rules', 'memories', 'artifacts', 'views', 'feedback'] as const) {
    const map = new Map<string, (typeof snapshot)[typeof key][number]>();
    for (const entry of cached) for (const item of entry.snapshot[key]) map.set(item.id, item);
    // The heterogeneous list is assigned by its known discriminant.
    Object.assign(snapshot, { [key]: Array.from(map.values()) });
  }
  const itemMap = new Map<string, CollectionItem>();
  for (const entry of cached) for (const item of entry.snapshot.items) {
    const previous = itemMap.get(item.id);
    const evidence = new Map([...(previous?.evidence || []), ...item.evidence].map(part => [part.id, part]));
    const preferred = previous && item.platform === 'note' && !item.evidence.some(part => part.kind === 'owner_note') ? previous : item;
    itemMap.set(item.id, { ...preferred, evidence: Array.from(evidence.values()) });
  }
  snapshot.items = Array.from(itemMap.values());
  snapshot.memberships = cached.flatMap(entry => entry.snapshot.memberships);
  snapshot.coverage.observedCollections = snapshot.collections.length;
  snapshot.coverage.observedItems = snapshot.items.length;
  snapshot.coverage.limitations.push('每個主題嘅儲存日期同來源版本可能唔同，詳見離線文字設定。');
  if (cached.some(entry => entry.omittedItems || entry.textTruncated)) snapshot.coverage.limitations.push('部分內容因本機上限未保存，或只保留節錄。');
  return { snapshot, entries: cached.map(summary) };
}

export function searchCollectionOffline(snapshot: CollectionSnapshot, query: string): NonNullable<CollectionSnapshot['search']> {
  const words = query.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean);
  const results: CollectionSearchResult[] = [];
  for (const item of snapshot.items) {
    const source = [item.title, item.text, ...item.tags, ...item.evidence.map(e => e.text)].join('\n').normalize('NFKC').toLowerCase();
    const matches = words.filter(word => source.includes(word));
    if (matches.length) results.push({
      itemId: item.id, score: matches.length / words.length,
      reasons: ['已保存文字包含：' + matches.join('、')],
      evidenceIds: item.evidence.filter(e => matches.some(word => e.text.normalize('NFKC').toLowerCase().includes(word))).map(e => e.id),
    });
  }
  return { mode: 'lexical_fuzzy', results: results.sort((a, b) => b.score - a.score).slice(0, 40),
    limitations: ['離線文字關鍵詞搜尋；未搜尋未保存嘅圖片、影片或雲端語意索引。'] };
}
