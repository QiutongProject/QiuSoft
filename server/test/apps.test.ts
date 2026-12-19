import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  adminRequest,
  appPayload,
  createApp,
  loginAs,
  releasePayload,
  request,
  withServer,
} from './helpers.js';

const UUID_A = '11111111-1111-4111-8111-111111111111';
const UUID_B = '22222222-2222-4222-8222-222222222222';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const DETAIL_KEYS = [
  'category',
  'createdAt',
  'description',
  'developer',
  'downloads',
  'featured',
  'highlights',
  'icon',
  'id',
  'latestRelease',
  'license',
  'name',
  'platforms',
  'releaseCount',
  'releases',
  'screenshots',
  'slug',
  'status',
  'tagline',
  'tags',
  'updatedAt',
  'website',
].sort();

test('app create: defaults, normalization, full shape and draft visibility', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);

    // Minimal payload → documented defaults.
    const minimal = await adminRequest(t, client, 'POST', '/api/admin/apps', {
      body: { name: '  极简应用  ', slug: 'minimal-app', tagline: '  一句话简介  ', category: '  工具  ' },
    });
    assert.equal(minimal.status, 201);
    const app = minimal.json.app;
    assert.deepEqual(Object.keys(app).sort(), DETAIL_KEYS);
    assert.ok(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(app.id), 'uuid v4 id');
    assert.equal(app.name, '极简应用');
    assert.equal(app.slug, 'minimal-app');
    assert.equal(app.tagline, '一句话简介');
    assert.equal(app.category, '工具');
    assert.equal(app.description, '');
    assert.deepEqual(app.tags, []);
    assert.equal(app.icon, null);
    assert.equal(app.developer, '');
    assert.equal(app.website, null);
    assert.equal(app.license, null);
    assert.deepEqual(app.highlights, []);
    assert.deepEqual(app.screenshots, []);
    assert.equal(app.status, 'draft');
    assert.equal(app.featured, false);
    assert.equal(app.downloads, 0);
    assert.equal(app.releaseCount, 0);
    assert.equal(app.latestRelease, null);
    assert.deepEqual(app.platforms, []);
    assert.deepEqual(app.releases, []);
    assert.equal(app.createdAt, app.updatedAt);
    assert.ok(!Number.isNaN(Date.parse(app.createdAt)));

    // Full payload with normalization.
    const full = await adminRequest(t, client, 'POST', '/api/admin/apps', {
      body: appPayload({
        slug: 'full-app',
        name: '完整应用',
        tags: ['  标签一 ', '标签一', '', '   ', '标签二', 'a', 'b', 'c', 'd', 'e', 'f'],
        icon: `/api/media/${UUID_A.toUpperCase()}`,
        highlights: [' 亮点一 ', '', '亮点二'],
        screenshots: [`/api/media/${UUID_B}`, 'https://cdn.example.com/shot.png', ''],
        status: 'published',
        featured: true,
        website: 'https://example.com/full-app',
        license: '  Apache-2.0  ',
        description: '  详细描述  ',
      }),
    });
    assert.equal(full.status, 201);
    const fa = full.json.app;
    assert.deepEqual(fa.tags, ['标签一', '标签二', 'a', 'b', 'c', 'd', 'e', 'f']);
    assert.equal(fa.icon, `/api/media/${UUID_A.toLowerCase()}`, 'media refs normalized to lowercase');
    assert.deepEqual(fa.highlights, ['亮点一', '亮点二']);
    assert.deepEqual(fa.screenshots, [`/api/media/${UUID_B}`, 'https://cdn.example.com/shot.png']);
    assert.equal(fa.license, 'Apache-2.0');
    assert.equal(fa.description, '详细描述');
    assert.equal(fa.status, 'published');
    assert.equal(fa.featured, true);

    // Public catalog only shows published apps.
    const pub = await request(t, 'GET', '/api/apps');
    assert.equal(pub.json.total, 1);
    assert.equal(pub.json.items[0].slug, 'full-app');
    const draftSlug = await request(t, 'GET', '/api/apps/minimal-app');
    assert.equal(draftSlug.status, 404);
    assert.equal(draftSlug.json.error.code, 'APP_NOT_FOUND');

    // Admin sees drafts; GET by id works for drafts.
    const adminList = await adminRequest(t, client, 'GET', '/api/admin/apps');
    assert.equal(adminList.status, 200);
    assert.deepEqual(adminList.json.items.map((a: any) => a.slug).sort(), ['full-app', 'minimal-app']);
    const draftDetail = await adminRequest(t, client, 'GET', `/api/admin/apps/${app.id}`);
    assert.equal(draftDetail.status, 200);
    assert.equal(draftDetail.json.app.slug, 'minimal-app');
    assert.equal(draftDetail.json.app.releases.length, 0);

    // Publish via PUT (partial: only status) → visible publicly.
    const published = await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { status: 'published' } });
    assert.equal(published.status, 200);
    assert.equal(published.json.app.status, 'published');
    assert.equal(published.json.app.name, '极简应用', 'omitted fields keep their values');
    const nowPublic = await request(t, 'GET', '/api/apps/minimal-app');
    assert.equal(nowPublic.status, 200);
    assert.equal(nowPublic.json.app.id, app.id);
    assert.equal((await adminRequest(t, client, 'DELETE', `/api/admin/apps/${app.id}`)).json.ok, true);
    assert.equal((await request(t, 'GET', '/api/apps/minimal-app')).status, 404);
  });
});

