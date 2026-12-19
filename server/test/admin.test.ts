import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  adminRequest,
  createApp,
  loginAs,
  PNG_1X1,
  releasePayload,
  request,
  uploadFile,
  withServer,
} from './helpers.js';

const DAY_MS = 86_400_000;

function utcDate(offsetDays: number): string {
  const now = new Date();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(today + offsetDays * DAY_MS).toISOString().slice(0, 10);
}

test('settings: defaults, partial update, trimming, unknown keys ignored, persistence to /api/site', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);

    // Auth required.
    assert.equal((await request(t, 'GET', '/api/admin/settings')).status, 401);

    const initial = await adminRequest(t, client, 'GET', '/api/admin/settings');
    assert.equal(initial.status, 200);
    const defaults = initial.json.settings;
    assert.deepEqual(defaults, {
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
    });

    // Empty patch is a no-op success.
    const noop = await adminRequest(t, client, 'PUT', '/api/admin/settings', { body: {} });
    assert.equal(noop.status, 200);
    assert.deepEqual(noop.json.settings, defaults);

    // Partial update with unknown keys and padded strings.
    const patch = {
      siteName: '  我的软件站  ',
      tagline: ' 更安静的下载站 ',
      heroTitle: '把好软件放在一起',
      announcement: '  周末维护通知：周六凌晨 2 点例行升级  ',
      contactEmail: '  hello@example.com  ',
      contactGithub: '  octocat  ',
      contactDouyin: ' 123456789 ',
      contactDouyinUrl: ' https://www.douyin.com/user/MS4wLjABAAAAexample ',
      contactQq: ' 123456789 ',
      icp: ' 京ICP备00000000号-1 ',
      unknownKey: 'ignored',
      anotherUnknown: { nested: true },
    };
    const put = await adminRequest(t, client, 'PUT', '/api/admin/settings', { body: patch });
    assert.equal(put.status, 200);
    assert.deepEqual(Object.keys(put.json).sort(), ['settings']);
    const s = put.json.settings;
    assert.equal(s.siteName, '我的软件站');
    assert.equal(s.tagline, '更安静的下载站');
    assert.equal(s.heroTitle, '把好软件放在一起');
    assert.equal(s.announcement, '周末维护通知：周六凌晨 2 点例行升级');
    assert.equal(s.contactEmail, 'hello@example.com');
    assert.equal(s.contactGithub, 'octocat');
    assert.equal(s.contactDouyin, '123456789');
    assert.equal(s.contactDouyinUrl, 'https://www.douyin.com/user/MS4wLjABAAAAexample');
    assert.equal(s.contactQq, '123456789');
    assert.equal(s.icp, '京ICP备00000000号-1');
    // Unspecified fields unchanged; unknown keys never leak into settings.
    assert.equal(s.description, defaults.description);
    assert.equal(s.heroBadge, defaults.heroBadge);
    assert.equal(s.heroSubtitle, defaults.heroSubtitle);
    assert.equal(s.footerNote, defaults.footerNote);
    assert.deepEqual(Object.keys(s).sort(), Object.keys(defaults).sort());

    // Public /api/site reflects the same settings.
    const site = await request(t, 'GET', '/api/site');
    assert.deepEqual(site.json, { settings: s });
    // Admin GET reflects them too.
    assert.deepEqual((await adminRequest(t, client, 'GET', '/api/admin/settings')).json.settings, s);

    // Clearing optional fields to empty strings is allowed.
    const cleared = await adminRequest(t, client, 'PUT', '/api/admin/settings', {
      body: {
        tagline: '',
        description: '',
        heroBadge: '',
        heroTitle: '',
        heroSubtitle: '',
        announcement: '',
        footerNote: '',
        icp: '',
        contactEmail: '',
        contactGithub: '',
        contactDouyin: '',
        contactDouyinUrl: '',
        contactQq: '',
      },
    });
    assert.equal(cleared.status, 200);
    for (const key of ['tagline', 'description', 'heroBadge', 'heroTitle', 'heroSubtitle', 'announcement', 'footerNote', 'icp', 'contactEmail', 'contactGithub', 'contactDouyin', 'contactDouyinUrl', 'contactQq']) {
      assert.equal(cleared.json.settings[key], '', key);
    }
    assert.equal(cleared.json.settings.siteName, '我的软件站', 'siteName is required (1..40) and stays');

    // Survives a second PUT and is stored (not just in memory).
    const rowCount = (t.db.prepare('SELECT COUNT(*) AS c FROM settings').get() as { c: number }).c;
    assert.ok(rowCount > 0);

    // Max-length values are accepted.
    const maxed = await adminRequest(t, client, 'PUT', '/api/admin/settings', {
      body: {
        siteName: 'S'.repeat(40),
        tagline: 'T'.repeat(80),
        description: 'D'.repeat(300),
        heroBadge: 'B'.repeat(60),
        heroTitle: 'H'.repeat(80),
        heroSubtitle: 'U'.repeat(240),
        announcement: 'A'.repeat(240),
        footerNote: 'F'.repeat(200),
        icp: 'I'.repeat(80),
        contactEmail: 'a'.repeat(60) + '@' + 'b'.repeat(47) + '.example.com',
        contactGithub: 'G'.repeat(39),
        contactDouyin: '9'.repeat(40),
        contactDouyinUrl: 'https://www.douyin.com/user/' + 'a'.repeat(272),
        contactQq: '9'.repeat(12),
      },
    });
    assert.equal(maxed.status, 200, maxed.text);
    assert.equal(maxed.json.settings.siteName.length, 40);
    assert.equal(maxed.json.settings.description.length, 300);
    assert.equal(maxed.json.settings.contactEmail.length, 120);
    assert.equal(maxed.json.settings.contactGithub.length, 39);
    assert.equal(maxed.json.settings.contactDouyin.length, 40);
    assert.equal(maxed.json.settings.contactQq.length, 12);
    assert.equal(maxed.json.settings.contactDouyinUrl.length, 300);
    // ...and the persisted row round-trips.
    assert.equal((await request(t, 'GET', '/api/site')).json.settings.contactEmail, maxed.json.settings.contactEmail);
  });
});

