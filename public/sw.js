const SHELL_CACHE = 'bookmark-pilot-shell-v7';
const RUNTIME_CACHE = 'bookmark-pilot-runtime-v4';
const THUMB_CACHE = 'bookmark-pilot-thumbnails-v4';

const SHELL = [
  '/offline.html',
  '/collection-offline.js',
  '/site.webmanifest',
  '/icon-192.png',
  '/icon-512.png',
  '/brand/bookmark-pilot-mark.png',
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(SHELL_CACHE)
      .then(cache => cache.addAll(SHELL))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, RUNTIME_CACHE, THUMB_CACHE]);
    const names = await caches.keys();
    await Promise.all(names
      .filter(name => name.startsWith('bookmark-pilot-') && !keep.has(name))
      .map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

function normalizedThumbnailRequest(request) {
  const url = new URL(request.url);
  return new Request(url.origin + url.pathname, {
    method: 'GET',
    headers: { Accept: request.headers.get('accept') || 'image/*' },
  });
}

async function cacheThumbnail(request) {
  const cache = await caches.open(THUMB_CACHE);
  const key = normalizedThumbnailRequest(request);
  const cached = await cache.match(key);
  if (cached) return cached;

  const response = await fetch(request);
  if (response.ok || response.type === 'opaque') {
    await cache.put(key, response.clone());
  }
  return response;
}

async function cacheFirst(request) {
  const cache = await caches.open(RUNTIME_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await cache.put(request, response.clone());
  return response;
}

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (url.pathname.startsWith('/api/video/thumbnail/')) {
    event.respondWith(
      cacheThumbnail(request).catch(async () => {
        const cache = await caches.open(THUMB_CACHE);
        return cache.match(normalizedThumbnailRequest(request))
          || new Response('', { status: 404 });
      }),
    );
    return;
  }

  if (url.pathname.startsWith('/api/')) {
    return;
  }

  if (url.pathname === '/collection-offline.js') {
    event.respondWith((async () => {
      const shell = await caches.open(SHELL_CACHE);
      return await shell.match('/collection-offline.js') || fetch(request);
    })());
    return;
  }

  if (
    url.pathname.startsWith('/_next/static/')
    || url.pathname.startsWith('/brand/')
    || url.pathname.endsWith('.png')
    || url.pathname.endsWith('.svg')
    || url.pathname.endsWith('.woff2')
    || url.pathname === '/site.webmanifest'
  ) {
    event.respondWith(cacheFirst(request));
    return;
  }

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch {
        const shell = await caches.open(SHELL_CACHE);
        return await shell.match('/offline.html')
          || new Response('Bookmark Pilot is offline.', {
            status: 503,
            headers: { 'Content-Type': 'text/plain; charset=utf-8' },
          });
      }
    })());
  }
});

self.addEventListener('message', event => {
  const data = event.data || {};
  if (data.type !== 'CACHE_URLS' || !Array.isArray(data.urls)) return;

  event.waitUntil((async () => {
    for (const value of data.urls.slice(0, 500)) {
      try {
        const url = new URL(value, self.location.origin);
        if (url.origin !== self.location.origin) continue;
        if (url.pathname.startsWith('/api/video/thumbnail/')) {
          await cacheThumbnail(new Request(url.toString(), { credentials: 'same-origin' }));
        } else {
          const cache = await caches.open(RUNTIME_CACHE);
          const response = await fetch(url.toString(), { credentials: 'same-origin' });
          if (response.ok) await cache.put(url.toString(), response);
        }
      } catch {}
    }
  })());
});

self.addEventListener('push', event => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch {}
  const title = data.title || 'Bookmark Pilot';
  event.waitUntil(self.registration.showNotification(title, {
    body: data.body || '',
    tag: data.tag || 'bookmark-pilot',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    data: { href: data.href || '/today' },
  }));
});

self.addEventListener('notificationclick', event => {
  event.notification.close();
  const href = event.notification.data?.href || '/today';
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true })
    .then(list => {
      for (const client of list) {
        if ('focus' in client) {
          client.navigate(href);
          return client.focus();
        }
      }
      return self.clients.openWindow(href);
    }));
});
