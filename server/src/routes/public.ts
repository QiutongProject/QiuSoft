/**
 * Public endpoints: health, site settings, catalog, updates, downloads, media.
 */
import { createReadStream } from 'node:fs';
import fsp from 'node:fs/promises';
import { Router, type Response } from 'express';
import type { AppContext } from '../context.js';
import { ApiError, notFound, validationError } from '../errors.js';
import {
  appMatchesQuery,
  getAppDetailBySlug,
  getDownloadAsset,
  getSettings,
  getUploadRow,
  incrementDownload,
  loadCatalog,
  summarizeApp,
} from '../repo.js';
import type { AppRow, ReleaseRow } from '../db.js';
import { buildAttachmentDisposition } from '../security.js';
import { PLATFORMS, isPlatform, type AppSummary, type Platform } from '../types.js';
import { imageTypeByMime, safeUploadPath } from '../uploads.js';
import { queryString } from '../validation.js';

/** Stream a file to the response, resolving when done and destroying the socket on stream errors. */
function streamFile(res: Response, filePath: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    let settled = false;
    const finish = (err?: Error): void => {
      if (settled) return;
      settled = true;
      if (err) reject(err);
      else resolve();
    };
    stream.on('error', (err) => {
      if (res.headersSent) {
        res.destroy(err);
        finish();
      } else {
        finish(err);
      }
    });
    res.on('close', () => {
      if (!res.writableFinished) stream.destroy();
      finish();
    });
    res.on('finish', () => finish());
    res.on('error', () => {
      stream.destroy();
      finish();
    });
    stream.pipe(res);
  });
}

type SortKey = 'updated' | 'downloads' | 'name' | 'newest' | 'featured';
const SORT_KEYS: readonly SortKey[] = ['updated', 'downloads', 'name', 'newest', 'featured'];

function compareEntries(a: AppEntry, b: AppEntry, sort: SortKey): number {
  const sa = a.summary;
  const sb = b.summary;
  switch (sort) {
    case 'downloads': {
      if (sa.downloads !== sb.downloads) return sb.downloads - sa.downloads;
      return compareByUpdated(a, b);
    }
    case 'name': {
      const cmp = sa.name.toLowerCase().localeCompare(sb.name.toLowerCase(), 'zh-Hans-CN');
      if (cmp !== 0) return cmp;
      return compareByUpdated(a, b);
    }
    case 'newest': {
      if (sa.createdAt !== sb.createdAt) return sa.createdAt < sb.createdAt ? 1 : -1;
      return compareByUpdated(a, b);
    }
    case 'featured': {
      if (sa.featured !== sb.featured) return sa.featured ? -1 : 1;
      return compareByUpdated(a, b);
    }
    case 'updated':
    default:
      return compareByUpdated(a, b);
  }
}

interface AppEntry {
  row: AppRow;
  summary: AppSummary;
}

function compareByUpdated(a: AppEntry, b: AppEntry): number {
  if (a.summary.updatedAt !== b.summary.updatedAt) return a.summary.updatedAt < b.summary.updatedAt ? 1 : -1;
  if (a.summary.createdAt !== b.summary.createdAt) return a.summary.createdAt < b.summary.createdAt ? 1 : -1;
  return a.summary.id.localeCompare(b.summary.id);
}

