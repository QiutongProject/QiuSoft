/**
 * Input validation & normalization. Every function throws ApiError(400,
 * VALIDATION_ERROR) with a human-readable Chinese message and a `details`
 * object `{ field?, message }` on failure.
 */
import { validationError } from './errors.js';
import {
  APP_STATUSES,
  CHANNELS,
  PLATFORMS,
  SETTINGS_KEYS,
  SETTINGS_LIMITS,
  isAppStatus,
  isChannel,
  isPlatform,
  type AppStatus,
  type Channel,
  type Platform,
  type SiteSettings,
} from './types.js';

type Obj = Record<string, unknown>;

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID_V4 = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
const MEDIA_PATH_RE = new RegExp(`^/api/media/(${UUID_V4})$`, 'i');
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const EMAIL_RE =
  /^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;
// GitHub usernames: 1-39 chars, letters/digits/hyphens, may not start or end with a hyphen.
const GITHUB_USERNAME_RE = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/;
// Douyin ID (抖音号): letters, digits, underscore, dot or hyphen, 1-40 chars.
const DOUYIN_ID_RE = /^[A-Za-z0-9_.-]{1,40}$/;
// QQ number: 5-12 digits, no leading zero.
const QQ_RE = /^[1-9][0-9]{4,11}$/;
// Direct Douyin profile homepage: HTTPS on douyin.com / v.douyin.com / iesdouyin.com only.
const DOUYIN_URL_RE =
  /^https:\/\/(?:(?:www|v)\.)?douyin\.com\/\S+$|^https:\/\/www\.iesdouyin\.com\/\S+$/i;

const SETTINGS_LABELS: Record<keyof SiteSettings, string> = {
  siteName: '站点名称',
  tagline: '标语',
  description: '站点描述',
  heroBadge: '首页徽标',
  heroTitle: '首页标题',
  heroSubtitle: '首页副标题',
  announcement: '公告',
  footerNote: '页脚文案',
  icp: '备案号',
  contactEmail: '联系邮箱',
  contactGithub: '站长 GitHub',
  contactDouyin: '抖音号',
  contactDouyinUrl: '抖音主页链接',
  contactQq: 'QQ 号',
};

/* ------------------------------------------------------------------ */
/* Generic helpers                                                     */
/* ------------------------------------------------------------------ */

export function expectPlainObject(value: unknown, what = '请求体'): Obj {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw validationError(`${what}必须是 JSON 对象`);
  }
  return value as Obj;
}

function has(obj: Obj, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** Read the first string value of an Express query param (arrays/objects ignored). */
export function queryString(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    for (const item of value) if (typeof item === 'string') return item;
  }
  return undefined;
}

/* ------------------------------------------------------------------ */
/* Scalars                                                             */
/* ------------------------------------------------------------------ */

function readText(value: unknown, field: string, label: string, min: number, max: number): string {
  if (typeof value !== 'string') throw validationError(`${label}必须是字符串`, field);
  const s = value.trim();
  if (s.length < min) {
    throw validationError(min === 1 ? `${label}不能为空` : `${label}至少需要 ${min} 个字符`, field);
  }
  if (s.length > max) throw validationError(`${label}不能超过 ${max} 个字符`, field);
  return s;
}

export function validateSlug(value: unknown): string {
  if (typeof value !== 'string') throw validationError('slug 必须是字符串', 'slug');
  const s = value.trim();
  if (s.length < 2 || s.length > 48 || !SLUG_RE.test(s)) {
    throw validationError('slug 需为 2-48 位小写字母、数字或单个连字符（不能以连字符开头或结尾）', 'slug');
  }
  return s;
}

export function isValidDateString(value: string): boolean {
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1000 || y > 9999) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

export function isValidEmail(value: string): boolean {
  if (value.length > 120 || !EMAIL_RE.test(value)) return false;
  const local = value.slice(0, value.lastIndexOf('@'));
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  return true;
}

