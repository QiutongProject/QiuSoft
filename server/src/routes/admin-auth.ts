/**
 * Admin auth: login, session probe, logout, change password.
 */
import { randomUUID } from 'node:crypto';
import { Router, type Request, type Response } from 'express';
import { LoginThrottle, getAuth, requireAuth, requireCsrf, resolveSession } from '../auth.js';
import { useSecureCookie, type Config } from '../config.js';
import type { AppContext } from '../context.js';
import { withTransaction } from '../db.js';
import type { AdminRow } from '../db.js';
import { ApiError, forbidden, validationError } from '../errors.js';
import {
  SESSION_COOKIE,
  generateCsrfToken,
  generateSessionToken,
  hashPassword,
  sha256Hex,
  timingSafeEqualString,
  verifyAgainstDummy,
  verifyPassword,
} from '../security.js';
import { expectPlainObject } from '../validation.js';
import type { Limits } from '../types.js';

function clientIp(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'unknown';
}

function cookieBase(config: Config): { httpOnly: true; sameSite: 'lax'; secure: boolean; path: string } {
  return { httpOnly: true, sameSite: 'lax', secure: useSecureCookie(config), path: '/' };
}

function clearSessionCookie(res: Response, config: Config): void {
  res.clearCookie(SESSION_COOKIE, cookieBase(config));
}

interface CreatedSession {
  token: string;
  csrfToken: string;
  sessionId: string;
}

function createSession(ctx: AppContext, adminId: string): CreatedSession {
  const token = generateSessionToken();
  const csrfToken = generateCsrfToken();
  const sessionId = randomUUID();
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  const expiresIso = new Date(now + ctx.config.sessionTtlSeconds * 1000).toISOString();
  withTransaction(ctx.db, () => {
    ctx.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowIso);
    ctx.db
      .prepare('INSERT INTO sessions (id, admin_id, token_hash, csrf_token, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(sessionId, adminId, sha256Hex(token), csrfToken, nowIso, expiresIso);
  });
  return { token, csrfToken, sessionId };
}

export function createAdminAuthRouter(ctx: AppContext, throttle: LoginThrottle): Router {
  const router = Router();
  const { db, config } = ctx;

  router.post('/login', async (req, res) => {
    const ip = clientIp(req);
    const retryAfter = throttle.retryAfterSeconds(ip);
    if (retryAfter > 0) {
      res.setHeader('Retry-After', String(retryAfter));
      throw new ApiError(429, 'TOO_MANY_ATTEMPTS', `登录失败次数过多，请在 ${retryAfter} 秒后重试`, null);
    }

    const body = expectPlainObject(req.body);
    const { username, password } = body;
    if (typeof username !== 'string' || username.length === 0) throw validationError('用户名不能为空', 'username');
    if (typeof password !== 'string' || password.length === 0) throw validationError('密码不能为空', 'password');

    const admin = db.prepare('SELECT * FROM admins WHERE username = ?').get(username) as unknown as AdminRow | undefined;
    let valid = false;
    if (admin) {
      valid = await verifyPassword(password, admin.password_hash);
    } else {
      await verifyAgainstDummy(password);
    }

    if (!admin || !valid) {
      throttle.recordFailure(ip);
      throw new ApiError(401, 'INVALID_CREDENTIALS', '用户名或密码不正确', null);
    }

    throttle.reset(ip);
    const session = createSession(ctx, admin.id);
    res.cookie(SESSION_COOKIE, session.token, {
      ...cookieBase(config),
      maxAge: config.sessionTtlSeconds * 1000,
    });
    res.json({ user: { username: admin.username }, csrfToken: session.csrfToken });
  });

  router.get('/session', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const auth = resolveSession(db, req);
    if (!auth) {
      res.json({ authenticated: false });
      return;
    }
    const limits: Limits = { maxUploadMb: config.maxUploadMb, maxImageMb: config.maxImageMb };
    res.json({
      authenticated: true,
      user: { username: auth.admin.username },
      csrfToken: auth.session.csrf_token,
      limits,
      oss: {
        enabled: config.ossEnabled,
        // APK objects can only be downloaded through a custom OSS domain.
        apkEnabled: config.ossEnabled && config.ossCustomDomain !== null,
      },
    });
  });

  router.post('/logout', (req, res) => {
    const auth = resolveSession(db, req);
    if (auth) {
      const provided = req.get('x-csrf-token');
      if (typeof provided !== 'string' || !timingSafeEqualString(provided, auth.session.csrf_token)) {
        throw forbidden('CSRF_FAILED', 'CSRF 校验失败，请刷新页面后重试');
      }
      db.prepare('DELETE FROM sessions WHERE id = ?').run(auth.session.id);
    }
    clearSessionCookie(res, config);
    res.json({ ok: true });
  });

  router.post('/change-password', requireAuth(ctx), requireCsrf(), async (req, res) => {
    const auth = getAuth(res);
    const body = expectPlainObject(req.body);
    const { currentPassword, newPassword } = body;
    if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
      throw validationError('当前密码不能为空', 'currentPassword');
    }
    if (typeof newPassword !== 'string') {
      throw validationError('新密码必须是字符串', 'newPassword');
    }

    const currentValid = await verifyPassword(currentPassword, auth.admin.password_hash);
    if (!currentValid) throw new ApiError(401, 'INVALID_CREDENTIALS', '当前密码不正确', null);

    if (newPassword.length < 8 || newPassword.length > 128) {
      throw validationError('新密码长度需为 8-128 个字符', 'newPassword');
    }
    if (newPassword === currentPassword) {
      throw validationError('新密码不能与当前密码相同', 'newPassword');
    }

    const newHash = await hashPassword(newPassword);
    const now = new Date().toISOString();
    withTransaction(db, () => {
      db.prepare('UPDATE admins SET password_hash = ?, updated_at = ? WHERE id = ?').run(newHash, now, auth.admin.id);
      // Revoke every other session of this admin; keep the current one.
      db.prepare('DELETE FROM sessions WHERE admin_id = ? AND id <> ?').run(auth.admin.id, auth.session.id);
    });
    res.json({ ok: true });
  });

  return router;
}
