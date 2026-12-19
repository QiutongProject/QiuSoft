import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Download, LayoutGrid, Search, SearchX, X } from 'lucide-react';
import { useSite } from '../../context/SiteContext';
import { publicApi } from '../../lib/api';
import type { AppSummary, Platform } from '../../lib/types';
import { PLATFORM_ORDER } from '../../lib/types';
import { formatCount, getErrorMessage } from '../../lib/format';
import { isPlatform, PLATFORMS, PlatformIcon } from '../../lib/platforms';
import { useDocumentMeta } from '../../lib/hooks';
import { AppCard } from '../../components/public/AppCard';
import { AppCardSkeleton } from '../../components/public/AppCardSkeleton';
import { EmptyCatalog } from '../../components/public/EmptyCatalog';

type SortKey = 'updated' | 'downloads' | 'newest' | 'name';

const SORT_OPTIONS: Array<{ value: SortKey; label: string }> = [
  { value: 'updated', label: '最近更新' },
  { value: 'downloads', label: '下载最多' },
  { value: 'newest', label: '最新上架' },
  { value: 'name', label: '名称排序' },
];

function asSort(value: string | null): SortKey {
  return SORT_OPTIONS.some((option) => option.value === value) ? (value as SortKey) : 'updated';
}

export function AppsPage() {
  const { settings } = useSite();
  const [searchParams, setSearchParams] = useSearchParams();
  const [apps, setApps] = useState<AppSummary[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const q = searchParams.get('q') || '';
  const category = searchParams.get('category') || '';
  const platformParam = searchParams.get('platform') || '';
  const platform: Platform | '' = isPlatform(platformParam) ? platformParam : '';
  const sort = asSort(searchParams.get('sort'));
  const [searchText, setSearchText] = useState(q);

  useDocumentMeta(`全部软件 · ${settings.siteName}`, `浏览 ${settings.siteName} 发布的全部软件与下载。`);

  useEffect(() => {
    setSearchText(q);
  }, [q]);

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

  const updateParams = (patch: Record<string, string | null>, replace = true) => {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    setSearchParams(next, { replace });
  };

  const clearFilters = () => {
    setSearchText('');
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const categories = useMemo(() => {
    const counts = new Map<string, number>();
    for (const app of apps || []) counts.set(app.category, (counts.get(app.category) || 0) + 1);
    return Array.from(counts.entries())
      .map(([name, count]) => ({ name, count }))
      .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
  }, [apps]);

  const platforms = useMemo(() => {
    const present = new Set<Platform>();
    for (const app of apps || []) for (const p of app.platforms) present.add(p);
    return PLATFORM_ORDER.filter((p) => present.has(p));
  }, [apps]);

  const filtered = useMemo(() => {
    if (!apps) return [];
    const needle = q.trim().toLowerCase();
    const list = apps.filter((app) => {
      if (category && app.category !== category) return false;
      if (platform && !app.platforms.includes(platform)) return false;
      if (needle) {
        const haystack = [app.name, app.tagline, app.category, app.developer, ...app.tags]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(needle)) return false;
      }
      return true;
    });
    return list.sort((a, b) => {
      switch (sort) {
        case 'downloads':
          return b.downloads - a.downloads || b.updatedAt.localeCompare(a.updatedAt);
        case 'newest':
          return b.createdAt.localeCompare(a.createdAt);
        case 'name':
          return a.name.localeCompare(b.name, 'zh-CN');
        default:
          return b.updatedAt.localeCompare(a.updatedAt);
      }
    });
  }, [apps, q, category, platform, sort]);

  const hasFilters = Boolean(q.trim() || category || platform || sort !== 'updated');
  const totalDownloads = useMemo(() => (apps || []).reduce((sum, app) => sum + app.downloads, 0), [apps]);
  const totalPlatforms = platforms.length;

  return (
    <div className="apps-page">
      <section className="page-hero">
        <div className="page-hero__bg" aria-hidden="true" />
        <div className="container page-hero__inner">
          <div className="page-hero__copy">
            <nav className="crumbs" aria-label="面包屑导航">
              <Link to="/">首页</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">全部软件</span>
            </nav>
            <span className="eyebrow">ALL SOFTWARE</span>
            <h1 className="page-hero__title">全部软件</h1>
            <p className="page-hero__desc">
              按分类、平台或关键词找到需要的软件，进入下载页获取最新版本与历史版本。
            </p>
          </div>
          {apps && apps.length > 0 ? (
            <div className="page-hero__stats" aria-label="目录概况">
              <div className="page-hero__stat">
                <span className="page-hero__stat-value">{apps.length}</span>
                <span className="page-hero__stat-label">款软件</span>
              </div>
              <div className="page-hero__stat">
                <span className="page-hero__stat-value">{totalPlatforms}</span>
                <span className="page-hero__stat-label">个平台</span>
              </div>
              <div className="page-hero__stat">
                <span className="page-hero__stat-value">{formatCount(totalDownloads)}</span>
                <span className="page-hero__stat-label">次下载</span>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <section className="section apps-section">
        <div className="container">
          {error ? (
            <div className="state-card state-card--error" role="alert">
              <p className="state-card__title">软件目录暂时没有加载出来</p>
              <p className="state-card__desc">{error}</p>
              <button type="button" className="btn btn--soft btn--sm" onClick={() => setReloadKey((k) => k + 1)}>
                重新加载
              </button>
            </div>
          ) : apps === null ? (
            <>
              <div className="catalog-toolbar catalog-toolbar--skeleton" aria-hidden="true">
                <span className="skeleton skeleton--search" />
                <span className="skeleton skeleton--chips" />
              </div>
              <div className="app-grid">
                {Array.from({ length: 6 }).map((_, index) => (
                  <AppCardSkeleton key={index} />
                ))}
              </div>
            </>
          ) : apps.length === 0 ? (
            <EmptyCatalog showExplore={false} />
          ) : (
            <>
              <div className="catalog-toolbar">
                <div className="catalog-toolbar__row">
                  <label className="search-field">
                    <Search size={18} aria-hidden="true" />
                    <input
                      type="search"
                      value={searchText}
                      onChange={(event) => {
                        const value = event.target.value;
                        setSearchText(value);
                        updateParams({ q: value.trim() ? value : null });
                      }}
                      placeholder="搜索软件名称、简介、标签…"
                      aria-label="搜索软件"
                    />
                    {searchText ? (
                      <button
                        type="button"
                        className="search-field__clear"
                        onClick={() => {
                          setSearchText('');
                          updateParams({ q: null });
                        }}
                        aria-label="清空搜索"
                      >
                        <X size={15} />
                      </button>
                    ) : null}
                  </label>
                  <label className="select-field">
                    <span className="select-field__label">排序</span>
                    <select
                      value={sort}
                      onChange={(event) => updateParams({ sort: event.target.value === 'updated' ? null : event.target.value })}
                      aria-label="排序方式"
                    >
                      {SORT_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>

                <div className="filter-row">
                  <span className="filter-row__label">分类</span>
                  <div className="filter-chips">
                    <button
                      type="button"
                      className={`filter-chip${category === '' ? ' is-active' : ''}`}
                      onClick={() => updateParams({ category: null })}
                    >
                      全部
                      <span>{apps.length}</span>
                    </button>
                    {categories.map((item) => (
                      <button
                        key={item.name}
                        type="button"
                        className={`filter-chip${category === item.name ? ' is-active' : ''}`}
                        onClick={() => updateParams({ category: category === item.name ? null : item.name })}
                      >
                        {item.name}
                        <span>{item.count}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {platforms.length > 0 ? (
                  <div className="filter-row">
                    <span className="filter-row__label">平台</span>
                    <div className="filter-chips">
                      <button
                        type="button"
                        className={`filter-chip filter-chip--platform${platform === '' ? ' is-active' : ''}`}
                        onClick={() => updateParams({ platform: null })}
                      >
                        <LayoutGrid size={13} aria-hidden="true" />
                        全部平台
                      </button>
                      {platforms.map((item) => (
                        <button
                          key={item}
                          type="button"
                          className={`filter-chip filter-chip--platform${platform === item ? ' is-active' : ''}`}
                          onClick={() => updateParams({ platform: platform === item ? null : item })}
                        >
                          <PlatformIcon platform={item} size={13} />
                          {PLATFORMS[item].label}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="result-bar">
                <p className="result-bar__count">
                  {hasFilters ? '筛选结果' : '全部软件'}
                  <strong>{filtered.length}</strong>
                  <span>款</span>
                  {q.trim() ? (
                    <span className="result-bar__query">
                      关键词「{q.trim()}」
                    </span>
                  ) : null}
                </p>
                {hasFilters ? (
                  <button type="button" className="link-btn" onClick={clearFilters}>
                    <X size={14} aria-hidden="true" />
                    清除筛选
                  </button>
                ) : (
                  <span className="result-bar__hint">
                    <Download size={13} aria-hidden="true" />
                    共 {formatCount(totalDownloads)} 次下载
                  </span>
                )}
              </div>

              {filtered.length === 0 ? (
                <div className="empty-filter">
                  <span className="empty-filter__icon" aria-hidden="true">
                    <SearchX size={26} />
                  </span>
                  <h3>没有找到匹配的软件</h3>
                  <p>换一个关键词，或者减少一些筛选条件再试试。</p>
                  <button type="button" className="btn btn--primary" onClick={clearFilters}>
                    清除全部筛选
                  </button>
                </div>
              ) : (
                <div className="app-grid">
                  {filtered.map((app, index) => (
                    <div key={app.id} className="app-grid__item app-grid__item--static">
                      <AppCard app={app} index={index} />
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  );
}
