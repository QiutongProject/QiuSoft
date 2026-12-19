export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return '—';
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exponent = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
  const value = bytes / 1024 ** exponent;
  const digits = exponent === 0 ? 0 : value >= 100 ? 0 : value >= 10 ? 1 : 2;
  return `${value.toFixed(digits)} ${units[exponent]}`;
}

export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  if (value >= 100_000_000) return `${trimZero((value / 100_000_000).toFixed(1))} 亿`;
  if (value >= 10_000) return `${trimZero((value / 10_000).toFixed(1))} 万`;
  return new Intl.NumberFormat('zh-CN').format(value);
}

function trimZero(value: string): string {
  return value.replace(/\.0$/, '');
}

/** Parse date-only strings as local calendar dates so they never shift by a day. */
export function parseDate(value: string | null | undefined): Date | null {
  if (!value) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

export function formatDate(value: string | null | undefined, style: 'long' | 'medium' | 'short' = 'long'): string {
  const date = parseDate(value);
  if (!date) return '—';
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const d = date.getDate();
  if (style === 'long') return `${y} 年 ${m} 月 ${d} 日`;
  if (style === 'medium') return `${y}.${String(m).padStart(2, '0')}.${String(d).padStart(2, '0')}`;
  return `${m} 月 ${d} 日`;
}

export function formatMonth(value: string | null | undefined): string {
  const date = parseDate(value);
  if (!date) return '—';
  return `${date.getFullYear()} 年 ${date.getMonth() + 1} 月`;
}

export function formatRelative(value: string | null | undefined): string {
  const date = parseDate(value);
  if (!date) return '—';
  const diff = Date.now() - date.getTime();
  if (diff < 0) return formatDate(value, 'medium');
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return `${Math.floor(diff / minute)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  return formatDate(value, 'medium');
}

export function todayISODate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Convert a human name into a URL-safe slug (ASCII only; may return an empty string). */
export function slugify(input: string): string {
  return input
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48)
    .replace(/-+$/g, '');
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string') return error;
  return '发生未知错误，请稍后重试。';
}

export function shortSha(sha: string | null | undefined, length = 12): string {
  if (!sha) return '—';
  return sha.length > length ? `${sha.slice(0, length)}…` : sha;
}

export function shortVersion(version: string | null | undefined): string {
  if (!version) return '';
  return /^v/i.test(version) ? version : `v${version}`;
}

export function splitLines(value: string): string[] {
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

export function splitTags(value: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of value.split(/[,，]/)) {
    const tag = raw.trim();
    if (!tag || seen.has(tag)) continue;
    seen.add(tag);
    result.push(tag);
  }
  return result;
}
