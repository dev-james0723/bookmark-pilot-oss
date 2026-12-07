'use client';
import type { LibraryStatus } from './library-inventory';
import type { BookmarkRecord } from './agent-x/contracts';

export type OfflineBookmark = Omit<BookmarkRecord, 'video_key_moments'> & {
  video_source_hash?: string | null;
  video_stream_token?: string | null;
  media?: Array<{ variants?: Array<{ url?: string | null }> | null }> | null;
  video_key_moments?: Array<{
    timestamp?: string;
    start_seconds?: number;
    title?: string;
    detail?: string;
    thumbnail_path?: string | null;
  }> | null;
};

export type OfflineFocusSignal = {
  label: string;
  kind: 'project' | 'topic';
  weight: number;
};

export type OfflineLibrarySnapshot = {
  version: 2;
  savedAt: string;
  bookmarks: OfflineBookmark[];
  focus: OfflineFocusSignal[];
  library?:LibraryStatus;
};

export type OfflineVideoRecord = {
  id: string;
  sourceKey: string;
  blob: Blob;
  size: number;
  contentType: string;
  savedAt: string;
};

export type OfflineVideoProgress = {
  total: number;
  ready: number;
  downloading: number;
  failed: number;
  bytes: number;
  quota?: number;
  usage?: number;
  persistent?: boolean;
};

