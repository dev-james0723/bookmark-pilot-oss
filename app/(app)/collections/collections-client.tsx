'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import * as Dialog from '@radix-ui/react-dialog';
import {
  ArrowClockwise, ArrowLeft, ArrowUpRight, CheckCircle, FolderSimple,
  MagnifyingGlass, Microphone, Plus, ShieldCheck, SpeakerHigh, UploadSimple, X,
} from '@phosphor-icons/react';
import type {
  CollectionSnapshot, CollectionRecord, CollectionItem, CollectionMemory, CollectionArtifact,
} from '../../../lib/collection-intelligence';
import {
  bindingIsVerified, collectionItems, coverageLabel, displayCollectionDate, displayReceiptEvidence, evidenceKindLabel, httpFailure,
  independentReadback, MAX_IMPORT_BYTES, parseCollectionsResponse, previewOwnerImport,
  record, safeSourceUrl, sourceNames, sourceSyncLabel,
  type CollectionsResponse, type CollectionSearch, type ImportPreview,
} from './collections-ui-model';
import {
  COLLECTION_OFFLINE_LIMITS, clearCollectionOffline, listCollectionOfflineEntries, loadCollectionOffline,
  refreshCollectionOffline, removeCollectionOffline, saveCollectionOffline, scopeCollectionText, searchCollectionOffline,
  type CollectionOfflineSummary,
} from '../../../lib/collection-offline';
import './collections.css';
import {InstagramSavedPanel} from './instagram-saved-panel';
import {CollectionPairing} from './collection-pairing';

type Mutate = (action: string, payload: Record<string, unknown>, success?: string) => Promise<boolean>;
const collectionHref = (id: string) => '/collections/' + encodeURIComponent(id);
const errorMessage = (error: unknown) => error instanceof Error ? error.message : '未能完成操作，請再試。';

function SourceLink({ url, children }: { url?: string; children: ReactNode }) {
  const href = safeSourceUrl(url);
  return href ? <a href={href} target="_blank" rel="noopener noreferrer" className="collection-source-link">{children}<ArrowUpRight size={14} aria-hidden="true" /></a> : <span>{children}</span>;
}

function Empty({ title, children }: { title: string; children: ReactNode }) {
  return <div className="collection-empty"><h3>{title}</h3><p>{children}</p></div>;
}

function Status({ children, good = false }: { children: ReactNode; good?: boolean }) {
  return <span className={'collection-status' + (good ? ' is-good' : '')}>{good && <CheckCircle size={14} aria-hidden="true" />}{children}</span>;
}

