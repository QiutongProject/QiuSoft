import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { loadConfig } from '../src/config.js';
import { createAliOssTransport, createOssService } from '../src/oss.js';
import { createSoftDockServer, type SoftDockServer } from '../src/server.js';
import { sweepOrphans } from '../src/sweeper.js';
import { FakeOss } from './fake-oss.js';
import {
  ADMIN_PASSWORD,
  ADMIN_USERNAME,
  TEST_OSS_ENV,
  adminRequest,
  createApp,
  loginAs,
  releasePayload,
  request,
  startTestServer,
  uploadFile,
  withOssServer,
  withServer,
  type AdminClient,
  type TestServer,
} from './helpers.js';
import {
  completeOssUpload,
  createReadyOssUpload,
  ossAssetInput,
  ossReleasePayload,
  requestOssUploadUrl,
  sha256Hex,
} from './oss-flow.js';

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

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const oldIso = () => new Date(Date.now() - 25 * 3600 * 1000).toISOString();

function asServer(t: TestServer, second: SoftDockServer): TestServer {
  return { ...t, url: second.url, db: second.db, server: second };
}

/** Create an OSS-enabled app + published app helper. */
async function publishedApp(t: TestServer, client: AdminClient, slug = 'oss-app', name = 'OSS 测试应用'): Promise<any> {
  return createApp(t, client, { slug, name, status: 'published' });
}

async function publishApp(t: TestServer, client: AdminClient, appId: string): Promise<void> {
  const res = await adminRequest(t, client, 'PUT', `/api/admin/apps/${appId}`, { body: { status: 'published' } });
  assert.equal(res.status, 200, res.text);
}

function assertNoOssSecrets(obj: unknown, objectKey?: string): void {
  const text = typeof obj === 'string' ? obj : JSON.stringify(obj);
  for (const forbidden of ['ossKey', 'ossUploadId', 'objectKey', 'test-access-key-id', 'test-access-key-secret', 'X-Amz-Signature', 'OSSAccessKeyId']) {
    assert.ok(!text.includes(forbidden), `response must not expose "${forbidden}"`);
  }
  if (objectKey) assert.ok(!text.includes(objectKey), 'response must not expose the OSS object key');
  assert.ok(!text.includes('"uploadId"'), 'Asset responses must not expose uploadId');
}

/* ================================================================== */
/* 1. Session flag, disabled 503, secrets                             */
/* ================================================================== */

test('session: oss.enabled reflects complete OSS config; disabled OSS → 503 OSS_NOT_CONFIGURED after auth+CSRF; secrets never logged or returned', async () => {
  // --- OSS disabled (no env) ---
  await withServer(async (t) => {
    const anon = await request(t, 'GET', '/api/admin/session');
    assert.deepEqual(anon.json, { authenticated: false });

    const client = await loginAs(t);
    const session = await request(t, 'GET', '/api/admin/session', { cookie: client.cookie });
    assert.equal(session.status, 200);
    assert.equal(session.json.authenticated, true);
    assert.deepEqual(session.json.oss, { enabled: false, apkEnabled: false });
    assert.deepEqual(session.json.limits, { maxUploadMb: 2048, maxImageMb: 8 });
    assert.deepEqual(Object.keys(session.json).sort(), ['authenticated', 'csrfToken', 'limits', 'oss', 'user']);

    // Auth + CSRF + Origin guards run before the OSS-disabled check.
    const noAuth = await request(t, 'POST', '/api/admin/oss/upload-url', { body: { appId: 'x', fileName: 'a.zip', size: 1 } });
    assert.equal(noAuth.status, 401);
    assert.equal(noAuth.json.error.code, 'UNAUTHORIZED');
    const noCsrf = await request(t, 'POST', '/api/admin/oss/upload-url', { cookie: client.cookie, body: { appId: 'x', fileName: 'a.zip', size: 1 } });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.json.error.code, 'CSRF_FAILED');
    const noCsrfComplete = await request(t, 'POST', '/api/admin/oss/complete', { cookie: client.cookie, body: { uploadId: 'x', sha256: '0'.repeat(64) } });
    assert.equal(noCsrfComplete.status, 403);
    assert.equal(noCsrfComplete.json.error.code, 'CSRF_FAILED');
    const foreignOrigin = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', {
      body: { appId: 'x', fileName: 'a.zip', size: 1 },
      headers: { Origin: 'https://evil.example' },
    });
    assert.equal(foreignOrigin.status, 403);
    assert.equal(foreignOrigin.json.error.code, 'ORIGIN_FORBIDDEN');

    // With a valid session + CSRF, both OSS endpoints answer 503 OSS_NOT_CONFIGURED.
    const uploadUrl = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', { body: { appId: 'x', fileName: 'a.zip', size: 1 } });
    assert.equal(uploadUrl.status, 503);
    assert.equal(uploadUrl.json.error.code, 'OSS_NOT_CONFIGURED');
    assert.equal(uploadUrl.json.error.details, null);
    const complete = await adminRequest(t, client, 'POST', '/api/admin/oss/complete', { body: { uploadId: 'x', sha256: '0'.repeat(64) } });
    assert.equal(complete.status, 503);
    assert.equal(complete.json.error.code, 'OSS_NOT_CONFIGURED');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads').get() as { c: number }).c, 0);
  });

  // --- Partial config: secret missing → still disabled ---
  await withServer(
    async (t) => {
      const client = await loginAs(t);
      const session = await request(t, 'GET', '/api/admin/session', { cookie: client.cookie });
      assert.deepEqual(session.json.oss, { enabled: false, apkEnabled: false });
      const res = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', { body: { appId: 'x', fileName: 'a.zip', size: 1 } });
      assert.equal(res.status, 503);
      assert.equal(res.json.error.code, 'OSS_NOT_CONFIGURED');
    },
    { OSS_REGION: 'oss-cn-test', OSS_BUCKET: 'test-bucket', OSS_ACCESS_KEY_ID: 'id-only', OSS_ACCESS_KEY_SECRET: undefined, OSS_ENDPOINT: 'oss-cn-test.aliyuncs.com' },
  );

  // --- Enabled (dummy env + fake transport) ---
  const fake = new FakeOss();
  await withOssServer(
    async (t, oss, client) => {
      const session = await request(t, 'GET', '/api/admin/session', { cookie: client.cookie });
      assert.equal(session.status, 200);
      assert.deepEqual(session.json.oss, { enabled: true, apkEnabled: false });
      assert.deepEqual(session.json.limits, { maxUploadMb: 2048, maxImageMb: 8 });
      assert.equal(session.json.user.username, 'admin');
      // Unauthenticated probe still returns exactly { authenticated: false }.
      const anon = await request(t, 'GET', '/api/admin/session');
      assert.deepEqual(anon.json, { authenticated: false });
      // No credentials ever leave the server.
      assertNoOssSecrets(session.json);
      const logText = t.logs.join('\n');
      assert.ok(logText.includes('OSS enabled: bucket=test-bucket endpoint=oss-cn-test.aliyuncs.com'), `expected OSS startup log, got: ${logText}`);
      assert.ok(!logText.includes(TEST_OSS_ENV.OSS_ACCESS_KEY_ID!) && !logText.includes(TEST_OSS_ENV.OSS_ACCESS_KEY_SECRET!), 'access keys must never be logged');
      assert.equal(oss.signPutCalls.length, 0);
    },
    {},
    fake,
  );

  // --- Explicit OSS_ENDPOINT overrides the default; custom TTLs are honored ---
  await withOssServer(
    async (t, oss, client) => {
      const session = await request(t, 'GET', '/api/admin/session', { cookie: client.cookie });
      assert.deepEqual(session.json.oss, { enabled: true, apkEnabled: false });
      assert.ok(t.logs.join('\n').includes('endpoint=custom-oss.example.test'), t.logs.join('\n'));
      assert.ok(t.logs.join('\n').includes('uploadTTL=900s downloadTTL=120s'), t.logs.join('\n'));
      assert.equal(oss.signPutCalls.length, 0);
    },
    { OSS_ENDPOINT: 'custom-oss.example.test', OSS_UPLOAD_TTL_SECONDS: '900', OSS_DOWNLOAD_TTL_SECONDS: '120' },
  );
});

test('OSS custom domain: APK uploads allowed, downloads sign for the CNAME host, PUT keeps default endpoint, invalid domain rejected', async () => {
  const fake = new FakeOss();
  await withOssServer(
    async (t, oss, client) => {
      const session = await request(t, 'GET', '/api/admin/session', { cookie: client.cookie });
      assert.equal(session.status, 200);
      assert.deepEqual(session.json.oss, { enabled: true, apkEnabled: true });
      assertNoOssSecrets(session.json);
      assert.ok(t.logs.join('\n').includes('downloadDomain=oss.example.test'), t.logs.join('\n'));

      // APK upload-url is accepted once a custom download domain is configured.
      const app = await publishedApp(t, client, 'apk-oss', 'APK OSS 应用');
      const ready = await createReadyOssUpload(t, client, oss, {
        appId: app.id,
        fileName: 'Demo.apk',
        data: Buffer.from('fake-apk-payload'),
      });
      const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
        body: ossReleasePayload(ready.uploadId, {
          version: '1.0.0',
          assets: [ossAssetInput(ready.uploadId, { platform: 'android', label: 'Android APK' })],
        }),
      });
      assert.equal(rel.status, 201, rel.text);
      const asset = rel.json.release.assets[0];
      assert.equal(asset.sourceType, 'oss');
      assert.equal(asset.fileName, 'Demo.apk');
      const assetId = asset.id as string;

      // Public download: 302 to the (fake) signed URL and counted once.
      const dl = await request(t, 'GET', `/api/download/${assetId}`);
      assert.equal(dl.status, 302, dl.text.slice(0, 160));
      assert.ok((dl.headers.get('location') ?? '').startsWith(`${fake.baseUrl}/${ready.objectKey}?`));
      const row = t.db.prepare('SELECT downloads FROM assets WHERE id = ?').get(assetId) as { downloads: number };
      assert.equal(row.downloads, 1);

      // Real ali-oss signing (no network): GET uses the custom CNAME host while
      // the signature is still for `/bucket/object`; PUT keeps the default host.
      const transport = createAliOssTransport(t.config);
      const getUrl = new URL(
        await transport.signGetUrl(ready.objectKey, { filename: 'Demo.apk', expiresSeconds: 300, now: new Date() }),
      );
      assert.equal(getUrl.protocol, 'https:');
      assert.equal(getUrl.hostname, 'oss.example.test');
      assert.equal(getUrl.pathname, `/${ready.objectKey}`);
      assert.equal(getUrl.searchParams.get('OSSAccessKeyId'), TEST_OSS_ENV.OSS_ACCESS_KEY_ID);
      assert.ok(getUrl.searchParams.get('Signature'));
      assert.ok(getUrl.searchParams.get('Expires'));
      assert.ok((getUrl.searchParams.get('response-content-disposition') ?? '').includes('Demo.apk'));
      const putUrl = new URL(
        await transport.signPutUrl(ready.objectKey, {
          contentType: 'application/octet-stream',
          expiresSeconds: 300,
          now: new Date(),
        }),
      );
      assert.equal(putUrl.hostname, 'test-bucket.oss-cn-test.aliyuncs.com');
    },
    { OSS_CUSTOM_DOMAIN: 'oss.example.test' },
    fake,
  );

  // Domain config normalization + validation (no network needed).
  const baseEnv = {
    ...TEST_OSS_ENV,
    NODE_ENV: 'test',
    DATA_DIR: path.join(os.tmpdir(), 'softdock-cfg-oss-domain'),
    PORT: '0',
    HOST: '127.0.0.1',
    ADMIN_USERNAME,
    ADMIN_INITIAL_PASSWORD: ADMIN_PASSWORD,
    COOKIE_SECURE: 'false',
  };
  const normalized = loadConfig({ ...baseEnv, OSS_CUSTOM_DOMAIN: '  https://OSS.Example.Test/  ' });
  assert.equal(normalized.ossCustomDomain, 'oss.example.test');
  assert.equal(loadConfig(baseEnv).ossCustomDomain, null);
  for (const bad of ['https://oss.example.test/path', 'oss.example.test:443', 'http://oss.example.test', 'bad domain', 'localhost']) {
    assert.throws(() => loadConfig({ ...baseEnv, OSS_CUSTOM_DOMAIN: bad }), /OSS_CUSTOM_DOMAIN/, bad);
  }
});