test('settings validation: per-field limits/types, invalid email, atomic failure (no partial save)', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);

    const invalid: Array<Record<string, unknown>> = [
      { siteName: '' },
      { siteName: '   ' },
      { siteName: 'S'.repeat(41) },
      { siteName: null },
      { siteName: 5 },
      { siteName: ['a'] },
      { tagline: 'T'.repeat(81) },
      { tagline: null },
      { description: 'D'.repeat(301) },
      { heroBadge: 'B'.repeat(61) },
      { heroTitle: 'H'.repeat(81) },
      { heroSubtitle: 'U'.repeat(241) },
      { announcement: 'A'.repeat(241) },
      { footerNote: 'F'.repeat(201) },
      { icp: 'I'.repeat(81) },
      { contactEmail: 'not-an-email' },
      { contactEmail: 'a@b' },
      { contactEmail: 'a b@example.com' },
      { contactEmail: 'a..b@example.com' },
      { contactEmail: '.a@example.com' },
      { contactEmail: 'a@' + 'b'.repeat(120) + '.com' },
      { contactEmail: 42 },
      { contactEmail: null },
      { contactGithub: 'G'.repeat(40) },
      { contactGithub: '-bad-start' },
      { contactGithub: 'bad-end-' },
      { contactGithub: 'bad name' },
      { contactGithub: 'https://github.com/someone' },
      { contactGithub: '用户' },
      { contactGithub: 42 },
      { contactGithub: null },
      { contactDouyin: '9'.repeat(41) },
      { contactDouyin: 'bad id' },
      { contactDouyin: 'https://www.douyin.com/user/x' },
      { contactDouyin: '抖音号' },
      { contactDouyin: 42 },
      { contactDouyin: null },
      { contactQq: '1234' },
      { contactQq: '0123456' },
      { contactQq: '12345a' },
      { contactQq: '1234567890123' },
      { contactQq: 42 },
      { contactQq: null },
      { contactDouyinUrl: 'http://www.douyin.com/user/x' },
      { contactDouyinUrl: 'https://example.com/user/x' },
      { contactDouyinUrl: 'https://www.douyin.com' },
      { contactDouyinUrl: 'https://www.douyin.com/' },
      { contactDouyinUrl: 'javascript:alert(1)' },
      { contactDouyinUrl: 'https://www.douyin.com/user/' + 'a'.repeat(273) },
      { contactDouyinUrl: 42 },
      { contactDouyinUrl: null },
    ];
    let index = 0;
    for (const patch of invalid) {
      index += 1;
      const res = await adminRequest(t, client, 'PUT', '/api/admin/settings', { body: patch });
      assert.equal(res.status, 400, `patch #${index}: ${JSON.stringify(patch).slice(0, 80)} → ${res.text.slice(0, 160)}`);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
      assert.equal(typeof res.json.error.details.message, 'string');
    }

    // Atomic: a valid field alongside an invalid one must not be persisted.
    const mixed = await adminRequest(t, client, 'PUT', '/api/admin/settings', {
      body: { siteName: '不应被保存', contactEmail: 'bad-email' },
    });
    assert.equal(mixed.status, 400);
    assert.equal((await request(t, 'GET', '/api/site')).json.settings.siteName, 'QiuSoft');
    assert.equal((await request(t, 'GET', '/api/site')).json.settings.contactEmail, '');

    // Non-object bodies.
    for (const body of [[], 'text', 42, null]) {
      const res = await adminRequest(t, client, 'PUT', '/api/admin/settings', { body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    }
    // Missing CSRF → 403 before validation.
    const noCsrf = await request(t, 'PUT', '/api/admin/settings', { cookie: client.cookie, body: { siteName: 'X' } });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.json.error.code, 'CSRF_FAILED');
    assert.equal((await request(t, 'GET', '/api/site')).json.settings.siteName, 'QiuSoft');
  });
});

