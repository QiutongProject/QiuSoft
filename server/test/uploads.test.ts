import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { sweepOrphans } from '../src/sweeper.js';
import {
  adminRequest,
  avifFixture,
  createApp,
  GIF_1X1,
  heicFixture,
  JPEG_TINY,
  loginAs,
  makeForm,
  PNG_1X1,
  releasePayload,
  request,
  startTestServer,
  uploadFile,
  webpFixture,
  withServer,
} from './helpers.js';

const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

function uploadsDirFileNames(t: { config: { uploadsDir: string } }): string[] {
  try {
    return readdirSync(t.config.uploadsDir).sort();
  } catch {
    return [];
  }
}

test('image uploads: PNG/JPEG/GIF/WebP/AVIF accepted with matching magic bytes, extension and MIME; stored on disk with detected extension; SHA-256 computed', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const fixtures: Array<{ data: Buffer; name: string; type: string; mime: string; ext: string }> = [
      { data: PNG_1X1, name: 'icon.png', type: 'image/png', mime: 'image/png', ext: 'png' },
      { data: JPEG_TINY, name: 'photo.JPG', type: 'image/jpeg', mime: 'image/jpeg', ext: 'jpg' },
      { data: JPEG_TINY, name: 'photo2.jpeg', type: 'image/pjpeg', mime: 'image/jpeg', ext: 'jpg' },
      { data: GIF_1X1, name: 'anim.gif', type: 'image/gif', mime: 'image/gif', ext: 'gif' },
      { data: webpFixture(), name: 'pic.webp', type: 'image/webp', mime: 'image/webp', ext: 'webp' },
      { data: avifFixture(), name: 'modern.avif', type: 'image/avif', mime: 'image/avif', ext: 'avif' },
    ];

    for (const fixture of fixtures) {
      const res = await adminRequest(t, client, 'POST', '/api/admin/uploads', {
        form: makeForm({ kind: 'image' }, { data: fixture.data, name: fixture.name, type: fixture.type }),
      });
      assert.equal(res.status, 201, `${fixture.name}: ${res.text}`);
      const upload = res.json.upload;
      assert.deepEqual(Object.keys(upload).sort(), ['createdAt', 'id', 'kind', 'mime', 'originalName', 'sha256', 'size', 'url']);
      assert.match(upload.id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      assert.equal(upload.kind, 'image');
      assert.equal(upload.originalName, fixture.name);
      assert.equal(upload.mime, fixture.mime);
      assert.equal(upload.size, fixture.data.length);
      assert.equal(upload.sha256, sha256(fixture.data));
      assert.equal(upload.url, `/api/media/${upload.id}`);
      assert.ok(!Number.isNaN(Date.parse(upload.createdAt)));

      // Stored under DATA_DIR/uploads/<uuid>.<detected ext>, byte-identical.
      const stored = path.join(t.config.uploadsDir, `${upload.id}.${fixture.ext}`);
      assert.ok(existsSync(stored), `stored file ${stored} should exist`);
      assert.deepEqual(readFileSync(stored), fixture.data);
      // DB row.
      const row = t.db.prepare('SELECT * FROM uploads WHERE id = ?').get(upload.id) as Record<string, unknown>;
      assert.equal(row.kind, 'image');
      assert.equal(row.mime, fixture.mime);
      assert.equal(row.stored_name, `${upload.id}.${fixture.ext}`);
      assert.equal(row.sha256, sha256(fixture.data));
    }

    // Stored names are generated; no original filename ever hits the filesystem.
    const files = uploadsDirFileNames(t);
    assert.equal(files.length, fixtures.length);
    for (const name of files) assert.match(name, /^[0-9a-f-]{36}\.(png|jpg|gif|webp|avif)$/);
    assert.ok(!files.includes('icon.png'));
    // Every file is a real file of the recorded size.
    const total = (t.db.prepare('SELECT COALESCE(SUM(size), 0) AS s FROM uploads').get() as { s: number }).s;
    assert.equal(total, fixtures.reduce((sum, f) => sum + f.data.length, 0));
  });
});

