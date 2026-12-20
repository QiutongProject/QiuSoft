import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ADMIN_PASSWORD,
  ADMIN_USERNAME,
  SESSION_COOKIE,
  adminRequest,
  loginAs,
  request,
  sessionCookieFrom,
  startTestServer,
  withServer,
} from './helpers.js';

test('login: validation, bad credentials, success cookie + csrf, limits, session probe', async () => {
  await withServer(async (t) => {
    // Unauthenticated session probe is always 200.
    const anon = await request(t, 'GET', '/api/admin/session');
    assert.equal(anon.status, 200);
    assert.deepEqual(anon.json, { authenticated: false });

    // Missing / invalid fields → 400 VALIDATION_ERROR.
    for (const body of [{}, { username: 'admin' }, { password: 'x' }, { username: 1, password: 'x' }, { username: '', password: 'x' }, { username: 'admin', password: '' }, null, []]) {
      const res = await request(t, 'POST', '/api/admin/login', { body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
      assert.equal(res.headers.get('set-cookie'), null);
    }

    // Wrong password and unknown user both → 401 INVALID_CREDENTIALS with the documented message.
    for (const body of [
      { username: ADMIN_USERNAME, password: 'wrong-password' },
      { username: 'nobody', password: 'whatever' },
    ]) {
      const res = await request(t, 'POST', '/api/admin/login', { body });
      assert.equal(res.status, 401);
      assert.equal(res.json.error.code, 'INVALID_CREDENTIALS');
      assert.equal(res.json.error.message, '用户名或密码不正确');
      assert.equal(res.headers.get('set-cookie'), null);
    }

    // Good login.
    const login = await request(t, 'POST', '/api/admin/login', { body: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD } });
    assert.equal(login.status, 200);
    assert.equal(login.json.user.username, 'admin');
    assert.match(login.json.csrfToken, /^[0-9a-f]{64}$/);
    assert.deepEqual(Object.keys(login.json).sort(), ['csrfToken', 'user']);

    const setCookie = login.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    assert.ok(setCookie, 'session cookie must be set');
    assert.match(setCookie!, /HttpOnly/i);
    assert.match(setCookie!, /SameSite=Lax/i);
    assert.match(setCookie!, /Path=\//i);
    assert.match(setCookie!, /Max-Age=604800/i);
    assert.ok(!/Secure/i.test(setCookie!), 'COOKIE_SECURE=false must not set Secure');
    const cookie = sessionCookieFrom(login)!;
    const rawToken = cookie.slice(`${SESSION_COOKIE}=`.length);
    assert.match(rawToken, /^[0-9a-f]{64}$/);

    // Only the SHA-256 of the token is stored, never the raw token.
    const rows = t.db.prepare('SELECT * FROM sessions').all() as Array<Record<string, unknown>>;
    assert.equal(rows.length, 1);
    assert.notEqual(rows[0]!.token_hash, rawToken);
    assert.match(String(rows[0]!.token_hash), /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(rows[0]).includes(rawToken), 'raw session token must not be stored');
    // Only a password hash is stored (scrypt), never the password.
    const admin = t.db.prepare('SELECT * FROM admins').get() as Record<string, unknown>;
    assert.match(String(admin.password_hash), /^scrypt\$/);
    assert.ok(!JSON.stringify(admin).includes(ADMIN_PASSWORD));

    // Session probe with the cookie.
    const authed = await request(t, 'GET', '/api/admin/session', { cookie });
    assert.equal(authed.status, 200);
    assert.deepEqual(authed.json, {
      authenticated: true,
      user: { username: 'admin' },
      csrfToken: login.json.csrfToken,
      limits: { maxUploadMb: 2048, maxImageMb: 8 },
      oss: { enabled: false, apkEnabled: false },
    });
    assert.equal(authed.headers.get('cache-control'), 'no-store');

    // Bogus cookie → unauthenticated.
    const bogus = await request(t, 'GET', '/api/admin/session', { cookie: `${SESSION_COOKIE}=${'0'.repeat(64)}` });
    assert.deepEqual(bogus.json, { authenticated: false });
  });
});

test('admin endpoints require a session (401 UNAUTHORIZED) and CSRF header on mutations (403 CSRF_FAILED)', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);

    // No session → 401 UNAUTHORIZED envelope.
    for (const [method, p] of [
      ['GET', '/api/admin/apps'],
      ['GET', '/api/admin/settings'],
      ['GET', '/api/admin/stats'],
      ['POST', '/api/admin/apps'],
      ['PUT', '/api/admin/settings'],
      ['POST', '/api/admin/uploads'],
      ['POST', '/api/admin/change-password'],
    ] as const) {
      const res = await request(t, method, p, { body: method === 'GET' ? undefined : {} });
      assert.equal(res.status, 401, `${method} ${p}`);
      assert.equal(res.json.error.code, 'UNAUTHORIZED');
    }
    // Bogus cookie → 401.
    const badCookie = await request(t, 'GET', '/api/admin/apps', { cookie: `${SESSION_COOKIE}=deadbeef` });
    assert.equal(badCookie.status, 401);

    // Valid session + mutating request without / with wrong CSRF → 403 CSRF_FAILED.
    const noCsrf = await request(t, 'POST', '/api/admin/apps', { cookie: client.cookie, body: {} });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.json.error.code, 'CSRF_FAILED');
    const wrongCsrf = await request(t, 'POST', '/api/admin/apps', { cookie: client.cookie, csrf: 'f'.repeat(64), body: {} });
    assert.equal(wrongCsrf.status, 403);
    assert.equal(wrongCsrf.json.error.code, 'CSRF_FAILED');
    // Another session's CSRF token must not work either.
    const other = await loginAs(t);
    const crossCsrf = await request(t, 'POST', '/api/admin/apps', { cookie: client.cookie, csrf: other.csrf, body: {} });
    assert.equal(crossCsrf.status, 403);
    assert.equal(crossCsrf.json.error.code, 'CSRF_FAILED');

    // GET needs only the session, and a valid CSRF header passes the guard (then body validation runs).
    const list = await adminRequest(t, client, 'GET', '/api/admin/apps');
    assert.equal(list.status, 200);
    const badBody = await adminRequest(t, client, 'POST', '/api/admin/apps', { body: {} });
    assert.equal(badBody.status, 400);
    assert.equal(badBody.json.error.code, 'VALIDATION_ERROR');
  });
});

