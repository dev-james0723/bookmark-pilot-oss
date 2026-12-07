/* Standalone reader for explicitly selected collection text. No API calls or private media downloads. */
(() => {
  'use strict';
  const databaseName = 'bookmark-pilot-collection-text';
  const storeName = 'collections';
  const list = document.getElementById('collectionOfflineList');
  const status = document.getElementById('collectionOfflineStatus');
  const search = document.getElementById('collectionOfflineSearch');
  if (!list || !status || !search) return;
  let cached = [];
  let composing = false;
  let requested = '';
  try { requested = decodeURIComponent(location.pathname.match(/^\/collections\/([^/]+)/)?.[1] || ''); } catch {}
  const kinds = {
    caption: '來源文字', alt_text: '圖片替代文字（未做視覺分析）', ocr: '圖片文字辨識',
    transcript: '影片逐字稿', visual: '已保存嘅視覺分析文字', owner_note: '你嘅筆記',
    original_prompt: '原始 prompt', generated: '生成文字（非來源原文）',
  };
  const memoryStatus = { observed: '觀察 · 未確認', confirmed: '你已確認', uncertain: '未確定', retracted: '已撤回' };

  function element(tag, text, className) {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  }
  function date(value) {
    const time = new Date(value);
    return Number.isNaN(time.getTime()) ? '日期未確認' : time.toLocaleString('zh-HK');
  }
  function safeLink(value, label) {
    try {
      const url = new URL(value);
      if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return element('span', label);
      const link = element('a', label);
      link.href = url.href; link.target = '_blank'; link.rel = 'noopener noreferrer';
      return link;
    } catch { return element('span', label); }
  }
  function openDatabase() {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(storeName)) request.result.createObjectStore(storeName, { keyPath: 'collectionId' });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('storage-blocked'));
    });
  }
  function valid(entry) {
    return entry?.version === 1 && entry.snapshot?.schemaVersion === 1 && typeof entry.collectionId === 'string' &&
      Number.isSafeInteger(entry.sourceRevision) && Number.isFinite(entry.bytes) && entry.bytes <= 1024 * 1024 &&
      Array.isArray(entry.snapshot.items) && Array.isArray(entry.snapshot.memberships) &&
      Array.isArray(entry.snapshot.memories) && Array.isArray(entry.snapshot.artifacts);
  }
  async function readEntries() {
    const db = await openDatabase();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly'), request = tx.objectStore(storeName).getAll();
        tx.oncomplete = () => resolve(request.result.filter(valid).slice(0, 12));
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  async function removeEntry(id) {
    const db = await openDatabase();
    try {
      await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(id);
        tx.oncomplete = () => resolve();
        tx.onerror = tx.onabort = () => reject(tx.error);
      });
    } finally { db.close(); }
  }
  function scopedItem(item, id) {
    const evidence = (Array.isArray(item.evidence) ? item.evidence : []).filter(part =>
      !['owner_note', 'generated'].includes(part.kind) || part.collectionId === id);
    const unavailable = item.platform === 'note' && !evidence.some(part => part.kind === 'owner_note');
    return { ...item, evidence, text: unavailable ? '' : item.text,
      title: unavailable ? '呢個主題未獲提供呢份私人筆記' : item.title };
  }
  function sourceItem(item) {
    const article = element('article', undefined, 'collection-offline-item');
    const heading = element('h4'); heading.append(safeLink(item.sourceUrl, item.title || item.id));
    article.append(heading, element('p', item.text || '未保存正文。', 'collection-offline-body'));
    article.append(element('p', '來源：' + item.platform + ' · 保存於 ' + date(item.capturedAt), 'collection-offline-meta'));
    if (item.evidence.length) {
      const detail = element('details'), summary = element('summary', '已保存證據（' + item.evidence.length + '）');
      detail.append(summary);
      for (const part of item.evidence.slice(0, 12)) {
        const block = element('blockquote');
        block.append(element('p', part.text, 'collection-offline-body'));
        const location = (part.slide !== undefined ? ' · 第 ' + part.slide + ' 張' : '') +
          (part.startSeconds !== undefined ? ' · ' + part.startSeconds + ' 秒' : '') +
          (part.endSeconds !== undefined ? ' 至 ' + part.endSeconds + ' 秒' : '');
        block.append(element('cite', (kinds[part.kind] || part.kind) + location));
        detail.append(block);
      }
      article.append(detail);
    }
    return article;
  }
  function render(message) {
    list.replaceChildren();
    const query = search.value.normalize('NFKC').trim().toLowerCase();
    let shown = 0;
    for (const entry of cached) {
      const ids = new Set(entry.snapshot.memberships.filter(m => m.collectionId === entry.collectionId && m.active).map(m => m.itemId));
      const items = entry.snapshot.items.filter(item => ids.has(item.id)).slice(0, 250).map(item => scopedItem(item, entry.collectionId));
      const topicMatches = !query || String(entry.name).normalize('NFKC').toLowerCase().includes(query);
      const visible = items.filter(item => topicMatches || [item.title, item.text, ...item.evidence.map(part => part.text)].join('\n').normalize('NFKC').toLowerCase().includes(query));
      const memories = entry.snapshot.memories.filter(m => m.collectionId === entry.collectionId && m.status !== 'retracted' && !m.stale);
      const artifacts = entry.snapshot.artifacts.filter(a => a.collectionId === entry.collectionId && !a.stale);
      if (!topicMatches && !visible.length && ![...memories.map(m => m.text), ...artifacts.map(a => a.body)].join('\n').toLowerCase().includes(query)) continue;
      shown++;
      const card = element('article', undefined, 'collection-offline-card');
      card.append(element('h3', entry.name));
      card.append(element('p', entry.itemCount + ' 篇 · 約 ' + (entry.bytes / 1024).toFixed(1) + ' KB · 來源版本 ' + entry.sourceRevision + '\n保存於 ' + date(entry.cachedAt), 'collection-offline-meta'));
      if (entry.omittedItems || entry.textTruncated) card.append(element('p', (entry.omittedItems ? entry.omittedItems + ' 篇未保存。' : '') + (entry.textTruncated ? '部分長文字只保存節錄。' : ''), 'collection-offline-meta'));
      const clear = element('button', '清除呢個主題嘅本機副本');
      clear.type = 'button'; clear.setAttribute('aria-label', '清除 ' + entry.name + ' 嘅離線文字');
      clear.addEventListener('click', async () => {
        clear.disabled = true;
        try { await removeEntry(entry.collectionId); cached = await readEntries(); render('已清除 ' + entry.name + ' 嘅本機文字副本。'); }
        catch { status.textContent = '未能清除本機副本，請再試。'; clear.disabled = false; }
      });
      card.append(clear);
      const content = element('details');
      content.open = requested === entry.collectionId || cached.length === 1 || !!query;
      content.append(element('summary', '閱讀已保存文字（' + visible.length + '）'));
      visible.forEach(item => content.append(sourceItem(item)));
      if (memories.length) {
        content.append(element('h4', '已保存個人理解'));
        memories.forEach(memory => {
          content.append(element('p', (memoryStatus[memory.status] || memory.status) + ' · 版本 ' + memory.revision, 'collection-offline-meta'));
          content.append(element('p', memory.text, 'collection-offline-body'));
        });
      }
      if (artifacts.length) {
        content.append(element('h4', '已保存整理成果'));
        artifacts.forEach(artifact => {
          content.append(element('h4', artifact.title));
          content.append(element('p', artifact.kind + ' · ' + artifact.provenance + ' · ' + artifact.status + ' · 版本 ' + artifact.revision, 'collection-offline-meta'));
          content.append(element('p', artifact.body, 'collection-offline-body'));
        });
      }
      card.append(content); list.append(card);
    }
    const text = cached.length ? '呢個瀏覽器保存咗 ' + cached.length + ' 個主題；目前顯示 ' + shown + ' 個。只搜尋已保存文字。' : '未有已選主題嘅文字副本。連線後到「主題空間」選擇離線保存。';
    status.textContent = (message ? message + ' ' : '') + text;
    if (requested && cached.length && !cached.some(entry => entry.collectionId === requested)) {
      status.textContent += ' 你打開嘅主題未保存在呢部裝置，下面列出其他已保存主題。';
    }
  }

  search.addEventListener('compositionstart', () => { composing = true; });
  search.addEventListener('compositionend', () => { composing = false; render(); });
  search.addEventListener('input', () => { if (!composing) render(); });
  readEntries().then(entries => { cached = entries; render(); }).catch(() => {
    status.textContent = '未能讀取主題文字副本。瀏覽器可能未提供儲存權限；原有 X 離線收藏仍可獨立讀取。';
  });
})();
