import { expect, test, type Page } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { emptyCollectionSnapshot } from '../lib/collection-intelligence';
import { testSnapshot } from './collections-ui-fixture/data';

const collectionEndpoint=(url:URL)=>url.pathname==='/api/collections';
test.beforeEach(async({page})=>{
 await page.route('**/api/collections/instagram',route=>route.fulfill({json:{paired:false}}));
});
async function respond(page: Page, data: unknown, status = 200) {
  await page.route(collectionEndpoint, route => route.fulfill({
    status, contentType: 'application/json', body: JSON.stringify(data),
  }));
}

test('owner login, unavailable storage and incompatible schema never become an empty success', async ({ page }) => {
  for (const [status, data, message] of [
    [401, { error: 'owner-required' }, '請先用擁有人帳戶登入'],
    [503, { error: 'schema-not-ready' }, 'Collections 服務或儲存結構尚未就緒'],
    [200, { schemaVersion: 99 }, 'Collections 資料格式未就緒'],
  ] as const) {
    await page.unroute(collectionEndpoint);
    await respond(page, data, status);
    await page.goto('/');
    await expect(page.getByRole('alert')).toContainText(message);
    await expect(page.getByRole('button', { name: '匯入 collection JSON' })).toHaveCount(0);
    await expect(page.getByText('仲未有 collections 接入', { exact: true })).toHaveCount(0);
  }
});

test('a real empty snapshot has an honest onboarding state and no fabricated collections', async ({ page }) => {
  await respond(page, emptyCollectionSnapshot());
  await page.goto('/');
  await expect(page.getByRole('heading', { name: '仲未有 collections 接入' })).toBeVisible();
  await expect(page.getByText('來源枚舉：完整讀取未驗證')).toBeVisible();
  await expect(page.locator('.collection-list-row')).toHaveCount(0);
  await expect(page.getByRole('button', { name: '建立主題', exact: true })).toBeVisible();
});

test('partial sources, requested agents and self-readback remain visibly unverified', async ({ page }, testInfo) => {
  await respond(page, testSnapshot());
  await page.goto('/?collection=collection-test');
  await expect(page.getByRole('heading', { name: 'Synthetic visual research', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByText('等待建立／核實', { exact: true })).toBeVisible();
  await expect(page.getByText('尚未取得另一個 agent 嘅回讀回條', { exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: '開啟專屬 agent' })).toHaveCount(0);
  await expect(page.getByText('圖片：未取得', { exact: true })).toBeVisible();
  await expect(page.getByText('Synthetic fixture only: provider enumeration is unverified.')).toBeVisible();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('collections.png'), scale: 'css' });
});

test('a revision conflict refreshes the model while preserving the owner draft', async ({ page }) => {
  let snapshot = testSnapshot();
  const posts: { expectedRevision: number; action: string; payload: { patch?: { purpose?: string } } }[] = [];
  await page.route(collectionEndpoint, async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: snapshot });
    const body = route.request().postDataJSON();
    posts.push(body);
    if (posts.length === 1) {
      snapshot = { ...snapshot, revision: 8, collections: [{ ...snapshot.collections[0], purpose: 'Concurrent change' }] };
      return route.fulfill({ status: 409, json: { error: 'revision-conflict' } });
    }
    snapshot = { ...snapshot, revision: 9, collections: [{ ...snapshot.collections[0], ...body.payload.patch }] };
    return route.fulfill({ json: snapshot });
  });
  await page.goto('/?collection=collection-test');
  const field = page.getByRole('textbox', { name: '我點解收藏呢個主題', exact: true });
  await field.fill('留低我自己嘅新草稿');
  await page.getByRole('button', { name: '儲存主題設定' }).click();
  await expect(page.getByRole('status')).toContainText('草稿仍然保留');
  await expect(field).toHaveValue('留低我自己嘅新草稿');
  await page.getByRole('button', { name: '儲存主題設定' }).click();
  await expect(page.getByRole('status')).toContainText('已更新用途');
  expect(posts.map(post => post.expectedRevision)).toEqual([7, 8]);
  expect(posts[1].payload.patch?.purpose).toBe('留低我自己嘅新草稿');
});

