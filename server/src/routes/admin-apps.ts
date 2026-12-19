/**
 * Admin app & release endpoints.
 *
 * Assets come from three sources:
 *  - `file`     local package upload (`uploadId` → uploads row, streamed by us)
 *  - `external` plain http(s) link (`url`)
 *  - `oss`      direct-to-OSS package upload (`ossUploadId` → ready oss_uploads row;
 *               the object key and metadata are filled in by the server)
 *
 * OSS assets removed or replaced by a successful PUT/DELETE have their objects
 * cleaned up best-effort AFTER the DB transaction commits; failures are logged
 * and leave the oss_uploads row for the sweeper to retry.
 */
import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { requireAuth, requireCsrf } from '../auth.js';
import type { AppContext } from '../context.js';
import { withTransaction } from '../db.js';
import type { AppRow, AssetRow, OssUploadRow, UploadRow } from '../db.js';
import { conflict, notFound, validationError } from '../errors.js';
import { cleanupOssUploads, collectOssUploadIdsForApp, collectOssUploadIdsForRelease } from '../oss-cleanup.js';
import {
  appMatchesQuery,
  compareAppsByUpdatedDesc,
  getAppDetailById,
  getAppRow,
  getOssUploadRow,
  getReleaseAssets,
  getReleaseById,
  getReleaseRow,
  getUploadRow,
  isOssUploadReferenced,
  loadCatalog,
  summarizeApp,
} from '../repo.js';
import type { Platform } from '../types.js';
import { parseAppCreate, parseAppUpdate, parseReleaseInput, queryString, type ParsedAssetInput } from '../validation.js';

function isUniqueConstraint(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err ?? '');
  return /UNIQUE constraint failed/i.test(message);
}

function slugTaken() {
  return conflict('SLUG_TAKEN', '该 slug 已被其他软件使用，请更换一个', { field: 'slug' });
}

function versionTaken(version: string) {
  return conflict('VERSION_TAKEN', `版本号 ${version} 已存在，请更换版本号`, { field: 'version' });
}

function uploadInUse(message = '该上传文件已被其他下载资源引用，不能重复使用'): Error {
  return conflict('UPLOAD_IN_USE', message, null);
}

function ossUploadInUse(message = '该 OSS 上传已被其他下载资源引用，不能重复使用'): Error {
  return conflict('OSS_UPLOAD_IN_USE', message, null);
}

/** Validate and load a file asset's package upload (400 on unknown / wrong kind). */
function resolvePackageUpload(db: AppContext['db'], uploadId: string, field: string): UploadRow {
  const upload = getUploadRow(db, uploadId);
  if (!upload) {
    throw validationError(`上传文件不存在或已被清理（${uploadId}），请重新上传后再试`, field);
  }
  if (upload.kind !== 'package') {
    throw validationError('该上传文件不是安装包（kind 必须为 "package"），不能作为下载资源', field);
  }
  return upload;
}

/**
 * Validate and load an OSS upload for an asset (400 when unknown, not completed,
 * or owned by a different app). Object keys are never accepted from clients.
 */
function resolveOssUpload(db: AppContext['db'], ossUploadId: string, appId: string, field: string): OssUploadRow {
  const row = getOssUploadRow(db, ossUploadId);
  if (!row) {
    throw validationError(`OSS 上传不存在（${ossUploadId}），请重新上传并完成校验后再试`, field);
  }
  if (row.status !== 'ready' || !row.sha256) {
    throw validationError('该 OSS 上传尚未完成（需要先调用 complete 并校验通过），请完成上传后再试', field);
  }
  if (row.app_id !== appId) {
    throw validationError('该 OSS 上传不属于当前软件，请重新上传', field);
  }
  return row;
}

interface ResolvedAsset {
  existing: AssetRow | null;
  platform: Platform;
  arch: string;
  label: string;
  sourceType: 'file' | 'external' | 'oss';
  upload: UploadRow | null;
  ossUpload: OssUploadRow | null;
  url: string | null;
}

const UPDATE_ASSET_SQL = `UPDATE assets
   SET platform = ?, arch = ?, label = ?, source_type = ?, upload_id = ?, oss_key = ?, oss_upload_id = ?,
       file_name = ?, url = ?, size = ?, sha256 = ?, sort_order = ?
 WHERE id = ?`;