test('image uploads rejected with 415 UNSUPPORTED_MEDIA_TYPE: bad magic, SVG/HTML, extension/MIME mismatch, HEIC; generic MIME tolerated; no leftovers', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);

    const rejected: Array<{ label: string; data: Buffer; name: string; type: string }> = [
      { label: 'HTML pretending to be PNG', data: Buffer.from('<html><script>alert(1)</script></html>'), name: 'evil.png', type: 'image/png' },
      { label: 'SVG', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'), name: 'x.svg', type: 'image/svg+xml' },
      { label: 'SVG named png', data: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>'), name: 'x.png', type: 'image/png' },
      { label: 'HTML', data: Buffer.from('<!doctype html><html></html>'), name: 'x.html', type: 'text/html' },
      { label: 'empty file', data: Buffer.alloc(0), name: 'x.png', type: 'image/png' },
      { label: 'plain text', data: Buffer.from('hello world'), name: 'x.txt', type: 'text/plain' },
      { label: 'PNG bytes but .svg extension', data: PNG_1X1, name: 'x.svg', type: 'image/svg+xml' },
      { label: 'PNG bytes but .jpg extension', data: PNG_1X1, name: 'x.jpg', type: 'image/jpeg' },
      { label: 'PNG bytes but no extension', data: PNG_1X1, name: 'pngdata', type: 'image/png' },
      { label: 'PNG bytes but text/plain MIME', data: PNG_1X1, name: 'x.png', type: 'text/plain' },
      { label: 'PNG bytes but image/jpeg MIME', data: PNG_1X1, name: 'x.png', type: 'image/jpeg' },
      { label: 'JPEG bytes but .png extension', data: JPEG_TINY, name: 'x.png', type: 'image/png' },
      { label: 'GIF bytes but .png extension', data: GIF_1X1, name: 'x.png', type: 'image/png' },
      { label: 'HEIC ftyp (not AVIF)', data: heicFixture(), name: 'x.avif', type: 'image/avif' },
      { label: 'RIFF/WAVE (not WebP)', data: Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WAVEfmt ')]), name: 'x.webp', type: 'image/webp' },
    ];

    for (const item of rejected) {
      const res = await adminRequest(t, client, 'POST', '/api/admin/uploads', {
        form: makeForm({ kind: 'image' }, { data: item.data, name: item.name, type: item.type }),
      });
      assert.equal(res.status, 415, `${item.label}: expected 415, got ${res.status} ${res.text.slice(0, 160)}`);
      assert.equal(res.json.error.code, 'UNSUPPORTED_MEDIA_TYPE', item.label);
      assert.equal(typeof res.json.error.message, 'string');
    }
    // Nothing persisted for any rejected upload.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads').get() as { c: number }).c, 0);
    assert.deepEqual(uploadsDirFileNames(t), [], 'no temp or final files left behind after rejected uploads');

    // A generic Content-Type (curl-style application/octet-stream) is tolerated when extension + magic agree.
    const generic = await adminRequest(t, client, 'POST', '/api/admin/uploads', {
      form: makeForm({ kind: 'image' }, { data: PNG_1X1, name: 'from-curl.png', type: 'application/octet-stream' }),
    });
    assert.equal(generic.status, 201, generic.text);
    assert.equal(generic.json.upload.mime, 'image/png', 'stored MIME is the detected canonical type');
    assert.equal(generic.json.upload.originalName, 'from-curl.png');
    // Empty declared Content-Type is also tolerated.
    const emptyType = await adminRequest(t, client, 'POST', '/api/admin/uploads', {
      form: makeForm({ kind: 'image' }, { data: PNG_1X1, name: 'empty-type.png', type: '' }),
    });
    assert.equal(emptyType.status, 201, emptyType.text);
  });
});

