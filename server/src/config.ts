/**
 * Environment configuration. `loadConfig(env)` is pure: it never mutates or
 * reads process.env unless you omit the argument.
 */
import path from 'node:path';
import { normalizeOrigin } from './security.js';

export type CookieSecureSetting = 'auto' | 'true' | 'false';

export interface Config {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  host: string;
  dataDir: string;
  uploadsDir: string;
  dbPath: string;
  /** Resolved absolute path, or null when WEB_DIST is unset. Existence is checked at boot. */
  webDist: string | null;
  publicOrigin: string | null;
  allowedOrigins: string[];
  adminUsername: string;
  /** Only used when the admins table is empty. Null when unset/empty. */
  adminInitialPassword: string | null;
  sessionTtlDays: number;
  sessionTtlSeconds: number;
  cookieSecure: CookieSecureSetting;
  maxUploadMb: number;
  maxImageMb: number;
  maxUploadBytes: number;
  maxImageBytes: number;
  seedDemo: boolean;
  /** OSS is enabled iff region, bucket, access key id and access key secret are all non-empty. */
  ossEnabled: boolean;
  ossRegion: string | null;
  ossBucket: string | null;
  /** Kept server-side only: never logged, never returned by any endpoint. */
  ossAccessKeyId: string | null;
  ossAccessKeySecret: string | null;
  /** Resolved endpoint host, e.g. `oss-cn-beijing.aliyuncs.com` (empty when region is unset). */
  ossEndpoint: string;
  /**
   * Optional custom domain (CNAME) bound to the bucket, e.g. `oss.fly117.top`.
   * When set, OSS download URLs are signed for this domain; this is also the
   * only way to distribute APK objects through OSS (Aliyun rejects APK GETs on
   * the default *.aliyuncs.com endpoint). Uploads/HEAD/DELETE still use the
   * default endpoint.
   */
  ossCustomDomain: string | null;
  ossUploadTtlSeconds: number;
  ossDownloadTtlSeconds: number;
}

const MB = 1024 * 1024;

function parseNumber(raw: string | undefined, fallback: number, min: number, max: number): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw.trim());
  if (!Number.isFinite(n) || n < min || n > max) return fallback;
  return n;
}

