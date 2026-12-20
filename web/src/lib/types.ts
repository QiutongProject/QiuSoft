export type Platform = 'windows' | 'macos' | 'linux' | 'android' | 'ios' | 'web' | 'other';
export type Channel = 'stable' | 'beta';
export type AppStatus = 'draft' | 'published';
export type AssetSourceType = 'file' | 'external' | 'oss';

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

export const DEFAULT_SETTINGS: SiteSettings = {
  siteName: 'QiuSoft',
  tagline: '发现值得安装的好软件',
  description: '一个为独立软件而生的发布与下载站。浏览软件、选择平台、下载最新版本。',
  heroBadge: '独立软件 · 精心挑选 · 安全下载',
  heroTitle: '好软件，值得被认真下载。',
  heroSubtitle:
    '这里收录我开发的软件与工具。每一款都经过整理与校验，选择你的平台，一键获取最新版本。',
  announcement: '',
  footerNote: '用心打磨的软件，值得被认真下载。',
  icp: '',
  contactEmail: '',
  contactGithub: '',
  contactDouyin: '',
  contactDouyinUrl: '',
  contactQq: '',
};

export interface Asset {
  id: string;
  releaseId: string;
  platform: Platform;
  arch: string;
  label: string;
  fileName: string | null;
  sourceType: AssetSourceType;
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
  kind: 'image' | 'package';
  originalName: string;
  mime: string;
  size: number;
  sha256: string;
  createdAt: string;
  url: string | null;
}

/** Ticket returned by POST /api/admin/oss/upload-url for a direct browser PUT. */
export interface OssUploadTicket {
  id: string;
  objectKey: string;
  uploadUrl: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: string;
}

/** Completed OSS package upload (POST /api/admin/oss/complete). */
export interface OssUpload {
  id: string;
  kind: 'package';
  provider: 'oss';
  originalName: string;
  size: number;
  sha256: string;
  objectKey: string;
  createdAt: string;
}

export interface OssStatus {
  enabled: boolean;
  /** True when a custom OSS download domain is configured, so APKs can use OSS too. */
  apkEnabled?: boolean;
}

export interface UpdateItem {
  id: string;
  version: string;
  channel: Channel;
  title: string;
  notes: string;
  releasedAt: string;
  createdAt: string;
  app: {
    id: string;
    slug: string;
    name: string;
    icon: string | null;
    tagline: string;
    category: string;
  };
  assetCount: number;
  platforms: Platform[];
}

export interface AdminUser {
  username: string;
}

export interface AuthLimits {
  maxUploadMb: number;
  maxImageMb: number;
}

export interface AdminStats {
  apps: { total: number; published: number; drafts: number };
  releases: number;
  downloads: {
    total: number;
    last7Days: number;
    byDay: Array<{ date: string; count: number }>;
  };
  storage: { bytes: number; uploads: number };
  recentApps: AppSummary[];
}

export interface AppInput {
  name: string;
  slug: string;
  tagline: string;
  description: string;
  category: string;
  tags: string[];
  icon: string | null;
  developer: string;
  website: string | null;
  license: string | null;
  highlights: string[];
  screenshots: string[];
  status: AppStatus;
  featured: boolean;
}

export interface AssetInput {
  id?: string;
  platform: Platform;
  arch: string;
  label: string;
  sourceType: AssetSourceType;
  uploadId?: string;
  /** Completed OSS upload id; required for a new OSS asset, optional when keeping an existing OSS asset by id. */
  ossUploadId?: string;
  url?: string;
}

export interface ReleaseInput {
  version: string;
  channel: Channel;
  title: string;
  notes: string;
  releasedAt: string;
  assets: AssetInput[];
}

export const CATEGORY_SUGGESTIONS = [
  '效率工具',
  '开发工具',
  '系统工具',
  '影音娱乐',
  '设计创作',
  '网络工具',
  '学习教育',
  '其他',
];

export const PLATFORM_ORDER: Platform[] = ['windows', 'macos', 'linux', 'android', 'ios', 'web', 'other'];
