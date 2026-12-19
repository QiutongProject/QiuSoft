import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { request, withServer } from './helpers.js';

const DEFAULT_SETTINGS = {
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
};

function assertErrorEnvelope(body: any, code: string): void {
  assert.ok(body && typeof body === 'object', 'error body should be JSON');
  assert.ok(body.error && typeof body.error === 'object', 'envelope must have error');
  assert.equal(body.error.code, code);
  assert.equal(typeof body.error.message, 'string');
  assert.ok(body.error.message.length > 0);
  assert.ok('details' in body.error, 'details key must be present');
}

test('health, site defaults, security headers and JSON 404 envelopes', async () => {
  await withServer(async (t) => {
    const health = await request(t, 'GET', '/api/health');
    assert.equal(health.status, 200);
    assert.equal(health.json.ok, true);
    assert.equal(health.json.name, 'softdock');
    assert.ok(!Number.isNaN(Date.parse(health.json.time)), 'time is ISO');
    assert.deepEqual(Object.keys(health.json).sort(), ['name', 'ok', 'time']);
    assert.match(health.headers.get('content-type') ?? '', /^application\/json; charset=utf-8/i);
    assert.equal(health.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(health.headers.get('x-frame-options'), 'DENY');
    assert.equal(health.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.ok((health.headers.get('permissions-policy') ?? '').includes('camera=()'));
    assert.equal(health.headers.get('x-powered-by'), null);

    const site = await request(t, 'GET', '/api/site');
    assert.equal(site.status, 200);
    assert.deepEqual(site.json, { settings: DEFAULT_SETTINGS });
    assert.equal(site.headers.get('cache-control'), 'no-store');

    // Unknown /api routes (any method) → 404 JSON envelope, never HTML.
    for (const [method, p] of [
      ['GET', '/api/nope'],
      ['POST', '/api/nope'],
      ['DELETE', '/api/admin/nope'],
      ['GET', '/api'],
    ] as const) {
      const res = await request(t, method, p);
      assert.equal(res.status, 404, `${method} ${p}`);
      assert.match(res.headers.get('content-type') ?? '', /application\/json/);
      assertErrorEnvelope(res.json, 'NOT_FOUND');
      assert.ok(!res.text.includes('<html'));
    }

    // Non-API paths without WEB_DIST → JSON 404.
    const root = await request(t, 'GET', '/');
    assert.equal(root.status, 404);
    assertErrorEnvelope(root.json, 'NOT_FOUND');

    // Malformed JSON on admin endpoints → our 400 envelope, not Express HTML.
    const badJson = await request(t, 'POST', '/api/admin/login', { rawBody: '{"username": "admin", ' });
    assert.equal(badJson.status, 400);
    assert.match(badJson.headers.get('content-type') ?? '', /application\/json/);
    assertErrorEnvelope(badJson.json, 'INVALID_JSON');
    assert.ok(!badJson.text.includes('<html'));

    // JSON body over 1mb → 413 envelope.
    const huge = await request(t, 'POST', '/api/admin/login', {
      body: { username: 'admin', password: 'x'.repeat(1024 * 1024 + 100) },
    });
    assert.equal(huge.status, 413);
    assertErrorEnvelope(huge.json, 'PAYLOAD_TOO_LARGE');
  });
});

test('empty catalog: public lists, unknown slugs/assets/media, invalid query params', async () => {
  await withServer(async (t) => {
    // No demo data unless SEED_DEMO=1.
    const apps = await request(t, 'GET', '/api/apps');
    assert.equal(apps.status, 200);
    assert.deepEqual(apps.json, { items: [], total: 0 });

    const updates = await request(t, 'GET', '/api/updates');
    assert.equal(updates.status, 200);
    assert.deepEqual(updates.json, { items: [] });

    const detail = await request(t, 'GET', '/api/apps/does-not-exist');
    assert.equal(detail.status, 404);
    assertErrorEnvelope(detail.json, 'APP_NOT_FOUND');

    const unknownAsset = await request(t, 'GET', '/api/download/00000000-0000-4000-8000-000000000000');
    assert.equal(unknownAsset.status, 404);
    assertErrorEnvelope(unknownAsset.json, 'ASSET_NOT_FOUND');

    const unknownMedia = await request(t, 'GET', '/api/media/00000000-0000-4000-8000-000000000000');
    assert.equal(unknownMedia.status, 404);
    assertErrorEnvelope(unknownMedia.json, 'MEDIA_NOT_FOUND');

    // Query validation.
    for (const qs of ['sort=bogus', 'platform=amiga', 'platform=windows&sort=nope']) {
      const bad = await request(t, 'GET', `/api/apps?${qs}`);
      assert.equal(bad.status, 400, qs);
      assertErrorEnvelope(bad.json, 'VALIDATION_ERROR');
    }
    // Empty values are treated as absent.
    const emptyParams = await request(t, 'GET', '/api/apps?sort=&platform=&category=&query=');
    assert.equal(emptyParams.status, 200);
    assert.deepEqual(emptyParams.json, { items: [], total: 0 });

    // updates limit parsing never errors.
    for (const qs of ['limit=0', 'limit=-5', 'limit=999', 'limit=abc']) {
      const res = await request(t, 'GET', `/api/updates?${qs}`);
      assert.equal(res.status, 200, qs);
      assert.deepEqual(res.json.items, []);
    }
  });
});

test('SPA hosting via WEB_DIST: static assets, cache headers, history fallback, API precedence', async () => {
  const webDir = mkdtempSync(path.join(os.tmpdir(), 'softdock-web-'));
  try {
    mkdirSync(path.join(webDir, 'assets'), { recursive: true });
    writeFileSync(path.join(webDir, 'index.html'), '<!doctype html><html><body><div id="root">QiuSoft SPA</div></body></html>');
    writeFileSync(path.join(webDir, 'assets', 'app-abc123.js'), 'console.log("softdock-spa");');
    writeFileSync(path.join(webDir, 'robots.txt'), 'User-agent: *\nDisallow:\n');
    writeFileSync(path.join(webDir, '.secret'), 'hidden');

    await withServer(
      async (t) => {
        const root = await request(t, 'GET', '/');
        assert.equal(root.status, 200);
        assert.match(root.headers.get('content-type') ?? '', /text\/html/);
        assert.ok(root.text.includes('QiuSoft SPA'));
        assert.equal(root.headers.get('cache-control'), 'no-cache');
        assert.equal(root.headers.get('x-content-type-options'), 'nosniff');

        const hashed = await request(t, 'GET', '/assets/app-abc123.js');
        assert.equal(hashed.status, 200);
        assert.match(hashed.headers.get('content-type') ?? '', /javascript/);
        assert.equal(hashed.headers.get('cache-control'), 'public, max-age=31536000, immutable');
        assert.ok(hashed.text.includes('softdock-spa'));

        const robots = await request(t, 'GET', '/robots.txt');
        assert.equal(robots.status, 200);
        assert.equal(robots.headers.get('cache-control'), 'public, max-age=3600');

        // History fallback for deep client-side routes.
        for (const route of ['/apps/inknote', '/admin/apps/abc/releases', '/some/deep/path?x=1']) {
          const page = await request(t, 'GET', route);
          assert.equal(page.status, 200, route);
          assert.ok(page.text.includes('QiuSoft SPA'), route);
          assert.equal(page.headers.get('cache-control'), 'no-cache', route);
        }

        // HEAD works and sends no body.
        const head = await request(t, 'HEAD', '/apps/inknote');
        assert.equal(head.status, 200);
        assert.equal(head.buffer.length, 0);

        // /api always wins over the SPA fallback, even for unknown endpoints.
        const apiMissing = await request(t, 'GET', '/api/does-not-exist');
        assert.equal(apiMissing.status, 404);
        assert.match(apiMissing.headers.get('content-type') ?? '', /application\/json/);
        assertErrorEnvelope(apiMissing.json, 'NOT_FOUND');
        assert.ok(!apiMissing.text.includes('QiuSoft SPA'));

        const health = await request(t, 'GET', '/api/health');
        assert.equal(health.status, 200);
        assert.equal(health.json.ok, true);

        // Dotfiles are not served.
        const dot = await request(t, 'GET', '/.secret');
        assert.equal(dot.status, 200); // falls back to index.html, never the dotfile content
        assert.ok(!dot.text.includes('hidden'));

        // Non-GET/HEAD non-API requests do not get the SPA.
        const post = await request(t, 'POST', '/apps/inknote');
        assert.equal(post.status, 404);
        assertErrorEnvelope(post.json, 'NOT_FOUND');
      },
      { WEB_DIST: webDir },
    );
  } finally {
    rmSync(webDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  }
});

test('WEB_DIST pointing at a missing directory silently falls back to API-only', async () => {
  await withServer(
    async (t) => {
      const root = await request(t, 'GET', '/');
      assert.equal(root.status, 404);
      assertErrorEnvelope(root.json, 'NOT_FOUND');
      const health = await request(t, 'GET', '/api/health');
      assert.equal(health.status, 200);
    },
    { WEB_DIST: path.join(os.tmpdir(), 'softdock-web-does-not-exist-xyz') },
  );
});