test('a Smart View limits results to its saved collection scope and reports lexical mode', async ({ page }) => {
  const snapshot = testSnapshot();
  snapshot.collections.push({ ...snapshot.collections[0], id: 'other-collection', name: 'Other test scope' });
  snapshot.items.push({ ...snapshot.items[0], id: 'foreign-item', title: 'Foreign scope title' });
  snapshot.memberships.push({ collectionId: 'other-collection', itemId: 'foreign-item', active: true });
  snapshot.views.push({ id: 'view-test', name: '只睇指定主題', query: 'black background', collectionIds: ['collection-test'] });
  await page.route(collectionEndpoint, route => {
    const searched = new URL(route.request().url()).searchParams.has('q');
    return route.fulfill({ json: searched ? {
      ...snapshot, search: {
        mode: 'lexical_fuzzy', limitations: ['Only captured text was searched.'],
        results: [
          { itemId: 'item-test', score: 1, reasons: ['Caption matched the query.'], evidenceIds: ['evidence-test'] },
          { itemId: 'foreign-item', score: 1, reasons: ['Another collection matched.'], evidenceIds: [] },
        ],
      },
    } : snapshot });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '只睇指定主題' }).click();
  await expect(page.getByRole('heading', { name: '搜尋候選（1）' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Synthetic black background reference' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Foreign scope title' })).toHaveCount(0);
  await expect(page.getByText('檢索方式：文字及近似匹配')).toBeVisible();
  await expect(page.getByText('Only captured text was searched.')).toBeVisible();
});

test('owner JSON stays a preview until explicit import, with provenance rather than an Instagram login claim', async ({ page }) => {
  const snapshot = testSnapshot();
  const writes: unknown[] = [];
  await page.route(collectionEndpoint, route => {
    if (route.request().method() === 'POST') writes.push(route.request().postDataJSON());
    return route.fulfill({ json: snapshot });
  });
  await page.goto('/');
  await page.getByRole('button', { name: '匯入 collection JSON' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('唔會登入或枚舉 Instagram');
  await dialog.getByLabel('或者貼上 JSON').fill(JSON.stringify({
    schemaVersion: 1, collections: snapshot.collections, items: snapshot.items, memberships: snapshot.memberships,
  }));
  await dialog.getByRole('button', { name: '預覽匯入內容' }).click();
  await expect(dialog.getByRole('status')).toContainText('1 個 collections、1 篇內容、1 個分類關係');
  expect(writes).toHaveLength(0);
  await dialog.getByRole('button', { name: '確認匯入以上資料' }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({ expectedRevision: 7, action: 'import_snapshot' });
  await expect(page.locator('input[type=password]')).toHaveCount(0);
});

test('memory correction is sent as an owner decision and waits for cross-agent readback', async ({ page }) => {
  let snapshot = testSnapshot();
  const posts: unknown[] = [];
  await page.route(collectionEndpoint, route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      posts.push(body);
      snapshot = { ...snapshot, revision: 8, memories: [{ ...snapshot.memories[0], ...body.payload, revision: 8 }] };
    }
    return route.fulfill({ json: snapshot });
  });
  await page.goto('/?collection=collection-test');
  await page.getByRole('button', { name: '更正呢個理解' }).click();
  await page.getByRole('textbox', { name: '更正內容', exact: true }).fill('呢類只係研究，唔代表我鍾意。');
  await page.getByLabel('你點定義呢個理解').selectOption('confirmed');
  await page.getByRole('button', { name: '儲存更正' }).click();
  await expect(page.getByRole('status')).toContainText('請查看同步與回讀回條');
  expect(posts[0]).toMatchObject({ action: 'correct_memory', payload: { id: 'memory-test', status: 'confirmed', text: '呢類只係研究，唔代表我鍾意。' } });
  await expect(page.getByText('你已確認', { exact: true })).toBeVisible();
  await expect(page.getByText('尚未取得另一個 agent 嘅回讀回條', { exact: true })).toBeVisible();
});

test('owner note capture retains why-save text and has a voice-unavailable fallback', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'SpeechRecognition', { configurable: true, value: undefined });
    Object.defineProperty(window, 'webkitSpeechRecognition', { configurable: true, value: undefined });
  });
  const writes: unknown[] = [];
  await page.route(collectionEndpoint, route => {
    if (route.request().method() === 'POST') writes.push(route.request().postDataJSON());
    return route.fulfill({ json: testSnapshot() });
  });
  await page.goto('/?collection=collection-test');
  await page.getByRole('button', { name: '加入網頁／筆記' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('內容類型').selectOption('note');
  await dialog.getByLabel('標題', { exact: true }).fill('自己嘅觀察');
  await dialog.getByLabel('筆記內容', { exact: true }).fill('第二張圖有特別光線。');
  await dialog.getByLabel('我點解 save · 在意邊個片段（可選）').fill('只研究構圖。');
  await dialog.getByText('標記來源位置（圖片／影片，可選）', { exact: true }).click();
  await dialog.getByLabel('第幾張圖').fill('2');
  await dialog.getByLabel('影片開始秒數').fill('12.5');
  await dialog.getByLabel('影片結束秒數').fill('18');
  await dialog.getByRole('button', { name: '用瀏覽器語音輸入原因' }).click();
  await expect(dialog.getByRole('status')).toContainText('瀏覽器未提供語音轉文字');
  await dialog.getByRole('button', { name: '加入呢個 collection' }).click();
  await expect(dialog).toHaveCount(0);
  expect(writes[0]).toMatchObject({
    expectedRevision: 7, action: 'capture_item',
    payload: { collectionId: 'collection-test', platform: 'note', url: '', title: '自己嘅觀察', text: '第二張圖有特別光線。', note: '只研究構圖。', slide: 2, startSeconds: 12.5, endSeconds: 18 },
  });
});

