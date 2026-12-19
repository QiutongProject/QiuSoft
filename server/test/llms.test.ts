import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adminRequest, createApp, loginAs, request, withServer } from './helpers.js';

const ORIGIN = 'https://qiusoft.example';

test('llms.txt: valid Markdown summary with absolute links and no apps when only drafts exist', async () => {
  await withServer(
    async (t) => {
      const client = await loginAs(t);
      await createApp(t, client, { slug: 'draft-only', name: 'Draft Only', status: 'draft' });

      const res = await request(t, 'GET', '/llms.txt');
      assert.equal(res.status, 200);
      assert.match(res.headers.get('content-type') ?? '', /^text\/plain; charset=utf-8$/i);
      assert.equal(res.headers.get('cache-control'), 'no-cache');
      assert.ok(res.text.startsWith('# QiuSoft\n'), 'starts with H1 site name');
      assert.ok(res.text.includes('> 发现值得安装的好软件'), 'blockquote tagline');
      for (const link of [`(${ORIGIN}/)`, `(${ORIGIN}/apps)`, `(${ORIGIN}/updates)`, `(${ORIGIN}/sitemap.xml)`]) {
        assert.ok(res.text.includes(link), `missing link ${link}`);
      }
      assert.ok(res.text.includes('## 已发布软件'));
      assert.ok(res.text.includes('暂无已发布软件'));
      assert.ok(!res.text.includes('draft-only'));
      assert.ok(!res.text.includes('/admin'));
      assert.ok(!res.text.includes('/api/'));

      const head = await request(t, 'HEAD', '/llms.txt');
      assert.equal(head.status, 200);
      assert.equal(head.text, '');
      assert.match(head.headers.get('content-type') ?? '', /^text\/plain/i);
    },
    { PUBLIC_ORIGIN: ORIGIN },
  );
});

test('llms.txt: lists only published apps, escapes link text and follows publish/unpublish/delete', async () => {
  await withServer(
    async (t) => {
      const client = await loginAs(t);
      await createApp(t, client, { slug: 'draft-app', name: 'Draft App', tagline: '草稿不应出现', status: 'draft' });
      const novel = await createApp(t, client, {
        slug: 'novel-forge',
        name: 'Novel Forge',
        tagline: '写作与灵感工具',
        category: '设计创作',
        status: 'published',
      });
      await createApp(t, client, {
        slug: 'bracket-app',
        name: 'App [Beta]',
        tagline: '带方括号名字',
        category: '开发工具',
        status: 'published',
      });
      const app = await createApp(t, client, { slug: 'live-app', name: 'Live App', status: 'draft' });
      const getText = async () => (await request(t, 'GET', '/llms.txt')).text;

      let text = await getText();
      assert.ok(text.includes(`- [Novel Forge](${ORIGIN}/apps/novel-forge): 写作与灵感工具；分类：设计创作`));
      assert.ok(text.includes(`- [App \\[Beta\\]](${ORIGIN}/apps/bracket-app): 带方括号名字；分类：开发工具`));
      assert.ok(!text.includes('draft-app'));
      assert.ok(!text.includes('Draft App'));
      assert.ok(!text.includes(`${ORIGIN}/apps/live-app`));

      // Publish: appears automatically.
      const published = await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { status: 'published' } });
      assert.equal(published.status, 200);
      text = await getText();
      assert.ok(text.includes(`- [Live App](${ORIGIN}/apps/live-app)`));

      // Unpublish: removed.
      await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { status: 'draft' } });
      text = await getText();
      assert.ok(!text.includes(`${ORIGIN}/apps/live-app`));

      // Publish again then delete: removed; existing published apps remain.
      await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { status: 'published' } });
      assert.ok((await getText()).includes(`${ORIGIN}/apps/live-app`));
      const removed = await adminRequest(t, client, 'DELETE', `/api/admin/apps/${app.id}`);
      assert.equal(removed.status, 200);
      text = await getText();
      assert.ok(!text.includes(`${ORIGIN}/apps/live-app`));
      assert.ok(text.includes(`- [Novel Forge](${ORIGIN}/apps/novel-forge)`));
      assert.equal(novel.slug, 'novel-forge');
      assert.ok(!text.includes('/admin'));
    },
    { PUBLIC_ORIGIN: ORIGIN },
  );
});