test('package uploads: any content, sanitized lowercase extension, Chinese and path-like filenames, SHA-256, validation errors', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);

    // .exe uppercase + spaces → ext exe; display name preserved.
    const exeData = Buffer.from('MZ' + 'x'.repeat(500));
    const exe = await uploadFile(t, client, 'package', { data: exeData, name: 'My Tool 1.0 Setup.EXE', type: 'application/x-msdownload' });
    assert.equal(exe.kind, 'package');
    assert.equal(exe.originalName, 'My Tool 1.0 Setup.EXE');
    assert.equal(exe.mime, 'application/x-msdownload');
    assert.equal(exe.size, exeData.length);
    assert.equal(exe.sha256, sha256(exeData));
    assert.equal(exe.url, null);
    assert.ok(existsSync(path.join(t.config.uploadsDir, `${exe.id}.exe`)));

    // Chinese filename survives multipart decoding; extension is lowercased.
    const cnData = Buffer.from('安装包内容-中文文件名测试');
    const cn = await uploadFile(t, client, 'package', { data: cnData, name: '极速工具 安装包 v2.0（中文版）.Zip', type: 'application/zip' });
    assert.equal(cn.originalName, '极速工具 安装包 v2.0（中文版）.Zip');
    assert.equal(cn.mime, 'application/zip');
    assert.equal(cn.sha256, sha256(cnData));
    assert.ok(existsSync(path.join(t.config.uploadsDir, `${cn.id}.zip`)));

    // Multi-dot name → last extension only.
    const gz = await uploadFile(t, client, 'package', { data: 'tarball', name: 'archive.tar.gz' });
    assert.ok(existsSync(path.join(t.config.uploadsDir, `${gz.id}.gz`)));

    // No extension / odd extension → stored without an extension / sanitized.
    const noExt = await uploadFile(t, client, 'package', { data: 'noext', name: 'README' });
    assert.ok(existsSync(path.join(t.config.uploadsDir, noExt.id)), 'stored with no extension');
    const weird = await uploadFile(t, client, 'package', { data: 'weird', name: 'file.weird-ext!@' });
    assert.ok(existsSync(path.join(t.config.uploadsDir, `${weird.id}.weirdext`)), 'extension sanitized to [a-z0-9]');
    const hidden = await uploadFile(t, client, 'package', { data: 'hidden', name: '.hidden' });
    assert.ok(existsSync(path.join(t.config.uploadsDir, hidden.id)), 'dotfile name has no extension');

    // Path-like client filenames are reduced to a basename (never used on disk anyway).
    const pathLike = await uploadFile(t, client, 'package', { data: 'path', name: 'C:\\fakepath\\..\\..\\evil.exe' });
    assert.equal(pathLike.originalName, 'evil.exe');
    const slashy = await uploadFile(t, client, 'package', { data: 'path2', name: 'dir/sub/../../tool.bin' });
    assert.equal(slashy.originalName, 'tool.bin');

    // Zero-byte package is allowed ("any file with a non-empty filename").
    const empty = await uploadFile(t, client, 'package', { data: Buffer.alloc(0), name: 'empty.dat' });
    assert.equal(empty.size, 0);
    assert.equal(empty.sha256, sha256(Buffer.alloc(0)));

    // Package MIME falls back to application/octet-stream when missing.
    const plain = await uploadFile(t, client, 'package', { data: 'abc', name: 'mystery.bin', type: '' });
    assert.equal(plain.mime, 'application/octet-stream');

    const names = uploadsDirFileNames(t);
    assert.equal(names.length, 10);
    for (const name of names) assert.match(name, /^[0-9a-f-]{36}(?:\.[a-z0-9]{1,16})?$/);

    // --- Validation: missing/invalid fields ---
    // Missing file.
    const noFile = await adminRequest(t, client, 'POST', '/api/admin/uploads', { form: makeForm({ kind: 'package' }) });
    assert.equal(noFile.status, 400);
    assert.equal(noFile.json.error.code, 'VALIDATION_ERROR');
    // Missing / bad kind.
    const badKinds: Array<Record<string, string>> = [{}, { kind: 'video' }, { kind: '' }];
    for (const fields of badKinds) {
      const res = await adminRequest(t, client, 'POST', '/api/admin/uploads', { form: makeForm(fields, { data: 'x', name: 'x.bin' }) });
      assert.equal(res.status, 400, JSON.stringify(fields));
      assert.equal(res.json.error.code, 'VALIDATION_ERROR');
    }
    // Wrong file field name.
    const wrongField = await adminRequest(t, client, 'POST', '/api/admin/uploads', { form: makeForm({ kind: 'package' }, { data: 'x', name: 'x.bin' }, 'upload') });
    assert.equal(wrongField.status, 400);
    assert.equal(wrongField.json.error.code, 'VALIDATION_ERROR');
    // Two files in one request.
    const twoFiles = new FormData();
    twoFiles.append('kind', 'package');
    twoFiles.append('file', new Blob([new Uint8Array(Buffer.from('a'))]), 'a.bin');
    twoFiles.append('file', new Blob([new Uint8Array(Buffer.from('b'))]), 'b.bin');
    const twoRes = await adminRequest(t, client, 'POST', '/api/admin/uploads', { form: twoFiles });
    assert.equal(twoRes.status, 400);
    assert.equal(twoRes.json.error.code, 'VALIDATION_ERROR');
    // Non-multipart request → 400 VALIDATION_ERROR (no file).
    const jsonBody = await adminRequest(t, client, 'POST', '/api/admin/uploads', { body: { kind: 'package' } });
    assert.equal(jsonBody.status, 400);
    assert.equal(jsonBody.json.error.code, 'VALIDATION_ERROR');
    // No leftovers from failed requests.
    assert.equal(uploadsDirFileNames(t).length, 10, 'failed uploads must not leave temp files');
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads').get() as { c: number }).c, 10);

    // Uploads require auth + CSRF (checked before parsing the body).
    const anon = await request(t, 'POST', '/api/admin/uploads', { form: makeForm({ kind: 'package' }, { data: 'x', name: 'x.bin' }) });
    assert.equal(anon.status, 401);
    assert.equal(anon.json.error.code, 'UNAUTHORIZED');
    const noCsrf = await request(t, 'POST', '/api/admin/uploads', { cookie: client.cookie, form: makeForm({ kind: 'package' }, { data: 'x', name: 'x.bin' }) });
    assert.equal(noCsrf.status, 403);
    assert.equal(noCsrf.json.error.code, 'CSRF_FAILED');
    assert.equal(uploadsDirFileNames(t).length, 10);
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads').get() as { c: number }).c, 10);
  });
});

