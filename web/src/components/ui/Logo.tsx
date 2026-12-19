import { Link } from 'react-router-dom';

export function LogoMark({ size = 34 }: { size?: number }) {
  return (
    <span className="logo-mark" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 32 32" width={size * 0.66} height={size * 0.66} fill="none">
        <path
          d="M16 5.5v13.2m0 0 5.2-5.2M16 18.7l-5.2-5.2"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <path
          d="M7.5 21.8v1.7a3 3 0 0 0 3 3h11a3 3 0 0 0 3-3v-1.7"
          stroke="currentColor"
          strokeWidth="3.2"
          strokeLinecap="round"
          opacity="0.95"
        />
      </svg>
    </span>
  );
}

export function Logo({
  to = '/',
  size = 34,
  className = '',
  suffix,
}: {
  to?: string;
  size?: number;
  className?: string;
  suffix?: string;
}) {
  return (
    <Link to={to} className={`logo ${className}`} aria-label="QiuSoft 首页">
      <LogoMark size={size} />
      <span className="logo-text">
        <span className="logo-word">QiuSoft</span>
        {suffix ? <span className="logo-suffix">{suffix}</span> : null}
      </span>
    </Link>
  );
}