/* ================================================================== */
/* 2. upload-url                                                      */
/* ================================================================== */

test('POST /api/admin/oss/upload-url: validation, server-generated key, pending row, presigned PUT (Content-Type, TTL), sign failure', async () => {
  await withOssServer(async (t, fake, client) => {
    const app = await publishedApp(t, client);
    const appId = app.id as string;
    const countRows = () => (t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads').get() as { c: number }).c;

    // --- Validation: appId / fileName / size ---
    const invalidBodies: Array<Record<string, unknown>> = [
      {},
      { fileName: 'a.zip', size: 10 },
      { appId: 42, fileName: 'a.zip', size: 10 },
      { appId: '   ', fileName: 'a.zip', size: 10 },
      { appId, size: 10 },
      { appId, fileName: '', size: 10 },
      { appId, fileName: '   ', size: 10 },
      { appId, fileName: 123, size: 10 },
      { appId, fileName: 'a'.repeat(256), size: 10 },
      { appId, fileName: 'a.zip' },
      { appId, fileName: 'a.zip', size: 0 },
      { appId, fileName: 'a.zip', size: -5 },
      { appId, fileName: 'a.zip', size: 1.5 },
      { appId, fileName: 'a.zip', size: '10' },
      { appId, fileName: 'a.zip', size: null },
    ];
    let i = 0;
    for (const body of invalidBodies) {
      i += 1;
      const res = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', { body });
      assert.equal(res.status, 400, `invalid body #${i}: ${JSON.stringify(body).slice(0, 100)} → ${res.text.slice(0, 160)}`);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
      assert.equal(typeof res.json.error.details.message, 'string');
    }
    for (const bad of [[], 'text', null, 42]) {
      const res = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', { body: bad });
      assert.equal(res.status, 400, JSON.stringify(bad));
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    }
    // Unknown app → 404 APP_NOT_FOUND.
    const missingApp = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', {
      body: { appId: '00000000-0000-4000-8000-000000000000', fileName: 'a.zip', size: 10 },
    });
    assert.equal(missingApp.status, 404);
    assert.equal(missingApp.json.error.code, 'APP_NOT_FOUND');

    // Too large → 413 FILE_TOO_LARGE (message includes the limit); nothing inserted, no signing call.
    fake.resetCalls();
    const tooBig = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', {
      body: { appId, fileName: 'huge.iso', size: t.config.maxUploadBytes + 1 },
    });
    assert.equal(tooBig.status, 413);
    assert.equal(tooBig.json.error.code, 'FILE_TOO_LARGE');
    assert.ok(tooBig.json.error.message.includes('2048'), `message should include the limit: ${tooBig.json.error.message}`);
    assert.equal(countRows(), 0);
    assert.equal(fake.signPutCalls.length, 0);

    // APK files cannot be distributed via the default OSS endpoint (ApkDownloadForbidden):
    // reject them before creating a pending row or signing anything. Case-insensitive.
    for (const apkName of ['TikTok.apk', 'APP.APK', '安装包.Apk']) {
      const res = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', {
        body: { appId, fileName: apkName, size: 10 },
      });
      assert.equal(res.status, 400, apkName);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
      assert.equal(res.json.error.details.field, 'fileName');
      assert.match(res.json.error.message, /APK/);
      assert.match(res.json.error.message, /本地上传|上传安装包/);
    }
    assert.equal(countRows(), 0, 'APK rejection must not create oss_uploads rows');
    assert.equal(fake.signPutCalls.length, 0, 'APK rejection must not sign upload URLs');

    // --- Success: Chinese filename + uppercase extension, client-supplied key fields ignored ---
    const fileName = '极速工具 安装包 v2.0（中文版）.Zip';
    const size = 12345;
    const res = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', {
      body: { appId, fileName: `  ${fileName}  `, size, objectKey: 'evil/override.zip', key: 'evil', uploadId: '22222222-2222-4222-8222-222222222222' },
    });
    assert.equal(res.status, 201, res.text);
    assert.deepEqual(Object.keys(res.json), ['upload']);
    const ticket = res.json.upload;
    assert.deepEqual(Object.keys(ticket).sort(), ['expiresAt', 'headers', 'id', 'method', 'objectKey', 'uploadUrl']);
    assert.match(ticket.id, UUID_V4);
    assert.equal(ticket.method, 'PUT');
    assert.deepEqual(ticket.headers, { 'Content-Type': 'application/octet-stream' });
    assert.equal(ticket.objectKey, `releases/${appId}/${ticket.id}.zip`, 'object key is server-generated');
    assert.ok(!ticket.objectKey.includes('evil'));
    assert.equal(ticket.uploadUrl, `${fake.baseUrl}/${ticket.objectKey}?x-oss-signature=put-1&x-oss-expires=1800`);
    assert.ok(!res.text.includes('test-access-key'), 'signing credentials must never be returned');
    assert.ok(Math.abs(Date.parse(ticket.expiresAt) - (Date.now() + 1800 * 1000)) < 10_000, `expiresAt ≈ now+1800s: ${ticket.expiresAt}`);
    assert.ok(!Number.isNaN(Date.parse(ticket.expiresAt)));

    // The PUT URL was signed with method PUT + Content-Type application/octet-stream + default TTL 1800.
    assert.equal(fake.signPutCalls.length, 1);
    assert.equal(fake.signPutCalls[0]!.objectKey, ticket.objectKey);
    assert.equal(fake.signPutCalls[0]!.contentType, 'application/octet-stream');
    assert.equal(fake.signPutCalls[0]!.expiresSeconds, 1800);

    // Pending row persisted with the sanitized base name and no sha256/completed_at yet.
    const row = t.db.prepare('SELECT * FROM oss_uploads WHERE id = ?').get(ticket.id) as Record<string, unknown>;
    assert.equal(row.app_id, appId);
    assert.equal(row.object_key, ticket.objectKey);
    assert.equal(row.original_name, fileName);
    assert.equal(row.size, size);
    assert.equal(row.sha256, null);
    assert.equal(row.status, 'pending');
    assert.equal(row.completed_at, null);
    assert.ok(!Number.isNaN(Date.parse(String(row.created_at))));

    // --- File name handling: path-like → basename; no extension → no dot in the key; odd ext sanitized ---
    const pathLike = await requestOssUploadUrl(t, client, appId, 'C:\\fakepath\\..\\dir/My Tool.EXE', 10);
    assert.equal(pathLike.objectKey, `releases/${appId}/${pathLike.id}.exe`);
    const rowPath = t.db.prepare('SELECT original_name FROM oss_uploads WHERE id = ?').get(pathLike.id) as { original_name: string };
    assert.equal(rowPath.original_name, 'My Tool.EXE');

    const noExt = await requestOssUploadUrl(t, client, appId, 'README', 10);
    assert.equal(noExt.objectKey, `releases/${appId}/${noExt.id}`, 'no extension → key without a dot');
    const weird = await requestOssUploadUrl(t, client, appId, 'file.weird-ext!@', 10);
    assert.equal(weird.objectKey, `releases/${appId}/${weird.id}.weirdext`);

    // 255-char file name accepted.
    const longName = await requestOssUploadUrl(t, client, appId, `${'a'.repeat(251)}.zip`, 10);
    assert.equal(longName.objectKey.endsWith('.zip'), true);

    // Exact max size is accepted (no signing of actual bytes needed).
    const maxTicket = await requestOssUploadUrl(t, client, appId, 'max.bin', t.config.maxUploadBytes);
    assert.match(maxTicket.id, UUID_V4);

    // --- Signing failure → 500 OSS_SIGN_FAILED, no pending row inserted ---
    const before = countRows();
    fake.failSignPut = true;
    const signFail = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', {
      body: { appId, fileName: 'will-fail.zip', size: 100 },
    });
    fake.failSignPut = false;
    assert.equal(signFail.status, 500);
    assert.equal(signFail.json.error.code, 'OSS_SIGN_FAILED');
    assert.equal(signFail.json.error.details, null);
    assert.equal(countRows(), before, 'failed signing must not create a pending row');
    assert.ok(t.logs.some((line) => line.includes('OSS sign PUT failed')), 'signing failure should be logged');
    assert.ok(!t.logs.join('\n').includes(TEST_OSS_ENV.OSS_ACCESS_KEY_SECRET!));
  });
});

test('upload-url: custom TTL and fractional max upload size are honored', async () => {
  await withOssServer(
    async (t, fake, client) => {
      const app = await publishedApp(t, client);
      assert.equal(t.config.maxUploadBytes, 10485); // 0.01 MB
      const res = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', {
        body: { appId: app.id, fileName: 'small.zip', size: 10485 },
      });
      assert.equal(res.status, 201, res.text);
      assert.equal(fake.signPutCalls[0]!.expiresSeconds, 900);
      assert.ok(Math.abs(Date.parse(res.json.upload.expiresAt) - (Date.now() + 900 * 1000)) < 10_000);
      const tooBig = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', {
        body: { appId: app.id, fileName: 'small.zip', size: 10486 },
      });
      assert.equal(tooBig.status, 413);
      assert.equal(tooBig.json.error.code, 'FILE_TOO_LARGE');
      assert.ok(tooBig.json.error.message.includes('0.01'), tooBig.json.error.message);
    },
    { OSS_UPLOAD_TTL_SECONDS: '900', MAX_UPLOAD_MB: '0.01' },
  );
});

/* ================================================================== */
/* 3. complete                                                        */
/* ================================================================== */