test('upload size limits: 413 FILE_TOO_LARGE with limit in message for packages and images; no leftover files', async () => {
  // 0.01 MB upload limit (~10.5 KB), 0.005 MB image limit (~5.2 KB).
  await withServer(
    async (t) => {
      const client = await loginAs(t);
      assert.equal(t.config.maxUploadMb, 0.01);
      assert.equal(t.config.maxImageMb, 0.005);
      const session = await request(t, 'GET', '/api/admin/session', { cookie: client.cookie });
      assert.deepEqual(session.json.limits, { maxUploadMb: 0.01, maxImageMb: 0.005 });

      // Package larger than the global (max) limit → multer LIMIT_FILE_SIZE → 413 with the max limit in the message.
      const bigPkg = Buffer.alloc(Math.floor(t.config.maxUploadBytes) + 5000, 0x41);
      const pkgRes = await adminRequest(t, client, 'POST', '/api/admin/uploads', {
        form: makeForm({ kind: 'package' }, { data: bigPkg, name: 'big.zip' }),
      });
      assert.equal(pkgRes.status, 413, pkgRes.text.slice(0, 200));
      assert.equal(pkgRes.json.error.code, 'FILE_TOO_LARGE');
      assert.ok(pkgRes.json.error.message.includes('0.01'), `message should include the limit: ${pkgRes.json.error.message}`);
      assert.equal(pkgRes.json.error.details.maxUploadMb, 0.01);

      // Image within the global limit but over the image limit → manual per-kind check → 413 with image limit.
      const bigImg = Buffer.concat([PNG_1X1, Buffer.alloc(Math.floor(t.config.maxImageBytes), 0)]);
      const imgRes = await adminRequest(t, client, 'POST', '/api/admin/uploads', {
        form: makeForm({ kind: 'image' }, { data: bigImg, name: 'big.png', type: 'image/png' }),
      });
      assert.equal(imgRes.status, 413, imgRes.text.slice(0, 200));
      assert.equal(imgRes.json.error.code, 'FILE_TOO_LARGE');
      assert.ok(imgRes.json.error.message.includes('0.005'), `message should include the image limit: ${imgRes.json.error.message}`);
      assert.equal(imgRes.json.error.details.maxImageMb, 0.005);

      // At/under the limits succeeds.
      const smallPkg = Buffer.alloc(1000, 0x42);
      const okPkg = await uploadFile(t, client, 'package', { data: smallPkg, name: 'small.zip' });
      assert.equal(okPkg.size, 1000);
      const okImg = await uploadFile(t, client, 'image', { data: PNG_1X1, name: 'small.png', type: 'image/png' });
      assert.equal(okImg.kind, 'image');

      // No temp/partial files left after 413s (multer abort cleanup + our validation cleanup).
      const leftovers = uploadsDirFileNames(t).filter((name) => name.endsWith('.part'));
      assert.deepEqual(leftovers, []);
      assert.equal(uploadsDirFileNames(t).length, 2);
      assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads').get() as { c: number }).c, 2);
    },
    { MAX_UPLOAD_MB: '0.01', MAX_IMAGE_MB: '0.005' },
  );
});

