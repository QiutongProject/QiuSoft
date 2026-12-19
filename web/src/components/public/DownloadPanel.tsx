import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Clock,
  Copy,
  Download,
  ExternalLink,
  History,
  ShieldCheck,
} from 'lucide-react';
import type { AppDetail, Asset, Platform, Release } from '../../lib/types';
import { PLATFORM_ORDER } from '../../lib/types';
import { assetDownloadUrl } from '../../lib/api';
import { copyText } from '../../lib/clipboard';
import { formatBytes, shortSha, shortVersion } from '../../lib/format';
import { detectPlatform, PLATFORMS, PlatformIcon } from '../../lib/platforms';
import { useToast } from '../../context/ToastContext';

function orderedPlatforms(assets: Asset[]): Platform[] {
  const present = new Set(assets.map((asset) => asset.platform));
  return PLATFORM_ORDER.filter((platform) => present.has(platform));
}

function initialSelection(app: AppDetail): { releaseId: string; platform: Platform; assetId: string } | null {
  if (app.releases.length === 0) return null;
  const detected = detectPlatform();
  const stable = app.releases.filter((release) => release.channel === 'stable');
  const ordered = [...stable, ...app.releases.filter((release) => release.channel !== 'stable')];
  const release =
    (detected
      ? ordered.find((item) => item.assets.some((asset) => asset.platform === detected))
      : undefined) ||
    ordered[0] ||
    app.releases[0];
  const platforms = orderedPlatforms(release.assets);
  const platform: Platform = detected && platforms.includes(detected) ? detected : platforms[0];
  const asset = release.assets.find((item) => item.platform === platform) || release.assets[0];
  return { releaseId: release.id, platform, assetId: asset.id };
}

function AssetOption({
  asset,
  selected,
  onSelect,
}: {
  asset: Asset;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      className={`asset-option${selected ? ' is-selected' : ''}`}
      onClick={onSelect}
      aria-pressed={selected}
    >
      <span className="asset-option__radio" aria-hidden="true">
        {selected ? <Check size={11} strokeWidth={3.5} /> : null}
      </span>
      <span className="asset-option__main">
        <span className="asset-option__label">{asset.label}</span>
        <span className="asset-option__meta">
          {asset.arch ? `${asset.arch} · ` : ''}
          {asset.sourceType === 'external' ? '外部下载地址' : formatBytes(asset.size)}
        </span>
      </span>
      {asset.sourceType === 'external' ? (
        <ExternalLink size={13} className="asset-option__ext" aria-hidden="true" />
      ) : null}
    </button>
  );
}

