/**
 * Security primitives: password hashing (scrypt), opaque tokens, origin checks,
 * cookie parsing and Content-Disposition helpers. No secrets live here.
 */
import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

/* ------------------------------------------------------------------ */
/* Tokens & hashing                                                    */
/* ------------------------------------------------------------------ */

export const SESSION_COOKIE = 'softdock_session';

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;
const SCRYPT_SALT_BYTES = 16;
const SCRYPT_MAXMEM = 64 * 1024 * 1024;

/** A valid-looking hash used only to equalize timing when the username is unknown. */
const DUMMY_PASSWORD_HASH =
  'scrypt$16384$8$1$9f2b7c41d8e6a305b1c4f7e2a9d06b83$c789c840b7912dc93e89aa82b9714ca2ca4d8b2ba33a0b0550d69bff81bfc34376b32833180440b6b73e2260ee4a7c9d687e5ec2651a52218dc58756cc5e71e4';

function scryptAsync(password: Buffer, salt: Buffer, keylen: number, params: { N: number; r: number; p: number }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keylen, { ...params, maxmem: SCRYPT_MAXMEM }, (err, derivedKey) => {
      if (err) reject(err);
      else resolve(derivedKey);
    });
  });
}

/** Hash a password as `scrypt$N$r$p$saltHex$keyHex` with a fresh random salt. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SCRYPT_SALT_BYTES);
  const key = await scryptAsync(Buffer.from(password, 'utf8'), salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString('hex')}$${key.toString('hex')}`;
}

function isPowerOfTwo(value: number): boolean {
  return Number.isInteger(value) && value > 1 && (value & (value - 1)) === 0;
}

/** Constant-time password verification. Never throws on malformed hashes. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const saltHex = parts[4] ?? '';
  const keyHex = parts[5] ?? '';
  if (!isPowerOfTwo(N) || N > 1 << 20 || N < 1024) return false;
  if (!Number.isInteger(r) || r < 1 || r > 32) return false;
  if (!Number.isInteger(p) || p < 1 || p > 16) return false;
  if (!/^[0-9a-f]+$/i.test(saltHex) || saltHex.length < 16 || saltHex.length > 128 || saltHex.length % 2 !== 0) return false;
  if (!/^[0-9a-f]+$/i.test(keyHex) || keyHex.length < 32 || keyHex.length > 256 || keyHex.length % 2 !== 0) return false;
  const salt = Buffer.from(saltHex, 'hex');
  const expected = Buffer.from(keyHex, 'hex');
  try {
    const actual = await scryptAsync(Buffer.from(password, 'utf8'), salt, expected.length, { N, r, p });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

/** Burn comparable CPU time for unknown usernames so login timing does not leak account existence. */
export async function verifyAgainstDummy(password: string): Promise<void> {
  try {
    await verifyPassword(password, DUMMY_PASSWORD_HASH);
  } catch {
    /* ignore */
  }
}

/** Strong random password for first-boot admin bootstrap (24 base64url chars ≈ 144 bits). */
export function generateStrongPassword(): string {
  return randomBytes(18).toString('base64url');
}

/** Raw opaque session token (cookie value). 32 random bytes, hex encoded. */
export function generateSessionToken(): string {
  return randomBytes(32).toString('hex');
}

/** CSRF token bound to a session. 32 random bytes, hex encoded. */
export function generateCsrfToken(): string {
  return randomBytes(32).toString('hex');
}

export function sha256Hex(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

/** Length-safe, constant-time string comparison. */
export function timingSafeEqualString(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/* ------------------------------------------------------------------ */
/* Origins                                                             */
/* ------------------------------------------------------------------ */

/** Normalize `scheme://host[:port]` to URL origin, or null when not a valid http(s) origin. */
export function normalizeOrigin(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const url = new URL(trimmed);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname) return null;
    return url.origin;
  } catch {
    return null;
  }
}

export interface OriginPolicy {
  configured: ReadonlySet<string>;
}