export default function CollectionsClient({ collectionId }: { collectionId?: string }) {
  const [snapshot, setSnapshot] = useState<CollectionsResponse | null>(null);
  const [offline, setOffline] = useState(false);
  const [cacheEntries, setCacheEntries] = useState<CollectionOfflineSummary[]>([]);
  const [cacheBusy, setCacheBusy] = useState(false);
  const [cacheError, setCacheError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [statusCode, setStatusCode] = useState<number>();
  const [notice, setNotice] = useState('');
  const [query, setQuery] = useState('');
  const [resolvedQuery, setResolvedQuery] = useState('');
  const [searchScope, setSearchScope] = useState<string[]>(collectionId ? [collectionId] : []);
  const requestId = useRef(0);
  const writeInFlight = useRef(false);
  const activeQuery = useRef('');
  const currentRevision = useRef<number|null>(null);

  const load = useCallback(async (search = '', signal?: AbortSignal): Promise<boolean> => {
    const request = ++requestId.current;
    let responded = false;
    try {
      const response = await fetch('/api/collections' + (search.trim() ? '?q=' + encodeURIComponent(search.trim()) : ''), {
        credentials: 'same-origin', cache: 'no-store', signal,
      });
      responded = true;
      if (request !== requestId.current || signal?.aborted) return false;
      setError('');
      setStatusCode(undefined);
      if (!response.ok) {
        setStatusCode(response.status);
        if (response.status === 401 || response.status === 403) {
          setSnapshot(null); currentRevision.current=null; setOffline(false); setCacheEntries([]);
          try { await clearCollectionOffline(); } catch { setCacheError('登入權限失效；未能清除本機副本，請喺瀏覽器設定清除網站資料。'); }
        }
        throw new Error(httpFailure(response.status));
      }
      const data = parseCollectionsResponse(await response.json());
      if (request !== requestId.current) return false;
      activeQuery.current = search.trim();
      setResolvedQuery(search.trim());
      setSnapshot(data);
      currentRevision.current=data.revision;
      setOffline(false);
      try {
        const cache = await refreshCollectionOffline(data);
        if (request === requestId.current) {
          setCacheEntries(cache.entries);
          setCacheError(cache.removed ? '已移除 ' + cache.removed + ' 份已刪除或未能更新嘅副本，避免繼續使用舊理解。' : '');
        }
      } catch { /* Online use still works if browser storage is unavailable. */ }
      return true;
    } catch (cause) {
      if (signal?.aborted || request !== requestId.current) return false;
      if (!responded) {
        try {
          const cached = await loadCollectionOffline();
          if (request !== requestId.current) return false;
          if (cached) {
            const data = parseCollectionsResponse(cached.snapshot);
            if (search.trim()) data.search = searchCollectionOffline(data, search);
            setSnapshot(data); setOffline(true); setCacheEntries(cached.entries);
            activeQuery.current = search.trim(); setResolvedQuery(search.trim());
            setError('未能連線。現時顯示你喺呢個瀏覽器明確保存嘅文字副本；離線期間只可閱讀同搜尋。');
            return false;
          }
        } catch { /* There is no usable local fallback; keep the network error explicit. */ }
      }
      setError(errorMessage(cause));
      return false;
    } finally {
      if (!signal?.aborted && request === requestId.current) setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => { if (!controller.signal.aborted) void load('', controller.signal); });
    return () => { controller.abort(); requestId.current += 1; };
  }, [load]);

  const mutate: Mutate = async (action, payload, success = '已儲存。') => {
    if (!snapshot || writeInFlight.current || offline) return false;
    writeInFlight.current = true;
    ++requestId.current;
    setLoading(false);
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch('/api/collections', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ expectedRevision: currentRevision.current ?? snapshot.revision, action, payload }),
      });
      if (response.status === 409) {
        const refreshed = await load(activeQuery.current);
        setNotice(refreshed ? httpFailure(409) : '資料版本剛更新，但未能取得最新版本。草稿仍然保留，請恢復連線後重新載入。');
        return false;
      }
      if (!response.ok) {
        setStatusCode(response.status);
        if (response.status === 401 || response.status === 403) {
          setSnapshot(null); currentRevision.current=null; setOffline(false); setCacheEntries([]);
          try { await clearCollectionOffline(); } catch { setCacheError('登入權限失效；請喺瀏覽器設定清除網站資料。'); }
        }
        let detail = '';
        try {
          const data: unknown = await response.json();
          if (record(data) && typeof data.error === 'string' && response.status === 400) detail = ' ' + data.error.slice(0, 500);
        } catch { /* The status remains useful when a proxy returned HTML. */ }
        throw new Error(httpFailure(response.status) + detail);
      }
      const updated = parseCollectionsResponse(await response.json());
      setSnapshot(updated);
      currentRevision.current=updated.revision;
      try {
        const cache = await refreshCollectionOffline(updated);
        setCacheEntries(cache.entries);
        setCacheError(cache.removed ? '部分舊副本未能更新，已從本機移除。' : '');
      } catch { setCacheError('未能更新離線副本。請恢復本機儲存後重新保存。'); }
      setNotice(success);
      if (activeQuery.current) await load(activeQuery.current);
      return true;
    } catch (cause) {
      setError(errorMessage(cause));
      return false;
    } finally {
      writeInFlight.current = false;
      setBusy(false);
    }
  };

  const collection = snapshot?.collections.find(c => c.id === collectionId);
  const verified = snapshot?.collections.filter(bindingIsVerified).length || 0;

  return <section className="pilot-page collections-page">
    <header className="page-header">
      <div className="page-heading">
        {collectionId && <Link href="/collections" className="collection-back"><ArrowLeft size={14} aria-hidden="true" />所有主題空間</Link>}
        <h1>{collection ? collection.name : collectionId ? 'Collection' : '主題空間'}</h1>
        <p className="page-deck">由你嘅 collections 決定主題。整理來源、教識專屬 agent，將收藏變成搵得返、用得返嘅知識。</p>
      </div>
      <div className="collection-actions">
        <button type="button" className="pilot-button" disabled={loading || busy} onClick={() => { setLoading(true); void load(activeQuery.current); }}><ArrowClockwise size={16} aria-hidden="true" />{loading ? '載入中…' : '重新載入'}</button>
        {snapshot && !offline && <CreateCollectionDialog mutate={mutate} busy={busy} />}
        {snapshot && !offline && <ImportDialog mutate={mutate} busy={busy} />}
        {snapshot && !offline && snapshot.collections.length > 0 && <CaptureDialog snapshot={snapshot} collectionId={collection?.id} mutate={mutate} busy={busy} />}
      </div>
    </header>

    {error && <div className="pilot-notice is-error" role="alert"><p>{error}</p>{snapshot && !offline && <p>下面保留最後一次成功載入嘅版本。</p>}{statusCode === 401 && <Link href="/settings" className="pilot-button">前往設定登入</Link>}</div>}
    {notice && <p className="pilot-notice" role="status">{notice}</p>}
    {loading && !snapshot && <p className="pilot-notice" role="status" aria-live="polite">正在讀取你嘅實際 collections…</p>}
    {!loading && !snapshot && <Empty title="Collections 暫時未可讀取">完成登入或服務設定後重新載入。呢度只會顯示成功讀取嘅實際資料。</Empty>}

    {snapshot && <>
      {offline && <p className="pilot-notice collection-offline-banner" role="status"><strong>離線文字副本 · 唯讀</strong> · 媒體檔案未保存，agent 同同步狀態需要連線核實。</p>}
      <div className="collection-metrics" aria-label="實際收藏狀態">
        <div><strong>{snapshot.collections.length}</strong><span>已記錄主題</span></div>
        <div><strong>{snapshot.items.length}</strong><span>獨立來源紀錄</span></div>
        <div><strong>{verified}</strong><span>已驗證 AC 綁定</span></div>
        <div><strong>{snapshot.receipts.filter(independentReadback).length}</strong><span>獨立回讀回條</span></div>
      </div>
      <section className="pilot-notice collection-source-coverage" aria-label="來源枚舉完整度">
        <strong>來源枚舉：{snapshot.coverage.enumeration === 'complete' ? '來源回報完整' : snapshot.coverage.enumeration === 'partial' ? '只取得部分' : '完整讀取未驗證'}</strong>
        <p>接入方式：{snapshot.coverage.method} · 已觀察 {snapshot.coverage.observedCollections} 個 collections、{snapshot.coverage.observedItems} 篇內容{snapshot.coverage.providerCollectionCount !== undefined ? ' · 來源回報總數 ' + snapshot.coverage.providerCollectionCount : ''}</p>
        <p>以上係目前已接入或由你匯入嘅紀錄。手動匯入只代表收到你提供嘅資料；Instagram 所有 Saved collections 嘅完整度會另行核實。</p>
        {snapshot.coverage.limitations.length > 0 && <ul>{snapshot.coverage.limitations.map((limitation, index) => <li key={index}>{limitation}</li>)}</ul>}
      </section>
      {!collectionId && <InstagramSavedPanel snapshot={snapshot} disabled={offline} importBatch={data=>mutate('import_snapshot',{data},'Instagram 收藏資料已儲存。')}/>}
      <OfflinePanel snapshot={snapshot} collectionId={collection?.id} entries={cacheEntries} offline={offline}
        busy={cacheBusy || busy} error={cacheError} onSave={async id => {
          setCacheBusy(true); setCacheError('');
          try { await saveCollectionOffline(snapshot, id); setCacheEntries(await listCollectionOfflineEntries()); setNotice('已保存呢個瀏覽器嘅文字與證據副本；圖片同影片檔案未下載。'); }
          catch (cause) { setCacheError(errorMessage(cause)); }
          finally { setCacheBusy(false); }
        }} onRemove={async id => {
          setCacheBusy(true); setCacheError('');
          try {
            await removeCollectionOffline(id); setCacheEntries(await listCollectionOfflineEntries());
            if (offline) {
              const cached = await loadCollectionOffline();
              setSnapshot(cached ? parseCollectionsResponse(cached.snapshot) : null);
              if (!cached) setError('已移除最後一份本機文字副本。重新連線後可以讀取線上 collections。');
            }
            setNotice('已清除呢個 collection 嘅本機文字副本。');
          } catch (cause) { setCacheError(errorMessage(cause)); }
          finally { setCacheBusy(false); }
        }} />
      <SearchPanel snapshot={snapshot} query={query} setQuery={setQuery} busy={busy || loading} readOnly={offline} collectionId={collection?.id}
        onSearch={(value, scope) => {
          setQuery(value); setSearchScope(collection?.id ? [collection.id] : scope || []);
          if (offline) {
            setSnapshot({ ...snapshot, search: value.trim() ? searchCollectionOffline(snapshot, value) : undefined });
            setResolvedQuery(value.trim()); activeQuery.current = value.trim();
          } else { setLoading(true); void load(value); }
        }} mutate={mutate} />
      {resolvedQuery && snapshot.search && <SearchResults snapshot={snapshot} search={snapshot.search} collectionIds={searchScope} query={resolvedQuery} mutate={mutate} busy={busy || offline} />}

      {collectionId ? collection ? <CollectionDetail key={collection.id} collection={collection} snapshot={snapshot} mutate={mutate} busy={busy || offline} reload={()=>load(activeQuery.current)} /> :
        <Empty title="搵唔到呢個 collection">目前版本冇呢個 ID；請返回所有主題空間，或重新同步來源。</Empty> :
        <CollectionDashboard snapshot={snapshot} />}

      <p className="collection-footnote">資料版本 {snapshot.revision} · 私人內容只按已設定範圍提供。新增收藏、agent 執行同 Shared Brain 回讀，各自有獨立進度。</p>
    </>}
  </section>;
}

function CollectionDashboard({ snapshot }: { snapshot: CollectionSnapshot }) {
  if (!snapshot.collections.length) return <section className="pilot-section">
    <Empty title="仲未有 collections 接入">可以建立自己嘅主題、匯入 collection JSON，或等已授權來源完成同步。Instagram 帳戶登入成功後，仍需要逐項核對 collection 名稱、數目同收藏關係。</Empty>
    <p>每個新 topic 都可以有自己嘅用途、規則同 agent；冇預設主題限制。</p>
  </section>;
  return <section aria-labelledby="collections-list-title">
    <div className="pilot-section-heading"><h2 id="collections-list-title">你嘅 collections</h2><p>保留來源分類，同一篇內容可以屬於多個主題。</p></div>
    <div className="collection-list">{snapshot.collections.map(collection => {
      const items = collectionItems(snapshot, collection.id);
      return <article className="collection-list-row" key={collection.id}>
        <FolderSimple size={22} aria-hidden="true" />
        <div className="collection-list-main">
          <h3><Link href={collectionHref(collection.id)}>{collection.name}<ArrowUpRight size={15} aria-hidden="true" /></Link></h3>
          <p>{collection.purpose || '未設定用途；可以先收藏，再逐步教 agent 你想點用。'}</p>
          <div className="collection-tags"><Status>{collection.platform}</Status><Status>{sourceSyncLabel(collection)}</Status><Status good={bindingIsVerified(collection)}>{bindingIsVerified(collection) ? 'AC 綁定已驗證' : collection.connected ? '已要求接通 · 待核實' : '未要求接通 agent'}</Status><Status>{collection.privacyScope === 'selected' ? '指定工作區' : '私人'}</Status></div>
          <p className="collection-small">最後來源同步：{displayCollectionDate(collection.sync.lastSuccessAt)}{collection.sync.error ? ' · ' + collection.sync.error : ''}</p>
        </div>
        <div className="collection-count"><strong>{items.length}</strong><span>已記錄收藏</span></div>
      </article>;
    })}</div>
  </section>;
}

