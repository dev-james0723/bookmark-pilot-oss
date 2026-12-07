import Link from 'next/link';
import { ArrowUpRight } from '@phosphor-icons/react/dist/ssr';
import { AskXContextButton } from '../agent-x/page-context-button';
import { listStoredBookmarkPage } from '../../../lib/store';
import { summarizeWorkspace } from '../../../lib/workspace-summary';

export const dynamic = 'force-dynamic';

export default async function Projects() {
  const page = await listStoredBookmarkPage(null, 500, 'desc');
  const summary = summarizeWorkspace(page.data);
  const complete = page.next_cursor === null && page.total_count === summary.loaded;
  return <section className="pilot-page">
    <header className="page-header"><div className="page-heading"><h1>項目</h1><p className="page-deck">依收藏中已儲存的項目關聯整理，直接接續閱讀與研究。</p></div>
      <div className="projects-total"><span>{summary.projects.length}</span><small>已儲存的關聯項目</small></div>
    </header>
    <p className="pilot-notice">{complete ? `已核對 ${summary.loaded} 則收藏。` : `以下根據最新 ${summary.loaded} 則已載入收藏；全庫${page.total_count === null ? '總數尚未確認' : `共 ${page.total_count} 則`}，此頁不是完整盤點。`} 關聯來自收藏的既有分析，並非新的推論或項目完成進度。</p>
    {summary.projects.length ? <div className="project-ledger">
      <div className="project-ledger-head" aria-hidden="true"><span>#</span><span>項目與收藏</span><span>收藏</span><span /></div>
      {summary.projects.map((project, index) => <article className="project-row" key={project.name}>
        <span className="row-index">{String(index + 1).padStart(2, '0')}</span>
        <div className="project-main"><h2><Link href={'/library?project=' + encodeURIComponent(project.name)}>{project.name}</Link></h2>
          <p>{project.count} 則收藏包含此項目的已儲存關聯。</p>
          {project.name.length <= 160 && <AskXContextButton context={[{ type: 'project', id: project.name, label: project.name }]} label="詢問這個項目" />}
        </div>
        <div className="project-count"><strong>{project.count}</strong><small>則收藏</small></div>
        <Link className="row-arrow" href={'/library?project=' + encodeURIComponent(project.name)} aria-label={'查看 ' + project.name + ' 的收藏'}><ArrowUpRight size={18} aria-hidden="true" /></Link>
      </article>)}
    </div> : <section className="pilot-section"><h2>尚未有項目關聯</h2><p>收藏分析中儲存的關聯項目會出現在這裡，不會以示例數字填補。</p><Link className="pilot-button" href="/library">瀏覽收藏庫</Link></section>}
  </section>;
}
