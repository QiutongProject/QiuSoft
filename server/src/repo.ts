/**
 * Data access + serialization for the documented API shapes. All reads are
 * synchronous (node:sqlite); the catalog is small, so summaries are assembled
 * in memory from three simple queries and cached per request.
 */
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SETTINGS,
  PLATFORMS,
  SETTINGS_KEYS,
  type AppDetail,
  type AppStatus,
  type AppSummary,
  type Asset,
  type LatestRelease,
  type Platform,
  type Release,
  type SiteSettings,
  type Upload,
  type UploadKind,
} from './types.js';
import type { AppRow, AssetRow, OssUploadRow, ReleaseRow, UploadRow } from './db.js';

/* ------------------------------------------------------------------ */
/* Small parsing helpers                                               */
/* ------------------------------------------------------------------ */

export function parseJsonStringArray(text: string | null | undefined): string[] {
  if (!text) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed.filter((item): item is string => typeof item === 'string');
  } catch {
    /* fall through */
  }
  return [];
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/* ------------------------------------------------------------------ */
/* Catalog snapshot                                                    */
/* ------------------------------------------------------------------ */

export interface CatalogSnapshot {
  apps: AppRow[];
  /** Releases per app, sorted releasedAt desc, createdAt desc, insertion order desc. */
  releasesByApp: Map<string, ReleaseRow[]>;
  /** Assets per release, sorted sortOrder asc, createdAt asc, insertion order asc. */
  assetsByRelease: Map<string, AssetRow[]>;
}

function compareReleases(a: ReleaseRow, b: ReleaseRow): number {
  if (a.released_at !== b.released_at) return a.released_at < b.released_at ? 1 : -1;
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
  return (b.seq ?? 0) - (a.seq ?? 0);
}

function compareAssets(a: AssetRow, b: AssetRow): number {
  if (a.sort_order !== b.sort_order) return a.sort_order - b.sort_order;
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? -1 : 1;
  return (a.seq ?? 0) - (b.seq ?? 0);
}

export function compareAppsByUpdatedDesc(a: AppRow, b: AppRow): number {
  if (a.updated_at !== b.updated_at) return a.updated_at < b.updated_at ? 1 : -1;
  if (a.created_at !== b.created_at) return a.created_at < b.created_at ? 1 : -1;
  return (b.seq ?? 0) - (a.seq ?? 0);
}

export function loadCatalog(db: DatabaseSync): CatalogSnapshot {
  const apps = db.prepare('SELECT rowid AS seq, * FROM apps').all() as unknown as AppRow[];
  const releases = db.prepare('SELECT rowid AS seq, * FROM releases').all() as unknown as ReleaseRow[];
  const assets = db.prepare('SELECT rowid AS seq, * FROM assets').all() as unknown as AssetRow[];

  const releasesByApp = new Map<string, ReleaseRow[]>();
  for (const release of releases) {
    const list = releasesByApp.get(release.app_id);
    if (list) list.push(release);
    else releasesByApp.set(release.app_id, [release]);
  }
  for (const list of releasesByApp.values()) list.sort(compareReleases);

  const assetsByRelease = new Map<string, AssetRow[]>();
  for (const asset of assets) {
    const list = assetsByRelease.get(asset.release_id);
    if (list) list.push(asset);
    else assetsByRelease.set(asset.release_id, [asset]);
  }
  for (const list of assetsByRelease.values()) list.sort(compareAssets);

  return { apps, releasesByApp, assetsByRelease };
}

/* ------------------------------------------------------------------ */
/* Serializers                                                         */
/* ------------------------------------------------------------------ */

export function assetRowToApi(row: AssetRow): Asset {
  return {
    id: row.id,
    releaseId: row.release_id,
    platform: row.platform,
    arch: row.arch,
    label: row.label,
    fileName: row.file_name,
    sourceType: row.source_type,
    url: row.url,
    size: row.size === null || row.size === undefined ? null : num(row.size),
    sha256: row.sha256,
    downloads: num(row.downloads),
    sortOrder: num(row.sort_order),
    createdAt: row.created_at,
  };
}

export function releaseRowToApi(release: ReleaseRow, assets: AssetRow[]): Release {
  return {
    id: release.id,
    appId: release.app_id,
    version: release.version,
    channel: release.channel,
    title: release.title,
    notes: release.notes,
    releasedAt: release.released_at,
    createdAt: release.created_at,
    updatedAt: release.updated_at,
    assets: assets.map(assetRowToApi),
  };
}

