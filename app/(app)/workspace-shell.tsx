'use client';

import Link from 'next/link';
import { Suspense, useSyncExternalStore, type ReactNode } from 'react';
import { usePathname, useSearchParams, useRouter } from 'next/navigation';
import { MotionConfig } from 'motion/react';
import * as Dialog from '@radix-ui/react-dialog';
import { Bell, BookOpen, CirclesThree, FolderSimple, GearSix, House, ClipboardText, DotsThree, X, DownloadSimple, Tray, Sparkle, Lightning, ArrowRight, CheckCircle, MagnifyingGlass } from '@phosphor-icons/react';
import { AgentXDrawer } from './agent-x/agent-x-drawer';
import { WorkspaceSessionProvider } from './workspace-session';
import { NativeSyncRunner } from './graph/native-bridge-panel';
import { AppearanceMenu } from './appearance';
import { LIBRARY_VIEWS, readLibraryView, writeLibraryView } from '../../lib/library-view';

const nav = [
  { href: '/today', label: '今日', icon: House },
  { href: '/library', label: '收藏庫', icon: BookOpen },
  { href: '/review', label: '回顧', icon: ClipboardText },
  { href: '/collections', label: '主題空間 / Instagram', icon: FolderSimple },
  { href: '/projects', label: '項目', icon: FolderSimple },
  { href: '/graph', label: 'Obsidian 關係圖', icon: CirclesThree },
] as const;
const navActive = (href: string, pathname: string) => pathname === href || (href === '/collections' && pathname.startsWith('/collections/'));
const utilityNav = [
  { href: '/settings', label: '設定', icon: GearSix },
  { href: '/offline', label: '離線收藏', icon: DownloadSimple },
  { href: '/notifications', label: '通知', icon: Bell },
] as const;
const viewIcons = { all: BookOpen, inbox: Tray, 'for-you': Sparkle, 'hot-now': Lightning, 'try-next': ArrowRight, 'needs-review': CheckCircle };

function SmartViews({ closeAfter = false }: { closeAfter?: boolean }) {
  const params = useSearchParams();
  const pathname = usePathname();
  const current = readLibraryView(params.toString());
  return <nav className="pilot-nav-group" aria-label="收藏庫智慧分類">
    {LIBRARY_VIEWS.map(view => {
      const Icon = viewIcons[view.id];
      const query = writeLibraryView(pathname === '/library' ? params.toString() : '', { view: view.id, bookmark: '', t: null });
      const link = <Link href={'/library' + (query ? '?' + query : '')} className="pilot-nav-link" aria-label={view.label} title={view.label}
        aria-current={pathname === '/library' && current.view === view.id ? 'page' : undefined}>
        <Icon size={18} aria-hidden="true" /><span>{view.label}</span>
      </Link>;
      return closeAfter ? <Dialog.Close asChild key={view.id}>{link}</Dialog.Close> : <span className="pilot-nav-item" key={view.id}>{link}</span>;
    })}
  </nav>;
}
const subscribeHydration = () => () => {};
const clientHydrated = () => true;
const serverHydrated = () => false;

