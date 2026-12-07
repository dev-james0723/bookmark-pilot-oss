import Link from 'next/link';
export default function NotFound() {
  return <main className="pilot-signin"><section className="pilot-signin-card" aria-labelledby="not-found-title"><div className="pilot-brand">Bookmark Pilot</div><h1 id="not-found-title">找不到這個頁面</h1><p>這個連結可能已變更。返回收藏庫繼續閱讀。</p><Link className="pilot-button pilot-button-primary" href="/library">返回收藏庫</Link><Link className="pilot-button" href="/offline">離線收藏</Link></section></main>;
}