test('change password: current password check, validation, revokes other sessions, keeps current one', async () => {
  await withServer(async (t) => {
    const a = await loginAs(t);
    const b = await loginAs(t);

    // Missing fields → 400.
    for (const body of [{}, { currentPassword: 'x' }, { newPassword: 'new-password-123' }, { currentPassword: 1, newPassword: 'new-password-123' }]) {
      const res = await adminRequest(t, a, 'POST', '/api/admin/change-password', { body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    }

    // Wrong current password → 401 INVALID_CREDENTIALS.
    const wrong = await adminRequest(t, a, 'POST', '/api/admin/change-password', {
      body: { currentPassword: 'not-the-password', newPassword: 'brand-new-password-1' },
    });
    assert.equal(wrong.status, 401);
    assert.equal(wrong.json.error.code, 'INVALID_CREDENTIALS');

    // New password too short / too long / same as current → 400 VALIDATION_ERROR.
    for (const newPassword of ['short', 'x'.repeat(129), ADMIN_PASSWORD]) {
      const res = await adminRequest(t, a, 'POST', '/api/admin/change-password', {
        body: { currentPassword: ADMIN_PASSWORD, newPassword },
      });
      assert.equal(res.status, 400, `newPassword length ${newPassword.length}`);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    }

    // Success.
    const newPassword = 'a-very-new-password-42';
    const ok = await adminRequest(t, a, 'POST', '/api/admin/change-password', {
      body: { currentPassword: ADMIN_PASSWORD, newPassword },
    });
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json, { ok: true });

    // Current session still works.
    const sessionA = await request(t, 'GET', '/api/admin/session', { cookie: a.cookie });
    assert.equal(sessionA.json.authenticated, true);
    const listA = await adminRequest(t, a, 'GET', '/api/admin/apps');
    assert.equal(listA.status, 200);

    // Other sessions were revoked.
    const sessionB = await request(t, 'GET', '/api/admin/session', { cookie: b.cookie });
    assert.deepEqual(sessionB.json, { authenticated: false });
    const listB = await adminRequest(t, b, 'GET', '/api/admin/apps');
    assert.equal(listB.status, 401);

    // Old password no longer works; new password does.
    const oldLogin = await request(t, 'POST', '/api/admin/login', { body: { username: ADMIN_USERNAME, password: ADMIN_PASSWORD } });
    assert.equal(oldLogin.status, 401);
    const newLogin = await request(t, 'POST', '/api/admin/login', { body: { username: ADMIN_USERNAME, password: newPassword } });
    assert.equal(newLogin.status, 200);

    // Password hash in DB changed and is not the plaintext.
    const admin = t.db.prepare('SELECT password_hash FROM admins').get() as { password_hash: string };
    assert.match(admin.password_hash, /^scrypt\$/);
    assert.ok(!admin.password_hash.includes(newPassword));
  });
});

test('logout: no session → ok + clears cookie; valid session + bad CSRF → 403; valid → revoked + cookie cleared', async () => {
  await withServer(async (t) => {
    // No session at all: still clears the cookie and returns ok.
    const anon = await request(t, 'POST', '/api/admin/logout');
    assert.equal(anon.status, 200);
    assert.deepEqual(anon.json, { ok: true });
    const clearedAnon = anon.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    assert.ok(clearedAnon, 'cookie should be cleared even without a session');
    assert.match(clearedAnon!, /Expires=Thu, 01 Jan 1970/i);

    const client = await loginAs(t);

    // Valid session + missing/wrong CSRF → 403 CSRF_FAILED; session stays alive.
    const noCsrf = await request(t, 'POST', '/api/admin/logout', { cookie: client.cookie });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.json.error.code, 'CSRF_FAILED');
    const badCsrf = await request(t, 'POST', '/api/admin/logout', { cookie: client.cookie, csrf: '0'.repeat(64) });
    assert.equal(badCsrf.status, 403);
    assert.equal(badCsrf.json.error.code, 'CSRF_FAILED');
    assert.equal((await request(t, 'GET', '/api/admin/session', { cookie: client.cookie })).json.authenticated, true);

    // Valid logout.
    const out = await request(t, 'POST', '/api/admin/logout', { cookie: client.cookie, csrf: client.csrf });
    assert.equal(out.status, 200);
    assert.deepEqual(out.json, { ok: true });
    const cleared = out.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
    assert.ok(cleared);
    assert.match(cleared!, /Expires=Thu, 01 Jan 1970/i);
    assert.match(cleared!, /HttpOnly/i);

    // Session is gone from DB and the cookie no longer authenticates.
    assert.equal((await request(t, 'GET', '/api/admin/session', { cookie: client.cookie })).json.authenticated, false);
    assert.equal((await adminRequest(t, client, 'GET', '/api/admin/apps')).status, 401);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM sessions').get() as { c: number }).c, 0);

    // Logging out again with the dead cookie is a no-op success.
    const again = await request(t, 'POST', '/api/admin/logout', { cookie: client.cookie, csrf: client.csrf });
    assert.equal(again.status, 200);
    assert.deepEqual(again.json, { ok: true });
  });
});