export function createPublicRouter(ctx: AppContext): Router {
  const router = Router();
  const { db, config } = ctx;

  router.get('/health', (_req, res) => {
    res.json({ ok: true, name: 'softdock', time: new Date().toISOString() });
  });

  router.get('/site', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({ settings: getSettings(db) });
  });

  router.get('/apps', (req, res) => {
    const snap = loadCatalog(db);

    const queryRaw = queryString(req.query.query);
    const queryLower = (queryRaw ?? '').trim().toLowerCase();
    const category = (queryString(req.query.category) ?? '').trim();

    const platformRaw = (queryString(req.query.platform) ?? '').trim();
    let platform: Platform | null = null;
    if (platformRaw !== '') {
      if (!isPlatform(platformRaw)) {
        throw validationError(`platform 必须是 ${PLATFORMS.join(' / ')} 之一`, 'platform');
      }
      platform = platformRaw;
    }

    const sortRaw = (queryString(req.query.sort) ?? '').trim();
    let sort: SortKey = 'updated';
    if (sortRaw !== '') {
      if (!(SORT_KEYS as readonly string[]).includes(sortRaw)) {
        throw validationError('sort 只能是 updated / downloads / name / newest / featured', 'sort');
      }
      sort = sortRaw as SortKey;
    }

    const entries: AppEntry[] = [];
    for (const row of snap.apps) {
      if (row.status !== 'published') continue;
      if (category !== '' && row.category !== category) continue;
      if (!appMatchesQuery(row, queryLower)) continue;
      const summary = summarizeApp(row, snap);
      if (platform !== null && !summary.platforms.includes(platform)) continue;
      entries.push({ row, summary });
    }
    entries.sort((a, b) => compareEntries(a, b, sort));
    const items = entries.map((entry) => entry.summary);
    res.json({ items, total: items.length });
  });

  router.get('/apps/:slug', (req, res) => {
    const slug = String(req.params.slug ?? '');
    const app = getAppDetailBySlug(db, slug);
    if (!app || app.status !== 'published') throw notFound('APP_NOT_FOUND', '软件不存在或尚未发布');
    res.json({ app });
  });

  router.get('/updates', (req, res) => {
    const rawLimit = queryString(req.query.limit);
    let limit = 20;
    if (rawLimit !== undefined && rawLimit.trim() !== '') {
      const parsed = Number(rawLimit);
      if (Number.isFinite(parsed)) limit = Math.min(50, Math.max(1, Math.floor(parsed)));
    }

    const snap = loadCatalog(db);
    interface UpdateEntry {
      release: ReleaseRow;
      app: AppRow;
      item: {
        id: string;
        version: string;
        channel: ReleaseRow['channel'];
        title: string;
        notes: string;
        releasedAt: string;
        createdAt: string;
        app: { id: string; slug: string; name: string; icon: string | null; tagline: string; category: string };
        assetCount: number;
        platforms: Platform[];
      };
    }
    const entries: UpdateEntry[] = [];
    for (const row of snap.apps) {
      if (row.status !== 'published') continue;
      for (const release of snap.releasesByApp.get(row.id) ?? []) {
        const assets = snap.assetsByRelease.get(release.id) ?? [];
        const platformSet = new Set<Platform>(assets.map((asset) => asset.platform));
        entries.push({
          release,
          app: row,
          item: {
            id: release.id,
            version: release.version,
            channel: release.channel,
            title: release.title,
            notes: release.notes,
            releasedAt: release.released_at,
            createdAt: release.created_at,
            app: {
              id: row.id,
              slug: row.slug,
              name: row.name,
              icon: row.icon,
              tagline: row.tagline,
              category: row.category,
            },
            assetCount: assets.length,
            platforms: PLATFORMS.filter((platform) => platformSet.has(platform)),
          },
        });
      }
    }
    entries.sort((a, b) => {
      if (a.release.released_at !== b.release.released_at) return a.release.released_at < b.release.released_at ? 1 : -1;
      if (a.release.created_at !== b.release.created_at) return a.release.created_at < b.release.created_at ? 1 : -1;
      return (b.release.seq ?? 0) - (a.release.seq ?? 0);
    });
    res.json({ items: entries.slice(0, limit).map((entry) => entry.item) });
  });

  router.get('/download/:assetId', async (req, res) => {
    const assetId = String(req.params.assetId ?? '');
    const asset = getDownloadAsset(db, assetId);
    if (!asset || asset.app_status !== 'published') {
      throw notFound('ASSET_NOT_FOUND', '下载资源不存在或尚未发布');
    }
    const isHead = req.method === 'HEAD';

    if (asset.source_type === 'file') {
      const upload = asset.upload_id ? getUploadRow(db, asset.upload_id) : null;
      const filePath = upload ? safeUploadPath(config.uploadsDir, upload.stored_name) : null;
      if (!upload || !filePath) throw notFound('FILE_NOT_FOUND', '安装包文件不存在或已被清理');
      let stat;
      try {
        stat = await fsp.stat(filePath);
      } catch {
        throw notFound('FILE_NOT_FOUND', '安装包文件不存在或已被清理');
      }
      if (!stat.isFile()) throw notFound('FILE_NOT_FOUND', '安装包文件不存在或已被清理');

      const fileName = asset.file_name || upload.original_name || 'download';
      res.status(200);
      res.setHeader('Content-Type', 'application/octet-stream');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Content-Disposition', buildAttachmentDisposition(fileName));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      if (isHead) {
        res.end();
        return;
      }
      incrementDownload(db, asset.id);
      await streamFile(res, filePath);
      return;
    }

    if (asset.source_type === 'oss') {
      // OSS asset: sign a short-lived GET URL (attachment + original filename), count, then 302.
      // Signing happens BEFORE counting: a signing failure returns 500 OSS_SIGN_FAILED and never counts.
      const fileName = asset.file_name || 'download';
      if (!ctx.oss || !asset.oss_key) {
        ctx.errorLog(`[softdock] OSS download unavailable for asset ${asset.id}: ${ctx.oss ? 'missing object key' : 'OSS is not configured'}`);
        throw new ApiError(500, 'OSS_SIGN_FAILED', '生成下载链接失败，请稍后重试', null);
      }
      let signed: { url: string; expiresAt: string };
      try {
        signed = await ctx.oss.createDownloadUrl(asset.oss_key, fileName);
      } catch (err) {
        ctx.errorLog(`[softdock] OSS sign GET failed for asset ${asset.id}: ${err instanceof Error ? err.message : String(err)}`);
        throw new ApiError(500, 'OSS_SIGN_FAILED', '生成下载链接失败，请稍后重试', null);
      }
      if (!isHead) incrementDownload(db, asset.id);
      res.status(302);
      res.setHeader('Location', signed.url);
      res.setHeader('Cache-Control', 'no-store');
      res.end();
      return;
    }

    // External asset: 302 to the publisher-provided URL.
    let target: URL;
    try {
      target = new URL(asset.url ?? '');
    } catch {
      throw notFound('ASSET_NOT_FOUND', '下载资源不存在或尚未发布');
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      throw notFound('ASSET_NOT_FOUND', '下载资源不存在或尚未发布');
    }
    if (!isHead) incrementDownload(db, asset.id);
    res.status(302);
    res.setHeader('Location', target.toString());
    res.setHeader('Cache-Control', 'no-store');
    res.end();
  });

  router.get('/media/:uploadId', async (req, res) => {
    const uploadId = String(req.params.uploadId ?? '');
    const upload = getUploadRow(db, uploadId);
    if (!upload || upload.kind !== 'image') throw notFound('MEDIA_NOT_FOUND', '图片不存在');
    const type = imageTypeByMime(upload.mime);
    if (!type) throw notFound('MEDIA_NOT_FOUND', '图片不存在');
    const filePath = safeUploadPath(config.uploadsDir, upload.stored_name);
    if (!filePath) throw notFound('MEDIA_NOT_FOUND', '图片不存在');
    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch {
      throw notFound('MEDIA_NOT_FOUND', '图片不存在');
    }
    if (!stat.isFile()) throw notFound('MEDIA_NOT_FOUND', '图片不存在');

    res.status(200);
    res.setHeader('Content-Type', type.mime);
    res.setHeader('Content-Length', String(stat.size));
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline; filename="image"');
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    await streamFile(res, filePath);
  });

  return router;
}