function SearchPanel({ snapshot, query, setQuery, onSearch, busy, readOnly, collectionId, mutate }: {
  snapshot: CollectionSnapshot; query: string; setQuery: (value: string) => void; onSearch: (value: string, scope?: string[]) => void;
  busy: boolean; readOnly: boolean; collectionId?: string; mutate: Mutate;
}) {
  const [viewName, setViewName] = useState('');
  return <section className="pilot-section" aria-labelledby="collection-search-title">
    <div className="pilot-section-heading"><h2 id="collection-search-title">搵返收藏 · 配對眼前需要</h2></div>
    <form className="collection-search" onSubmit={event => { event.preventDefault(); onSearch(query); }}>
      <label className="collection-field"><span>描述你記得嘅內容，或者而家想做到乜</span><input type="search" value={query} maxLength={2000} onChange={e => setQuery(e.target.value)} placeholder="例如：黑色背景、講剪片轉場嗰篇" /></label>
      <button className="pilot-button pilot-button-primary" disabled={busy || !query.trim()}><MagnifyingGlass size={16} aria-hidden="true" />搜尋</button>
      {query && <button type="button" className="pilot-button" disabled={busy} onClick={() => onSearch('')}>清除</button>}
    </form>
    <p>搜尋只會使用實際取得嘅文字、筆記或媒體證據；未讀取嘅圖片同影片會保留缺口。{collectionId ? '結果限於呢個 collection。' : '結果可以跨 collections。'}</p>
    {snapshot.views.length > 0 && <div className="collection-smart-views" aria-label="已儲存智慧視圖">{snapshot.views.map(view => <button type="button" key={view.id} className="pilot-button" disabled={busy} onClick={() => onSearch(view.query, view.collectionIds)} title={view.query + (view.collectionIds.length ? ' · 指定 collections' : ' · 所有 collections')}>{view.name}</button>)}</div>}
    <details className="collection-details"><summary>將呢個搜尋儲存成 Smart View</summary>
      <form className="collection-inline-form" onSubmit={async event => {
        event.preventDefault();
        if (await mutate('save_view', { name: viewName.trim(), query: query.trim(), collectionIds: collectionId ? [collectionId] : [] }, '已儲存智慧視圖，原本收藏分類保持原樣。')) setViewName('');
      }}>
        <label className="collection-field"><span>視圖名稱</span><input value={viewName} onChange={e => setViewName(e.target.value)} required maxLength={160} /></label>
        <button className="pilot-button" disabled={busy || readOnly || !viewName.trim() || !query.trim()}>儲存視圖</button>
      </form>
    </details>
  </section>;
}