test('app validation: every invalid field → 400 VALIDATION_ERROR, nothing is created', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);

    const invalidPayloads: Array<Record<string, unknown>> = [
      { name: '' },
      { name: '   ' },
      { name: 'x'.repeat(61) },
      { name: 123 },
      { slug: 'A' },
      { slug: 'ab cd' },
      { slug: '-abc' },
      { slug: 'abc-' },
      { slug: 'a--b' },
      { slug: 'a' },
      { slug: 'a'.repeat(49) },
      { slug: 'UPPER' },
      { slug: 'abc_def' },
      { tagline: '' },
      { tagline: 'x'.repeat(121) },
      { category: '' },
      { category: 'x'.repeat(31) },
      { description: 'x'.repeat(20001) },
      { description: null },
      { tags: 'not-an-array' },
      { tags: ['ok', 5] },
      { tags: ['x'.repeat(21)] },
      { tags: Array.from({ length: 9 }, (_, i) => `tag${i}`) },
      { icon: 'data:image/png;base64,AAAA' },
      { icon: 'javascript:alert(1)' },
      { icon: 'https://example.com/icon.png' + ' '.repeat(0) + 'x'.repeat(2100) },
      { icon: 'ftp://example.com/icon.png' },
      { icon: 'relative/icon.png' },
      { icon: '/api/media/not-a-uuid' },
      { icon: `/api/media/${UUID_A.replace('4111', '1111')}x` },
      { icon: 42 },
      { website: 'ftp://example.com' },
      { website: 'javascript:alert(1)' },
      { website: 'data:text/html,hi' },
      { website: 'example.com' },
      { website: 'https://user:pass@example.com' },
      { website: 'https://example.com/has space' },
      { license: 'x'.repeat(41) },
      { license: 7 },
      { developer: 'x'.repeat(61) },
      { highlights: 'nope' },
      { highlights: ['x'.repeat(81)] },
      { highlights: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'h7'] },
      { screenshots: 'nope' },
      { screenshots: ['data:image/png;base64,AAAA'] },
      { screenshots: ['/api/media/nope'] },
      { screenshots: ['javascript:alert(1)'] },
      { screenshots: ['a', 'b', 'c', 'd', 'e', 'f', 'g'] },
      { status: 'archived' },
      { featured: 'yes' },
      { featured: 1 },
      { website: 'https://example.com/' + 'x'.repeat(2100) },
    ];

    let index = 0;
    for (const overrides of invalidPayloads) {
      index += 1;
      const res = await adminRequest(t, client, 'POST', '/api/admin/apps', { body: appPayload(overrides) });
      assert.equal(res.status, 400, `payload #${index}: ${JSON.stringify(overrides).slice(0, 120)} → ${res.text.slice(0, 160)}`);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
      assert.equal(typeof res.json.error.details.message, 'string');
      assert.ok(res.json.error.details.message.length > 0);
    }

    // Non-object bodies.
    for (const body of [[], 'text', 42, null]) {
      const res = await adminRequest(t, client, 'POST', '/api/admin/apps', { body });
      assert.equal(res.status, 400);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    }

    // Nothing was created by any invalid request.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM apps').get() as { c: number }).c, 0);
  });
});