export function summarizeApp(row: AppRow, snap: CatalogSnapshot): AppSummary {
  const releases = snap.releasesByApp.get(row.id) ?? [];
  let downloads = 0;
  const platformSet = new Set<Platform>();
  for (const release of releases) {
    for (const asset of snap.assetsByRelease.get(release.id) ?? []) {
      downloads += num(asset.downloads);
      platformSet.add(asset.platform);
    }
  }
  // Releases are sorted newest first; prefer the newest stable, else the newest overall.
  const latestRow = releases.find((release) => release.channel === 'stable') ?? releases[0] ?? null;
  const latestRelease: LatestRelease | null = latestRow
    ? {
        id: latestRow.id,
        version: latestRow.version,
        channel: latestRow.channel,
        releasedAt: latestRow.released_at,
      }
    : null;

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    tagline: row.tagline,
    category: row.category,
    tags: parseJsonStringArray(row.tags),
    icon: row.icon,
    developer: row.developer,
    status: row.status,
    featured: row.featured === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    downloads,
    releaseCount: releases.length,
    latestRelease,
    platforms: PLATFORMS.filter((platform) => platformSet.has(platform)),
  };
}

export function detailApp(row: AppRow, snap: CatalogSnapshot): AppDetail {
  const summary = summarizeApp(row, snap);
  const releases = (snap.releasesByApp.get(row.id) ?? []).map((release) =>
    releaseRowToApi(release, snap.assetsByRelease.get(release.id) ?? []),
  );
  return {
    ...summary,
    description: row.description,
    website: row.website,
    license: row.license,
    highlights: parseJsonStringArray(row.highlights),
    screenshots: parseJsonStringArray(row.screenshots),
    releases,
  };
}

/* ------------------------------------------------------------------ */
/* Individual lookups                                                  */
/* ------------------------------------------------------------------ */

export function getAppRow(db: DatabaseSync, id: string): AppRow | null {
  const row = db.prepare('SELECT rowid AS seq, * FROM apps WHERE id = ?').get(id) as unknown as AppRow | undefined;
  return row ?? null;
}

export function getAppRowBySlug(db: DatabaseSync, slug: string): AppRow | null {
  const row = db.prepare('SELECT rowid AS seq, * FROM apps WHERE slug = ?').get(slug) as unknown as AppRow | undefined;
  return row ?? null;
}

export function getReleaseRow(db: DatabaseSync, id: string): ReleaseRow | null {
  const row = db.prepare('SELECT rowid AS seq, * FROM releases WHERE id = ?').get(id) as unknown as ReleaseRow | undefined;
  return row ?? null;
}

export function getUploadRow(db: DatabaseSync, id: string): UploadRow | null {
  const row = db.prepare('SELECT * FROM uploads WHERE id = ?').get(id) as unknown as UploadRow | undefined;
  return row ?? null;
}

export function getReleaseAssets(db: DatabaseSync, releaseId: string): AssetRow[] {
  const rows = db.prepare('SELECT rowid AS seq, * FROM assets WHERE release_id = ?').all(releaseId) as unknown as AssetRow[];
  rows.sort(compareAssets);
  return rows;
}

export function getReleaseById(db: DatabaseSync, releaseId: string): Release | null {
  const row = getReleaseRow(db, releaseId);
  if (!row) return null;
  return releaseRowToApi(row, getReleaseAssets(db, releaseId));
}

export function getAppDetailById(db: DatabaseSync, appId: string): AppDetail | null {
  const snap = loadCatalog(db);
  const row = snap.apps.find((app) => app.id === appId);
  return row ? detailApp(row, snap) : null;
}

export function getAppDetailBySlug(db: DatabaseSync, slug: string): AppDetail | null {
  const snap = loadCatalog(db);
  const row = snap.apps.find((app) => app.slug === slug);
  return row ? detailApp(row, snap) : null;
}

/* ------------------------------------------------------------------ */
/* Upload serialization & references                                   */
/* ------------------------------------------------------------------ */

export function uploadRowToApi(row: UploadRow): Upload {
  return {
    id: row.id,
    kind: row.kind,
    originalName: row.original_name,
    mime: row.mime,
    size: num(row.size),
    sha256: row.sha256,
    createdAt: row.created_at,
    url: row.kind === 'image' ? `/api/media/${row.id}` : null,
  };
}

