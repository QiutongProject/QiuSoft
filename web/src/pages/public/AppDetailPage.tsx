import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Copy,
  Download,
  Link2,
  Mail,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useSite } from '../../context/SiteContext';
import { useToast } from '../../context/ToastContext';
import { ApiError, publicApi } from '../../lib/api';
import type { AppDetail, AppSummary } from '../../lib/types';
import { PLATFORMS, PlatformIcon } from '../../lib/platforms';
import { formatBytes, formatCount, formatDate, getErrorMessage, shortVersion } from '../../lib/format';
import { useDocumentMeta } from '../../lib/hooks';
import { copyText } from '../../lib/clipboard';
import { AppIcon } from '../../components/ui/AppIcon';
import { AppCard } from '../../components/public/AppCard';
import { AppCardSkeleton } from '../../components/public/AppCardSkeleton';
import { DownloadPanel } from '../../components/public/DownloadPanel';
import { detailSections } from '../../registry/detailSections';
import { Reveal } from '../../components/ui/Reveal';

interface PageError {
  status: number;
  message: string;
}

function DetailSkeleton() {
  return (
    <div className="detail-skeleton" aria-label="正在加载软件下载页" role="status">
      <div className="detail-skeleton__hero">
        <div className="container">
          <span className="skeleton skeleton--crumb" />
          <div className="detail-skeleton__grid">
            <div>
              <div className="detail-skeleton__title-row">
                <span className="skeleton skeleton--icon-lg" />
                <div>
                  <span className="skeleton skeleton--title-lg" />
                  <span className="skeleton skeleton--line skeleton--short" />
                </div>
              </div>
              <span className="skeleton skeleton--line" />
              <span className="skeleton skeleton--line skeleton--short" />
              <div className="detail-skeleton__pills">
                <span className="skeleton skeleton--pill" />
                <span className="skeleton skeleton--pill" />
                <span className="skeleton skeleton--pill" />
              </div>
            </div>
            <span className="skeleton skeleton--panel" />
          </div>
        </div>
      </div>
      <div className="container detail-skeleton__body">
        <span className="skeleton skeleton--block" />
        <span className="skeleton skeleton--block skeleton--block-sm" />
      </div>
    </div>
  );
}

