import type { ReactNode } from 'react';
import { SiAndroid, SiApple, SiLinux } from 'react-icons/si';
import { Globe, Package, Smartphone } from 'lucide-react';
import type { Platform } from './types';
import { PLATFORM_ORDER } from './types';

export interface PlatformMeta {
  id: Platform;
  label: string;
  shortLabel: string;
  tint: string;
  icon: (size: number) => ReactNode;
}

function WindowsGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M3 4.6 10.7 3.5v8.2H3V4.6Zm8.9-1.25L21 2v9.7h-9.1V3.35ZM3 12.9h7.7v8.2L3 20.05V12.9Zm8.9 0H21V22l-9.1-1.3v-7.8Z" />
    </svg>
  );
}

/**
 * Platform registry — the single place that knows how a platform looks.
 * To support a new platform: add it to `Platform` in `types.ts`, add its id to
 * `PLATFORM_ORDER`, and register its label, tint and icon here. Cards, filters,
 * download selectors, release forms and the detail page all pick it up automatically.
 */
export const PLATFORMS: Record<Platform, PlatformMeta> = {
  windows: {
    id: 'windows',
    label: 'Windows',
    shortLabel: 'Windows',
    tint: '#0b6bcb',
    icon: (size) => <WindowsGlyph size={size} />,
  },
  macos: {
    id: 'macos',
    label: 'macOS',
    shortLabel: 'macOS',
    tint: '#5b5f66',
    icon: (size) => <SiApple size={size} aria-hidden="true" />,
  },
  linux: {
    id: 'linux',
    label: 'Linux',
    shortLabel: 'Linux',
    tint: '#b06a00',
    icon: (size) => <SiLinux size={size} aria-hidden="true" />,
  },
  android: {
    id: 'android',
    label: 'Android',
    shortLabel: 'Android',
    tint: '#1a8f55',
    icon: (size) => <SiAndroid size={size} aria-hidden="true" />,
  },
  ios: {
    id: 'ios',
    label: 'iOS',
    shortLabel: 'iOS',
    tint: '#6b6f76',
    icon: (size) => <Smartphone size={size} aria-hidden="true" />,
  },
  web: {
    id: 'web',
    label: 'Web',
    shortLabel: 'Web',
    tint: '#2447ff',
    icon: (size) => <Globe size={size} aria-hidden="true" />,
  },
  other: {
    id: 'other',
    label: '其他平台',
    shortLabel: '其他',
    tint: '#6b6f64',
    icon: (size) => <Package size={size} aria-hidden="true" />,
  },
};

export const PLATFORM_LIST: PlatformMeta[] = PLATFORM_ORDER.map((id) => PLATFORMS[id]);

export function isPlatform(value: string): value is Platform {
  return (PLATFORM_ORDER as string[]).includes(value);
}

export function PlatformIcon({
  platform,
  size = 16,
  className,
}: {
  platform: Platform;
  size?: number;
  className?: string;
}) {
  const meta = PLATFORMS[platform] ?? PLATFORMS.other;
  return (
    <span
      className={`platform-glyph${className ? ` ${className}` : ''}`}
      style={{ color: `var(--platform-tint, ${meta.tint})`, ['--platform-tint' as string]: meta.tint }}
      aria-hidden="true"
    >
      {meta.icon(size)}
    </span>
  );
}

/** Detect the visitor's current platform from the browser (best effort). */
export function detectPlatform(): Platform | null {
  if (typeof navigator === 'undefined') return null;
  const ua = navigator.userAgent || '';
  const platformHint = (navigator as Navigator & { userAgentData?: { platform?: string } }).userAgentData
    ?.platform;
  const haystack = `${platformHint || ''} ${ua}`.toLowerCase();
  if (/android/.test(haystack)) return 'android';
  if (/iphone|ipad|ipod/.test(haystack)) return 'ios';
  if (/win/.test(haystack)) return 'windows';
  if (/mac/.test(haystack)) return 'macos';
  if (/linux|x11|cros/.test(haystack)) return 'linux';
  return null;
}
