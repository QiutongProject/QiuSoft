/**
 * Legacy-schema migration tests: a production database created before OSS
 * support (assets CHECK source_type IN ('file','external'), no oss columns,
 * no oss_uploads table) must be migrated in place on boot with every row,
 * index, counter and download event preserved, and must accept OSS assets.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { loadConfig } from '../src/config.js';
import { SCHEMA_VERSION, migrateAssetsTable, openDatabase } from '../src/db.js';
import { createSoftDockServer, type SoftDockServer } from '../src/server.js';
import { FakeOss } from './fake-oss.js';
import { TEST_OSS_ENV, adminRequest, loginAs, request, type TestServer } from './helpers.js';
import { createReadyOssUpload, ossAssetInput, ossReleasePayload } from './oss-flow.js';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const sha256 = (data: Buffer | string) => createHash('sha256').update(data).digest('hex');

/** The complete pre-OSS schema (v1): assets has the old CHECK and no oss_* columns; no oss_uploads table. */
const LEGACY_SCHEMA = `
CREATE TABLE admins (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX idx_sessions_admin ON sessions(admin_id);
CREATE INDEX idx_sessions_expires ON sessions(expires_at);
CREATE TABLE settings ("key" TEXT PRIMARY KEY, "value" TEXT NOT NULL);
CREATE TABLE apps (
  id TEXT PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  tagline TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL,
  tags TEXT NOT NULL DEFAULT '[]',
  icon TEXT,
  developer TEXT NOT NULL DEFAULT '',
  website TEXT,
  license TEXT,
  highlights TEXT NOT NULL DEFAULT '[]',
  screenshots TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  featured INTEGER NOT NULL DEFAULT 0 CHECK (featured IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE releases (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  version TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'stable' CHECK (channel IN ('stable', 'beta')),
  title TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  released_at TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (app_id, version)
);
CREATE INDEX idx_releases_app ON releases(app_id);
CREATE TABLE uploads (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'package')),
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_uploads_created ON uploads(created_at);
CREATE TABLE assets (
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  arch TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('file', 'external')),
  upload_id TEXT REFERENCES uploads(id) ON DELETE RESTRICT,
  file_name TEXT,
  url TEXT,
  size INTEGER,
  sha256 TEXT,
  downloads INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);
CREATE INDEX idx_assets_release ON assets(release_id);
CREATE INDEX idx_assets_upload ON assets(upload_id);
CREATE TABLE download_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  day TEXT NOT NULL
);
CREATE INDEX idx_download_events_asset ON download_events(asset_id);
CREATE INDEX idx_download_events_day ON download_events(day);
CREATE INDEX idx_download_events_created ON download_events(created_at);
`;

const APP_ID = '11111111-1111-4111-8111-111111111111';
const RELEASE_ID = '22222222-2222-4222-8222-222222222222';
const UPLOAD_ID = '33333333-3333-4333-8333-333333333333';
const FILE_ASSET_ID = '44444444-4444-4444-8444-444444444444';
const EXT_ASSET_ID = '55555555-5555-4555-8555-555555555555';

const FILE_BYTES = Buffer.from('Legacy-Setup-1.2.3 installer payload — 旧版本安装包');
const FILE_SHA = sha256(FILE_BYTES);
const APP_CREATED = '2026-01-01T08:00:00.000Z';
const APP_UPDATED = '2026-01-15T09:30:00.000Z';
const RELEASE_CREATED = '2026-01-15T09:00:00.000Z';
const FILE_ASSET_CREATED = '2026-01-15T09:00:01.000Z';
const EXT_ASSET_CREATED = '2026-01-15T09:00:02.000Z';
const UPLOAD_CREATED = '2026-01-15T08:59:00.000Z';
const EVENT_ROWS: Array<{ assetId: string; createdAt: string; day: string }> = [
  { assetId: FILE_ASSET_ID, createdAt: '2026-01-15T10:00:00.000Z', day: '2026-01-15' },
  { assetId: FILE_ASSET_ID, createdAt: '2026-01-16T11:00:00.000Z', day: '2026-01-16' },
  { assetId: FILE_ASSET_ID, createdAt: '2026-01-18T12:00:00.000Z', day: '2026-01-18' },
  { assetId: EXT_ASSET_ID, createdAt: '2026-01-17T13:00:00.000Z', day: '2026-01-17' },
];