function SearchResults({ snapshot, search, collectionIds, query, mutate, busy }: {
  snapshot: CollectionSnapshot; search: CollectionSearch; collectionIds: string[]; query: string; mutate: Mutate; busy: boolean;
}) {
  const [destination, setDestination] = useState(collectionIds.length === 1 ? collectionIds[0] : '');
  const allowed = collectionIds.length ? new Set(collectionIds.flatMap(id => collectionItems(snapshot, id).map(item => item.id))) : null;
  const matches = search.results.filter(result => !allowed || allowed.has(result.itemId));
  const destinationIds = new Set(destination ? collectionItems(snapshot, destination).map(item => item.id) : []);
  const briefMatches = matches.filter(result => destinationIds.has(result.itemId));
  return <section className="pilot-section" aria-labelledby="collection-results-title">
    <div className="pilot-section-heading"><h2 id="collection-results-title">搜尋候選（{matches.length}）</h2><span className="collection-small">檢索方式：{search.mode === 'semantic' ? '語意檢索' : search.mode === 'model_assisted' ? '模型輔助跨語言文字搜尋' : '文字及近似匹配'}</span></div>
    {collectionIds.length > 0 && <p>視圖範圍：{collectionIds.map(id => snapshot.collections.find(c => c.id === id)?.name || id).join('、')}</p>}
    {search.limitations?.length > 0 && <ul className="collection-small">{search.limitations.map((limitation, index) => <li key={index}>{limitation}</li>)}</ul>}
    {!matches.length && <Empty title="目前已讀內容冇匹配">相關內容可能未取得，或者需要換一個描述。你可以到來源與進度查看實際讀取範圍。</Empty>}
    <div className="collection-stack">{matches.map(result => {
      const original = snapshot.items.find(candidate => candidate.id === result.itemId);
      if (!original) return null;
      const scopedEvidence = original.evidence.filter(part => !['owner_note', 'generated'].includes(part.kind) || !collectionIds.length || collectionIds.includes(part.collectionId || ''));
      const unavailable = original.platform === 'note' && !scopedEvidence.some(part => part.kind === 'owner_note');
      const item = { ...original, evidence: scopedEvidence, title: unavailable ? '呢個視圖未獲提供呢份私人筆記' : original.title, text: unavailable ? '' : original.text };
      const evidence = item.evidence.filter(part => result.evidenceIds.includes(part.id) &&
        (!['owner_note', 'generated'].includes(part.kind) || !collectionIds.length || collectionIds.includes(part.collectionId || '')));
      return <article key={result.itemId} className="collection-result">
        <h3><SourceLink url={item.sourceUrl}>{item.title || item.id}</SourceLink></h3>
        <p>{item.text || '未取得來源正文。'}</p>
        <ul>{result.reasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul>
        {evidence.map(part => <blockquote key={part.id}><p>{part.text}</p><cite>{evidenceKindLabel(part.kind)}{part.slide !== undefined ? ' · 第 ' + part.slide + ' 張' : ''}{part.startSeconds !== undefined ? ' · ' + part.startSeconds + ' 秒' : ''}</cite></blockquote>)}
        <p className="collection-small">{coverageLabel(item)}</p>
      </article>;
    })}</div>
    {matches.length > 0 && <details className="collection-details"><summary>將線索整理成工作 brief</summary>
      <form className="collection-inline-form" onSubmit={async event => {
        event.preventDefault();
        const destinationItems = collectionItems(snapshot, destination);
        const sources = briefMatches.map(match => destinationItems.find(item => item.id === match.itemId)).filter((item): item is CollectionItem => !!item);
        const body = '目前需要：' + query + '\n\n相關收藏線索\n\n' + sources.map(item => item.title + '\n' + (item.text || '正文未取得') + '\n' + item.sourceUrl).join('\n\n') + '\n\n採用前：核實來源日期、關鍵主張同未讀取嘅媒體內容。';
        await mutate('create_artifact', { collectionId: destination, kind: 'context_brief', title: '收藏線索：' + query.slice(0, 120), body, sourceIds: sources.map(item => item.id), provenance: 'generated' }, '已建立可編用嘅來源 brief 草稿；只包含目的 collection 已有嘅內容。');
      }}>
        <label className="collection-field"><span>儲存喺邊個 collection</span><select value={destination} onChange={e => setDestination(e.target.value)} required><option value="">選擇主題空間</option>{snapshot.collections.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select><small>只引用呢個 collection 已有嘅 {briefMatches.length} 個候選，保留原本私隱範圍。</small></label>
        <button className="pilot-button" disabled={busy || !briefMatches.length}>建立來源 brief 草稿</button>
      </form>
    </details>}
  </section>;
}

function CollectionDetail({ collection, snapshot, mutate, busy, reload }: { collection: CollectionRecord; snapshot: CollectionSnapshot; mutate: Mutate; busy: boolean; reload:()=>Promise<boolean> }) {
  const items = collectionItems(snapshot, collection.id);
  const memories = snapshot.memories.filter(memory => memory.collectionId === collection.id);
  const artifacts = snapshot.artifacts.filter(artifact => artifact.collectionId === collection.id);
  const sections = [['sources', '來源與進度'], ['purpose', '用途與私隱'], ['knowledge', '知識與成果'], ['rules', '教 agent'], ['memory', '記憶更正'], ['evidence', '內容證據']];
  return <>
    <nav className="collection-section-nav" aria-label="主題空間內容">{sections.map(([id, label]) => <a key={id} href={'#collection-' + id}>{label}</a>)}</nav>
    <SourceStatus collection={collection} snapshot={snapshot} mutate={mutate} busy={busy} />
    <CollectionPairing key={collection.id+':'+String(collection.nativeAgentBinding.verifiedAt)+':'+String(collection.connected)+':'+collection.privacyScope+':'+collection.authorizedWorkspaces.join(',')} collection={collection} revision={snapshot.revision} disabled={busy} reload={reload}/>
    <CollectionSettings collection={collection} mutate={mutate} busy={busy} />
    <section className="pilot-section" id="collection-knowledge">
      <div className="pilot-section-heading"><h2>知識總覽與可用成果</h2><button className="pilot-button" disabled={busy || !items.length} onClick={() => void mutate('build_overview', { collectionId: collection.id }, '已更新來源總覽草稿；原帖主張同主題分析仍按實際證據核實。')}>整理來源總覽</button></div>
      <p>成果保留原始出處同版本。來源摘錄、你自己寫嘅內容同 agent 生成嘅分析會分開標示；準備採用時再核實關鍵主張。</p>
      {!artifacts.length ? <Empty title="仲未產生整理成果">可以建立主題總覽，或者加入你自己嘅 prompt、比較、brief、練習或欣賞筆記。</Empty> :
        <div className="collection-stack">{artifacts.map(artifact => <ArtifactCard key={artifact.id} artifact={artifact} snapshot={snapshot} />)}</div>}
      <ArtifactForm collectionId={collection.id} items={items} mutate={mutate} busy={busy} />
    </section>
    <RulesPanel collectionId={collection.id} snapshot={snapshot} mutate={mutate} busy={busy} />
    <section className="pilot-section" id="collection-memory">
      <div className="pilot-section-heading"><h2>記憶觀察與更正</h2><ShieldCheck size={18} aria-hidden="true" /></div>
      <p>收藏紀錄、可修正嘅觀察同你確認嘅偏好分開保存。你可以講明「只係研究」或撤回舊理解；身份同親密偏好以你主動表達為準。</p>
      {!memories.length ? <Empty title="仲未有個人理解紀錄">系統會喺有來源證據時累積觀察；未確認嘅理解會保留為觀察或未確定。</Empty> :
        <div className="collection-stack">{memories.map(memory => <MemoryEditor key={memory.id} memory={memory} snapshot={snapshot} mutate={mutate} busy={busy} />)}</div>}
    </section>
    <section className="pilot-section" id="collection-evidence">
      <div className="pilot-section-heading"><h2>實際內容與證據（{items.length}）</h2>
        <button type="button" className="pilot-button" onClick={() => downloadText(collection.name + '-sources.json', JSON.stringify({
          schemaVersion: 1, exportedAt: new Date().toISOString(), collections: [collection], items,
          memberships: snapshot.memberships.filter(m => m.collectionId === collection.id && m.active), memories, artifacts,
          rules: snapshot.rules.filter(r => r.collectionId === collection.id),
        }, null, 2), 'application/json;charset=utf-8')}>下載來源與筆記 JSON</button>
      </div>
      <p>文字、圖片、逐字稿同影片各自記錄讀取狀態。未取得嘅部分唔會當成已分析；「已儲存」亦唔代表另一個 agent 已讀返。下載 JSON 會保存現有文字、筆記同出處，媒體檔案另按實際儲存狀態處理。</p>
      {!items.length ? <Empty title="未取得收藏內容">來源同步或由你新增內容後，會喺呢度列出原帖、證據同讀取範圍。</Empty> :
        <div className="collection-stack">{items.map(item => <ItemCard key={item.id} item={item} collectionId={collection.id} snapshot={snapshot} mutate={mutate} busy={busy} />)}</div>}
    </section>
  </>;
}

function SourceStatus({ collection, snapshot, mutate, busy }: { collection: CollectionRecord; snapshot: CollectionSnapshot; mutate: Mutate; busy: boolean }) {
  const binding = collection.nativeAgentBinding;
  const verified = bindingIsVerified(collection);
  const receipts = snapshot.receipts.filter(receipt => receipt.collectionId === collection.id);
  const readbacks = receipts.filter(independentReadback);
  return <section className="pilot-section" id="collection-sources">
    <div className="pilot-section-heading"><h2>來源與執行進度</h2><Status>{sourceSyncLabel(collection)}</Status></div>
    <dl className="collection-facts">
      <div><dt>來源</dt><dd>{collection.platform} · {collection.sourceAccountId || '未記錄帳戶'}<small>原始 collection ID：{collection.providerCollectionId || '未取得'}</small></dd></div>
      <div><dt>實際接入方式</dt><dd>{collection.sync.method || '未記錄'}<small>來源觀察到 {collection.sync.observedCount} 篇；{collection.sync.complete && collection.sync.status === 'complete' ? '來源回報本次讀取完整' : '完整讀取未驗證'}</small></dd></div>
      <div><dt>最後成功來源同步</dt><dd>{displayCollectionDate(collection.sync.lastSuccessAt)}</dd></div>
      <div><dt>你要求嘅處理</dt><dd>{collection.connected ? '持續處理已開啟' : '未啟用持續處理'}</dd></div>
      <div><dt>實際 AC 原生綁定</dt><dd><Status good={verified}>{verified ? '已驗證' : binding.status === 'pending' ? '等待建立／核實' : binding.status === 'blocked' ? '需要處理' : '未驗證'}</Status>
        <small>Workspace ID：{binding.workspaceId || '未取得'}<br />Agent ID：{binding.agentId || '未取得'}<br />核實時間：{displayCollectionDate(binding.verifiedAt)}</small>
        {verified && safeSourceUrl(binding.url) && <SourceLink url={binding.url}>開啟專屬 agent</SourceLink>}
      </dd></div>
      <div><dt>Shared Brain 獨立回讀</dt><dd>{readbacks.length ? readbacks.length + ' 份獨立 reader 回條（版本見下方）' : '尚未取得另一個 agent 嘅回讀回條'}</dd></div>
    </dl>
    {(collection.sync.error || binding.error) && <p className="pilot-notice is-error">Needs Me：{collection.sync.error || binding.error}</p>}
    <div className="collection-actions">
      <button type="button" className="pilot-button pilot-button-primary" disabled={busy || (collection.connected && (binding.status === 'pending' || verified))} onClick={() => void mutate('request_agent', { collectionId: collection.id }, '已要求接通專屬 agent。原生綁定會喺取得 workspace、agent 同核實回條後顯示。')}>{verified ? (collection.connected ? '專屬 agent 已接通' : '恢復持續處理') : collection.connected && binding.status === 'pending' ? '等待專屬 agent' : '接通專屬 agent'}</button>
      {collection.connected && <button type="button" className="pilot-button" disabled={busy} onClick={() => void mutate('update_collection', { id: collection.id, patch: { connected: false } }, '已暫停呢個 collection 嘅持續處理。')}>暫停持續處理</button>}
    </div>
    <details className="collection-details"><summary>查看處理與同步回條（{receipts.length}）</summary>
      {!receipts.length ? <p>未有執行回條。</p> : <div className="collection-stack">{receipts.slice().reverse().map(receipt => <article key={receipt.id} className="collection-receipt">
        <div className="collection-tags"><Status good={independentReadback(receipt)}>{receipt.stage}</Status><Status>{receipt.status}</Status><span>來源版本 {receipt.sourceRevision}</span></div>
        <p>{displayCollectionDate(receipt.createdAt)}{receipt.itemId ? ' · Item ' + receipt.itemId : ''}</p>
        {(receipt.readerAgentId || receipt.writerAgentId) && <p>寫入 agent：{receipt.writerAgentId || '未記錄'} · 讀取 agent：{receipt.readerAgentId || '未記錄'}</p>}
        <pre>{JSON.stringify(displayReceiptEvidence(receipt.evidence), null, 2)}</pre>
      </article>)}</div>}
    </details>
  </section>;
}

function CollectionSettings({ collection, mutate, busy }: { collection: CollectionRecord; mutate: Mutate; busy: boolean }) {
  const [purposeDraft, setPurpose] = useState<string>();
  const [outcomeDraft, setOutcome] = useState<string>();
  const [privacyDraft, setPrivacy] = useState<CollectionRecord['privacyScope']>();
  const [workspacesDraft, setWorkspaces] = useState<string>();
  const [resurfaceDraft, setResurface] = useState<CollectionRecord['resurfaceMode']>();
  const purpose = purposeDraft ?? collection.purpose;
  const outcome = outcomeDraft ?? collection.outcome;
  const privacy = privacyDraft ?? collection.privacyScope;
  const workspaces = workspacesDraft ?? collection.authorizedWorkspaces.join('\n');
  const resurface = resurfaceDraft ?? collection.resurfaceMode;
  const ids = Array.from(new Set(workspaces.split(/[\n,]/).map(value => value.trim()).filter(Boolean)));
  return <section className="pilot-section" id="collection-purpose">
    <div className="pilot-section-heading"><h2>用途、互動同私隱</h2><Status>{collection.privacyScope === 'personal' ? '私人範圍' : '指定工作區'}</Status></div>
    <form className="collection-form" onSubmit={async event => {
      event.preventDefault();
      const saved = await mutate('update_collection', { id: collection.id, patch: {
        purpose: purpose.trim(), outcome: outcome.trim(), privacyScope: privacy,
        authorizedWorkspaces: privacy === 'selected' ? ids : [], resurfaceMode: resurface,
      } }, '已更新用途、私隱同重提偏好。');
      if (saved) { setPurpose(undefined); setOutcome(undefined); setPrivacy(undefined); setWorkspaces(undefined); setResurface(undefined); }
    }}>
      <label className="collection-field"><span>我點解收藏呢個主題</span><textarea rows={3} maxLength={4000} value={purpose} onChange={e => setPurpose(e.target.value)} placeholder="可以係研究、學習、創作參考，或者純粹欣賞。" /></label>
      <label className="collection-field"><span>我想得到乜</span><textarea rows={3} maxLength={4000} value={outcome} onChange={e => setOutcome(e.target.value)} placeholder="例如：準備用嗰陣有清楚比較；或陪我慢慢探索。" /></label>
      <div className="collection-form-grid">
        <label className="collection-field"><span>點樣重提收藏</span><select value={resurface} onChange={e => setResurface(e.target.value as CollectionRecord['resurfaceMode'])}>
          <option value="on_demand">有需要先搵佢</option><option value="important">有重要發現先提醒</option>
          <option value="occasional">偶爾帶返值得再睇嘅內容</option><option value="learning">配合學習，安排小練習</option>
        </select></label>
        <label className="collection-field"><span>記憶讀取範圍</span><select value={privacy} onChange={e => setPrivacy(e.target.value as CollectionRecord['privacyScope'])}>
          <option value="personal">私人 · 由我指定用途</option><option value="selected">指定獲授權工作區</option>
        </select></label>
      </div>
      {privacy === 'selected' && <label className="collection-field"><span>授權工作區 ID（每行一個）</span><textarea rows={3} value={workspaces} maxLength={4000} onChange={e => setWorkspaces(e.target.value)} required /><small>只填你已確認可以讀取呢個主題嘅工作區。實際綁定嘅 Workspace ID 可喺上方來源與進度查閱。</small></label>}
      <p>私密偏好同個人理解按呢個範圍讀取。你隨時可以更正、撤回記憶，或者只保留來源資料。</p>
      <div className="collection-actions"><button className="pilot-button pilot-button-primary" disabled={busy || (privacy === 'selected' && !ids.length)}>儲存主題設定</button><Link className="pilot-button" href="/notifications">通知與安靜時段</Link></div>
    </form>
  </section>;
}

function RulesPanel({ collectionId, snapshot, mutate, busy }: { collectionId: string; snapshot: CollectionSnapshot; mutate: Mutate; busy: boolean }) {
  const [instruction, setInstruction] = useState('');
  const [examples, setExamples] = useState('');
  const rules = snapshot.rules.filter(rule => rule.collectionId === collectionId);
  return <section className="pilot-section" id="collection-rules">
    <div className="pilot-section-heading"><h2>用例子教 agent</h2></div>
    <p>講清楚你想佢留意乜、點整理，或者哪些內容只用作研究。每次儲存都保留版本，可以還原。</p>
    <form className="collection-form" onSubmit={async event => {
      event.preventDefault();
      if (await mutate('save_rule', { collectionId, instruction: instruction.trim(), examples: examples.split('\n').map(line => line.trim()).filter(Boolean) }, '已儲存新規則版本。')) { setInstruction(''); setExamples(''); }
    }}>
      <label className="collection-field"><span>處理規則</span><textarea rows={3} value={instruction} onChange={e => setInstruction(e.target.value)} required maxLength={4000} placeholder="例如：我 save 係因為構圖，幫我記住光線同色調。" /></label>
      <label className="collection-field"><span>參考例子（可選，每行一個來源 ID、連結或說明）</span><textarea rows={2} value={examples} onChange={e => setExamples(e.target.value)} maxLength={6000} /></label>
      <button className="pilot-button" disabled={busy || !instruction.trim()}>儲存規則版本</button>
    </form>
    {rules.length > 0 && <div className="collection-stack collection-rule-history">{rules.slice().reverse().map(rule => <article key={rule.id} className="collection-rule">
      <div className="collection-tags"><Status good={rule.active}>{rule.active ? '目前使用' : '歷史版本'}</Status><span>v{rule.version} · {displayCollectionDate(rule.createdAt)}</span></div>
      <p className="collection-preserve">{rule.instruction}</p>
      {rule.examples.length > 0 && <ul>{rule.examples.map((example, index) => <li key={index}>{example}</li>)}</ul>}
      <div className="collection-actions"><button type="button" className="pilot-button" disabled={busy} onClick={() => { setInstruction(rule.instruction); setExamples(rule.examples.join('\n')); }}>載入作修改</button>
        {!rule.active && <button type="button" className="pilot-button" disabled={busy} onClick={() => void mutate('restore_rule', { id: rule.id }, '已還原規則，保留版本歷史。')}>還原呢個版本</button>}</div>
    </article>)}</div>}
  </section>;
}

function MemoryEditor({ memory, snapshot, mutate, busy }: { memory: CollectionMemory; snapshot: CollectionSnapshot; mutate: Mutate; busy: boolean }) {
  const [text, setText] = useState(memory.text);
  const [status, setStatus] = useState(memory.status);
  const [editing, setEditing] = useState(false);
  const labels: Record<CollectionMemory['status'], string> = { observed: '觀察 · 未經你確認', confirmed: '你已確認', uncertain: '未確定', retracted: '已撤回' };
  return <article className="collection-memory">
    <div className="collection-tags"><Status good={memory.status === 'confirmed' && !memory.stale}>{memory.stale ? '關聯來源或範圍已改變 · 待重建' : labels[memory.status]}</Status><span>版本 {memory.revision}</span></div>
    <p className="collection-preserve">{memory.text}</p>
    <p className="collection-small">來源：{sourceNames(snapshot, memory.sourceIds, memory.collectionId) || '未有來源紀錄'} · {displayCollectionDate(memory.updatedAt)}</p>
    <EvidenceSourceList snapshot={snapshot} sourceIds={memory.sourceIds} collectionId={memory.collectionId} />
    {editing ? <form className="collection-form" onSubmit={async event => {
      event.preventDefault();
      if (await mutate('correct_memory', { id: memory.id, text: text.trim(), status }, '已更正共同記憶。其他 agents 是否讀取新版本，請查看同步與回讀回條。')) setEditing(false);
    }}>
      <label className="collection-field"><span>更正內容</span><textarea value={text} onChange={e => setText(e.target.value)} rows={3} maxLength={6000} required /></label>
      <label className="collection-field"><span>你點定義呢個理解</span><select value={status} onChange={e => setStatus(e.target.value as CollectionMemory['status'])}>
        <option value="observed">保留為觀察</option><option value="confirmed">我確認正確</option><option value="uncertain">暫時未確定</option><option value="retracted">撤回，唔再用呢個理解</option>
      </select></label>
      <div className="collection-actions"><button className="pilot-button pilot-button-primary" disabled={busy || !text.trim()}>儲存更正</button><button type="button" className="pilot-button" disabled={busy} onClick={() => setEditing(false)}>取消</button></div>
    </form> : <button type="button" className="pilot-button" onClick={() => { setText(memory.text); setStatus(memory.status); setEditing(true); }}>更正呢個理解</button>}
  </article>;
}

function EvidenceSourceList({ snapshot, sourceIds, collectionId }: { snapshot: CollectionSnapshot; sourceIds: string[]; collectionId: string }) {
  if (!sourceIds.length) return null;
  return <details className="collection-details"><summary>查看原始出處（{sourceIds.length}）</summary><ul>{sourceIds.map(id => {
    const original = snapshot.items.find(candidate => candidate.id === id);
    const item = original ? scopeCollectionText(original, collectionId) : undefined;
    return <li key={id}><SourceLink url={item?.sourceUrl}>{item?.title || id}</SourceLink>{!item && ' · 來源未載入'}</li>;
  })}</ul></details>;
}

function downloadText(filename: string, content: string, type = 'text/markdown;charset=utf-8') {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '-').slice(0, 150);
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function ArtifactCard({ artifact, snapshot }: { artifact: CollectionArtifact; snapshot: CollectionSnapshot }) {
  const provenance = { source: '來源原文', extracted: '來源抽取', generated: '生成分析', owner: '你提供嘅內容' };
  return <article className="collection-artifact">
    <div className="collection-tags"><Status>{artifact.kind}</Status><Status>{provenance[artifact.provenance]}</Status><Status good={artifact.status === 'verified' && !artifact.stale}>{artifact.stale ? '相關理解已改變 · 待更新' : artifact.status === 'verified' ? '已核實' : '草稿 · 未核實'}</Status></div>
    <h3>{artifact.title}</h3><p className="collection-preserve">{artifact.body}</p>
    <EvidenceSourceList snapshot={snapshot} sourceIds={artifact.sourceIds} collectionId={artifact.collectionId} />
    <p className="collection-small">版本 {artifact.revision} · {displayCollectionDate(artifact.createdAt)}</p>
    <div className="collection-actions"><AudioReview text={artifact.title + '\n' + artifact.body} />
      <button type="button" className="pilot-button" onClick={() => downloadText(artifact.title + '.md',
        '# ' + artifact.title + '\n\n' + artifact.body + '\n\n## 出處\n\n' + artifact.sourceIds.map(id => {
          const original = snapshot.items.find(candidate => candidate.id === id);
          const item = original ? scopeCollectionText(original, artifact.collectionId) : undefined;
          return '- ' + (item?.title || id) + (safeSourceUrl(item?.sourceUrl) ? ': ' + item?.sourceUrl : '');
        }).join('\n') + '\n\n狀態：' + artifact.status + ' / ' + artifact.provenance + ' / v' + artifact.revision + '\n')}>下載 Markdown</button>
    </div>
  </article>;
}

function ArtifactForm({ collectionId, items, mutate, busy }: { collectionId: string; items: CollectionItem[]; mutate: Mutate; busy: boolean }) {
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [kind, setKind] = useState('note');
  const [provenance, setProvenance] = useState<'owner' | 'source'>('owner');
  const [sourceIds, setSourceIds] = useState<string[]>([]);
  return <details className="collection-details"><summary>加入一份可重用成果</summary>
    <form className="collection-form" onSubmit={async event => {
      event.preventDefault();
      if (await mutate('create_artifact', { collectionId, kind: kind.trim(), title: title.trim(), body: body.trim(), sourceIds, provenance }, '已加入成果，保留你選定嘅出處。')) {
        setTitle(''); setBody(''); setSourceIds([]);
      }
    }}>
      <div className="collection-form-grid">
        <label className="collection-field"><span>成果名稱</span><input value={title} onChange={e => setTitle(e.target.value)} required maxLength={300} /></label>
        <label className="collection-field"><span>成果類型（可以自訂）</span><input value={kind} onChange={e => setKind(e.target.value)} required maxLength={80} list="collection-artifact-kinds" /><datalist id="collection-artifact-kinds"><option value="prompt" /><option value="brief" /><option value="comparison" /><option value="learning" /><option value="inspiration" /><option value="note" /></datalist></label>
      </div>
      <label className="collection-field"><span>內容</span><textarea rows={6} value={body} onChange={e => setBody(e.target.value)} required maxLength={50000} /></label>
      <label className="collection-field"><span>呢份內容嘅來源</span><select value={provenance} onChange={e => setProvenance(e.target.value as 'owner' | 'source')}><option value="owner">我自己寫或提供</option><option value="source">所選來源嘅原文摘錄</option></select></label>
      {items.length > 0 && <fieldset className="collection-source-picker"><legend>關聯原始收藏</legend>{items.map(item => <label key={item.id}><input type="checkbox" checked={sourceIds.includes(item.id)} onChange={e => setSourceIds(previous => e.target.checked ? [...previous, item.id] : previous.filter(id => id !== item.id))} /><span>{item.title || item.id}</span></label>)}</fieldset>}
      <button className="pilot-button" disabled={busy || !title.trim() || !body.trim() || !kind.trim() || (provenance === 'source' && !sourceIds.length)}>儲存成果</button>
    </form>
  </details>;
}

function ItemCard({ item, collectionId, snapshot, mutate, busy }: { item: CollectionItem; collectionId: string; snapshot: CollectionSnapshot; mutate: Mutate; busy: boolean }) {
  const feedback = snapshot.feedback.filter(entry => entry.itemId === item.id && entry.collectionId === collectionId).at(-1)?.value;
  const feedbackLabels = { useful: '有用', later: '之後先', never: '唔使再提' };
  const receipts = snapshot.receipts.filter(receipt => receipt.collectionId === collectionId && receipt.itemId === item.id);
  return <article className="collection-item">
    <div className="collection-tags"><Status>{item.platform}</Status><span>{displayCollectionDate(item.capturedAt)}</span></div>
    <h3><SourceLink url={item.sourceUrl}>{item.title || item.id}</SourceLink></h3>
    {item.author && <p className="collection-small">作者：{item.author}</p>}
    <p className="collection-preserve">{item.text || '未取得正文。'}</p>
    <p className="collection-small">{coverageLabel(item)}</p>
    <div className="collection-coverage" aria-label="媒體讀取狀態">
      {([['text', '文字'], ['images', '圖片'], ['transcript', '逐字稿'], ['video', '影片']] as const).map(([key, label]) => <Status key={key} good={item.coverage[key]}>{label}：{item.coverage[key] ? '已取得' : '未取得'}</Status>)}
    </div>
    <details className="collection-details"><summary>查看證據片段（{item.evidence.length}）同處理狀態</summary>
      {!item.evidence.length && <p>未取得可引用證據；保留來源紀錄。</p>}
      {item.evidence.map(evidence => <blockquote key={evidence.id}><p className="collection-preserve">{evidence.text}</p><cite>{evidenceKindLabel(evidence.kind)}{evidence.slide !== undefined ? ' · 第 ' + evidence.slide + ' 張' : ''}{evidence.startSeconds !== undefined ? ' · ' + evidence.startSeconds + ' 秒' : ''}{evidence.endSeconds !== undefined ? ' 至 ' + evidence.endSeconds + ' 秒' : ''}{safeSourceUrl(evidence.sourceUrl) && <> · <SourceLink url={evidence.sourceUrl}>來源</SourceLink></>}</cite></blockquote>)}
      {receipts.length ? <ul>{receipts.map(receipt => <li key={receipt.id}>{receipt.stage} · {receipt.status} · 來源版本 {receipt.sourceRevision}</li>)}</ul> : <p>未有分析、索引或共用回讀回條。</p>}
    </details>
    <div className="collection-actions" aria-label="重提回饋">{(['useful', 'later', 'never'] as const).map(value => <button type="button" className="pilot-button" key={value} aria-pressed={feedback === value} disabled={busy} onClick={() => void mutate('feedback', { itemId: item.id, collectionId, value }, '已記住你對呢篇收藏嘅重提偏好。')}>{feedbackLabels[value]}</button>)}</div>
  </article>;
}

function ImportDialog({ mutate, busy }: { mutate: Mutate; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [error, setError] = useState('');
  const [reading, setReading] = useState(false);
  return <Dialog.Root open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
    <Dialog.Trigger asChild><button type="button" className="pilot-button"><UploadSimple size={16} aria-hidden="true" />匯入 collection JSON</button></Dialog.Trigger>
    <Dialog.Portal><Dialog.Overlay className="pilot-overlay" /><Dialog.Content className="pilot-dialog collection-dialog">
      <div className="pilot-dialog-heading"><Dialog.Title>匯入你提供嘅 collections</Dialog.Title><Dialog.Close className="pilot-icon-button" disabled={busy} aria-label="關閉匯入"><X size={20} aria-hidden="true" /></Dialog.Close></div>
      <Dialog.Description>由檔案或文字匯入你自己取得嘅收藏，保留原始分類同出處。呢個入口唔會登入或枚舉 Instagram；匯入成功亦唔代表所有 collections 已讀齊。</Dialog.Description>
      <form className="collection-form" onSubmit={async event => {
        event.preventDefault();
        if (preview) {
          if (await mutate('import_snapshot', { data: preview.data }, '已匯入你提供嘅資料；來源完整度同原生 agent 綁定會分開驗證。')) { setOpen(false); setText(''); setPreview(null); }
        } else {
          try { setPreview(previewOwnerImport(text)); setError(''); } catch (cause) { setError(errorMessage(cause)); }
        }
      }}>
        <label className="collection-field"><span>選擇 JSON 檔案（最多 4 MB）</span><input type="file" accept=".json,application/json" disabled={busy || reading} onChange={async event => {
          const file = event.target.files?.[0]; if (!file) return;
          setPreview(null); setError('');
          if (file.size > MAX_IMPORT_BYTES) { setError('JSON 超過 4 MB，請分批匯入。'); return; }
          setReading(true);
          try { setText(await file.text()); } catch { setError('未能讀取檔案，請貼上 JSON。'); } finally { setReading(false); }
        }} /></label>
        <label className="collection-field"><span>或者貼上 JSON</span><textarea rows={10} spellCheck={false} value={text} onChange={event => { setText(event.target.value); setPreview(null); setError(''); }} required disabled={busy} /></label>
        <details className="collection-details"><summary>需要嘅格式</summary><p>最外層需要 schemaVersion: 1，以及 collections、items、memberships。每篇 item 要有 evidence 陣列，清楚標明實際取得嘅 caption、ocr、transcript 或 owner_note；未取得嘅內容留空。</p><pre>{JSON.stringify({ schemaVersion: 1, collections: [], items: [], memberships: [] }, null, 2)}</pre><p>collection 名稱、原始來源 ID、帳戶同接入方法要隨資料提供。伺服器會再次驗證完整格式。</p></details>
        {preview && <div className="pilot-notice" role="status"><strong>待匯入：{preview.collectionCount} 個 collections、{preview.itemCount} 篇內容、{preview.membershipCount} 個分類關係</strong><p>{preview.names.join('、') || '冇新 collection'}</p>{preview.itemsWithoutEvidence > 0 && <p>{preview.itemsWithoutEvidence} 篇未有證據片段，會保留內容未完整狀態。</p>}</div>}
        {error && <p className="pilot-notice is-error" role="alert">{error}</p>}
        <button className="pilot-button pilot-button-primary" disabled={busy || reading || !text.trim()}>{busy ? '匯入中…' : preview ? '確認匯入以上資料' : '預覽匯入內容'}</button>
      </form>
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}

function CaptureDialog({ snapshot, collectionId, mutate, busy }: { snapshot: CollectionSnapshot; collectionId?: string; mutate: Mutate; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState(collectionId || snapshot.collections[0]?.id || '');
  const [platform, setPlatform] = useState('web');
  const [title, setTitle] = useState('');
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [note, setNote] = useState('');
  const [slide, setSlide] = useState('');
  const [startSeconds, setStartSeconds] = useState('');
  const [endSeconds, setEndSeconds] = useState('');
  const [error, setError] = useState('');
  return <Dialog.Root open={open} onOpenChange={value => { if (!busy) { setOpen(value); if (value && collectionId) setTarget(collectionId); } }}>
    <Dialog.Trigger asChild><button type="button" className="pilot-button pilot-button-primary"><Plus size={16} aria-hidden="true" />加入網頁／筆記</button></Dialog.Trigger>
    <Dialog.Portal><Dialog.Overlay className="pilot-overlay" /><Dialog.Content className="pilot-dialog collection-dialog">
      <div className="pilot-dialog-heading"><Dialog.Title>將內容加入主題</Dialog.Title><Dialog.Close className="pilot-icon-button" disabled={busy} aria-label="關閉新增內容"><X size={20} aria-hidden="true" /></Dialog.Close></div>
      <Dialog.Description>由你指定 collection，同時保留連結、實際文字同收藏原因。呢度記錄你提供嘅內容；連結本身唔會證明圖片或影片已讀取。</Dialog.Description>
      <form className="collection-form" onSubmit={async (event: FormEvent) => {
        event.preventDefault(); setError('');
        if (platform === 'web' && !safeSourceUrl(url)) { setError('請提供有效嘅 http 或 https 網頁連結。'); return; }
        if (!text.trim() && !note.trim() && platform === 'note') { setError('請寫低筆記內容或收藏原因。'); return; }
        if (endSeconds && (!startSeconds || Number(endSeconds) < Number(startSeconds))) { setError('請填寫開始秒數，而且結束時間要喺開始時間之後。'); return; }
        if (await mutate('capture_item', { collectionId: target, platform, title: title.trim(), url: platform === 'web' ? url.trim() : '', text: text.trim(), note: note.trim(),
          ...(slide ? { slide: Number(slide) } : {}), ...(startSeconds ? { startSeconds: Number(startSeconds) } : {}), ...(endSeconds ? { endSeconds: Number(endSeconds) } : {}),
        }, '已記錄你提供嘅內容同收藏原因。')) {
          setOpen(false); setTitle(''); setUrl(''); setText(''); setNote(''); setSlide(''); setStartSeconds(''); setEndSeconds('');
        }
      }}>
        <div className="collection-form-grid">
          <label className="collection-field"><span>放入邊個 collection</span><select value={target} onChange={e => setTarget(e.target.value)} required>{snapshot.collections.map(collection => <option key={collection.id} value={collection.id}>{collection.name}</option>)}</select></label>
          <label className="collection-field"><span>內容類型</span><select value={platform} onChange={e => setPlatform(e.target.value)}><option value="web">網頁／來源連結</option><option value="note">我自己嘅筆記</option></select></label>
        </div>
        <label className="collection-field"><span>標題</span><input value={title} onChange={e => setTitle(e.target.value)} maxLength={300} required /></label>
        {platform === 'web' && <label className="collection-field"><span>原始連結</span><input type="url" value={url} onChange={e => setUrl(e.target.value)} required maxLength={4096} placeholder="https://" /></label>}
        <label className="collection-field"><span>{platform === 'note' ? '筆記內容' : '你實際取得嘅來源文字（可選）'}</span><textarea rows={4} value={text} onChange={e => setText(e.target.value)} maxLength={50000} /></label>
        <label className="collection-field"><span>我點解 save · 在意邊個片段（可選）</span><textarea rows={3} value={note} onChange={e => setNote(e.target.value)} maxLength={6000} /></label>
        <details className="collection-details"><summary>標記來源位置（圖片／影片，可選）</summary>
          <div className="collection-form-grid">
            <label className="collection-field"><span>第幾張圖</span><input type="number" min="1" max="1000" step="1" value={slide} onChange={e => setSlide(e.target.value)} /></label>
            <label className="collection-field"><span>影片開始秒數</span><input type="number" min="0" max="86400" step="0.1" value={startSeconds} onChange={e => setStartSeconds(e.target.value)} /></label>
            <label className="collection-field"><span>影片結束秒數</span><input type="number" min="0" max="86400" step="0.1" value={endSeconds} onChange={e => setEndSeconds(e.target.value)} /></label>
          </div>
          <p className="collection-small">呢啲係你指出嘅位置；媒體是否已讀取會另外記錄。</p>
        </details>
        <VoiceNoteButton onText={value => setNote(previous => previous ? previous + '\n' + value : value)} />
        {error && <p className="pilot-notice is-error" role="alert">{error}</p>}
        <button className="pilot-button pilot-button-primary" disabled={busy || !target || !title.trim()}>{busy ? '儲存中…' : '加入呢個 collection'}</button>
      </form>
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}

type RecognitionEvent = { results: ArrayLike<ArrayLike<{ transcript: string }>> };
type BrowserRecognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((event: RecognitionEvent) => void) | null;
  onerror: (() => void) | null; onend: (() => void) | null;
  start: () => void; stop: () => void; abort: () => void;
};
type SpeechWindow = Window & { SpeechRecognition?: new () => BrowserRecognition; webkitSpeechRecognition?: new () => BrowserRecognition };

function VoiceNoteButton({ onText }: { onText: (text: string) => void }) {
  const [listening, setListening] = useState(false);
  const [message, setMessage] = useState('');
  const recognition = useRef<BrowserRecognition | null>(null);
  useEffect(() => () => { if (recognition.current) { recognition.current.onend = null; recognition.current.onerror = null; recognition.current.onresult = null; recognition.current.abort(); } }, []);
  function start() {
    if (recognition.current && listening) { recognition.current.stop(); return; }
    const browser = window as SpeechWindow;
    const Constructor = browser.SpeechRecognition || browser.webkitSpeechRecognition;
    if (!Constructor) { setMessage('呢個瀏覽器未提供語音轉文字；可以直接打字或用鍵盤嘅語音輸入。'); return; }
    const engine = new Constructor();
    engine.lang = 'zh-HK'; engine.continuous = false; engine.interimResults = false;
    engine.onresult = event => {
      const text = Array.from(event.results).map(result => result[0]?.transcript || '').join(' ').trim();
      if (text) { onText(text); setMessage('語音已轉成草稿文字，儲存前可以再修改。'); }
    };
    engine.onerror = () => { setListening(false); setMessage('未能使用語音，請檢查瀏覽器權限或改用文字。'); };
    engine.onend = () => setListening(false);
    recognition.current = engine;
    try { engine.start(); setListening(true); setMessage('由瀏覽器轉錄緊；按停止可以結束。'); }
    catch { setListening(false); setMessage('未能啟動語音，請改用文字。'); }
  }
  return <div className="collection-voice"><button type="button" className="pilot-button" onClick={start}><Microphone size={16} aria-hidden="true" />{listening ? '停止語音' : '用瀏覽器語音輸入原因'}</button><small>需要瀏覽器支援同麥克風權限。</small>{message && <p role="status">{message}</p>}</div>;
}

function AudioReview({ text }: { text: string }) {
  const [playing, setPlaying] = useState(false);
  const [message, setMessage] = useState('');
  const owned = useRef(false);
  useEffect(() => () => { if (owned.current && 'speechSynthesis' in window) window.speechSynthesis.cancel(); }, []);
  function play() {
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') { setMessage('瀏覽器未提供朗讀；文字回顧仍然可以使用。'); return; }
    if (playing) { window.speechSynthesis.cancel(); owned.current = false; setPlaying(false); return; }
    const speech = new SpeechSynthesisUtterance(text);
    speech.lang = 'zh-HK';
    speech.onend = () => { owned.current = false; setPlaying(false); };
    speech.onerror = () => { owned.current = false; setPlaying(false); setMessage('朗讀未能完成，可以直接睇文字回顧。'); };
    window.speechSynthesis.cancel(); window.speechSynthesis.speak(speech);
    owned.current = true; setPlaying(true); setMessage('');
  }
  return <span className="collection-audio"><button type="button" className="pilot-button" onClick={play}><SpeakerHigh size={16} aria-hidden="true" />{playing ? '停止朗讀' : '聽呢份回顧'}</button>{message && <small role="status">{message}</small>}</span>;
}

function CreateCollectionDialog({ mutate, busy }: { mutate: Mutate; busy: boolean }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [platform, setPlatform] = useState('note');
  const [purpose, setPurpose] = useState('');
  return <Dialog.Root open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
    <Dialog.Trigger asChild><button type="button" className="pilot-button"><FolderSimple size={16} aria-hidden="true" />建立主題</button></Dialog.Trigger>
    <Dialog.Portal><Dialog.Overlay className="pilot-overlay" /><Dialog.Content className="pilot-dialog collection-dialog">
      <div className="pilot-dialog-heading"><Dialog.Title>建立你自己嘅主題空間</Dialog.Title><Dialog.Close className="pilot-icon-button" disabled={busy} aria-label="關閉建立主題"><X size={20} aria-hidden="true" /></Dialog.Close></div>
      <Dialog.Description>任何 topic 都可以有獨立用途同 agent。呢度會建立 Bookmark Pilot 主題；Instagram 原始 folder 同同步狀態會由實際來源資料核實。</Dialog.Description>
      <form className="collection-form" onSubmit={async event => {
        event.preventDefault();
        if (await mutate('create_collection', { name: name.trim(), platform, purpose: purpose.trim() }, '已建立主題。可以加入內容，再要求接通專屬 agent。')) {
          setOpen(false); setName(''); setPurpose('');
        }
      }}>
        <label className="collection-field"><span>主題名稱</span><input required value={name} onChange={e => setName(e.target.value)} maxLength={160} /></label>
        <label className="collection-field"><span>主要來源</span><select value={platform} onChange={e => setPlatform(e.target.value)}>
          <option value="note">我自己嘅筆記</option><option value="web">網頁</option><option value="instagram">Instagram（來源待接入）</option><option value="x">X（來源待接入）</option><option value="threads">Threads（來源待接入）</option><option value="screenshot">截圖（內容待提供）</option>
        </select></label>
        <label className="collection-field"><span>用途（可以之後再寫）</span><textarea rows={3} value={purpose} onChange={e => setPurpose(e.target.value)} maxLength={4000} /></label>
        <button className="pilot-button pilot-button-primary" disabled={busy || !name.trim()}>建立呢個主題</button>
      </form>
    </Dialog.Content></Dialog.Portal>
  </Dialog.Root>;
}

function OfflinePanel({ snapshot, collectionId, entries, offline, busy, error, onSave, onRemove }: {
  snapshot: CollectionSnapshot; collectionId?: string; entries: CollectionOfflineSummary[];
  offline: boolean; busy: boolean; error: string; onSave: (id: string) => Promise<void>; onRemove: (id: string) => Promise<void>;
}) {
  const [selection, setSelection] = useState(collectionId || '');
  const target = collectionId || selection;
  return <details className="pilot-section collection-offline-panel" open={offline || undefined}>
    <summary>呢個瀏覽器嘅離線文字（{entries.length} 個主題）</summary>
    <p>明確揀選要保存嘅主題。每個主題最多 {COLLECTION_OFFLINE_LIMITS.itemsPerCollection} 篇、1 MB；最多 12 個主題、合共 8 MB。只保存已取得嘅文字同證據，唔會下載圖片或影片檔案。</p>
    <p>連線成功後，已選主題會用新版本完整替換；已撤回記憶、過時成果同移除嘅收藏會從副本移走。另一部裝置需要自己選擇保存。</p>
    {!offline && snapshot.collections.length > 0 && <div className="collection-inline-form">
      <label className="collection-field"><span>選擇離線保存嘅主題</span><select value={target} onChange={e => setSelection(e.target.value)} disabled={!!collectionId || busy}>
        <option value="">選擇一個 collection</option>{snapshot.collections.map(collection => <option key={collection.id} value={collection.id}>{collection.name}</option>)}
      </select></label>
      <button type="button" className="pilot-button" disabled={busy || !target} onClick={() => void onSave(target)}>{entries.some(entry => entry.collectionId === target) ? '更新離線文字副本' : '保存離線文字與證據'}</button>
    </div>}
    {error && <p className="pilot-notice is-error" role="alert">{error}</p>}
    {!entries.length && <p>未有任何 collection 文字存入呢個瀏覽器。</p>}
    <div className="collection-stack">{entries.map(entry => <article key={entry.collectionId} className="collection-offline-entry">
      <div><h3>{entry.name}</h3><p>{entry.itemCount} 篇 · 約 {(entry.bytes / 1024).toFixed(1)} KB · 來源版本 {entry.sourceRevision}<br />{displayCollectionDate(entry.cachedAt)}</p>
        {(entry.omittedItems > 0 || entry.textTruncated) && <p>{entry.omittedItems ? entry.omittedItems + ' 篇未保存。' : ''}{entry.textTruncated ? '部分長文字只保存節錄。' : ''}</p>}</div>
      <button type="button" className="pilot-button" disabled={busy} onClick={() => void onRemove(entry.collectionId)} aria-label={'清除 ' + entry.name + ' 嘅離線副本'}>清除本機副本</button>
    </article>)}</div>
  </details>;
}
