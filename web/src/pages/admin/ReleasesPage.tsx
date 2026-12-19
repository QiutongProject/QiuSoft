import { useEffect, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  CloudUpload,
  ExternalLink,
  FileArchive,
  Info,
  Link2,
  PackagePlus,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSite } from '../../context/SiteContext';
import { useToast } from '../../context/ToastContext';
import { adminApi } from '../../lib/api';
import type { AppDetail, Release } from '../../lib/types';
import {
  formatBytes,
  formatCount,
  formatDate,
  getErrorMessage,
  shortSha,
  shortVersion,
} from '../../lib/format';
import { PLATFORMS, PlatformIcon } from '../../lib/platforms';
import { useDocumentMeta } from '../../lib/hooks';
import { AppIcon } from '../../components/ui/AppIcon';
import { Markdown } from '../../components/ui/Markdown';
import { ConfirmDialog } from '../../components/ui/ConfirmDialog';
import { ReleaseEditorModal } from '../../components/admin/ReleaseEditorModal';

function AdminReleaseCard({
  release,
  isLatest,
  onEdit,
  onDelete,
}: {
  release: Release;
  isLatest: boolean;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const notes = release.notes || '';
  const long = notes.length > 380 || notes.split('\n').length > 7;

  return (
    <article className={`admin-release${isLatest ? ' admin-release--latest' : ''}`}>
      <div className="admin-release__head">
        <div className="admin-release__heading">
          <div className="admin-release__version-row">
            <h3 className="admin-release__version">{shortVersion(release.version)}</h3>
            <span className={`pill ${release.channel === 'beta' ? 'pill--beta' : 'pill--stable'}`}>
              {release.channel === 'beta' ? '测试版' : '正式版'}
            </span>
            {isLatest ? <span className="pill pill--outline">最新版本</span> : null}
          </div>
          <p className="admin-release__title">
            {release.title || `发布 ${shortVersion(release.version)}`}
          </p>
          <p className="admin-release__date">{formatDate(release.releasedAt, 'long')} 发布</p>
        </div>
        <div className="admin-release__actions">
          <button type="button" className="btn btn--ghost btn--sm" onClick={onEdit}>
            <Pencil size={14} aria-hidden="true" />
            编辑
          </button>
          <button
            type="button"
            className="icon-btn icon-btn--sm icon-btn--danger"
            onClick={onDelete}
            title="删除版本"
            aria-label={`删除版本 ${release.version}`}
          >
            <Trash2 size={15} />
          </button>
        </div>
      </div>

      {notes ? (
        <>
          <div className={`admin-release__notes${long && !expanded ? ' is-clamped' : ''}`}>
            <Markdown source={notes} />
          </div>
          {long ? (
            <button type="button" className="link-btn admin-release__expand" onClick={() => setExpanded((prev) => !prev)}>
              {expanded ? '收起更新说明' : '展开完整更新说明'}
              <ChevronDown size={14} className={expanded ? 'flip-up' : ''} aria-hidden="true" />
            </button>
          ) : null}
        </>
      ) : (
        <p className="admin-release__no-notes">本次更新暂无详细说明。</p>
      )}

      <div className="admin-release__assets">
        <div className="admin-release__assets-head">
          <span>下载资源</span>
          <span>{release.assets.length} 个</span>
        </div>
        {release.assets.map((asset) => (
          <div key={asset.id} className="admin-asset">
            <span className="admin-asset__icon" aria-hidden="true">
              <PlatformIcon platform={asset.platform} size={18} />
            </span>
            <div className="admin-asset__main">
              <p className="admin-asset__label">
                {asset.label}
                <span className="admin-asset__platform">
                  {PLATFORMS[asset.platform]?.label}
                  {asset.arch ? ` · ${asset.arch}` : ''}
                </span>
              </p>
              <p className="admin-asset__meta">
                {asset.sourceType === 'file' || asset.sourceType === 'oss' ? (
                  <>
                    {asset.sourceType === 'oss' ? (
                      <CloudUpload size={12} aria-hidden="true" />
                    ) : (
                      <FileArchive size={12} aria-hidden="true" />
                    )}
                    {asset.fileName || '安装包文件'}
                    {asset.size !== null ? ` · ${formatBytes(asset.size)}` : ''}
                    {asset.sha256 ? (
                      <>
                        {' · '}
                        <span className="mono" title={asset.sha256}>
                          SHA-256 {shortSha(asset.sha256, 12)}
                        </span>
                      </>
                    ) : null}
                  </>
                ) : (
                  <>
                    <Link2 size={12} aria-hidden="true" />
                    <span className="mono admin-asset__url" title={asset.url || ''}>
                      {asset.url}
                    </span>
                  </>
                )}
              </p>
            </div>
            <div className="admin-asset__side">
              <span className="admin-asset__downloads">{formatCount(asset.downloads)} 次下载</span>
              <span className={`source-tag source-tag--${asset.sourceType}`}>
                {asset.sourceType === 'file'
                  ? '本地文件'
                  : asset.sourceType === 'oss'
                    ? '阿里云 OSS'
                    : '外部链接'}
              </span>
            </div>
          </div>
        ))}
      </div>
    </article>
  );
}

export function ReleasesPage() {
  const { id } = useParams<{ id: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const { limits } = useAuth();
  const { settings } = useSite();
  const { toast } = useToast();

  const [app, setApp] = useState<AppDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Release | null>(null);
  const [target, setTarget] = useState<Release | null>(null);
  const [deleting, setDeleting] = useState(false);

  useDocumentMeta(
    `${app ? `${app.name} · ` : ''}版本与安装包 · ${settings.siteName} Studio`,
  );

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    adminApi
      .app(id, controller.signal)
      .then((data) => setApp(data.app))
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setError(getErrorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, reloadKey]);

  useEffect(() => {
    if (searchParams.get('new') === '1' && app) {
      setEditing(null);
      setModalOpen(true);
      const next = new URLSearchParams(searchParams);
      next.delete('new');
      setSearchParams(next, { replace: true });
    }
  }, [searchParams, app, setSearchParams]);

  const openCreate = () => {
    setEditing(null);
    setModalOpen(true);
  };

  const openEdit = (release: Release) => {
    setEditing(release);
    setModalOpen(true);
  };

  const refreshApp = async () => {
    if (!id) return;
    const data = await adminApi.app(id);
    setApp(data.app);
  };

  const confirmDelete = async () => {
    if (!target || deleting) return;
    setDeleting(true);
    try {
      await adminApi.deleteRelease(target.id);
      toast('success', '版本已删除', `版本 ${shortVersion(target.version)} 及其下载资源已移除。`);
      setTarget(null);
      await refreshApp();
    } catch (err) {
      toast('error', '删除失败', getErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  };

  return (
    <div className="admin-page releases-page">
      <Link to="/admin/apps" className="back-link">
        <ArrowLeft size={15} aria-hidden="true" />
        软件管理
      </Link>

      {loading ? (
        <>
          <header className="admin-page__head">
            <div>
              <span className="eyebrow">RELEASES &amp; ASSETS</span>
              <h1 className="admin-page__title">版本与安装包</h1>
            </div>
          </header>
          <div className="admin-card admin-card--pad" aria-label="正在加载版本信息" role="status">
            <span className="skeleton skeleton--title" />
            <span className="skeleton skeleton--block skeleton--block-sm" />
            <span className="skeleton skeleton--block" />
          </div>
        </>
      ) : error || !app ? (
        <>
          <header className="admin-page__head">
            <div>
              <span className="eyebrow">RELEASES &amp; ASSETS</span>
              <h1 className="admin-page__title">版本与安装包</h1>
            </div>
          </header>
          <div className="state-card state-card--error" role="alert">
            <p className="state-card__title">版本信息暂时没有加载出来</p>
            <p className="state-card__desc">{error || '未找到这款软件。'}</p>
            <div className="state-card__actions">
              <button type="button" className="btn btn--soft btn--sm" onClick={() => setReloadKey((k) => k + 1)}>
                <RefreshCw size={14} aria-hidden="true" />
                重新加载
              </button>
              <Link to="/admin/apps" className="btn btn--ghost btn--sm">
                返回软件管理
              </Link>
            </div>
          </div>
        </>
      ) : (
        <>
          <header className="admin-page__head">
            <div>
              <span className="eyebrow">RELEASES &amp; ASSETS</span>
              <h1 className="admin-page__title">版本与安装包</h1>
              <p className="admin-page__desc">
                管理《{app.name}》的发布版本与下载资源。安装包可本地上传、直传阿里云 OSS 或使用外部链接，并记录大小与 SHA-256 指纹。
              </p>
            </div>
            <div className="admin-page__actions">
              {app.status === 'published' ? (
                <a
                  href={`/apps/${app.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn btn--soft"
                >
                  <ExternalLink size={15} aria-hidden="true" />
                  查看下载页
                </a>
              ) : null}
              <button type="button" className="btn btn--primary" onClick={openCreate}>
                <Plus size={17} aria-hidden="true" />
                新增版本
              </button>
            </div>
          </header>

          <div className="release-context admin-card">
            <AppIcon name={app.name} icon={app.icon} size={52} />
            <div className="release-context__titles">
              <div className="release-context__name-row">
                <h2>{app.name}</h2>
                <span className={`status-pill status-pill--${app.status}`}>
                  <span className="status-pill__dot" />
                  {app.status === 'published' ? '已发布' : '草稿'}
                </span>
              </div>
              <p>{app.tagline}</p>
            </div>
            <div className="release-context__side">
              <span className="release-context__meta">
                {app.releaseCount} 个版本 · {formatCount(app.downloads)} 次下载
              </span>
              <Link to={`/admin/apps/${app.id}/edit`} className="btn btn--ghost btn--sm">
                <Pencil size={14} aria-hidden="true" />
                编辑基础信息
              </Link>
            </div>
          </div>

          {app.status === 'published' && app.releaseCount === 0 ? (
            <div className="form-alert form-alert--warning" role="status">
              <AlertTriangle size={16} aria-hidden="true" />
              <span>
                这款软件已发布，但还没有任何版本与安装包，访客暂时无法下载。添加第一个版本后，下载页会立即展示下载入口。
              </span>
            </div>
          ) : null}
          {app.status === 'draft' && app.releaseCount === 0 ? (
            <div className="form-alert form-alert--info" role="status">
              <Info size={16} aria-hidden="true" />
              <span>
                基础信息已保存为草稿。添加版本与安装包后，前往「编辑基础信息」把发布状态改为「已发布」，软件就会上线。
              </span>
            </div>
          ) : null}

          {app.releases.length === 0 ? (
            <div className="admin-card empty-panel empty-panel--page">
              <span className="empty-panel__icon" aria-hidden="true">
                <PackagePlus size={26} />
              </span>
              <h3>还没有发布版本</h3>
              <p>添加第一个版本并上传安装包。你可以同时提供 Windows、macOS、Linux 等多个平台的下载资源。</p>
              <button type="button" className="btn btn--primary" onClick={openCreate}>
                <Plus size={16} aria-hidden="true" />
                添加第一个版本
              </button>
            </div>
          ) : (
            <div className="admin-release-list">
              {app.releases.map((release) => (
                <AdminReleaseCard
                  key={release.id}
                  release={release}
                  isLatest={app.latestRelease?.id === release.id}
                  onEdit={() => openEdit(release)}
                  onDelete={() => setTarget(release)}
                />
              ))}
            </div>
          )}

          <ReleaseEditorModal
            open={modalOpen}
            appId={app.id}
            appName={app.name}
            release={editing}
            maxUploadMb={limits.maxUploadMb}
            onClose={() => {
              setModalOpen(false);
              setEditing(null);
            }}
            onSaved={(release, updatedApp, mode) => {
              setApp(updatedApp);
              setModalOpen(false);
              setEditing(null);
              toast(
                'success',
                mode === 'created' ? `版本 ${shortVersion(release.version)} 已发布` : `版本 ${shortVersion(release.version)} 已更新`,
                mode === 'created' ? '下载页与更新日志已同步更新。' : '版本信息与下载资源已保存。',
              );
            }}
          />

          <ConfirmDialog
            open={target !== null}
            title={target ? `删除版本 ${shortVersion(target.version)}？` : '删除版本？'}
            description={
              <p>
                这个版本下的 {target?.assets.length || 0} 个下载资源及对应的下载记录会一并移除，且无法恢复。
                {target?.id === app.latestRelease?.id ? ' 它当前是最新版本，删除后下载页会自动切换到其他版本。' : ''}
              </p>
            }
            confirmLabel="确认删除"
            loading={deleting}
            onConfirm={() => void confirmDelete()}
            onClose={() => {
              if (!deleting) setTarget(null);
            }}
          />
        </>
      )}
    </div>
  );
}
