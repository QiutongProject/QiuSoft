import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import {
  adminRequest,
  appPayload,
  createApp,
  loginAs,
  releasePayload,
  request,
  uploadFile,
  withServer,
} from './helpers.js';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

const ASSET_KEYS = [
  'arch',
  'createdAt',
  'downloads',
  'fileName',
  'id',
  'label',
  'platform',
  'releaseId',
  'sha256',
  'size',
  'sortOrder',
  'sourceType',
  'url',
].sort();

const RELEASE_KEYS = ['appId', 'assets', 'channel', 'createdAt', 'id', 'notes', 'releasedAt', 'title', 'updatedAt', 'version'].sort();

async function publishedApp(t: any, client: any, overrides: Record<string, unknown> = {}): Promise<any> {
  return createApp(t, client, { slug: 'release-app', name: '发布测试应用', status: 'published', ...overrides });
}

test('release create: validation, defaults, file + external asset filling, version conflict, upload in-use rules', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const app = await publishedApp(t, client);

    const pkgData = 'MZ-fake-installer-bytes\n'.repeat(20);
    const pkg = await uploadFile(t, client, 'package', { data: pkgData, name: 'Tool-Setup-1.0.0.exe', type: 'application/x-msdownload' });
    const pkg2 = await uploadFile(t, client, 'package', { data: 'second-package', name: 'Tool-Setup-1.0.0.dmg' });
    const pkg3 = await uploadFile(t, client, 'package', { data: 'third-package', name: 'Tool-Setup-1.0.0.AppImage' });
    const image = await uploadFile(t, client, 'image', { data: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64'), name: 'icon.png', type: 'image/png' });

    const baseAsset = { platform: 'windows', arch: 'x64', label: 'Windows 安装包', sourceType: 'external', url: 'https://example.com/a.exe' };
    const missingAppId = '00000000-0000-4000-8000-000000000000';
    const missingApp = await adminRequest(t, client, 'POST', `/api/admin/apps/${missingAppId}/releases`, { body: releasePayload() });
    assert.equal(missingApp.status, 404);
    assert.equal(missingApp.json.error.code, 'APP_NOT_FOUND');

    // --- Validation: each payload must fail with 400 VALIDATION_ERROR before touching the DB ---
    const invalidBodies: Array<Record<string, unknown>> = [
      { assets: [baseAsset] }, // version missing
      releasePayload({ version: '' }),
      releasePayload({ version: 'v'.repeat(31) }),
      releasePayload({ version: 1 }),
      releasePayload({ channel: 'nightly' }),
      releasePayload({ channel: null }),
      releasePayload({ title: 'x'.repeat(101) }),
      releasePayload({ title: 5 }),
      releasePayload({ notes: 'n'.repeat(20001) }),
      releasePayload({ notes: 5 }),
      releasePayload({ releasedAt: '2026-13-01' }),
      releasePayload({ releasedAt: '2026-02-30' }),
      releasePayload({ releasedAt: '2026/01/01' }),
      releasePayload({ releasedAt: '20260101' }),
      releasePayload({ releasedAt: '' }),
      releasePayload({ releasedAt: '2026-1-5' }),
      releasePayload({ assets: undefined }),
      releasePayload({ assets: 'nope' }),
      releasePayload({ assets: [] }),
      releasePayload({ assets: Array.from({ length: 21 }, () => baseAsset) }),
      releasePayload({ assets: [null] }),
      releasePayload({ assets: [{ ...baseAsset, platform: 'amiga' }] }),
      releasePayload({ assets: [{ ...baseAsset, sourceType: 'torrent' }] }),
      releasePayload({ assets: [{ ...baseAsset, label: '' }] }),
      releasePayload({ assets: [{ ...baseAsset, label: 'x'.repeat(81) }] }),
      releasePayload({ assets: [{ ...baseAsset, arch: 'a'.repeat(25) }] }),
      releasePayload({ assets: [{ ...baseAsset, arch: 5 }] }),
      releasePayload({ assets: [{ ...baseAsset, url: '' }] }),
      releasePayload({ assets: [{ ...baseAsset, url: 'ftp://example.com/a.exe' }] }),
      releasePayload({ assets: [{ ...baseAsset, url: 'javascript:alert(1)' }] }),
      releasePayload({ assets: [{ ...baseAsset, url: 'data:text/plain,hi' }] }),
      releasePayload({ assets: [{ ...baseAsset, url: undefined }] }),
      releasePayload({ assets: [{ platform: 'windows', label: 'File', sourceType: 'file' }] }),
      releasePayload({ assets: [{ platform: 'windows', label: 'File', sourceType: 'file', uploadId: 'no-such-upload' }] }),
      releasePayload({ assets: [{ platform: 'windows', label: 'File', sourceType: 'file', uploadId: image.id }] }),
    ];
    let i = 0;
    for (const body of invalidBodies) {
      i += 1;
      const res = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, { body });
      assert.equal(res.status, 400, `invalid body #${i}: ${JSON.stringify(body).slice(0, 140)} → ${res.text.slice(0, 200)}`);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
      assert.equal(typeof res.json.error.details.message, 'string');
    }
    // Unknown upload: details.message explains.
    const unknownUpload = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({ assets: [{ platform: 'windows', label: 'File', sourceType: 'file', uploadId: 'no-such-upload' }] }),
    });
    assert.equal(unknownUpload.status, 400);
    assert.equal(unknownUpload.json.error.code, 'VALIDATION_ERROR');
    assert.match(unknownUpload.json.error.details.message, /不存在|已被清理/);
    assert.equal(unknownUpload.json.error.details.field, 'assets[0].uploadId');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM releases').get() as { c: number }).c, 0, 'no release created by invalid requests');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM assets').get() as { c: number }).c, 0);

    // --- Create with defaults (only version + assets) ---
    const created = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: { version: ' 1.0.0 ', assets: [{ platform: 'windows', label: '默认发布', sourceType: 'external', url: 'https://example.com/default.exe' }] },
    });
    assert.equal(created.status, 201);
    assert.deepEqual(Object.keys(created.json).sort(), ['app', 'release']);
    const rel = created.json.release;
    assert.deepEqual(Object.keys(rel).sort(), RELEASE_KEYS);
    assert.equal(rel.appId, app.id);
    assert.equal(rel.version, '1.0.0');
    assert.equal(rel.channel, 'stable');
    assert.equal(rel.title, '');
    assert.equal(rel.notes, '');
    assert.equal(rel.releasedAt, new Date().toISOString().slice(0, 10), 'releasedAt defaults to today (UTC)');
    assert.equal(rel.createdAt, rel.updatedAt);
    assert.equal(rel.assets[0].arch, '', 'arch defaults to ""');
    assert.equal(rel.assets[0].downloads, 0);
    assert.ok(created.json.app.updatedAt > app.updatedAt, 'creating a release bumps app.updatedAt');
    assert.equal(created.json.app.releaseCount, 1);
    assert.equal(created.json.app.latestRelease.id, rel.id);
    assert.deepEqual(created.json.app.releases.map((r: any) => r.version), ['1.0.0']);

    // --- Full create: file asset filled from upload + external asset nulls + order ---
    const second = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({
        version: '1.1.0',
        channel: 'beta',
        title: '测试版本',
        notes: '修复若干问题',
        releasedAt: '2030-01-01',
        assets: [
          { platform: 'macos', arch: 'arm64', label: 'macOS 安装包', sourceType: 'file', uploadId: pkg2.id },
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包', sourceType: 'file', uploadId: pkg.id, url: 'https://ignored.example.com' },
          { platform: 'linux', arch: 'x64', label: 'Linux 安装包', sourceType: 'external', url: 'https://example.com/linux.tar.gz' },
        ],
      }),
    });
    assert.equal(second.status, 201);
    const rel2 = second.json.release;
    assert.equal(rel2.version, '1.1.0');
    assert.equal(rel2.channel, 'beta');
    assert.equal(rel2.title, '测试版本');
    assert.equal(rel2.notes, '修复若干问题');
    assert.equal(rel2.releasedAt, '2030-01-01');
    assert.equal(rel2.assets.length, 3);
    rel2.assets.forEach((asset: any, index: number) => {
      assert.deepEqual(Object.keys(asset).sort(), ASSET_KEYS);
      assert.equal(asset.releaseId, rel2.id);
      assert.equal(asset.sortOrder, index, 'sortOrder = array index');
      assert.equal(asset.downloads, 0);
      assert.equal(asset.createdAt, rel2.createdAt);
      assert.ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(asset.id));
    });
    const [macAsset, winAsset, linuxAsset] = rel2.assets;
    assert.equal(macAsset.sourceType, 'file');
    assert.equal(macAsset.fileName, 'Tool-Setup-1.0.0.dmg');
    assert.equal(macAsset.size, Buffer.byteLength('second-package'));
    assert.equal(macAsset.sha256, sha256('second-package'));
    assert.equal(macAsset.url, null);
    assert.equal(winAsset.fileName, 'Tool-Setup-1.0.0.exe');
    assert.equal(winAsset.size, Buffer.byteLength(pkgData));
    assert.equal(winAsset.sha256, sha256(pkgData));
    assert.equal(winAsset.url, null, 'url is ignored for file assets');
    assert.equal(linuxAsset.sourceType, 'external');
    assert.equal(linuxAsset.fileName, null);
    assert.equal(linuxAsset.size, null);
    assert.equal(linuxAsset.sha256, null);
    assert.equal(linuxAsset.url, 'https://example.com/linux.tar.gz');

    // App detail in response: releases sorted releasedAt desc; latestRelease prefers stable over newer beta.
    assert.deepEqual(second.json.app.releases.map((r: any) => r.version), ['1.1.0', '1.0.0']);
    assert.equal(second.json.app.latestRelease.version, '1.0.0', 'stable release preferred even though beta is newer');
    assert.equal(second.json.app.latestRelease.channel, 'stable');
    assert.deepEqual(second.json.app.platforms, ['windows', 'macos', 'linux']);
    assert.equal(second.json.app.releaseCount, 2);

    // --- Version conflict within app → 409 VERSION_TAKEN ---
    const dupVersion = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({ version: '1.0.0', assets: [{ platform: 'windows', label: 'x', sourceType: 'external', url: 'https://example.com/x.exe' }] }),
    });
    assert.equal(dupVersion.status, 409);
    assert.equal(dupVersion.json.error.code, 'VERSION_TAKEN');

    // Same version in a different app is fine.
    const otherApp = await createApp(t, client, { slug: 'other-release-app', name: '另一个应用', status: 'published' });
    const otherRel = await adminRequest(t, client, 'POST', `/api/admin/apps/${otherApp.id}/releases`, {
      body: releasePayload({ version: '1.0.0', assets: [{ platform: 'windows', label: 'x', sourceType: 'external', url: 'https://example.com/x.exe' }] }),
    });
    assert.equal(otherRel.status, 201);

    // --- Upload in-use rules ---
    // Same upload twice within one release → 409 UPLOAD_IN_USE.
    const dupInRelease = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({ version: '2.0.0', assets: [
        { platform: 'windows', label: 'A', sourceType: 'file', uploadId: pkg3.id },
        { platform: 'linux', label: 'B', sourceType: 'file', uploadId: pkg3.id },
      ] }),
    });
    assert.equal(dupInRelease.status, 409);
    assert.equal(dupInRelease.json.error.code, 'UPLOAD_IN_USE');

    // Upload already referenced by another asset (same app or another app) → 409 UPLOAD_IN_USE.
    for (const [appId, version, uploadId] of [
      [app.id, '2.1.0', pkg.id],
      [otherApp.id, '2.2.0', pkg2.id],
    ] as const) {
      const res = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
        body: releasePayload({ version, assets: [{ platform: 'windows', label: 'A', sourceType: 'file', uploadId }] }),
      });
      assert.equal(res.status, 409, `${version} ${uploadId}`);
      assert.equal(res.json.error.code, 'UPLOAD_IN_USE');
    }
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM releases').get() as { c: number }).c, 3, 'only the 3 valid releases exist');

    // 400 (unknown upload) takes precedence over 409 (in-use) when both appear.
    const precedence = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({ version: '3.0.0', assets: [
        { platform: 'windows', label: 'in-use', sourceType: 'file', uploadId: pkg.id },
        { platform: 'windows', label: 'unknown', sourceType: 'file', uploadId: 'nope' },
      ] }),
    });
    assert.equal(precedence.status, 400);
    assert.equal(precedence.json.error.code, 'VALIDATION_ERROR');

    // Image upload cannot be used as a package asset.
    const imageAsPkg = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({ version: '3.1.0', assets: [{ platform: 'windows', label: 'img', sourceType: 'file', uploadId: image.id }] }),
    });
    assert.equal(imageAsPkg.status, 400);
    assert.equal(imageAsPkg.json.error.code, 'VALIDATION_ERROR');
  });
});

