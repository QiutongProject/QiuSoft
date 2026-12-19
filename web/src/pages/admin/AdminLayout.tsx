import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowUpRight,
  BookOpen,
  LayoutDashboard,
  LogOut,
  Menu,
  Package,
  PlusCircle,
  Settings,
  Sparkles,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { Logo } from '../../components/ui/Logo';
import { ThemeToggle } from '../../components/ui/ThemeToggle';

interface NavItem {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  match: (pathname: string) => boolean;
}

const WORKSPACE_NAV: NavItem[] = [
  {
    to: '/admin',
    label: '概览',
    icon: LayoutDashboard,
    match: (pathname) => pathname === '/admin' || pathname === '/admin/',
  },
  {
    to: '/admin/apps',
    label: '软件管理',
    icon: Package,
    match: (pathname) => pathname.startsWith('/admin/apps') && pathname !== '/admin/apps/new',
  },
  {
    to: '/admin/apps/new',
    label: '发布新软件',
    icon: PlusCircle,
    match: (pathname) => pathname === '/admin/apps/new',
  },
];

const CONFIG_NAV: NavItem[] = [
  {
    to: '/admin/settings',
    label: '站点设置',
    icon: Settings,
    match: (pathname) => pathname.startsWith('/admin/settings'),
  },
  {
    to: '/admin/guide',
    label: '扩展指南',
    icon: BookOpen,
    match: (pathname) => pathname.startsWith('/admin/guide'),
  },
];

function sectionLabel(pathname: string): string {
  if (pathname === '/admin' || pathname === '/admin/') return '概览';
  if (pathname === '/admin/apps/new') return '发布新软件';
  if (pathname === '/admin/apps') return '软件管理';
  if (/^\/admin\/apps\/[^/]+\/releases$/.test(pathname)) return '版本与安装包';
  if (/^\/admin\/apps\/[^/]+\/edit$/.test(pathname)) return '编辑软件';
  if (pathname.startsWith('/admin/settings')) return '站点设置';
  if (pathname.startsWith('/admin/guide')) return '扩展指南';
  return '工作台';
}

export function AdminLayout() {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const navigate = useNavigate();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  const onLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await logout();
      toast('success', '已退出登录');
      navigate('/admin/login', { replace: true });
    } finally {
      setLoggingOut(false);
    }
  };

  const renderNav = (items: NavItem[]) =>
    items.map((item) => {
      const Icon = item.icon;
      const active = item.match(location.pathname);
      return (
        <Link
          key={item.to}
          to={item.to}
          className={`admin-nav__link${active ? ' is-active' : ''}`}
          aria-current={active ? 'page' : undefined}
          onClick={() => setOpen(false)}
        >
          <Icon size={18} aria-hidden="true" />
          <span>{item.label}</span>
          {active ? <span className="admin-nav__dot" aria-hidden="true" /> : null}
        </Link>
      );
    });

  return (
    <div className="admin-shell">
      <aside className={`admin-sidebar${open ? ' is-open' : ''}`} aria-label="后台导航">
        <div className="admin-sidebar__head">
          <Logo to="/admin" suffix="Studio" className="logo--sidebar" />
          <button
            type="button"
            className="icon-btn admin-sidebar__close"
            onClick={() => setOpen(false)}
            aria-label="关闭导航菜单"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="admin-nav" aria-label="工作台导航">
          <p className="admin-nav__label">工作台</p>
          {renderNav(WORKSPACE_NAV)}
          <p className="admin-nav__label admin-nav__label--gap">配置</p>
          {renderNav(CONFIG_NAV)}
        </nav>

        <div className="admin-sidebar__tip">
          <span className="admin-sidebar__tip-icon" aria-hidden="true">
            <Sparkles size={15} />
          </span>
          <p>
            <strong>发布小贴士</strong>
            上传安装包后，系统会自动记录文件大小与 SHA-256 校验值。
          </p>
        </div>

        <div className="admin-sidebar__bottom">
          <a href="/" target="_blank" rel="noopener noreferrer" className="admin-sidebar__site">
            <span>访问前台网站</span>
            <ArrowUpRight size={16} aria-hidden="true" />
          </a>
          <div className="admin-user">
            <span className="admin-user__avatar" aria-hidden="true">
              {(user?.username || 'A').slice(0, 1).toUpperCase()}
            </span>
            <span className="admin-user__text">
              <strong>{user?.username || 'admin'}</strong>
              <em>发布者</em>
            </span>
            <button
              type="button"
              className="admin-user__logout"
              onClick={() => void onLogout()}
              disabled={loggingOut}
              aria-label="退出登录"
              title="退出登录"
            >
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>

      {open ? (
        <button
          type="button"
          className="admin-sidebar__backdrop"
          onClick={() => setOpen(false)}
          aria-label="关闭导航菜单"
        />
      ) : null}

      <div className="admin-main">
        <header className="admin-topbar">
          <div className="admin-topbar__left">
            <button
              type="button"
              className="icon-btn admin-topbar__menu"
              onClick={() => setOpen(true)}
              aria-label="打开导航菜单"
              aria-expanded={open}
            >
              <Menu size={20} />
            </button>
            <span className="admin-topbar__section">{sectionLabel(location.pathname)}</span>
            <span className="admin-topbar__badge">Studio</span>
          </div>
          <div className="admin-topbar__right">
            <a href="/" target="_blank" rel="noopener noreferrer" className="admin-topbar__site">
              查看网站
              <ArrowUpRight size={14} aria-hidden="true" />
            </a>
            <ThemeToggle />
          </div>
        </header>
        <main className="admin-content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
