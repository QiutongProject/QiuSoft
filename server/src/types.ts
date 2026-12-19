/**
 * Shared API/domain types for QiuSoft. These mirror docs/API.md exactly.
 */

export const PLATFORMS = ['windows', 'macos', 'linux', 'android', 'ios', 'web', 'other'] as const;
export type Platform = (typeof PLATFORMS)[number];

export const CHANNELS = ['stable', 'beta'] as const;
export type Channel = (typeof CHANNELS)[number];

export const APP_STATUSES = ['draft', 'published'] as const;
export type AppStatus = (typeof APP_STATUSES)[number];

export type UploadKind = 'image' | 'package';

export interface SiteSettings {
  siteName: string;
  tagline: string;
  description: string;
  heroBadge: string;
  heroTitle: string;
  heroSubtitle: string;
  announcement: string;
  footerNote: string;
  icp: string;
  contactEmail: string;
  contactGithub: string;
  contactDouyin: string;
  contactDouyinUrl: string;
  contactQq: string;
}

export const DEFAULT_SETTINGS: Readonly<SiteSettings> = Object.freeze({
  siteName: 'QiuSoft',
  tagline: '发现值得安装的好软件',
  description: '一个为独立软件而生的发布与下载站。浏览软件、选择平台、下载最新版本。',
  heroBadge: '独立软件 · 精心挑选 · 安全下载',
  heroTitle: '好软件，值得被认真下载。',
  heroSubtitle: '这里收录我开发的软件与工具。每一款都经过整理与校验，选择你的平台，一键获取最新版本。',
  announcement: '',
  footerNote: '用心打磨的软件，值得被认真下载。',
  icp: '',
  contactEmail: '',
  contactGithub: '',
  contactDouyin: '',
  contactDouyinUrl: '',
  contactQq: '',
});

export const SETTINGS_KEYS = [
  'siteName',
  'tagline',
  'description',
  'heroBadge',
  'heroTitle',
  'heroSubtitle',
  'announcement',
  'footerNote',
  'icp',
  'contactEmail',
  'contactGithub',
  'contactDouyin',
  'contactDouyinUrl',
  'contactQq',
] as const;

export const SETTINGS_LIMITS: Readonly<Record<keyof SiteSettings, { min: number; max: number }>> = Object.freeze({
  siteName: { min: 1, max: 40 },
  tagline: { min: 0, max: 80 },
  description: { min: 0, max: 300 },
  heroBadge: { min: 0, max: 60 },
  heroTitle: { min: 0, max: 80 },
  heroSubtitle: { min: 0, max: 240 },
  announcement: { min: 0, max: 240 },
  footerNote: { min: 0, max: 200 },
  icp: { min: 0, max: 80 },
  contactEmail: { min: 0, max: 120 },
  contactGithub: { min: 0, max: 39 },
  contactDouyin: { min: 0, max: 40 },
  contactDouyinUrl: { min: 0, max: 300 },
  contactQq: { min: 0, max: 12 },
});

export interface Asset {
  id: string;
  releaseId: string;
  platform: Platform;
  arch: string;
  label: string;
  fileName: string | null;
  sourceType: 'file' | 'external' | 'oss';
  url: string | null;
  size: number | null;
  sha256: string | null;
  downloads: number;
  sortOrder: number;
  createdAt: string;
}

export interface Release {
  id: string;
  appId: string;
  version: string;
  channel: Channel;
  title: string;
  notes: string;
  releasedAt: string;
  createdAt: string;
  updatedAt: string;
  assets: Asset[];
}

export interface LatestRelease {
  id: string;
  version: string;
  channel: Channel;
  releasedAt: string;
}

export interface AppSummary {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  category: string;
  tags: string[];
  icon: string | null;
  developer: string;
  status: AppStatus;
  featured: boolean;
  createdAt: string;
  updatedAt: string;
  downloads: number;
  releaseCount: number;
  latestRelease: LatestRelease | null;
  platforms: Platform[];
}

export interface AppDetail extends AppSummary {
  description: string;
  website: string | null;
  license: string | null;
  highlights: string[];
  screenshots: string[];
  releases: Release[];
}

export interface Upload {
  id: string;
  kind: UploadKind;
  originalName: string;
  mime: string;
  size: number;
  sha256: string;
  createdAt: string;
  url: string | null;
}

export interface AdminUser {
  username: string;
}

export interface Limits {
  maxUploadMb: number;
  maxImageMb: number;
}

export function isPlatform(value: unknown): value is Platform {
  return typeof value === 'string' && (PLATFORMS as readonly string[]).includes(value);
}

export function isChannel(value: unknown): value is Channel {
  return typeof value === 'string' && (CHANNELS as readonly string[]).includes(value);
}

export function isAppStatus(value: unknown): value is AppStatus {
  return typeof value === 'string' && (APP_STATUSES as readonly string[]).includes(value);
}