export default function WorkspaceShell({ children }: { children: ReactNode }) {
  const hydrated = useSyncExternalStore(subscribeHydration, clientHydrated, serverHydrated);
  const pathname = usePathname();
  const router = useRouter();
  const library = pathname === '/library';
  const secondaryActive = [...nav.slice(3), ...utilityNav].some(item => navActive(item.href, pathname));
  const pageTitle = [...nav, ...utilityNav].find(item => navActive(item.href, pathname))?.label || '工作區';
  const search = () => {
    if (library) window.dispatchEvent(new Event('bookmark-pilot:focus-search'));
    else router.push('/library');
  };
  return <WorkspaceSessionProvider><NativeSyncRunner/><MotionConfig reducedMotion="user"><div className="pilot-workspace" data-hydrated={hydrated}>
    <a className="pilot-skip" href="#workspace-content">跳至主要內容</a>
    <header className="pilot-topbar">
      <div className="pilot-topbar-title">
        <Link href="/today" className="pilot-brand" aria-label="Bookmark Pilot 首頁" title="Bookmark Pilot 首頁">
          <img src="/brand/bookmark-pilot-mark.png" width={26} height={26} alt="" /><span>Bookmark Pilot</span>
        </Link>
        <span className="pilot-route-label">個人知識工作台 / {pageTitle}</span>
      </div>
      <div className="pilot-topbar-actions">
        <button type="button" className="pilot-search-shortcut" aria-label="搜尋收藏庫" onClick={search}><MagnifyingGlass size={15} aria-hidden="true" /><kbd>⌘ K</kbd></button>
        <AgentXDrawer /><AppearanceMenu />
        <Link className="pilot-icon-button" href="/notifications" aria-label="通知" title="通知"><Bell size={18} aria-hidden="true" /></Link>
      </div>
    </header>
    <aside className="pilot-nav" aria-label="Bookmark Pilot 導航">
      <div><p className="pilot-nav-heading">工作區</p><nav className="pilot-nav-group" aria-label="主要導航">
        {nav.map(({ href, label, icon: Icon }) => <Link key={href} href={href} className="pilot-nav-link" aria-label={label} title={label} aria-current={navActive(href, pathname) ? 'page' : undefined}>
          <Icon size={18} weight={navActive(href, pathname) ? 'fill' : 'regular'} aria-hidden="true" /><span>{label}</span>
        </Link>)}
      </nav></div>
      <div className="pilot-nav-library"><p className="pilot-nav-heading">智慧分類</p><Suspense fallback={null}><SmartViews /></Suspense></div>
      <nav className="pilot-nav-footer" aria-label="工作區設定">
        {utilityNav.slice(0,2).map(({ href, label, icon: Icon }) => <Link key={href} href={href} className="pilot-nav-link" aria-label={label} title={label} aria-current={navActive(href, pathname) ? 'page' : undefined}><Icon size={18} aria-hidden="true" /><span>{label}</span></Link>)}
      </nav>
    </aside>
    <div className="pilot-main"><main id="workspace-content" tabIndex={0} className={'pilot-content' + (library ? ' pilot-content-library' : '')}>{children}</main></div>
    <nav className="pilot-mobile-nav" aria-label="手機主要導航">
      {nav.slice(0,3).map(({ href, label, icon: Icon }) => <Link key={href} href={href} aria-current={navActive(href, pathname) ? 'page' : undefined}><Icon size={21} weight={navActive(href, pathname) ? 'fill' : 'regular'} aria-hidden="true" /><span>{label}</span></Link>)}
      <Dialog.Root key={pathname}>
        <Dialog.Trigger aria-label="更多導航" className={secondaryActive ? 'is-active' : undefined}><DotsThree size={23} aria-hidden="true" /><span>更多</span></Dialog.Trigger>
        <Dialog.Portal><Dialog.Overlay className="pilot-overlay" /><Dialog.Content className="pilot-dialog pilot-navigation-dialog">
          <div className="pilot-dialog-heading"><Dialog.Title>工作區導航</Dialog.Title><Dialog.Close className="pilot-icon-button" aria-label="關閉導航"><X size={20} aria-hidden="true" /></Dialog.Close></div>
          <Dialog.Description>所有工作區工具及收藏庫智慧分類。</Dialog.Description>
          <nav className="pilot-nav-group" aria-label="更多工作區工具">{[...nav.slice(3),...utilityNav].map(({ href,label,icon:Icon }) => <Dialog.Close asChild key={href}><Link href={href} className="pilot-nav-link" aria-current={navActive(href, pathname) ? 'page' : undefined}><Icon size={20} aria-hidden="true" /><span>{label}</span></Link></Dialog.Close>)}</nav>
          <p className="pilot-nav-heading">智慧分類</p><Suspense fallback={null}><SmartViews closeAfter /></Suspense>
        </Dialog.Content></Dialog.Portal>
      </Dialog.Root>
    </nav>
  </div></MotionConfig></WorkspaceSessionProvider>;
}