const INSERT_ASSET_SQL = `INSERT INTO assets
   (id, release_id, platform, arch, label, source_type, upload_id, oss_key, oss_upload_id, file_name, url, size, sha256, downloads, sort_order, created_at)
 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`;

export function createAdminAppsRouter(ctx: AppContext): Router {
  const router = Router();
  const { db } = ctx;

  /* ---------------------------- Apps ---------------------------- */

  router.get('/apps', requireAuth(ctx), (req, res) => {
    const snap = loadCatalog(db);
    const queryLower = (queryString(req.query.query) ?? '').trim().toLowerCase();
    const status = (queryString(req.query.status) ?? '').trim() || 'all';
    if (status !== 'all' && status !== 'draft' && status !== 'published') {
      throw validationError('status 只能是 all / draft / published', 'status');
    }
    const rows = snap.apps
      .filter((row) => (status === 'all' || row.status === status) && appMatchesQuery(row, queryLower))
      .sort(compareAppsByUpdatedDesc);
    res.json({ items: rows.map((row) => summarizeApp(row, snap)) });
  });

  router.post('/apps', requireAuth(ctx), requireCsrf(), (req, res) => {
    const input = parseAppCreate(req.body);
    const id = randomUUID();
    const now = new Date().toISOString();

    if (db.prepare('SELECT id FROM apps WHERE slug = ?').get(input.slug)) throw slugTaken();
    try {
      db.prepare(
        `INSERT INTO apps (id, slug, name, tagline, description, category, tags, icon, developer, website, license, highlights, screenshots, status, featured, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        input.slug,
        input.name,
        input.tagline,
        input.description,
        input.category,
        JSON.stringify(input.tags),
        input.icon,
        input.developer,
        input.website,
        input.license,
        JSON.stringify(input.highlights),
        JSON.stringify(input.screenshots),
        input.status,
        input.featured ? 1 : 0,
        now,
        now,
      );
    } catch (err) {
      if (isUniqueConstraint(err)) throw slugTaken();
      throw err;
    }
    const app = getAppDetailById(db, id);
    if (!app) throw new Error('app insert failed');
    res.status(201).json({ app });
  });

  router.get('/apps/:id', requireAuth(ctx), (req, res) => {
    const app = getAppDetailById(db, String(req.params.id ?? ''));
    if (!app) throw notFound('APP_NOT_FOUND', '软件不存在');
    res.json({ app });
  });

  router.put('/apps/:id', requireAuth(ctx), requireCsrf(), (req, res) => {
    const id = String(req.params.id ?? '');
    const row = getAppRow(db, id);
    if (!row) throw notFound('APP_NOT_FOUND', '软件不存在');
    const patch = parseAppUpdate(req.body);

    const next: AppRow = {
      ...row,
      name: patch.name ?? row.name,
      slug: patch.slug ?? row.slug,
      tagline: patch.tagline ?? row.tagline,
      description: patch.description ?? row.description,
      category: patch.category ?? row.category,
      tags: patch.tags !== undefined ? JSON.stringify(patch.tags) : row.tags,
      icon: patch.icon !== undefined ? patch.icon : row.icon,
      developer: patch.developer ?? row.developer,
      website: patch.website !== undefined ? patch.website : row.website,
      license: patch.license !== undefined ? patch.license : row.license,
      highlights: patch.highlights !== undefined ? JSON.stringify(patch.highlights) : row.highlights,
      screenshots: patch.screenshots !== undefined ? JSON.stringify(patch.screenshots) : row.screenshots,
      status: patch.status ?? row.status,
      featured: patch.featured !== undefined ? (patch.featured ? 1 : 0) : row.featured,
    };
    next.updated_at = new Date().toISOString();

    if (next.slug !== row.slug) {
      const taken = db.prepare('SELECT id FROM apps WHERE slug = ? AND id <> ?').get(next.slug, id);
      if (taken) throw slugTaken();
    }
    try {
      db.prepare(
        `UPDATE apps SET slug = ?, name = ?, tagline = ?, description = ?, category = ?, tags = ?, icon = ?, developer = ?, website = ?, license = ?, highlights = ?, screenshots = ?, status = ?, featured = ?, updated_at = ? WHERE id = ?`,
      ).run(
        next.slug,
        next.name,
        next.tagline,
        next.description,
        next.category,
        next.tags,
        next.icon,
        next.developer,
        next.website,
        next.license,
        next.highlights,
        next.screenshots,
        next.status,
        next.featured,
        next.updated_at,
        id,
      );
    } catch (err) {
      if (isUniqueConstraint(err)) throw slugTaken();
      throw err;
    }
    const app = getAppDetailById(db, id);
    if (!app) throw notFound('APP_NOT_FOUND', '软件不存在');
    res.json({ app });
  });

  router.delete('/apps/:id', requireAuth(ctx), requireCsrf(), async (req, res) => {
    const id = String(req.params.id ?? '');
    const row = getAppRow(db, id);
    if (!row) throw notFound('APP_NOT_FOUND', '软件不存在');

    // Capture every OSS upload connected to the app (assets + pending uploads) before the rows go away.
    const ossUploadIds = collectOssUploadIdsForApp(db, id);

    withTransaction(db, () => {
      db.prepare('DELETE FROM download_events WHERE asset_id IN (SELECT a.id FROM assets a JOIN releases r ON r.id = a.release_id WHERE r.app_id = ?)').run(id);
      db.prepare('DELETE FROM assets WHERE release_id IN (SELECT id FROM releases WHERE app_id = ?)').run(id);
      db.prepare('DELETE FROM releases WHERE app_id = ?').run(id);
      db.prepare('DELETE FROM apps WHERE id = ?').run(id);
    });

    // Best effort after commit: delete OSS objects, then the (now unreferenced) oss_uploads rows.
    // Failures are logged and rows are kept so the sweeper can retry; they never fail the request.
    if (ossUploadIds.length > 0) {
      await cleanupOssUploads(db, ctx.oss, ossUploadIds, ctx.errorLog);
    }
    res.json({ ok: true });
  });

  /* -------------------------- Releases -------------------------- */

  router.post('/apps/:id/releases', requireAuth(ctx), requireCsrf(), async (req, res) => {
    const appId = String(req.params.id ?? '');
    if (!getAppRow(db, appId)) throw notFound('APP_NOT_FOUND', '软件不存在');
    const input = parseReleaseInput(req.body);
    const releaseId = randomUUID();
    const now = new Date().toISOString();

    withTransaction(db, () => {
      const duplicate = db.prepare('SELECT id FROM releases WHERE app_id = ? AND version = ?').get(appId, input.version);
      if (duplicate) throw versionTaken(input.version);

      // Resolve uploads first, so 400s (unknown / wrong kind / not ready / wrong app) take precedence over 409s.
      const uploads: Array<UploadRow | null> = [];
      const ossUploads: Array<OssUploadRow | null> = [];
      input.assets.forEach((asset, index) => {
        if (asset.sourceType === 'file') {
          if (!asset.uploadId) {
            throw validationError('文件资源必须提供 uploadId（请先上传安装包）', `assets[${index}].uploadId`);
          }
          uploads.push(resolvePackageUpload(db, asset.uploadId, `assets[${index}].uploadId`));
          ossUploads.push(null);
        } else if (asset.sourceType === 'oss') {
          if (!asset.ossUploadId) {
            throw validationError('OSS 资源必须提供 ossUploadId（请先完成 OSS 上传并通过 complete 校验）', `assets[${index}].ossUploadId`);
          }
          uploads.push(null);
          ossUploads.push(resolveOssUpload(db, asset.ossUploadId, appId, `assets[${index}].ossUploadId`));
        } else {
          uploads.push(null);
          ossUploads.push(null);
        }
      });

      // Local uploads: unique within the release and unused by any other asset (409 UPLOAD_IN_USE).
      const seenUploads = new Set<string>();
      for (const upload of uploads) {
        if (!upload) continue;
        if (seenUploads.has(upload.id)) throw uploadInUse('同一个上传文件不能在一个版本中被多个下载资源使用');
        seenUploads.add(upload.id);
        const used = db.prepare('SELECT id FROM assets WHERE upload_id = ? LIMIT 1').get(upload.id);
        if (used) throw uploadInUse();
      }

      // OSS uploads: unique within the release and unused by any other asset (409 OSS_UPLOAD_IN_USE).
      const seenOssUploads = new Set<string>();
      for (const ossUpload of ossUploads) {
        if (!ossUpload) continue;
        if (seenOssUploads.has(ossUpload.id)) throw ossUploadInUse('同一个 OSS 上传不能在一个版本中被多个下载资源使用');
        seenOssUploads.add(ossUpload.id);
        if (isOssUploadReferenced(db, ossUpload.id)) throw ossUploadInUse();
      }

      insertReleaseWithAssets(db, releaseId, appId, input, uploads, ossUploads, now);
      db.prepare('UPDATE apps SET updated_at = ? WHERE id = ?').run(now, appId);
    });

    const release = getReleaseById(db, releaseId);
    const app = getAppDetailById(db, appId);
    if (!release || !app) throw new Error('release insert failed');
    res.status(201).json({ release, app });
  });

  router.put('/releases/:id', requireAuth(ctx), requireCsrf(), async (req, res) => {
    const releaseId = String(req.params.id ?? '');
    const release = getReleaseRow(db, releaseId);
    if (!release) throw notFound('RELEASE_NOT_FOUND', '版本不存在');
    const appId = release.app_id;
    const input = parseReleaseInput(req.body);
    const now = new Date().toISOString();
    // OSS uploads that stop being referenced after this update (removed / replaced / converted assets).
    let ossCleanupCandidates: string[] = [];

    withTransaction(db, () => {
      const duplicate = db.prepare('SELECT id FROM releases WHERE app_id = ? AND version = ? AND id <> ?').get(appId, input.version, releaseId);
      if (duplicate) throw versionTaken(input.version);

      const currentAssets = getReleaseAssets(db, releaseId);
      const currentById = new Map<string, AssetRow>(currentAssets.map((asset) => [asset.id, asset]));

      // 1. Validate ids and collect the kept set.
      const keptIds = new Set<string>();
      input.assets.forEach((asset, index) => {
        if (asset.id === undefined) return;
        if (!currentById.has(asset.id)) {
          throw validationError('该 id 不属于当前版本，不能用它更新资源', `assets[${index}].id`);
        }
        if (keptIds.has(asset.id)) {
          throw validationError('同一个资源 id 在资源列表中出现了多次', `assets[${index}].id`);
        }
        keptIds.add(asset.id);
      });

      // 2. Resolve uploads (including "keep current upload/object" for existing assets of the same source type).
      const resolved: ResolvedAsset[] = [];
      input.assets.forEach((asset, index) => {
        const existing = asset.id !== undefined ? currentById.get(asset.id) ?? null : null;
        if (asset.sourceType === 'file') {
          let upload: UploadRow | null = null;
          if (asset.uploadId !== undefined) {
            upload = resolvePackageUpload(db, asset.uploadId, `assets[${index}].uploadId`);
          } else if (existing && existing.source_type === 'file' && existing.upload_id) {
            upload = getUploadRow(db, existing.upload_id);
            if (!upload) {
              throw validationError('该资源当前关联的安装包文件已不存在，请重新上传并指定 uploadId', `assets[${index}].uploadId`);
            }
          } else {
            throw validationError('文件资源必须提供 uploadId（现有资源只有在其原本就是文件资源时才能省略 uploadId 以保留当前安装包）', `assets[${index}].uploadId`);
          }
          resolved.push({ existing, platform: asset.platform, arch: asset.arch, label: asset.label, sourceType: 'file', upload, ossUpload: null, url: null });
        } else if (asset.sourceType === 'oss') {
          let ossUpload: OssUploadRow | null = null;
          if (asset.ossUploadId !== undefined) {
            ossUpload = resolveOssUpload(db, asset.ossUploadId, appId, `assets[${index}].ossUploadId`);
          } else if (existing && existing.source_type === 'oss' && existing.oss_upload_id) {
            ossUpload = getOssUploadRow(db, existing.oss_upload_id);
            if (!ossUpload || ossUpload.status !== 'ready' || !ossUpload.sha256) {
              throw validationError('该资源当前关联的 OSS 上传记录不可用，请重新上传并指定 ossUploadId', `assets[${index}].ossUploadId`);
            }
          } else {
            throw validationError('OSS 资源必须提供 ossUploadId（现有资源只有在其原本就是 OSS 资源时才能省略 ossUploadId 以保留当前对象）', `assets[${index}].ossUploadId`);
          }
          resolved.push({ existing, platform: asset.platform, arch: asset.arch, label: asset.label, sourceType: 'oss', upload: null, ossUpload, url: null });
        } else {
          resolved.push({ existing, platform: asset.platform, arch: asset.arch, label: asset.label, sourceType: 'external', upload: null, ossUpload: null, url: asset.url ?? null });
        }
      });

      // 3a. Local uploads: in-use checks against the *effective final* upload list.
      const effectiveUse = new Map<string, number>();
      for (const item of resolved) {
        if (!item.upload) continue;
        effectiveUse.set(item.upload.id, (effectiveUse.get(item.upload.id) ?? 0) + 1);
      }
      for (const [uploadId, count] of effectiveUse) {
        if (count > 1) throw uploadInUse('同一个上传文件不能在同一个版本中被多个下载资源使用');
        const rows = db.prepare('SELECT id, release_id FROM assets WHERE upload_id = ?').all(uploadId) as unknown as Array<{
          id: string;
          release_id: string;
        }>;
        for (const row of rows) {
          if (row.release_id !== releaseId) throw uploadInUse('该上传文件已被其他版本的下载资源引用，不能重复使用');
        }
      }

      // 3b. OSS uploads: same final-state rules (409 OSS_UPLOAD_IN_USE).
      const effectiveOssUse = new Map<string, number>();
      for (const item of resolved) {
        if (!item.ossUpload) continue;
        effectiveOssUse.set(item.ossUpload.id, (effectiveOssUse.get(item.ossUpload.id) ?? 0) + 1);
      }
      for (const [ossUploadId, count] of effectiveOssUse) {
        if (count > 1) throw ossUploadInUse('同一个 OSS 上传不能在一个版本中被多个下载资源使用');
        const rows = db.prepare('SELECT id, release_id FROM assets WHERE oss_upload_id = ?').all(ossUploadId) as unknown as Array<{
          id: string;
          release_id: string;
        }>;
        for (const row of rows) {
          if (row.release_id !== releaseId) throw ossUploadInUse('该 OSS 上传已被其他版本的下载资源引用，不能重复使用');
        }
      }

      // Old OSS uploads that will no longer be referenced by this release. They are only
      // cleaned AFTER the transaction commits, and never if still referenced by any asset.
      const finalOssIds = new Set<string>(effectiveOssUse.keys());
      ossCleanupCandidates = currentAssets
        .map((asset) => asset.oss_upload_id)
        .filter((id): id is string => typeof id === 'string' && id.length > 0 && !finalOssIds.has(id));

      // 4. Delete assets that are not kept, together with their download events.
      for (const asset of currentAssets) {
        if (keptIds.has(asset.id)) continue;
        db.prepare('DELETE FROM download_events WHERE asset_id = ?').run(asset.id);
        db.prepare('DELETE FROM assets WHERE id = ?').run(asset.id);
      }

      // 5. Replace release fields.
      db.prepare('UPDATE releases SET version = ?, channel = ?, title = ?, notes = ?, released_at = ?, updated_at = ? WHERE id = ?').run(
        input.version,
        input.channel,
        input.title,
        input.notes,
        input.releasedAt,
        now,
        releaseId,
      );

      // 6. Update kept assets (preserving id, downloads, createdAt) and insert new ones.
      const updateAsset = db.prepare(UPDATE_ASSET_SQL);
      const insertAsset = db.prepare(INSERT_ASSET_SQL);
      resolved.forEach((item, index) => {
        if (item.existing) {
          const id = item.existing.id;
          if (item.sourceType === 'file' && item.upload) {
            updateAsset.run(
              item.platform, item.arch, item.label, 'file', item.upload.id, null, null,
              item.upload.original_name, null, item.upload.size, item.upload.sha256, index, id,
            );
          } else if (item.sourceType === 'oss' && item.ossUpload) {
            updateAsset.run(
              item.platform, item.arch, item.label, 'oss', null, item.ossUpload.object_key, item.ossUpload.id,
              item.ossUpload.original_name, null, item.ossUpload.size, item.ossUpload.sha256, index, id,
            );
          } else {
            updateAsset.run(item.platform, item.arch, item.label, 'external', null, null, null, null, item.url, null, null, index, id);
          }
        } else if (item.sourceType === 'file' && item.upload) {
          insertAsset.run(
            randomUUID(), releaseId, item.platform, item.arch, item.label, 'file', item.upload.id, null, null,
            item.upload.original_name, null, item.upload.size, item.upload.sha256, index, now,
          );
        } else if (item.sourceType === 'oss' && item.ossUpload) {
          insertAsset.run(
            randomUUID(), releaseId, item.platform, item.arch, item.label, 'oss', null, item.ossUpload.object_key, item.ossUpload.id,
            item.ossUpload.original_name, null, item.ossUpload.size, item.ossUpload.sha256, index, now,
          );
        } else {
          insertAsset.run(randomUUID(), releaseId, item.platform, item.arch, item.label, 'external', null, null, null, null, item.url, null, null, index, now);
        }
      });

      db.prepare('UPDATE apps SET updated_at = ? WHERE id = ?').run(now, appId);
    });

    // Best-effort OSS cleanup after commit (kept/reused uploads are never touched).
    if (ossCleanupCandidates.length > 0) {
      await cleanupOssUploads(db, ctx.oss, ossCleanupCandidates, ctx.errorLog);
    }

    const updated = getReleaseById(db, releaseId);
    const app = getAppDetailById(db, appId);
    if (!updated || !app) throw new Error('release update failed');
    res.json({ release: updated, app });
  });

  router.delete('/releases/:id', requireAuth(ctx), requireCsrf(), async (req, res) => {
    const releaseId = String(req.params.id ?? '');
    const release = getReleaseRow(db, releaseId);
    if (!release) throw notFound('RELEASE_NOT_FOUND', '版本不存在');
    const now = new Date().toISOString();
    const ossUploadIds = collectOssUploadIdsForRelease(db, releaseId);

    withTransaction(db, () => {
      db.prepare('DELETE FROM download_events WHERE asset_id IN (SELECT id FROM assets WHERE release_id = ?)').run(releaseId);
      db.prepare('DELETE FROM assets WHERE release_id = ?').run(releaseId);
      db.prepare('DELETE FROM releases WHERE id = ?').run(releaseId);
      db.prepare('UPDATE apps SET updated_at = ? WHERE id = ?').run(now, release.app_id);
    });

    // Best effort after commit: delete objects and then the unreferenced oss_uploads rows.
    if (ossUploadIds.length > 0) {
      await cleanupOssUploads(db, ctx.oss, ossUploadIds, ctx.errorLog);
    }
    res.json({ ok: true });
  });

  return router;
}

/** Insert a new release and its assets (POST path). Caller wraps in a transaction. */
function insertReleaseWithAssets(
  db: AppContext['db'],
  releaseId: string,
  appId: string,
  input: ReturnType<typeof parseReleaseInput>,
  uploads: Array<UploadRow | null>,
  ossUploads: Array<OssUploadRow | null>,
  now: string,
): void {
  db.prepare('INSERT INTO releases (id, app_id, version, channel, title, notes, released_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(
    releaseId,
    appId,
    input.version,
    input.channel,
    input.title,
    input.notes,
    input.releasedAt,
    now,
    now,
  );
  const insertAsset = db.prepare(INSERT_ASSET_SQL);
  input.assets.forEach((asset: ParsedAssetInput, index: number) => {
    const upload = uploads[index] ?? null;
    const ossUpload = ossUploads[index] ?? null;
    if (asset.sourceType === 'file' && upload) {
      insertAsset.run(
        randomUUID(), releaseId, asset.platform, asset.arch, asset.label, 'file', upload.id, null, null,
        upload.original_name, null, upload.size, upload.sha256, index, now,
      );
    } else if (asset.sourceType === 'oss' && ossUpload) {
      insertAsset.run(
        randomUUID(), releaseId, asset.platform, asset.arch, asset.label, 'oss', null, ossUpload.object_key, ossUpload.id,
        ossUpload.original_name, null, ossUpload.size, ossUpload.sha256, index, now,
      );
    } else {
      insertAsset.run(
        randomUUID(), releaseId, asset.platform, asset.arch, asset.label, 'external', null, null, null,
        null, asset.url ?? null, null, null, index, now,
      );
    }
  });
}
