/**
 * Session resolution, auth/CSRF middleware and the in-memory login throttle.
 */
import type { Request, RequestHandler, Response } from 'express';
import type { AppContext } from './context.js';
import type { AdminRow, SessionRow } from './db.js';
import { forbidden, unauthorized } from './errors.js';
import { SESSION_COOKIE, readCookie, sha256Hex, timingSafeEqualString } from './security.js';

export interface AuthInfo {
  admin: AdminRow;
  session: SessionRow;
}

/** Look up the session cookie → DB session row (by SHA-256 of the token) → admin. */
export function resolveSession(db: AppContext['db'], req: Request): AuthInfo | null {
  const token = readCookie(req, SESSION_COOKIE);
  if (!token) return null;
  const tokenHash = sha256Hex(token);
  const session = db.prepare('SELECT * FROM sessions WHERE token_hash = ?').get(tokenHash) as unknown as SessionRow | undefined;
  if (!session) return null;
  if (Date.parse(session.expires_at) <= Date.now()) {
    try {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
    } catch {
      /* ignore */
    }
    return null;
  }
  const admin = db.prepare('SELECT * FROM admins WHERE id = ?').get(session.admin_id) as unknown as AdminRow | undefined;
  if (!admin) return null;
  return { admin, session };
}

export function getAuth(res: Response): AuthInfo {
  const auth = res.locals.auth as AuthInfo | undefined;
  if (!auth) throw unauthorized();
  return auth;
}

/** Requires a valid session cookie; attaches `{ admin, session }` to res.locals.auth. */
export function requireAuth(ctx: AppContext): RequestHandler {
  return (req, res, next) => {
    const auth = resolveSession(ctx.db, req);
    if (!auth) {
      next(unauthorized('请先登录'));
      return;
    }
    res.locals.auth = auth;
    next();
  };
}

/** Requires the X-CSRF-Token header to equal the session-bound CSRF token. Must run after requireAuth. */
export function requireCsrf(): RequestHandler {
  return (req, res, next) => {
    const auth = res.locals.auth as AuthInfo | undefined;
    const provided = req.get('x-csrf-token');
    if (!auth || typeof provided !== 'string' || !timingSafeEqualString(provided, auth.session.csrf_token)) {
      next(forbidden('CSRF_FAILED', 'CSRF 校验失败，请刷新页面后重试'));
      return;
    }
    next();
  };
}

/**
 * In-memory login throttle: 8 failed attempts per IP within 10 minutes.
 * A successful login clears the counter for that IP. Purely per-process.
 */
export class LoginThrottle {
  readonly windowMs: number;
  readonly maxFailures: number;
  private readonly failures = new Map<string, number[]>();
  private readonly maxKeys: number;

  constructor(windowMs = 10 * 60 * 1000, maxFailures = 8, maxKeys = 10_000) {
    this.windowMs = windowMs;
    this.maxFailures = maxFailures;
    this.maxKeys = maxKeys;
  }

  private pruneList(ip: string, now: number): number[] {
    const existing = this.failures.get(ip);
    if (!existing) return [];
    const fresh = existing.filter((timestamp) => now - timestamp < this.windowMs);
    if (fresh.length === 0) this.failures.delete(ip);
    else this.failures.set(ip, fresh);
    return fresh;
  }

  /** 0 when the attempt is allowed; otherwise Retry-After seconds until a slot frees up. */
  retryAfterSeconds(ip: string, now: number = Date.now()): number {
    const list = this.pruneList(ip, now);
    if (list.length < this.maxFailures) return 0;
    const oldest = list[0] ?? now;
    return Math.max(1, Math.ceil((oldest + this.windowMs - now) / 1000));
  }

  /** Record a failed attempt. */
  recordFailure(ip: string, now: number = Date.now()): void {
    if (this.failures.size >= this.maxKeys && !this.failures.has(ip)) this.sweep(now);
    const list = this.pruneList(ip, now);
    list.push(now);
    // Keep only what can matter for the window.
    if (list.length > this.maxFailures * 2) list.splice(0, list.length - this.maxFailures * 2);
    this.failures.set(ip, list);
  }

  /** Clear the counter after a successful login. */
  reset(ip: string): void {
    this.failures.delete(ip);
  }

  /** Drop expired entries; called periodically so idle IPs do not accumulate. */
  sweep(now: number = Date.now()): void {
    for (const ip of [...this.failures.keys()]) this.pruneList(ip, now);
  }

  clear(): void {
    this.failures.clear();
  }
}
