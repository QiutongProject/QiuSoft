import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createSoftDockServer } from '../src/server.js';
import { loadConfig } from '../src/config.js';
import { request, startTestServer, withServer } from './helpers.js';

const EXPECTED_SLUGS = ['inknote', 'framesmith', 'portsentry', 'tidefocus'];
const EXPECTED_STABLE_LATEST: Record<string, string> = {
  inknote: '3.2.0',
  framesmith: '2.4.0',
  portsentry: '1.4.2',
  tidefocus: '1.0.0',
};
const EXPECTED_DOWNLOADS: Record<string, number> = {
  inknote: 1985,
  framesmith: 810,
  portsentry: 562,
  tidefocus: 502,
};

test('SEED_DEMO is off by default and never seeds in production unless explicitly enabled', async () => {
  // Non-production, SEED_DEMO unset/0 → empty catalog.
  await withServer(async (t) => {
    const apps = await request(t, 'GET', '/api/apps');
    assert.equal(apps.json.total, 0);
    assert.ok(!t.logs.some((line) => line.includes('seeded demo')));
  }, { SEED_DEMO: undefined });

  await withServer(async (t) => {
    assert.equal((await request(t, 'GET', '/api/apps')).json.total, 0);
  }, { SEED_DEMO: '0' });

  // Production without SEED_DEMO → no demo data.
  await withServer(async (t) => {
    assert.equal((await request(t, 'GET', '/api/apps')).json.total, 0);
    assert.ok(!t.logs.some((line) => line.includes('seeded demo')));
  }, { NODE_ENV: 'production', SEED_DEMO: undefined, ADMIN_INITIAL_PASSWORD: 'prod-password-123', COOKIE_SECURE: 'false' });
});