export function createOriginPolicy(publicOrigin: string | null, allowedOrigins: readonly string[]): OriginPolicy {
  const configured = new Set<string>();
  if (publicOrigin) configured.add(publicOrigin);
  for (const origin of allowedOrigins) configured.add(origin);
  return { configured };
}

/**
 * A state-changing request with an `Origin` header is allowed when that origin
 * equals the request's own host (http or https) or one of the configured origins.
 * Requests without an `Origin` header (curl, server-to-server) pass; CSRF still
 * requires the session-bound token for admin mutations.
 */
export function isOriginAllowed(originHeader: string | undefined, hostHeader: string | undefined, policy: OriginPolicy): boolean {
  if (originHeader === undefined) return true;
  const origin = normalizeOrigin(originHeader);
  if (!origin) return false;
  if (policy.configured.has(origin)) return true;
  if (!hostHeader) return false;
  const host = hostHeader.trim();
  if (!host) return false;
  const httpOrigin = normalizeOrigin(`http://${host}`);
  if (httpOrigin && httpOrigin === origin) return true;
  const httpsOrigin = normalizeOrigin(`https://${host}`);
  if (httpsOrigin && httpsOrigin === origin) return true;
  return false;
}

/* ------------------------------------------------------------------ */
/* Cookies                                                             */
/* ------------------------------------------------------------------ */

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = Object.create(null) as Record<string, string>;
  if (!header) return out;
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    const name = part.slice(0, eq).trim();
    if (!name) continue;
    let value = part.slice(eq + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    try {
      value = decodeURIComponent(value);
    } catch {
      /* keep raw value */
    }
    if (!(name in out)) out[name] = value;
  }
  return out;
}

export function readCookie(req: IncomingMessage, name: string): string | null {
  const cookies = parseCookies(req.headers.cookie);
  const value = cookies[name];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/* ------------------------------------------------------------------ */
/* Content-Disposition / filename helpers                              */
/* ------------------------------------------------------------------ */

/** Strip path components and control characters from a client-supplied filename. */
export function sanitizeOriginalName(raw: string, maxChars = 200): string {
  if (typeof raw !== 'string') return '';
  let name = raw;
  // Keep only the final path segment, treating both separators as path separators.
  const segments = name.split(/[\\/]/);
  name = segments[segments.length - 1] ?? '';
  // Remove ASCII control characters (including CR/LF/NUL) and DEL.
  // eslint-disable-next-line no-control-regex
  name = name.replace(/[\u0000-\u001f\u007f]/g, '');
  name = name.normalize('NFC').trim();
  if (name === '.' || name === '..') name = '';
  // Cap length while keeping it well below filesystem/header limits.
  const chars = Array.from(name);
  const limit = Math.max(1, Math.floor(maxChars));
  if (chars.length > limit) name = chars.slice(0, limit).join('');
  return name;
}

/** Lowercase, `[a-z0-9]`-only extension (no dot), max 16 chars; empty when none. */
export function sanitizePackageExtension(originalName: string): string {
  const base = originalName.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  const rawExt = base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
  return rawExt.slice(0, 16);
}

/** ASCII-only fallback for the `filename="..."` parameter. Safe against header injection. */
export function asciiFallbackFilename(filename: string): string {
  let out = '';
  for (const ch of filename) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x20 && code <= 0x7e && ch !== '"' && ch !== '\\' && ch !== ';') out += ch;
    else out += '_';
  }
  out = out.trim();
  if (out === '' || !/[A-Za-z0-9]/.test(out)) out = 'download';
  return out.slice(0, 150);
}

/** RFC 5987 percent-encoding for `filename*=UTF-8''...`. */
export function encodeRFC5987(value: string): string {
  return encodeURIComponent(value).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Build `attachment; filename="<ascii fallback>"; filename*=UTF-8''<encoded>`.
 * CR/LF and other control characters are stripped so header injection is impossible.
 */
export function buildAttachmentDisposition(filename: string): string {
  // eslint-disable-next-line no-control-regex
  const clean = (filename || '').replace(/[\u0000-\u001f\u007f]/g, '').trim() || 'download';
  const fallback = asciiFallbackFilename(clean);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encodeRFC5987(clean)}`;
}