test('media serving: image bytes + headers, HEAD, cache, and 404 for packages/unknown ids', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const img = await uploadFile(t, client, 'image', { data: PNG_1X1, name: 'site-logo.png', type: 'image/png' });
    const pkg = await uploadFile(t, client, 'package', { data: 'not-an-image', name: 'tool.zip', type: 'application/zip' });

    const res = await request(t, 'GET', `/api/media/${img.id}`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('content-type'), 'image/png');
    assert.equal(res.headers.get('content-length'), String(PNG_1X1.length));
    assert.equal(res.headers.get('cache-control'), 'public, max-age=31536000, immutable');
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('content-disposition'), 'inline; filename="image"');
    assert.deepEqual(res.buffer, PNG_1X1);
    // Security headers still present on media responses.
    assert.equal(res.headers.get('x-frame-options'), 'DENY');

    const head = await request(t, 'HEAD', `/api/media/${img.id}`);
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-type'), 'image/png');
    assert.equal(head.headers.get('content-length'), String(PNG_1X1.length));
    assert.equal(head.buffer.length, 0);

    // Package uploads are never served as media.
    const pkgMedia = await request(t, 'GET', `/api/media/${pkg.id}`);
    assert.equal(pkgMedia.status, 404);
    assert.equal(pkgMedia.json.error.code, 'MEDIA_NOT_FOUND');
    // Unknown / malformed ids.
    for (const id of ['00000000-0000-4000-8000-000000000000', 'not-a-uuid', '..%2f..%2fetc%2fpasswd', '..%5c..%5cwindows%5cwin.ini', `${img.id}.png`]) {
      const missing = await request(t, 'GET', `/api/media/${id}`);
      assert.equal(missing.status, 404, id);
      assert.equal(missing.json.error.code, 'MEDIA_NOT_FOUND', id);
    }
    // If the file behind an image upload disappears, media is 404 (not a 500 or a directory listing).
    const { rmSync } = await import('node:fs');
    rmSync(path.join(t.config.uploadsDir, `${img.id}.png`));
    const gone = await request(t, 'GET', `/api/media/${img.id}`);
    assert.equal(gone.status, 404);
    assert.equal(gone.json.error.code, 'MEDIA_NOT_FOUND');
  });
});

test('upload delete: unreferenced only; blocked by asset, icon or screenshot references; removes row + file', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);

    // Unreferenced image → deleted (row + file + media 404); second delete → 404 UPLOAD_NOT_FOUND.
    const img = await uploadFile(t, client, 'image', { data: PNG_1X1, name: 'free.png', type: 'image/png' });
    assert.ok(existsSync(path.join(t.config.uploadsDir, `${img.id}.png`)));
    const del = await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${img.id}`);
    assert.equal(del.status, 200);
    assert.deepEqual(del.json, { ok: true });
    assert.ok(!existsSync(path.join(t.config.uploadsDir, `${img.id}.png`)));
    assert.equal((await request(t, 'GET', `/api/media/${img.id}`)).status, 404);
    const delAgain = await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${img.id}`);
    assert.equal(delAgain.status, 404);
    assert.equal(delAgain.json.error.code, 'UPLOAD_NOT_FOUND');
    assert.equal((await adminRequest(t, client, 'DELETE', '/api/admin/uploads/00000000-0000-4000-8000-000000000000')).status, 404);

    // Icon reference blocks deletion; clearing the icon releases it.
    const iconImg = await uploadFile(t, client, 'image', { data: PNG_1X1, name: 'icon.png', type: 'image/png' });
    const app = await createApp(t, client, { slug: 'icon-app', icon: `/api/media/${iconImg.id}`, screenshots: [] });
    let blocked = await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${iconImg.id}`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.error.code, 'UPLOAD_IN_USE');
    // External icon doesn't matter; only the referenced upload is protected.
    await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { icon: 'https://cdn.example.com/icon.png' } });
    assert.equal((await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${iconImg.id}`)).status, 200);

    // Screenshot reference blocks deletion; removing the screenshot releases it.
    const shotImg = await uploadFile(t, client, 'image', { data: PNG_1X1, name: 'shot.png', type: 'image/png' });
    await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { screenshots: [`/api/media/${shotImg.id}`] } });
    blocked = await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${shotImg.id}`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.error.code, 'UPLOAD_IN_USE');
    // A different upload is not protected by that screenshot.
    const otherImg = await uploadFile(t, client, 'image', { data: PNG_1X1, name: 'other.png', type: 'image/png' });
    assert.equal((await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${otherImg.id}`)).status, 200);
    await adminRequest(t, client, 'PUT', `/api/admin/apps/${app.id}`, { body: { screenshots: [] } });
    assert.equal((await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${shotImg.id}`)).status, 200);

    // Package referenced by a release asset blocks deletion; removing the release releases it.
    const pkg = await uploadFile(t, client, 'package', { data: 'pkg-bytes', name: 'tool-1.0.0.zip' });
    const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({ version: '1.0.0', assets: [{ platform: 'windows', arch: 'x64', label: 'Windows', sourceType: 'file', uploadId: pkg.id }] }),
    });
    assert.equal(rel.status, 201);
    blocked = await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${pkg.id}`);
    assert.equal(blocked.status, 409);
    assert.equal(blocked.json.error.code, 'UPLOAD_IN_USE');
    assert.ok(existsSync(path.join(t.config.uploadsDir, `${pkg.id}.zip`)));
    await adminRequest(t, client, 'DELETE', `/api/admin/releases/${rel.json.release.id}`);
    const delPkg = await adminRequest(t, client, 'DELETE', `/api/admin/uploads/${pkg.id}`);
    assert.equal(delPkg.status, 200);
    assert.ok(!existsSync(path.join(t.config.uploadsDir, `${pkg.id}.zip`)));
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads').get() as { c: number }).c, 0);
  });
});

