import { useEffect, useMemo, useState, type CSSProperties } from 'react';

const PALETTES: Array<{ from: string; to: string; ink: string; glow: string }> = [
  { from: '#2447ff', to: '#7f9bff', ink: '#ffffff', glow: 'rgba(36, 71, 255, 0.35)' },
  { from: '#ff7a45', to: '#ffc14d', ink: '#2a1607', glow: 'rgba(255, 122, 69, 0.35)' },
  { from: '#0e9f7a', to: '#7ef0c2', ink: '#06261d', glow: 'rgba(14, 159, 122, 0.32)' },
  { from: '#6d36e8', to: '#d5b6ff', ink: '#ffffff', glow: 'rgba(109, 54, 232, 0.32)' },
  { from: '#171a15', to: '#3c4337', ink: '#d8ff5f', glow: 'rgba(17, 19, 15, 0.35)' },
  { from: '#e0264f', to: '#ff8a9e', ink: '#ffffff', glow: 'rgba(224, 38, 79, 0.32)' },
  { from: '#0684a6', to: '#6fe3ff', ink: '#04232d', glow: 'rgba(6, 132, 166, 0.32)' },
];

function hashString(value: string): number {
  let hash = 0;
  for (let i = 0; i < value.length; i += 1) {
    hash = (hash * 31 + value.charCodeAt(i)) >>> 0;
  }
  return hash;
}

function monogram(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'S';
  const first = Array.from(cleaned)[0];
  if (/[\u3400-\u9fff]/.test(first)) {
    return Array.from(cleaned).slice(0, 2).join('');
  }
  const words = cleaned.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    return `${Array.from(words[0])[0]}${Array.from(words[1])[0]}`.toUpperCase();
  }
  return Array.from(cleaned.replace(/[^a-zA-Z0-9]/g, '') || cleaned)
    .slice(0, 2)
    .join('')
    .toUpperCase();
}

export function AppIcon({
  name,
  icon,
  size = 56,
  className = '',
}: {
  name: string;
  icon?: string | null;
  size?: number;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [icon]);

  const palette = useMemo(() => PALETTES[hashString(name || 'QiuSoft') % PALETTES.length], [name]);
  const letters = useMemo(() => monogram(name), [name]);

  const style = {
    '--icon-size': `${size}px`,
    '--icon-glow': palette.glow,
    background: `linear-gradient(145deg, ${palette.from}, ${palette.to})`,
    color: palette.ink,
  } as CSSProperties;

  return (
    <span
      className={`app-icon${className ? ` ${className}` : ''}`}
      style={style}
      role="img"
      aria-label={`${name} 图标`}
    >
      {icon && !failed ? (
        <img
          src={icon}
          alt=""
          loading="lazy"
          draggable={false}
          onError={() => setFailed(true)}
        />
      ) : (
        <>
          <span className="app-icon__decor" aria-hidden="true" />
          <span className="app-icon__mono" aria-hidden="true">
            {letters}
          </span>
        </>
      )}
    </span>
  );
}
