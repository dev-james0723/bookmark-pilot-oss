# Bookmark Pilot Offline Access — Implementation Spec

## Goal
Bookmark Pilot must remain useful with no network after the user has opened it online at least once.

## Offline scope
Cached and available offline:
- App shell and navigation
- Last synced Library snapshot
- Bookmark text, AI summaries, tags, project relevance
- Watch It video summaries
- Key moments / timestamp metadata
- Timestamp thumbnails already downloaded
- Last saved Current Focus signals
- Previously visited core pages

Online-only by design:
- Live X iframe controls
- New X syncs
- Watch It processing
- Full remote video playback unless explicitly cached later
- Mutating server actions

## Architecture
1. Service Worker (existing public/sw.js)
   - preserve push notification behavior
   - precache /offline + manifest/icons
   - cache-first for Next static assets
   - network-first for core navigations with cached-page fallback
   - normalized caching for signed timestamp thumbnail URLs
   - offline fallback to /offline
2. IndexedDB
   - store latest Library snapshot and Focus signals
   - store last snapshot timestamp/schema version
3. Client runtime
   - globally register /sw.js with scope '/'
   - show Online/Offline status
   - request best-effort persistent browser storage
4. Library sync
   - write online Library props into IndexedDB
   - ask service worker to cache timestamp thumbnail URLs
5. Offline page
   - read IndexedDB only
   - browse/search cached bookmarks
   - expose summaries, Watch It notes, moments and cached screenshots
   - truthfully label live X/video actions as unavailable offline
6. PWA metadata
   - keep existing manifest
   - add 512 icon + iOS standalone metadata

## Privacy / security
- Offline cache is origin-scoped browser storage on the user's device.
- Do not cache OAuth/session/token API responses.
- Do not cache full X video streams automatically.
- Do not expose Supabase secrets or private bucket URLs.
- Signed thumbnail URLs may be cached locally, but server signatures still gate online fetches.

## Acceptance tests
- Open Library online once, then reload with browser context offline: app shell loads.
- /library offline renders a cached page or /offline fallback.
- /offline shows non-zero cached bookmark count from IndexedDB.
- Cached AI/Watch It summaries remain readable.
- Cached timestamp thumbnails render offline after being prefetched.
- Live X iframe is clearly unavailable offline rather than blank/fake.
- Returning online restores live mode without losing snapshot.