test('stats: zeroed shape, app/release counts, 7-day UTC byDay, totals, storage and recentApps', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);

    // --- Empty database: documented shape, 7 byDay entries ending today (UTC). ---
    const empty = await adminRequest(t, client, 'GET', '/api/admin/stats');
    assert.equal(empty.status, 200);
    assert.deepEqual(Object.keys(empty.json).sort(), ['apps', 'downloads', 'recentApps', 'releases', 'storage']);
    assert.deepEqual(empty.json.apps, { total: 0, published: 0, drafts: 0 });
    assert.equal(empty.json.releases, 0);
    assert.deepEqual(empty.json.storage, { bytes: 0, uploads: 0 });
    assert.deepEqual(empty.json.recentApps, []);
    assert.deepEqual(empty.json.downloads, {
      total: 0,
      last7Days: 0,
      byDay: [utcDate(-6), utcDate(-5), utcDate(-4), utcDate(-3), utcDate(-2), utcDate(-1), utcDate(0)].map((date) => ({ date, count: 0 })),
    });

    // --- Populate: 6 apps (2 published with releases, 1 published without, 3 drafts), uploads, downloads. ---
    const publishedA = await createApp(t, client, { slug: 'stat-a', name: 'Stats A', status: 'published' });
    const publishedB = await createApp(t, client, { slug: 'stat-b', name: 'Stats B', status: 'published' });
    await createApp(t, client, { slug: 'stat-c', name: 'Stats C', status: 'published' });
    await createApp(t, client, { slug: 'stat-d', name: 'Stats D', status: 'draft' });
    await createApp(t, client, { slug: 'stat-e', name: 'Stats E', status: 'draft' });
    await createApp(t, client, { slug: 'stat-f', name: 'Stats F', status: 'draft' });

    const relA = await adminRequest(t, client, 'POST', `/api/admin/apps/${publishedA.id}/releases`, {
      body: releasePayload({
        version: '1.0.0',
        assets: [
          { platform: 'windows', label: 'Win', sourceType: 'external', url: 'https://example.com/a-win.exe' },
          { platform: 'linux', label: 'Linux', sourceType: 'external', url: 'https://example.com/a-linux.tar.gz' },
        ],
      }),
    });
    const relA2 = await adminRequest(t, client, 'POST', `/api/admin/apps/${publishedA.id}/releases`, {
      body: releasePayload({ version: '2.0.0-beta.1', channel: 'beta', assets: [{ platform: 'windows', label: 'Win', sourceType: 'external', url: 'https://example.com/a2-win.exe' }] }),
    });
    const relB = await adminRequest(t, client, 'POST', `/api/admin/apps/${publishedB.id}/releases`, {
      body: releasePayload({ version: '1.0.0', assets: [{ platform: 'macos', label: 'Mac', sourceType: 'external', url: 'https://example.com/b-mac.dmg' }] }),
    });
    assert.equal(relA.status, 201);
    assert.equal(relA2.status, 201);
    assert.equal(relB.status, 201);
    const aWin = relA.json.release.assets[0].id;
    const bMac = relB.json.release.assets[0].id;

    // Two uploads: bytes add up to the sum of stored sizes.
    const pkg = await uploadFile(t, client, 'package', { data: 'stats-package-bytes', name: 'stat.zip' });
    const img = await uploadFile(t, client, 'image', { data: PNG_1X1, name: 'stat.png', type: 'image/png' });

    // Real downloads today: 3 on A win, 1 on B mac.
    for (let i = 0; i < 3; i += 1) assert.equal((await request(t, 'GET', `/api/download/${aWin}`)).status, 302);
    assert.equal((await request(t, 'GET', `/api/download/${bMac}`)).status, 302);
    // HEAD does not count.
    assert.equal((await request(t, 'HEAD', `/api/download/${aWin}`)).status, 302);

    // Simulate older events: one 7 days ago (outside the window), one 6 days ago, one 3 days ago.
    const insertEvent = t.db.prepare('INSERT INTO download_events (asset_id, created_at, day) VALUES (?, ?, ?)');
    for (const offset of [-7, -6, -3]) {
      const day = utcDate(offset);
      insertEvent.run(aWin, `${day}T10:00:00.000Z`, day);
    }

    const stats = (await adminRequest(t, client, 'GET', '/api/admin/stats')).json;
    assert.deepEqual(stats.apps, { total: 6, published: 3, drafts: 3 });
    assert.equal(stats.releases, 3);
    assert.deepEqual(stats.storage, { bytes: pkg.size + img.size, uploads: 2 });
    assert.equal(stats.downloads.total, 7, '4 real + 3 simulated events');
    assert.equal(stats.downloads.last7Days, 6, 'today(4) + -6(1) + -3(1); the -7 event is outside the window');
    assert.deepEqual(stats.downloads.byDay, [
      { date: utcDate(-6), count: 1 },
      { date: utcDate(-5), count: 0 },
      { date: utcDate(-4), count: 0 },
      { date: utcDate(-3), count: 1 },
      { date: utcDate(-2), count: 0 },
      { date: utcDate(-1), count: 0 },
      { date: utcDate(0), count: 4 },
    ]);
    assert.equal(stats.downloads.last7Days, stats.downloads.byDay.reduce((sum: number, d: any) => sum + d.count, 0));

    // recentApps: up to 5, sorted updatedAt desc, AppSummary shape (status included, drafts too).
    assert.equal(stats.recentApps.length, 5);
    const stamps = ['2026-01-01T00:00:05.000Z', '2026-01-01T00:00:04.000Z', '2026-01-01T00:00:06.000Z', '2026-01-01T00:00:01.000Z', '2026-01-01T00:00:03.000Z', '2026-01-01T00:00:02.000Z'];
    const ids = ['stat-a', 'stat-b', 'stat-c', 'stat-d', 'stat-e', 'stat-f'];
    const setUpdated = t.db.prepare('UPDATE apps SET updated_at = ? WHERE slug = ?');
    ids.forEach((slug, i) => setUpdated.run(stamps[i]!, slug));
    const again = (await adminRequest(t, client, 'GET', '/api/admin/stats')).json;
    assert.deepEqual(again.recentApps.map((a: any) => a.slug), ['stat-c', 'stat-a', 'stat-b', 'stat-e', 'stat-f']);
    assert.ok(!('releases' in again.recentApps[0]), 'recentApps are AppSummary objects');
    const summaryA = again.recentApps.find((a: any) => a.slug === 'stat-a');
    assert.equal(summaryA.downloads, 3, 'AppSummary.downloads sums the asset counters (real increments only)');
    assert.equal(summaryA.releaseCount, 2);
    assert.deepEqual(summaryA.platforms, ['windows', 'linux']);
    assert.equal(summaryA.latestRelease.version, '1.0.0', 'stable preferred over the newer beta');
  });
});