export function todayUtc(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function validateHttpUrl(value: string, field: string, label: string): string {
  const s = value.trim();
  if (s.length === 0) throw validationError(`${label}不能为空`, field);
  if (s.length > 2048) throw validationError(`${label}不能超过 2048 个字符`, field);
  // eslint-disable-next-line no-control-regex
  if (/[\s\u0000-\u001f\u007f]/.test(s)) throw validationError(`${label}不能包含空白或控制字符`, field);
  const lower = s.toLowerCase();
  if (lower.startsWith('javascript:') || lower.startsWith('data:') || lower.startsWith('vbscript:')) {
    throw validationError(`${label}只支持 http(s) 链接`, field);
  }
  let parsed: URL;
  try {
    parsed = new URL(s);
  } catch {
    throw validationError(`${label}必须是合法的 http(s) 链接`, field);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw validationError(`${label}只支持 http(s) 链接`, field);
  }
  if (!parsed.hostname) throw validationError(`${label}必须是合法的 http(s) 链接`, field);
  if (parsed.username || parsed.password) throw validationError(`${label}不能包含用户名或密码`, field);
  return s;
}

/** Parse a `/api/media/<uuid>` reference; returns normalized lowercase path or null. */
function parseMediaPath(value: string): string | null {
  const m = MEDIA_PATH_RE.exec(value);
  if (!m) return null;
  return `/api/media/${(m[1] ?? '').toLowerCase()}`;
}

/** Image reference: absolute http(s) URL or `/api/media/<uploadId>`. Never data URIs. */
export function validateImageRef(value: unknown, field: string, label: string): string {
  if (typeof value !== 'string') throw validationError(`${label}必须是字符串`, field);
  const s = value.trim();
  if (s.length === 0) throw validationError(`${label}不能为空`, field);
  if (s.toLowerCase().startsWith('data:')) {
    throw validationError(`${label}不支持 data URI，请使用 http(s) 链接或站内上传的图片`, field);
  }
  if (s.startsWith('/api/media/')) {
    const normalized = parseMediaPath(s);
    if (!normalized) throw validationError(`${label}的站内图片地址无效，应为 /api/media/<uploadId>`, field);
    return normalized;
  }
  const lower = s.toLowerCase();
  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    return validateHttpUrl(s, field, label);
  }
  throw validationError(`${label}必须是 http(s) 链接或 /api/media/<uploadId> 形式的站内图片`, field);
}

function validateNullableImageRef(value: unknown, field: string, label: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw validationError(`${label}必须是字符串或 null`, field);
  if (value.trim() === '') return null;
  return validateImageRef(value, field, label);
}

function validateNullableHttpUrl(value: unknown, field: string, label: string): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw validationError(`${label}必须是字符串或 null`, field);
  if (value.trim() === '') return null;
  return validateHttpUrl(value, field, label);
}

function validateNullableText(value: unknown, field: string, label: string, max: number): string | null {
  if (value === null) return null;
  if (typeof value !== 'string') throw validationError(`${label}必须是字符串或 null`, field);
  const s = value.trim();
  if (s.length === 0) return null;
  if (s.length > max) throw validationError(`${label}不能超过 ${max} 个字符`, field);
  return s;
}

/* ------------------------------------------------------------------ */
/* App input                                                           */
/* ------------------------------------------------------------------ */

export interface NormalizedAppInput {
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

function validateTags(value: unknown): string[] {
  if (!Array.isArray(value)) throw validationError('标签必须是字符串数组', 'tags');
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') throw validationError('标签的每一项都必须是字符串', 'tags');
    const t = item.trim();
    if (!t) continue;
    if (t.length > 20) throw validationError('每个标签不能超过 20 个字符', 'tags');
    if (!out.includes(t)) out.push(t);
  }
  if (out.length > 8) throw validationError('标签最多 8 个', 'tags');
  return out;
}

function validateHighlights(value: unknown): string[] {
  if (!Array.isArray(value)) throw validationError('亮点必须是字符串数组', 'highlights');
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') throw validationError('亮点的每一项都必须是字符串', 'highlights');
    const t = item.trim();
    if (!t) continue;
    if (t.length > 80) throw validationError('每条亮点不能超过 80 个字符', 'highlights');
    out.push(t);
  }
  if (out.length > 6) throw validationError('亮点最多 6 条', 'highlights');
  return out;
}

