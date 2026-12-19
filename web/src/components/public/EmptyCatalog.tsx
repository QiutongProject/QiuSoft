import { Link } from 'react-router-dom';
import { ArrowUpRight, Plus, Sparkles } from 'lucide-react';

export function EmptyCatalog({
  title = '第一件作品，正在准备中。',
  description = '站点框架与发布后台都已就绪。发布者添加软件与安装包后，对应的下载页会自动出现在这里。',
  showExplore = true,
}: {
  title?: string;
  description?: string;
  showExplore?: boolean;
}) {
  return (
    <div className="empty-catalog">
      <div className="empty-catalog__art" aria-hidden="true">
        <div className="empty-catalog__window">
          <div className="empty-catalog__window-bar">
            <span />
            <span />
            <span />
          </div>
          <div className="empty-catalog__window-body">
            <div className="empty-catalog__tile empty-catalog__tile--a">
              <Sparkles size={20} />
            </div>
            <div className="empty-catalog__tile empty-catalog__tile--b" />
            <div className="empty-catalog__tile empty-catalog__tile--c" />
            <div className="empty-catalog__tile empty-catalog__tile--d">
              <Plus size={20} />
            </div>
          </div>
        </div>
        <span className="empty-catalog__floating">
          <span className="empty-catalog__floating-dot" />
          Waiting for the first release
        </span>
      </div>
      <div className="empty-catalog__copy">
        <span className="eyebrow">READY WHEN YOU ARE</span>
        <h3>{title}</h3>
        <p>{description}</p>
        <div className="empty-catalog__actions">
          <Link to="/admin" className="btn btn--primary">
            发布第一款软件
            <ArrowUpRight size={16} aria-hidden="true" />
          </Link>
          {showExplore ? (
            <a href="#why" className="btn btn--ghost">
              了解框架能力
            </a>
          ) : (
            <Link to="/" className="btn btn--ghost">
              返回首页
            </Link>
          )}
        </div>
      </div>
    </div>
  );
}
