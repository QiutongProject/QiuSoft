import { Check, Download, ShieldCheck, Sparkles } from 'lucide-react';
import { PLATFORMS } from '../../lib/platforms';

/**
 * Abstract, product-agnostic hero illustration: a generic download card,
 * a verified badge and platform chips. It intentionally does not depict any
 * real product; it visualizes what a QiuSoft download page feels like.
 */
export function HeroArt() {
  const platforms = [PLATFORMS.windows, PLATFORMS.macos, PLATFORMS.linux];

  return (
    <div className="hero-art" aria-hidden="true">
      <div className="hero-art__grid" />
      <div className="hero-art__glow hero-art__glow--cobalt" />
      <div className="hero-art__glow hero-art__glow--lime" />
      <div className="hero-art__orbit" />
      <div className="hero-art__orbit hero-art__orbit--inner" />

      <div className="hero-tile hero-tile--one">
        <Sparkles size={22} />
      </div>
      <div className="hero-card">
        <div className="hero-card__top">
          <span className="hero-card__badge">
            <span className="hero-card__pulse" />
            NEW RELEASE
          </span>
          <span className="hero-card__dots">
            <i />
            <i />
            <i />
          </span>
        </div>

        <div className="hero-card__app">
          <span className="hero-card__icon">
            <Download size={26} strokeWidth={2.4} />
          </span>
          <div className="hero-card__titles">
            <p className="hero-card__name">你的下一款软件</p>
            <p className="hero-card__meta">版本 1.0.0 · 通用安装包</p>
          </div>
          <span className="hero-card__size">34.2 MB</span>
        </div>

        <div className="hero-card__progress">
          <div className="hero-card__progress-head">
            <span>正在下载</span>
            <span className="hero-card__percent">72%</span>
          </div>
          <div className="hero-card__bar">
            <span className="hero-card__bar-fill" />
          </div>
        </div>

        <div className="hero-card__platforms">
          {platforms.map((platform) => (
            <span key={platform.id} className="hero-card__platform">
              {platform.icon(13)}
              {platform.label}
            </span>
          ))}
        </div>
      </div>

      <div className="hero-float hero-float--verified">
        <span className="hero-float__icon hero-float__icon--lime">
          <ShieldCheck size={18} />
        </span>
        <span className="hero-float__text">
          <strong>SHA-256 已校验</strong>
          <em>安装包完整可信</em>
        </span>
        <span className="hero-float__check">
          <Check size={11} strokeWidth={3} />
        </span>
      </div>

      <div className="hero-float hero-float--auto">
        <span className="hero-float__signal">
          <i />
          <i />
          <i />
        </span>
        <span className="hero-float__text">
          <strong>自动识别系统</strong>
          <em>为你匹配对应版本</em>
        </span>
      </div>

      <div className="hero-float hero-float--release">
        <span className="hero-float__version">v1.0.0</span>
        <span className="hero-float__text">
          <strong>正式发布</strong>
          <em>更新日志已同步</em>
        </span>
      </div>
    </div>
  );
}
