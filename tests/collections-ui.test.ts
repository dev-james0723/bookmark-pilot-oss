import { describe, expect, it } from 'vitest';
import { emptyCollectionSnapshot } from '../lib/collection-intelligence';
import {
  bindingIsVerified, collectionItems, coverageLabel, displayReceiptEvidence, independentReadback,
  parseCollectionsResponse, previewOwnerImport, safeSourceUrl, sourceSyncLabel,
} from '../app/(app)/collections/collections-ui-model';
import { testSnapshot } from './collections-ui-fixture/data';

describe('collection UI evidence boundaries', () => {
  it('distinguishes an actual empty inventory from missing or incompatible schema', () => {
    expect(parseCollectionsResponse(emptyCollectionSnapshot()).collections).toEqual([]);
    expect(() => parseCollectionsResponse({ schemaVersion: 1, revision: 0 })).toThrow();
    expect(() => parseCollectionsResponse({ ...emptyCollectionSnapshot(), schemaVersion: 2 })).toThrow();
    expect(() => parseCollectionsResponse({ ...emptyCollectionSnapshot(), coverage: undefined })).toThrow();
  });

  it('does not mistake requested connection or incomplete IDs for verified AC binding', () => {
    const collection = testSnapshot().collections[0];
    expect(bindingIsVerified(collection)).toBe(false);
    collection.nativeAgentBinding = { status: 'verified', agentId: 'agent-one' };
    expect(bindingIsVerified(collection)).toBe(false);
    collection.nativeAgentBinding = { status: 'verified', agentId: 'agent-one', workspaceId: 'private', verifiedAt: '2026-11-26T00:00:00Z' };
    expect(bindingIsVerified(collection)).toBe(true);
  });

  it('requires a distinct reader for a successful readback and retains partial source coverage', () => {
    const snapshot = testSnapshot();
    expect(independentReadback(snapshot.receipts[0])).toBe(false);
    expect(independentReadback({ ...snapshot.receipts[0], readerAgentId: 'another-reader' })).toBe(false);
    expect(independentReadback({ ...snapshot.receipts[0], readerAgentId: 'another-reader',
      evidence: { nativeAgentReadback: true, retrievedSourceRevision: 7, sourceIds: ['item-test'] } })).toBe(true);
    expect(independentReadback({ ...snapshot.receipts[0], status: 'pending', readerAgentId: 'another-reader' })).toBe(false);
    expect(sourceSyncLabel(snapshot.collections[0])).toBe('只取得部分內容');
    expect(coverageLabel(snapshot.items[0])).toBe('已取得：文字');
  });

  it('honors active memberships without duplicating canonical sources', () => {
    const snapshot = testSnapshot();
    snapshot.memberships.push({ ...snapshot.memberships[0] });
    expect(collectionItems(snapshot, 'collection-test')).toHaveLength(1);
    snapshot.memberships.forEach(m => { m.active = false; });
    expect(collectionItems(snapshot, 'collection-test')).toHaveLength(0);
  });

  it('only turns ordinary http(s) sources into links, never executable or credential-bearing URLs', () => {
    expect(safeSourceUrl('https://example.org/post')).toBe('https://example.org/post');
    expect(safeSourceUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeSourceUrl('data:text/html,test')).toBeUndefined();
    expect(safeSourceUrl('https://owner:secret@example.org')).toBeUndefined();
    expect(safeSourceUrl('/api/collections/token')).toBeUndefined();
  });

  it('redacts accidental credentials from worker receipt details', () => {
    const result = JSON.stringify(displayReceiptEvidence({ token: 'secret', nested: { authorization: 'Bearer secret' }, reason: 'See https://example.org?access_token=secret' }));
    expect(result).not.toContain('secret');
    expect(result).toContain('[private credential omitted]');
  });

  it('previews owner data without inferring evidence, rejects duplicate identities and malformed evidence', () => {
    const data = { schemaVersion: 1, collections: [{ id: 'c', name: 'Any topic' }], items: [{ id: 'i', evidence: [] }], memberships: [{ collectionId: 'c', itemId: 'i' }] };
    expect(previewOwnerImport(JSON.stringify(data))).toMatchObject({ collectionCount: 1, itemCount: 1, itemsWithoutEvidence: 1 });
    expect(() => previewOwnerImport(JSON.stringify({ ...data, items: [{ id: 'i' }] }))).toThrow();
    expect(() => previewOwnerImport(JSON.stringify({ ...data, collections: [...data.collections, ...data.collections] }))).toThrow();
    expect(() => previewOwnerImport('{')).toThrow();
  });
});