test('login throttle: 8 failures per IP in 10 minutes → 429 with Retry-After; success clears the counter', async () => {
  await withServer(async (t) => {
    // 3 failures, then a success → counter cleared.
    for (let i = 0; i < 3; i += 1) {
      const res = await request(t, 'POST', '/api/admin/login', { body: { username: 'admin', password: 'bad' } });
      assert.equal(res.status, 401);
    }
    const ok = await request(t, 'POST', '/api/admin/login', { body: { username: 'admin', password: ADMIN_PASSWORD } });
    assert.equal(ok.status, 200);

    // 7 more failures after the reset are still plain 401s (if the counter had not been cleared, we would hit 429 already).
    for (let i = 0; i < 7; i += 1) {
      const res = await request(t, 'POST', '/api/admin/login', { body: { username: 'admin', password: 'bad' } });
      assert.equal(res.status, 401, `failure #${i + 1} after reset`);
    }
    // 8th failure → 401; the 9th attempt is blocked with 429, even with the correct password.
    const eighth = await request(t, 'POST', '/api/admin/login', { body: { username: 'admin', password: 'bad' } });
    assert.equal(eighth.status, 401);
    const blocked = await request(t, 'POST', '/api/admin/login', { body: { username: 'admin', password: ADMIN_PASSWORD } });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.json.error.code, 'TOO_MANY_ATTEMPTS');
    const retryAfter = Number(blocked.headers.get('retry-after'));
    assert.ok(Number.isInteger(retryAfter) && retryAfter > 0 && retryAfter <= 600, `Retry-After=${blocked.headers.get('retry-after')}`);
    assert.equal(blocked.headers.get('set-cookie'), null);

    // Wrong password is also blocked while throttled; validation errors are blocked too.
    const blockedAgain = await request(t, 'POST', '/api/admin/login', { body: { username: 'admin', password: 'bad' } });
    assert.equal(blockedAgain.status, 429);

    // A successful login was already blocked above; after clearing the throttle is per-IP (same IP here → stays blocked).
    assert.equal((await request(t, 'GET', '/api/admin/session')).json.authenticated, false);
  });
});

