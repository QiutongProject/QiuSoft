import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Download,
  ExternalLink,
  Layers,
  Pencil,
  PlusCircle,
  RefreshCw,
  Search,
  SearchX,
  Trash2,
  X,
} from 'lucide-react';
import { useSite } from '../../context/SiteContext';
import { useToast } from '../../context/ToastContext';
import { adminApi } from '../../lib/api';
import type { AppSummary } from '../../lib/types';
import { formatCount, formatRelative, getErrorMessage, shortVersion } from '../../lib/format';
import { PLATFORMS, PlatformIcon } from '../../lib/platforms';
import { useDocumentMeta } from '../../lib/hooks';
import { AppIcon } from '../../components/ui/AppIcon';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';

type StatusFilter = 'all' | 'published' | 'draft';

const STATUS_TABS: Array<{ value: StatusFilter; label: string }> = [
  { value: 'all', label: '全部' },
  { value: 'published', label: '已发布' },
  { value: 'draft', label: '草稿' },
];

function AppsSkeleton() {
  return (
    <div className="admin-card admin-card--pad" aria-label="正在加载软件列表" role="status">
      {Array.from({ length: 4 }).map((_, index) => (
        <div key={index} className="apps-skeleton-row">
          <span className="skeleton skeleton--icon" />
          <div className="apps-skeleton-row__text">
            <span className="skeleton skeleton--title" />
            <span className="skeleton skeleton--line skeleton--short" />
          </div>
          <span className="skeleton skeleton--pill" />
        </div>
      ))}
    </div>
  );
}

