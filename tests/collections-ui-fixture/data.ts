import { emptyCollectionSnapshot, type CollectionSnapshot } from '../../lib/collection-intelligence';
export function testSnapshot(): CollectionSnapshot {
  const snapshot = emptyCollectionSnapshot();
  snapshot.revision = 7;
  snapshot.collections = [{
    id: 'collection-test', name: 'Synthetic visual research', platform: 'instagram',
    sourceAccountId: 'fixture-owner', providerCollectionId: 'provider-test',
    purpose: '研究光線', outcome: '準備構圖筆記', privacyScope: 'personal', authorizedWorkspaces: [],
    connected: true, resurfaceMode: 'on_demand', nativeAgentBinding: { status: 'pending' },
    sync: { status: 'partial', method: 'owner_json_import', complete: false, observedCount: 1 },
    createdAt: '2026-11-26T00:00:00.000Z', updatedAt: '2026-11-26T00:00:00.000Z',
  }];
  snapshot.items = [{
    id: 'item-test', platform: 'instagram', sourceId: 'source-test',
    sourceUrl: 'https://example.org/synthetic-source', title: 'Synthetic black background reference',
    text: '黑色背景同青色光線，攝影研究。', author: 'Fixture author', tags: ['light'],
    capturedAt: '2026-11-26T00:00:00.000Z',
    evidence: [{ id: 'evidence-test', kind: 'caption', text: '黑色背景同青色光線，攝影研究。' }],
    coverage: { text: true, images: false, transcript: false, video: false },
  }];
  snapshot.memberships = [{ collectionId: 'collection-test', itemId: 'item-test', active: true }];
  snapshot.memories = [{
    id: 'memory-test', collectionId: 'collection-test', text: '可能對青色光線有興趣。',
    sourceIds: ['item-test'], status: 'observed', revision: 7, updatedAt: '2026-11-26T00:00:00.000Z',
  }];
  snapshot.receipts = [{
    id: 'receipt-same-reader', collectionId: 'collection-test', stage: 'readback', status: 'ok',
    sourceRevision: 7, writerAgentId: 'agent-same', readerAgentId: 'agent-same',
    evidence: { sourceIds: ['item-test'] }, createdAt: '2026-11-26T00:00:00.000Z',
  }];
  snapshot.coverage = {
    enumeration: 'partial', method: 'owner_json_import', observedCollections: 1,
    observedItems: 1, limitations: ['Synthetic fixture only: provider enumeration is unverified.'],
  };
  return snapshot;
}
