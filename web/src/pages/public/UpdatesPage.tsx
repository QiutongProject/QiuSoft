import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Clock,
  History,
  Sparkles,
} from 'lucide-react';
import { useSite } from '../../context/SiteContext';
import { publicApi } from '../../lib/api';
import type { UpdateItem } from '../../lib/types';
import { formatDate, formatMonth, getErrorMessage, shortVersion } from '../../lib/format';
import { PLATFORMS, PlatformIcon } from '../../lib/platforms';
import { useDocumentMeta } from '../../lib/hooks';
import { AppIcon } from '../../components/ui/AppIcon';
import { Markdown } from '../../components/ui/Markdown';
import { Reveal } from '../../components/ui/Reveal';

function UpdateCard({ item }: { item: UpdateItem }) {
  const notes = item.notes || '';
  const long = notes.length > 360 || notes.split('\n').length > 7;
  const [expanded, setExpanded] = useState(false);
  const title = item.title || `发布 ${shortVersion(item.version)}`;

  return (
    <article className="update-card">
      <div className="update-card__head">
        <Link to={`/apps/${item.app.slug}`} className="update-card__app">
          <AppIcon name={item.app.name} icon={item.app.icon} size={44} />
          <span className="update-card__app-text">
            <span className="update-card__app-name">{item.app.name}</span>
            <span className="update-card__app-cat">{item.app.category}</span>
          </span>
        </Link>
        <time className="update-card__date" dateTime={item.releasedAt}>
          <Clock size={13} aria-hidden="true" />
          {formatDate(item.releasedAt, 'long')}
        </time>
      </div>

      <div className="update-card__title-row">
        <Link to={`/apps/${item.app.slug}#releases`} className="update-card__version">
          {shortVersion(item.version)}
        </Link>
        <span className={`pill ${item.channel === 'beta' ? 'pill--beta' : 'pill--stable'}`}>
          {item.channel === 'beta' ? '测试版' : '正式版'}
        </span>
        <h3 className="update-card__title">{title}</h3>
      </div>

      {notes ? (
        <div className={`update-card__notes${long && !expanded ? ' is-clamped' : ''}`}>
          <Markdown source={notes} />
          {long && !expanded ? <span className="update-card__fade" aria-hidden="true" /> : null}
        </div>
      ) : (
        <p className="update-card__no-notes">本次更新暂无详细说明。</p>
      )}

      {long ? (
        <button type="button" className="update-card__expand link-btn" onClick={() => setExpanded((prev) => !prev)}>
          {expanded ? '收起说明' : '展开完整说明'}
          <ChevronDown size={14} className={expanded ? 'flip-up' : ''} aria-hidden="true" />
        </button>
      ) : null}

      <div className="update-card__foot">
        <div className="update-card__platforms">
          {item.platforms.slice(0, 5).map((platform) => (
            <span key={platform} className="update-card__platform" title={PLATFORMS[platform].label}>
              <PlatformIcon platform={platform} size={14} />
              {PLATFORMS[platform].shortLabel}
            </span>
          ))}
          <span className="update-card__assets">
            {item.assetCount} 个安装包
          </span>
        </div>
        <Link to={`/apps/${item.app.slug}`} className="btn btn--soft btn--sm">
          查看下载页
          <ArrowRight size={14} aria-hidden="true" />
        </Link>
      </div>
    </article>
  );
}