test('POST /api/admin/oss/complete: validation, HEAD existence/size check, success shape, idempotency', async () => {
  await withOssServer(async (t, fake, client) => {
    const app = await publishedApp(t, client);
    const appId = app.id as string;
    const data = Buffer.from('QiuSoft OSS package bytes — 安装包内容');
    const fileName = '极速工具 安装包 v2.0（中文版）.zip';
    const ticket = await requestOssUploadUrl(t, client, appId, fileName, data.length);

    // --- Body validation ---
    const invalidBodies: Array<Record<string, unknown>> = [
      {},
      { sha256: '0'.repeat(64) },
      { uploadId: ticket.id },
      { uploadId: '', sha256: '0'.repeat(64) },
      { uploadId: 42, sha256: '0'.repeat(64) },
      { uploadId: ticket.id, sha256: '0'.repeat(63) },
      { uploadId: ticket.id, sha256: '0'.repeat(65) },
      { uploadId: ticket.id, sha256: sha256Hex(data).toUpperCase() },
      { uploadId: ticket.id, sha256: 'g'.repeat(64) },
      { uploadId: ticket.id, sha256: 42 },
    ];
    let i = 0;
    for (const body of invalidBodies) {
      i += 1;
      const raw = await adminRequest(t, client, 'POST', '/api/admin/oss/complete', { body });
      assert.equal(raw.status, 400, `invalid body #${i}: ${JSON.stringify(body)} → ${raw.text.slice(0, 160)}`);
      assert.equal(raw.json.error.code, 'VALIDATION_ERROR');
      assert.equal(typeof raw.json.error.details.message, 'string');
    }
    // Sanity: a valid body for an unknown upload passes validation and reaches the 404 below.
    assert.equal((await completeOssUpload(t, client, '00000000-0000-4000-8000-000000000000', 'a'.repeat(64))).status, 404);
    for (const bad of [[], 'text', null, 1]) {
      const res = await adminRequest(t, client, 'POST', '/api/admin/oss/complete', { body: bad });
      assert.equal(res.status, 400);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    }

    // Unknown upload → 404 OSS_UPLOAD_NOT_FOUND.
    const unknown = await completeOssUpload(t, client, '00000000-0000-4000-8000-000000000000');
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.error.code, 'OSS_UPLOAD_NOT_FOUND');

    // --- Object missing → 409 OSS_UPLOAD_INCOMPLETE; row stays pending, no sha256 stored ---
    const pendingRow = () => t.db.prepare('SELECT * FROM oss_uploads WHERE id = ?').get(ticket.id) as Record<string, unknown>;
    const sha = sha256Hex(data);
    const missing = await completeOssUpload(t, client, ticket.id, sha);
    assert.equal(missing.status, 409, missing.text);
    assert.equal(missing.json.error.code, 'OSS_UPLOAD_INCOMPLETE');
    assert.deepEqual(fake.headCalls, [ticket.objectKey], 'complete must HEAD the object');
    assert.equal(pendingRow().status, 'pending');
    assert.equal(pendingRow().sha256, null);
    assert.equal(pendingRow().completed_at, null);

    // --- Object size mismatch → 409 OSS_UPLOAD_INCOMPLETE ---
    fake.browserUpload(ticket.objectKey, data.subarray(0, data.length - 1), 'application/octet-stream');
    const wrongSize = await completeOssUpload(t, client, ticket.id, sha);
    assert.equal(wrongSize.status, 409);
    assert.equal(wrongSize.json.error.code, 'OSS_UPLOAD_INCOMPLETE');
    assert.equal(pendingRow().status, 'pending');

    // --- HEAD transport failure → 500 OSS_REQUEST_FAILED (not "incomplete"), row untouched ---
    fake.browserUpload(ticket.objectKey, data, 'application/octet-stream');
    fake.failHead = true;
    const headFail = await completeOssUpload(t, client, ticket.id, sha);
    fake.failHead = false;
    assert.equal(headFail.status, 500);
    assert.equal(headFail.json.error.code, 'OSS_REQUEST_FAILED');
    assert.equal(pendingRow().status, 'pending');
    assert.ok(t.logs.some((line) => line.includes('OSS HEAD failed')));

    // --- Success ---
    const ok = await completeOssUpload(t, client, ticket.id, sha);
    assert.equal(ok.status, 200, ok.text);
    assert.deepEqual(Object.keys(ok.json), ['upload']);
    assert.deepEqual(Object.keys(ok.json.upload).sort(), ['createdAt', 'id', 'kind', 'objectKey', 'originalName', 'provider', 'sha256', 'size']);
    const upload = ok.json.upload;
    assert.equal(upload.id, ticket.id);
    assert.equal(upload.kind, 'package');
    assert.equal(upload.provider, 'oss');
    assert.equal(upload.originalName, fileName);
    assert.equal(upload.size, data.length);
    assert.equal(upload.sha256, sha);
    assert.equal(upload.objectKey, ticket.objectKey);
    assert.equal(upload.createdAt, pendingRow().created_at);
    assert.ok(!Number.isNaN(Date.parse(upload.createdAt)));
    const readyRow = pendingRow();
    assert.equal(readyRow.status, 'ready');
    assert.equal(readyRow.sha256, sha);
    assert.ok(typeof readyRow.completed_at === 'string' && !Number.isNaN(Date.parse(String(readyRow.completed_at))));
    assert.equal(readyRow.object_key, ticket.objectKey, 'complete never changes the server-chosen key');

    // --- Idempotent for an already-ready upload: no second HEAD, stored sha256 returned even if object vanished ---
    const headCountBefore = fake.headCalls.length;
    fake.objects.delete(ticket.objectKey);
    const otherSha = sha256Hex('different-content');
    const again = await completeOssUpload(t, client, ticket.id, otherSha);
    assert.equal(again.status, 200, again.text);
    assert.deepEqual(again.json, ok.json, 'idempotent replay returns the original ready record');
    assert.equal(fake.headCalls.length, headCountBefore, 'no second HEAD for an already-ready upload');
    assert.equal(pendingRow().sha256, sha, 'stored sha256 is not overwritten by an idempotent replay');

    // A no-extension / differently shaped upload also completes with the right key and metadata.
    const data2 = Buffer.from('second package');
    const ticket2 = await requestOssUploadUrl(t, client, appId, 'README', data2.length);
    fake.browserUpload(ticket2.objectKey, data2, 'application/octet-stream');
    const ok2 = await completeOssUpload(t, client, ticket2.id, sha256Hex(data2));
    assert.equal(ok2.status, 200, ok2.text);
    assert.equal(ok2.json.upload.objectKey, ticket2.objectKey);
    assert.equal(ok2.json.upload.originalName, 'README');
    assert.equal(ok2.json.upload.size, data2.length);
    assert.equal(ok2.json.upload.sha256, sha256Hex(data2));
  });
});

/* ================================================================== */
/* 4. Assets: create, shape, validation, in-use                        */
/* ================================================================== */