test('orphan sweeper: removes only unreferenced uploads older than 24h, stale .part files and expired sessions', async () => {
  await withServer(async (t) => {
    const client = await loginAs(t);
    const old = new Date(Date.now() - 25 * 3600 * 1000).toISOString();
    const recent = new Date(Date.now() - 2 * 3600 * 1000).toISOString();

    const oldUnrefImg = await uploadFile(t, client, 'image', { data: PNG_1X1, name: 'old-free.png', type: 'image/png' });
    const oldUnrefPkg = await uploadFile(t, client, 'package', { data: 'old-pkg', name: 'old.zip' });
    const oldRefIcon = await uploadFile(t, client, 'image', { data: PNG_1X1, name: 'old-icon.png', type: 'image/png' });
    const oldRefShot = await uploadFile(t, client, 'image', { data: PNG_1X1, name: 'old-shot.png', type: 'image/png' });
    const oldRefAsset = await uploadFile(t, client, 'package', { data: 'old-asset', name: 'old-asset.zip' });
    const youngUnref = await uploadFile(t, client, 'package', { data: 'young', name: 'young.zip' });

    // References: icon + screenshot on one app, asset in a release on another.
    const app = await createApp(t, client, {
      slug: 'sweep-app',
      status: 'published',
      icon: `/api/media/${oldRefIcon.id}`,
      screenshots: [`/api/media/${oldRefShot.id}`],
    });
    const rel = await adminRequest(t, client, 'POST', `/api/admin/apps/${app.id}/releases`, {
      body: releasePayload({ version: '1.0.0', assets: [{ platform: 'windows', label: 'Win', sourceType: 'file', uploadId: oldRefAsset.id }] }),
    });
    assert.equal(rel.status, 201);

    const setCreated = t.db.prepare('UPDATE uploads SET created_at = ? WHERE id = ?');
    for (const id of [oldUnrefImg.id, oldUnrefPkg.id, oldRefIcon.id, oldRefShot.id, oldRefAsset.id]) setCreated.run(old, id);
    setCreated.run(recent, youngUnref.id);

    // Scratch files: one stale (>24h), one fresh (in-flight upload) — only the stale one may go.
    const stalePart = path.join(t.config.uploadsDir, '00000000-0000-4000-8000-0000000000aa.part');
    const freshPart = path.join(t.config.uploadsDir, '00000000-0000-4000-8000-0000000000bb.part');
    writeFileSync(stalePart, 'partial-old');
    writeFileSync(freshPart, 'partial-new');
    const past = new Date(Date.now() - 25 * 3600 * 1000);
    utimesSync(stalePart, past, past);

    // Expired session for the sweep to clean.
    const expired = await loginAs(t);
    t.db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = (SELECT token_hash FROM sessions ORDER BY created_at DESC LIMIT 1)').run(new Date(Date.now() - 1000).toISOString());
    assert.ok(expired.cookie);

    const before = Date.now();
    const result = await sweepOrphans(t.db, t.config, new Date(), () => {});
    assert.deepEqual(
      { uploadsDeleted: result.uploadsDeleted, tempFilesDeleted: result.tempFilesDeleted, sessionsDeleted: result.sessionsDeleted },
      { uploadsDeleted: 2, tempFilesDeleted: 1, sessionsDeleted: 1 },
    );
    assert.equal(result.bytesFreed, PNG_1X1.length + Buffer.byteLength('old-pkg'));
    assert.ok(Date.now() - before < 5000);

    // Unreferenced + old → gone (rows + files + media).
    for (const upload of [oldUnrefImg, oldUnrefPkg]) {
      assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads WHERE id = ?').get(upload.id) as { c: number }).c, 0, upload.id);
    }
    assert.equal((await request(t, 'GET', `/api/media/${oldUnrefImg.id}`)).status, 404);
    assert.ok(!existsSync(path.join(t.config.uploadsDir, `${oldUnrefImg.id}.png`)));
    assert.ok(!existsSync(path.join(t.config.uploadsDir, `${oldUnrefPkg.id}`)));
    // Old but referenced → kept (icon, screenshot, asset).
    for (const upload of [oldRefIcon, oldRefShot, oldRefAsset]) {
      assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads WHERE id = ?').get(upload.id) as { c: number }).c, 1, upload.id);
    }
    assert.equal((await request(t, 'GET', `/api/media/${oldRefIcon.id}`)).status, 200);
    assert.equal((await request(t, 'GET', `/api/media/${oldRefShot.id}`)).status, 200);
    assert.equal((await request(t, 'GET', `/api/download/${rel.json.release.assets[0].id}`)).status, 200);
    // Young unreferenced → kept.
    assert.equal((t.db.prepare('SELECT COUNT(*) AS c FROM uploads WHERE id = ?').get(youngUnref.id) as { c: number }).c, 1);
    // Scratch files.
    assert.ok(!existsSync(stalePart));
    assert.ok(existsSync(freshPart), 'fresh .part file may be an in-flight upload and must be kept');
    // Expired session gone, current session still valid.
    assert.equal((await request(t, 'GET', '/api/admin/session', { cookie: client.cookie })).json.authenticated, true);

    // Second sweep is a no-op.
    const again = await sweepOrphans(t.db, t.config, new Date(), () => {});
    assert.deepEqual(
      { uploadsDeleted: again.uploadsDeleted, tempFilesDeleted: again.tempFilesDeleted, sessionsDeleted: again.sessionsDeleted },
      { uploadsDeleted: 0, tempFilesDeleted: 0, sessionsDeleted: 0 },
    );
  });
});

