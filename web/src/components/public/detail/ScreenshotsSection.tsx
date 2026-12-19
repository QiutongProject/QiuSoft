import { useState } from 'react';
import { createPortal } from 'react-dom';
import { X, ZoomIn } from 'lucide-react';
import type { AppDetail } from '../../../lib/types';
import { useEscape, useLockBodyScroll } from '../../../lib/hooks';

export function ScreenshotsSection({ app }: { app: AppDetail }) {
  const [active, setActive] = useState<number | null>(null);
  const shots = app.screenshots;

  useLockBodyScroll(active !== null);
  useEscape(() => setActive(null), active !== null);

  if (shots.length === 0) return null;

  return (
    <section className="detail-card" id="screenshots" aria-labelledby="screenshots-title">
      <div className="detail-card__head detail-card__head--row">
        <div>
          <span className="eyebrow">PREVIEW</span>
          <h2 id="screenshots-title" className="detail-card__title">
            界面预览
          </h2>
        </div>
        <span className="detail-card__count">{shots.length} 张</span>
      </div>
      <div className={`gallery${shots.length === 1 ? ' gallery--single' : ''}`}>
        {shots.map((src, index) => (
          <button
            key={`${src}-${index}`}
            type="button"
            className="gallery__item"
            onClick={() => setActive(index)}
            aria-label={`查看第 ${index + 1} 张预览图`}
          >
            <img src={src} alt={`${app.name} 预览图 ${index + 1}`} loading="lazy" referrerPolicy="no-referrer" />
            <span className="gallery__zoom" aria-hidden="true">
              <ZoomIn size={16} />
            </span>
          </button>
        ))}
      </div>

      {active !== null
        ? createPortal(
            <div
              className="lightbox"
              role="dialog"
              aria-modal="true"
              aria-label={`${app.name} 预览图`}
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) setActive(null);
              }}
            >
              <button
                type="button"
                className="lightbox__close"
                onClick={() => setActive(null)}
                aria-label="关闭预览"
              >
                <X size={20} />
              </button>
              <img
                className="lightbox__img"
                src={shots[active]}
                alt={`${app.name} 预览图 ${active + 1}`}
                referrerPolicy="no-referrer"
              />
              <span className="lightbox__counter">
                {active + 1} / {shots.length}
              </span>
            </div>,
            document.body,
          )
        : null}
    </section>
  );
}
