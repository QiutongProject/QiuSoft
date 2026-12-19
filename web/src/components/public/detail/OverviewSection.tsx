import type { AppDetail } from '../../../lib/types';
import { Markdown } from '../../ui/Markdown';
import { Check } from 'lucide-react';

export function OverviewSection({ app }: { app: AppDetail }) {
  const hasHighlights = app.highlights.length > 0;
  const hasDescription = app.description.trim().length > 0;
  if (!hasHighlights && !hasDescription) return null;

  return (
    <section className="detail-card" id="overview" aria-labelledby="overview-title">
      <div className="detail-card__head">
        <span className="eyebrow">OVERVIEW</span>
        <h2 id="overview-title" className="detail-card__title">
          软件概览
        </h2>
      </div>

      {hasHighlights ? (
        <ul className="highlights">
          {app.highlights.map((item) => (
            <li key={item} className="highlight">
              <span className="highlight__check" aria-hidden="true">
                <Check size={13} strokeWidth={3} />
              </span>
              <span>{item}</span>
            </li>
          ))}
        </ul>
      ) : null}

      {hasDescription ? (
        <Markdown source={app.description} className="detail-prose" />
      ) : (
        <p className="muted-text">发布者暂未填写详细介绍，你可以直接查看版本记录或前往官网了解更多。</p>
      )}
    </section>
  );
}