function DetailErrorState({
  error,
  onRetry,
}: {
  error: PageError;
  onRetry: () => void;
}) {
  const notFound = error.status === 404;
  return (
    <div className="detail-error">
      <div className="detail-error__art" aria-hidden="true">
        {notFound ? (
          <>
            <span className="detail-error__code">404</span>
            <span className="detail-error__float detail-error__float--a">
              <Download size={18} />
            </span>
            <span className="detail-error__float detail-error__float--b">?</span>
          </>
        ) : (
          <span className="detail-error__code">!</span>
        )}
      </div>
      <h1>{notFound ? '没有找到这款软件' : '下载页暂时打不开'}</h1>
      <p>
        {notFound
          ? '它可能还没有发布，或者链接已经失效。去软件目录看看其他软件吧。'
          : error.message || '加载时遇到了一点问题，请稍后重试。'}
      </p>
      <div className="detail-error__actions">
        {notFound ? (
          <>
            <Link to="/apps" className="btn btn--primary">
              浏览全部软件
              <ArrowRight size={16} aria-hidden="true" />
            </Link>
            <Link to="/" className="btn btn--soft">
              返回首页
            </Link>
          </>
        ) : (
          <>
            <button type="button" className="btn btn--primary" onClick={onRetry}>
              <RefreshCw size={15} aria-hidden="true" />
              重新加载
            </button>
            <Link to="/apps" className="btn btn--soft">
              浏览全部软件
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

export function AppDetailPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const location = useLocation();
  const { settings } = useSite();
  const { toast } = useToast();
  const [app, setApp] = useState<AppDetail | null>(null);
  const [error, setError] = useState<PageError | null>(null);
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [related, setRelated] = useState<AppSummary[] | null>(null);

  const metaTitle = app
    ? `${app.name} · ${settings.siteName}`
    : loading
      ? `正在加载下载页 · ${settings.siteName}`
      : error?.status === 404
        ? `未找到软件 · ${settings.siteName}`
        : `下载页暂时打不开 · ${settings.siteName}`;
  useDocumentMeta(metaTitle, app?.tagline || settings.description);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setApp(null);
    setRelated(null);
    publicApi
      .app(slug, controller.signal)
      .then((data) => setApp(data.app))
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setError({
          status: err instanceof ApiError ? err.status : 0,
          message: getErrorMessage(err),
        });
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [slug, reloadKey]);

  // Deep links such as /apps/<slug>#releases can only scroll after the app data
  // (and therefore the target section) has rendered.
  useEffect(() => {
    if (!app || !location.hash) return;
    let id = location.hash.slice(1);
    try {
      id = decodeURIComponent(id);
    } catch {
      /* keep raw hash */
    }
    const timer = window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 160);
    return () => window.clearTimeout(timer);
  }, [app, location.hash]);

  useEffect(() => {
    if (!app) return;
    let active = true;
    publicApi
      .apps()
      .then((data) => {
        if (!active) return;
        const others = data.items.filter((item) => item.id !== app.id);
        const same = others.filter((item) => item.category === app.category);
        const rest = others.filter((item) => item.category !== app.category);
        setRelated([...same, ...rest].slice(0, 3));
      })
      .catch(() => {
        if (active) setRelated([]);
      });
    return () => {
      active = false;
    };
  }, [app]);

  const latest = app?.latestRelease || null;
  const latestRelease = useMemo(
    () => (app && latest ? app.releases.find((release) => release.id === latest.id) || null : null),
    [app, latest],
  );
  const latestTotalSize = useMemo(() => {
    if (!latestRelease) return 0;
    return latestRelease.assets.reduce((sum, asset) => sum + (asset.size || 0), 0);
  }, [latestRelease]);
  const hasAnyDetail = useMemo(() => {
    if (!app) return false;
    return Boolean(
      app.description.trim() ||
        app.highlights.length ||
        app.screenshots.length ||
        app.releases.length,
    );
  }, [app]);

  const share = async () => {
    const ok = await copyText(window.location.href);
    if (ok) toast('success', '页面链接已复制', '把它分享给需要这款软件的人吧。');
    else toast('error', '复制失败', '请手动复制浏览器地址栏中的链接。');
  };

  if (loading) return <DetailSkeleton />;
  if (error || !app) {
    return (
      <DetailErrorState
        error={error || { status: 500, message: '加载失败，请稍后重试。' }}
        onRetry={() => setReloadKey((key) => key + 1)}
      />
    );
  }

  const heroDate = latest?.releasedAt || app.updatedAt;

  return (
    <div className="detail-page">
      {/* ============================ HERO ============================ */}
      <section className="detail-hero">
        <div className="detail-hero__bg" aria-hidden="true" />
        <div className="container">
          <nav className="crumbs detail-hero__crumbs" aria-label="面包屑导航">
            <Link to="/">首页</Link>
            <span aria-hidden="true">/</span>
            <Link to="/apps">全部软件</Link>
            <span aria-hidden="true">/</span>
            <span aria-current="page">{app.name}</span>
          </nav>

          <div className="detail-hero__grid">
            <div className="detail-hero__info">
              <div className="detail-hero__head">
                <AppIcon name={app.name} icon={app.icon} size={104} className="detail-hero__icon" />
                <div className="detail-hero__titles">
                  <div className="detail-hero__title-row">
                    <h1 className="detail-hero__name">{app.name}</h1>
                    {app.featured ? (
                      <span className="pill pill--lime detail-hero__featured">
                        <Sparkles size={12} aria-hidden="true" />
                        精选
                      </span>
                    ) : null}
                  </div>
                  <p className="detail-hero__byline">
                    <BadgeCheck size={16} aria-hidden="true" />
                    官方发布
                    <span className="dot-sep" aria-hidden="true" />
                    {app.developer || settings.siteName}
                  </p>
                </div>
              </div>

              <p className="detail-hero__tagline">{app.tagline}</p>

              <div className="detail-hero__chips">
                <Link
                  to={`/apps?category=${encodeURIComponent(app.category)}`}
                  className="tag tag--category"
                >
                  {app.category}
                </Link>
                {app.tags.map((tag) => (
                  <Link key={tag} to={`/apps?q=${encodeURIComponent(tag)}`} className="tag">
                    {tag}
                  </Link>
                ))}
              </div>

              <dl className="detail-hero__meta">
                <div className="detail-stat">
                  <dt>最新版本</dt>
                  <dd>
                    {latest ? (
                      <>
                        {shortVersion(latest.version)}
                        <span className={`pill pill--xs ${latest.channel === 'beta' ? 'pill--beta' : 'pill--stable'}`}>
                          {latest.channel === 'beta' ? '测试版' : '正式版'}
                        </span>
                      </>
                    ) : (
                      '即将发布'
                    )}
                  </dd>
                </div>
                <div className="detail-stat">
                  <dt>最近更新</dt>
                  <dd>{formatDate(heroDate, 'medium')}</dd>
                </div>
                <div className="detail-stat">
                  <dt>累计下载</dt>
                  <dd>{formatCount(app.downloads)} 次</dd>
                </div>
                <div className="detail-stat">
                  <dt>支持平台</dt>
                  <dd className="detail-stat__platforms">
                    {app.platforms.length > 0 ? (
                      app.platforms.map((platform) => (
                        <span key={platform} className="detail-stat__platform" title={PLATFORMS[platform].label}>
                          <PlatformIcon platform={platform} size={15} />
                          <span>{PLATFORMS[platform].shortLabel}</span>
                        </span>
                      ))
                    ) : (
                      '—'
                    )}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="detail-hero__download">
              <DownloadPanel key={app.id} app={app} />
            </div>
          </div>
        </div>
      </section>

      {/* ============================ BODY ============================ */}
      <section className="section detail-body">
        <div className="container detail-layout">
          <div className="detail-main">
            {detailSections
              .filter((section) => !section.when || section.when(app))
              .map(({ id, Component }) => (
                <Component key={id} app={app} />
              ))}
            {!hasAnyDetail ? (
              <div className="detail-card detail-placeholder">
                <span className="detail-placeholder__icon" aria-hidden="true">
                  <Download size={22} />
                </span>
                <h2>发布者正在完善这款软件的介绍</h2>
                <p>软件概览、界面预览与版本说明会陆续补充，稍后再来看看吧。</p>
              </div>
            ) : null}
          </div>

          <aside className="detail-aside">
            <div className="detail-card info-card">
              <h2 className="info-card__title">版本信息</h2>
              <dl className="info-list">
                <div>
                  <dt>最新版本</dt>
                  <dd>{latest ? shortVersion(latest.version) : '尚未发布'}</dd>
                </div>
                <div>
                  <dt>发布日期</dt>
                  <dd>{latest ? formatDate(latest.releasedAt, 'long') : '—'}</dd>
                </div>
                <div>
                  <dt>安装包大小</dt>
                  <dd>
                    {latestTotalSize > 0
                      ? formatBytes(latestTotalSize)
                      : latestRelease && latestRelease.assets.every((asset) => asset.sourceType === 'external')
                        ? '外部下载'
                        : '—'}
                  </dd>
                </div>
                <div>
                  <dt>开发者</dt>
                  <dd>{app.developer || settings.siteName}</dd>
                </div>
                <div>
                  <dt>分类</dt>
                  <dd>{app.category}</dd>
                </div>
                <div>
                  <dt>许可证</dt>
                  <dd>{app.license || '未指定'}</dd>
                </div>
                <div>
                  <dt>最近更新</dt>
                  <dd>{formatDate(app.updatedAt, 'medium')}</dd>
                </div>
                {app.website ? (
                  <div>
                    <dt>官方网站</dt>
                    <dd>
                      <a href={app.website} target="_blank" rel="noopener noreferrer" className="info-link">
                        访问官网
                        <ArrowUpRight size={13} aria-hidden="true" />
                      </a>
                    </dd>
                  </div>
                ) : null}
              </dl>
              {app.tags.length > 0 ? (
                <div className="info-card__tags">
                  {app.tags.map((tag) => (
                    <span key={tag} className="tag tag--plain">
                      {tag}
                    </span>
                  ))}
                </div>
              ) : null}
              <button type="button" className="btn btn--soft btn--block info-card__share" onClick={() => void share()}>
                <Link2 size={15} aria-hidden="true" />
                复制页面链接
              </button>
            </div>

            <div className="detail-card help-card">
              <h2 className="info-card__title">需要帮助？</h2>
              <p>遇到下载或安装问题？可以通过下面的方式联系发布者。</p>
              {settings.contactEmail ? (
                <a href={`mailto:${settings.contactEmail}`} className="btn btn--ghost btn--block">
                  <Mail size={15} aria-hidden="true" />
                  联系发布者
                </a>
              ) : app.website ? (
                <a href={app.website} target="_blank" rel="noopener noreferrer" className="btn btn--ghost btn--block">
                  <ArrowUpRight size={15} aria-hidden="true" />
                  访问软件官网
                </a>
              ) : null}
              <p className="help-card__hint">
                <Copy size={12} aria-hidden="true" />
                下载前建议复制安装包的 SHA-256，下载后核对文件完整性。
              </p>
            </div>
          </aside>
        </div>
      </section>

      {/* =========================== RELATED =========================== */}
      {related && related.length > 0 ? (
        <section className="section related-section">
          <div className="container">
            <div className="section-head">
              <div className="section-head__main">
                <span className="eyebrow">MORE TO EXPLORE</span>
                <h2 className="section-title">更多软件</h2>
              </div>
              <Link to="/apps" className="section-head__link">
                查看全部软件
                <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            </div>
            <div className="app-grid">
              {related.map((item, index) => (
                <Reveal key={item.id} delay={index * 60} as="div" className="app-grid__item">
                  <AppCard app={item} index={index} />
                </Reveal>
              ))}
            </div>
          </div>
        </section>
      ) : related === null ? (
        <section className="section related-section">
          <div className="container">
            <div className="section-head">
              <div className="section-head__main">
                <span className="eyebrow">MORE TO EXPLORE</span>
                <h2 className="section-title">更多软件</h2>
              </div>
            </div>
            <div className="app-grid" aria-hidden="true">
              <AppCardSkeleton />
              <AppCardSkeleton />
              <AppCardSkeleton />
            </div>
          </div>
        </section>
      ) : null}

      <div className="container detail-back">
        <Link to="/apps" className="btn btn--ghost">
          <ArrowLeft size={15} aria-hidden="true" />
          返回全部软件
        </Link>
      </div>
    </div>
  );
}