test('selected browser text cache remains readable after real network failure and is removable offline', async ({ page, context }) => {
  await respond(page, testSnapshot());
  await page.goto('/?collection=collection-test');
  await page.getByText('呢個瀏覽器嘅離線文字（0 個主題）', { exact: true }).click();
  await page.getByRole('button', { name: '保存離線文字與證據' }).click();
  await expect(page.getByRole('status')).toContainText('已保存呢個瀏覽器');
  await expect(page.getByRole('button', { name: '更新離線文字副本' })).toBeVisible();
  await page.unroute(collectionEndpoint);
  await context.setOffline(true);
  await page.getByRole('button', { name: '重新載入', exact: true }).click();
  await expect(page.getByText('離線文字副本 · 唯讀', { exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Synthetic visual research', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('button', { name: '儲存主題設定' })).toBeDisabled();
  await expect(page.getByText('圖片：未取得', { exact: true })).toBeVisible();
  await page.getByRole('searchbox').fill('黑色背景');
  await page.getByRole('button', { name: '搜尋', exact: true }).click();
  await expect(page.getByRole('heading', { name: '搜尋候選（1）' })).toBeVisible();
  await expect(page.getByText('離線文字關鍵詞搜尋；未搜尋未保存嘅圖片、影片或雲端語意索引。')).toBeVisible();
  await page.getByRole('button', { name: '清除 Synthetic visual research 嘅離線副本' }).click();
  await expect(page.getByRole('alert')).toContainText('已移除最後一份本機文字副本');
  await context.setOffline(false);
});

test('online corrections replace the selected offline cache before the next network failure', async ({ page, context }) => {
  let snapshot = testSnapshot();
  await page.route(collectionEndpoint, route => {
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      snapshot = { ...snapshot, revision: 8, memories: [{ ...snapshot.memories[0], ...body.payload, revision: 8 }] };
    }
    return route.fulfill({ json: snapshot });
  });
  await page.goto('/?collection=collection-test');
  await page.getByText('呢個瀏覽器嘅離線文字（0 個主題）', { exact: true }).click();
  await page.getByRole('button', { name: '保存離線文字與證據' }).click();
  await expect(page.getByRole('status')).toContainText('已保存呢個瀏覽器');
  await page.getByRole('button', { name: '更正呢個理解' }).click();
  await page.getByRole('textbox', { name: '更正內容', exact: true }).fill('已更正：純粹研究構圖。');
  await page.getByLabel('你點定義呢個理解').selectOption('confirmed');
  await page.getByRole('button', { name: '儲存更正' }).click();
  await expect(page.getByRole('status')).toContainText('已更正共同記憶');
  await page.unroute(collectionEndpoint);
  await context.setOffline(true);
  await page.getByRole('button', { name: '重新載入', exact: true }).click();
  await expect(page.getByText('離線文字副本 · 唯讀', { exact: true })).toBeVisible();
  await expect(page.getByText('已更正：純粹研究構圖。', { exact: true })).toBeVisible();
  await expect(page.getByText('可能對青色光線有興趣。', { exact: true })).toHaveCount(0);
  await context.setOffline(false);
});

test('an owner authorization failure clears cache rather than exposing it as an offline fallback', async ({ page }) => {
  let unauthorized = false;
  await page.route(collectionEndpoint, route => route.fulfill(unauthorized ? { status: 401, json: { error: 'owner-required' } } : { json: testSnapshot() }));
  await page.goto('/?collection=collection-test');
  await page.getByText('呢個瀏覽器嘅離線文字（0 個主題）', { exact: true }).click();
  await page.getByRole('button', { name: '保存離線文字與證據' }).click();
  await expect(page.getByRole('status')).toContainText('已保存呢個瀏覽器');
  unauthorized = true;
  await page.getByRole('button', { name: '重新載入', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('請先用擁有人帳戶登入');
  await expect(page.getByRole('heading', { name: 'Synthetic visual research', exact: true, level: 1 })).toHaveCount(0);
  await expect(page.getByText('離線文字副本 · 唯讀', { exact: true })).toHaveCount(0);
  const count = await page.evaluate(() => new Promise<number>((resolve, reject) => {
    const request = indexedDB.open('bookmark-pilot-collection-text', 1);
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('collections', 'readonly');
      const count = tx.objectStore('collections').count();
      tx.oncomplete = () => { resolve(count.result); db.close(); };
      tx.onerror = () => reject(tx.error);
    };
    request.onerror = () => reject(request.error);
  }));
  expect(count).toBe(0);
});

test('cold offline navigation serves the real fallback, reads selected collections and preserves existing X cache', async ({ page, context }) => {
  await respond(page, testSnapshot());
  await page.goto('/?collection=collection-test');
  await page.getByText('呢個瀏覽器嘅離線文字（0 個主題）', { exact: true }).click();
  await page.getByRole('button', { name: '保存離線文字與證據' }).click();
  await expect(page.getByRole('status')).toContainText('已保存呢個瀏覽器');
  await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.register('/sw.js');
    await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await new Promise<void>(resolve => {
      navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), { once: true });
    });
    if (!registration.active) throw new Error('Service worker not active');
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open('bookmark-pilot-offline', 2);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('snapshots')) db.createObjectStore('snapshots');
        if (!db.objectStoreNames.contains('videos')) db.createObjectStore('videos', { keyPath: 'id' });
      };
      request.onsuccess = () => {
        const db = request.result, tx = db.transaction('snapshots', 'readwrite');
        tx.objectStore('snapshots').put({
          version: 2, savedAt: '2026-11-26T00:00:00Z',
          bookmarks: [{ id: 'legacy-x-fixture', title: 'Existing X cached item', text: 'Existing X content stays readable.', has_video: false }],
          focus: [],
        }, 'library-v2');
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      request.onerror = () => reject(request.error);
    });
  });
  await page.unroute(collectionEndpoint);
  await context.setOffline(true);
  await page.goto('/collections/collection-test');
  await expect(page.getByRole('heading', { name: '離線收藏庫', exact: true, level: 1 })).toBeVisible();
  await expect(page.getByRole('heading', { name: '離線主題空間', exact: true })).toBeVisible();
  await expect(page.locator('#collectionOfflineStatus')).toContainText('保存咗 1 個主題');
  await expect(page.getByRole('heading', { name: 'Synthetic black background reference', exact: true })).toBeVisible();
  await expect(page.getByText('圖片同影片檔案未包含喺呢份主題副本', { exact: false })).toBeVisible();
  await page.getByRole('searchbox', { name: '搜尋已保存主題文字' }).fill('黑色背景');
  await expect(page.locator('#collectionOfflineStatus')).toContainText('目前顯示 1 個');
  await expect(page.getByRole('heading', { name: 'Existing X cached item', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '清除 Synthetic visual research 嘅離線文字' }).click();
  await expect(page.locator('#collectionOfflineStatus')).toContainText('未有已選主題嘅文字副本');
  await expect(page.locator('#collectionOfflineList article')).toHaveCount(0);
  await page.getByRole('button').filter({ has: page.getByRole('heading', { name: 'Existing X cached item', exact: true }) }).click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: 'Existing X cached item' })).toBeVisible();
  await page.getByRole('button', { name: '關閉離線閱讀器' }).click();
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations).toEqual([]);
  await context.setOffline(false);
});