test('startup sweep runs at boot and removes stale orphans (no demo data needed)', async () => {
  const first = await startTestServer();
  try {
    const client = await loginAs(first);
    const orphan = await uploadFile(first, client, 'package', { data: 'orphan', name: 'orphan.zip' });
    first.db.prepare('UPDATE uploads SET created_at = ? WHERE id = ?').run(new Date(Date.now() - 48 * 3600 * 1000).toISOString(), orphan.id);
    await first.server.close();

    // Boot again on the same DATA_DIR: startup sweep should remove the orphan before serving.
    const { createSoftDockServer } = await import('../src/server.js');
    const { loadConfig } = await import('../src/config.js');
    const logs: string[] = [];
    const config = loadConfig({
      NODE_ENV: 'test',
      DATA_DIR: first.dataDir,
      PORT: '0',
      HOST: '127.0.0.1',
      ADMIN_INITIAL_PASSWORD: 'irrelevant-existing-admin',
      COOKIE_SECURE: 'false',
    });
    const second = await createSoftDockServer(config, { log: (line) => logs.push(line), errorLog: (line) => logs.push(line), sweeper: false });
    try {
      assert.equal((second.db.prepare('SELECT COUNT(*) AS c FROM uploads WHERE id = ?').get(orphan.id) as { c: number }).c, 0);
      assert.ok(logs.some((line) => line.includes('startup sweep')), `expected startup sweep log, got: ${logs.join(' | ')}`);
      assert.ok(!existsSync(path.join(config.uploadsDir, `${orphan.id}.zip`)));
    } finally {
      await second.close();
    }
  } finally {
    const { rmSync } = await import('node:fs');
    try {
      rmSync(first.dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {
      /* best effort */
    }
  }
});
