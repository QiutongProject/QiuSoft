import { Component, Suspense, lazy, useEffect, type ErrorInfo, type ReactNode } from 'react';
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { Loader2, RefreshCw } from 'lucide-react';
import { AuthProvider, useAuth } from './context/AuthContext';
import { SiteProvider } from './context/SiteContext';
import { ThemeProvider } from './context/ThemeContext';
import { ToastProvider } from './context/ToastContext';
import { Logo } from './components/ui/Logo';
import { PublicLayout } from './components/public/PublicLayout';
import { HomePage } from './pages/public/HomePage';

/*
 * Only the home page is eager; the other public pages (and Markdown rendering
 * for detail/changelog) are split into on-demand chunks so the first visit on
 * a slow mobile connection downloads less JavaScript.
 */
const AppsPage = lazy(() => import('./pages/public/AppsPage').then((m) => ({ default: m.AppsPage })));
const AppDetailPage = lazy(() => import('./pages/public/AppDetailPage').then((m) => ({ default: m.AppDetailPage })));
const UpdatesPage = lazy(() => import('./pages/public/UpdatesPage').then((m) => ({ default: m.UpdatesPage })));
const NotFoundPage = lazy(() => import('./pages/public/NotFoundPage').then((m) => ({ default: m.NotFoundPage })));

/*
 * The publisher studio is loaded on demand so that visitors downloading
 * software never pay for the admin console's JavaScript. Adding an admin page
 * only means adding a lazy import here plus a <Route>.
 */
const LoginPage = lazy(() => import('./pages/admin/LoginPage').then((m) => ({ default: m.LoginPage })));
const AdminLayout = lazy(() => import('./pages/admin/AdminLayout').then((m) => ({ default: m.AdminLayout })));
const DashboardPage = lazy(() => import('./pages/admin/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const AdminAppsPage = lazy(() => import('./pages/admin/AdminAppsPage').then((m) => ({ default: m.AdminAppsPage })));
const AppEditorPage = lazy(() => import('./pages/admin/AppEditorPage').then((m) => ({ default: m.AppEditorPage })));
const ReleasesPage = lazy(() => import('./pages/admin/ReleasesPage').then((m) => ({ default: m.ReleasesPage })));
const SettingsPage = lazy(() => import('./pages/admin/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const GuidePage = lazy(() => import('./pages/admin/GuidePage').then((m) => ({ default: m.GuidePage })));

function PageFallback() {
  return (
    <div className="admin-route-loading" role="status">
      <Loader2 size={22} className="spin" aria-hidden="true" />
      <span>正在加载…</span>
    </div>
  );
}

function LoginFallback() {
  return (
    <div className="admin-auth-loading" role="status">
      <Logo />
      <Loader2 size={20} className="spin" aria-hidden="true" />
      <span>正在打开发布者后台…</span>
    </div>
  );
}

function withSuspense(node: ReactNode, fallback: ReactNode = <PageFallback />) {
  return <Suspense fallback={fallback}>{node}</Suspense>;
}

class ErrorBoundary extends Component<{ children: ReactNode }, { crashed: boolean }> {
  state = { crashed: false };

  static getDerivedStateFromError() {
    return { crashed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[softdock] render error', error, info);
  }

  render() {
    if (!this.state.crashed) return this.props.children;
    return (
      <div className="fatal-error">
        <Logo />
        <h1>页面遇到了一点问题</h1>
        <p>刷新页面通常可以恢复。如果问题持续出现，请稍后再试。</p>
        <button type="button" className="btn btn--primary" onClick={() => window.location.reload()}>
          <RefreshCw size={16} aria-hidden="true" />
          刷新页面
        </button>
      </div>
    );
  }
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [pathname, hash]);
  return null;
}

function RequireAuth() {
  const { loading, authenticated } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <div className="admin-auth-loading" role="status">
        <Logo />
        <Loader2 size={20} className="spin" aria-hidden="true" />
        <span>正在验证登录状态…</span>
      </div>
    );
  }

  if (!authenticated) {
    return (
      <Navigate
        to="/admin/login"
        replace
        state={{ from: `${location.pathname}${location.search}` }}
      />
    );
  }

  return <Outlet />;
}

function AdminRoutes() {
  return (
    <Routes>
      <Route path="login" element={withSuspense(<LoginPage />, <LoginFallback />)} />
      <Route element={<RequireAuth />}>
        <Route element={withSuspense(<AdminLayout />)}>
          <Route index element={withSuspense(<DashboardPage />)} />
          <Route path="apps" element={withSuspense(<AdminAppsPage />)} />
          <Route path="apps/new" element={withSuspense(<AppEditorPage />)} />
          <Route path="apps/:id/edit" element={withSuspense(<AppEditorPage />)} />
          <Route path="apps/:id/releases" element={withSuspense(<ReleasesPage />)} />
          <Route path="settings" element={withSuspense(<SettingsPage />)} />
          <Route path="guide" element={withSuspense(<GuidePage />)} />
          <Route path="*" element={<Navigate to="/admin" replace />} />
        </Route>
      </Route>
    </Routes>
  );
}

function AppRoutes() {
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route element={<PublicLayout />}>
          <Route index element={<HomePage />} />
          <Route path="apps" element={<AppsPage />} />
          <Route path="apps/:slug" element={<AppDetailPage />} />
          <Route path="updates" element={<UpdatesPage />} />
          <Route path="*" element={<NotFoundPage />} />
        </Route>
        <Route
          path="/admin/*"
          element={
            <AuthProvider>
              <AdminRoutes />
            </AuthProvider>
          }
        />
      </Routes>
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <ThemeProvider>
        <ToastProvider>
          <SiteProvider>
            <BrowserRouter>
              <AppRoutes />
            </BrowserRouter>
          </SiteProvider>
        </ToastProvider>
      </ThemeProvider>
    </ErrorBoundary>
  );
}