function validateScreenshots(value: unknown): string[] {
  if (!Array.isArray(value)) throw validationError('截图必须是字符串数组', 'screenshots');
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') throw validationError('截图的每一项都必须是字符串', 'screenshots');
    if (item.trim() === '') continue;
    out.push(validateImageRef(item, 'screenshots', '截图地址'));
  }
  if (out.length > 6) throw validationError('截图最多 6 张', 'screenshots');
  return out;
}

function validateStatus(value: unknown): AppStatus {
  if (!isAppStatus(value)) throw validationError('状态只能是 draft 或 published', 'status');
  return value;
}

function validateFeatured(value: unknown): boolean {
  if (typeof value !== 'boolean') throw validationError('featured 必须是布尔值', 'featured');
  return value;
}

/** Validate the full body for POST /api/admin/apps. */
export function parseAppCreate(body: unknown): NormalizedAppInput {
  const obj = expectPlainObject(body);
  const readRequired = (key: string, label: string, min: number, max: number): string => {
    if (!has(obj, key) || obj[key] === undefined) throw validationError(`${label}为必填项`, key);
    return readText(obj[key], key, label, min, max);
  };
  const name = readRequired('name', '软件名称', 1, 60);
  if (!has(obj, 'slug') || obj.slug === undefined) throw validationError('slug 为必填项', 'slug');
  const slug = validateSlug(obj.slug);
  const tagline = readRequired('tagline', '一句话简介', 1, 120);
  const category = readRequired('category', '分类', 1, 30);

  return {
    name,
    slug,
    tagline,
    description: has(obj, 'description') && obj.description !== undefined ? readText(obj.description, 'description', '软件介绍', 0, 20000) : '',
    category,
    tags: has(obj, 'tags') && obj.tags !== undefined ? validateTags(obj.tags) : [],
    icon: has(obj, 'icon') && obj.icon !== undefined ? validateNullableImageRef(obj.icon, 'icon', '图标') : null,
    developer: has(obj, 'developer') && obj.developer !== undefined ? readText(obj.developer, 'developer', '开发者', 0, 60) : '',
    website: has(obj, 'website') && obj.website !== undefined ? validateNullableHttpUrl(obj.website, 'website', '官网地址') : null,
    license: has(obj, 'license') && obj.license !== undefined ? validateNullableText(obj.license, 'license', '许可证', 40) : null,
    highlights: has(obj, 'highlights') && obj.highlights !== undefined ? validateHighlights(obj.highlights) : [],
    screenshots: has(obj, 'screenshots') && obj.screenshots !== undefined ? validateScreenshots(obj.screenshots) : [],
    status: has(obj, 'status') && obj.status !== undefined ? validateStatus(obj.status) : 'draft',
    featured: has(obj, 'featured') && obj.featured !== undefined ? validateFeatured(obj.featured) : false,
  };
}

/** Validate a partial body for PUT /api/admin/apps/:id. Omitted keys are absent from the result. */
export function parseAppUpdate(body: unknown): Partial<NormalizedAppInput> {
  const obj = expectPlainObject(body);
  const out: Partial<NormalizedAppInput> = {};
  const present = (key: string): boolean => has(obj, key) && obj[key] !== undefined;

  if (present('name')) out.name = readText(obj.name, 'name', '软件名称', 1, 60);
  if (present('slug')) out.slug = validateSlug(obj.slug);
  if (present('tagline')) out.tagline = readText(obj.tagline, 'tagline', '一句话简介', 1, 120);
  if (present('description')) out.description = readText(obj.description, 'description', '软件介绍', 0, 20000);
  if (present('category')) out.category = readText(obj.category, 'category', '分类', 1, 30);
  if (present('tags')) out.tags = validateTags(obj.tags);
  if (present('icon')) out.icon = validateNullableImageRef(obj.icon, 'icon', '图标');
  if (present('developer')) out.developer = readText(obj.developer, 'developer', '开发者', 0, 60);
  if (present('website')) out.website = validateNullableHttpUrl(obj.website, 'website', '官网地址');
  if (present('license')) out.license = validateNullableText(obj.license, 'license', '许可证', 40);
  if (present('highlights')) out.highlights = validateHighlights(obj.highlights);
  if (present('screenshots')) out.screenshots = validateScreenshots(obj.screenshots);
  if (present('status')) out.status = validateStatus(obj.status);
  if (present('featured')) out.featured = validateFeatured(obj.featured);
  return out;
}

