import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adminRequest, createApp, loginAs, releasePayload, request, withServer } from './helpers.js';

const ORIGIN = 'https://qiusoft.example';
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function extractLocs(xml: string): string[] {
  return [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((match) => match[1]);
}

function lastmodFor(xml: string, loc: string): string | null {
  const block = xml.split('<url>').find((part) => part.includes(`<loc>${loc}</loc>`));
  if (!block) return null;
  const match = /<lastmod>([^<]+)<\/lastmod>/.exec(block);
  return match ? match[1] : null;
}

function assertWellFormedSitemap(xml: string): void {
  assert.ok(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n'), 'XML declaration');
  assert.ok(xml.includes('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">'));
  assert.ok(xml.trimEnd().endsWith('</urlset>'));
  assert.equal((xml.match(/<url>/g) ?? []).length, (xml.match(/<\/url>/g) ?? []).length);
  assert.equal((xml.match(/<url>/g) ?? []).length, extractLocs(xml).length, 'every url has one loc');
}

test('sitemap: static public pages only when no app is published, with request origin fallback', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    await createApp(t, client, { slug: 'draft-only', name: 'Draft Only', status: 'draft' });

    const res = await request(t, 'GET', '/sitemap.xml');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') ?? '', /^application\/xml; charset=utf-8$/i);
    assert.equal(res.headers.get('cache-control'), 'no-cache');
    assertWellFormedSitemap(res.text);

    const origin = t.url.replace(/\/+$/, '');
    assert.deepEqual(extractLocs(res.text), [`${origin}/`, `${origin}/apps`, `${origin}/updates`]);
    assert.ok(!res.text.includes('draft-only'));
    assert.ok(!res.text.includes('/admin'));
    assert.ok(!res.text.includes('/api'));
    assert.ok(!res.text.includes('<lastmod>'));

    const head = await request(t, 'HEAD', '/sitemap.xml');
    assert.equal(head.status, 200);
    assert.equal(head.text, '');
    assert.match(head.headers.get('content-type') ?? '', /^application\/xml/i);
  });
});

test('sitemap: lists only published apps with lastmod and uses PUBLIC_ORIGIN', async () => {
  await withServer(
    async (t) => {
      const client = await loginAs(t);
      await createApp(t, client, { slug: 'draft-app', name: 'Draft App', status: 'draft' });
      const novel = await createApp(t, client, { slug: 'novel-forge', name: 'Novel Forge', status: 'published' });
      const second = await createApp(t, client, { slug: 'second-app', name: 'Second App', status: 'published' });

      const res = await request(t, 'GET', '/sitemap.xml');
      assert.equal(res.status, 200);
      assertWellFormedSitemap(res.text);

      const locs = extractLocs(res.text);
      assert.deepEqual(locs.slice(0, 3), [`${ORIGIN}/`, `${ORIGIN}/apps`, `${ORIGIN}/updates`]);
      assert.ok(locs.includes(`${ORIGIN}/apps/novel-forge`));
      assert.ok(locs.includes(`${ORIGIN}/apps/second-app`));
      assert.ok(!res.text.includes('draft-app'));
      assert.ok(!res.text.includes('/admin'));
      assert.equal((res.text.match(/<url>/g) ?? []).length, 5);

      const novelLastmod = lastmodFor(res.text, `${ORIGIN}/apps/novel-forge`);
      assert.equal(novelLastmod, new Date(novel.updatedAt).toISOString());
      const secondLastmod = lastmodFor(res.text, `${ORIGIN}/apps/second-app`);
      assert.equal(secondLastmod, new Date(second.updatedAt).toISOString());
      // Static pages carry the most recently updated published app as lastmod.
      const newest = [novel.updatedAt, second.updatedAt].sort().at(-1)!;
      assert.equal(lastmodFor(res.text, `${ORIGIN}/`), new Date(newest).toISOString());
      assert.equal(lastmodFor(res.text, `${ORIGIN}/apps`), new Date(newest).toISOString());
      assert.equal(lastmodFor(res.text, `${ORIGIN}/updates`), new Date(newest).toISOString());
    },
    { PUBLIC_ORIGIN: ORIGIN },
  );
});

test('sitemap updates automatically on publish, release changes, unpublish and delete', async () => {
  await withServer(
    async (t) => {
      const client = await loginAs(t);
      const app = await createApp(t, client, { slug: 'live-app', name: 'Live App', status: 'draft' });
      const url = `${ORIGIN}/apps/live-app`;
      const getXml = async () => (await request(t, 'GET', '/sitemap.xml')).text;

      // Draft: not listed.
      assert.ok(!extractLocs(await getXml()).includes(url));

      // Publish: immediately listed.
      const published = await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, {
        body: { status: 'published' },
      });
      assert.equal(published.status, 200);
      let xml = await getXml();
      assert.ok(extractLocs(xml).includes(url));
      const firstLastmod = lastmodFor(xml, url);
      assert.equal(firstLastmod, new Date(published.json.app.updatedAt).toISOString());

      // Creating a release bumps the app's updatedAt, which updates lastmod.
      await sleep(15);
      const release = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
        body: releasePayload(),
      });
      assert.equal(release.status, 201);
      xml = await getXml();
      assert.ok(extractLocs(xml).includes(url));
      const bumpedLastmod = lastmodFor(xml, url);
      assert.equal(bumpedLastmod, new Date(release.json.app.updatedAt).toISOString());
      assert.notEqual(bumpedLastmod, firstLastmod);

      // Unpublish: removed from sitemap (static pages remain).
      const draft = await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, {
        body: { status: 'draft' },
      });
      assert.equal(draft.status, 200);
      xml = await getXml();
      assert.ok(!extractLocs(xml).includes(url));
      assert.deepEqual(extractLocs(xml), [`${ORIGIN}/`, `${ORIGIN}/apps`, `${ORIGIN}/updates`]);

      // Publish again then delete: listed, then removed.
      await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { status: 'published' } });
      assert.ok(extractLocs(await getXml()).includes(url));
      const removed = await adminRequest(t, client, 'DELETE', `/api/admin/apps/${app.id}`);
      assert.equal(removed.status, 200);
      xml = await getXml();
      assert.ok(!extractLocs(xml).includes(url));
      assert.deepEqual(extractLocs(xml), [`${ORIGIN}/`, `${ORIGIN}/apps`, `${ORIGIN}/updates`]);
    },
    { PUBLIC_ORIGIN: ORIGIN },
  );
});
