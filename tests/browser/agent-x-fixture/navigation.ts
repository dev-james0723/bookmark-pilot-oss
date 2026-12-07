import { useSyncExternalStore } from 'react';

// Match the public router hooks used by the production shell in this local-only fixture.
const subscribe = (notify: () => void) => {
  window.addEventListener('popstate', notify);
  return () => window.removeEventListener('popstate', notify);
};
const pathname = () => window.location.pathname;
const search = () => window.location.search;
export function usePathname() { return useSyncExternalStore(subscribe, pathname, () => '/library'); }
export function useSearchParams() { return new URLSearchParams(useSyncExternalStore(subscribe, search, () => '')); }
const router = {
  push(href: string) { window.history.pushState({}, '', href); window.dispatchEvent(new PopStateEvent('popstate')); },
  replace(href: string) { window.history.replaceState({}, '', href); window.dispatchEvent(new PopStateEvent('popstate')); },
  back() { window.history.back(); },
  refresh() { window.location.reload(); },
};
export function useRouter() { return router; }
