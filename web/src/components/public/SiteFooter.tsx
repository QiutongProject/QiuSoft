import { Link } from 'react-router-dom';
import { ArrowUpRight, Mail, Music2, Search } from 'lucide-react';
import { SiGithub } from 'react-icons/si';
import { Logo } from '../ui/Logo';
import { useSite } from '../../context/SiteContext';

export function SiteFooter({ onOpenSearch }: { onOpenSearch: () => void }) {
  const { settings } = useSite();
  const year = new Date().getFullYear();
  const hasContact = Boolean(settings.contactEmail || settings.contactGithub || settings.contactDouyin);

  return (
    <footer className="site-footer">
      <div className="container">
        <div className="site-footer__top">
          <div className="site-footer__brand">
            <Logo className="logo--footer" />
            <p className="site-footer__note">{settings.footerNote || '用心打磨的软件，值得被认真下载。'}</p>
            <p className="site-footer__tag">{settings.tagline}</p>
          </div>
          <div className="site-footer__cols">
            <div className="site-footer__col">
              <h3>探索</h3>
              <Link to="/apps">全部软件</Link>
              <Link to="/updates">更新日志</Link>
              <button type="button" onClick={onOpenSearch}>
                <Search size={13} aria-hidden="true" />
                搜索软件
              </button>
            </div>
            <div className="site-footer__col">
              <h3>发布者</h3>
              <Link to="/admin">管理后台</Link>
              <Link to="/admin/guide">扩展指南</Link>
            </div>
            <div className="site-footer__col">
              <h3>联系</h3>
              {settings.contactEmail ? (
                <a href={`mailto:${settings.contactEmail}`}>
                  <Mail size={13} aria-hidden="true" />
                  {settings.contactEmail}
                </a>
              ) : null}
              {settings.contactGithub ? (
                <a
                  href={`https://github.com/${encodeURIComponent(settings.contactGithub)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <SiGithub size={13} aria-hidden="true" />
                  <span>站长GitHub：{settings.contactGithub}</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
              ) : null}
              {settings.contactDouyin ? (
                <a
                  href={`https://www.douyin.com/search/${encodeURIComponent(settings.contactDouyin)}?type=user`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <Music2 size={13} aria-hidden="true" />
                  <span>抖音：{settings.contactDouyin}</span>
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
              ) : null}
              {!hasContact ? <span className="site-footer__muted">暂未填写联系方式</span> : null}
              {settings.icp ? (
                <a href="https://beian.miit.gov.cn/" target="_blank" rel="noopener noreferrer">
                  {settings.icp}
                  <ArrowUpRight size={12} aria-hidden="true" />
                </a>
              ) : null}
            </div>
          </div>
        </div>
        <div className="site-footer__bottom">
          <span>
            © {year} {settings.siteName}. All rights reserved.
          </span>
          <span className="site-footer__built">
            Powered by <strong>QiuSoft</strong> · 为独立软件而生的发布框架
          </span>
        </div>
      </div>
    </footer>
  );
}
