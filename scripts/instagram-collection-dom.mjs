/**
 * Owner-browser DOM intake. Run through the installed ego-browser nodejs guide
 * with a task space already owned by this task. No cookies, hidden endpoints or
 * private API calls. Each observed batch remains partial until reconciled.
 */
import { mkdir, writeFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export async function captureInstagramCollections({ task, account, outputDir, startIndex = 0, maxCollections = 3, maxScrolls = 3, includeAggregate = false }) {
  if (!/^[A-Za-z0-9_.]{1,30}$/.test(account)) throw new Error('invalid-owner-account');
  if (!outputDir.startsWith('/')) throw new Error('absolute-inbox-required');
  if (!Number.isInteger(startIndex) || startIndex < 0) throw new Error('invalid-cursor');
  maxCollections = Math.max(1, Math.min(3, maxCollections));
  maxScrolls = Math.max(0, Math.min(5, maxScrolls));
  const pages = await task.pages();
  const page = pages[0];
  if (!page) throw new Error('owned-task-page-required');
  const origin = 'https://www.instagram.com';
  const savedUrl = origin + '/' + account + '/saved/';
  await page.goto(origin + '/' + account + '/');
  await page.waitForFunction((path) => Boolean(document.querySelector('a[href="' + path + '"]')), '/' + account + '/saved/', { timeout: 12000 });
  const authorizedSaved = await page.evaluate((path) => {
    const link = document.querySelector('a[href="' + path + '"]');
    return link?.href || null;
  }, '/' + account + '/saved/');
  if (authorizedSaved !== savedUrl) throw new Error('owner-saved-link-not-observed');
  await page.goto(authorizedSaved);
  await page.waitForSelector('[aria-label="Saved collections"]', { state: 'visible', timeout: 12000 });
  await page.waitForFunction(() => Array.from(document.querySelectorAll('[aria-label="Saved collections"] a[href]')).some(a => a.href.endsWith('/all-posts/')), undefined, { timeout: 12000 });
  const discovered = await page.evaluate(() => Array.from(document.querySelectorAll('[aria-label="Saved collections"] a[href]'))
    .map(a => ({ name: a.getAttribute('aria-label') || a.textContent.trim(), url: a.href })));
  const collections = discovered.filter(c => includeAggregate || !c.url.endsWith('/all-posts/')).map(c => {
    const url = new URL(c.url);
    const parts = url.pathname.split('/').filter(Boolean);
    if (url.origin !== origin || parts[0] !== account || parts[1] !== 'saved' || !(parts.at(-1)==='all-posts'||/^\d{1,30}$/.test(parts.at(-1)))) throw new Error('unexpected-collection-link');
    return { id: 'ig_' + account + '_' + parts.at(-1), name: c.name, platform: 'instagram',
      sourceAccountId: account, providerCollectionId: parts.at(-1), pageUrl: c.url };
  });
  const selected = collections.slice(startIndex, startIndex + maxCollections);
  const items = new Map(), memberships = new Map(), observations = [];
  for (const collection of selected) {
    await page.goto(collection.pageUrl);
    await page.waitForFunction(({ url, name }) => location.href === url
      && !document.querySelector('[aria-label="Saved collections"]')
      && document.querySelector('main')?.innerText.split('\n').includes(name),
    { url: collection.pageUrl, name: collection.name }, { timeout: 12000 });
    const seen = new Set();
    let lastHeight = -1;
    for (let step = 0; step <= maxScrolls; step++) {
      const captured = await page.evaluate(() => ({
        url: location.href,
        rows: Array.from(document.querySelectorAll('main a[href]')).filter(a => /\/(p|reel|tv)\/[A-Za-z0-9_-]+/.test(new URL(a.href).pathname))
          .map(a => ({ url: a.href, alt: Array.from(a.querySelectorAll('img')).map(i => i.alt).filter(Boolean).join('\n') })),
        scroll: { top: window.scrollY, height: document.documentElement.scrollHeight, viewport: window.innerHeight },
      }));
      if (captured.url !== collection.pageUrl) throw new Error('collection-navigation-changed');
      for (const row of captured.rows.slice(0, 400)) {
        const url = new URL(row.url);
        const match = url.pathname.match(/\/(p|reel|tv)\/([A-Za-z0-9_-]+)/);
        if (url.origin !== origin || !match) continue;
        const id = 'ig_' + match[2];
        seen.add(id);
        if (!items.has(id)) items.set(id, {
          id, platform: 'instagram', sourceId: match[2], sourceUrl: origin + '/' + match[1] + '/' + match[2] + '/',
          title: '', text: '', author: '', tags: [], capturedAt: new Date().toISOString(),
          evidence: row.alt ? [{ id: id + '_alt', kind: 'alt_text', text: row.alt.slice(0, 40000), sourceUrl: row.url }] : [],
          coverage: { text: !!row.alt, images: false, transcript: false, video: false },
        });
        memberships.set(collection.id + ':' + id, { collectionId: collection.id, itemId: id, active: true });
      }
      const atBottom = captured.scroll.top + captured.scroll.viewport >= captured.scroll.height - 3;
      observations.push({ collectionId: collection.id, pageUrl: captured.url, observedAt: new Date().toISOString(),
        capturedLinks: captured.rows.length, seenItems: seen.size, atBottom, scrollPass: step, providerEndVerified: false });
      if (seen.size >= 400 || (atBottom && captured.scroll.height === lastHeight)) break;
      lastHeight = captured.scroll.height;
      if (step < maxScrolls) {
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        try {
          await page.waitForFunction((old) => document.documentElement.scrollHeight !== old
            || !document.querySelector('[role="progressbar"]'), lastHeight, { timeout: 4000 });
        } catch { break; }
      }
    }
  }
  const nextIndex = startIndex + selected.length < collections.length ? startIndex + selected.length : 0;
  const data = { schemaVersion: 1,
    collections: collections.map(({ pageUrl, ...c }) => c),
    items: Array.from(items.values()), memberships: Array.from(memberships.values()),
    _capture: { method: 'owner_browser_dom', sourceAccountId: account, observedAt: new Date().toISOString(),
      discoveredNamedCollections: collections.filter(c=>c.providerCollectionId!=='all-posts').length, aggregateAllPostsObserved: discovered.some(c => c.url.endsWith('/all-posts/')),
      enumerationComplete: false, contentComplete: false, selectedCollections: selected.map(c => c.id), nextIndex, observations,
      limitations: ['Visible DOM collection identities and membership links only.', 'No provider count or deletion reconciliation.',
        'Alt text is source text, not image/video analysis.', 'Bounded scrolling may leave uncaptured items; repeat batches do not prove completeness.'] } };
  await mkdir(outputDir, { recursive: true, mode: 0o700 });
  const output = join(outputDir, 'instagram-dom-' + account + '-' + startIndex + '.json');
  const temporary = output + '.' + randomUUID() + '.tmp';
  await writeFile(temporary, JSON.stringify(data, null, 2), { mode: 0o600, flag: 'wx' });
  await rename(temporary, output);
  return { output, collections: collections.length, capturedCollections: selected.length, items: items.size,
    memberships: memberships.size, nextIndex, complete: false, method: 'owner_browser_dom' };
}
