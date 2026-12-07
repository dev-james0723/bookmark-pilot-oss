import { safeNext } from '../../lib/security';
import { resolveAuthMode } from '../../lib/identity/installation';
import { LocalSignInButton } from './local-signin-button';

export const dynamic = 'force-dynamic';

export default async function SignIn({ searchParams }: { searchParams?: Promise<{ next?: string }> } = {}) {
  const params = await searchParams;
  const intended = safeNext(params?.next || '/library');
  const authMode = resolveAuthMode();
  const xConfigured = Boolean(process.env.X_CLIENT_ID && process.env.X_CLIENT_SECRET);
  const requiresPassphrase = Boolean(process.env.BOOKMARK_PILOT_LOCAL_PASSPHRASE?.trim());

  if (authMode === 'local') {
    return (
      <main className="pilot-signin" aria-labelledby="pilot-signin-heading">
        <section className="pilot-signin-card">
          <div className="pilot-brand">
            <img src="/brand/bookmark-pilot-mark.png" width={26} height={26} alt="" />
            <span>Bookmark Pilot</span>
          </div>
          <h1 id="pilot-signin-heading">Local-First Personal Library</h1>
          <p>
            Running in standalone localhost mode. No social account or paid AI key is required to manage bookmarks,
            collections, Obsidian sync, and offline archives.
          </p>
          <LocalSignInButton nextPath={intended} requiresPassphrase={requiresPassphrase} />
          {xConfigured && (
            <a className="pilot-button" href={'/api/x/connect?next=' + encodeURIComponent(intended)}>
              Or connect X account (BYO OAuth)
            </a>
          )}
          <p className="pilot-help">
            Data stays local. Shared Brain publication is off (source_only) until you explicitly enable it.
          </p>
        </section>
      </main>
    );
  }

  return (
    <main className="pilot-signin" aria-labelledby="pilot-signin-heading">
      <section className="pilot-signin-card">
        <div className="pilot-brand">
          <img src="/brand/bookmark-pilot-mark.png" width={26} height={26} alt="" />
          <span>Bookmark Pilot</span>
        </div>
        <h1 id="pilot-signin-heading">連接已授權的 X 帳戶</h1>
        <p>你的收藏、研究內容與 Agent X 對話只對已授權的收藏庫擁有者開放。</p>
        <a className="pilot-button pilot-button-primary" href={'/api/x/connect?next=' + encodeURIComponent(intended)}>
          使用 X 帳戶登入
        </a>
        <p className="pilot-help">不會自動發帖或匯入收藏；登入僅用於驗證存取權限。</p>
      </section>
    </main>
  );
}
