/**
 * Admin OSS endpoints:
 *   POST /api/admin/oss/upload-url  → 201 { upload: { id, objectKey, uploadUrl, method, headers, expiresAt } }
 *   POST /api/admin/oss/complete    → 200 { upload: { id, kind, provider, originalName, size, sha256, objectKey, createdAt } }
 *
 * Both require a session, CSRF and (when present) an allowed Origin; the origin
 * check runs globally. When OSS is not configured every /api/admin/oss/*
 * endpoint answers 503 OSS_NOT_CONFIGURED (after auth/CSRF, so unauthenticated
 * callers still get 401/403). Object keys are generated here and never accepted
 * from the client.
 */
import { randomUUID } from 'node:crypto';
import { Router, type RequestHandler } from 'express';
import { requireAuth, requireCsrf } from '../auth.js';
import { formatMb } from '../config.js';
import type { AppContext } from '../context.js';
import { ApiError, conflict, notFound, payloadTooLarge, validationError } from '../errors.js';
import { OSS_PUT_CONTENT_TYPE, type OssHeadResult } from '../oss.js';
import { getAppRow, getOssUploadRow, ossUploadCompleteApi } from '../repo.js';
import { sanitizeOriginalName, sanitizePackageExtension } from '../security.js';
import { expectPlainObject } from '../validation.js';

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function createAdminOssRouter(ctx: AppContext): Router {
  const router = Router();

  const ossConfigured: RequestHandler = (_req, _res, next) => {
    if (!ctx.oss) {
      next(new ApiError(503, 'OSS_NOT_CONFIGURED', 'OSS 存储未配置，暂时无法使用', null));
      return;
    }
    next();
  };

  router.post('/oss/upload-url', requireAuth(ctx), requireCsrf(), ossConfigured, async (req, res) => {
    const oss = ctx.oss;
    if (!oss) throw new ApiError(503, 'OSS_NOT_CONFIGURED', 'OSS 存储未配置，暂时无法使用', null);

    const body = expectPlainObject(req.body);
    const { appId, fileName, size } = body;

    if (typeof appId !== 'string' || appId.trim() === '') throw validationError('appId 为必填项', 'appId');
    const app = getAppRow(ctx.db, appId.trim());
    if (!app) throw notFound('APP_NOT_FOUND', '软件不存在');

    if (typeof fileName !== 'string') throw validationError('文件名必须是字符串', 'fileName');
    const rawName = fileName.trim();
    if (rawName.length < 1) throw validationError('文件名不能为空', 'fileName');
    if (rawName.length > 255) throw validationError('文件名不能超过 255 个字符', 'fileName');
    const originalName = sanitizeOriginalName(rawName, 255);
    if (!originalName) throw validationError('文件名无效', 'fileName');
    // AliCloud OSS forbids distributing APK objects through the default
    // *.aliyuncs.com endpoint (ApkDownloadForbidden). APKs may use OSS only
    // when a custom download domain (OSS_CUSTOM_DOMAIN) is configured; otherwise
    // keep them on first-party local storage.
    if (/\.apk$/i.test(originalName) && !ctx.config.ossCustomDomain) {
      throw validationError(
        '阿里云 OSS 默认域名不支持分发 APK 文件，请改用「上传安装包」（本地存储），或配置 OSS_CUSTOM_DOMAIN 绑定自定义域名后再使用 OSS。',
        'fileName',
      );
    }

    if (typeof size !== 'number' || !Number.isFinite(size) || !Number.isInteger(size)) {
      throw validationError('size 必须是整数（字节）', 'size');
    }
    if (size < 1) throw validationError('文件大小必须大于 0', 'size');
    if (size > ctx.config.maxUploadBytes) {
      throw payloadTooLarge('FILE_TOO_LARGE', `文件大小超过限制（最大 ${formatMb(ctx.config.maxUploadMb)} MB）`, {
        maxUploadMb: ctx.config.maxUploadMb,
      });
    }

    // Server-generated upload id + object key. Clients can never influence the key.
    const uploadId = randomUUID();
    const ext = sanitizePackageExtension(originalName);
    const objectKey = `releases/${app.id}/${uploadId}${ext ? `.${ext}` : ''}`;
    const now = new Date();

    let signed: { url: string; expiresAt: string };
    try {
      signed = await oss.createPutUrl(objectKey, now);
    } catch (err) {
      ctx.errorLog(`[softdock] OSS sign PUT failed for upload ${uploadId}: ${errorMessage(err)}`);
      throw new ApiError(500, 'OSS_SIGN_FAILED', '生成上传链接失败，请稍后重试', null);
    }

    const createdAt = now.toISOString();
    try {
      ctx.db
        .prepare(
          `INSERT INTO oss_uploads (id, app_id, object_key, original_name, size, sha256, status, created_at, completed_at)
           VALUES (?, ?, ?, ?, ?, NULL, 'pending', ?, NULL)`,
        )
        .run(uploadId, app.id, objectKey, originalName, size, createdAt);
    } catch (err) {
      ctx.errorLog(`[softdock] failed to insert pending OSS upload ${uploadId}: ${errorMessage(err)}`);
      throw err;
    }

    res.status(201).json({
      upload: {
        id: uploadId,
        objectKey,
        uploadUrl: signed.url,
        method: 'PUT',
        headers: { 'Content-Type': OSS_PUT_CONTENT_TYPE },
        expiresAt: signed.expiresAt,
      },
    });
  });

  router.post('/oss/complete', requireAuth(ctx), requireCsrf(), ossConfigured, async (req, res) => {
    const oss = ctx.oss;
    if (!oss) throw new ApiError(503, 'OSS_NOT_CONFIGURED', 'OSS 存储未配置，暂时无法使用', null);

    const body = expectPlainObject(req.body);
    const { uploadId, sha256 } = body;

    if (typeof uploadId !== 'string' || uploadId.trim() === '') throw validationError('uploadId 为必填项', 'uploadId');
    if (typeof sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(sha256)) {
      throw validationError('sha256 必须是 64 位小写十六进制字符串', 'sha256');
    }

    const row = getOssUploadRow(ctx.db, uploadId.trim());
    if (!row) throw notFound('OSS_UPLOAD_NOT_FOUND', 'OSS 上传不存在');

    // Idempotent: an already-ready upload is returned as-is (no second HEAD, stored sha256 kept).
    if (row.status === 'ready') {
      res.json({ upload: ossUploadCompleteApi(row) });
      return;
    }

    let head: OssHeadResult;
    try {
      head = await oss.head(row.object_key);
    } catch (err) {
      ctx.errorLog(`[softdock] OSS HEAD failed for upload ${row.id}: ${errorMessage(err)}`);
      throw new ApiError(500, 'OSS_REQUEST_FAILED', 'OSS 服务暂时不可用，请稍后重试', null);
    }

    if (!head.exists || head.contentLength === null || head.contentLength !== Number(row.size)) {
      throw conflict('OSS_UPLOAD_INCOMPLETE', 'OSS 对象不存在或大小与声明不一致，请重新上传', null);
    }

    const completedAt = new Date().toISOString();
    ctx.db
      .prepare("UPDATE oss_uploads SET sha256 = ?, status = 'ready', completed_at = ? WHERE id = ? AND status = 'pending'")
      .run(sha256, completedAt, row.id);

    const updated = getOssUploadRow(ctx.db, row.id);
    if (!updated) throw notFound('OSS_UPLOAD_NOT_FOUND', 'OSS 上传不存在');
    res.json({ upload: ossUploadCompleteApi(updated) });
  });

  return router;
}
