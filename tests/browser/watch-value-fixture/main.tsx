import React from 'react';
import { createRoot } from 'react-dom/client';
import { BookmarkDetailDialog } from '../../../app/(app)/library/bookmark-detail-dialog';
import { OfflineLibraryClient } from '../../../app/(app)/offline/offline-library-client';
import type { LibraryBookmark } from '../../../app/(app)/library/library-client';
import { saveOfflineLibrarySnapshot } from '../../../lib/offline-db';
import '../../../app/globals.css';
import '../../../app/mail-workspace.css';
import '../../../app/secondary-workspace.css';

const params = new URLSearchParams(location.search);
const legacy = params.has('legacy'), unknown = params.has('unknown');
const moments = [
  { timestamp: '00:19', start_seconds: 20, end_seconds: 80, title: 'Central demonstration', watch_value: 95, why_watch: 'Shows the central result with evidence.', rank: 1 },
  { timestamp: '01:40', start_seconds: 100, end_seconds: 240, title: 'Practical implementation', watch_value: 82, why_watch: 'A complete practical walkthrough.', rank: 2 },
  { timestamp: '04:20', start_seconds: 260, end_seconds: 440, title: 'Supporting context', watch_value: 65, why_watch: 'Additional context and examples.', rank: 3 },
  { timestamp: '08:00', start_seconds: 480, end_seconds: 700, title: 'Closing recap', watch_value: 40, why_watch: 'Repeats earlier material.', rank: 4 },
].map(moment => legacy ? { timestamp: moment.timestamp, title: moment.title, thumbnail_path: 'fixture.jpg' }
  : { ...moment, thumbnail_path: 'fixture.jpg' });
const item: LibraryBookmark = {
  id: 'local-fixture', source_url: 'https://example.invalid/fixture', author: 'fixture',
  title: 'Watch Value local fixture', text: 'Local test data', topics: [], published_at: null,
  first_seen_at: '2026-09-26', has_video: true, video_analysis_status: 'complete',
  video_summary: 'A local fixture for player behavior.', video_key_moments: moments,
  video_stream_token: unknown ? undefined : 'fixture-only', video_duration_seconds: unknown ? null : 720,
  video_tags: ['Piano'], ai_related_projects: ['Teaching'],
};
const focus = [{ label: 'Piano', kind: 'topic' as const, weight: 1 }];
async function main() {
  if (params.has('offline') || params.has('cached')) {
    await saveOfflineLibrarySnapshot([item], focus);
    const blob = await (await fetch('/fixture.webm')).blob();
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('bookmark-pilot-offline', 2);
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction('videos', 'readwrite');
        tx.objectStore('videos').put({ id: item.id, blob, sourceKey: 'fixture', size: blob.size, contentType: blob.type, savedAt: new Date().toISOString() });
        tx.oncomplete = () => { db.close(); resolve(); }; tx.onerror = () => reject(tx.error);
      };
      request.onerror = () => reject(request.error);
    });
  }
  createRoot(document.getElementById('root')!).render(params.has('offline') ? <OfflineLibraryClient />
    : <BookmarkDetailDialog item={item} focus={params.has('no-focus') ? [] : focus} onClose={() => {}} />);
}
void main();