test('slug uniqueness: 409 SLUG_TAKEN on create and update; updating an app without changing its slug is fine', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const first = await createApp(t, client, { slug: 'first-app', name: 'First' });
    const second = await createApp(t, client, { slug: 'second-app', name: 'Second' });

    const dup = await adminRequest(t, client, 'POST', '/api/admin/apps', { body: appPayload({ slug: 'first-app' }) });
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error.code, 'SLUG_TAKEN');

    // PUT to another app's slug → 409.
    const conflictUpdate = await adminRequest(t, client, 'PUT', `/api/admin/apps/${second.id}`, { body: { slug: 'first-app' } });
    assert.equal(conflictUpdate.status, 409);
    assert.equal(conflictUpdate.json.error.code, 'SLUG_TAKEN');
    assert.equal((await adminRequest(t, client, 'GET', `/api/admin/apps/${second.id}`)).json.app.slug, 'second-app');

    // PUT keeping own slug (and changing other fields) → OK.
    const keep = await adminRequest(t, client, 'PUT', `/api/admin/apps/${second.id}`, { body: { slug: 'second-app', name: 'Second Renamed' } });
    assert.equal(keep.status, 200);
    assert.equal(keep.json.app.slug, 'second-app');
    assert.equal(keep.json.app.name, 'Second Renamed');

    // Changing to a free slug works and frees the old one.
    const moved = await adminRequest(t, client, 'PUT', `/api/admin/apps/${first.id}`, { body: { slug: 'first-app-renamed' } });
    assert.equal(moved.status, 200);
    assert.equal(moved.json.app.slug, 'first-app-renamed');
    const reused = await adminRequest(t, client, 'POST', '/api/admin/apps', { body: appPayload({ slug: 'first-app' }) });
    assert.equal(reused.status, 201);
  });
});

test('app update: partial updates, clearing nullable fields, updatedAt bump, unknown keys ignored, 404s', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const created = await createApp(t, client, {
      slug: 'update-me',
      tags: ['旧标签'],
      icon: `/api/media/${UUID_A}`,
      website: 'https://example.com/old',
      license: 'MIT',
      highlights: ['旧亮点'],
      screenshots: ['https://cdn.example.com/old.png'],
      featured: true,
      status: 'published',
    });
    await sleep(10);

    // Unknown keys are ignored; omitted fields are kept.
    const updated = await adminRequest(t, client, 'PUT', `/api/admin/apps/${created.id}`, {
      body: { name: '更新后的名字', unknownKey: 'ignored', id: 'hack', createdAt: '1999-01-01T00:00:00.000Z' },
    });
    assert.equal(updated.status, 200);
    const app = updated.json.app;
    assert.equal(app.id, created.id);
    assert.equal(app.name, '更新后的名字');
    assert.equal(app.slug, 'update-me');
    assert.equal(app.tagline, created.tagline);
    assert.equal(app.description, created.description);
    assert.equal(app.category, created.category);
    assert.deepEqual(app.tags, ['旧标签']);
    assert.equal(app.icon, `/api/media/${UUID_A}`);
    assert.equal(app.website, 'https://example.com/old');
    assert.equal(app.license, 'MIT');
    assert.deepEqual(app.highlights, ['旧亮点']);
    assert.deepEqual(app.screenshots, ['https://cdn.example.com/old.png']);
    assert.equal(app.featured, true);
    assert.equal(app.status, 'published');
    assert.equal(app.createdAt, created.createdAt);
    assert.ok(app.updatedAt > created.updatedAt, 'updatedAt must advance');

    // Clearing nullable fields with null and "".
    const cleared = await adminRequest(t, client, 'PUT', `/api/admin/apps/${created.id}`, {
      body: { icon: null, website: '', license: '', tags: [], highlights: [], screenshots: [], featured: false, status: 'draft' },
    });
    assert.equal(cleared.status, 200);
    assert.equal(cleared.json.app.icon, null);
    assert.equal(cleared.json.app.website, null);
    assert.equal(cleared.json.app.license, null);
    assert.deepEqual(cleared.json.app.tags, []);
    assert.deepEqual(cleared.json.app.highlights, []);
    assert.deepEqual(cleared.json.app.screenshots, []);
    assert.equal(cleared.json.app.featured, false);
    assert.equal(cleared.json.app.status, 'draft');

    // Invalid update values → 400 and nothing changes.
    for (const body of [{ name: '' }, { slug: 'Bad Slug' }, { icon: 'data:image/png;base64,AA' }, { status: 'x' }, { tags: 'x' }, { featured: 'true' }, { website: 'javascript:1' }]) {
      const res = await adminRequest(t, client, 'PUT', `/api/admin/apps/${created.id}`, { body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    }
    const unchanged = await adminRequest(t, client, 'GET', `/api/admin/apps/${created.id}`);
    assert.equal(unchanged.json.app.name, '更新后的名字');
    assert.equal(unchanged.json.app.status, 'draft');

    // Unknown ids → 404 APP_NOT_FOUND.
    const missingId = '00000000-0000-4000-8000-000000000000';
    for (const [method, p] of [
      ['GET', `/api/admin/apps/${missingId}`],
      ['PUT', `/api/admin/apps/${missingId}`],
      ['DELETE', `/api/admin/apps/${missingId}`],
    ] as const) {
      const res = await adminRequest(t, client, method, p, method === 'PUT' ? { body: { name: 'x' } } : {});
      assert.equal(res.status, 404, `${method} ${p}`);
      assert.equal(res.json.error.code, 'APP_NOT_FOUND');
    }

    // Non-object PUT body → 400.
    const badBody = await adminRequest(t, client, 'PUT', `/api/admin/apps/${created.id}`, { body: 'nope' });
    assert.equal(badBody.status, 400);
    assert.equal(badBody.json.error.code, 'VALIDATION_ERROR');
  });
});

