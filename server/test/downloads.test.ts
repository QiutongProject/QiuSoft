import assert from 'node:assert/strict';
import { existsSync, rmSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import {
  adminRequest,
  createApp,
  loginAs,
  releasePayload,
  request,
  uploadFile,
  withServer,
} from './helpers.js';

function expectedDisposition(name: string): string {
  let fallback = '';
  for (const ch of name) {
    const code = ch.codePointAt(0) ?? 0;
    if (code >= 0x20 && code <= 0x7e && ch !== '"' && ch !== '\\' && ch !== ';') fallback += ch;
    else fallback += '_';
  }
  fallback = fallback.trim();
  if (fallback === '' || !/[A-Za-z0-9]/.test(fallback)) fallback = 'download';
  fallback = fallback.slice(0, 150);
  const encoded = encodeURIComponent(name).replace(/['()*]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`);
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

const BINARY = Buffer.from(Array.from({ length: 4096 }, (_, i) => i % 256));

test('file download: streams bytes with attachment headers, increments counters on GET, HEAD does not increment', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const app = await createApp(t, client, { slug: 'dl-app', name: '下载测试应用', status: 'published' });

    const fileName = '极速工具 安装包 v2.0.exe';
    const pkg = await uploadFile(t, client, 'package', { data: BINARY, name: fileName, type: 'application/octet-stream' });
    const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({
        version: '1.0.0',
        releasedAt: '2026-02-01',
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包', sourceType: 'file', uploadId: pkg.id },
          { platform: 'macos', arch: 'arm64', label: 'macOS 下载', sourceType: 'external', url: 'https://example.com/downloads/dl-app-1.0.0.dmg' },
        ],
      }),
    });
    assert.equal(rel.status, 201, rel.text);
    const fileAsset = rel.json.release.assets[0];
    const extAsset = rel.json.release.assets[1];
    assert.equal(fileAsset.fileName, fileName);

    // --- GET file asset ---
    const res = await request(t, 'GET', `/api/download/${fileAsset.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'application/octet-stream');
    assert.equal(res.headers.get('content-length'), String(BINARY.length));
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('content-disposition'), expectedDisposition(fileName));
    // The header is valid: ascii fallback contains only safe ASCII; filename* carries the UTF-8 name.
    const cd = res.headers.get('content-disposition') ?? '';
    const asciiPart = /filename="([^"]*)"/.exec(cd)?.[1] ?? '';
    assert.match(asciiPart, /^[\x20-\x7e]+$/);
    assert.ok(!/["\\;]/.test(asciiPart));
    assert.equal(/filename\*=UTF-8''([^;]+)/.exec(cd)?.[1], encodeURIComponent(fileName));
    assert.deepEqual(res.buffer, BINARY, 'downloaded bytes must match the uploaded package exactly');
    // Security headers are present too.
    assert.equal(res.headers.get('x-frame-options'), 'DENY');
    assert.equal(res.headers.get('cache-control'), 'no-store');

    // Counter + event after one GET.
    let detail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    assert.equal(detail.releases[0].assets[0].downloads, 1);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events WHERE asset_id = ?').get(fileAsset.id) as { c: number }).c, 1);

    // --- HEAD: same headers, no body, NO increment ---
    const head = await request(t, 'HEAD', `/api/download/${fileAsset.id}`);
    assert.equal(head.status, 200);
    assert.equal(head.buffer.length, 0);
    assert.equal(head.headers.get('content-length'), String(BINARY.length));
    assert.equal(head.headers.get('content-type'), 'application/octet-stream');
    assert.equal(head.headers.get('content-disposition'), expectedDisposition(fileName));
    assert.equal(head.headers.get('x-content-type-options'), 'nosniff');
    detail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    assert.equal(detail.releases[0].assets[0].downloads, 1, 'HEAD must not increment downloads');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 1);

    // Second GET increments again; event rows carry today's UTC day.
    assert.equal((await request(t, 'GET', `/api/download/${fileAsset.id}`)).status, 200);
    detail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    assert.equal(detail.releases[0].assets[0].downloads, 2);
    assert.equal(detail.downloads, 2);
    const events = t.db.prepare('SELECT asset_id, day, created_at FROM download_events ORDER BY id').all() as Array<{ asset_id: string; day: string; created_at: string }>;
    assert.equal(events.length, 2);
    for (const event of events) {
      assert.equal(event.asset_id, fileAsset.id);
      assert.equal(event.day, todayUtc());
      assert.equal(event.day, event.created_at.slice(0, 10));
    }

    // --- External asset: 302 with Location, counter increments on GET only ---
    const ext = await request(t, 'GET', `/api/download/${extAsset.id}`);
    assert.equal(ext.status, 302);
    assert.equal(ext.headers.get('location'), 'https://example.com/downloads/dl-app-1.0.0.dmg');
    assert.equal(ext.buffer.length, 0);
    const extHead = await request(t, 'HEAD', `/api/download/${extAsset.id}`);
    assert.equal(extHead.status, 302);
    assert.equal(extHead.headers.get('location'), 'https://example.com/downloads/dl-app-1.0.0.dmg');
    assert.equal(extHead.buffer.length, 0);
    detail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    assert.equal(detail.releases[0].assets[1].downloads, 1, 'external GET increments once, HEAD does not');
    assert.equal(detail.downloads, 3);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 3);
  });
});

test('Content-Disposition is sanitized for quotes/semicolons/control characters and non-ASCII names', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const app = await createApp(t, client, { slug: 'cd-app', name: 'CD', status: 'published' });
    const names = [
      'my "quoted"; tool.exe',
      'evil\r\nX-Injected: 1.exe',
      '工具(v2)*.zip',
      'plain.bin',
    ];
    const assets: any[] = [];
    for (const [index, name] of names.entries()) {
      const pkg = await uploadFile(t, client, 'package', { data: `content-${index}`, name });
      assets.push({ platform: 'other', arch: '', label: `Asset ${index}`, sourceType: 'file', uploadId: pkg.id });
    }
    const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, { body: releasePayload({ version: '1.0.0', assets }) });
    assert.equal(rel.status, 201, rel.text);

    for (const [index, asset] of rel.json.release.assets.entries()) {
      const res = await request(t, 'GET', `/api/download/${asset.id}`);
      assert.equal(res.status, 200, `asset ${index}`);
      // No header injection: the response has no X-Injected header and the disposition is a single line.
      assert.equal(res.headers.get('x-injected'), null);
      const cd = res.headers.get('content-disposition') ?? '';
      assert.ok(!cd.includes('\r') && !cd.includes('\n'), 'no CR/LF in Content-Disposition');
      assert.ok(cd.startsWith('attachment; filename="'), cd);
      // The ascii fallback is quoted safely; the UTF-8 name is percent-encoded in filename*.
      const m = /^attachment; filename="([^"]*)"; filename\*=UTF-8''([^;]+)$/.exec(cd);
      assert.ok(m, `unexpected Content-Disposition format: ${cd}`);
      assert.ok(!/["\\;]/.test(m![1]!), 'ascii fallback must not contain quote/backslash/semicolon');
      assert.match(m![1]!, /^[\x20-\x7e]+$/);
      // filename* decodes to the sanitized original name (control characters removed at upload time).
      const decoded = decodeURIComponent(m![2]!);
      const storedName = asset.fileName as string;
      assert.equal(decoded, storedName);
      assert.ok(!/[\r\n]/.test(storedName), 'control characters stripped from stored file name');
      if (index === 0) {
        assert.equal(decoded, 'my "quoted"; tool.exe');
        assert.ok(!m![1]!.includes('"'));
        assert.match(m![1]!, /^my _quoted__ tool\.exe$/);
      }
      if (index === 1) {
        // CR/LF stripped on upload; the name is one line.
        assert.equal(decoded, 'evilX-Injected: 1.exe');
        assert.ok(m![1]!.includes('evilX-Injected'));
      }
      if (index === 2) {
        assert.match(m![2]!, /%28v2%29%2A/);
        assert.equal(decodeURIComponent(m![2]!), '工具(v2)*.zip');
      }
      if (index === 3) {
        assert.equal(cd, `attachment; filename="plain.bin"; filename*=UTF-8''plain.bin`);
      }
      assert.equal(res.buffer.toString(), `content-${index}`, 'body is exactly the uploaded content');
    }
  });
});

test('download visibility: draft apps 404, unpublished 404, missing file 404, tampered stored names rejected, no counters move', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const app = await createApp(t, client, { slug: 'vis-app', name: '可见性', status: 'draft' });
    const pkg = await uploadFile(t, client, 'package', { data: 'visible-bytes', name: 'vis.bin' });
    const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({
        version: '1.0.0',
        assets: [
          { platform: 'windows', label: 'File', sourceType: 'file', uploadId: pkg.id },
          { platform: 'linux', label: 'External', sourceType: 'external', url: 'https://example.com/vis.tar.gz' },
        ],
      }),
    });
    assert.equal(rel.status, 201);
    const fileId = rel.json.release.assets[0].id;
    const extId = rel.json.release.assets[1].id;

    // Draft app: both assets 404, counters stay at zero.
    for (const id of [fileId, extId]) {
      const res = await request(t, 'GET', `/api/download/${id}`);
      assert.equal(res.status, 404, id);
      assert.equal(res.json.error.code, 'ASSET_NOT_FOUND');
      const head = await request(t, 'HEAD', `/api/download/${id}`);
      assert.equal(head.status, 404);
    }
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 0);
    assert.equal((t.db.prepare('SELECT COALESCE(SUM(downloads), 0) AS s FROM assets').get() as { s: number }).s, 0);

    // Publish → works.
    await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { status: 'published' } });
    assert.equal((await request(t, 'GET', `/api/download/${fileId}`)).status, 200);
    assert.equal((await request(t, 'GET', `/api/download/${extId}`)).status, 302);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 2);

    // Un-publish → 404 again and no more events.
    await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { status: 'draft' } });
    assert.equal((await request(t, 'GET', `/api/download/${fileId}`)).status, 404);
    assert.equal((await request(t, 'GET', `/api/download/${extId}`)).status, 404);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 2);
    await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { status: 'published' } });

    // Unknown / malformed asset ids.
    for (const id of ['00000000-0000-4000-8000-000000000000', 'nope', '..%2f..%2fetc%2fpasswd']) {
      const res = await request(t, 'GET', `/api/download/${id}`);
      assert.equal(res.status, 404, id);
      assert.equal(res.json.error.code, 'ASSET_NOT_FOUND', id);
    }

    // Missing file on disk → 404 FILE_NOT_FOUND; counter and events unchanged for both GET and HEAD.
    const storedPath = path.join(t.config.uploadsDir, `${pkg.id}.bin`);
    assert.ok(existsSync(storedPath));
    const before = (t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c;
    rmSync(storedPath);
    for (const method of ['GET', 'HEAD']) {
      const res = await request(t, method, `/api/download/${fileId}`);
      assert.equal(res.status, 404, method);
      assert.match(res.headers.get('content-type') ?? '', /application\/json/, method);
      if (method === 'GET') assert.equal(res.json.error.code, 'FILE_NOT_FOUND');
    }
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, before, 'failed downloads must not count');

    // Tampered stored_name (path traversal / absolute path) is refused even if the DB is compromised.
    const outside = path.join(t.dataDir, 'secret.txt');
    const { writeFileSync } = await import('node:fs');
    writeFileSync(outside, 'TOP-SECRET');
    for (const stored of ['../secret.txt', '..\\secret.txt', outside, '/etc/passwd', `${pkg.id}.bin/../../secret.txt`]) {
      t.db.prepare('UPDATE uploads SET stored_name = ? WHERE id = ?').run(stored, pkg.id);
      const res = await request(t, 'GET', `/api/download/${fileId}`);
      assert.equal(res.status, 404, stored);
      assert.equal(res.json.error.code, 'FILE_NOT_FOUND', stored);
      assert.ok(!res.text.includes('TOP-SECRET'));
    }

    // Restore a valid file name and make sure the asset still works afterwards (no lingering bad state).
    t.db.prepare('UPDATE uploads SET stored_name = ? WHERE id = ?').run(`${pkg.id}.bin`, pkg.id);
    writeFileSync(storedPath, 'visible-bytes');
    const ok = await request(t, 'GET', `/api/download/${fileId}`);
    assert.equal(ok.status, 200);
    assert.equal(ok.buffer.toString(), 'visible-bytes');
  });
});

test('external assets: Location is normalized and safe; invalid stored URLs are never redirected to', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const app = await createApp(t, client, { slug: 'ext-app', name: '外链', status: 'published' });
    const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({
        version: '1.0.0',
        assets: [
          { platform: 'ios', label: 'App Store', sourceType: 'external', url: 'https://example.com/store/app?id=1&ref=softdock' },
          { platform: 'web', label: '中文路径', sourceType: 'external', url: 'https://example.com/下载/工具.zip' },
        ],
      }),
    });
    assert.equal(rel.status, 201, rel.text);
    const [a1, a2] = rel.json.release.assets;

    const r1 = await request(t, 'GET', `/api/download/${a1.id}`);
    assert.equal(r1.status, 302);
    assert.equal(r1.headers.get('location'), 'https://example.com/store/app?id=1&ref=softdock');

    const r2 = await request(t, 'GET', `/api/download/${a2.id}`);
    assert.equal(r2.status, 302);
    // The Location header is ASCII-safe (percent-encoded path) and points at the same resource.
    const location = r2.headers.get('location') ?? '';
    assert.match(location, /^[\x21-\x7e]+$/);
    assert.equal(decodeURIComponent(new URL(location).pathname), '/下载/工具.zip');

    // Tampered DB URL (javascript: / data:) is never emitted as a redirect.
    for (const bad of ['javascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'ftp://example.com/x', 'not a url']) {
      t.db.prepare('UPDATE assets SET url = ? WHERE id = ?').run(bad, a1.id);
      const res = await request(t, 'GET', `/api/download/${a1.id}`);
      assert.equal(res.status, 404, bad);
      assert.equal(res.json.error.code, 'ASSET_NOT_FOUND', bad);
      assert.equal(res.headers.get('location'), null, bad);
    }
  });
});