test('OSS assets in releases: creation fills metadata from oss_uploads, hides keys, validates upload state/ownership, enforces OSS_UPLOAD_IN_USE, mixes with file/external', async () => {
  await withOssServer(async (t, fake, client) => {
    const app = await publishedApp(t, client);
    const appId = app.id as string;
    const otherApp = await createApp(t, client, { slug: 'other-oss-app', name: '另一个应用', status: 'published' });

    const data1 = Buffer.from('OSS package one — 安装包一');
    const u1 = await createReadyOssUpload(t, client, fake, { appId, fileName: '工具 安装包 v1.exe', data: data1 });
    const u2 = await createReadyOssUpload(t, client, fake, { appId, fileName: '工具 安装包 v1.dmg', data: 'second-oss-package' });
    const u3 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'third.zip', data: 'third-oss-package' });
    const foreign = await createReadyOssUpload(t, client, fake, { appId: otherApp.id, fileName: 'foreign.zip', data: 'foreign-package' });
    // Pending (upload-url only, never completed) upload owned by this app.
    const pendingTicket = await requestOssUploadUrl(t, client, appId, 'pending.zip', 100);
    // Local package upload (for file assets) and an image upload (wrong kind for anything).
    const localPkg = await uploadFile(t, client, 'package', { data: 'local-package', name: 'local.bin' });

    // --- Create a release with a single OSS asset ---
    const created = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: ossReleasePayload(u1.uploadId, {
        version: '1.0.0',
        assets: [{ ...ossAssetInput(u1.uploadId), label: 'Windows 安装包（OSS）', platform: 'windows', arch: 'x64' }],
      }),
    });
    assert.equal(created.status, 201, created.text);
    const rel = created.json.release;
    assert.equal(rel.assets.length, 1);
    const asset = rel.assets[0];
    assert.deepEqual(Object.keys(asset).sort(), ASSET_KEYS, 'Asset shape is unchanged (no ossKey/ossUploadId/uploadId)');
    assert.equal(asset.releaseId, rel.id);
    assert.equal(asset.platform, 'windows');
    assert.equal(asset.arch, 'x64');
    assert.equal(asset.label, 'Windows 安装包（OSS）');
    assert.equal(asset.sourceType, 'oss');
    assert.equal(asset.fileName, '工具 安装包 v1.exe');
    assert.equal(asset.url, null);
    assert.equal(asset.size, data1.length);
    assert.equal(asset.sha256, u1.sha256);
    assert.equal(asset.downloads, 0);
    assert.equal(asset.sortOrder, 0);
    assert.ok(!Number.isNaN(Date.parse(asset.createdAt)));
    assertNoOssSecrets(created.json, u1.objectKey);
    // DB row is fully wired.
    const row = t.db.prepare('SELECT * FROM assets WHERE id = ?').get(asset.id) as Record<string, unknown>;
    assert.equal(row.source_type, 'oss');
    assert.equal(row.oss_key, u1.objectKey);
    assert.equal(row.oss_upload_id, u1.uploadId);
    assert.equal(row.upload_id, null);
    assert.equal(row.file_name, '工具 安装包 v1.exe');
    assert.equal(row.url, null);
    assert.equal(row.size, data1.length);
    assert.equal(row.sha256, u1.sha256);
    // App detail / public detail / updates never expose the object key or upload ids.
    const publicDetail = await request(t, 'GET', `/api/apps/${app.slug}`);
    assert.equal(publicDetail.status, 200);
    assert.equal(publicDetail.json.app.releases[0].assets[0].sourceType, 'oss');
    assert.equal(publicDetail.json.app.releases[0].assets[0].fileName, '工具 安装包 v1.exe');
    assertNoOssSecrets(publicDetail.json, u1.objectKey);
    const updates = await request(t, 'GET', '/api/updates');
    assertNoOssSecrets(updates.json, u1.objectKey);

    // --- Validation: missing / unknown / pending / foreign / wrong-kind ossUploadId (400s, nothing created) ---
    const baseRelease = { version: 'bad-1', releasedAt: '2026-06-01' };
    const validationCases: Array<{ label: string; assets: any[]; field: string }> = [
      { label: 'missing ossUploadId', assets: [ossAssetInput(undefined)], field: 'assets[0].ossUploadId' },
      { label: 'unknown ossUploadId', assets: [ossAssetInput('no-such-oss-upload')], field: 'assets[0].ossUploadId' },
      { label: 'pending ossUploadId', assets: [ossAssetInput(pendingTicket.id)], field: 'assets[0].ossUploadId' },
      { label: 'pending ossUploadId (2nd asset)', assets: [ossAssetInput(u2.uploadId, { platform: 'macos' }), ossAssetInput(pendingTicket.id, { platform: 'linux' })], field: 'assets[1].ossUploadId' },
      { label: 'oss upload of another app', assets: [ossAssetInput(foreign.uploadId)], field: 'assets[0].ossUploadId' },
      { label: 'local upload id in oss asset', assets: [ossAssetInput(localPkg.id)], field: 'assets[0].ossUploadId' },
      { label: 'uploadId is ignored for oss assets', assets: [{ platform: 'windows', label: 'x', sourceType: 'oss', uploadId: localPkg.id }], field: 'assets[0].ossUploadId' },
    ];
    for (const testCase of validationCases) {
      const res = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
        body: ossReleasePayload(u1.uploadId, { ...baseRelease, assets: testCase.assets }),
      });
      assert.equal(res.status, 400, `${testCase.label}: ${res.status} ${res.text.slice(0, 200)}`);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR', testCase.label);
      assert.equal(res.json.error.details.field, testCase.field, testCase.label);
      assert.equal(typeof res.json.error.details.message, 'string');
    }
    // Unknown upload details.message explains; pending upload details.message explains.
    const unknownRes = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: ossReleasePayload('nope', { ...baseRelease, assets: [ossAssetInput('nope')] }),
    });
    assert.match(unknownRes.json.error.details.message, /不存在/);
    const pendingRes = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: ossReleasePayload('nope', { ...baseRelease, assets: [ossAssetInput(pendingTicket.id)] }),
    });
    assert.match(pendingRes.json.error.details.message, /尚未完成/);
    // Bad sourceType value.
    const badSource = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: ossReleasePayload(u1.uploadId, { ...baseRelease, assets: [{ platform: 'windows', label: 'x', sourceType: 's3' }] }),
    });
    assert.equal(badSource.status, 400);
    assert.equal(badSource.json.error.details.field, 'assets[0].sourceType');

    // --- In-use rules ---
    // Same ossUploadId twice in one release → 409 OSS_UPLOAD_IN_USE.
    const dupInRelease = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: ossReleasePayload(u1.uploadId, { version: 'dup-1', assets: [ossAssetInput(u2.uploadId, { platform: 'windows' }), ossAssetInput(u2.uploadId, { platform: 'linux' })] }),
    });
    assert.equal(dupInRelease.status, 409);
    assert.equal(dupInRelease.json.error.code, 'OSS_UPLOAD_IN_USE');
    // Already referenced by another asset (release 1.0.0) → 409 OSS_UPLOAD_IN_USE.
    const usedElsewhere = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: ossReleasePayload(u1.uploadId, { version: 'dup-2', assets: [ossAssetInput(u1.uploadId)] }),
    });
    assert.equal(usedElsewhere.status, 409);
    assert.equal(usedElsewhere.json.error.code, 'OSS_UPLOAD_IN_USE');
    // 400 (pending / unknown) takes precedence over a 409 in-use conflict in the same request.
    for (const badAsset of [ossAssetInput(pendingTicket.id), ossAssetInput('nope')]) {
      const res = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
        body: ossReleasePayload(u1.uploadId, { version: 'dup-3', assets: [ossAssetInput(u1.uploadId, { platform: 'windows' }), badAsset] }),
      });
      assert.equal(res.status, 400, res.text.slice(0, 160));
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    }
    // Releases left after the failures: exactly the one valid release.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM releases').get() as { c: number }).c, 1);

    // --- Mixed release: OSS + local file + external in one release (sortOrder = array index) ---
    const mixed = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: releasePayload({
        version: '2.0.0',
        releasedAt: '2026-06-02',
        assets: [
          ossAssetInput(u2.uploadId, { platform: 'macos', arch: 'arm64', label: 'macOS（OSS）' }),
          { platform: 'windows', arch: 'x64', label: 'Windows（本地）', sourceType: 'file', uploadId: localPkg.id },
          { platform: 'linux', arch: 'x64', label: 'Linux（外链）', sourceType: 'external', url: 'https://example.com/linux.tar.gz' },
        ],
      }),
    });
    assert.equal(mixed.status, 201, mixed.text);
    const mixedAssets = mixed.json.release.assets;
    assert.deepEqual(mixedAssets.map((a: any) => a.sourceType), ['oss', 'file', 'external']);
    assert.deepEqual(mixedAssets.map((a: any) => a.sortOrder), [0, 1, 2]);
    // OSS asset: server-filled metadata.
    assert.equal(mixedAssets[0].fileName, '工具 安装包 v1.dmg');
    assert.equal(mixedAssets[0].sha256, u2.sha256);
    assert.equal(mixedAssets[0].size, Buffer.byteLength('second-oss-package'));
    assert.equal(mixedAssets[0].url, null);
    // Local file asset unchanged.
    assert.equal(mixedAssets[1].fileName, 'local.bin');
    assert.equal(mixedAssets[1].sha256, sha256Hex('local-package'));
    assert.equal(mixedAssets[1].url, null);
    // External asset unchanged.
    assert.equal(mixedAssets[2].fileName, null);
    assert.equal(mixedAssets[2].url, 'https://example.com/linux.tar.gz');
    assert.equal(mixedAssets[2].size, null);
    assert.equal(mixedAssets[2].sha256, null);
    assertNoOssSecrets(mixed.json, u2.objectKey);
    // App platforms include the OSS asset's platform.
    assert.deepEqual(created.json.app.platforms, ['windows']);
    const detail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${appId}`)).json.app;
    assert.deepEqual(detail.platforms, ['windows', 'macos', 'linux']);
    assert.equal(detail.releaseCount, 2);
    // Unreferenced ready upload u3 and the pending ticket are untouched by asset creation.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id IN (?, ?)').get(u3.uploadId, pendingTicket.id) as { c: number }).c, 2);
    assert.ok(fake.deleteCalls.length === 0, 'creating assets never deletes objects');
  });
});

/* ================================================================== */
/* 5. Downloads                                                       */
/* ================================================================== */

test('GET /api/download for OSS assets: signed 302 (TTL, filename), counters, HEAD no count, signing failure keeps counters, drafts 404', async () => {
  await withOssServer(
    async (t, fake, client) => {
      const app = await publishedApp(t, client);
      const appId = app.id as string;
      const data = Buffer.from('QiuSoft OSS download payload — 真实安装包字节');
      const fileName = '极速工具 安装包 v2.0（中文版）.exe';
      const ready = await createReadyOssUpload(t, client, fake, { appId, fileName, data });
      const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
        body: ossReleasePayload(ready.uploadId, { version: '1.0.0', assets: [ossAssetInput(ready.uploadId)] }),
      });
      assert.equal(rel.status, 201, rel.text);
      const assetId = rel.json.release.assets[0].id as string;
      const assetDownloads = () =>
        (t.db.prepare('SELECT downloads FROM assets WHERE id = ?').get(assetId) as { downloads: number }).downloads;
      const eventCount = () => (t.db.prepare('SELECT COUNT(*) AS c FROM download_events WHERE asset_id = ?').get(assetId) as { c: number }).c;

      // --- GET → 302 to a signed OSS URL, counted once ---
      fake.resetCalls();
      const res = await request(t, 'GET', `/api/download/${assetId}`);
      assert.equal(res.status, 302, res.text.slice(0, 200));
      assert.equal(res.buffer.length, 0);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const location = res.headers.get('location') ?? '';
      assert.ok(location.startsWith(`${fake.baseUrl}/${ready.objectKey}?`), `unexpected Location: ${location}`);
      assert.ok(location.includes('x-oss-signature=get-1'));
      assert.ok(location.includes('response-content-disposition='), 'signed URL must request attachment disposition');
      // Signature call: object key, original display name, configured TTL (OSS_DOWNLOAD_TTL_SECONDS=120 here).
      assert.equal(fake.signGetCalls.length, 1);
      assert.deepEqual(
        { objectKey: fake.signGetCalls[0]!.objectKey, filename: fake.signGetCalls[0]!.filename, expiresSeconds: fake.signGetCalls[0]!.expiresSeconds },
        { objectKey: ready.objectKey, filename: fileName, expiresSeconds: 120 },
      );
      assert.equal(assetDownloads(), 1);
      assert.equal(eventCount(), 1);
      // Response itself never contains credentials or an unsigned key.
      assert.ok(!res.text.includes('test-access-key'));
      const stats = (await adminRequest(t, client, 'GET', '/api/admin/stats')).json;
      assert.equal(stats.downloads.total, 1);
      assert.equal(stats.downloads.byDay[6].count, 1);
      const detail = (await adminRequest(t, client, 'GET', `/api/admin/apps/${appId}`)).json.app;
      assert.equal(detail.releases[0].assets[0].downloads, 1);
      assert.equal(detail.downloads, 1);
      assertNoOssSecrets(detail, ready.objectKey);

      // --- HEAD → 302 with Location, no counter/event increment ---
      const head = await request(t, 'HEAD', `/api/download/${assetId}`);
      assert.equal(head.status, 302);
      assert.equal(head.buffer.length, 0);
      assert.ok((head.headers.get('location') ?? '').startsWith(`${fake.baseUrl}/${ready.objectKey}?`));
      assert.equal(fake.signGetCalls.length, 2);
      assert.equal(fake.signGetCalls[1]!.expiresSeconds, 120);
      assert.equal(assetDownloads(), 1, 'HEAD must not increment');
      assert.equal(eventCount(), 1, 'HEAD must not record an event');

      // --- Signing failure → 500 OSS_SIGN_FAILED; counters/events unchanged for GET and HEAD ---
      fake.failSignGet = true;
      for (const method of ['GET', 'HEAD']) {
        const fail = await request(t, method, `/api/download/${assetId}`);
        assert.equal(fail.status, 500, method);
        assert.match(fail.headers.get('content-type') ?? '', /application\/json/);
        if (method === 'GET') {
          assert.equal(fail.json.error.code, 'OSS_SIGN_FAILED');
          assert.equal(fail.json.error.details, null);
        }
        assert.equal(assetDownloads(), 1, `${method}: signing failure must not increment`);
        assert.equal(eventCount(), 1, `${method}: signing failure must not record an event`);
      }
      fake.failSignGet = false;
      assert.ok(t.logs.some((line) => line.includes('OSS sign GET failed')), 'signing failure should be logged');
      assert.ok(!t.logs.join('\n').includes(TEST_OSS_ENV.OSS_ACCESS_KEY_SECRET!));
      assert.equal((await request(t, 'GET', `/api/download/${assetId}`)).status, 302);
      assert.equal(assetDownloads(), 2);
      assert.equal(eventCount(), 2);

      // --- Draft app's OSS asset → 404 ASSET_NOT_FOUND, no signing, no counting ---
      const draftApp = await createApp(t, client, { slug: 'draft-oss-app', name: '草稿 OSS', status: 'draft' });
      const draftReady = await createReadyOssUpload(t, client, fake, { appId: draftApp.id, fileName: 'draft.zip', data: 'draft-bytes' });
      const draftRel = await adminRequest(t, client, 'POST', `/api/admin/apps/${draftApp.id}/releases`, {
        body: ossReleasePayload(draftReady.uploadId, { version: '1.0.0', assets: [ossAssetInput(draftReady.uploadId)] }),
      });
      assert.equal(draftRel.status, 201, draftRel.text);
      const draftAssetId = draftRel.json.release.assets[0].id as string;
      fake.resetCalls();
      for (const method of ['GET', 'HEAD']) {
        const d = await request(t, method, `/api/download/${draftAssetId}`);
        assert.equal(d.status, 404, method);
        assert.equal(d.headers.get('location'), null);
      }
      const draftGet = await request(t, 'GET', `/api/download/${draftAssetId}`);
      assert.equal(draftGet.json.error.code, 'ASSET_NOT_FOUND');
      assert.equal(fake.signGetCalls.length, 0, 'draft assets must not be signed');
      assert.equal((t.db.prepare('SELECT downloads FROM assets WHERE id = ?').get(draftAssetId) as { downloads: number }).downloads, 0);
      assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events WHERE asset_id = ?').get(draftAssetId) as { c: number }).c, 0);

      // Publish → works.
      await publishApp(t, client, draftApp.id);
      const pub = await request(t, 'GET', `/api/download/${draftAssetId}`);
      assert.equal(pub.status, 302);
      assert.equal((t.db.prepare('SELECT downloads FROM assets WHERE id = ?').get(draftAssetId) as { downloads: number }).downloads, 1);

      // Unknown asset → 404 ASSET_NOT_FOUND.
      const unknown = await request(t, 'GET', '/api/download/00000000-0000-4000-8000-000000000000');
      assert.equal(unknown.status, 404);
      assert.equal(unknown.json.error.code, 'ASSET_NOT_FOUND');
    },
    { OSS_DOWNLOAD_TTL_SECONDS: '120' },
  );
});

test('OSS disabled at runtime: existing OSS assets answer 500 OSS_SIGN_FAILED without counting; delete still succeeds and keeps rows for the sweeper', async () => {
  const fake = new FakeOss();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'softdock-oss-disabled-'));
  let first: TestServer | null = null;
  try {
    first = await startTestServer({ ...TEST_OSS_ENV, DATA_DIR: dataDir }, { ossTransport: fake });
    const client = await loginAs(first);
    const app = await publishedApp(first, client);
    const ready = await createReadyOssUpload(first, client, fake, { appId: app.id, fileName: 'tool.zip', data: 'oss-bytes-here' });
    const rel = await adminRequest(first, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: ossReleasePayload(ready.uploadId, { version: '1.0.0', assets: [ossAssetInput(ready.uploadId)] }),
    });
    assert.equal(rel.status, 201, rel.text);
    const assetId = rel.json.release.assets[0].id as string;
    await first.server.close();

    // Re-open the same DATA_DIR with OSS disabled (no OSS_* env, no transport).
    const config = loadConfig({
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
      PORT: '0',
      HOST: '127.0.0.1',
      ADMIN_USERNAME,
      ADMIN_INITIAL_PASSWORD: ADMIN_PASSWORD,
      COOKIE_SECURE: 'false',
    });
    assert.equal(config.ossEnabled, false);
    const second = await createSoftDockServer(config, { log: () => {}, errorLog: () => {}, sweeper: false });
    const t2 = asServer(first, second);
    try {
      const client2 = await loginAs(t2);
      const session = await request(t2, 'GET', '/api/admin/session', { cookie: client2.cookie });
      assert.deepEqual(session.json.oss, { enabled: false, apkEnabled: false });
      // Download → 500 OSS_SIGN_FAILED, counters unchanged.
      fake.resetCalls();
      const dl = await request(t2, 'GET', `/api/download/${assetId}`);
      assert.equal(dl.status, 500);
      assert.equal(dl.json.error.code, 'OSS_SIGN_FAILED');
      assert.equal(fake.signGetCalls.length, 0);
      assert.equal((second.db.prepare('SELECT downloads FROM assets WHERE id = ?').get(assetId) as { downloads: number }).downloads, 0);
      assert.equal((second.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 0);
      // Sweeper with OSS disabled skips OSS rows even when old + unreferenced.
      second.db.prepare('UPDATE oss_uploads SET created_at = ?').run(oldIso());
      const sweep = await sweepOrphans(second.db, config, new Date(), () => {}, null);
      assert.equal(sweep.ossUploadsDeleted, 0);
      assert.equal((second.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(ready.uploadId) as { c: number }).c, 1);
      assert.ok(fake.objects.has(ready.objectKey), 'objects must not be deleted while OSS is disabled');
      // Deleting the release still succeeds; the oss_uploads row is kept (no OSS access to delete the object).
      const del = await adminRequest(t2, client2, 'DELETE', `/api/admin/releases/${rel.json.release.id}`);
      assert.equal(del.status, 200);
      assert.deepEqual(del.json, { ok: true });
      assert.equal(fake.deleteCalls.length, 0);
      assert.equal((second.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(ready.uploadId) as { c: number }).c, 1);
      assert.ok(fake.objects.has(ready.objectKey));
      assert.equal(createOssService(config, fake), null, 'OSS disabled by config → no service');
    } finally {
      await second.close();
    }

    // The row is now unreferenced and old (created_at was backdated). Booting with OSS enabled again
    // lets the startup sweep remove the object and the row.
    const thirdConfig = loadConfig({
      ...TEST_OSS_ENV,
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
      PORT: '0',
      HOST: '127.0.0.1',
      ADMIN_INITIAL_PASSWORD: 'unused-existing-admin',
      COOKIE_SECURE: 'false',
    });
    const thirdLogs: string[] = [];
    const third = await createSoftDockServer(thirdConfig, {
      log: (line) => thirdLogs.push(line),
      errorLog: (line) => thirdLogs.push(line),
      sweeper: false,
      ossTransport: fake,
    });
    try {
      assert.equal((third.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(ready.uploadId) as { c: number }).c, 0, 'startup sweep with OSS enabled removes the stale row');
      assert.ok(!fake.objects.has(ready.objectKey), 'startup sweep deletes the object');
      assert.ok(thirdLogs.some((line) => line.includes('startup sweep') && line.includes('OSS upload(s)')), thirdLogs.join(' | '));
    } finally {
      await third.close();
    }
  } finally {
    if (first) await first.close();
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {
      /* best effort */
    }
  }
});

/* ================================================================== */
/* 6. PUT release with OSS assets                                     */
/* ================================================================== */

test('PUT release with OSS assets: keep by id without ossUploadId, replace, convert sources, takeover of freed uploads, post-commit cleanup only', async () => {
  await withOssServer(async (t, fake, client) => {
    const app = await publishedApp(t, client);
    const appId = app.id as string;
    const u1 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'A1-first.exe', data: 'A1-package-bytes' });
    const u2 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'A2-second.dmg', data: 'A2-package-bytes' });
    const u3 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'U3-replacement.AppImage', data: 'U3-package-bytes' });
    const localPkg = await uploadFile(t, client, 'package', { data: 'local-file-bytes', name: 'Local-Setup.exe' });

    // Release 1.0.0: A1 oss(u1), A2 oss(u2), A3 external.
    const created = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: ossReleasePayload(u1.uploadId, {
        version: '1.0.0',
        assets: [
          { ...ossAssetInput(u1.uploadId), label: 'A1 原始' },
          ossAssetInput(u2.uploadId, { platform: 'macos', arch: 'arm64', label: 'A2 原始' }),
          { platform: 'linux', arch: 'x64', label: 'A3 外链', sourceType: 'external', url: 'https://example.com/a3-original.tar.gz' },
        ],
      }),
    });
    assert.equal(created.status, 201, created.text);
    const r1 = created.json.release;
    const [a1, a2, a3] = r1.assets;
    assert.equal(a1.sourceType, 'oss');
    assert.equal(a2.sourceType, 'oss');

    // Seed downloads: A1 ×2, A2 ×1.
    assert.equal((await request(t, 'GET', `/api/download/${a1.id}`)).status, 302);
    assert.equal((await request(t, 'GET', `/api/download/${a1.id}`)).status, 302);
    assert.equal((await request(t, 'GET', `/api/download/${a2.id}`)).status, 302);
    fake.resetCalls();
    await sleep(10);

    // Sanity: listing u3 for two assets in one save is rejected before anything is deleted.
    const dupPut = await adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, {
      body: ossReleasePayload(u1.uploadId, {
        version: '1.0.1',
        releasedAt: '2026-06-02',
        assets: [
          { id: a2.id, platform: 'macos', arch: 'arm64', label: 'A2 替换对象', sourceType: 'oss', ossUploadId: u3.uploadId },
          ossAssetInput(u3.uploadId, { platform: 'linux', arch: 'x64', label: '重复使用 u3' }),
        ],
      }),
    });
    assert.equal(dupPut.status, 409);
    assert.equal(dupPut.json.error.code, 'OSS_UPLOAD_IN_USE');
    assert.equal(fake.deleteCalls.length, 0, 'a rejected PUT must not delete anything');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads').get() as { c: number }).c, 3, 'no row removed by a rejected PUT');

    // --- PUT #1: keep A1 (omit ossUploadId → same object); replace A2's object with u3 (frees u2);
    //     convert A3 external → file; add new OSS asset A5 taking over the freed u2. ---
    const putOk = await adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, {
      body: ossReleasePayload(u1.uploadId, {
        version: '1.0.1',
        releasedAt: '2026-06-02',
        assets: [
          { id: a2.id, platform: 'macos', arch: 'arm64', label: 'A2 替换对象', sourceType: 'oss', ossUploadId: u3.uploadId }, // 0: replace u2 → u3
          { id: a1.id, platform: 'windows', arch: 'x64', label: 'A1 更新标签', sourceType: 'oss' }, // 1: keep u1
          { id: a3.id, platform: 'linux', arch: 'x64', label: 'A3 改本地文件', sourceType: 'file', uploadId: localPkg.id }, // 2: external → file
          ossAssetInput(u2.uploadId, { platform: 'linux', arch: 'x64', label: 'A5 接手 u2' }), // 3: new asset takes the freed u2
        ],
      }),
    });
    assert.equal(putOk.status, 200, putOk.text);
    const updated = putOk.json.release;
    assert.equal(updated.version, '1.0.1');
    assert.equal(updated.assets.length, 4);
    const [n0, n1, n2, n3] = updated.assets;

    // Asset 0: A2 kept by id, new object u3, downloads preserved, createdAt preserved.
    assert.equal(n0.id, a2.id);
    assert.equal(n0.sourceType, 'oss');
    assert.equal(n0.fileName, 'U3-replacement.AppImage');
    assert.equal(n0.sha256, u3.sha256);
    assert.equal(n0.size, Buffer.byteLength('U3-package-bytes'));
    assert.equal(n0.label, 'A2 替换对象');
    assert.equal(n0.downloads, 1);
    assert.equal(n0.createdAt, a2.createdAt);
    assert.equal(n0.sortOrder, 0);
    // Asset 1: A1 kept without ossUploadId → same object/metadata, downloads preserved, label/platform updated.
    assert.equal(n1.id, a1.id);
    assert.equal(n1.sourceType, 'oss');
    assert.equal(n1.fileName, 'A1-first.exe');
    assert.equal(n1.sha256, u1.sha256);
    assert.equal(n1.size, Buffer.byteLength('A1-package-bytes'));
    assert.equal(n1.label, 'A1 更新标签');
    assert.equal(n1.downloads, 2);
    assert.equal(n1.createdAt, a1.createdAt);
    assert.equal(n1.sortOrder, 1);
    // Asset 2: A3 converted external → file; old URL/metadata cleared, downloads preserved.
    assert.equal(n2.id, a3.id);
    assert.equal(n2.sourceType, 'file');
    assert.equal(n2.fileName, 'Local-Setup.exe');
    assert.equal(n2.sha256, sha256Hex('local-file-bytes'));
    assert.equal(n2.size, Buffer.byteLength('local-file-bytes'));
    assert.equal(n2.url, null);
    assert.equal(n2.downloads, 0);
    assert.equal(n2.createdAt, a3.createdAt);
    // Asset 3: brand-new asset taking over u2 (freed by A2's replacement in the same save).
    assert.notEqual(n3.id, a2.id);
    assert.notEqual(n3.id, a1.id);
    assert.equal(n3.sourceType, 'oss');
    assert.equal(n3.fileName, 'A2-second.dmg');
    assert.equal(n3.sha256, u2.sha256);
    assert.equal(n3.size, Buffer.byteLength('A2-package-bytes'));
    assert.equal(n3.downloads, 0);
    assert.equal(n3.sortOrder, 3);
    assertNoOssSecrets(putOk.json, u2.objectKey);
    assertNoOssSecrets(putOk.json, u3.objectKey);

    // u2 is still referenced (by the new asset) → its object/row must NOT have been deleted.
    assert.equal(fake.deleteCalls.length, 0, 'no object may be deleted when the upload is reused in the same save');
    assert.ok(fake.objects.has(u2.objectKey), 'u2 object must survive takeover');
    assert.ok(fake.objects.has(u1.objectKey));
    assert.ok(fake.objects.has(u3.objectKey));
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id IN (?, ?, ?)').get(u1.uploadId, u2.uploadId, u3.uploadId) as { c: number }).c, 3);
    // DB wiring for converted asset.
    const rowA3 = t.db.prepare('SELECT * FROM assets WHERE id = ?').get(a3.id) as Record<string, unknown>;
    assert.equal(rowA3.source_type, 'file');
    assert.equal(rowA3.oss_key, null);
    assert.equal(rowA3.oss_upload_id, null);
    assert.equal(rowA3.upload_id, localPkg.id);
    assert.equal(rowA3.url, null);

    // --- PUT #2: drop A2/A5 (frees u3 and u2), convert A5? (removed) and A1 → external; keep A3; add new file? ---
    // New list: A1 converted oss → external (must free u1), A3 kept as file.
    await sleep(10);
    const put2 = await adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, {
      body: ossReleasePayload(u1.uploadId, {
        version: '1.0.1',
        releasedAt: '2026-06-02',
        notes: '第二次更新',
        assets: [
          { id: a1.id, platform: 'windows', arch: 'x64', label: 'A1 改外链', sourceType: 'external', url: 'https://example.com/a1-now-external.exe' },
          { id: a3.id, platform: 'linux', arch: 'x64', label: 'A3 保持本地文件', sourceType: 'file' },
        ],
      }),
    });
    assert.equal(put2.status, 200, put2.text);
    const after2 = put2.json.release.assets;
    assert.deepEqual(after2.map((a: any) => a.id), [a1.id, a3.id]);
    // A1: now external, OSS/file metadata cleared, downloads preserved.
    assert.equal(after2[0].sourceType, 'external');
    assert.equal(after2[0].url, 'https://example.com/a1-now-external.exe');
    assert.equal(after2[0].fileName, null);
    assert.equal(after2[0].size, null);
    assert.equal(after2[0].sha256, null);
    assert.equal(after2[0].downloads, 2);
    // A3 kept without uploadId → same local file, downloads preserved.
    assert.equal(after2[1].sourceType, 'file');
    assert.equal(after2[1].fileName, 'Local-Setup.exe');
    assert.equal(after2[1].id, a3.id);

    // Cleanup after PUT #2: u1, u2, u3 are now all unreferenced → objects deleted, rows removed.
    for (const u of [u1, u2, u3]) {
      assert.ok(!fake.objects.has(u.objectKey), `object for ${u.fileName} should be deleted after PUT #2`);
      assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(u.uploadId) as { c: number }).c, 0, `row for ${u.fileName} should be removed`);
    }
    assert.deepEqual([...fake.deleteCalls].sort(), [u1.objectKey, u2.objectKey, u3.objectKey].sort(), 'each freed object deleted exactly once');
    // A2's old asset id is gone, its download event removed; A1 (2) + A3 (0) events remain → 2.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM assets WHERE id = ?').get(a2.id) as { c: number }).c, 0);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 2);
    assert.equal((await request(t, 'GET', `/api/download/${a2.id}`)).status, 404);
    // Kept local file asset still downloads.
    const localDl = await request(t, 'GET', `/api/download/${a3.id}`);
    assert.equal(localDl.status, 200);
    assert.equal(localDl.buffer.toString(), 'local-file-bytes');
    // Kept A1 external redirect.
    const extDl = await request(t, 'GET', `/api/download/${a1.id}`);
    assert.equal(extDl.status, 302);
    assert.equal(extDl.headers.get('location'), 'https://example.com/a1-now-external.exe');
  });
});