test('stats counter vs event consistency after real downloads and release deletion', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const app = await createApp(t, client, { slug: 'consistency', name: 'Consistency', status: 'published' });
    const pkg = await uploadFile(t, client, 'package', { data: 'real-bytes', name: 'real.bin' });
    const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({ version: '1.0.0', assets: [{ platform: 'windows', label: 'Win', sourceType: 'file', uploadId: pkg.id }] }),
    });
    const assetId = rel.json.release.assets[0].id;

    // Five real downloads (4 GET + 1 HEAD which must not count).
    for (let i = 0; i < 4; i += 1) assert.equal((await request(t, 'GET', `/api/download/${assetId}`)).status, 200);
    assert.equal((await request(t, 'HEAD', `/api/download/${assetId}`)).status, 200);

    const stats1 = (await adminRequest(t, client, 'GET', '/api/admin/stats')).json;
    assert.equal(stats1.downloads.total, 4);
    assert.equal(stats1.downloads.last7Days, 4);
    assert.equal(stats1.downloads.byDay[6].date, utcDate(0));
    assert.equal(stats1.downloads.byDay[6].count, 4);
    assert.equal(stats1.recentApps[0].downloads, 4);
    assert.equal(stats1.recentApps[0].latestRelease.version, '1.0.0');
    assert.deepEqual(stats1.recentApps[0].platforms, ['windows']);
    assert.equal(stats1.storage.uploads, 1);
    assert.equal(stats1.storage.bytes, Buffer.byteLength('real-bytes'));

    // Deleting the release removes its events and download counter.
    assert.equal((await adminRequest(t, client, 'DELETE', `/api/admin/releases/${rel.json.release.id}`)).status, 200);
    const stats2 = (await adminRequest(t, client, 'GET', '/api/admin/stats')).json;
    assert.equal(stats2.downloads.total, 0);
    assert.equal(stats2.downloads.last7Days, 0);
    assert.ok(stats2.downloads.byDay.every((d: any) => d.count === 0));
    assert.equal(stats2.releases, 0);
    assert.equal(stats2.recentApps[0].downloads, 0);
    assert.equal(stats2.recentApps[0].releaseCount, 0);
    assert.equal(stats2.recentApps[0].latestRelease, null);
    assert.equal(stats2.storage.uploads, 1, 'upload rows are cleaned by the sweeper, not by release deletion');
  });
});