test('origin policy on state-changing requests: self-host, PUBLIC_ORIGIN, ALLOWED_ORIGINS allowed; others 403 ORIGIN_FORBIDDEN', async () => {
  await withServer(
    async (t) => {
      const body = { username: ADMIN_USERNAME, password: ADMIN_PASSWORD };
      const selfOrigin = new URL(t.url).origin;

      // No Origin header (curl / server-to-server) is allowed.
      assert.equal((await request(t, 'POST', '/api/admin/login', { body })).status, 200);

      // Same-host Origin allowed (http and https forms of the Host header).
      assert.equal((await request(t, 'POST', '/api/admin/login', { body, headers: { Origin: selfOrigin } })).status, 200);
      assert.equal((await request(t, 'POST', '/api/admin/login', { body, headers: { Origin: `https://${new URL(t.url).host}` } })).status, 200);

      // Configured origins allowed.
      for (const origin of ['https://fly117.top', 'https://preview.example.com']) {
        const res = await request(t, 'POST', '/api/admin/login', { body, headers: { Origin: origin } });
        assert.equal(res.status, 200, origin);
      }

      // Foreign origins and opaque "null" origin rejected with our envelope.
      for (const origin of ['https://evil.example', 'http://fly117.top', 'null', 'https://fly117.top.evil.example', 'http://127.0.0.1:1']) {
        const res = await request(t, 'POST', '/api/admin/login', { body, headers: { Origin: origin } });
        assert.equal(res.status, 403, origin);
        assert.equal(res.json.error.code, 'ORIGIN_FORBIDDEN');
        assert.equal(res.headers.get('set-cookie'), null);
      }

      // Login with a foreign Origin does not count as a failed login / does not lock the IP.
      const clean = await request(t, 'POST', '/api/admin/login', { body });
      assert.equal(clean.status, 200);

      // Origin check applies to every state-changing admin request and to unknown mutations too.
      const client = await loginAs(t);
      const forbiddenApp = await adminRequest(t, client, 'POST', '/api/admin/apps', { body: { name: 'x' }, headers: { Origin: 'https://evil.example' } });
      assert.equal(forbiddenApp.status, 403);
      assert.equal(forbiddenApp.json.error.code, 'ORIGIN_FORBIDDEN');
      const forbiddenDelete = await adminRequest(t, client, 'DELETE', '/api/admin/apps/whatever', { headers: { Origin: 'https://evil.example' } });
      assert.equal(forbiddenDelete.status, 403);
      assert.equal(forbiddenDelete.json.error.code, 'ORIGIN_FORBIDDEN');

      // Safe methods are not origin-checked.
      const getWithForeignOrigin = await request(t, 'GET', '/api/apps', { headers: { Origin: 'https://evil.example' } });
      assert.equal(getWithForeignOrigin.status, 200);
    },
    { PUBLIC_ORIGIN: 'https://fly117.top', ALLOWED_ORIGINS: 'https://preview.example.com, not a url ,' },
  );
});