test('PUT release with OSS: validation/in-use failures change nothing, delete nothing; external→oss requires a ready ossUploadId', async () => {
  await withOssServer(async (t, fake, client) => {
    const app = await publishedApp(t, client);
    const appId = app.id as string;
    const u1 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'one.exe', data: 'one-bytes' });
    const u2 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'two.exe', data: 'two-bytes' });
    const u3 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'three.exe', data: 'three-bytes' });
    const pending = await requestOssUploadUrl(t, client, appId, 'pending.exe', 50);
    const otherApp = await createApp(t, client, { slug: 'foreign-app', name: '别的应用', status: 'published' });
    const foreign = await createReadyOssUpload(t, client, fake, { appId: otherApp.id, fileName: 'foreign.exe', data: 'foreign' });
    const localPkg = await uploadFile(t, client, 'package', { data: 'local-bytes', name: 'local.bin' });

    // R1: A1 oss(u1); R2: B1 oss(u2); R3: C1 external.
    const r1 = (await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, { body: ossReleasePayload(u1.uploadId, { version: '1.0.0', releasedAt: '2026-06-01' }) })).json.release;
    const r2 = (await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, { body: ossReleasePayload(u2.uploadId, { version: '2.0.0', releasedAt: '2026-06-02' }) })).json.release;
    const r3 = (await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: releasePayload({ version: '3.0.0', releasedAt: '2026-06-03', assets: [{ platform: 'linux', label: 'C1 外链', sourceType: 'external', url: 'https://example.com/c1.tar.gz' }] }),
    })).json.release;
    const a1 = r1.assets[0];
    const c1 = r3.assets[0];
    const put = (body: unknown) => adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, { body });
    const putR3 = (body: unknown) => adminRequest(t, client, 'PUT', `/api/admin/releases/${r3.id}`, { body });

    fake.resetCalls();

    // Unknown / pending / foreign-app OSS uploads → 400.
    const badUploads: Array<{ label: string; id: string; pattern: RegExp }> = [
      { label: 'unknown', id: 'no-such-upload', pattern: /不存在/ },
      { label: 'pending', id: pending.id, pattern: /尚未完成/ },
      { label: 'foreign app', id: foreign.uploadId, pattern: /不属于当前软件/ },
    ];
    for (const bad of badUploads) {
      const res = await put(ossReleasePayload(u1.uploadId, { version: '1.0.0', assets: [{ ...ossAssetInput(u1.uploadId), label: 'x' }, ossAssetInput(bad.id, { platform: 'linux' })] }));
      assert.equal(res.status, 400, `${bad.label}: ${res.text.slice(0, 200)}`);
      assert.equal(res.json.error.code, 'VALIDATION_ERROR', bad.label);
      assert.equal(res.json.error.details.field, 'assets[1].ossUploadId', bad.label);
      assert.match(res.json.error.details.message, bad.pattern, bad.label);
    }

    // In-use by another release (u2 in R2) → 409 OSS_UPLOAD_IN_USE.
    const inUse = await put(ossReleasePayload(u1.uploadId, { version: '1.0.0', assets: [ossAssetInput(u1.uploadId, { label: 'keep' }), ossAssetInput(u2.uploadId, { platform: 'linux' })] }));
    assert.equal(inUse.status, 409);
    assert.equal(inUse.json.error.code, 'OSS_UPLOAD_IN_USE');

    // Kept asset keeps u1 implicitly + a new asset explicitly takes u1 → 409 OSS_UPLOAD_IN_USE.
    const implicitPlusExplicit = await put(ossReleasePayload(u1.uploadId, { version: '1.0.0', assets: [{ id: a1.id, platform: 'windows', label: '保留 u1', sourceType: 'oss' }, ossAssetInput(u1.uploadId, { platform: 'linux' })] }));
    assert.equal(implicitPlusExplicit.status, 409);
    assert.equal(implicitPlusExplicit.json.error.code, 'OSS_UPLOAD_IN_USE');

    // Same ossUploadId twice → 409.
    const dup = await put(ossReleasePayload(u3.uploadId, { version: '1.0.0', assets: [ossAssetInput(u3.uploadId, { platform: 'windows' }), ossAssetInput(u3.uploadId, { platform: 'linux' })] }));
    assert.equal(dup.status, 409);
    assert.equal(dup.json.error.code, 'OSS_UPLOAD_IN_USE');

    // New OSS asset without ossUploadId → 400 (no existing OSS asset to keep).
    const missingId = await put(ossReleasePayload('x', { version: '1.0.0', assets: [{ platform: 'windows', label: 'new oss', sourceType: 'oss' }] }));
    assert.equal(missingId.status, 400);
    assert.equal(missingId.json.error.details.field, 'assets[0].ossUploadId');
    // Kept OSS asset converted from an existing external asset without ossUploadId → 400.
    const extToOss = await putR3(releasePayload({ version: '3.0.0', assets: [{ id: c1.id, platform: 'linux', label: '外链转 OSS', sourceType: 'oss' }] }));
    assert.equal(extToOss.status, 400);
    assert.equal(extToOss.json.error.details.field, 'assets[0].ossUploadId');
    // id from another release → 400.
    const foreignId = await put(ossReleasePayload(u1.uploadId, { version: '1.0.0', assets: [{ id: r2.assets[0].id, platform: 'windows', label: 'x', sourceType: 'oss' }] }));
    assert.equal(foreignId.status, 400);

    // 400 takes precedence over 409 in the same request (in-use u2 + unknown upload).
    const precedence = await put(ossReleasePayload(u1.uploadId, { version: '1.0.0', assets: [ossAssetInput(u2.uploadId, { platform: 'windows' }), ossAssetInput('nope', { platform: 'linux' })] }));
    assert.equal(precedence.status, 400);
    assert.equal(precedence.json.error.code, 'VALIDATION_ERROR');

    // None of the failed PUTs changed anything, deleted any object or row.
    assert.equal(fake.deleteCalls.length, 0, 'failed PUTs must never delete objects');
    assert.equal(fake.objects.size, 4, 'all uploaded objects still exist (u1, u2, u3, foreign); the pending upload has no object');
    const r1Now = (await adminRequest(t, client, 'GET', `/api/admin/apps/${appId}`)).json.app.releases.find((r: any) => r.id === r1.id);
    assert.equal(r1Now.version, '1.0.0');
    assert.equal(r1Now.assets.length, 1);
    assert.equal(r1Now.assets[0].id, a1.id);
    assert.equal(r1Now.assets[0].fileName, 'one.exe');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id IN (?, ?, ?)').get(u1.uploadId, u2.uploadId, u3.uploadId) as { c: number }).c, 3);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads').get() as { c: number }).c, 5); // u1,u2,u3,foreign,pending

    // --- Valid: A1 replaced by u3 AND a new asset takes over the freed u1 in the same save → allowed, nothing deleted ---
    const swap = await put(ossReleasePayload(u1.uploadId, {
      version: '1.0.0',
      assets: [
        { id: a1.id, platform: 'windows', arch: 'x64', label: 'A1 改用 u3', sourceType: 'oss', ossUploadId: u3.uploadId },
        ossAssetInput(u1.uploadId, { platform: 'linux', arch: 'x64', label: '新资源接手 u1' }),
      ],
    }));
    assert.equal(swap.status, 200, swap.text);
    const [s0, s1] = swap.json.release.assets;
    assert.equal(s0.id, a1.id);
    assert.equal(s0.fileName, 'three.exe');
    assert.equal(s0.sha256, u3.sha256);
    assert.equal(s1.sourceType, 'oss');
    assert.equal(s1.fileName, 'one.exe');
    assert.equal(s1.sha256, u1.sha256);
    assert.equal(fake.deleteCalls.length, 0, 'u1 was freed and immediately reused → no delete');
    assert.ok(fake.objects.has(u1.objectKey) && fake.objects.has(u3.objectKey));
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id IN (?, ?)').get(u1.uploadId, u3.uploadId) as { c: number }).c, 2);

    // --- Valid: external → oss with a ready ossUploadId (R3's C1 → u3? u3 is in use by R1) — use a fresh upload u4 ---
    const u4 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'fourth.zip', data: 'four-bytes' });
    fake.resetCalls();
    const extConvert = await putR3(ossReleasePayload(u4.uploadId, {
      version: '3.0.0',
      releasedAt: '2026-06-03',
      assets: [{ id: c1.id, platform: 'linux', arch: 'x64', label: 'C1 改 OSS', sourceType: 'oss', ossUploadId: u4.uploadId }],
    }));
    assert.equal(extConvert.status, 200, extConvert.text);
    const converted = extConvert.json.release.assets[0];
    assert.equal(converted.id, c1.id);
    assert.equal(converted.sourceType, 'oss');
    assert.equal(converted.url, null);
    assert.equal(converted.fileName, 'fourth.zip');
    assert.equal(converted.sha256, u4.sha256);
    assert.equal(converted.downloads, 0);
    assert.equal(fake.deleteCalls.length, 0, 'converting external→oss has no old OSS object to delete');

    // --- Valid: file → oss with a ready upload; the local upload row stays for the local sweeper (not our concern here) ---
    const u5 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'fifth.bin', data: 'five' });
    const fileRel = (await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: releasePayload({ version: '4.0.0', releasedAt: '2026-06-04', assets: [{ platform: 'windows', label: '本地文件', sourceType: 'file', uploadId: localPkg.id }] }),
    })).json.release;
    const fileAsset = fileRel.assets[0];
    const fileToOss = await adminRequest(t, client, 'PUT', `/api/admin/releases/${fileRel.id}`, {
      body: ossReleasePayload(u5.uploadId, { version: '4.0.0', releasedAt: '2026-06-04', assets: [{ id: fileAsset.id, platform: 'windows', label: '文件转 OSS', sourceType: 'oss', ossUploadId: u5.uploadId }] }),
    });
    assert.equal(fileToOss.status, 200, fileToOss.text);
    assert.equal(fileToOss.json.release.assets[0].sourceType, 'oss');
    assert.equal(fileToOss.json.release.assets[0].fileName, 'fifth.bin');
    assert.equal(fileToOss.json.release.assets[0].sha256, u5.sha256);
    // The local upload referenced by nobody now → still in uploads table (local sweeper removes it after 24h).
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads WHERE id = ?').get(localPkg.id) as { c: number }).c, 1);
  });
});