const DB_NAME = 'bookmark-pilot-offline';
const DB_VERSION = 2;
const SNAPSHOT_STORE = 'snapshots';
const VIDEO_STORE = 'videos';
const LIBRARY_KEY = 'library-v2';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SNAPSHOT_STORE)) {
        db.createObjectStore(SNAPSHOT_STORE);
      }
      if (!db.objectStoreNames.contains(VIDEO_STORE)) {
        db.createObjectStore(VIDEO_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStore<T>(
  storeName: string,
  mode: IDBTransactionMode,
  fn: (store: IDBObjectStore) => IDBRequest<T>,
) {
  const db = await openDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const request = fn(tx.objectStore(storeName));
      tx.oncomplete = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export function mergeOfflineBookmarks<T extends {id:string}>(previous:T[],incoming:T[]) {
  return [...new Map([...previous,...incoming].map(item=>[item.id,item])).values()];
}
export async function saveOfflineLibrarySnapshot(
  bookmarks: OfflineBookmark[],
  focus: OfflineFocusSignal[],
) {
  if (typeof indexedDB === 'undefined') return;
  await withStore(SNAPSHOT_STORE,'readwrite',store=>{
    const request=store.get(LIBRARY_KEY);
    request.onsuccess=()=>{
      const previous=request.result as OfflineLibrarySnapshot|undefined;
      const merged=mergeOfflineBookmarks(previous?.bookmarks || [],bookmarks);
      const now=new Date().toISOString();
      const snapshot:OfflineLibrarySnapshot={version:2,savedAt:now,bookmarks:merged,focus,
        library:{loaded:merged.length,totalStored:null,complete:false,lastSuccessAt:previous?.library?.lastSuccessAt || null,observedAt:now,stale:true,reason:'CACHED_COVERAGE_UNVERIFIED'}};
      store.put(snapshot,LIBRARY_KEY);
    };
    return request;
  });
}

export async function loadOfflineLibrarySnapshot(): Promise<OfflineLibrarySnapshot | null> {
  if (typeof indexedDB === 'undefined') return null;
  return await withStore(
    SNAPSHOT_STORE,
    'readonly',
    store => store.get(LIBRARY_KEY),
  ) ?? null;
}

export async function loadOfflineVideo(id: string): Promise<OfflineVideoRecord | null> {
  if (typeof indexedDB === 'undefined') return null;
  return await withStore(
    VIDEO_STORE,
    'readonly',
    store => store.get(id),
  ) ?? null;
}

export async function listOfflineVideoIds(): Promise<string[]> {
  if (typeof indexedDB === 'undefined') return [];
  const db = await openDatabase();
  try {
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(VIDEO_STORE, 'readonly');
      const request = tx.objectStore(VIDEO_STORE).getAllKeys();
      request.onsuccess = () => resolve(request.result.map(String));
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}

function sourceKey(item: OfflineBookmark) {
  return String(
    item.video_source_hash
    || item.media?.flatMap(media => media?.variants ?? [])
      .map(variant => variant?.url ?? '')
      .join('|')
    || item.id,
  );
}

function videoStreamUrl(item: OfflineBookmark) {
  if (!item?.id || !item?.video_stream_token) return null;
  return '/api/video/stream/' + encodeURIComponent(item.id)
    + '?token=' + encodeURIComponent(item.video_stream_token);
}

function emitProgress(progress: OfflineVideoProgress) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('bookmark-pilot:offline-progress', {
    detail: progress,
  }));
}

async function storageInfo() {
  const storage = typeof navigator !== 'undefined' ? navigator.storage : undefined;
  let persistent = false;
  let quota: number | undefined;
  let usage: number | undefined;
  try {
    persistent = !!(await storage?.persist?.());
  } catch {}
  try {
    const estimate = await storage?.estimate?.();
    quota = estimate?.quota;
    usage = estimate?.usage;
  } catch {}
  return { persistent, quota, usage };
}

async function putOfflineVideo(record: OfflineVideoRecord) {
  await withStore(
    VIDEO_STORE,
    'readwrite',
    store => store.put(record),
  );
}

async function deleteStaleVideos(validIds: Set<string>) {
  const db = await openDatabase();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(VIDEO_STORE, 'readwrite');
      const store = tx.objectStore(VIDEO_STORE);
      const request = store.openCursor();
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor) return;
        if (!validIds.has(String(cursor.key))) cursor.delete();
        cursor.continue();
      };
      request.onerror = () => reject(request.error);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

let activeVideoSync: Promise<void> | null = null;

async function runOfflineVideoSync(bookmarks: OfflineBookmark[]) {
  if (typeof window === 'undefined' || !navigator.onLine) return;

  const videos = bookmarks.filter(item => item?.has_video && videoStreamUrl(item));
  const validIds = new Set(videos.map(item => String(item.id)));
  await deleteStaleVideos(validIds);

  const info = await storageInfo();
  let ready = 0;
  let failed = 0;
  let bytes = 0;

  for (const item of videos) {
    const existing = await loadOfflineVideo(String(item.id));
    const key = sourceKey(item);
    if (existing && existing.sourceKey === key && existing.blob?.size) {
      ready += 1;
      bytes += existing.size || existing.blob.size;
    }
  }

  emitProgress({
    total: videos.length,
    ready,
    downloading: 0,
    failed,
    bytes,
    ...info,
  });

  for (const item of videos) {
    const id = String(item.id);
    const key = sourceKey(item);
    const existing = await loadOfflineVideo(id);
    if (existing && existing.sourceKey === key && existing.blob?.size) continue;

    emitProgress({
      total: videos.length,
      ready,
      downloading: 1,
      failed,
      bytes,
      ...info,
    });

    try {
      const url = videoStreamUrl(item);
      if (!url) throw new Error('offline-video-url-missing');
      const response = await fetch(url, {
        method: 'GET',
        cache: 'no-store',
        headers: { 'x-bookmark-offline-copy': '1' },
      });
      if (!response.ok) throw new Error('offline-video-http-' + response.status);
      const blob = await response.blob();
      if (!blob.size) throw new Error('offline-video-empty');
      await putOfflineVideo({
        id,
        sourceKey: key,
        blob,
        size: blob.size,
        contentType: blob.type || response.headers.get('content-type') || 'video/mp4',
        savedAt: new Date().toISOString(),
      });
      ready += 1;
      bytes += blob.size;
    } catch (error) {
      failed += 1;
      console.warn('[offline-video]', id, error);
    }

    emitProgress({
      total: videos.length,
      ready,
      downloading: 0,
      failed,
      bytes,
      ...info,
    });
  }
}

export async function syncOfflineVideos(bookmarks: OfflineBookmark[]) {
  if (activeVideoSync) return activeVideoSync;
  activeVideoSync = runOfflineVideoSync(bookmarks)
    .finally(() => {
      activeVideoSync = null;
    });
  return activeVideoSync;
}

function thumbnailUrls(bookmarks: OfflineBookmark[]) {
  const urls: string[] = [];
  for (const item of bookmarks) {
    if (!item?.id || !item?.video_stream_token) continue;
    const moments = Array.isArray(item.video_key_moments) ? item.video_key_moments : [];
    moments.forEach((moment, index: number) => {
      if (!moment?.thumbnail_path) return;
      urls.push(
        '/api/video/thumbnail/' + encodeURIComponent(item.id)
        + '/' + index
        + '?token=' + encodeURIComponent(item.video_stream_token),
      );
    });
  }
  return urls;
}

export async function cacheOfflineLibraryAssets(bookmarks: OfflineBookmark[]) {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
  const registration = await navigator.serviceWorker.ready;
  const worker = registration.active || navigator.serviceWorker.controller;
  if (!worker) return;
  worker.postMessage({
    type: 'CACHE_URLS',
    urls: thumbnailUrls(bookmarks),
  });
  await syncOfflineVideos(bookmarks);
}

export async function requestPersistentOfflineStorage() {
  const info = await storageInfo();
  return {
    persistent: !!info.persistent,
    usage: Number(info.usage || 0),
    quota: Number(info.quota || 0),
  };
}

export async function getOfflineVideoCacheStatus(bookmarks: OfflineBookmark[]) {
  const videos = bookmarks.filter(item => item?.has_video);
  const ids = new Set(await listOfflineVideoIds());
  const cachedIds = videos
    .map(item => String(item.id))
    .filter(id => ids.has(id));
  return {
    total: videos.length,
    cached: cachedIds.length,
    cachedIds,
  };
}

export function offlineThumbnailUrl(item: OfflineBookmark, index: number) {
  const moment = item?.video_key_moments?.[index];
  if (!moment?.thumbnail_path) return null;
  return '/api/video/thumbnail/' + encodeURIComponent(String(item.id)) + '/' + index;
}

export function offlineVideoUrl(item: OfflineBookmark) {
  void item;
  return null;
}
