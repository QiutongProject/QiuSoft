import { Link } from 'react-router-dom';
import { ArrowUpRight, Download, Sparkles } from 'lucide-react';
import type { AppSummary } from '../../lib/types';
import { formatCount, shortVersion } from '../../lib/format';
import { PLATFORMS, PlatformIcon } from '../../lib/platforms';
import { AppIcon } from '../ui/AppIcon';

export function AppCard({ app, index = 0 }: { app: AppSummary; index?: number }) {
  const version = app.latestRelease ? shortVersion(app.latestRelease.version) : '即将发布';
  const visiblePlatforms = app.platforms.slice(0, 4);
  const extraPlatforms = app.platforms.length - visiblePlatforms.length;

  return (
    <article className={`app-card${app.featured ? ' app-card--featured' : ''}`} style={{ animationDelay: `${index * 45}ms` }}>
      <Link to={`/apps/${app.slug}`} className="app-card__link" aria-label={`查看 ${app.name} 的下载页`}>
        <div className="app-card__head">
          <AppIcon name={app.name} icon={app.icon} size={62} />
          <div className="app-card__head-side">
            <span className="app-card__category">{app.category}</span>
            {app.featured ? (
              <span className="app-card__featured">
                <Sparkles size={12} aria-hidden="true" />
                精选
              </span>
            ) : null}
          </div>
        </div>

        <div className="app-card__body">
          <h3 className="app-card__name">{app.name}</h3>
          <p className="app-card__tagline">{app.tagline}</p>
        </div>

        {app.tags.length > 0 ? (
          <div className="app-card__tags">
            {app.tags.slice(0, 3).map((tag) => (
              <span key={tag} className="app-card__tag">
                {tag}
              </span>
            ))}
          </div>
        ) : null}

        <div className="app-card__foot">
          <div className="app-card__platforms" aria-label={`支持 ${app.platforms.map((p) => PLATFORMS[p]?.label ?? p).join('、')}`}>
            {visiblePlatforms.length > 0 ? (
              visiblePlatforms.map((platform) => (
                <span key={platform} className="app-card__platform" title={PLATFORMS[platform]?.label}>
                  <PlatformIcon platform={platform} size={15} />
                </span>
              ))
            ) : (
              <span className="app-card__platform app-card__platform--empty">待发布</span>
            )}
            {extraPlatforms > 0 ? <span className="app-card__platform-more">+{extraPlatforms}</span> : null}
          </div>
          <div className="app-card__stats">
            <span className="app-card__version">{version}</span>
            <span className="app-card__stat">
              <Download size={12} aria-hidden="true" />
              {formatCount(app.downloads)}
            </span>
          </div>
          <span className="app-card__arrow" aria-hidden="true">
            <ArrowUpRight size={18} />
          </span>
        </div>
      </Link>
    </article>
  );
}