/** Build a realistic pre-OSS database (with file upload on disk + download events) in `dataDir`. */
function createLegacyDatabase(dataDir: string): { dbPath: string; uploadsDir: string } {
  const uploadsDir = path.join(dataDir, 'uploads');
  mkdirSync(uploadsDir, { recursive: true });
  const dbPath = path.join(dataDir, 'softdock.db');
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec(LEGACY_SCHEMA);
  db.prepare(
    `INSERT INTO apps (id, slug, name, tagline, description, category, tags, icon, developer, website, license, highlights, screenshots, status, featured, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, 'published', 1, ?, ?)`,
  ).run(
    APP_ID,
    'legacy-app',
    '旧版应用 Legacy',
    '迁移前就存在的老应用',
    '## 旧版介绍\n\n这是迁移前写入的介绍。',
    '效率工具',
    JSON.stringify(['旧标签', 'legacy']),
    'Legacy Dev',
    'https://example.com/legacy',
    'MIT',
    JSON.stringify(['旧亮点一', '旧亮点二']),
    JSON.stringify(['/api/media/66666666-6666-4666-8666-666666666666']),
    APP_CREATED,
    APP_UPDATED,
  );
  db.prepare(
    `INSERT INTO releases (id, app_id, version, channel, title, notes, released_at, created_at, updated_at)
     VALUES (?, ?, ?, 'stable', ?, ?, '2026-01-15', ?, ?)`,
  ).run(RELEASE_ID, APP_ID, '1.2.3', '旧版标题', '## 旧版更新日志\n\n- 迁移前的内容', RELEASE_CREATED, RELEASE_CREATED);
  db.prepare(
    `INSERT INTO uploads (id, kind, original_name, mime, size, sha256, stored_name, created_at)
     VALUES (?, 'package', ?, 'application/octet-stream', ?, ?, ?, ?)`,
  ).run(UPLOAD_ID, 'Legacy-Setup.exe', FILE_BYTES.length, FILE_SHA, `${UPLOAD_ID}.exe`, UPLOAD_CREATED);
  writeFileSync(path.join(uploadsDir, `${UPLOAD_ID}.exe`), FILE_BYTES);
  db.prepare(
    `INSERT INTO assets (id, release_id, platform, arch, label, source_type, upload_id, file_name, url, size, sha256, downloads, sort_order, created_at)
     VALUES (?, ?, 'windows', 'x64', ?, 'file', ?, ?, NULL, ?, ?, 3, 0, ?)`,
  ).run(FILE_ASSET_ID, RELEASE_ID, 'Windows 安装包（旧）', UPLOAD_ID, 'Legacy-Setup.exe', FILE_BYTES.length, FILE_SHA, FILE_ASSET_CREATED);
  db.prepare(
    `INSERT INTO assets (id, release_id, platform, arch, label, source_type, upload_id, file_name, url, size, sha256, downloads, sort_order, created_at)
     VALUES (?, ?, 'linux', 'x64', ?, 'external', NULL, NULL, ?, NULL, NULL, 1, 1, ?)`,
  ).run(EXT_ASSET_ID, RELEASE_ID, 'Linux 外链（旧）', 'https://example.com/legacy-linux.tar.gz', EXT_ASSET_CREATED);
  const insertEvent = db.prepare('INSERT INTO download_events (asset_id, created_at, day) VALUES (?, ?, ?)');
  for (const event of EVENT_ROWS) insertEvent.run(event.assetId, event.createdAt, event.day);
  db.close();
  return { dbPath, uploadsDir };
}