test('PUT release: replacing an OSS object whose OSS delete fails still succeeds; the row is kept and the sweeper retries it', async () => {
  await withOssServer(async (t, fake, client) => {
    const app = await publishedApp(t, client);
    const appId = app.id as string;
    const u1 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'old.exe', data: 'old-bytes' });
    const u2 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'new.exe', data: 'new-bytes' });
    const r1 = (await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, { body: ossReleasePayload(u1.uploadId, { version: '1.0.0' }) })).json.release;
    const a1 = r1.assets[0];

    fake.failDeleteKeys.add(u1.objectKey);
    const put = await adminRequest(t, client, 'PUT', `/api/admin/releases/${r1.id}`, {
      body: ossReleasePayload(u2.uploadId, { version: '1.0.0', assets: [{ id: a1.id, platform: 'windows', label: '替换对象', sourceType: 'oss', ossUploadId: u2.uploadId }] }),
    });
    // The update itself succeeds even though cleanup failed.
    assert.equal(put.status, 200, put.text);
    assert.equal(put.json.release.assets[0].fileName, 'new.exe');
    assert.equal(put.json.release.assets[0].sha256, u2.sha256);
    // The old object could not be deleted: row kept for the sweeper, object still "in the bucket".
    assert.equal(fake.deleteCalls.filter((key) => key === u1.objectKey).length, 1);
    assert.ok(fake.objects.has(u1.objectKey), 'old object stays because the OSS delete failed');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(u1.uploadId) as { c: number }).c, 1, 'failed cleanup keeps the row');
    assert.ok(t.logs.some((line) => line.includes('OSS cleanup') && line.includes(u1.uploadId)), `cleanup failure should be logged: ${t.logs.join(' | ')}`);
    assert.ok(!t.logs.join('\n').includes(TEST_OSS_ENV.OSS_ACCESS_KEY_SECRET!));
    // The new upload is referenced and untouched.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(u2.uploadId) as { c: number }).c, 1);
    assert.ok(fake.objects.has(u2.objectKey));

    // Sweeper retries once the row is older than 24h and OSS delete works again.
    t.db.prepare('UPDATE oss_uploads SET created_at = ? WHERE id = ?').run(oldIso(), u1.uploadId);
    const oss = createOssService(t.config, fake);
    assert.ok(oss);
    const sweepLogs: string[] = [];
    const result = await sweepOrphans(t.db, t.config, new Date(), (line) => sweepLogs.push(line), oss);
    assert.equal(result.ossUploadsDeleted, 0, 'first sweep attempt still fails (failure flag not cleared yet)');
    assert.equal(result.ossUploadsFailed, 1);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(u1.uploadId) as { c: number }).c, 1);
    fake.failDeleteKeys.delete(u1.objectKey);
    const result2 = await sweepOrphans(t.db, t.config, new Date(), (line) => sweepLogs.push(line), oss);
    assert.equal(result2.ossUploadsDeleted, 1);
    assert.equal(result2.ossUploadsFailed, 0);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(u1.uploadId) as { c: number }).c, 0);
    assert.ok(!fake.objects.has(u1.objectKey));
    // The referenced u2 is never touched by the sweeper even though it is old now.
    t.db.prepare('UPDATE oss_uploads SET created_at = ? WHERE id = ?').run(oldIso(), u2.uploadId);
    fake.resetCalls();
    const result3 = await sweepOrphans(t.db, t.config, new Date(), (line) => sweepLogs.push(line), oss);
    assert.equal(result3.ossUploadsDeleted, 0);
    assert.equal(result3.ossUploadsFailed, 0);
    assert.ok(fake.objects.has(u2.objectKey));
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(u2.uploadId) as { c: number }).c, 1);
    assert.deepEqual(fake.deleteCalls, [], 'referenced upload rows must never be deleted by the sweeper');
  });
});

