/**
 * Admin upload endpoints: multipart upload (image / package) and unreferenced delete.
 */
import fsp from 'node:fs/promises';
import path from 'node:path';
import { Router, type Request, type RequestHandler, type Response } from 'express';
import { requireAuth, requireCsrf } from '../auth.js';
import { formatMb } from '../config.js';
import type { AppContext } from '../context.js';
import { ApiError, conflict, notFound, payloadTooLarge, validationError } from '../errors.js';
import { getUploadRow, isUploadReferenced, uploadRowToApi } from '../repo.js';
import { sanitizeOriginalName, sanitizePackageExtension } from '../security.js';
import {
  createUploadMiddleware,
  detectImageTypeFromFile,
  normalizeMime,
  safeUploadPath,
  validateDeclaredImage,
  type UploadedFile,
} from '../uploads.js';

function unsupportedMedia(message: string): ApiError {
  return new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', message, { message });
}

async function removeQuietly(target: string | null | undefined): Promise<void> {
  if (!target) return;
  try {
    await fsp.rm(target, { force: true });
  } catch {
    /* best effort */
  }
}

function isMulterLike(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const candidate = err as { name?: unknown; code?: unknown };
  return candidate.name === 'MulterError' && typeof candidate.code === 'string';
}

export function createAdminUploadsRouter(ctx: AppContext): Router {
  const router = Router();
  const { db, config } = ctx;
  const uploadMiddleware = createUploadMiddleware(config);
  const uploadSingle = uploadMiddleware.single('file');
  // Convert non-multer multipart/parser failures (truncated body, bad boundary, ...) to 400s;
  // MulterError instances and our own ApiErrors flow to the central error handler unchanged.
  const parseMultipart: RequestHandler = (req, res, next) => {
    uploadSingle(req, res, (err: unknown) => {
      if (!err) {
        next();
        return;
      }
      if (err instanceof ApiError || isMulterLike(err)) {
        next(err);
        return;
      }
      next(validationError('上传请求格式无效或已中断，请重试', 'file'));
    });
  };

  router.post('/uploads', requireAuth(ctx), requireCsrf(), parseMultipart, async (req: Request, res: Response) => {
    const file = req.file as UploadedFile | undefined;
    const body = (req.body ?? {}) as Record<string, unknown>;
    const kindRaw = typeof body.kind === 'string' ? body.kind.trim() : '';
    let renamedTo: string | null = null;

    try {
      if (kindRaw !== 'image' && kindRaw !== 'package') {
        throw validationError('kind 必须为 image 或 package', 'kind');
      }
      if (!file || !file.tmpPath || !file.uploadId || typeof file.size !== 'number' || typeof file.sha256 !== 'string') {
        throw validationError('请选择要上传的文件（multipart 字段名为 file）', 'file');
      }
      const kind = kindRaw;

      if (kind === 'image' && file.size > config.maxImageBytes) {
        throw payloadTooLarge('FILE_TOO_LARGE', `图片大小超过限制（最大 ${formatMb(config.maxImageMb)} MB）`, {
          maxImageMb: config.maxImageMb,
        });
      }
      if (kind === 'package' && file.size > config.maxUploadBytes) {
        throw payloadTooLarge('FILE_TOO_LARGE', `文件大小超过限制（最大 ${formatMb(config.maxUploadMb)} MB）`, {
          maxUploadMb: config.maxUploadMb,
        });
      }

      const originalName = sanitizeOriginalName(file.originalname ?? '');
      if (!originalName) throw validationError('文件名不能为空或无效', 'file');

      let storedExt = '';
      let mime: string;
      if (kind === 'image') {
        const detected = await detectImageTypeFromFile(file.tmpPath);
        if (!detected) {
          throw unsupportedMedia('不支持的图片类型：仅支持 PNG、JPEG、WebP、GIF、AVIF，且文件内容必须与扩展名一致');
        }
        validateDeclaredImage(originalName, file.mimetype ?? '', detected);
        storedExt = detected.ext;
        mime = detected.mime;
      } else {
        storedExt = sanitizePackageExtension(originalName);
        mime = normalizeMime(file.mimetype) || 'application/octet-stream';
      }

      const storedName = storedExt ? `${file.uploadId}.${storedExt}` : file.uploadId;
      const finalPath = path.join(config.uploadsDir, storedName);
      await fsp.rename(file.tmpPath, finalPath);
      renamedTo = finalPath;

      const createdAt = new Date().toISOString();
      db.prepare(
        'INSERT INTO uploads (id, kind, original_name, mime, size, sha256, stored_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      ).run(file.uploadId, kind, originalName, mime, file.size, file.sha256, storedName, createdAt);
      renamedTo = null; // committed; do not clean up the final file on later errors

      const upload = uploadRowToApi({
        id: file.uploadId,
        kind,
        original_name: originalName,
        mime,
        size: file.size,
        sha256: file.sha256,
        stored_name: storedName,
        created_at: createdAt,
      });
      res.status(201).json({ upload });
    } catch (err) {
      // Clean up the partial temp file and, if we renamed but failed before commit, the final file.
      await removeQuietly(file?.tmpPath ?? file?.path);
      await removeQuietly(renamedTo);
      throw err;
    }
  });

  router.delete('/uploads/:id', requireAuth(ctx), requireCsrf(), async (req, res) => {
    const id = String(req.params.id ?? '');
    const upload = getUploadRow(db, id);
    if (!upload) throw notFound('UPLOAD_NOT_FOUND', '上传文件不存在');
    if (isUploadReferenced(db, { id: upload.id, kind: upload.kind })) {
      throw conflict('UPLOAD_IN_USE', '该上传文件正在被下载资源、软件图标或截图引用，无法删除', null);
    }
    db.prepare('DELETE FROM uploads WHERE id = ?').run(id);
    const filePath = safeUploadPath(config.uploadsDir, upload.stored_name);
    if (filePath) {
      try {
        await fsp.rm(filePath, { force: true });
      } catch (err) {
        console.error(`[softdock] failed to remove upload file ${upload.id}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    res.json({ ok: true });
  });

  return router;
}