export function mediaUrlForUpload(uploadId: string): string {
  return `/api/media/${uploadId}`;
}

/** Every upload id referenced by an asset (file assets). */
export function referencedAssetUploadIds(db: DatabaseSync): Set<string> {
  const rows = db.prepare('SELECT DISTINCT upload_id FROM assets WHERE upload_id IS NOT NULL').all() as unknown as Array<{
    upload_id: string;
  }>;
  return new Set(rows.map((row) => row.upload_id));
}

/** Every `/api/media/<id>` URL referenced by an app icon or screenshot. */
export function referencedMediaUrls(db: DatabaseSync): Set<string> {
  const urls = new Set<string>();
  const rows = db.prepare('SELECT icon, screenshots FROM apps').all() as unknown as Array<{ icon: string | null; screenshots: string }>;
  for (const row of rows) {
    const icon = row.icon;
    if (typeof icon === 'string' && icon.startsWith('/api/media/')) urls.add(icon.toLowerCase());
    for (const shot of parseJsonStringArray(row.screenshots)) {
      if (shot.startsWith('/api/media/')) urls.add(shot.toLowerCase());
    }
  }
  return urls;
}

export function isUploadReferenced(db: DatabaseSync, upload: { id: string; kind: UploadKind }): boolean {
  const asset = db.prepare('SELECT 1 AS present FROM assets WHERE upload_id = ? LIMIT 1').get(upload.id);
  if (asset) return true;
  if (upload.kind === 'image') {
    const url = mediaUrlForUpload(upload.id);
    const apps = db.prepare('SELECT icon, screenshots FROM apps').all() as unknown as Array<{ icon: string | null; screenshots: string }>;
    for (const app of apps) {
      if (typeof app.icon === 'string' && app.icon.toLowerCase() === url) return true;
      const shots = parseJsonStringArray(app.screenshots);
      for (const shot of shots) if (shot.toLowerCase() === url) return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* OSS upload records                                                  */
/* ------------------------------------------------------------------ */

export function getOssUploadRow(db: DatabaseSync, id: string): OssUploadRow | null {
  const row = db.prepare('SELECT * FROM oss_uploads WHERE id = ?').get(id) as unknown as OssUploadRow | undefined;
  return row ?? null;
}

/** True when any asset (in any release/app) references this OSS upload. */
export function isOssUploadReferenced(db: DatabaseSync, ossUploadId: string): boolean {
  return Boolean(db.prepare('SELECT 1 AS present FROM assets WHERE oss_upload_id = ? LIMIT 1').get(ossUploadId));
}

export interface OssCompleteUpload {
  id: string;
  kind: 'package';
  provider: 'oss';
  originalName: string;
  size: number;
  sha256: string;
  objectKey: string;
  createdAt: string;
}

/** Shape returned by POST /api/admin/oss/complete. */
export function ossUploadCompleteApi(row: OssUploadRow): OssCompleteUpload {
  return {
    id: row.id,
    kind: 'package',
    provider: 'oss',
    originalName: row.original_name,
    size: num(row.size),
    sha256: row.sha256 ?? '',
    objectKey: row.object_key,
    createdAt: row.created_at,
  };
}

/* ------------------------------------------------------------------ */
/* Download lookup & counter                                           */
/* ------------------------------------------------------------------ */

export interface DownloadAssetRow extends AssetRow {
  app_status: AppStatus;
}

/** Asset joined with its release/app status, or null when unknown. */
export function getDownloadAsset(db: DatabaseSync, assetId: string): DownloadAssetRow | null {
  const row = db
    .prepare(
      `SELECT a.*, ap.status AS app_status
         FROM assets a
         JOIN releases r ON r.id = a.release_id
         JOIN apps ap ON ap.id = r.app_id
        WHERE a.id = ?`,
    )
    .get(assetId) as unknown as DownloadAssetRow | undefined;
  return row ?? null;
}

/** Atomically bump the asset counter and record a download event (UTC day bucket). */
export function incrementDownload(db: DatabaseSync, assetId: string, now: Date = new Date()): void {
  const iso = now.toISOString();
  const day = iso.slice(0, 10);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('UPDATE assets SET downloads = downloads + 1 WHERE id = ?').run(assetId);
    db.prepare('INSERT INTO download_events (asset_id, created_at, day) VALUES (?, ?, ?)').run(assetId, iso, day);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

function isSettingsKey(key: string): key is keyof SiteSettings {
  return (SETTINGS_KEYS as readonly string[]).includes(key);
}

export function getSettings(db: DatabaseSync): SiteSettings {
  const settings: SiteSettings = { ...DEFAULT_SETTINGS };
  const rows = db.prepare('SELECT "key" AS k, "value" AS v FROM settings').all() as unknown as Array<{ k: string; v: string }>;
  for (const row of rows) {
    if (!isSettingsKey(row.k)) continue;
    try {
      const parsed: unknown = JSON.parse(row.v);
      if (typeof parsed === 'string') settings[row.k] = parsed;
    } catch {
      /* ignore corrupt row, keep default */
    }
  }
  return settings;
}

export function saveSettingsPatch(db: DatabaseSync, patch: Partial<SiteSettings>): void {
  const stmt = db.prepare('INSERT INTO settings ("key", "value") VALUES (?, ?) ON CONFLICT("key") DO UPDATE SET "value" = excluded."value"');
  for (const key of SETTINGS_KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    stmt.run(key, JSON.stringify(value));
  }
}

/* ------------------------------------------------------------------ */
/* Search & stats                                                      */
/* ------------------------------------------------------------------ */

/** Case-insensitive substring match on name, tagline, developer, category, tags. */
export function appMatchesQuery(row: AppRow, queryLower: string): boolean {
  if (!queryLower) return true;
  if (row.name.toLowerCase().includes(queryLower)) return true;
  if (row.tagline.toLowerCase().includes(queryLower)) return true;
  if (row.developer.toLowerCase().includes(queryLower)) return true;
  if (row.category.toLowerCase().includes(queryLower)) return true;
  for (const tag of parseJsonStringArray(row.tags)) {
    if (tag.toLowerCase().includes(queryLower)) return true;
  }
  return false;
}

export interface Stats {
  apps: { total: number; published: number; drafts: number };
  releases: number;
  downloads: { total: number; last7Days: number; byDay: Array<{ date: string; count: number }> };
  storage: { bytes: number; uploads: number };
  recentApps: AppSummary[];
}

export function getStats(db: DatabaseSync, now: Date = new Date()): Stats {
  const snap = loadCatalog(db);
  const total = snap.apps.length;
  const published = snap.apps.filter((app) => app.status === 'published').length;
  const releases = snap.apps.reduce((sum, app) => sum + (snap.releasesByApp.get(app.id)?.length ?? 0), 0);

  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days: string[] = [];
  for (let offset = 6; offset >= 0; offset -= 1) {
    days.push(new Date(todayStart - offset * 86400000).toISOString().slice(0, 10));
  }
  const firstDay = days[0] ?? todayUtcFallback(now);
  const lastDay = days[days.length - 1] ?? todayUtcFallback(now);
  const dayRows = db
    .prepare('SELECT day, COUNT(*) AS c FROM download_events WHERE day >= ? AND day <= ? GROUP BY day')
    .all(firstDay, lastDay) as unknown as Array<{ day: string; c: number }>;
  const dayCounts = new Map<string, number>();
  for (const row of dayRows) dayCounts.set(row.day, num(row.c));
  const byDay = days.map((date) => ({ date, count: dayCounts.get(date) ?? 0 }));
  const last7Days = byDay.reduce((sum, item) => sum + item.count, 0);

  const totalRow = db.prepare('SELECT COUNT(*) AS c FROM download_events').get() as unknown as { c: number } | undefined;
  const storageRow = db.prepare('SELECT COUNT(*) AS uploads, COALESCE(SUM(size), 0) AS bytes FROM uploads').get() as unknown as
    | { uploads: number; bytes: number }
    | undefined;

  const recentApps = [...snap.apps]
    .sort(compareAppsByUpdatedDesc)
    .slice(0, 5)
    .map((row) => summarizeApp(row, snap));

  return {
    apps: { total, published, drafts: total - published },
    releases,
    downloads: {
      total: num(totalRow?.c),
      last7Days,
      byDay,
    },
    storage: {
      bytes: num(storageRow?.bytes),
      uploads: num(storageRow?.uploads),
    },
    recentApps,
  };
}

function todayUtcFallback(now: Date): string {
  return now.toISOString().slice(0, 10);
}
