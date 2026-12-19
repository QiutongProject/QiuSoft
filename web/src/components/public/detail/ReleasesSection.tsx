import { useState } from 'react';
import { ArrowUpRight, ChevronDown, Download, ExternalLink, History } from 'lucide-react';
import type { AppDetail, Asset, Release } from '../../../lib/types';
import { assetDownloadUrl } from '../../../lib/api';
import { formatBytes, formatCount, formatDate, shortSha, shortVersion } from '../../../lib/format';
import { PLATFORMS, PlatformIcon } from '../../../lib/platforms';
import { Markdown } from '../../ui/Markdown';

function AssetRow({ asset }: { asset: Asset }) {
  const isExternal = asset.sourceType === 'external';
  const meta: string[] = [];
  if (asset.arch) meta.push(asset.arch);
  if (asset.size !== null) meta.push(formatBytes(asset.size));
  if (asset.fileName) meta.push(asset.fileName);

  return (
    <div className="release-asset">
      <span className="release-asset__icon" aria-hidden="true">
        <PlatformIcon platform={asset.platform} size={18} />
      </span>
      <div className="release-asset__main">
        <p className="release-asset__label">
          {asset.label}
          <span className="release-asset__platform">{PLATFORMS[asset.platform]?.label ?? asset.platform}</span>
        </p>
        <p className="release-asset__meta">
          {meta.length > 0 ? meta.join(' · ') : '外部下载地址'}
          {asset.sha256 ? (
            <>
              {' · '}
              <span className="release-asset__sha" title={asset.sha256}>
                SHA-256 {shortSha(asset.sha256, 10)}
              </span>
            </>
          ) : null}
        </p>
      </div>
      <span className="release-asset__count" title="累计下载次数">
        {formatCount(asset.downloads)} 次下载
      </span>
      <a
        className="btn btn--soft btn--sm release-asset__btn"
        href={assetDownloadUrl(asset.id)}
        target={isExternal ? '_blank' : undefined}
        rel={isExternal ? 'noopener noreferrer' : undefined}
      >
        {isExternal ? <ExternalLink size={14} aria-hidden="true" /> : <Download size={14} aria-hidden="true" />}
        下载
      </a>
    </div>
  );
}

function ReleaseCard({
  release,
  isLatest,
}: {
  release: Release;
  isLatest: boolean;
}) {
  return (
    <article className={`release-card${isLatest ? ' release-card--latest' : ''}`}>
      <div className="release-card__rail" aria-hidden="true">
        <span className="release-card__dot" />
        <span className="release-card__line" />
      </div>
      <div className="release-card__content">
        <div className="release-card__head">
          <div className="release-card__version-row">
            <h3 className="release-card__version">{shortVersion(release.version)}</h3>
            <span className={`pill ${release.channel === 'beta' ? 'pill--beta' : 'pill--stable'}`}>
              {release.channel === 'beta' ? '测试版' : '正式版'}
            </span>
            {isLatest ? <span className="pill pill--outline">最新版本</span> : null}
          </div>
          <time className="release-card__date" dateTime={release.releasedAt}>
            {formatDate(release.releasedAt, 'long')}
          </time>
        </div>
        {release.title ? <p className="release-card__title">{release.title}</p> : null}
        {release.notes ? (
          <Markdown source={release.notes} className="release-card__notes" />
        ) : (
          <p className="release-card__no-notes">本次更新暂无详细说明。</p>
        )}
        <div className="release-card__assets">
          <p className="release-card__assets-label">
            <History size={13} aria-hidden="true" />
            本次发布的安装包
            <span>{release.assets.length}</span>
          </p>
          {release.assets.map((asset) => (
            <AssetRow key={asset.id} asset={asset} />
          ))}
        </div>
      </div>
    </article>
  );
}

export function ReleasesSection({ app }: { app: AppDetail }) {
  const [showAll, setShowAll] = useState(false);
  const releases = app.releases;
  if (releases.length === 0) return null;

  const hasMore = releases.length > 4;
  const visible = showAll ? releases : releases.slice(0, 4);

  return (
    <section className="detail-card detail-releases" id="releases" aria-labelledby="releases-title">
      <div className="detail-card__head detail-card__head--row">
        <div>
          <span className="eyebrow">RELEASES</span>
          <h2 id="releases-title" className="detail-card__title">
            版本记录
          </h2>
        </div>
        <span className="detail-card__count">共 {releases.length} 个版本</span>
      </div>
      <div className="release-list">
        {visible.map((release) => (
          <ReleaseCard key={release.id} release={release} isLatest={app.latestRelease?.id === release.id} />
        ))}
      </div>
      {hasMore ? (
        <div className="release-more">
          <button type="button" className="btn btn--soft" onClick={() => setShowAll((prev) => !prev)}>
            {showAll ? '收起较早的版本' : `展开其余 ${releases.length - 4} 个版本`}
            <ChevronDown size={16} className={showAll ? 'flip-up' : ''} aria-hidden="true" />
          </button>
        </div>
      ) : null}
      {app.website ? (
        <div className="release-external">
        <a href={app.website} target="_blank" rel="noopener noreferrer" className="text-link">
          访问软件官网
          <ArrowUpRight size={14} aria-hidden="true" />
        </a>
        </div>
      ) : null}
    </section>
  );
}