test('SEED_DEMO=1 seeds 4 fictional published apps, 12 releases, external example.com assets and live-looking download stats', async () => {
  await withServer(async (t) => {
    assert.ok(t.logs.some((line) => line.includes('seeded demo catalog')), `expected seed log, got: ${t.logs.join(' | ')}`);

    // No uploads / binary files are created by seeding.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads').get() as { c: number }).c, 0);

    // Public catalog: 4 published apps, exactly one featured.
    const list = await request(t, 'GET', '/api/apps');
    assert.equal(list.status, 200);
    assert.equal(list.json.total, 4);
    assert.deepEqual(list.json.items.map((a: any) => a.slug).sort(), [...EXPECTED_SLUGS].sort());
    assert.equal(list.json.items.filter((a: any) => a.featured).length, 1);
    assert.equal(list.json.items.find((a: any) => a.featured).slug, 'inknote');
    // Default sort: updatedAt desc (tidefocus updated today, then inknote, framesmith, portsentry).
    assert.deepEqual(list.json.items.map((a: any) => a.slug), ['tidefocus', 'inknote', 'framesmith', 'portsentry']);
    // Varied categories and platforms.
    assert.equal(new Set(list.json.items.map((a: any) => a.category)).size, 4);
    for (const app of list.json.items) {
      assert.equal(app.status, 'published');
      assert.equal(app.icon, null, 'demo apps use no uploads/icons');
      assert.ok(app.releaseCount >= 2, `${app.slug} should have multiple releases`);
      assert.ok(app.platforms.length >= 2, `${app.slug} should span multiple platforms`);
      assert.equal(app.downloads, EXPECTED_DOWNLOADS[app.slug], `${app.slug} downloads`);
      assert.equal(app.latestRelease.version, EXPECTED_STABLE_LATEST[app.slug], `${app.slug} latestRelease prefers stable`);
      assert.equal(app.latestRelease.channel, 'stable');
      assert.ok(!Number.isNaN(Date.parse(app.latestRelease.releasedAt)));
    }
    assert.deepEqual(list.json.items.find((a: any) => a.slug === 'inknote').platforms, ['windows', 'macos', 'linux', 'android', 'ios']);
    assert.deepEqual(list.json.items.find((a: any) => a.slug === 'framesmith').platforms, ['windows', 'macos']);
    assert.deepEqual(list.json.items.find((a: any) => a.slug === 'portsentry').platforms, ['windows', 'macos', 'linux']);
    assert.deepEqual(list.json.items.find((a: any) => a.slug === 'tidefocus').platforms, ['windows', 'macos', 'android', 'ios']);

    // Detail: rich highlights, Chinese markdown notes, beta + stable channels, all assets external on example.com.
    let releaseCount = 0;
    let assetCount = 0;
    for (const slug of EXPECTED_SLUGS) {
      const res = await request(t, 'GET', `/api/apps/${slug}`);
      assert.equal(res.status, 200);
      const app = res.json.app;
      assert.ok(app.tagline.length > 0 && app.tagline.length <= 120);
      assert.ok(app.description.length > 100, `${slug} has a real description`);
      assert.ok(app.highlights.length >= 4 && app.highlights.length <= 6, `${slug} highlights`);
      for (const h of app.highlights) assert.ok(h.length >= 1 && h.length <= 80);
      assert.ok(app.tags.length >= 3 && app.tags.length <= 8);
      assert.deepEqual(app.screenshots, []);
      assert.equal(app.website, `https://example.com/softdock-demo/${slug}`);
      assert.ok(app.license && app.license.length <= 40);
      assert.ok(app.developer.length > 0 && app.developer.length <= 60);

      const channels = new Set(app.releases.map((r: any) => r.channel));
      assert.ok(channels.has('stable') && channels.has('beta'), `${slug} has stable and beta releases`);
      // Releases sorted releasedAt desc; notes realistic Chinese markdown, title within limits.
      for (let i = 0; i < app.releases.length; i += 1) {
        const rel = app.releases[i];
        releaseCount += 1;
        assert.ok(rel.version.length <= 30);
        assert.ok(rel.title.length > 0 && rel.title.length <= 100);
        assert.ok(rel.notes.length > 150 && rel.notes.length <= 20000, `${slug} ${rel.version} notes length`);
        assert.match(rel.notes, /[\u4e00-\u9fff]/, 'notes are in Chinese');
        if (i > 0) {
          const prev = app.releases[i - 1];
          assert.ok(prev.releasedAt >= rel.releasedAt, 'releases sorted releasedAt desc');
        }
        assert.ok(rel.assets.length >= 2);
        rel.assets.forEach((asset: any, idx: number) => {
          assetCount += 1;
          assert.equal(asset.sourceType, 'external');
          assert.equal(asset.fileName, null);
          assert.equal(asset.size, null);
          assert.equal(asset.sha256, null);
          assert.match(asset.url, /^https:\/\/example\.com\/softdock-demo\//);
          assert.ok(asset.downloads > 0, 'each demo asset has seeded downloads');
          assert.equal(asset.sortOrder, idx);
          assert.ok(asset.label.length >= 1 && asset.label.length <= 80);
        });
      }
    }
    assert.equal(releaseCount, 12);
    assert.equal(assetCount, 35);

    // inknote: newer beta exists, yet latestRelease is the stable 3.2.0.
    const inknote = (await request(t, 'GET', '/api/apps/inknote')).json.app;
    assert.equal(inknote.releases[0].version, '3.3.0-beta.1');
    assert.equal(inknote.releases[0].channel, 'beta');
    assert.equal(inknote.latestRelease.version, '3.2.0');
    // tidefocus: beta released today, latestRelease still stable 1.0.0.
    const tide = (await request(t, 'GET', '/api/apps/tidefocus')).json.app;
    assert.equal(tide.releases[0].version, '1.1.0-beta.1');
    assert.equal(tide.latestRelease.version, '1.0.0');

    // Updates feed: 12 releases, newest first, with app info + assetCount + canonical platform list.
    const updates = await request(t, 'GET', '/api/updates');
    assert.equal(updates.status, 200);
    assert.equal(updates.json.items.length, 12);
    assert.equal(updates.json.items[0].app.slug, 'tidefocus');
    assert.equal(updates.json.items[0].version, '1.1.0-beta.1');
    assert.equal(updates.json.items[0].channel, 'beta');
    assert.equal(updates.json.items[0].assetCount, 3);
    assert.deepEqual(updates.json.items[0].platforms, ['windows', 'macos', 'android']);
    assert.equal(updates.json.items[1].app.slug, 'inknote');
    assert.equal(updates.json.items[1].version, '3.3.0-beta.1');
    for (let i = 1; i < updates.json.items.length; i += 1) {
      assert.ok(updates.json.items[i - 1].releasedAt >= updates.json.items[i].releasedAt, 'updates sorted releasedAt desc');
    }
    const limited = await request(t, 'GET', '/api/updates?limit=5');
    assert.equal(limited.json.items.length, 5);

    // Seeded events make stats look alive: total = 3859, last 7 days a large subset, every day positive.
    const admin = await request(t, 'POST', '/api/admin/login', { body: { username: 'admin', password: 'test-password-123' } });
    const cookie = admin.headers.getSetCookie().find((c) => c.startsWith('softdock_session='))!.split(';')[0]!;
    const stats = (await request(t, 'GET', '/api/admin/stats', { cookie })).json;
    assert.deepEqual(stats.apps, { total: 4, published: 4, drafts: 0 });
    assert.equal(stats.releases, 12);
    assert.equal(stats.storage.uploads, 0);
    assert.equal(stats.downloads.total, 3859);
    assert.equal(stats.downloads.byDay.length, 7);
    for (const day of stats.downloads.byDay) {
      assert.match(day.date, /^\d{4}-\d{2}-\d{2}$/);
      assert.ok(day.count > 0, `seeded day ${day.date} should have downloads`);
    }
    assert.equal(stats.downloads.last7Days, stats.downloads.byDay.reduce((sum: number, d: any) => sum + d.count, 0));
    assert.ok(stats.downloads.last7Days > 1000 && stats.downloads.last7Days < 3859, `last7Days=${stats.downloads.last7Days}`);
    assert.equal(stats.downloads.byDay[6].date, new Date().toISOString().slice(0, 10), 'byDay ends today (UTC)');
    // Sum of all asset counters equals the event total.
    const counterSum = (t.db.prepare('SELECT COALESCE(SUM(downloads), 0) AS s FROM assets').get() as { s: number }).s;
    assert.equal(counterSum, 3859);
    const eventSum = (t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c;
    assert.equal(eventSum, 3859);
    // Events never lie in the future.
    const nowIso = new Date().toISOString();
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events WHERE created_at > ?').get(nowIso) as { c: number }).c, 0);
    // Every event's day bucket matches its UTC created_at date.
    assert.equal((t.db.prepare("SELECT COUNT(*) AS c FROM download_events WHERE day <> substr(created_at, 1, 10)").get() as { c: number }).c, 0);

    // A demo download (external → 302) bumps the live counters on top of the seed.
    const firstAsset = inknote.releases[0].assets[0];
    const dl = await request(t, 'GET', `/api/download/${firstAsset.id}`);
    assert.equal(dl.status, 302);
    assert.match(dl.headers.get('location') ?? '', /^https:\/\/example\.com\/softdock-demo\/inknote\/3\.3\.0-beta\.1\//);
    const stats2 = (await request(t, 'GET', '/api/admin/stats', { cookie })).json;
    assert.equal(stats2.downloads.total, 3860);
    assert.equal(stats2.downloads.byDay[6].count, stats.downloads.byDay[6].count + 1);
    const inknote2 = (await request(t, 'GET', '/api/apps/inknote')).json.app;
    assert.equal(inknote2.downloads, 1986);
    assert.equal(inknote2.releases[0].assets[0].downloads, firstAsset.downloads + 1);
  }, { SEED_DEMO: '1' });
});

test('demo seeding is idempotent: never duplicates on reboot and never touches a non-empty database', async () => {
  const t = await startTestServer({ SEED_DEMO: '1' });
  try {
    assert.equal((await request(t, 'GET', '/api/apps')).json.total, 4);
    await t.server.close();

    // Boot again on the same DATA_DIR with SEED_DEMO=1 → still exactly 4 apps / 12 releases.
    const config = loadConfig({
      NODE_ENV: 'test',
      DATA_DIR: t.dataDir,
      PORT: '0',
      HOST: '127.0.0.1',
      ADMIN_INITIAL_PASSWORD: 'ignored-existing-admin',
      COOKIE_SECURE: 'false',
      SEED_DEMO: '1',
    });
    const logs: string[] = [];
    const second = await createSoftDockServer(config, { log: (line) => logs.push(line), errorLog: (line) => logs.push(line), sweeper: false });
    try {
      assert.ok(!logs.some((line) => line.includes('seeded demo catalog')), 'must not seed again when data exists');
      assert.equal((second.db.prepare('SELECT COUNT(*) AS c FROM apps').get() as { c: number }).c, 4);
      assert.equal((second.db.prepare('SELECT COUNT(*) AS c FROM releases').get() as { c: number }).c, 12);
      assert.equal((second.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 3859);
    } finally {
      await second.close();
    }
  } finally {
    const { rmSync } = await import('node:fs');
    try {
      rmSync(t.dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {
      /* best effort */
    }
  }
});

test('production only seeds when SEED_DEMO=1 is set explicitly', async () => {
  await withServer(async (t) => {
    assert.equal((await request(t, 'GET', '/api/apps')).json.total, 4);
    assert.ok(t.logs.some((line) => line.includes('SEED_DEMO=1') && line.includes('production')), `expected explicit-production note, got: ${t.logs.join(' | ')}`);
  }, { NODE_ENV: 'production', SEED_DEMO: '1', ADMIN_INITIAL_PASSWORD: 'prod-password-123', COOKIE_SECURE: 'false' });
});
