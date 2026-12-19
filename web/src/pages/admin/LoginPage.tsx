import { useEffect, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Eye,
  EyeOff,
  Loader2,
  LockKeyhole,
  User,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSite } from '../../context/SiteContext';
import { getErrorMessage } from '../../lib/format';
import { useDocumentMeta } from '../../lib/hooks';
import { Logo } from '../../components/ui/Logo';
import { ThemeToggle } from '../../components/ui/ThemeToggle';

const HIGHLIGHTS = [
  { no: '01', title: '上传安装包', desc: '自动记录文件大小与 SHA-256 指纹' },
  { no: '02', title: '整理版本', desc: '正式版与测试版分开管理，更新说明清晰留档' },
  { no: '03', title: '发布上线', desc: '下载页、软件目录与更新日志自动同步' },
];

export function LoginPage() {
  const { loading, authenticated, login } = useAuth();
  const { settings } = useSite();
  const navigate = useNavigate();
  const location = useLocation();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useDocumentMeta(`发布者登录 · ${settings.siteName}`);

  const fromState = (location.state as { from?: string } | null)?.from;
  const from = fromState && fromState.startsWith('/admin') && fromState !== '/admin/login' ? fromState : '/admin';

  useEffect(() => {
    setError(null);
  }, [username, password]);

  if (!loading && authenticated) {
    return <Navigate to={from} replace />;
  }

  if (loading) {
    return (
      <div className="login-loading">
        <Logo />
        <Loader2 size={20} className="spin" aria-hidden="true" />
        <span>正在检查登录状态…</span>
      </div>
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (submitting) return;
    if (!username.trim() || !password) {
      setError('请输入用户名和密码。');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await login(username.trim(), password);
      navigate(from, { replace: true });
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="login-page">
      <aside className="login-showcase">
        <div className="login-showcase__grid" aria-hidden="true" />
        <div className="login-showcase__glow" aria-hidden="true" />
        <div className="login-showcase__top">
          <Logo to="/" className="logo--on-dark" />
          <Link to="/" className="login-showcase__back">
            返回网站
            <ArrowUpRight size={15} aria-hidden="true" />
          </Link>
        </div>

        <div className="login-showcase__body">
          <span className="eyebrow eyebrow--light">PUBLISHER STUDIO</span>
          <h1>
            发布，
            <br />
            从一个<span className="login-showcase__mark">好页面</span>开始。
          </h1>
          <p>
            登录 QiuSoft 发布者后台，管理软件、版本与安装包。
            <br />
            每一次发布，都会自动生成一个现代、可信的下载页。
          </p>
          <ul className="login-showcase__list">
            {HIGHLIGHTS.map((item) => (
              <li key={item.no}>
                <span className="login-showcase__no">{item.no}</span>
                <span className="login-showcase__li-text">
                  <strong>{item.title}</strong>
                  <em>{item.desc}</em>
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="login-showcase__foot">
          <span>QiuSoft Studio</span>
          <span>为独立软件而生的发布工作台</span>
        </div>

        <div className="login-showcase__chips" aria-hidden="true">
          <span>v1.0.0</span>
          <span>SHA-256</span>
          <span>Published</span>
        </div>
      </aside>

      <main className="login-panel">
        <div className="login-panel__top">
          <Link to="/" className="login-panel__back">
            <ArrowLeft size={15} aria-hidden="true" />
            返回网站首页
          </Link>
          <ThemeToggle />
        </div>

        <div className="login-panel__inner">
          <div className="login-card">
            <div className="login-card__mobile-logo">
              <Logo />
            </div>
            <span className="eyebrow">WELCOME BACK</span>
            <h2>登录发布者后台</h2>
            <p className="login-card__sub">输入管理员账号与密码，继续管理你的软件发布。</p>

            {error ? (
              <div className="form-alert form-alert--error" role="alert">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{error}</span>
              </div>
            ) : null}

            <form className="login-form" onSubmit={onSubmit} noValidate>
              <label className="field">
                <span className="field__label">用户名</span>
                <span className="input-wrap">
                  <User size={16} className="input-wrap__icon" aria-hidden="true" />
                  <input
                    type="text"
                    name="username"
                    value={username}
                    onChange={(event) => setUsername(event.target.value)}
                    placeholder="请输入管理员用户名"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    autoFocus
                    disabled={submitting}
                    required
                  />
                </span>
              </label>

              <label className="field">
                <span className="field__label">密码</span>
                <span className="input-wrap">
                  <LockKeyhole size={16} className="input-wrap__icon" aria-hidden="true" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    name="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    placeholder="请输入登录密码"
                    autoComplete="current-password"
                    disabled={submitting}
                    required
                  />
                  <button
                    type="button"
                    className="input-wrap__action"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? '隐藏密码' : '显示密码'}
                    tabIndex={-1}
                  >
                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                  </button>
                </span>
              </label>

              <button type="submit" className="btn btn--primary btn--lg btn--block login-form__submit" disabled={submitting}>
                {submitting ? <Loader2 size={17} className="spin" aria-hidden="true" /> : null}
                {submitting ? '正在登录…' : '登录后台'}
                {!submitting ? <ArrowRight size={17} aria-hidden="true" /> : null}
              </button>
            </form>

            <p className="login-card__hint">
              <LockKeyhole size={13} aria-hidden="true" />
              仅限站点发布者使用，登录状态会通过安全 Cookie 保存在当前浏览器中。
            </p>
          </div>

          <p className="login-panel__foot">
            © {new Date().getFullYear()} {settings.siteName} · Powered by QiuSoft
          </p>
        </div>
      </main>
    </div>
  );
}