/* ------------------------------------------------------------------ */
/* Release input                                                       */
/* ------------------------------------------------------------------ */

export interface ParsedAssetInput {
  /** Existing asset id (PUT only); non-empty when supplied. */
  id?: string;
  platform: Platform;
  arch: string;
  label: string;
  sourceType: 'file' | 'external' | 'oss';
  /** Package upload id when supplied (non-empty). */
  uploadId?: string;
  /** Completed OSS upload id when supplied (non-empty). Never an object key. */
  ossUploadId?: string;
  /** External URL for sourceType === 'external'. */
  url?: string;
}

export interface ParsedReleaseInput {
  version: string;
  channel: Channel;
  title: string;
  notes: string;
  releasedAt: string;
  assets: ParsedAssetInput[];
}

function parseAssetInput(raw: unknown, index: number): ParsedAssetInput {
  const prefix = `assets[${index}]`;
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw validationError(`${prefix} 必须是对象`, prefix);
  }
  const obj = raw as Obj;

  if (!isPlatform(obj.platform)) {
    throw validationError(`${prefix}.platform 必须是 ${PLATFORMS.join(' / ')} 之一`, `${prefix}.platform`);
  }
  const platform = obj.platform;

  let arch = '';
  if (has(obj, 'arch') && obj.arch !== undefined) {
    if (typeof obj.arch !== 'string') throw validationError(`${prefix}.arch 必须是字符串`, `${prefix}.arch`);
    arch = obj.arch.trim();
    if (arch.length > 24) throw validationError(`${prefix}.arch 不能超过 24 个字符`, `${prefix}.arch`);
  }

  const label = readText(obj.label, `${prefix}.label`, '下载资源名称', 1, 80);

  let id: string | undefined;
  if (has(obj, 'id') && obj.id !== undefined && obj.id !== null && obj.id !== '') {
    if (typeof obj.id !== 'string') throw validationError(`${prefix}.id 必须是字符串`, `${prefix}.id`);
    const trimmed = obj.id.trim();
    if (trimmed.length > 64) throw validationError(`${prefix}.id 无效`, `${prefix}.id`);
    if (trimmed.length > 0) id = trimmed;
  }

  const sourceType = obj.sourceType;
  if (sourceType !== 'file' && sourceType !== 'external' && sourceType !== 'oss') {
    throw validationError(`${prefix}.sourceType 只能是 file、external 或 oss`, `${prefix}.sourceType`);
  }

  const parsed: ParsedAssetInput = { platform, arch, label, sourceType };
  if (id !== undefined) parsed.id = id;

  const readOptionalId = (key: 'uploadId' | 'ossUploadId', maxLength: number): string | undefined => {
    if (!has(obj, key) || obj[key] === undefined || obj[key] === null || obj[key] === '') return undefined;
    if (typeof obj[key] !== 'string') throw validationError(`${prefix}.${key} 必须是字符串`, `${prefix}.${key}`);
    const trimmed = String(obj[key]).trim();
    if (trimmed.length > maxLength) throw validationError(`${prefix}.${key} 无效`, `${prefix}.${key}`);
    return trimmed.length > 0 ? trimmed : undefined;
  };

  if (sourceType === 'file') {
    const uploadId = readOptionalId('uploadId', 64);
    if (uploadId !== undefined) parsed.uploadId = uploadId;
  } else if (sourceType === 'oss') {
    // The client only ever passes an OSS upload id; object keys are chosen by the server and never accepted.
    const ossUploadId = readOptionalId('ossUploadId', 64);
    if (ossUploadId !== undefined) parsed.ossUploadId = ossUploadId;
  } else {
    if (!has(obj, 'url') || obj.url === undefined || obj.url === null || obj.url === '') {
      throw validationError(`${prefix}.url 为必填项（外部下载链接）`, `${prefix}.url`);
    }
    if (typeof obj.url !== 'string') throw validationError(`${prefix}.url 必须是字符串`, `${prefix}.url`);
    parsed.url = validateHttpUrl(obj.url, `${prefix}.url`, '外部下载链接');
  }
  return parsed;
}