/* ================================================================== */
/* 7. DELETE release / app cleanup                                    */
/* ================================================================== */

test('DELETE release/app: OSS objects + rows removed after commit, kept uploads untouched, OSS failures tolerated and retried by sweeper', async () => {
  await withOssServer(async (t, fake, client) => {
    const app = await publishedApp(t, client, 'cleanup-app', '清理测试应用');
    const appId = app.id as string;
    const u1 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'one.exe', data: 'one' });
    const u2 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'two.exe', data: 'two' });
    const u3 = await createReadyOssUpload(t, client, fake, { appId, fileName: 'three.exe', data: 'three' });
    const pending = await requestOssUploadUrl(t, client, appId, 'never-completed.zip', 500); // pending row, no object
    const localPkg = await uploadFile(t, client, 'package', { data: 'local', name: 'local.bin' });

    // R1: A1 oss(u1) + A2 local file; R2: B1 oss(u2); R3: C1 external + C2 oss(u3 pending? no, use u3 after R2).
    const r1 = (await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, {
      body: releasePayload({ version: '1.0.0', releasedAt: '2026-06-01', assets: [
        ossAssetInput(u1.uploadId, { platform: 'windows' }),
        { platform: 'windows', arch: 'x64', label: '本地安装包', sourceType: 'file', uploadId: localPkg.id },
      ] }),
    })).json.release;
    const r2 = (await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, { body: ossReleasePayload(u2.uploadId, { version: '2.0.0', releasedAt: '2026-06-02' }) })).json.release;
    // One download of A1 so there is an event to remove.
    assert.equal((await request(t, 'GET', `/api/download/${r1.assets[0].id}`)).status, 302);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 1);

    fake.resetCalls();
    // --- DELETE R1: removes A1's object+row and events; R2's u2 and pending row untouched; local upload row kept ---
    const delR1 = await adminRequest(t, client, 'DELETE', `/api/admin/releases/${r1.id}`);
    assert.equal(delR1.status, 200);
    assert.deepEqual(delR1.json, { ok: true });
    assert.ok(!fake.objects.has(u1.objectKey), 'u1 object deleted');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(u1.uploadId) as { c: number }).c, 0, 'u1 row deleted');
    assert.deepEqual(fake.deleteCalls, [u1.objectKey]);
    assert.ok(fake.objects.has(u2.objectKey), 'u2 (other release) untouched');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(u2.uploadId) as { c: number }).c, 1);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(pending.id) as { c: number }).c, 1, 'pending upload not tied to the release stays');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads WHERE id = ?').get(localPkg.id) as { c: number }).c, 1, 'local upload row kept for the local sweeper');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 0);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM assets WHERE release_id = ?').get(r1.id) as { c: number }).c, 0);

    // --- Failure tolerance on DELETE release: one object fails, the other succeeds; response is still 200 ---
    const app2 = await publishedApp(t, client, 'cleanup-app-2', '清理测试应用二');
    const f1 = await createReadyOssUpload(t, client, fake, { appId: app2.id, fileName: 'fail.exe', data: 'fail-bytes' });
    const f2 = await createReadyOssUpload(t, client, fake, { appId: app2.id, fileName: 'ok.exe', data: 'ok-bytes' });
    const failRel = (await adminRequest(t, client, 'POST', `/api/admin/apps/${app2.id}/releases`, {
      body: releasePayload({ version: '1.0.0', releasedAt: '2026-06-01', assets: [ossAssetInput(f1.uploadId, { platform: 'windows' }), ossAssetInput(f2.uploadId, { platform: 'linux' })] }),
    })).json.release;
    fake.failDeleteKeys.add(f1.objectKey);
    fake.resetCalls();
    const delFail = await adminRequest(t, client, 'DELETE', `/api/admin/releases/${failRel.id}`);
    assert.equal(delFail.status, 200, delFail.text);
    assert.deepEqual(delFail.json, { ok: true });
    // Both assets/release are gone from the DB regardless of OSS cleanup.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM releases WHERE id = ?').get(failRel.id) as { c: number }).c, 0);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM assets WHERE release_id = ?').get(failRel.id) as { c: number }).c, 0);
    // f2 cleaned; f1 kept for the sweeper.
    assert.ok(!fake.objects.has(f2.objectKey));
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(f2.uploadId) as { c: number }).c, 0);
    assert.ok(fake.objects.has(f1.objectKey));
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(f1.uploadId) as { c: number }).c, 1, 'failed delete keeps row for retry');
    assert.ok(t.logs.some((line) => line.includes('OSS cleanup') && line.includes(f1.uploadId)));
    // Retry via sweeper after 24h & recovery.
    t.db.prepare('UPDATE oss_uploads SET created_at = ? WHERE id = ?').run(oldIso(), f1.uploadId);
    fake.failDeleteKeys.delete(f1.objectKey);
    const oss = createOssService(t.config, fake)!;
    const retry = await sweepOrphans(t.db, t.config, new Date(), () => {}, oss);
    assert.equal(retry.ossUploadsDeleted, 1);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(f1.uploadId) as { c: number }).c, 0);
    assert.ok(!fake.objects.has(f1.objectKey));

    // --- DELETE app: all its OSS assets + pending upload rows/objects cleaned; other apps untouched ---
    const app3 = await publishedApp(t, client, 'cleanup-app-3', '清理测试应用三');
    const g1 = await createReadyOssUpload(t, client, fake, { appId: app3.id, fileName: 'g1.exe', data: 'g1-bytes' });
    const g2 = await createReadyOssUpload(t, client, fake, { appId: app3.id, fileName: 'g2.exe', data: 'g2-bytes' });
    const gPending = await requestOssUploadUrl(t, client, app3.id, 'g-pending.zip', 128);
    fake.browserUpload(gPending.objectKey, Buffer.alloc(128, 1), 'application/octet-stream'); // uploaded but never completed
    const otherApp = await publishedApp(t, client, 'cleanup-other', '无关应用');
    const otherUpload = await createReadyOssUpload(t, client, fake, { appId: otherApp.id, fileName: 'other.exe', data: 'other' });
    await adminRequest(t, client, 'POST', `/api/admin/apps/${app3.id}/releases`, {
      body: releasePayload({ version: '1.0.0', releasedAt: '2026-06-01', assets: [ossAssetInput(g1.uploadId, { platform: 'windows' }), ossAssetInput(g2.uploadId, { platform: 'linux' })] }),
    });
    // A second pending upload (no object at all) also belongs to the app.
    const gPending2 = await requestOssUploadUrl(t, client, app3.id, 'g-pending-2.zip', 64);
    fake.resetCalls();
    const delApp = await adminRequest(t, client, 'DELETE', `/api/admin/apps/${app3.id}`);
    assert.equal(delApp.status, 200, delApp.text);
    assert.deepEqual(delApp.json, { ok: true });
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM apps WHERE id = ?').get(app3.id) as { c: number }).c, 0);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM releases WHERE app_id = ?').get(app3.id) as { c: number }).c, 0);
    // All upload rows of app3 are gone; objects g1, g2 and the uploaded-but-pending object are deleted.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE app_id = ?').get(app3.id) as { c: number }).c, 0, 'all app3 oss_uploads rows removed');
    for (const upload of [g1, g2]) {
      assert.ok(!fake.objects.has(upload.objectKey), `${upload.fileName} object deleted`);
      assert.ok(fake.deleteCalls.includes(upload.objectKey));
    }
    assert.ok(!fake.objects.has(gPending.objectKey), 'uploaded-but-never-completed object of the deleted app is cleaned too');
    assert.ok(fake.deleteCalls.includes(gPending.objectKey));
    assert.ok(fake.deleteCalls.includes(gPending2.objectKey), 'never-uploaded pending row of the deleted app is cleaned too');
    // Other app's upload/object/row untouched.
    assert.ok(fake.objects.has(otherUpload.objectKey), 'unrelated object untouched');
    assert.ok(!fake.deleteCalls.includes(otherUpload.objectKey), 'unrelated object never targeted');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(otherUpload.uploadId) as { c: number }).c, 1);
    // Other apps from earlier parts are untouched as well.
    assert.ok(fake.objects.has(u2.objectKey));
    assert.ok(fake.objects.has(u3.objectKey));
    // Pending rows of the still-existing app remain.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(pending.id) as { c: number }).c, 1);
  });
});

