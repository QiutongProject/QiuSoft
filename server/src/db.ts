/**
 * SQLite bootstrap (node:sqlite DatabaseSync). WAL + foreign keys + busy timeout,
 * idempotent schema creation and a safe in-place migration for legacy `assets`
 * tables (pre-OSS CHECK constraint) that preserves every row, index and child
 * `download_events` row.
 */
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import type { Config } from './config.js';
import type { AppStatus, Channel, Platform, UploadKind } from './types.js';

/* ------------------------------------------------------------------ */
/* Row shapes (snake_case, as stored)                                  */
/* ------------------------------------------------------------------ */

export interface AdminRow {
  id: string;
  username: string;
  password_hash: string;
  created_at: string;
  updated_at: string;
}

export interface SessionRow {
  id: string;
  admin_id: string;
  token_hash: string;
  csrf_token: string;
  created_at: string;
  expires_at: string;
}

export interface AppRow {
  id: string;
  slug: string;
  name: string;
  tagline: string;
  description: string;
  category: string;
  tags: string;
  icon: string | null;
  developer: string;
  website: string | null;
  license: string | null;
  highlights: string;
  screenshots: string;
  status: AppStatus;
  featured: number;
  created_at: string;
  updated_at: string;
  seq?: number;
}

export interface ReleaseRow {
  id: string;
  app_id: string;
  version: string;
  channel: Channel;
  title: string;
  notes: string;
  released_at: string;
  created_at: string;
  updated_at: string;
  seq?: number;
}

export type AssetSourceType = 'file' | 'external' | 'oss';

export interface AssetRow {
  id: string;
  release_id: string;
  platform: Platform;
  arch: string;
  label: string;
  source_type: AssetSourceType;
  upload_id: string | null;
  oss_key: string | null;
  oss_upload_id: string | null;
  file_name: string | null;
  url: string | null;
  size: number | null;
  sha256: string | null;
  downloads: number;
  sort_order: number;
  created_at: string;
  seq?: number;
}

export interface UploadRow {
  id: string;
  kind: UploadKind;
  original_name: string;
  mime: string;
  size: number;
  sha256: string;
  stored_name: string;
  created_at: string;
}

export type OssUploadStatus = 'pending' | 'ready';

export interface OssUploadRow {
  id: string;
  app_id: string;
  object_key: string;
  original_name: string;
  size: number;
  sha256: string | null;
  status: OssUploadStatus;
  created_at: string;
  completed_at: string | null;
}

/* ------------------------------------------------------------------ */
/* Schema                                                              */
/* ------------------------------------------------------------------ */

/** Bump when the on-disk schema changes; informational (structure detection drives the migration). */
export const SCHEMA_VERSION = 2;

const ASSETS_TABLE_BODY = `
  id TEXT PRIMARY KEY,
  release_id TEXT NOT NULL REFERENCES releases(id) ON DELETE CASCADE,
  platform TEXT NOT NULL,
  arch TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL,
  source_type TEXT NOT NULL CHECK (source_type IN ('file', 'external', 'oss')),
  upload_id TEXT REFERENCES uploads(id) ON DELETE RESTRICT,
  oss_key TEXT,
  oss_upload_id TEXT REFERENCES oss_uploads(id) ON DELETE RESTRICT,
  file_name TEXT,
  url TEXT,
  size INTEGER,
  sha256 TEXT,
  downloads INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
`;

/**
 * Tables & indexes that are safe to create on both fresh and legacy databases.
 * NOTE: `assets` is created with the current (OSS-aware) definition only when it
 * does not exist yet; an existing legacy table is rebuilt by `migrateAssetsTable`.
 * Indexes touching the new `oss_*` columns are created after the migration.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  admin_id TEXT NOT NULL REFERENCES admins(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  csrf_token TEXT NOT NULL,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_admin ON sessions(admin_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions(expires_at);

CREATE TABLE IF NOT EXISTS settings (
  "key" TEXT PRIMARY KEY,
  "value" TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS apps (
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

CREATE TABLE IF NOT EXISTS releases (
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
CREATE INDEX IF NOT EXISTS idx_releases_app ON releases(app_id);

CREATE TABLE IF NOT EXISTS uploads (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('image', 'package')),
  original_name TEXT NOT NULL,
  mime TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_uploads_created ON uploads(created_at);

-- OSS upload records. app_id intentionally has no FK: deleting an app must not
-- cascade-delete these rows, so object cleanup can be retried by the sweeper
-- when an OSS delete fails. Referential integrity for in-use rows is enforced
-- from assets.oss_upload_id (ON DELETE RESTRICT).
CREATE TABLE IF NOT EXISTS oss_uploads (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL,
  object_key TEXT NOT NULL UNIQUE,
  original_name TEXT NOT NULL,
  size INTEGER NOT NULL,
  sha256 TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'ready')),
  created_at TEXT NOT NULL,
  completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_oss_uploads_app ON oss_uploads(app_id);
CREATE INDEX IF NOT EXISTS idx_oss_uploads_created ON oss_uploads(created_at);
CREATE INDEX IF NOT EXISTS idx_oss_uploads_status ON oss_uploads(status);

CREATE TABLE IF NOT EXISTS assets (${ASSETS_TABLE_BODY});

CREATE TABLE IF NOT EXISTS download_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  asset_id TEXT NOT NULL REFERENCES assets(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_download_events_asset ON download_events(asset_id);
CREATE INDEX IF NOT EXISTS idx_download_events_day ON download_events(day);
CREATE INDEX IF NOT EXISTS idx_download_events_created ON download_events(created_at);
`;

/** Indexes on `assets`, created after the legacy-table migration so the new columns exist. */
const ASSET_INDEXES = `
CREATE INDEX IF NOT EXISTS idx_assets_release ON assets(release_id);
CREATE INDEX IF NOT EXISTS idx_assets_upload ON assets(upload_id);
CREATE INDEX IF NOT EXISTS idx_assets_oss_upload ON assets(oss_upload_id);
CREATE INDEX IF NOT EXISTS idx_assets_oss_key ON assets(oss_key);
`;