function asServer(base: TestServer, second: SoftDockServer): TestServer {
  return { ...base, url: second.url, db: second.db, server: second };
}

test('legacy DB (old assets CHECK, no oss tables) migrates on boot: rows, rowid order, counters, events and indexes preserved; OSS assets work afterwards', async () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'softdock-oss-migrate-'));
  const fake = new FakeOss();
  let base: TestServer | null = null;
  try {
    const { dbPath, uploadsDir } = createLegacyDatabase(dataDir);
    // Sanity: the legacy DB really has the old shape before boot.
    {
      const raw = new DatabaseSync(dbPath);
      const sql = (raw.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='assets'").get() as { sql: string }).sql;
      assert.ok(!sql.includes('oss_key'), 'legacy assets table has no oss_key');
      assert.ok(/source_type IN \('file', 'external'\)/.test(sql), 'legacy CHECK constraint present');
      assert.equal((raw.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name='oss_uploads'").get() as { c: number }).c, 0);
      assert.equal((raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, 0);
      raw.close();
    }

    const logs: string[] = [];
    const config = loadConfig({
      ...TEST_OSS_ENV,
      NODE_ENV: 'test',
      DATA_DIR: dataDir,
      PORT: '0',
      HOST: '127.0.0.1',
      ADMIN_INITIAL_PASSWORD: 'migrated-admin-pass-1',
      COOKIE_SECURE: 'false',
    });
    const server = await createSoftDockServer(config, {
      log: (line) => logs.push(line),
      errorLog: (line) => logs.push(line),
      sweeper: false,
      ossTransport: fake,
    });
    base = asServer({ url: server.url, config, db: server.db, server, dataDir, logs, close: server.close }, server);
    const t = base;
    const db = t.db;

    /* ---------------- Schema ---------------- */
    const tableSql = (db.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='assets'").get() as { sql: string }).sql;
    assert.match(tableSql, /oss_key/, 'assets table gained oss_key');
    assert.match(tableSql, /oss_upload_id/, 'assets table gained oss_upload_id');
    assert.match(tableSql, /source_type IN \('file', 'external', 'oss'\)/, 'CHECK constraint now allows oss');
    assert.match(tableSql, /REFERENCES oss_uploads\(id\) ON DELETE RESTRICT/, 'oss_upload_id FK present');
    assert.match(tableSql, /upload_id TEXT REFERENCES uploads\(id\) ON DELETE RESTRICT/, 'upload_id FK preserved');
    assert.match(tableSql, /release_id TEXT NOT NULL REFERENCES releases\(id\) ON DELETE CASCADE/, 'release FK preserved');
    const cols = (db.prepare("PRAGMA table_info('assets')").all() as Array<{ name: string }>).map((c) => c.name);
    for (const expected of ['id', 'release_id', 'platform', 'arch', 'label', 'source_type', 'upload_id', 'oss_key', 'oss_upload_id', 'file_name', 'url', 'size', 'sha256', 'downloads', 'sort_order', 'created_at']) {
      assert.ok(cols.includes(expected), `assets.${expected} exists`);
    }
    // No leftover temporary table.
    assert.equal((db.prepare("SELECT COUNT(*) AS c FROM sqlite_master WHERE type='table' AND name='assets__migrating'").get() as { c: number }).c, 0);
    // oss_uploads table exists with the documented columns.
    const ossCols = (db.prepare("PRAGMA table_info('oss_uploads')").all() as Array<{ name: string }>).map((c) => c.name);
    assert.deepEqual(ossCols.sort(), ['app_id', 'completed_at', 'created_at', 'id', 'object_key', 'original_name', 'sha256', 'size', 'status']);
    // PRAGMAs: foreign keys back ON, integrity + FK checks clean, version bumped.
    assert.equal((db.prepare('PRAGMA foreign_keys').get() as { foreign_keys: number }).foreign_keys, 1);
    assert.equal((db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
    assert.equal((db.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check, 'ok');
    // Indexes: old ones recreated on the rebuilt table + new OSS indexes.
    const indexNames = new Set((db.prepare("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='assets'").all() as Array<{ name: string }>).map((i) => i.name));
    for (const index of ['idx_assets_release', 'idx_assets_upload', 'idx_assets_oss_upload', 'idx_assets_oss_key']) {
      assert.ok(indexNames.has(index), `index ${index} exists`);
    }
    // Migration is idempotent: calling it again on the migrated DB is a no-op.
    assert.equal(migrateAssetsTable(db), false);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM assets').get() as { c: number }).c, 2);

    /* ---------------- Data preserved ---------------- */
    const appRow = db.prepare('SELECT * FROM apps WHERE id = ?').get(APP_ID) as Record<string, unknown>;
    assert.equal(appRow.slug, 'legacy-app');
    assert.equal(appRow.name, '旧版应用 Legacy');
    assert.equal(appRow.tagline, '迁移前就存在的老应用');
    assert.equal(appRow.description, '## 旧版介绍\n\n这是迁移前写入的介绍。');
    assert.equal(appRow.category, '效率工具');
    assert.equal(appRow.tags, JSON.stringify(['旧标签', 'legacy']));
    assert.equal(appRow.developer, 'Legacy Dev');
    assert.equal(appRow.website, 'https://example.com/legacy');
    assert.equal(appRow.license, 'MIT');
    assert.equal(appRow.highlights, JSON.stringify(['旧亮点一', '旧亮点二']));
    assert.equal(appRow.featured, 1);
    assert.equal(appRow.status, 'published');
    assert.equal(appRow.created_at, APP_CREATED);
    assert.equal(appRow.updated_at, APP_UPDATED);

    const relRow = db.prepare('SELECT * FROM releases WHERE id = ?').get(RELEASE_ID) as Record<string, unknown>;
    assert.equal(relRow.app_id, APP_ID);
    assert.equal(relRow.version, '1.2.3');
    assert.equal(relRow.title, '旧版标题');
    assert.equal(relRow.notes, '## 旧版更新日志\n\n- 迁移前的内容');
    assert.equal(relRow.released_at, '2026-01-15');
    assert.equal(relRow.created_at, RELEASE_CREATED);

    const uploadRow = db.prepare('SELECT * FROM uploads WHERE id = ?').get(UPLOAD_ID) as Record<string, unknown>;
    assert.equal(uploadRow.original_name, 'Legacy-Setup.exe');
    assert.equal(uploadRow.size, FILE_BYTES.length);
    assert.equal(uploadRow.sha256, FILE_SHA);

    // Asset rows: every old column preserved, new columns NULL, rowid order preserved.
    const assetRows = db.prepare('SELECT rowid AS rid, * FROM assets ORDER BY rowid').all() as Array<Record<string, any>>;
    assert.equal(assetRows.length, 2);
    assert.deepEqual(assetRows.map((r) => r.id), [FILE_ASSET_ID, EXT_ASSET_ID], 'rowid order preserved (file asset first)');
    assert.deepEqual(assetRows.map((r) => r.sort_order), [0, 1]);
    const [fileRow, extRow] = assetRows;
    assert.equal(fileRow!.release_id, RELEASE_ID);
    assert.equal(fileRow!.platform, 'windows');
    assert.equal(fileRow!.arch, 'x64');
    assert.equal(fileRow!.label, 'Windows 安装包（旧）');
    assert.equal(fileRow!.source_type, 'file');
    assert.equal(fileRow!.upload_id, UPLOAD_ID);
    assert.equal(fileRow!.file_name, 'Legacy-Setup.exe');
    assert.equal(fileRow!.url, null);
    assert.equal(fileRow!.size, FILE_BYTES.length);
    assert.equal(fileRow!.sha256, FILE_SHA);
    assert.equal(fileRow!.downloads, 3);
    assert.equal(fileRow!.created_at, FILE_ASSET_CREATED);
    assert.equal(fileRow!.oss_key, null);
    assert.equal(fileRow!.oss_upload_id, null);
    assert.equal(extRow!.label, 'Linux 外链（旧）');
    assert.equal(extRow!.source_type, 'external');
    assert.equal(extRow!.upload_id, null);
    assert.equal(extRow!.url, 'https://example.com/legacy-linux.tar.gz');
    assert.equal(extRow!.file_name, null);
    assert.equal(extRow!.size, null);
    assert.equal(extRow!.sha256, null);
    assert.equal(extRow!.downloads, 1);
    assert.equal(extRow!.created_at, EXT_ASSET_CREATED);
    assert.equal(extRow!.oss_key, null);
    assert.equal(extRow!.oss_upload_id, null);

    // Download events survived the table rebuild (FK cascade must not have fired) — ids and payloads intact.
    const events = db.prepare('SELECT id, asset_id, created_at, day FROM download_events ORDER BY id').all() as Array<Record<string, any>>;
    assert.equal(events.length, 4);
    assert.deepEqual(events.map((e) => e.id), [1, 2, 3, 4]);
    assert.deepEqual(events.map((e) => e.asset_id), EVENT_ROWS.map((e) => e.assetId));
    assert.deepEqual(events.map((e) => e.created_at), EVENT_ROWS.map((e) => e.createdAt));
    assert.deepEqual(events.map((e) => e.day), EVENT_ROWS.map((e) => e.day));
    // AUTOINCREMENT sequence intact.
    assert.equal((db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'download_events'").get() as { seq: number }).seq, 4);

    /* ---------------- HTTP API on the migrated DB ---------------- */
    const client = await loginAs(t, 'admin', 'migrated-admin-pass-1');
    const session = await request(t, 'GET', '/api/admin/session', { cookie: client.cookie });
    assert.deepEqual(session.json.oss, { enabled: true, apkEnabled: false });
    const adminApp = (await adminRequest(t, client, 'GET', `/api/admin/apps/${APP_ID}`)).json.app;
    assert.equal(adminApp.name, '旧版应用 Legacy');
    assert.equal(adminApp.featured, true);
    assert.equal(adminApp.status, 'published');
    assert.equal(adminApp.releaseCount, 1);
    assert.equal(adminApp.downloads, 4);
    assert.deepEqual(adminApp.platforms, ['windows', 'linux']);
    assert.deepEqual(adminApp.latestRelease, { id: RELEASE_ID, version: '1.2.3', channel: 'stable', releasedAt: '2026-01-15' });
    assert.deepEqual(adminApp.tags, ['旧标签', 'legacy']);
    assert.deepEqual(adminApp.highlights, ['旧亮点一', '旧亮点二']);
    assert.equal(adminApp.releases[0].assets.length, 2);
    assert.equal(adminApp.releases[0].assets[0].id, FILE_ASSET_ID);
    assert.equal(adminApp.releases[0].assets[0].downloads, 3);
    assert.equal(adminApp.releases[0].assets[1].id, EXT_ASSET_ID);
    assert.equal(adminApp.releases[0].assets[1].downloads, 1);
    assert.deepEqual(Object.keys(adminApp.releases[0].assets[0]).sort(), ['arch', 'createdAt', 'downloads', 'fileName', 'id', 'label', 'platform', 'releaseId', 'sha256', 'size', 'sortOrder', 'sourceType', 'url']);
    const publicApp = await request(t, 'GET', '/api/apps/legacy-app');
    assert.equal(publicApp.status, 200);
    assert.equal(publicApp.json.app.downloads, 4);

    // Existing local file asset still streams, counts, and appends a new event with id > 4.
    const dlFile = await request(t, 'GET', `/api/download/${FILE_ASSET_ID}`);
    assert.equal(dlFile.status, 200);
    assert.deepEqual(dlFile.buffer, FILE_BYTES);
    assert.match(dlFile.headers.get('content-disposition') ?? '', /^attachment; filename="Legacy-Setup\.exe"; filename\*=UTF-8''Legacy-Setup\.exe$/);
    assert.equal((db.prepare('SELECT downloads FROM assets WHERE id = ?').get(FILE_ASSET_ID) as { downloads: number }).downloads, 4);
    const newEvent = db.prepare('SELECT id, asset_id FROM download_events ORDER BY id DESC LIMIT 1').get() as { id: number; asset_id: string };
    assert.equal(newEvent.asset_id, FILE_ASSET_ID);
    assert.ok(newEvent.id > 4, `new event id ${newEvent.id} continues the autoincrement sequence`);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 5);
    // Existing external asset still redirects.
    const dlExt = await request(t, 'GET', `/api/download/${EXT_ASSET_ID}`);
    assert.equal(dlExt.status, 302);
    assert.equal(dlExt.headers.get('location'), 'https://example.com/legacy-linux.tar.gz');

    // Old release is still editable by id (PUT keeps the legacy file asset without re-sending uploadId).
    const putOld = await adminRequest(t, client, 'PUT', `/api/admin/releases/${RELEASE_ID}`, {
      body: {
        version: '1.2.3',
        releasedAt: '2026-01-15',
        title: '旧版标题（更新）',
        assets: [
          { id: FILE_ASSET_ID, platform: 'windows', arch: 'x64', label: 'Windows 安装包（迁移后改名）', sourceType: 'file' },
          { id: EXT_ASSET_ID, platform: 'linux', arch: 'x64', label: 'Linux 外链（旧）', sourceType: 'external', url: 'https://example.com/legacy-linux.tar.gz' },
        ],
      },
    });
    assert.equal(putOld.status, 200, putOld.text);
    assert.equal(putOld.json.release.assets[0].id, FILE_ASSET_ID);
    assert.equal(putOld.json.release.assets[0].fileName, 'Legacy-Setup.exe');
    assert.equal(putOld.json.release.assets[0].downloads, 4, 'downloads preserved by PUT');
    assert.equal(putOld.json.release.assets[0].label, 'Windows 安装包（迁移后改名）');

    // New OSS upload → release with an OSS asset works on the migrated DB (CHECK allows 'oss', FK to oss_uploads works).
    const ossData = Buffer.from('OSS package on a migrated database — 迁移后的 OSS 安装包');
    const ready = await createReadyOssUpload(t, client, fake, { appId: APP_ID, fileName: 'Legacy-OSS-2.0.0.zip', data: ossData });
    const ossRel = await adminRequest(t, client, 'POST', `/api/admin/apps/${APP_ID}/releases`, {
      body: ossReleasePayload(ready.uploadId, { version: '2.0.0', releasedAt: '2026-06-01', assets: [ossAssetInput(ready.uploadId, { label: 'OSS 安装包', platform: 'windows', arch: 'x64' })] }),
    });
    assert.equal(ossRel.status, 201, ossRel.text);
    const ossAsset = ossRel.json.release.assets[0];
    assert.equal(ossAsset.sourceType, 'oss');
    assert.equal(ossAsset.fileName, 'Legacy-OSS-2.0.0.zip');
    assert.equal(ossAsset.size, ossData.length);
    assert.equal(ossAsset.sha256, ready.sha256);
    assert.equal(ossAsset.url, null);
    assert.equal(ossAsset.downloads, 0);
    const ossRow = db.prepare('SELECT * FROM assets WHERE id = ?').get(ossAsset.id) as Record<string, unknown>;
    assert.equal(ossRow.source_type, 'oss');
    assert.equal(ossRow.oss_key, ready.objectKey);
    assert.equal(ossRow.oss_upload_id, ready.uploadId);
    assert.equal(ossRow.upload_id, null);
    assert.equal((db.prepare('PRAGMA foreign_key_check').all() as unknown[]).length, 0);
    // Public detail now lists 2.0.0 first; latestRelease is OSS version; platforms still canonical.
    const publicAfter = (await request(t, 'GET', '/api/apps/legacy-app')).json.app;
    assert.deepEqual(publicAfter.releases.map((r: any) => r.version), ['2.0.0', '1.2.3']);
    assert.equal(publicAfter.latestRelease.version, '2.0.0');
    assert.equal(publicAfter.downloads, 6, 'legacy 4 + real file GET 1 + external redirect 1; the new OSS release adds 0');
    assert.ok(!JSON.stringify(publicAfter).includes(ready.objectKey), 'object key not exposed');
    // OSS download works on the migrated DB.
    const dlOss = await request(t, 'GET', `/api/download/${ossAsset.id}`);
    assert.equal(dlOss.status, 302);
    assert.ok((dlOss.headers.get('location') ?? '').startsWith(`${fake.baseUrl}/${ready.objectKey}?`));
    assert.equal((db.prepare('SELECT downloads FROM assets WHERE id = ?').get(ossAsset.id) as { downloads: number }).downloads, 1);
    // Delete the OSS release → object + row cleaned, old release/assets/events untouched.
    const delOss = await adminRequest(t, client, 'DELETE', `/api/admin/releases/${ossRel.json.release.id}`);
    assert.equal(delOss.status, 200);
    assert.ok(!fake.objects.has(ready.objectKey));
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM oss_uploads WHERE id = ?').get(ready.uploadId) as { c: number }).c, 0);
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM assets WHERE release_id = ?').get(RELEASE_ID) as { c: number }).c, 2);
    // 4 legacy + 1 file GET + 1 external GET + 1 OSS GET − 1 OSS event deleted with its asset = 6.
    assert.equal((db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as { c: number }).c, 6);
    assert.ok(existsSync(path.join(uploadsDir, `${UPLOAD_ID}.exe`)), 'legacy upload file untouched');

    /* ---------------- Reboot: idempotent ---------------- */
    await server.close();
    base = null;
    const logs2: string[] = [];
    const second = await createSoftDockServer(config, {
      log: (line) => logs2.push(line),
      errorLog: (line) => logs2.push(line),
      sweeper: false,
      ossTransport: fake,
    });
    try {
      const count = (table: string) => (second.db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as { c: number }).c;
      assert.equal(count('apps'), 1);
      assert.equal(count('releases'), 1);
      assert.equal(count('assets'), 2);
      assert.equal(count('uploads'), 1);
      assert.equal(count('download_events'), 6);
      assert.equal(count('oss_uploads'), 0);
      assert.equal((second.db.prepare('SELECT downloads FROM assets WHERE id = ?').get(FILE_ASSET_ID) as { downloads: number }).downloads, 4);
      assert.equal(migrateAssetsTable(second.db), false);
      assert.equal((second.db.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
      assert.equal(second.config.ossEnabled, true);
      // No second migration log / error.
      assert.ok(!logs2.some((line) => /migration|failed/i.test(line) && !line.includes('OSS')), logs2.join(' | '));
    } finally {
      await second.close();
    }
  } finally {
    if (base) {
      try {
        await base.close();
      } catch {
        /* ignore */
      }
    }
    try {
      rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    } catch {
      /* best effort */
    }
  }
});

test('migrateAssetsTable: direct call rebuilds a legacy table idempotently and preserves zero-row tables; fresh DBs are untouched', () => {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'softdock-oss-migrate-direct-'));
  try {
    // --- Legacy DB with zero assets: migration still rebuilds the table and is idempotent ---
    const legacy = createLegacyDatabase(dataDir);
    const raw = new DatabaseSync(legacy.dbPath);
    try {
      raw.exec('DELETE FROM download_events; DELETE FROM assets;');
      // In a real boot `openDatabase` creates the new tables (including oss_uploads) before rebuilding assets.
      raw.exec(`CREATE TABLE oss_uploads (
        id TEXT PRIMARY KEY, app_id TEXT NOT NULL, object_key TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL,
        size INTEGER NOT NULL, sha256 TEXT, status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready')),
        created_at TEXT NOT NULL, completed_at TEXT
      );`);
      assert.equal(migrateAssetsTable(raw), true, 'legacy table rebuilt');
      assert.equal(migrateAssetsTable(raw), false, 'second call is a no-op');
      const sql = (raw.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='assets'").get() as { sql: string }).sql;
      assert.match(sql, /'oss'/);
      // The rebuilt table accepts an OSS row shape (no CHECK violation) and the FK target table exists.
      raw.exec("INSERT INTO apps (id, slug, name, tagline, category, created_at, updated_at) VALUES ('a1', 'a1', 'A1', 't', 'c', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');");
      raw.exec("INSERT INTO oss_uploads (id, app_id, object_key, original_name, size, sha256, status, created_at, completed_at) VALUES ('o1', 'a1', 'releases/a1/o1.zip', 'o1.zip', 10, NULL, 'pending', '2026-01-01T00:00:00.000Z', NULL);");
      raw.exec("INSERT INTO releases (id, app_id, version, released_at, created_at, updated_at) VALUES ('r1', 'a1', '1.0.0', '2026-01-01', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');");
      raw.exec("INSERT INTO assets (id, release_id, platform, label, source_type, oss_key, oss_upload_id, file_name, size, sha256, downloads, sort_order, created_at) VALUES ('as1', 'r1', 'windows', 'x', 'oss', 'releases/a1/o1.zip', 'o1', 'o1.zip', 10, NULL, 0, 0, '2026-01-01T00:00:00.000Z');");
      // The CHECK still rejects unknown source types.
      assert.throws(() => {
        raw.exec("INSERT INTO assets (id, release_id, platform, label, source_type, created_at) VALUES ('as2', 'r1', 'windows', 'x', 's3', '2026-01-01T00:00:00.000Z');");
      }, /CHECK constraint failed/);
      // A referenced oss_upload row cannot be deleted (ON DELETE RESTRICT).
      assert.throws(() => {
        raw.exec("DELETE FROM oss_uploads WHERE id = 'o1';");
      }, /FOREIGN KEY constraint failed/);
      assert.deepEqual(raw.prepare('PRAGMA foreign_key_check').all(), []);
    } finally {
      raw.close();
    }

    // --- Fresh DB: openDatabase creates the current schema directly; migrateAssetsTable is a no-op ---
    const freshDir = mkdtempSync(path.join(os.tmpdir(), 'softdock-oss-fresh-'));
    try {
      const config = loadConfig({ DATA_DIR: freshDir });
      const fresh = openDatabase(config);
      try {
        assert.equal(migrateAssetsTable(fresh), false);
        const sql = (fresh.prepare("SELECT sql FROM sqlite_master WHERE type='table' AND name='assets'").get() as { sql: string }).sql;
        assert.match(sql, /'oss'/);
        assert.equal((fresh.prepare('PRAGMA user_version').get() as { user_version: number }).user_version, SCHEMA_VERSION);
        // Legacy file asset UUIDs are valid UUID v4s (kept for documentation/assertion hygiene).
        for (const id of [APP_ID, RELEASE_ID, UPLOAD_ID, FILE_ASSET_ID, EXT_ASSET_ID]) assert.match(id, UUID_V4);
      } finally {
        fresh.close();
      }
    } finally {
      rmSync(freshDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
    }
  } finally {
    rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
  }
});