test('latestRelease: newest stable by releasedAt then createdAt; falls back to newest overall when only betas exist', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const app = await createApp(t, client, { slug: 'latest-app', name: 'Latest', status: 'published' });
    const external = (label: string) => [{ platform: 'windows', label, sourceType: 'external', url: 'https://example.com/x.exe' }];

    const mk = (version: string, channel: 'stable' | 'beta', releasedAt: string) =>
      adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, { body: releasePayload({ version, channel, releasedAt, assets: external(version) }) });

    // Stable 1.0.0 (older date) and beta 1.1.0 (newer date) → stable wins.
    await mk('1.0.0', 'stable', '2026-01-10');
    await mk('1.1.0-beta.1', 'beta', '2026-01-20');
    let detail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    assert.equal(detail.latestRelease.version, '1.0.0');
    assert.equal(detail.platforms.includes('windows'), true);
    // Releases list is by releasedAt desc regardless of channel.
    assert.deepEqual(detail.releases.map((r: any) => r.version), ['1.1.0-beta.1', '1.0.0']);

    // Newer stable wins.
    await mk('1.0.1', 'stable', '2026-01-25');
    detail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    assert.equal(detail.latestRelease.version, '1.0.1');
    // Another older stable doesn't change it.
    await mk('0.9.0', 'stable', '2025-12-31');
    detail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    assert.equal(detail.latestRelease.version, '1.0.1');

    // Beta-only app → newest beta is latest.
    const betaOnly = await createApp(t, client, { slug: 'beta-only', name: 'Beta Only', status: 'published' });
    const mkBeta = (version: string, releasedAt: string) =>
      adminRequest(t, client, 'POST', `/api/admin/apps/${betaOnly.id}/releases`, { body: releasePayload({ version, channel: 'beta', releasedAt, assets: external(version) }) });
    await mkBeta('0.1.0-beta.1', '2026-01-01');
    await mkBeta('0.2.0-beta.1', '2026-01-05');
    await mkBeta('0.2.0-beta.2', '2026-01-05');
    const betaDetail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${betaOnly.id}`)).json.app;
    // Same releasedAt: createdAt desc → the later-created beta.2 wins.
    assert.equal(betaDetail.latestRelease.version, '0.2.0-beta.2');
    assert.equal(betaDetail.latestRelease.channel, 'beta');
    assert.deepEqual(betaDetail.releases.map((r: any) => r.version), ['0.2.0-beta.2', '0.2.0-beta.1', '0.1.0-beta.1']);
  });
});

test('release PUT: keep/update/remove assets by id, keep current upload when uploadId omitted, swap uploads, preserve counters, delete events of removed assets', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const app = await publishedApp(t, client, { slug: 'put-app', name: 'PUT 测试' });

    const u1 = await uploadFile(t, client, 'package', { data: 'package-one-bytes', name: 'One-Setup-1.0.0.exe' });
    const u2 = await uploadFile(t, client, 'package', { data: 'package-two-bytes', name: 'Two-Setup-0.9.0.dmg' });
    const u3 = await uploadFile(t, client, 'package', { data: 'package-three-bytes', name: 'Three-Setup-2.0.0.AppImage' });

    // R1 (v1.0.0): A1 file(u1, windows), A2 external(linux).
    const r1Res = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({
        version: '1.0.0',
        releasedAt: '2026-01-10',
        title: '原始标题',
        notes: '原始日志',
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包', sourceType: 'file', uploadId: u1.id },
          { platform: 'linux', arch: 'x64', label: 'Linux 外部下载', sourceType: 'external', url: 'https://example.com/original-linux.tar.gz' },
        ],
      }),
    });
    assert.equal(r1Res.status, 201);
    const r1 = r1Res.json.release;
    const a1 = r1.assets[0];
    const a2 = r1.assets[1];
    assert.equal(a1.fileName, 'One-Setup-1.0.0.exe');
    assert.equal(a1.size, Buffer.byteLength('package-one-bytes'));

    // R2 (v0.9.0): A3 file(u2, macos).
    const r2Res = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({
        version: '0.9.0',
        releasedAt: '2026-01-01',
        assets: [{ platform: 'macos', arch: 'arm64', label: 'macOS 安装包', sourceType: 'file', uploadId: u2.id }],
      }),
    });
    assert.equal(r2Res.status, 201);
    const r2 = r2Res.json.release;
    const a3 = r2.assets[0];

    // Downloads: A1 ×2, A2 ×1, A3 ×1.
    assert.equal((await request(t, 'GET', `/api/download/${a1.id}`)).status, 200);
    assert.equal((await request(t, 'GET', `/api/download/${a1.id}`)).status, 200);
    assert.equal((await request(t, 'GET', `/api/download/${a2.id}`)).status, 302);
    assert.equal((await request(t, 'GET', `/api/download/${a3.id}`)).status, 200);
    const downloadsBefore = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app.downloads;
    assert.equal(downloadsBefore, 4);

    const before = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    const r1Before = before.releases.find((r: any) => r.id === r1.id);
    await sleep(10);

    // --- PUT R1: reorder, update A1 (omit uploadId → keep current upload), update A2 URL, add new file asset (u3) ---
    const put1 = await adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, {
      body: releasePayload({
        version: '1.0.1',
        releasedAt: '2026-01-11',
        title: '更新后的标题',
        notes: '更新后的日志',
        assets: [
          { id: a2.id, platform: 'linux', arch: 'x64', label: 'Linux 新标签', sourceType: 'external', url: 'https://example.com/new-linux.tar.gz' },
          { platform: 'windows', arch: 'x64', label: '新 Windows 资源', sourceType: 'file', uploadId: u3.id },
          { id: a1.id, platform: 'macos', arch: 'arm64', label: '重命名后的文件资源', sourceType: 'file' },
        ],
      }),
    });
    assert.equal(put1.status, 200, put1.text);
    assert.deepEqual(Object.keys(put1.json).sort(), ['app', 'release']);
    const updated = put1.json.release;
    assert.equal(updated.id, r1.id);
    assert.equal(updated.version, '1.0.1');
    assert.equal(updated.title, '更新后的标题');
    assert.equal(updated.notes, '更新后的日志');
    assert.equal(updated.releasedAt, '2026-01-11');
    assert.equal(updated.createdAt, r1.createdAt);
    assert.ok(updated.updatedAt > r1.updatedAt);
    assert.equal(updated.assets.length, 3);

    const [keptExternal, newFile, keptFile] = updated.assets;
    // Kept external asset: same id, downloads preserved, URL/label/order updated.
    assert.equal(keptExternal.id, a2.id);
    assert.equal(keptExternal.label, 'Linux 新标签');
    assert.equal(keptExternal.url, 'https://example.com/new-linux.tar.gz');
    assert.equal(keptExternal.downloads, 1);
    assert.equal(keptExternal.sortOrder, 0);
    assert.equal(keptExternal.createdAt, a2.createdAt);
    // New file asset from u3.
    assert.notEqual(newFile.id, a1.id);
    assert.notEqual(newFile.id, a2.id);
    assert.equal(newFile.sourceType, 'file');
    assert.equal(newFile.fileName, 'Three-Setup-2.0.0.AppImage');
    assert.equal(newFile.size, Buffer.byteLength('package-three-bytes'));
    assert.equal(newFile.sha256, sha256('package-three-bytes'));
    assert.equal(newFile.downloads, 0);
    assert.equal(newFile.sortOrder, 1);
    // Kept file asset without uploadId: id, upload, file fields, downloads, createdAt preserved; metadata updated.
    assert.equal(keptFile.id, a1.id);
    assert.equal(keptFile.platform, 'macos');
    assert.equal(keptFile.arch, 'arm64');
    assert.equal(keptFile.label, '重命名后的文件资源');
    assert.equal(keptFile.sourceType, 'file');
    assert.equal(keptFile.fileName, 'One-Setup-1.0.0.exe');
    assert.equal(keptFile.size, Buffer.byteLength('package-one-bytes'));
    assert.equal(keptFile.sha256, sha256('package-one-bytes'));
    assert.equal(keptFile.url, null);
    assert.equal(keptFile.downloads, 2);
    assert.equal(keptFile.sortOrder, 2);
    assert.equal(keptFile.createdAt, a1.createdAt);
    // Downloads still work through the kept upload (streams the original package bytes).
    const dl = await request(t, 'GET', `/api/download/${keptFile.id}`);
    assert.equal(dl.status, 200);
    assert.equal(dl.buffer.toString(), 'package-one-bytes');

    // App detail in response reflects the update (downloads at response time: A1 2 + A2 1 + new asset 0 = 3... plus A3 1 = 4).
    assert.equal(put1.json.app.releases.find((r: any) => r.id === r1.id).version, '1.0.1');
    assert.equal(put1.json.app.downloads, 4);
    assert.equal(put1.json.app.latestRelease.version, '1.0.1');
    assert.ok(put1.json.app.updatedAt > before.updatedAt);

    // --- Swap uploads between two kept assets: A1 takes u3, newFile takes u1. Final effective uploads are unique. ---
    const swap = await adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, {
      body: releasePayload({
        version: '1.0.1',
        releasedAt: '2026-01-11',
        assets: [
          { id: keptFile.id, platform: 'windows', arch: 'x64', label: 'A1 现在用 u3', sourceType: 'file', uploadId: u3.id },
          { id: newFile.id, platform: 'linux', arch: 'x64', label: 'newFile 现在用 u1', sourceType: 'file', uploadId: u1.id },
          { id: keptExternal.id, platform: 'linux', arch: 'x64', label: 'Linux 新标签', sourceType: 'external', url: 'https://example.com/new-linux.tar.gz' },
        ],
      }),
    });
    assert.equal(swap.status, 200, swap.text);
    const [swapA1, swapNew, swapExt] = swap.json.release.assets;
    assert.equal(swapA1.id, keptFile.id);
    assert.equal(swapA1.fileName, 'Three-Setup-2.0.0.AppImage');
    assert.equal(swapA1.sha256, sha256('package-three-bytes'));
    assert.equal(swapA1.downloads, 3, 'downloads live on the asset row, not the upload (2 seeded + 1 GET above)');
    assert.equal(swapNew.id, newFile.id);
    assert.equal(swapNew.fileName, 'One-Setup-1.0.0.exe');
    assert.equal(swapNew.sha256, sha256('package-one-bytes'));
    assert.equal(swapNew.downloads, 0);
    assert.equal(swapExt.id, keptExternal.id);
    assert.equal(swapExt.downloads, 1);
    // Download A1 → now serves u3 bytes.
    const dlSwap = await request(t, 'GET', `/api/download/${swapA1.id}`);
    assert.equal(dlSwap.buffer.toString(), 'package-three-bytes');

    // --- External → file on a kept asset: needs uploadId; without it → 400. ---
    const extToFileNoUpload = await adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, {
      body: releasePayload({
        version: '1.0.1',
        assets: [{ id: swapExt.id, platform: 'linux', label: '外链改文件', sourceType: 'file' }],
      }),
    });
    assert.equal(extToFileNoUpload.status, 400);
    assert.equal(extToFileNoUpload.json.error.code, 'VALIDATION_ERROR');
    // With uploadId (u2 belongs to R2's asset → 409 in-use).
    const extToFileInUse = await adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, {
      body: releasePayload({
        version: '1.0.1',
        assets: [{ id: swapExt.id, platform: 'linux', label: '外链改文件', sourceType: 'file', uploadId: u2.id }],
      }),
    });
    assert.equal(extToFileInUse.status, 409);
    assert.equal(extToFileInUse.json.error.code, 'UPLOAD_IN_USE');

    // --- External → file with a free upload works; old external URL is cleared. ---
    // First detach u2 from R2 by deleting R2? Keep R2 for the in-use checks; use no new upload — u1/u3 are in use by R1's own assets.
    // So first remove A1 (frees u3), then convert the external asset to file with u3.
    const removeAndConvert = await adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, {
      body: releasePayload({
        version: '1.0.1',
        releasedAt: '2026-01-11',
        assets: [{ id: swapExt.id, platform: 'linux', arch: 'x64', label: '改为文件资源', sourceType: 'file', uploadId: u3.id }],
      }),
    });
    assert.equal(removeAndConvert.status, 200, removeAndConvert.text);
    const remaining = removeAndConvert.json.release.assets;
    assert.equal(remaining.length, 1);
    const converted = remaining[0];
    assert.equal(converted.id, swapExt.id);
    assert.equal(converted.sourceType, 'file');
    assert.equal(converted.fileName, 'Three-Setup-2.0.0.AppImage');
    assert.equal(converted.url, null);
    assert.equal(converted.downloads, 1, 'kept asset keeps its downloads even when its source type changes');
    assert.equal(converted.createdAt, swapExt.createdAt);
    // Removed assets (A1 and newFile) are gone, along with their download events.
    for (const removedId of [swapA1.id, swapNew.id]) {
      assert.equal((await request(t, 'GET', `/api/download/${removedId}`)).status, 404);
      assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM assets WHERE id = ?').get(removedId) as { c: number }).c, 0);
      assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events WHERE asset_id = ?').get(removedId) as { c: number }).c, 0);
    }
    // Events remaining: A2's 1 (now converted asset) + A3's 1 = 2.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 2);
    const stats = (await adminRequest(t, client, 'GET', '/api/admin/stats')).json;
    assert.equal(stats.downloads.total, 2);
    // App downloads: converted asset 1 + A3 1 = 2.
    const appAfter = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    assert.equal(appAfter.downloads, 2);
    assert.equal(appAfter.releaseCount, 2);

    // The removed assets' uploads (u1, u3? u3 is now used by converted) — u1 is unreferenced and deletable; u2 still in use by R2.
    const delU1 = await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${u1.id}`);
    assert.equal(delU1.status, 200);
    assert.deepEqual(delU1.json, { ok: true });
    const delU2 = await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${u2.id}`);
    assert.equal(delU2.status, 409);
    assert.equal(delU2.json.error.code, 'UPLOAD_IN_USE');
  });
});

test('release PUT validation: foreign/duplicate ids, upload conflicts, version conflicts; delete release cascades', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const app = await publishedApp(t, client, { slug: 'put-validation-app', name: 'PUT 校验' });
    const u1 = await uploadFile(t, client, 'package', { data: 'u1', name: 'one.bin' });
    const u2 = await uploadFile(t, client, 'package', { data: 'u2', name: 'two.bin' });
    const u3 = await uploadFile(t, client, 'package', { data: 'u3', name: 'three.bin' });

    const makeRelease = async (version: string, assetInputs: any[]) => {
      const res = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, { body: releasePayload({ version, assets: assetInputs }) });
      assert.equal(res.status, 201, res.text);
      return res.json.release;
    };

    const r1 = await makeRelease('1.0.0', [
      { platform: 'windows', label: 'R1 文件 A', sourceType: 'file', uploadId: u1.id },
    ]);
    const r2 = await makeRelease('2.0.0', [
      { platform: 'windows', label: 'R2 文件 B', sourceType: 'file', uploadId: u2.id },
    ]);
    const r1Asset = r1.assets[0];
    const r2Asset = r2.assets[0];

    const base = { version: '1.0.0', assets: [{ platform: 'windows', label: 'x', sourceType: 'external', url: 'https://example.com/x.exe' }] };
    const put = (body: unknown) => adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, { body });

    // Unknown release → 404 RELEASE_NOT_FOUND.
    const missing = await adminRequest(t, client, 'PUT', '/api/admin/releases/00000000-0000-4000-8000-000000000000', { body: releasePayload() });
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error.code, 'RELEASE_NOT_FOUND');
    const missingDelete = await adminRequest(t, client, 'DELETE', '/api/admin/releases/00000000-0000-4000-8000-000000000000');
    assert.equal(missingDelete.status, 404);
    assert.equal(missingDelete.json.error.code, 'RELEASE_NOT_FOUND');

    // Version conflict: r1 → 2.0.0 (used by r2) → 409; keeping own version is fine.
    const versionConflict = await put({ ...base, version: '2.0.0' });
    assert.equal(versionConflict.status, 409);
    assert.equal(versionConflict.json.error.code, 'VERSION_TAKEN');
    // Keeping its own version is excluded from the uniqueness check; the file asset is kept by id without uploadId.
    const keepOwn = await put(releasePayload({ version: '1.0.0', assets: [{ id: r1Asset.id, platform: 'windows', label: 'R1 文件 A', sourceType: 'file' }] }));
    assert.equal(keepOwn.status, 200, keepOwn.text);
    assert.equal(keepOwn.json.release.assets[0].id, r1Asset.id);
    assert.equal(keepOwn.json.release.assets[0].fileName, 'one.bin');

    // id belonging to another release → 400.
    const foreignId = await put(releasePayload({ version: '1.0.0', assets: [{ id: r2Asset.id, platform: 'windows', label: '偷来的', sourceType: 'file' }] }));
    assert.equal(foreignId.status, 400);
    assert.equal(foreignId.json.error.code, 'VALIDATION_ERROR');
    // Nonexistent id → 400 (even for external assets).
    const ghostId = await put(releasePayload({ version: '1.0.0', assets: [{ id: '00000000-0000-4000-8000-000000000000', platform: 'windows', label: '幽灵', sourceType: 'external', url: 'https://example.com/g.exe' }] }));
    assert.equal(ghostId.status, 400);
    assert.equal(ghostId.json.error.code, 'VALIDATION_ERROR');
    // Duplicate id in one request → 400.
    const dupId = await put(releasePayload({ version: '1.0.0', assets: [
      { id: r1Asset.id, platform: 'windows', label: 'A', sourceType: 'file' },
      { id: r1Asset.id, platform: 'linux', label: 'B', sourceType: 'file' },
    ] }));
    assert.equal(dupId.status, 400);
    assert.equal(dupId.json.error.code, 'VALIDATION_ERROR');
    // New file asset without id and without uploadId → 400.
    const newFileNoUpload = await put(releasePayload({ version: '1.0.0', assets: [{ platform: 'windows', label: '新文件', sourceType: 'file' }] }));
    assert.equal(newFileNoUpload.status, 400);
    assert.equal(newFileNoUpload.json.error.code, 'VALIDATION_ERROR');
    // Unknown uploadId → 400 with details.message.
    const unknownUpload = await put(releasePayload({ version: '1.0.0', assets: [{ platform: 'windows', label: '新文件', sourceType: 'file', uploadId: 'nope' }] }));
    assert.equal(unknownUpload.status, 400);
    assert.equal(unknownUpload.json.error.code, 'VALIDATION_ERROR');
    assert.equal(unknownUpload.json.error.details.field, 'assets[0].uploadId');

    // In-use conflicts:
    // (a) upload referenced by another release (u2 in r2) → 409.
    const otherReleaseUpload = await put(releasePayload({ version: '1.0.0', assets: [{ platform: 'windows', label: 'x', sourceType: 'file', uploadId: u2.id }] }));
    assert.equal(otherReleaseUpload.status, 409);
    assert.equal(otherReleaseUpload.json.error.code, 'UPLOAD_IN_USE');
    // (b) same upload twice in the new list → 409.
    const dupUpload = await put(releasePayload({ version: '1.0.0', assets: [
      { platform: 'windows', label: 'A', sourceType: 'file', uploadId: u3.id },
      { platform: 'linux', label: 'B', sourceType: 'file', uploadId: u3.id },
    ] }));
    assert.equal(dupUpload.status, 409);
    assert.equal(dupUpload.json.error.code, 'UPLOAD_IN_USE');
    // (c) kept asset silently keeping u1 (uploadId omitted) + a new asset explicitly taking u1 → 409.
    const implicitPlusExplicit = await put(releasePayload({ version: '1.0.0', assets: [
      { id: r1Asset.id, platform: 'windows', label: '保留 u1', sourceType: 'file' },
      { platform: 'linux', label: '又用 u1', sourceType: 'file', uploadId: u1.id },
    ] }));
    assert.equal(implicitPlusExplicit.status, 409);
    assert.equal(implicitPlusExplicit.json.error.code, 'UPLOAD_IN_USE');
    // (d) kept external asset converted to file with u1 while file asset still keeps u1 implicitly → 409.
    // Add an external asset to r1 first so it can be converted in place.
    const addExt = await put(releasePayload({ version: '1.0.0', assets: [
      { id: r1Asset.id, platform: 'windows', label: 'R1 文件 A', sourceType: 'file' },
      { platform: 'linux', label: '外链', sourceType: 'external', url: 'https://example.com/e.tar.gz' },
    ] }));
    assert.equal(addExt.status, 200, addExt.text);
    const extId = addExt.json.release.assets[1].id as string;
    const extConvertConflict = await put(releasePayload({ version: '1.0.0', assets: [
      { id: r1Asset.id, platform: 'windows', label: '保留 u1', sourceType: 'file' },
      { id: extId, platform: 'linux', label: '外链转文件', sourceType: 'file', uploadId: u1.id },
    ] }));
    assert.equal(extConvertConflict.status, 409);
    assert.equal(extConvertConflict.json.error.code, 'UPLOAD_IN_USE');

    // Failed PUTs changed nothing: r1 still has its file asset + the external asset added above.
    const afterFailures = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    const r1Now = afterFailures.releases.find((r: any) => r.id === r1.id);
    assert.equal(r1Now.version, '1.0.0');
    assert.equal(r1Now.assets.length, 2);
    assert.equal(r1Now.assets[0].id, r1Asset.id);
    assert.equal(r1Now.assets[0].fileName, 'one.bin');
    assert.equal(r1Now.assets[1].id, extId);
    assert.equal(r1Now.assets[1].sourceType, 'external');

    // PUT with structurally invalid body / missing assets → 400 and no change.
    for (const body of [{}, { version: '1.0.0' }, releasePayload({ version: '1.0.0', assets: [] }), releasePayload({ version: '1.0.0', assets: 'x' })]) {
      const res = await put(body);
      assert.equal(res.status, 400);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    }

    // --- DELETE r2: cascades its assets and events; its upload becomes unreferenced/deletable; version reusable. ---
    // Give r2 one download so there is an event to cascade.
    assert.equal((await request(t, 'GET', `/api/download/${r2Asset.id}`)).status, 200);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 1);
    await sleep(5);
    const del = await adminRequest(t, client, 'DELETE', `/api/admin/releases/${r2.id}`);
    assert.equal(del.status, 200);
    assert.deepEqual(del.json, { ok: true });
    assert.equal((await request(t, 'GET', `/api/download/${r2Asset.id}`)).status, 404);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM assets WHERE id = ?').get(r2Asset.id) as { c: number }).c, 0);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM releases WHERE id = ?').get(r2.id) as { c: number }).c, 0);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 0);
    // r2's upload (u2) is now unreferenced → can be deleted; r1's upload (u1) is still referenced → 409.
    assert.equal((await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${u2.id}`)).status, 200);
    const delU1 = await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${u1.id}`);
    assert.equal(delU1.status, 409);
    assert.equal(delU1.json.error.code, 'UPLOAD_IN_USE');
    // Version 2.0.0 can be reused; the app's updatedAt was bumped by the delete.
    const reuse = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, { body: releasePayload({ version: '2.0.0' }) });
    assert.equal(reuse.status, 201);
    const appAfter = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    assert.ok(appAfter.updatedAt >= afterFailures.updatedAt);
    assert.equal(appAfter.releaseCount, 2, 'r1 + the re-created 2.0.0 (r2 was deleted)');
  });
});

test('release PUT: file → external clears the upload and frees it; a new asset may take over an upload freed in the same save', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const app = await publishedApp(t, client, { slug: 'convert-app', name: '转换测试' });
    const u1 = await uploadFile(t, client, 'package', { data: 'old-file-bytes', name: 'old-setup.exe' });
    const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({ version: '1.0.0', assets: [{ platform: 'windows', arch: 'x64', label: '旧文件', sourceType: 'file', uploadId: u1.id }] }),
    });
    assert.equal(rel.status, 201);
    const a1 = rel.json.release.assets[0];
    // Seed one download so we can verify the counter survives the source-type change.
    assert.equal((await request(t, 'GET', `/api/download/${a1.id}`)).status, 200);

    // In one save: A1 becomes an external link (frees u1), and a new asset takes over u1.
    const put = await adminRequest(t, client, 'PUT', `/api/admin/releases/${rel.json.release.id}`, {
      body: releasePayload({
        version: '1.0.0',
        assets: [
          { id: a1.id, platform: 'windows', arch: 'x64', label: '改为外链', sourceType: 'external', url: 'https://example.com/moved-old-setup.exe' },
          { platform: 'linux', arch: 'x64', label: '新文件接手旧安装包', sourceType: 'file', uploadId: u1.id },
        ],
      }),
    });
    assert.equal(put.status, 200, put.text);
    const [external, newFile] = put.json.release.assets;
    // A1: same id, now external, file metadata cleared, downloads preserved.
    assert.equal(external.id, a1.id);
    assert.equal(external.sourceType, 'external');
    assert.equal(external.url, 'https://example.com/moved-old-setup.exe');
    assert.equal(external.fileName, null);
    assert.equal(external.size, null);
    assert.equal(external.sha256, null);
    assert.equal(external.downloads, 1);
    assert.equal(external.createdAt, a1.createdAt);
    assert.equal(external.sortOrder, 0);
    // New asset: fresh id, owns the freed upload.
    assert.notEqual(newFile.id, a1.id);
    assert.equal(newFile.sourceType, 'file');
    assert.equal(newFile.fileName, 'old-setup.exe');
    assert.equal(newFile.sha256, sha256('old-file-bytes'));
    assert.equal(newFile.downloads, 0);
    assert.equal(newFile.sortOrder, 1);
    // Old download URL now redirects; the new asset streams the bytes.
    const extRes = await request(t, 'GET', `/api/download/${a1.id}`);
    assert.equal(extRes.status, 302);
    assert.equal(extRes.headers.get('location'), 'https://example.com/moved-old-setup.exe');
    const fileRes = await request(t, 'GET', `/api/download/${newFile.id}`);
    assert.equal(fileRes.status, 200);
    assert.equal(fileRes.buffer.toString(), 'old-file-bytes');
    // A1's counter went 1 (seed) + 1 (302 GET) = 2; app total = 2 + 1 = 3.
    const detail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`)).json.app;
    assert.equal(detail.releases[0].assets[0].downloads, 2);
    assert.equal(detail.releases[0].assets[1].downloads, 1);
    assert.equal(detail.downloads, 3);
    // u1 is still referenced by newFile → delete refused.
    const del = await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${u1.id}`);
    assert.equal(del.status, 409);
    assert.equal(del.json.error.code, 'UPLOAD_IN_USE');
  });
});
