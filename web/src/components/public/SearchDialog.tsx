import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CornerDownLeft, Loader2, Search, X } from 'lucide-react';
import { publicApi } from '../../lib/api';
import type { AppSummary } from '../../lib/types';
import { useEscape, useLockBodyScroll } from '../../lib/hooks';
import { AppIcon } from '../ui/AppIcon';
import { PlatformIcon } from '../../lib/platforms';

export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [query, setQuery] = useState('');
  const [apps, setApps] = useState<AppSummary[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);
  const navigate = useNavigate();

  useLockBodyScroll(open);
  useEscape(onClose, open);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setError(false);
    setActiveIndex(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 40);
    let active = true;
    setLoading(true);
    publicApi
      .apps()
      .then((data) => {
        if (active) setApps(data.items);
      })
      .catch(() => {
        if (active) setError(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [open]);

  const results = useMemo(() => {
    const all = apps || [];
    const q = query.trim().toLowerCase();
    if (!q) return all.slice(0, 6);
    return all
      .filter((app) =>
        [app.name, app.tagline, app.category, app.developer, app.tags.join(' ')]
          .join(' ')
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 8);
  }, [apps, query]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const node = listRef.current.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    node?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  if (!open) return null;

  const go = (path: string) => {
    onClose();
    navigate(path);
  };

  const submit = () => {
    const q = query.trim();
    if (results[activeIndex]) {
      go(`/apps/${results[activeIndex].slug}`);
      return;
    }
    if (q) go(`/apps?q=${encodeURIComponent(q)}`);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (results.length) setActiveIndex((prev) => (prev + 1) % results.length);
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      if (results.length) setActiveIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      submit();
    }
  };

  const trimmedQuery = query.trim();

  return createPortal(
    <div
      className="search-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="搜索软件"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="search-dialog" onKeyDown={onKeyDown}>
        <div className="search-dialog__bar">
          <Search size={19} aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索软件、分类或标签…"
            aria-label="搜索关键词"
            autoComplete="off"
            spellCheck={false}
          />
          {loading ? <Loader2 size={17} className="spin search-dialog__spinner" aria-hidden="true" /> : null}
          <button type="button" className="icon-btn icon-btn--sm" onClick={onClose} aria-label="关闭搜索">
            <X size={16} />
          </button>
        </div>

        <div className="search-dialog__body" ref={listRef}>
          {error ? (
            <div className="search-dialog__state">
              <p>搜索服务暂时不可用，请稍后再试。</p>
            </div>
          ) : loading && !apps ? (
            <div className="search-dialog__state">
              <Loader2 size={20} className="spin" aria-hidden="true" />
              <p>正在加载软件目录…</p>
            </div>
          ) : results.length === 0 ? (
            <div className="search-dialog__state">
              <span className="search-dialog__empty-icon">
                <Search size={20} aria-hidden="true" />
              </span>
              <p className="search-dialog__state-title">
                {apps && apps.length === 0 ? '站点还没有发布软件' : `没有找到与“${trimmedQuery}”相关的软件`}
              </p>
              <p className="search-dialog__state-desc">
                {apps && apps.length === 0 ? '发布者添加软件后，就可以在这里搜索到。' : '试试更短的关键词，或浏览全部软件。'}
              </p>
              <button type="button" className="btn btn--soft btn--sm" onClick={() => go('/apps')}>
                浏览全部软件
                <ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>
          ) : (
            <>
              <p className="search-dialog__label">
                {trimmedQuery ? `找到 ${results.length} 个结果` : '全部软件'}
              </p>
              {results.map((app, index) => (
                <button
                  key={app.id}
                  type="button"
                  data-index={index}
                  className={`search-result${index === activeIndex ? ' is-active' : ''}`}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => go(`/apps/${app.slug}`)}
                >
                  <AppIcon name={app.name} icon={app.icon} size={40} />
                  <span className="search-result__main">
                    <span className="search-result__name">
                      {app.name}
                      {app.featured ? <span className="tag tag--lime">精选</span> : null}
                    </span>
                    <span className="search-result__tagline">{app.tagline}</span>
                  </span>
                  <span className="search-result__side">
                    {app.platforms.slice(0, 3).map((platform) => (
                      <PlatformIcon key={platform} platform={platform} size={13} />
                    ))}
                    <span className="search-result__cat">{app.category}</span>
                  </span>
                  <ArrowRight size={15} className="search-result__arrow" aria-hidden="true" />
                </button>
              ))}
            </>
          )}
        </div>

        <div className="search-dialog__foot">
          <div className="search-dialog__hints">
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd> 选择
            </span>
            <span>
              <kbd>
                <CornerDownLeft size={11} aria-hidden="true" />
              </kbd>{' '}
              打开
            </span>
            <span>
              <kbd>Esc</kbd> 关闭
            </span>
          </div>
          {trimmedQuery ? (
            <button
              type="button"
              className="search-dialog__all"
              onClick={() => go(`/apps?q=${encodeURIComponent(trimmedQuery)}`)}
            >
              查看全部搜索结果
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          ) : (
            <button type="button" className="search-dialog__all" onClick={() => go('/apps')}>
              浏览全部软件
              <ArrowRight size={13} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
