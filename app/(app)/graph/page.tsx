import { ObsidianGraphClient } from './vault-graph-client';

export const dynamic = 'force-dynamic';
export default async function ObsidianGraphPage({searchParams}:{searchParams:Promise<{bookmark?:string}>}) {
  const query = await searchParams;
  const requestedPost = typeof query.bookmark === 'string' && /^\d{1,25}$/.test(query.bookmark) ? query.bookmark : '';
  return <section className="pilot-page graph-page">
    <header className="page-header"><div className="page-heading"><h1>Obsidian App</h1><p className="page-deck">互動分享原生 Obsidian 視窗；在同一個工作區探索筆記、Graph 及 X 收藏。</p></div>
    </header>
    <ObsidianGraphClient key={requestedPost} requestedPost={requestedPost}/>
  </section>;
}