function parseInteger(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = parseNumber(raw, NaN, min, max);
  return Number.isFinite(n) && Number.isInteger(n) ? n : fallback;
}

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const nodeEnv = (env.NODE_ENV ?? '').trim() || 'development';
  const isProduction = nodeEnv === 'production';

  const port = parseInteger(env.PORT, 3210, 0, 65535);
  const host = (env.HOST ?? '').trim() || '127.0.0.1';

  const dataDir = path.resolve(process.cwd(), (env.DATA_DIR ?? '').trim() || './data');
  const uploadsDir = path.join(dataDir, 'uploads');
  const dbPath = path.join(dataDir, 'softdock.db');

  const rawWebDist = (env.WEB_DIST ?? '').trim();
  const webDist = rawWebDist ? path.resolve(process.cwd(), rawWebDist) : null;

  const publicOrigin = normalizeOrigin(env.PUBLIC_ORIGIN);
  const allowedOrigins: string[] = [];
  for (const entry of (env.ALLOWED_ORIGINS ?? '').split(',')) {
    const origin = normalizeOrigin(entry);
    if (origin && !allowedOrigins.includes(origin) && origin !== publicOrigin) allowedOrigins.push(origin);
  }

  const adminUsername = (env.ADMIN_USERNAME ?? '').trim() || 'admin';
  const rawInitialPassword = env.ADMIN_INITIAL_PASSWORD;
  const adminInitialPassword = typeof rawInitialPassword === 'string' && rawInitialPassword.length > 0 ? rawInitialPassword : null;

  const sessionTtlDays = parseNumber(env.SESSION_TTL_DAYS, 7, 0.00001, 3650);
  const sessionTtlSeconds = Math.max(1, Math.round(sessionTtlDays * 86400));

  const cookieRaw = (env.COOKIE_SECURE ?? '').trim().toLowerCase();
  let cookieSecure: CookieSecureSetting = 'auto';
  if (cookieRaw === 'true' || cookieRaw === '1' || cookieRaw === 'yes') cookieSecure = 'true';
  else if (cookieRaw === 'false' || cookieRaw === '0' || cookieRaw === 'no') cookieSecure = 'false';

  const maxUploadMb = parseNumber(env.MAX_UPLOAD_MB, 2048, 0.000001, 1024 * 1024);
  const maxImageMb = parseNumber(env.MAX_IMAGE_MB, 8, 0.000001, 1024 * 1024);
  const maxUploadBytes = Math.max(1, Math.floor(maxUploadMb * MB));
  const maxImageBytes = Math.max(1, Math.floor(maxImageMb * MB));

  const seedRaw = (env.SEED_DEMO ?? '').trim().toLowerCase();
  const seedDemo = seedRaw === '1' || seedRaw === 'true';

  // --- Aliyun OSS (optional third asset source) ---
  const nonEmpty = (raw: string | undefined): string | null => {
    if (typeof raw !== 'string') return null;
    const value = raw.trim();
    return value.length > 0 ? value : null;
  };
  const ossRegion = nonEmpty(env.OSS_REGION);
  const ossBucket = nonEmpty(env.OSS_BUCKET);
  const ossAccessKeyId = nonEmpty(env.OSS_ACCESS_KEY_ID);
  const ossAccessKeySecret = nonEmpty(env.OSS_ACCESS_KEY_SECRET);
  const ossEnabled = ossRegion !== null && ossBucket !== null && ossAccessKeyId !== null && ossAccessKeySecret !== null;
  // Default endpoint: `oss-<region>.aliyuncs.com`, or `<region>.aliyuncs.com` when the region already
  // starts with `oss-` (the usual form, e.g. OSS_REGION=oss-cn-beijing → oss-cn-beijing.aliyuncs.com).
  const defaultOssEndpoint = ossRegion
    ? ossRegion.startsWith('oss-')
      ? `${ossRegion}.aliyuncs.com`
      : `oss-${ossRegion}.aliyuncs.com`
    : '';
  const ossEndpoint = nonEmpty(env.OSS_ENDPOINT) ?? defaultOssEndpoint;
  // Optional custom download domain (CNAME to the bucket). Normalize an optional
  // https:// prefix and trailing slash, then require a bare hostname.
  const rawOssCustomDomain = nonEmpty(env.OSS_CUSTOM_DOMAIN);
  let ossCustomDomain: string | null = null;
  if (rawOssCustomDomain) {
    const normalized = rawOssCustomDomain.toLowerCase().replace(/^https:\/\//, '').replace(/\/+$/, '');
    const hostnameRe =
      /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
    if (!hostnameRe.test(normalized)) {
      throw new Error('OSS_CUSTOM_DOMAIN must be a valid hostname, e.g. oss.example.com (no port or path)');
    }
    ossCustomDomain = normalized;
  }
  const ossUploadTtlSeconds = parseInteger(env.OSS_UPLOAD_TTL_SECONDS, 1800, 1, 7 * 24 * 3600);
  const ossDownloadTtlSeconds = parseInteger(env.OSS_DOWNLOAD_TTL_SECONDS, 300, 1, 7 * 24 * 3600);

  return {
    nodeEnv,
    isProduction,
    port,
    host,
    dataDir,
    uploadsDir,
    dbPath,
    webDist,
    publicOrigin,
    allowedOrigins,
    adminUsername,
    adminInitialPassword,
    sessionTtlDays,
    sessionTtlSeconds,
    cookieSecure,
    maxUploadMb,
    maxImageMb,
    maxUploadBytes,
    maxImageBytes,
    seedDemo,
    ossEnabled,
    ossRegion,
    ossBucket,
    ossAccessKeyId,
    ossAccessKeySecret,
    ossEndpoint,
    ossCustomDomain,
    ossUploadTtlSeconds,
    ossDownloadTtlSeconds,
  };
}

/** Whether the session cookie should carry the Secure attribute for this config. */
export function useSecureCookie(config: Config): boolean {
  if (config.cookieSecure === 'true') return true;
  if (config.cookieSecure === 'false') return false;
  return config.isProduction;
}

/** Human-friendly MB value used in error messages (2048 → "2048", 0.5 → "0.5"). */
export function formatMb(mb: number): string {
  return Number.isInteger(mb) ? String(mb) : String(Number(mb.toFixed(3)));
}