/* ------------------------------------------------------------------ */
/* Legacy assets migration                                             */
/* ------------------------------------------------------------------ */

function assetsNeedsMigration(db: DatabaseSync): boolean {
  const table = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'assets'").get() as unknown as
    | { sql?: unknown }
    | undefined;
  if (!table || typeof table.sql !== 'string') return false; // fresh DB: SCHEMA just created the current table
  const columns = db.prepare("PRAGMA table_info('assets')").all() as unknown as Array<{ name?: unknown }>;
  const names = new Set(columns.map((column) => String(column.name ?? '')));
  const hasColumns = names.has('oss_key') && names.has('oss_upload_id');
  const hasOssCheck = /source_type\s+IN\s*\(\s*'file'\s*,\s*'external'\s*,\s*'oss'\s*\)/i.test(table.sql);
  return !(hasColumns && hasOssCheck);
}

/**
 * Rebuild a legacy `assets` table (CHECK source_type IN ('file','external'),
 * no oss columns) into the current definition.
 *
 * SQLite cannot alter a CHECK constraint in place, so we create a new table,
 * copy every row (preserving rowid order), drop the old table and rename.
 * `PRAGMA foreign_keys` is disabled for the duration (outside the transaction)
 * so `DROP TABLE assets` does not cascade-delete `download_events`; a
 * `PRAGMA foreign_key_check` runs before COMMIT and the whole migration rolls
 * back on any mismatch. Idempotent: a migrated database returns immediately.
 */
export function migrateAssetsTable(db: DatabaseSync): boolean {
  if (!assetsNeedsMigration(db)) return false;

  db.exec('PRAGMA foreign_keys = OFF;');
  let committed = false;
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      const countRows = (table: string): number =>
        Number((db.prepare(`SELECT COUNT(*) AS c FROM ${table}`).get() as unknown as { c?: number } | undefined)?.c ?? 0);

      const assetsBefore = countRows('assets');
      const eventsBefore = countRows('download_events');

      db.exec(`CREATE TABLE assets__migrating (${ASSETS_TABLE_BODY});`);
      db.exec(
        `INSERT INTO assets__migrating
           (id, release_id, platform, arch, label, source_type, upload_id, oss_key, oss_upload_id, file_name, url, size, sha256, downloads, sort_order, created_at)
         SELECT id, release_id, platform, arch, label, source_type, upload_id, NULL, NULL, file_name, url, size, sha256, downloads, sort_order, created_at
           FROM assets
          ORDER BY rowid`,
      );
      const assetsCopied = countRows('assets__migrating');
      if (assetsCopied !== assetsBefore) {
        throw new Error(`assets migration count mismatch: ${assetsCopied} copied vs ${assetsBefore} before`);
      }

      db.exec('DROP TABLE assets;');
      db.exec('ALTER TABLE assets__migrating RENAME TO assets;');

      const eventsAfter = countRows('download_events');
      if (eventsAfter !== eventsBefore) {
        throw new Error(`download_events changed during assets migration: ${eventsAfter} vs ${eventsBefore}`);
      }
      const violations = db.prepare('PRAGMA foreign_key_check').all() as unknown[];
      if (violations.length > 0) {
        throw new Error(`foreign_key_check failed after assets migration (${violations.length} violation(s))`);
      }

      db.exec('COMMIT;');
      committed = true;
    } catch (err) {
      if (!committed) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          /* no active transaction */
        }
      }
      throw err;
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }
  return true;
}

/** Open (creating if necessary) the database, run the legacy migration and ensure the schema. */
export function openDatabase(config: Config): DatabaseSync {
  fs.mkdirSync(config.dataDir, { recursive: true });
  fs.mkdirSync(config.uploadsDir, { recursive: true, mode: 0o700 });

  const db = new DatabaseSync(config.dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');
  db.exec('PRAGMA synchronous = NORMAL;');

  // 1. Base tables/indexes (safe on legacy DBs; leaves a legacy `assets` table untouched).
  db.exec(SCHEMA);
  // 2. Rebuild a legacy `assets` table in place, preserving rows, order and download events.
  migrateAssetsTable(db);
  // 3. Indexes that need the current `assets` columns.
  db.exec(ASSET_INDEXES);
  // 4. Record the schema version (informational; detection is structural).
  const versionRow = db.prepare('PRAGMA user_version').get() as unknown as { user_version?: number } | undefined;
  if (Number(versionRow?.user_version ?? 0) !== SCHEMA_VERSION) {
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
  }
  return db;
}

/** Run `fn` inside BEGIN IMMEDIATE ... COMMIT, rolling back on any throw. Synchronous only. */
export function withTransaction<T>(db: DatabaseSync, fn: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* already rolled back / no active transaction */
    }
    throw err;
  }
}