export function AdminAppsPage() {
  const { settings } = useSite();
  const { toast } = useToast();
  const [apps, setApps] = useState<AppSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [target, setTarget] = useState<AppSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  useDocumentMeta(`软件管理 · ${settings.siteName} Studio`);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    adminApi
      .apps(controller.signal)
      .then((data) => setApps(data.items))
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setError(getErrorMessage(err));
      });
    return () => controller.abort();
  }, [reloadKey]);

  const counts = useMemo(() => {
    const list = apps || [];
    return {
      all: list.length,
      published: list.filter((app) => app.status === 'published').length,
      draft: list.filter((app) => app.status === 'draft').length,
    };
  }, [apps]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return (apps || []).filter((app) => {
      if (status !== 'all' && app.status !== status) return false;
      if (!needle) return true;
      return [app.name, app.slug, app.tagline, app.category, app.developer, ...app.tags]
        .join(' ')
        .toLowerCase()
        .includes(needle);
    });
  }, [apps, query, status]);

  const hasFilter = Boolean(query.trim() || status !== 'all');

  const resetFilters = () => {
    setQuery('');
    setStatus('all');
  };

  const confirmDelete = async () => {
    if (!target || deleting) return;
    setDeleting(true);
    try {
      await adminApi.deleteApp(target.id);
      setApps((prev) => (prev ? prev.filter((app) => app.id !== target.id) : prev));
      toast('success', '软件已删除', `《${target.name}》及其版本、安装包记录已移除。`);
      setTarget(null);
    } catch (err) {
      toast('error', '删除失败', getErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="admin-page admin-apps-page">
      <header className="admin-page__head">
        <div>
          <span className="eyebrow">SOFTWARE LIBRARY</span>
          <h1 className="admin-page__title">软件管理</h1>
          <p className="admin-page__desc">管理站点上的全部软件：编辑信息、维护版本与安装包，或调整发布状态。</p>
        </div>
        <div className="admin-page__actions">
          <Link to="/admin/apps/new" className="btn btn--primary">
            <PlusCircle size={17} aria-hidden="true" />
            发布新软件
          </Link>
        </div>
      </header>

      <div className="apps-toolbar">
        <div className="apps-tabs" role="tablist" aria-label="按发布状态筛选">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={status === tab.value}
              className={`apps-tab${status === tab.value ? ' is-active' : ''}`}
              onClick={() => setStatus(tab.value)}
            >
              {tab.label}
              <span>{counts[tab.value]}</span>
            </button>
          ))}
        </div>
        <label className="search-field search-field--admin">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索名称、别名或分类…"
            aria-label="搜索软件"
          />
          {query ? (
            <button type="button" className="search-field__clear" onClick={() => setQuery('')} aria-label="清空搜索">
              <X size={14} />
            </button>
          ) : null}
        </label>
      </div>

      {error ? (
        <div className="state-card state-card--error" role="alert">
          <p className="state-card__title">软件列表暂时没有加载出来</p>
          <p className="state-card__desc">{error}</p>
          <button type="button" className="btn btn--soft btn--sm" onClick={() => setReloadKey((k) => k + 1)}>
            <RefreshCw size={14} aria-hidden="true" />
            重新加载
          </button>
        </div>
      ) : apps === null ? (
        <AppsSkeleton />
      ) : apps.length === 0 ? (
        <div className="admin-card empty-panel empty-panel--page">
          <span className="empty-panel__icon" aria-hidden="true">
            <Layers size={26} />
          </span>
          <h3>还没有发布软件</h3>
          <p>发布第一款软件，填写介绍并上传安装包，下载页、软件目录与更新日志会自动生成。</p>
          <Link to="/admin/apps/new" className="btn btn--primary">
            <PlusCircle size={16} aria-hidden="true" />
            发布第一款软件
          </Link>
        </div>
      ) : filtered.length === 0 ? (
        <div className="admin-card empty-panel">
          <span className="empty-panel__icon" aria-hidden="true">
            <SearchX size={24} />
          </span>
          <h3>没有找到匹配的软件</h3>
          <p>换一个关键词，或者清除筛选条件再试试。</p>
          <button type="button" className="btn btn--soft" onClick={resetFilters}>
            清除筛选
          </button>
        </div>
      ) : (
        <>
          <p className="apps-result-line">
            共 <strong>{filtered.length}</strong> 款软件{hasFilter ? `（已筛选，共 ${apps.length} 款）` : ''}
          </p>

          <div className="admin-card apps-table-card">
            <div className="table-scroll">
              <table className="admin-table apps-table">
                <thead>
                  <tr>
                    <th>软件</th>
                    <th>状态</th>
                    <th>最新版本</th>
                    <th>支持平台</th>
                    <th>下载</th>
                    <th>最近更新</th>
                    <th className="table-actions-head">操作</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((app) => (
                    <tr key={app.id}>
                      <td>
                        <div className="table-app">
                          <AppIcon name={app.name} icon={app.icon} size={44} />
                          <div className="table-app__text">
                            <Link to={`/admin/apps/${app.id}/edit`} className="table-app__name">
                              {app.name}
                            </Link>
                            <span className="table-app__sub">/apps/{app.slug}</span>
                          </div>
                        </div>
                      </td>
                      <td>
                        <span className={`status-pill status-pill--${app.status}`}>
                          <span className="status-pill__dot" />
                          {app.status === 'published' ? '已发布' : '草稿'}
                        </span>
                      </td>
                      <td className="table-mono">
                        {app.latestRelease ? shortVersion(app.latestRelease.version) : <span className="table-muted">—</span>}
                      </td>
                      <td>
                        {app.platforms.length > 0 ? (
                          <div className="table-platforms">
                            {app.platforms.map((platform) => (
                              <span key={platform} title={PLATFORMS[platform].label}>
                                <PlatformIcon platform={platform} size={15} />
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span className="table-muted">—</span>
                        )}
                      </td>
                      <td>
                        <span className="table-downloads">
                          <Download size={13} aria-hidden="true" />
                          {formatCount(app.downloads)}
                        </span>
                      </td>
                      <td className="table-muted">{formatRelative(app.updatedAt)}</td>
                      <td className="table-actions-cell">
                        {app.status === 'published' ? (
                          <a
                            href={`/apps/${app.slug}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="icon-btn icon-btn--sm"
                            title="查看下载页"
                            aria-label={`查看 ${app.name} 的下载页`}
                          >
                            <ExternalLink size={15} />
                          </a>
                        ) : null}
                        <Link
                          to={`/admin/apps/${app.id}/releases`}
                          className="icon-btn icon-btn--sm"
                          title="版本与安装包"
                          aria-label={`管理 ${app.name} 的版本`}
                        >
                          <Layers size={15} />
                        </Link>
                        <Link
                          to={`/admin/apps/${app.id}/edit`}
                          className="icon-btn icon-btn--sm"
                          title="编辑软件"
                          aria-label={`编辑 ${app.name}`}
                        >
                          <Pencil size={15} />
                        </Link>
                        <button
                          type="button"
                          className="icon-btn icon-btn--sm icon-btn--danger"
                          title="删除软件"
                          aria-label={`删除 ${app.name}`}
                          onClick={() => setTarget(app)}
                        >
                          <Trash2 size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="apps-cards">
            {filtered.map((app) => (
              <article key={app.id} className="app-admin-card">
                <div className="app-admin-card__head">
                  <AppIcon name={app.name} icon={app.icon} size={48} />
                  <div className="app-admin-card__titles">
                    <Link to={`/admin/apps/${app.id}/edit`} className="app-admin-card__name">
                      {app.name}
                    </Link>
                    <span className="app-admin-card__slug">/apps/{app.slug}</span>
                  </div>
                  <span className={`status-pill status-pill--${app.status}`}>
                    <span className="status-pill__dot" />
                    {app.status === 'published' ? '已发布' : '草稿'}
                  </span>
                </div>
                <p className="app-admin-card__tagline">{app.tagline}</p>
                <div className="app-admin-card__meta">
                  <span>
                    <Layers size={13} aria-hidden="true" />
                    {app.latestRelease ? shortVersion(app.latestRelease.version) : '暂无版本'}
                  </span>
                  <span>
                    <Download size={13} aria-hidden="true" />
                    {formatCount(app.downloads)} 次下载
                  </span>
                  <span>更新于 {formatRelative(app.updatedAt)}</span>
                </div>
                <div className="app-admin-card__actions">
                  {app.status === 'published' ? (
                    <a href={`/apps/${app.slug}`} target="_blank" rel="noopener noreferrer" className="btn btn--ghost btn--sm">
                      <ExternalLink size={14} aria-hidden="true" />
                      查看
                    </a>
                  ) : null}
                  <Link to={`/admin/apps/${app.id}/releases`} className="btn btn--ghost btn--sm">
                    <Layers size={14} aria-hidden="true" />
                    版本
                  </Link>
                  <Link to={`/admin/apps/${app.id}/edit`} className="btn btn--soft btn--sm">
                    <Pencil size={14} aria-hidden="true" />
                    编辑
                  </Link>
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm app-admin-card__delete"
                    onClick={() => setTarget(app)}
                  >
                    <Trash2 size={14} aria-hidden="true" />
                    删除
                  </button>
                </div>
              </article>
            ))}
          </div>
        </>
      )}

      <ConfirmDialog
        open={target !== null}
        title={target ? `删除《${target.name}》？` : '删除软件？'}
        description={
          <p>
            删除后，这款软件的全部版本、安装包记录与下载统计都会一并移除，且无法恢复。
            {target && target.status === 'published' ? ' 它的公开下载页也会立即下线。' : ''}
          </p>
        }
        confirmLabel="确认删除"
        loading={deleting}
        onConfirm={() => void confirmDelete()}
        onClose={() => {
          if (!deleting) setTarget(null);
        }}
      />
    </div>
  );
}
