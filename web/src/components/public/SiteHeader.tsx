import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { ArrowUpRight, Menu, Search, X } from 'lucide-react';
import { Logo } from '../ui/Logo';
import { ThemeToggle } from '../ui/ThemeToggle';
import { useLockBodyScroll, useScrolled } from '../../lib/hooks';

const NAV_ITEMS = [
  { to: '/', label: '首页', end: true },
  { to: '/apps', label: '全部软件', end: false },
  { to: '/updates', label: '更新日志', end: false },
];

export function SiteHeader({ onOpenSearch }: { onOpenSearch: () => void }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const scrolled = useScrolled(14);
  const location = useLocation();

  useLockBodyScroll(mobileOpen);

  useEffect(() => {
    setMobileOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!mobileOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMobileOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mobileOpen]);

  const openSearchFromMobile = () => {
    setMobileOpen(false);
    onOpenSearch();
  };

  return (
    <>
      <header className={`site-header${scrolled ? ' is-scrolled' : ''}`}>
        <div className="container site-header__inner">
          <Logo />
          <nav className="site-nav" aria-label="主导航">
            {NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => `site-nav__link${isActive ? ' is-active' : ''}`}
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <div className="site-header__actions">
            <button type="button" className="header-search" onClick={onOpenSearch} aria-label="搜索软件">
              <Search size={16} aria-hidden="true" />
              <span className="header-search__label">搜索软件</span>
              <kbd className="header-search__kbd">⌘K</kbd>
            </button>
            <ThemeToggle />
            <Link to="/admin" className="header-admin">
              <span>发布者入口</span>
              <ArrowUpRight size={15} aria-hidden="true" />
            </Link>
            <button
              type="button"
              className="icon-btn header-burger"
              onClick={() => setMobileOpen(true)}
              aria-label="打开导航菜单"
              aria-expanded={mobileOpen}
            >
              <Menu size={20} />
            </button>
          </div>
        </div>
      </header>

      {mobileOpen ? (
        <div className="mobile-nav" role="dialog" aria-modal="true" aria-label="导航菜单">
          <button
            type="button"
            className="mobile-nav__backdrop"
            aria-label="关闭导航菜单"
            onClick={() => setMobileOpen(false)}
          />
          <div className="mobile-nav__panel">
            <div className="mobile-nav__head">
              <Logo />
              <button
                type="button"
                className="icon-btn"
                onClick={() => setMobileOpen(false)}
                aria-label="关闭导航菜单"
              >
                <X size={20} />
              </button>
            </div>
            <nav className="mobile-nav__links" aria-label="移动端导航">
              {NAV_ITEMS.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) => `mobile-nav__link${isActive ? ' is-active' : ''}`}
                >
                  {item.label}
                  <ArrowUpRight size={17} aria-hidden="true" />
                </NavLink>
              ))}
            </nav>
            <button type="button" className="mobile-nav__search" onClick={openSearchFromMobile}>
              <Search size={17} aria-hidden="true" />
              搜索软件、分类或标签
            </button>
            <div className="mobile-nav__foot">
              <Link to="/admin" className="btn btn--primary btn--block">
                发布者入口
                <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
              <div className="mobile-nav__theme">
                <span>界面外观</span>
                <ThemeToggle />
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
