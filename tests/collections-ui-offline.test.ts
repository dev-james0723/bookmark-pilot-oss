import { describe, expect, it } from 'vitest';
import {
  boundedText, buildCollectionOfflineEntry, COLLECTION_OFFLINE_LIMITS,
  scopeCollectionText, searchCollectionOffline, textBytes,
} from '../lib/collection-offline';
import { testSnapshot } from './collections-ui-fixture/data';

describe('selected collection offline text snapshots', () => {
  it('keeps real text while withholding media and current native verification claims', () => {
    const snapshot = testSnapshot();
    snapshot.items[0].coverage = { text: true, images: true, video: true, transcript: true };
    snapshot.collections[0].nativeAgentBinding = { status: 'verified', agentId: 'agent', workspaceId: 'space', verifiedAt: '2026-11-26T00:00:00Z' };
    const entry = buildCollectionOfflineEntry(snapshot, 'collection-test', '2026-11-26T00:00:00Z');
    expect(entry.snapshot.items[0].text).toBe(snapshot.items[0].text);
    expect(entry.snapshot.items[0].coverage).toEqual({ text: true, images: false, video: false, transcript: false });
    expect(entry.snapshot.collections[0].nativeAgentBinding.status).toBe('unknown');
    expect(entry.snapshot.receipts).toEqual([]);
    expect(entry.bytes).toBe(textBytes(JSON.stringify(entry)));
  });

  it('enforces item and byte caps without splitting multilingual code points', () => {
    const snapshot = testSnapshot();
    snapshot.items = Array.from({ length: 300 }, (_, index) => ({
      ...snapshot.items[0], id: 'item-' + index, text: '粵語🧠'.repeat(8000),
      evidence: [{ id: 'e-' + index, kind: 'caption' as const, text: '很長嘅文字'.repeat(4000) }],
    }));
    snapshot.memberships = snapshot.items.map(item => ({ collectionId: 'collection-test', itemId: item.id, active: true }));
    const entry = buildCollectionOfflineEntry(snapshot, 'collection-test');
    expect(entry.itemCount).toBeLessThanOrEqual(COLLECTION_OFFLINE_LIMITS.itemsPerCollection);
    expect(entry.bytes).toBeLessThanOrEqual(COLLECTION_OFFLINE_LIMITS.bytesPerCollection);
    expect(entry.omittedItems).toBeGreaterThan(0);
    expect(entry.textTruncated).toBe(true);
    const text = boundedText('粵語🧠'.repeat(30), 24);
    expect(textBytes(text)).toBeLessThanOrEqual(24);
    expect(text).not.toContain('\uFFFD');
    expect(text.endsWith('…')).toBe(true);
  });

  it('replaces corrections and removes retracted, stale and removed source data', () => {
    const snapshot = testSnapshot();
    const before = buildCollectionOfflineEntry(snapshot, 'collection-test');
    expect(before.snapshot.memories).toHaveLength(1);
    snapshot.revision = 8;
    snapshot.memories[0] = { ...snapshot.memories[0], text: 'Owner corrected this.', revision: 8, status: 'confirmed' };
    const corrected = buildCollectionOfflineEntry(snapshot, 'collection-test');
    expect(corrected.snapshot.memories[0].text).toBe('Owner corrected this.');
    snapshot.memories[0].status = 'retracted';
    snapshot.artifacts = [{ id: 'stale', collectionId: 'collection-test', kind: 'note', title: 'Stale', body: 'Old analysis',
      sourceIds: ['item-test'], revision: 7, createdAt: '2026-11-26T00:00:00Z', provenance: 'generated', status: 'draft', stale: true }];
    const retracted = buildCollectionOfflineEntry(snapshot, 'collection-test');
    expect(retracted.snapshot.memories).toHaveLength(0);
    expect(retracted.snapshot.artifacts).toHaveLength(0);
    snapshot.memberships[0].active = false;
    const removed = buildCollectionOfflineEntry(snapshot, 'collection-test');
    expect(removed.snapshot.items).toHaveLength(0);
  });

  it('does not copy another collection private note or generated evidence into a selected cache', () => {
    const snapshot = testSnapshot();
    snapshot.items[0].evidence.push({ id: 'private-other', kind: 'owner_note', text: 'other-private-thought', collectionId: 'other' });
    expect(buildCollectionOfflineEntry(snapshot, 'collection-test').snapshot.items[0].evidence.some(e => e.text === 'other-private-thought')).toBe(false);
    const note = { ...snapshot.items[0], platform: 'note' as const, title: 'private-title', text: 'private-body', evidence: [snapshot.items[0].evidence[1]] };
    expect(scopeCollectionText(note, 'collection-test')).toMatchObject({ text: '', tags: [], evidence: [] });
    expect(scopeCollectionText(note, 'other').text).toBe('private-body');
  });

  it('searches only captured local text and labels the missing remote index', () => {
    const snapshot = buildCollectionOfflineEntry(testSnapshot(), 'collection-test').snapshot;
    const result = searchCollectionOffline(snapshot, '黑色背景');
    expect(result.results.map(item => item.itemId)).toEqual(['item-test']);
    expect(result.mode).toBe('lexical_fuzzy');
    expect(result.limitations.join(' ')).toContain('離線文字關鍵詞');
    expect(searchCollectionOffline(snapshot, 'unavailable-visual-detail').results).toEqual([]);
  });
});

it('does not put cross-origin local source metadata or scoped captions into offline caches',()=>{
  const source=testSnapshot(),item=source.items[0];
  const note={...item,platform:'screenshot' as const,originCollectionId:'foreign',text:'PRIVATE_BODY',
    title:'PRIVATE_TITLE',sourceUrl:'https://example.com/private',author:'private',tags:['private']};
  source.items[0]=note;
  const entry=buildCollectionOfflineEntry(source,'collection-test');
  expect(JSON.stringify(entry.snapshot.items)).not.toContain('PRIVATE_BODY');
  expect(entry.snapshot.items[0].sourceUrl).toBe('');
  expect(scopeCollectionText(note,'foreign').text).toBe('PRIVATE_BODY');
  item.evidence.push({id:'scoped-caption',kind:'caption',text:'FOREIGN_CAPTION',collectionId:'foreign'});
  expect(scopeCollectionText(item,'collection-test').evidence.map(e=>e.text)).not.toContain('FOREIGN_CAPTION');
});
