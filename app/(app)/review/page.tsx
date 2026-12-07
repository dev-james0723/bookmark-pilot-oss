import {
  listActions,
  listDecisions,
  listFocusSignals,
  listLatestBrief,
  listStoredBookmarks,
  listWatchedSources,
  getVideoQueueStats,
} from '../../../lib/store';
import { VideoQueuePanel } from './video-queue-panel';
import {
  buildDailyBrief,
  groupClusters,
  selectResurfacing,
  type IntelligenceBookmark,
} from '../../../lib/intelligence';

export const dynamic = 'force-dynamic';

function timeline(items: IntelligenceBookmark[]) {
  const groups = new Map<string, number>();
  for (const item of items) {
    const date = new Date(item.first_seen_at);
    if (Number.isNaN(date.getTime())) continue;
    const key = date.toISOString().slice(0, 7);
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  return [...groups.entries()].sort(([a],[b]) => b.localeCompare(a)).slice(0, 6);
}

export default async function Review() {
  const [raw, focus, weekly, actions, decisions, watched, videoStats] = await Promise.all([
    listStoredBookmarks(1000),
    listFocusSignals(),
    listLatestBrief('weekly'),
    listActions(),
    listDecisions(),
    listWatchedSources(),
    getVideoQueueStats(),
  ]);
  const items = raw as IntelligenceBookmark[];
  const brief = buildDailyBrief(items, focus, new Date());
  const clusters = groupClusters(items).slice(0, 8);
  const resurfacing = selectResurfacing(items, new Date(), 6);

  return <section className="pilot-page review-page">
    <header className="page-header"><div>

      <h1>研究回顧</h1>
      <p>將收藏變成 cluster、gap、action 同 decision，而唔係一個永遠增長嘅 inbox。</p>
    </div></header>

    <div className="review-grid">
      <VideoQueuePanel initial={videoStats} />
      <article className="review-card"><h2>你而家缺乏乜</h2>
        {brief.gaps.length ? brief.gaps.map(g => <div className="review-row" key={g.kind+g.label}>
          <b>{g.label}</b><span>{g.count} saved · focus {Math.round(g.weight*100)}%</span>
        </div>) : <p className="muted">目前 focus areas 都有一定覆蓋。</p>}
      </article>

      <article className="review-card"><h2>值得重新睇</h2>
        {resurfacing.map(item => <a className="review-row" key={item.id} href={item.source_url} target="_blank">
          <b>{item.primary_tag || 'Saved post'}</b><span>{item.suggested_action || 'Review'}</span>
        </a>)}
        {!resurfacing.length && <p className="muted">暫時冇到期嘅 resurfacing item。</p>}
      </article>

      <article className="review-card span-two"><h2>重複研究主題</h2>
        <div className="cluster-grid">{clusters.map(c => <div key={c.key}><strong>{c.count}</strong><span>{c.key.split('::')[1]}</span><small>{c.key.split('::')[0]}</small></div>)}</div>
      </article>

      <article className="review-card"><h2>收藏節奏</h2>
        {timeline(items).map(([month,count]) => <div className="review-row" key={month}><b>{month}</b><span>{count} saves</span></div>)}
      </article>

      <article className="review-card"><h2>你已經決定過</h2>
        {decisions.slice(0,6).map((row: { id: string; subject?: string; decision?: string; reason?: string }) => <div className="review-row stacked" key={row.id}><b>{row.subject}</b><span>{row.decision}</span><small>{row.reason}</small></div>)}
        {!decisions.length && <p className="muted">Library 入面嘅 Remember decision 會出現喺呢度。</p>}
      </article>

      <article className="review-card"><h2>由收藏變成工作</h2>
        {actions.filter((x: { status: string })=>x.status==='open').slice(0,8).map((row: { id: string; action_type?: string; target_project?: string }) => <div className="review-row" key={row.id}><b>{row.action_type}</b><span>{row.target_project || 'No project'}</span></div>)}
        {!actions.filter((x: { status: string })=>x.status==='open').length && <p className="muted">撳 Library 嘅 Use this 建立 action。</p>}
      </article>

      <article className="review-card"><h2>主動追蹤</h2>
        {watched.slice(0,8).map((row: { id: string; label?: string; source_type?: string }) => <div className="review-row" key={row.id}><b>{row.label}</b><span>{row.source_type}</span></div>)}
        {!watched.length && <p className="muted">你可以喺 bookmark 卡片直接 Watch 作者。</p>}
      </article>

      <article className="review-card span-two"><h2>本週總結</h2>
        <p>{weekly?.rendered_text || '第一次 Sunday 5 AM sync 後會產生 durable weekly review。'}</p>
      </article>
    </div>
  </section>;
}