/* ================================================================== */
/* 8. Sweeper                                                         */
/* ================================================================== */

test('sweeper: OSS rows older than 24h and unreferenced (ready or pending) are removed after their object; referenced/young rows stay; failures retried; skipped when OSS disabled; local rules unchanged', async () => {
  await withOssServer(async (t, fake, client) => {
    const app = await publishedApp(t, client, 'sweep-app', 'Sweep 应用');
    const appId = app.id as string;
    const referenced = await createReadyOssUpload(t, client, fake, { appId, fileName: 'referenced.exe', data: 'referenced-bytes' });
    const freeOld = await createReadyOssUpload(t, client, fake, { appId, fileName: 'free-old.exe', data: 'free-old-bytes' });
    const freeYoung = await createReadyOssUpload(t, client, fake, { appId, fileName: 'free-young.exe', data: 'free-young-bytes' });
    const failOld = await createReadyOssUpload(t, client, fake, { appId, fileName: 'fail-old.exe', data: 'fail-old-bytes' });
    const oldPending = await requestOssUploadUrl(t, client, appId, 'never-uploaded-old.zip', 100);
    const youngPending = await requestOssUploadUrl(t, client, appId, 'never-uploaded-young.zip', 100);
    // A pending row whose object was uploaded but never completed (still unreferenced → cleans object + row).
    const oldPendingWithObject = await requestOssUploadUrl(t, client, appId, 'uploaded-not-completed-old.zip', 32);
    fake.browserUpload(oldPendingWithObject.objectKey, Buffer.alloc(32, 7), 'application/octet-stream');
    // Reference `referenced` from a release.
    const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${appId}/releases`, { body: ossReleasePayload(referenced.uploadId, { version: '1.0.0' }) });
    assert.equal(rel.status, 201, rel.text);

    // Local upload fixture: one old unreferenced (should be swept by the existing local logic).
    const localOld = await uploadFile(t, client, 'package', { data: 'local-old', name: 'local-old.bin' });
    t.db.prepare('UPDATE uploads SET created_at = ? WHERE id = ?').run(oldIso(), localOld.id);

    // Backdate the "old" OSS rows; leave freeYoung / youngPending recent.
    const old = oldIso();
    const setCreated = t.db.prepare('UPDATE oss_uploads SET created_at = ? WHERE id = ?');
    for (const id of [referenced.uploadId, freeOld.uploadId, failOld.uploadId, oldPending.id, oldPendingWithObject.id]) setCreated.run(old, id);

    fake.failDeleteKeys.add(failOld.objectKey);
    fake.resetCalls();
    const oss = createOssService(t.config, fake);
    assert.ok(oss);
    const logs: string[] = [];
    const r1 = await sweepOrphans(t.db, t.config, new Date(), (line) => logs.push(line), oss);

    // freeOld (object+row), oldPending (no object → row), oldPendingWithObject (object+row) → 3 deleted; failOld failed.
    assert.equal(r1.ossUploadsDeleted, 3, `logs: ${logs.join(' | ')}`);
    assert.equal(r1.ossUploadsFailed, 1);
    assert.equal(r1.uploadsDeleted, 1, 'existing local upload sweep still runs');
    const rowCount = (id: string) => (t.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(id) as { c: number }).c;
    assert.equal(rowCount(freeOld.uploadId), 0);
    assert.equal(rowCount(oldPending.id), 0);
    assert.equal(rowCount(oldPendingWithObject.id), 0);
    assert.ok(!fake.objects.has(freeOld.objectKey));
    assert.ok(!fake.objects.has(oldPendingWithObject.objectKey));
    // Never-completed pending with no object: DELETE was still attempted (idempotent), row removed.
    assert.ok(fake.deleteCalls.includes(oldPending.objectKey));
    // Failed delete: object + row kept, logged.
    assert.equal(rowCount(failOld.uploadId), 1);
    assert.ok(fake.objects.has(failOld.objectKey));
    assert.ok(logs.some((line) => line.includes('OSS cleanup') && line.includes(failOld.uploadId)), logs.join(' | '));
    // Referenced old row: kept, object kept, never targeted for deletion.
    assert.equal(rowCount(referenced.uploadId), 1);
    assert.ok(fake.objects.has(referenced.objectKey));
    assert.ok(!fake.deleteCalls.includes(referenced.objectKey), 'referenced uploads must never be deleted by the sweeper');
    // Young unreferenced rows: kept.
    assert.equal(rowCount(freeYoung.uploadId), 1);
    assert.equal(rowCount(youngPending.id), 1);
    assert.ok(fake.objects.has(freeYoung.objectKey));
    // Local upload row/file gone.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads WHERE id = ?').get(localOld.id) as { c: number }).c, 0);

    // Second sweep while the failure persists: nothing new deleted except the still-failing row being retried.
    const r2 = await sweepOrphans(t.db, t.config, new Date(), (line) => logs.push(line), oss);
    assert.equal(r2.ossUploadsDeleted, 0);
    assert.equal(r2.ossUploadsFailed, 1);
    assert.equal(rowCount(failOld.uploadId), 1);
    // Recover and sweep again → retried row removed.
    fake.failDeleteKeys.delete(failOld.objectKey);
    const r3 = await sweepOrphans(t.db, t.config, new Date(), (line) => logs.push(line), oss);
    assert.equal(r3.ossUploadsDeleted, 1);
    assert.equal(r3.ossUploadsFailed, 0);
    assert.equal(rowCount(failOld.uploadId), 0);
    assert.ok(!fake.objects.has(failOld.objectKey));

    // OSS disabled (oss = null): old unreferenced rows are left untouched, objects not deleted.
    const disabledOld = await createReadyOssUpload(t, client, fake, { appId, fileName: 'while-disabled.exe', data: 'disabled-bytes' });
    t.db.prepare('UPDATE oss_uploads SET created_at = ? WHERE id = ?').run(oldIso(), disabledOld.uploadId);
    fake.resetCalls();
    const r4 = await sweepOrphans(t.db, t.config, new Date(), (line) => logs.push(line), null);
    assert.equal(r4.ossUploadsDeleted, 0);
    assert.equal(r4.ossUploadsFailed, 0);
    assert.equal(rowCount(disabledOld.uploadId), 1);
    assert.ok(fake.objects.has(disabledOld.objectKey));
    assert.deepEqual(fake.deleteCalls, []);
    // Referenced + young still untouched after everything.
    assert.equal(rowCount(referenced.uploadId), 1);
    assert.equal(rowCount(freeYoung.uploadId), 1);
    assert.equal(rowCount(youngPending.id), 1);
  });
});

test('startup sweep removes old unreferenced OSS rows/objects when OSS is enabled, and logs OSS cleanup', async () => {
  const fake = new FakeOss();
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'softdock-oss-startup-'));
  let t: TestServer | null = null;
  try {
    t = await startTestServer({ ...TEST_OSS_ENV, DATA_DIR: dataDir }, { ossTransport: fake });
    const client = await loginAs(t);
    const app = await publishedApp(t, client, 'startup-app', '启动清理');
    const stale = await createReadyOssUpload(t, client, fake, { appId: app.id, fileName: 'stale.exe', data: 'stale-bytes' });
    const pendingStale = await requestOssUploadUrl(t, client, app.id, 'stale-pending.zip', 10);
    const kept = await createReadyOssUpload(t, client, fake, { appId: app.id, fileName: 'kept.exe', data: 'kept-bytes' });
    await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, { body: ossReleasePayload(kept.uploadId, { version: '1.0.0' }) });
    // Backdate the stale rows, close the server.
    for (const id of [stale.uploadId, pendingStale.id]) {
      t.db.prepare('UPDATE oss_uploads SET created_at = ? WHERE id = ?').run(oldIso(), id);
    }
    await t.server.close();
    t = null;

    // Boot again on the same DATA_DIR with OSS enabled + the same fake bucket.
    const logs: string[] = [];
    const config = loadConfig({
      ...TEST_OSS_ENV,
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
      PORT: '0',
      HOST: '127.0.0.1',
      ADMIN_INITIAL_PASSWORD: ADMIN_PASSWORD,
      COOKIE_SECURE: 'false',
    });
    const second = await createSoftDockServer(config, {
      log: (line) => logs.push(line),
      errorLog: (line) => logs.push(line),
      sweeper: false,
      ossTransport: fake,
    });
    try {
      const rowCount = (id: string) => (second.db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(id) as { c: number }).c;
      assert.equal(rowCount(stale.uploadId), 0, 'stale ready upload swept at startup');
      assert.equal(rowCount(pendingStale.id), 0, 'stale pending upload swept at startup');
      assert.ok(!fake.objects.has(stale.objectKey));
      assert.equal(rowCount(kept.uploadId), 1, 'referenced upload kept');
      assert.ok(fake.objects.has(kept.objectKey));
      assert.ok(logs.some((line) => line.includes('startup sweep') && line.includes('OSS upload(s)')), `expected startup OSS sweep log: ${logs.join(' | ')}`);
      assert.ok(!logs.join('\n').includes(TEST_OSS_ENV.OSS_ACCESS_KEY_SECRET!));
    } finally {
      await second.close();
    }
  } finally {
    if (t) await t.close();
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {
      /* best effort */
    }
  }
});