test('admin app list: status filter, query filter, updatedAt desc; delete cascades releases, assets and events', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const a = await createApp(t, client, { slug: 'list-alpha', name: 'Alpha 笔记', tags: ['笔记'], status: 'published', category: '效率工具' });
    await sleep(5);
    const b = await createApp(t, client, { slug: 'list-beta', name: 'Beta 播放器', tags: ['音乐'], status: 'draft', category: '影音' });
    await sleep(5);
    const c = await createApp(t, client, { slug: 'list-gamma', name: 'Gamma 工具', tags: ['开发'], status: 'published', category: '效率工具' });

    // Admin list: all, sorted updatedAt desc.
    const all = await adminRequest(t, client, 'GET', '/api/admin/apps');
    assert.deepEqual(all.json.items.map((x: any) => x.slug), ['list-gamma', 'list-beta', 'list-alpha']);
    assert.deepEqual(Object.keys(all.json).sort(), ['items']);
    // Each item is an AppSummary (no releases/description).
    assert.ok(!('releases' in all.json.items[0]));
    assert.ok(!('description' in all.json.items[0]));

    const drafts = await adminRequest(t, client, 'GET', '/api/admin/apps?status=draft');
    assert.deepEqual(drafts.json.items.map((x: any) => x.slug), ['list-beta']);
    const published = await adminRequest(t, client, 'GET', '/api/admin/apps?status=published');
    assert.deepEqual(published.json.items.map((x: any) => x.slug), ['list-gamma', 'list-alpha']);
    const badStatus = await adminRequest(t, client, 'GET', '/api/admin/apps?status=weird');
    assert.equal(badStatus.status, 400);
    assert.equal(badStatus.json.error.code, 'VALIDATION_ERROR');

    const q = await adminRequest(t, client, 'GET', '/api/admin/apps?query=' + encodeURIComponent('音乐'));
    assert.deepEqual(q.json.items.map((x: any) => x.slug), ['list-beta']);
    const qCat = await adminRequest(t, client, 'GET', '/api/admin/apps?query=' + encodeURIComponent('效率'));
    assert.deepEqual(qCat.json.items.map((x: any) => x.slug), ['list-gamma', 'list-alpha']);

    // Give app `a` a release with a file-less external asset, plus downloads; then delete it.
    const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${a.id}/releases`, { body: releasePayload() });
    assert.equal(rel.status, 201);
    const assetId = rel.json.release.assets[0].id;
    assert.equal((await request(t, 'GET', `/api/download/${assetId}`)).status, 302);
    assert.equal((await request(t, 'GET', `/api/download/${assetId}`)).status, 302);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 2);

    const del = await adminRequest(t, client, 'DELETE', `/api/admin/apps/${a.id}`);
    assert.equal(del.status, 200);
    assert.deepEqual(del.json, { ok: true });
    assert.equal((await adminRequest(t, client, 'GET', `/api/admin/apps/${a.id}`)).status, 404);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM releases WHERE app_id = ?').get(a.id) as { c: number }).c, 0);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM assets WHERE release_id = ?').get(rel.json.release.id) as { c: number }).c, 0);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 0);
    // Public detail is gone too.
    assert.equal((await request(t, 'GET', '/api/apps/list-alpha')).status, 404);
    // Other apps untouched.
    assert.deepEqual((await adminRequest(t, client, 'GET', '/api/admin/apps')).json.items.map((x: any) => x.slug), ['list-gamma', 'list-beta']);
    assert.equal(b.id, b.id);
    assert.equal(c.id, c.id);
  });
});

test('public catalog: sort, query, category, platform filters; draft releases stay hidden', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);

    // Three published apps + one draft app.
    const alpha = await createApp(t, client, {
      slug: 'alpha', name: 'Alpha 笔记', tagline: '安静地记录想法', category: '效率工具', tags: ['笔记', 'Markdown'], developer: 'Alpha Labs', status: 'published', featured: false,
    });
    await sleep(5);
    const beta = await createApp(t, client, {
      slug: 'beta', name: 'Beta 播放器', tagline: '本地音乐播放器', category: '影音', tags: ['音乐', '播放器'], developer: 'Beta Studio', status: 'published', featured: true,
    });
    await sleep(5);
    const gamma = await createApp(t, client, {
      slug: 'gamma', name: 'Gamma 工具', tagline: '开发者的瑞士军刀', category: '效率工具', tags: ['开发', '命令行'], developer: 'Gamma Works', status: 'published', featured: false,
    });
    const draft = await createApp(t, client, {
      slug: 'delta-draft', name: 'Delta 秘密项目', tagline: '尚未发布', category: '效率工具', tags: ['隐藏'], status: 'draft', featured: true,
    });

    // Releases: alpha (windows + macos), beta (windows), gamma (linux), draft (windows).
    const relAlpha = await adminRequest(t, client, 'POST', `/api/admin/apps/${alpha.id}/releases`, {
      body: releasePayload({ version: '1.0.0', releasedAt: '2026-03-01', assets: [
        { platform: 'macos', arch: 'arm64', label: 'macOS', sourceType: 'external', url: 'https://example.com/alpha-mac.dmg' },
        { platform: 'windows', arch: 'x64', label: 'Windows', sourceType: 'external', url: 'https://example.com/alpha-win.exe' },
      ] }),
    });
    assert.equal(relAlpha.status, 201);
    await sleep(5);
    const relBeta = await adminRequest(t, client, 'POST', `/api/admin/apps/${beta.id}/releases`, {
      body: releasePayload({ version: '2.0.0', releasedAt: '2026-03-05', assets: [
        { platform: 'windows', arch: 'x64', label: 'Windows', sourceType: 'external', url: 'https://example.com/beta-win.exe' },
      ] }),
    });
    assert.equal(relBeta.status, 201);
    const relGamma = await adminRequest(t, client, 'POST', `/api/admin/apps/${gamma.id}/releases`, {
      body: releasePayload({ version: '0.5.0', releasedAt: '2026-02-20', assets: [
        { platform: 'linux', arch: 'x64', label: 'Linux', sourceType: 'external', url: 'https://example.com/gamma-linux.tar.gz' },
      ] }),
    });
    assert.equal(relGamma.status, 201);
    const relDraft = await adminRequest(t, client, 'POST', `/api/admin/apps/${draft.id}/releases`, {
      body: releasePayload({ version: '0.1.0', releasedAt: '2026-03-10', assets: [
        { platform: 'windows', arch: 'x64', label: 'Windows', sourceType: 'external', url: 'https://example.com/delta-win.exe' },
      ] }),
    });
    assert.equal(relDraft.status, 201);

    // Downloads: beta asset ×2, alpha windows asset ×1.
    const betaAsset = relBeta.json.release.assets[0].id;
    await request(t, 'GET', `/api/download/${betaAsset}`);
    await request(t, 'GET', `/api/download/${betaAsset}`);
    const alphaWinAsset = relAlpha.json.release.assets.find((a: any) => a.platform === 'windows').id;
    await request(t, 'GET', `/api/download/${alphaWinAsset}`);

    const slugs = (res: any) => res.json.items.map((x: any) => x.slug);

    const all = await request(t, 'GET', '/api/apps');
    assert.equal(all.status, 200);
    assert.equal(all.json.total, 3);
    assert.deepEqual(slugs(all), ['gamma', 'beta', 'alpha'], 'default sort: updatedAt desc');
    assert.ok(!slugs(all).includes('delta-draft'));

    // Summary shape and computed fields.
    const betaSummary = all.json.items.find((x: any) => x.slug === 'beta');
    assert.equal(betaSummary.downloads, 2);
    assert.equal(betaSummary.releaseCount, 1);
    assert.deepEqual(betaSummary.platforms, ['windows']);
    assert.deepEqual(betaSummary.latestRelease, { id: relBeta.json.release.id, version: '2.0.0', channel: 'stable', releasedAt: '2026-03-05' });
    const alphaSummary = all.json.items.find((x: any) => x.slug === 'alpha');
    assert.equal(alphaSummary.downloads, 1);
    assert.deepEqual(alphaSummary.platforms, ['windows', 'macos'], 'canonical platform order');
    assert.equal(alphaSummary.featured, false);
    assert.equal(alphaSummary.status, 'published');
    assert.deepEqual(alphaSummary.tags, ['笔记', 'Markdown']);
    assert.equal(alphaSummary.icon, null);
    assert.equal(alphaSummary.developer, 'Alpha Labs');

    // Sort variants.
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?sort=updated')), ['gamma', 'beta', 'alpha']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?sort=newest')), ['gamma', 'beta', 'alpha']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?sort=name')), ['alpha', 'beta', 'gamma']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?sort=downloads')), ['beta', 'alpha', 'gamma']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?sort=featured')), ['beta', 'gamma', 'alpha']);

    // Query (case-insensitive substring on name, tagline, developer, category, tags).
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?query=' + encodeURIComponent('笔记'))), ['alpha']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?query=markdown')), ['alpha']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?query=' + encodeURIComponent('音乐'))), ['beta']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?query=GAMMA')), ['gamma']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?query=' + encodeURIComponent('工作室'))), [], 'developer match is literal; "Alpha Labs" has no 工作室');
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?query=labs')), ['alpha']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?query=' + encodeURIComponent('效率'))), ['gamma', 'alpha'], 'category match, updatedAt desc');
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?query=' + encodeURIComponent('秘密'))), [], 'draft must not match');
    const none = await request(t, 'GET', '/api/apps?query=zzzz-nothing');
    assert.deepEqual(none.json, { items: [], total: 0 });

    // Category (exact) and platform filters.
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?category=' + encodeURIComponent('效率工具'))), ['gamma', 'alpha']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?category=' + encodeURIComponent('效率'))), [], 'category is exact, not substring');
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?platform=windows')), ['beta', 'alpha']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?platform=macos')), ['alpha']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?platform=ios')), []);

    // Combined filters + sort.
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?platform=windows&query=' + encodeURIComponent('播放器') + '&sort=downloads')), ['beta']);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?category=' + encodeURIComponent('效率工具') + '&platform=windows&sort=name')), ['alpha']);

    // Detail: draft still 404 publicly, but admin gets it.
    assert.equal((await request(t, 'GET', '/api/apps/delta-draft')).status, 404);
    const draftAdmin = await adminRequest(t, client, 'GET', `/api/admin/apps/${draft.id}`);
    assert.equal(draftAdmin.status, 200);
    assert.equal(draftAdmin.json.app.releases.length, 1);

    // Publishing the draft makes its release appear in the public catalog and updates feed.
    await adminRequest(t, client, 'PUT', `/api/admin/apps/${draft.id}`, { body: { status: 'published' } });
    const afterPublish = await request(t, 'GET', '/api/apps');
    assert.equal(afterPublish.json.total, 4);
    assert.deepEqual(slugs(await request(t, 'GET', '/api/apps?sort=featured')), ['delta-draft', 'beta', 'gamma', 'alpha']);
    const updatesAfter = await request(t, 'GET', '/api/updates?limit=1');
    assert.equal(updatesAfter.json.items[0].app.slug, 'delta-draft');

    // Un-publishing hides it again.
    await adminRequest(t, client, 'PUT', `/api/admin/apps/${draft.id}`, { body: { status: 'draft' } });
    assert.equal((await request(t, 'GET', '/api/apps')).json.total, 3);
    assert.equal((await request(t, 'GET', '/api/apps/delta-draft')).status, 404);
  });
});
