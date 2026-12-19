import { Link } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Compass } from 'lucide-react';
import { useSite } from '../../context/SiteContext';
import { useDocumentMeta } from '../../lib/hooks';

export function NotFoundPage() {
  const { settings } = useSite();
  useDocumentMeta(`页面未找到 · ${settings.siteName}`);

  return (
    <section className="not-found">
      <div className="not-found__bg" aria-hidden="true" />
      <div className="container not-found__inner">
        <div className="not-found__art" aria-hidden="true">
          <span className="not-found__code">404</span>
          <span className="not-found__badge">
            <Compass size={20} />
          </span>
        </div>
        <span className="eyebrow">LOST IN THE DOCK</span>
        <h1>这条路好像走不通。</h1>
        <p>你访问的页面不存在，或者已经被移走了。回到首页，或者去软件目录逛逛。</p>
        <div className="not-found__actions">
          <Link to="/" className="btn btn--primary">
            <ArrowLeft size={16} aria-hidden="true" />
            返回首页
          </Link>
          <Link to="/apps" className="btn btn--soft">
            浏览全部软件
            <ArrowRight size={16} aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