export function UpdatesPage() {
  const { settings } = useSite();
  const [items, setItems] = useState<UpdateItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useDocumentMeta(`更新日志 · ${settings.siteName}`, `查看 ${settings.siteName} 全部软件的最新版本与更新说明。`);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    publicApi
      .updates(40, controller.signal)
      .then((data) => setItems(data.items))
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setError(getErrorMessage(err));
      });
    return () => controller.abort();
  }, [reloadKey]);

  const groups = useMemo(() => {
    const map = new Map<string, UpdateItem[]>();
    for (const item of items || []) {
      const month = formatMonth(item.releasedAt);
      const list = map.get(month);
      if (list) list.push(item);
      else map.set(month, [item]);
    }
    return Array.from(map.entries());
  }, [items]);

  const appCount = useMemo(() => new Set((items || []).map((item) => item.app.id)).size, [items]);

  return (
    <div className="updates-page">
      <section className="page-hero page-hero--updates">
        <div className="page-hero__bg" aria-hidden="true" />
        <div className="container page-hero__inner">
          <div className="page-hero__copy">
            <nav className="crumbs" aria-label="面包屑导航">
              <Link to="/">首页</Link>
              <span aria-hidden="true">/</span>
              <span aria-current="page">更新日志</span>
            </nav>
            <span className="eyebrow">CHANGELOG</span>
            <h1 className="page-hero__title">更新日志</h1>
            <p className="page-hero__desc">
              所有软件的新版本、改进与修复，按时间汇总在这里。每一次更新，都值得被记录。
            </p>
          </div>
          {items && items.length > 0 ? (
            <div className="page-hero__stats" aria-label="更新概况">
              <div className="page-hero__stat">
                <span className="page-hero__stat-value">{items.length}</span>
                <span className="page-hero__stat-label">条更新</span>
              </div>
              <div className="page-hero__stat">
                <span className="page-hero__stat-value">{appCount}</span>
                <span className="page-hero__stat-label">款软件</span>
              </div>
            </div>
          ) : null}
        </div>
      </section>

      <section className="section updates-section">
        <div className="container">
          {error ? (
            <div className="state-card state-card--error" role="alert">
              <p className="state-card__title">更新日志暂时没有加载出来</p>
              <p className="state-card__desc">{error}</p>
              <button type="button" className="btn btn--soft btn--sm" onClick={() => setReloadKey((k) => k + 1)}>
                重新加载
              </button>
            </div>
          ) : items === null ? (
            <div className="updates-skeleton" aria-hidden="true">
              {Array.from({ length: 3 }).map((_, index) => (
                <div key={index} className="update-card update-card--skeleton">
                  <div className="update-card__head">
                    <span className="skeleton skeleton--icon-sm" />
                    <span className="skeleton skeleton--pill" />
                  </div>
                  <span className="skeleton skeleton--title" />
                  <span className="skeleton skeleton--line" />
                  <span className="skeleton skeleton--line skeleton--short" />
                </div>
              ))}
            </div>
          ) : items.length === 0 ? (
            <div className="empty-updates">
              <span className="empty-updates__icon" aria-hidden="true">
                <History size={28} />
              </span>
              <span className="eyebrow">NO UPDATES YET</span>
              <h2>还没有更新记录</h2>
              <p>发布软件并添加版本后，更新日志会自动汇总在这里。先去发布第一款软件吧。</p>
              <div className="empty-updates__actions">
                <Link to="/admin" className="btn btn--primary">
                  去发布软件
                  <ArrowUpRight size={16} aria-hidden="true" />
                </Link>
                <Link to="/apps" className="btn btn--soft">
                  浏览全部软件
                </Link>
              </div>
            </div>
          ) : (
            <div className="updates-timeline">
              {groups.map(([month, groupItems]) => (
                <div key={month} className="update-group">
                  <div className="update-group__side">
                    <h2 className="update-group__month">{month}</h2>
                    <span className="update-group__count">{groupItems.length} 条更新</span>
                  </div>
                  <div className="update-group__list">
                    {groupItems.map((item, index) => (
                      <Reveal key={item.id} delay={index * 50}>
                        <UpdateCard item={item} />
                      </Reveal>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {items && items.length > 0 ? (
        <div className="container updates-more">
          <Link to="/apps" className="btn btn--soft">
            <Sparkles size={15} aria-hidden="true" />
            去软件目录看看
            <ArrowRight size={15} aria-hidden="true" />
          </Link>
        </div>
      ) : null}
    </div>
  );
}
