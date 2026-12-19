import { Suspense, lazy, useCallback, useEffect, useState } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { Loader2, Megaphone } from 'lucide-react';
import { SiteHeader } from './SiteHeader';
import { SiteFooter } from './SiteFooter';
import { useSite } from '../../context/SiteContext';

// The search dialog is only downloaded the first time it is opened.
const SearchDialog = lazy(() => import('./SearchDialog').then((m) => ({ default: m.SearchDialog })));

function PublicPageFallback() {
  return (
    <div className="public-route-loading" role="status">
      <Loader2 size={20} className="spin" aria-hidden="true" />
      <span>正在加载…</span>
    </div>
  );
}

export function PublicLayout() {
  const [searchOpen, setSearchOpen] = useState(false);
  const { settings } = useSite();
  const location = useLocation();

  const openSearch = useCallback(() => setSearchOpen(true), []);
  const closeSearch = useCallback(() => setSearchOpen(false), []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (location.hash) {
      const id = location.hash.slice(1);
      const timer = window.setTimeout(() => {
        document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 80);
      return () => window.clearTimeout(timer);
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    return undefined;
  }, [location.pathname, location.hash, location.search]);

  return (
    <div className="site-shell">
      <a href="#main-content" className="skip-link">
        跳到主要内容
      </a>
      {settings.announcement ? (
        <div className="announce-bar">
          <div className="container announce-bar__inner">
            <span className="announce-bar__tag">
              <Megaphone size={13} aria-hidden="true" />
              公告
            </span>
            <span className="announce-bar__text">{settings.announcement}</span>
          </div>
        </div>
      ) : null}
      <SiteHeader onOpenSearch={openSearch} />
      <main id="main-content" className="site-main">
        <Suspense fallback={<PublicPageFallback />}>
          <Outlet />
        </Suspense>
      </main>
      <SiteFooter onOpenSearch={openSearch} />
      {searchOpen ? (
        <Suspense fallback={null}>
          <SearchDialog open={searchOpen} onClose={closeSearch} />
        </Suspense>
      ) : null}
    </div>
  );
}