test('Instagram Saved has visible import, previews local export before owner writes, and shows truthful collection status',async({page},testInfo)=>{
 let state=emptyCollectionSnapshot();
 let writes=0;
 const {applyCollectionMutation}=await import('../lib/collection-actions');
 await page.route(collectionEndpoint,async route=>{
  if(route.request().method()==='POST'){
   writes++;
   state=applyCollectionMutation(state,route.request().postDataJSON(),'owner');
  }
  return route.fulfill({json:state});
 });
 await page.goto('/');
 const panel=page.getByRole('region',{name:'Instagram 收藏整合'});
 await expect(panel).toBeVisible();
 await expect(panel).toContainText('尚未匯入 Instagram');
 await panel.getByText('備份匯入（可選）',{exact:true}).click();
 await panel.getByLabel('Instagram username',{exact:true}).fill('fixture');
 await panel.getByLabel('選擇 Saved ZIP 或 JSON（總共最多 100 MB）').setInputFiles({
  name:'saved_posts.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify([{href:'https://www.instagram.com/p/abc/',caption:'A fixture caption',collection_id:'42',collection_name:'Photography'}]))
 });
 await panel.getByRole('button',{name:'預覽 Instagram 匯入'}).click();
 await expect(panel).toContainText('待匯入：1 個 Collections、1 篇收藏、1 個分類關係');
 expect(writes).toBe(0);
 await panel.getByRole('button',{name:'確認匯入 Instagram'}).click();
 await expect(panel).toContainText('Instagram 資料匯入完成');
 await expect(panel.getByRole('link',{name:'Photography'})).toBeVisible();
 await expect(panel).toContainText('未要求接通 Agent');
 await expect(panel).toContainText('API 同步狀態');
 expect(writes).toBe(1);
 expect(state.coverage.method).toBe('owner_reported_instagram_meta_export');
 const results=await new AxeBuilder({page}).analyze();
 expect(results.violations).toEqual([]);
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
 await panel.screenshot({path:testInfo.outputPath('instagram-saved.png'),scale:'css'});
});