test('bootstrap admin: non-production fallback softdock-dev, production random password logged once, existing admin never overwritten', async () => {
  // Non-production without ADMIN_INITIAL_PASSWORD → softdock-dev + warning.
  {
    const t = await startTestServer({ ADMIN_INITIAL_PASSWORD: undefined, COOKIE_SECURE: 'false' });
    try {
      assert.ok(t.logs.some((line) => line.includes('softdock-dev') && /WARNING/i.test(line)), 'warning about insecure default should be logged');
      const res = await request(t, 'POST', '/api/admin/login', { body: { username: 'admin', password: 'softdock-dev' } });
      assert.equal(res.status, 200);
    } finally {
      await t.close();
    }
  }

  // Production without ADMIN_INITIAL_PASSWORD → generated password logged once, Secure cookie by default.
  {
    const t = await startTestServer({ NODE_ENV: 'production', ADMIN_INITIAL_PASSWORD: undefined, COOKIE_SECURE: undefined });
    try {
      const line = t.logs.find((entry) => entry.includes('bootstrap admin') && entry.includes('password='));
      assert.ok(line, `bootstrap line should be logged, got: ${t.logs.join(' | ')}`);
      const password = /password=(\S+)/.exec(line!)![1]!;
      assert.ok(password.length >= 16, 'generated password should be strong/long');
      assert.notEqual(password, 'softdock-dev');
      // Bootstrap password is not stored in plaintext.
      const admin = t.db.prepare('SELECT password_hash FROM admins').get() as { password_hash: string };
      assert.ok(!admin.password_hash.includes(password));
      // Login works and production cookies are Secure by default.
      const login = await request(t, 'POST', '/api/admin/login', { body: { username: 'admin', password } });
      assert.equal(login.status, 200);
      const setCookie = login.headers.getSetCookie().find((c) => c.startsWith(`${SESSION_COOKIE}=`));
      assert.match(setCookie ?? '', /Secure/i);
      // Wrong password fails.
      const wrong = await request(t, 'POST', '/api/admin/login', { body: { username: 'admin', password: 'softdock-dev' } });
      assert.equal(wrong.status, 401);
    } finally {
      await t.close();
    }
  }

  // Existing admin: a second boot with a different ADMIN_INITIAL_PASSWORD must not overwrite it.
  {
    const t = await startTestServer();
    try {
      const first = await loginAs(t);
      assert.ok(first.cookie);
      await t.server.close();
      // Re-open the same DATA_DIR with a different initial password and username.
      const { createSoftDockServer } = await import('../src/server.js');
      const { loadConfig } = await import('../src/config.js');
      const config = loadConfig({
        NODE_ENV: 'test',
        DATA_DIR: t.dataDir,
        PORT: '0',
        HOST: '127.0.0.1',
        ADMIN_USERNAME: 'other-admin',
        ADMIN_INITIAL_PASSWORD: 'a-different-password-999',
        COOKIE_SECURE: 'false',
      });
      const second = await createSoftDockServer(config, { log: () => {}, errorLog: () => {}, sweeper: false });
      try {
        // Old credentials still work; the new password does not.
        const oldLogin = await request({ ...t, url: second.url } as any, 'POST', '/api/admin/login', { body: { username: 'admin', password: ADMIN_PASSWORD } });
        assert.equal(oldLogin.status, 200);
        const newLogin = await request({ ...t, url: second.url } as any, 'POST', '/api/admin/login', { body: { username: 'other-admin', password: 'a-different-password-999' } });
        assert.equal(newLogin.status, 401);
        assert.equal((second.db.prepare('SELECT COUNT(*) AS c FROM admins').get() as { c: number }).c, 1);
      } finally {
        await second.close();
      }
    } finally {
      // server already closed above; only remove the temp dir.
      const { rmSync } = await import('node:fs');
      try {
        rmSync(t.dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      } catch {
        /* best effort */
      }
    }
  }
});

test('session TTL: expired sessions stop authenticating', async () => {
  // 1 second TTL (1 / 86400 days).
  await withServer(
    async (t) => {
      const client = await loginAs(t);
      assert.equal((await request(t, 'GET', '/api/admin/session', { cookie: client.cookie })).json.authenticated, true);
      await new Promise((resolve) => setTimeout(resolve, 1300));
      const after = await request(t, 'GET', '/api/admin/session', { cookie: client.cookie });
      assert.equal(after.status, 200);
      assert.deepEqual(after.json, { authenticated: false });
      const adminCall = await adminRequest(t, client, 'GET', '/api/admin/apps');
      assert.equal(adminCall.status, 401);
      assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM sessions').get() as { c: number }).c, 0);
    },
    { SESSION_TTL_DAYS: String(1 / 86400) },
  );
});
