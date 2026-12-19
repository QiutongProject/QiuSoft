import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  BadgeCheck,
  Check,
  Download,
  History,
  Layers,
  MousePointerClick,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useSite } from '../../context/SiteContext';
import { publicApi } from '../../lib/api';
import type { AppSummary } from '../../lib/types';
import { DEFAULT_SETTINGS, PLATFORM_ORDER } from '../../lib/types';
import { formatCount, getErrorMessage } from '../../lib/format';
import { PLATFORMS, PlatformIcon } from '../../lib/platforms';
import { useDocumentMeta } from '../../lib/hooks';
import { HeroArt } from '../../components/public/HeroArt';
import { AppCard } from '../../components/public/AppCard';
import { AppCardSkeleton } from '../../components/public/AppCardSkeleton';
import { EmptyCatalog } from '../../components/public/EmptyCatalog';
import { Reveal } from '../../components/ui/Reveal';

function HeroTitle({ title }: { title: string }) {
  const raw = (title || DEFAULT_SETTINGS.heroTitle).trim();
  const parts = raw
    .split(/[，,]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const firstLine = parts.length > 1 ? `${parts.slice(0, -1).join('，')}，` : '';
  const last = parts[parts.length - 1] || raw;
  const match = /^(.*?)([。.!！?？]+)?$/.exec(last);
  const core = match?.[1] || last;
  const punct = match?.[2] || '';
  return (
    <h1 className="hero__title">
      {firstLine ? (
        <>
          {firstLine}
          <br />
        </>
      ) : null}
      <span className="hero__marker">{core}</span>
      {punct}
    </h1>
  );
}

export function HomePage() {
  const { settings } = useSite();
  const [apps, setApps] = useState<AppSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [query, setQuery] = useState('');
  const navigate = useNavigate();

  useDocumentMeta(
    `${settings.siteName || DEFAULT_SETTINGS.siteName} · ${settings.tagline || DEFAULT_SETTINGS.tagline}`,
    settings.description,
  );

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    publicApi
      .apps(controller.signal)
      .then((data) => setApps(data.items))
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setError(getErrorMessage(err));
      });
    return () => controller.abort();
  }, [reloadKey]);

  const featured = useMemo(() => {
    if (!apps) return [];
    return [...apps]
      .sort((a, b) => {
        if (a.featured !== b.featured) return a.featured ? -1 : 1;
        return b.updatedAt.localeCompare(a.updatedAt);
      })
      .slice(0, 6);
  }, [apps]);

  const categories = useMemo(() => {
    if (!apps) return [];
    const counts = new Map<string, number>();
    for (const app of apps) counts.set(app.category, (counts.get(app.category) || 0) + 1);
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
  }, [apps]);

  const totalDownloads = useMemo(() => (apps || []).reduce((sum, app) => sum + app.downloads, 0), [apps]);

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    const q = query.trim();
    navigate(q ? `/apps?q=${encodeURIComponent(q)}` : '/apps');
  };

  const title = settings.heroTitle || DEFAULT_SETTINGS.heroTitle;
  const badge = settings.heroBadge || DEFAULT_SETTINGS.heroBadge;
  const subtitle = settings.heroSubtitle || DEFAULT_SETTINGS.heroSubtitle;

  return (
    <>
      {/* ============================== HERO ============================== */}
      <section className="hero">
        <div className="hero__bg" aria-hidden="true" />
        <div className="container hero__inner">
          <div className="hero__copy">
            {badge ? (
              <p className="hero__badge">
                <span className="hero__badge-dot" aria-hidden="true" />
                {badge}
              </p>
            ) : null}
            <HeroTitle title={title} />
            {subtitle ? <p className="hero__subtitle">{subtitle}</p> : null}

            <form className="hero-search" onSubmit={onSearch} role="search">
              <Search size={19} className="hero-search__icon" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="搜索软件、分类或标签…"
                aria-label="搜索软件"
                autoComplete="off"
              />
              <button type="submit" className="btn btn--primary hero-search__btn">
                搜索
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            </form>

            {apps && categories.length > 0 ? (
              <div className="hero__quick" aria-label="热门分类">
                <span className="hero__quick-label">热门分类</span>
                {categories.slice(0, 5).map((category) => (
                  <Link
                    key={category.name}
                    to={`/apps?category=${encodeURIComponent(category.name)}`}
                    className="hero__quick-chip"
                  >
                    {category.name}
                    <span>{category.count}</span>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="hero__quick hero__quick--static" aria-label="支持的平台">
                <span className="hero__quick-label">支持平台</span>
                {PLATFORM_ORDER.slice(0, 6).map((platform) => (
                  <span key={platform} className="hero__quick-platform">
                    <PlatformIcon platform={platform} size={13} />
                    {PLATFORMS[platform].label}
                  </span>
                ))}
              </div>
            )}

            <ul className="hero__meta">
              <li>
                <BadgeCheck size={16} aria-hidden="true" />
                官方发布
              </li>
              <li>
                <ShieldCheck size={16} aria-hidden="true" />
                SHA-256 校验
              </li>
              <li>
                <Layers size={16} aria-hidden="true" />
                多平台下载
              </li>
            </ul>
          </div>

          <div className="hero__visual">
            <HeroArt />
          </div>
        </div>
      </section>

      {/* ============================ CATALOG ============================ */}
      <section className="section catalog-preview" id="catalog">
        <div className="container">
          <div className="section-head">
            <div className="section-head__main">
              <span className="eyebrow">CURATED SOFTWARE</span>
              <h2 className="section-title">值得一试的软件</h2>
              <p className="section-desc">
                {apps && apps.length > 0
                  ? `已收录 ${apps.length} 款软件${totalDownloads > 0 ? `，累计 ${formatCount(totalDownloads)} 次下载` : ''}。每一款都附有版本记录与安装包信息。`
                  : '这里会展示站点发布的全部软件。精选、分类与下载入口都会自动生成。'}
              </p>
            </div>
            {apps && apps.length > 0 ? (
              <Link to="/apps" className="section-head__link">
                查看全部软件
                <ArrowUpRight size={16} aria-hidden="true" />
              </Link>
            ) : null}
          </div>

          {error ? (
            <div className="state-card state-card--error" role="alert">
              <p className="state-card__title">软件目录暂时没有加载出来</p>
              <p className="state-card__desc">{error}</p>
              <button type="button" className="btn btn--soft btn--sm" onClick={() => setReloadKey((k) => k + 1)}>
                重新加载
              </button>
            </div>
          ) : apps === null ? (
            <div className="app-grid" aria-label="正在加载软件目录">
              <AppCardSkeleton />
              <AppCardSkeleton />
              <AppCardSkeleton />
            </div>
          ) : apps.length === 0 ? (
            <EmptyCatalog />
          ) : (
            <>
              {categories.length > 1 ? (
                <div className="home-cats" aria-label="按分类浏览">
                  <Link to="/apps" className="home-cat home-cat--active">
                    全部
                    <span>{apps.length}</span>
                  </Link>
                  {categories.map((category) => (
                    <Link
                      key={category.name}
                      to={`/apps?category=${encodeURIComponent(category.name)}`}
                      className="home-cat"
                    >
                      {category.name}
                      <span>{category.count}</span>
                    </Link>
                  ))}
                </div>
              ) : null}
              <div className="app-grid">
                {featured.map((app, index) => (
                  <Reveal key={app.id} delay={index * 60} as="div" className="app-grid__item">
                    <AppCard app={app} index={index} />
                  </Reveal>
                ))}
              </div>
              <div className="catalog-preview__foot">
                <Link to="/apps" className="btn btn--soft">
                  浏览全部软件
                  <ArrowRight size={16} aria-hidden="true" />
                </Link>
              </div>
            </>
          )}
        </div>
      </section>

      {/* ============================== WHY =============================== */}
      <section className="section why-section" id="why">
        <div className="container">
          <div className="section-head section-head--center">
            <div className="section-head__main">
              <span className="eyebrow">WHY QIUSOFT</span>
              <h2 className="section-title">下载，也可以很安心。</h2>
              <p className="section-desc section-desc--center">
                不只是把文件放上来。从版本记录到安装包指纹，每个细节都为「放心下载」而设计。
              </p>
            </div>
          </div>

          <div className="why-grid">
            <Reveal className="why-card why-card--wide">
              <div className="why-card__copy">
                <span className="why-card__icon">
                  <ShieldCheck size={20} aria-hidden="true" />
                </span>
                <h3>每个安装包，都有据可查</h3>
                <p>系统会自动记录安装包的大小与 SHA-256 指纹，下载前即可核对，文件是否完整一目了然。</p>
              </div>
              <div className="why-visual why-visual--hash" aria-hidden="true">
                <div className="why-hash__row">
                  <span className="why-hash__label">SHA-256</span>
                  <span className="why-hash__value">9f2c4e1a…8b71e</span>
                  <span className="why-hash__ok">
                    <Check size={12} strokeWidth={3} />
                    已记录
                  </span>
                </div>
                <div className="why-hash__row why-hash__row--muted">
                  <span className="why-hash__label">文件大小</span>
                  <span className="why-hash__value">34.2 MB</span>
                </div>
                <div className="why-hash__row why-hash__row--muted">
                  <span className="why-hash__label">下载次数</span>
                  <span className="why-hash__value">1,284</span>
                </div>
              </div>
            </Reveal>

            <Reveal className="why-card" delay={80}>
              <div className="why-card__copy">
                <span className="why-card__icon">
                  <History size={20} aria-hidden="true" />
                </span>
                <h3>版本历史，清晰可查</h3>
                <p>正式版与测试版分开标记，每一次更新都完整留档。</p>
              </div>
              <div className="why-visual why-visual--timeline" aria-hidden="true">
                <div className="why-timeline__item is-current">
                  <span className="why-timeline__dot" />
                  <div>
                    <strong>v2.1.0</strong>
                    <em>正式版 · 最新</em>
                  </div>
                </div>
                <div className="why-timeline__item">
                  <span className="why-timeline__dot" />
                  <div>
                    <strong>v2.0.2</strong>
                    <em>正式版</em>
                  </div>
                </div>
                <div className="why-timeline__item">
                  <span className="why-timeline__dot" />
                  <div>
                    <strong>v2.0.0</strong>
                    <em>正式版</em>
                  </div>
                </div>
              </div>
            </Reveal>

            <Reveal className="why-card" delay={60}>
              <div className="why-card__copy">
                <span className="why-card__icon">
                  <Layers size={20} aria-hidden="true" />
                </span>
                <h3>多平台，一个页面</h3>
                <p>Windows、macOS、Linux 与移动端，统一下载入口。</p>
              </div>
              <div className="why-visual why-visual--platforms" aria-hidden="true">
                {PLATFORM_ORDER.slice(0, 6).map((platform) => (
                  <span key={platform} className="why-platform">
                    <PlatformIcon platform={platform} size={14} />
                    {PLATFORMS[platform].label}
                  </span>
                ))}
              </div>
            </Reveal>

            <Reveal className="why-card why-card--wide" delay={120}>
              <div className="why-card__copy">
                <span className="why-card__icon">
                  <MousePointerClick size={20} aria-hidden="true" />
                </span>
                <h3>为你的设备，先选好版本</h3>
                <p>下载页会尝试识别访客的操作系统，自动选中对应安装包；没有匹配项时，也可以手动切换平台与历史版本。</p>
              </div>
              <div className="why-visual why-visual--detect" aria-hidden="true">
                <div className="why-detect__top">
                  <span className="why-detect__pulse" />
                  检测到你的设备
                </div>
                <div className="why-detect__options">
                  <span className="why-detect__option is-active">
                    <PlatformIcon platform="windows" size={14} />
                    Windows
                    <Check size={13} strokeWidth={3} />
                  </span>
                  <span className="why-detect__option">
                    <PlatformIcon platform="macos" size={14} />
                    macOS
                  </span>
                  <span className="why-detect__option">
                    <PlatformIcon platform="linux" size={14} />
                    Linux
                  </span>
                </div>
              </div>
            </Reveal>
          </div>
        </div>
      </section>

      {/* ============================== CTA =============================== */}
      <section className="section publisher-cta-section">
        <div className="container">
          <Reveal className="publisher-cta">
            <div className="publisher-cta__bg" aria-hidden="true" />
            <div className="publisher-cta__copy">
              <span className="eyebrow eyebrow--light">FOR PUBLISHERS</span>
              <h2>
                有软件要发布？
                <br />
                给它一个值得打开的下载页。
              </h2>
              <p>登录发布者后台，填写软件信息、上传安装包，几分钟内完成上架。模板会为你的每一款软件自动生成下载页。</p>
              <div className="publisher-cta__actions">
                <Link to="/admin" className="btn btn--lime btn--lg">
                  进入发布者后台
                  <ArrowUpRight size={17} aria-hidden="true" />
                </Link>
                <Link to="/admin/guide" className="btn btn--ghost-light btn--lg">
                  了解扩展方式
                </Link>
              </div>
            </div>
            <div className="publisher-cta__art" aria-hidden="true">
              <div className="publisher-cta__sheet publisher-cta__sheet--back">
                <span className="skeleton-line" />
                <span className="skeleton-line skeleton-line--short" />
              </div>
              <div className="publisher-cta__sheet publisher-cta__sheet--mid">
                <span className="publisher-cta__sheet-label">RELEASE</span>
                <div className="publisher-cta__sheet-title">
                  <span className="publisher-cta__icon">
                    <Sparkles size={18} />
                  </span>
                  <div>
                    <strong>新版本已就绪</strong>
                    <em>填写信息 · 上传安装包 · 发布上线</em>
                  </div>
                </div>
                <div className="publisher-cta__sheet-row">
                  <span>
                    <Download size={13} /> 安装包
                  </span>
                  <span className="publisher-cta__sheet-badge">已校验</span>
                </div>
              </div>
              <span className="publisher-cta__badge">
                <Sparkles size={13} />
                发布即上线
              </span>
            </div>
          </Reveal>
        </div>
      </section>
    </>
  );
}