/** Validate the body for POST/PUT release endpoints. */
export function parseReleaseInput(body: unknown): ParsedReleaseInput {
  const obj = expectPlainObject(body);

  if (!has(obj, 'version') || obj.version === undefined) throw validationError('版本号为必填项', 'version');
  const version = readText(obj.version, 'version', '版本号', 1, 30);

  let channel: Channel = 'stable';
  if (has(obj, 'channel') && obj.channel !== undefined) {
    if (!isChannel(obj.channel)) throw validationError('发布通道只能是 stable 或 beta', 'channel');
    channel = obj.channel;
  }

  let title = '';
  if (has(obj, 'title') && obj.title !== undefined) title = readText(obj.title, 'title', '版本标题', 0, 100);

  let notes = '';
  if (has(obj, 'notes') && obj.notes !== undefined) {
    if (typeof obj.notes !== 'string') throw validationError('更新日志必须是字符串', 'notes');
    notes = obj.notes.trim();
    if (notes.length > 20000) throw validationError('更新日志不能超过 20000 个字符', 'notes');
  }

  let releasedAt = todayUtc();
  if (has(obj, 'releasedAt') && obj.releasedAt !== undefined) {
    if (typeof obj.releasedAt !== 'string') throw validationError('发布日期必须是 YYYY-MM-DD 格式的字符串', 'releasedAt');
    const candidate = obj.releasedAt.trim();
    if (!isValidDateString(candidate)) throw validationError('发布日期必须是合法的 YYYY-MM-DD 日期', 'releasedAt');
    releasedAt = candidate;
  }

  if (!has(obj, 'assets') || obj.assets === undefined) {
    throw validationError('assets 为必填项，且至少包含 1 个下载资源', 'assets');
  }
  if (!Array.isArray(obj.assets)) throw validationError('assets 必须是数组', 'assets');
  if (obj.assets.length < 1) throw validationError('至少需要 1 个下载资源', 'assets');
  if (obj.assets.length > 20) throw validationError('下载资源最多 20 个', 'assets');
  const assets = obj.assets.map((item, index) => parseAssetInput(item, index));

  return { version, channel, title, notes, releasedAt, assets };
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

/** Validate a partial SiteSettings body. Unknown keys are ignored. */
export function parseSettingsPatch(body: unknown): Partial<SiteSettings> {
  const obj = expectPlainObject(body);
  const out: Partial<SiteSettings> = {};
  for (const key of SETTINGS_KEYS) {
    if (!has(obj, key) || obj[key] === undefined) continue;
    const value = obj[key];
    const label = SETTINGS_LABELS[key];
    if (typeof value !== 'string') throw validationError(`${label}必须是字符串`, key);
    const limits = SETTINGS_LIMITS[key];
    const s = value.trim();
    if (s.length < limits.min) {
      throw validationError(limits.min === 1 ? `${label}不能为空` : `${label}长度不足`, key);
    }
    if (s.length > limits.max) throw validationError(`${label}不能超过 ${limits.max} 个字符`, key);
    if (key === 'contactEmail' && s !== '' && !isValidEmail(s)) {
      throw validationError('联系邮箱格式不正确', key);
    }
    if (key === 'contactGithub' && s !== '' && !GITHUB_USERNAME_RE.test(s)) {
      throw validationError('GitHub 用户名格式不正确（仅支持字母、数字和连字符，且不能以连字符开头或结尾）', key);
    }
    if (key === 'contactDouyin' && s !== '' && !DOUYIN_ID_RE.test(s)) {
      throw validationError('抖音号格式不正确（仅支持字母、数字、下划线、点号和连字符）', key);
    }
    if (key === 'contactDouyinUrl' && s !== '' && !DOUYIN_URL_RE.test(s)) {
      throw validationError('抖音主页链接格式不正确（需为 douyin.com 或 iesdouyin.com 的 https 链接）', key);
    }
    if (key === 'contactQq' && s !== '' && !QQ_RE.test(s)) {
      throw validationError('QQ 号格式不正确（应为 5–12 位数字，且不能以 0 开头）', key);
    }
    out[key] = s;
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Misc                                                                */
/* ------------------------------------------------------------------ */

export const ALLOWED_IMAGE_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif', 'image/avif']);
export { APP_STATUSES, CHANNELS, PLATFORMS };