export function DownloadPanel({ app }: { app: AppDetail }) {
  const { toast } = useToast();
  const [selection, setSelection] = useState(() => initialSelection(app));
  const [copied, setCopied] = useState(false);
  const detected = useMemo(() => detectPlatform(), []);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(timer);
  }, [copied]);

  if (app.releases.length === 0 || !selection) {
    return (
      <div className="download-panel download-panel--empty" id="download">
        <span className="download-panel__empty-icon" aria-hidden="true">
          <Clock size={24} />
        </span>
        <h2>安装包正在准备中</h2>
        <p>发布者还没有上传可下载的安装包，请稍后再来看看。</p>
        {app.website ? (
          <a href={app.website} target="_blank" rel="noopener noreferrer" className="btn btn--soft btn--block">
            先去看看官网
            <ExternalLink size={15} aria-hidden="true" />
          </a>
        ) : null}
      </div>
    );
  }

  const release: Release =
    app.releases.find((item) => item.id === selection.releaseId) || app.releases[0];
  const platforms = orderedPlatforms(release.assets);
  const assetsForPlatform = release.assets.filter((asset) => asset.platform === selection.platform);
  const asset = assetsForPlatform.find((item) => item.id === selection.assetId) || assetsForPlatform[0];
  const platformMeta = PLATFORMS[selection.platform];
  const isExternal = asset.sourceType === 'external';
  const href = assetDownloadUrl(asset.id);
  const isLatest = app.latestRelease?.id === release.id;
  const autoMatched = detected === selection.platform && platformMeta;

  const selectPlatform = (platform: Platform) => {
    const nextAssets = release.assets.filter((item) => item.platform === platform);
    if (nextAssets.length === 0) return;
    setSelection({ releaseId: release.id, platform, assetId: nextAssets[0].id });
  };

  const selectAsset = (assetId: string) => {
    setSelection((prev) => (prev ? { ...prev, assetId } : prev));
  };

  const copyHash = async () => {
    if (!asset.sha256) return;
    const ok = await copyText(asset.sha256);
    if (ok) {
      setCopied(true);
      toast('success', 'SHA-256 已复制', '你可以用它核对下载后的安装包。');
    } else {
      toast('error', '复制失败', '请手动选择并复制校验值。');
    }
  };

  return (
    <div className="download-panel" id="download">
      <div className="download-panel__head">
        <div>
          <p className="download-panel__eyebrow">DOWNLOAD</p>
          <h2 className="download-panel__title">获取 {app.name}</h2>
        </div>
        <div className="download-panel__version">
          <span className="download-panel__vnum">{shortVersion(release.version)}</span>
          <span className={`pill ${release.channel === 'beta' ? 'pill--beta' : 'pill--stable'}`}>
            {release.channel === 'beta' ? '测试版' : '正式版'}
          </span>
        </div>
      </div>

      <div className="download-panel__platforms" role="group" aria-label="选择操作系统">
        {platforms.map((platform) => (
          <button
            key={platform}
            type="button"
            className={`platform-tab${selection.platform === platform ? ' is-active' : ''}`}
            onClick={() => selectPlatform(platform)}
            aria-pressed={selection.platform === platform}
          >
            <PlatformIcon platform={platform} size={15} />
            {PLATFORMS[platform].label}
          </button>
        ))}
      </div>

      {autoMatched ? (
        <p className="download-panel__hint">
          <Check size={13} strokeWidth={3} aria-hidden="true" />
          已根据你的设备自动选择 {platformMeta.label} 版本
        </p>
      ) : null}

      {assetsForPlatform.length > 1 ? (
        <div className="asset-options" role="group" aria-label="选择安装包">
          <p className="asset-options__label">选择安装包</p>
          {assetsForPlatform.map((item) => (
            <AssetOption
              key={item.id}
              asset={item}
              selected={item.id === asset.id}
              onSelect={() => selectAsset(item.id)}
            />
          ))}
        </div>
      ) : (
        <div className="asset-single">
          <span className="asset-single__icon" aria-hidden="true">
            <PlatformIcon platform={asset.platform} size={17} />
          </span>
          <div className="asset-single__main">
            <p className="asset-single__label">{asset.label}</p>
            <p className="asset-single__meta">
              {asset.arch ? `${asset.arch} · ` : ''}
              {isExternal ? '外部下载地址' : formatBytes(asset.size)}
            </p>
          </div>
        </div>
      )}

      <a
        className="btn btn--primary btn--xl download-panel__cta"
        href={href}
        target={isExternal ? '_blank' : undefined}
        rel={isExternal ? 'noopener noreferrer' : undefined}
        onClick={() => {
          if (isExternal) {
            toast('info', '即将前往外部下载地址', '下载将由外部站点提供，请注意核对文件来源。');
          } else {
            toast('success', '下载即将开始', `${asset.label} · ${formatBytes(asset.size)}`);
          }
        }}
      >
        {isExternal ? <ExternalLink size={19} aria-hidden="true" /> : <Download size={19} aria-hidden="true" />}
        {isExternal ? '前往外部下载' : `下载 ${platformMeta.label} 版本`}
      </a>

      {asset.sha256 ? (
        <button
          type="button"
          className="download-panel__sha"
          onClick={() => void copyHash()}
          title="点击复制完整 SHA-256"
        >
          <ShieldCheck size={14} aria-hidden="true" />
          <span className="download-panel__sha-label">SHA-256</span>
          <code>{shortSha(asset.sha256, 18)}</code>
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
        </button>
      ) : (
        <p className="download-panel__sha download-panel__sha--plain">
          <ShieldCheck size={14} aria-hidden="true" />
          外部下载地址由发布者提供，请核对来源后下载。
        </p>
      )}

      <div className="download-panel__foot">
        <a href="#releases" className="download-panel__more">
          <History size={14} aria-hidden="true" />
          {isLatest ? `查看全部 ${app.releases.length} 个版本` : `查看版本记录（${app.releases.length}）`}
        </a>
        {app.license ? <span className="download-panel__license">{app.license}</span> : null}
      </div>
    </div>
  );
}
