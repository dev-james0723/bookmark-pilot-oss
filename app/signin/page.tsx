import { safeNext } from '../../lib/security';

export const dynamic = 'force-dynamic';

export default async function SignIn({ searchParams }: { searchParams?: Promise<{ next?: string }> } = {}) {
  const params = await searchParams;
  const intended = safeNext(params?.next || '/library');

  return <main className="pilot-signin" aria-labelledby="pilot-signin-heading">
    <section className="pilot-signin-card">
      <div className="pilot-brand"><img src="/brand/bookmark-pilot-mark.png" width={26} height={26} alt="" /><span>Bookmark Pilot</span></div>
      <h1 id="pilot-signin-heading">連接已授權的 X 帳戶</h1>
      <p>你的收藏、研究內容與 Agent X 對話只對已授權的收藏庫擁有者開放。</p>
      <a className="pilot-button pilot-button-primary" href={'/api/x/connect?next=' + encodeURIComponent(intended)}>使用 X 帳戶登入</a>
      <p className="pilot-help">不會自動發帖或匯入收藏；登入僅用於驗證存取權限。</p>
    </section>
  </main>;
}