test('native pairing only accepts current collection proof, then issues and revokes an exact scoped grant',async({page})=>{
 let state=testSnapshot();
 const calls:string[]=[];
 await page.route('**/api/collections',route=>route.fulfill({json:state}));
 await page.route('**/api/collections/token',async route=>{
  const p=route.request().postDataJSON();calls.push(p.action);
  if(p.action==='verify_binding'){
   expect(JSON.parse(p.proof).collectionId).toBe('collection-test');
   state={...state,revision:8,collections:state.collections.map(c=>({...c,nativeAgentBinding:{status:'verified',workspaceId:'fixture-space',agentId:'fixture-agent',verifiedAt:'2026-11-29T00:00:00Z'}}))};
   return route.fulfill({json:{verified:true,collectionId:'collection-test',workspaceId:'fixture-space',agentId:'fixture-agent',revision:8}});
  }
  if(p.action==='issue_worker')return route.fulfill({json:{token:'bp_collection_worker_'+'a'.repeat(43),scope:'collection_worker',collectionId:p.collectionId,workspaceId:'fixture-space',agentId:'fixture-agent',expiresInHours:24}});
  if(p.action==='revoke')return route.fulfill({json:{revoked:1}});
  return route.fulfill({status:400,json:{error:'unexpected'}});
 });
 await page.goto('/?collection=collection-test');
 await page.getByText('專屬 Agent 安全配對',{exact:true}).click();
 const proof=(cid:string)=>({name:'proof.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify({proof:JSON.stringify({collectionId:cid,expectedRevision:7}),signature:'a'.repeat(86)}))});
 await page.getByLabel('已簽署 native binding proof JSON').setInputFiles(proof('foreign'));
 await expect(page.getByRole('alert').filter({hasText:'Collection 或版本不符'})).toBeVisible();
 expect(calls).toEqual([]);
 await page.getByLabel('已簽署 native binding proof JSON').setInputFiles(proof('collection-test'));
 await page.getByRole('button',{name:'核實專屬 Agent 綁定'}).click();
 await expect(page.getByText('已驗證',{exact:true})).toBeVisible();
 await page.getByText('專屬 Agent 安全配對',{exact:true}).click();
 await page.getByRole('button',{name:'發出 Worker 授權'}).click();
 await expect(page.getByLabel('一次性顯示嘅配對 token')).toHaveAttribute('type','password');
 await page.getByRole('button',{name:'清除顯示'}).click();
 await expect(page.getByLabel('一次性顯示嘅配對 token')).toHaveCount(0);
 await page.getByRole('button',{name:'撤銷授權',exact:true}).click();
 await expect(page.getByText('已撤銷此 Collection 授權',{exact:false})).toBeVisible();
 expect(calls).toEqual(['verify_binding','issue_worker','revoke']);
 const axe=await new AxeBuilder({page}).analyze();expect(axe.violations).toEqual([]);
});

test('direct Instagram API pairing is primary, no Instagram password or upload required',async({page})=>{
 await respond(page,emptyCollectionSnapshot());
 let paired=false;const requests:unknown[]=[];
 await page.route('**/api/collections/instagram',async route=>{
  if(route.request().method()==='POST'){
   const body=route.request().postDataJSON();requests.push(body);
   if(body.action==='pair'){paired=true;return route.fulfill({json:{paired:true,account:'fixture',expiresInDays:90}});}
   if(body.action==='revoke'){paired=false;return route.fulfill({json:{revoked:true}});}
  }
  return route.fulfill({json:paired?{paired:true,account:'fixture',lastReceivedAt:null}: {paired:false}});
 });
 await page.goto('/');
 const api=page.getByRole('region',{name:'Instagram API 連接'});
 await expect(api.getByRole('heading',{name:'直接連接 Instagram API'})).toBeVisible();
 await expect(api).toContainText('尚未配對');
 await expect(page.getByLabel('選擇 Saved ZIP 或 JSON（總共最多 100 MB）')).not.toBeVisible();
 await api.getByLabel('連接 Instagram 帳戶 username').fill('fixture');
 await api.getByLabel('本機配對指紋').fill('a'.repeat(64));
 await api.getByRole('button',{name:'配對 Instagram Connector'}).click();
 await expect(api).toContainText('已配對 · 等待首次 API 同步');
 expect(requests).toEqual([{action:'pair',account:'fixture',fingerprint:'a'.repeat(64)}]);
 await api.getByRole('button',{name:'撤銷 Instagram Connector 授權'}).click();
 await expect(api).toContainText('尚未配對');
 expect(requests).toHaveLength(2);
});
