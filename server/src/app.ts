/**
 * Express application assembly: security middleware, origin checks, API routes,
 * optional SPA static hosting and the JSON error envelope.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import express, { type NextFunction, type Request, type Response } from 'express';
import { LoginThrottle } from './auth.js';
import { formatMb, type Config } from './config.js';
import type { AppContext } from './context.js';
import { ApiError, errorEnvelope, forbidden, notFound } from './errors.js';
import { createAdminAppsRouter } from './routes/admin-apps.js';
import { createAdminAuthRouter } from './routes/admin-auth.js';
import { createAdminMiscRouter } from './routes/admin-misc.js';
import { createAdminOssRouter } from './routes/admin-oss.js';
import type { OssService } from './oss.js';
import { createAdminUploadsRouter } from './routes/admin-uploads.js';
import { createPublicRouter } from './routes/public.js';
import { createOriginPolicy, isOriginAllowed } from './security.js';
import { buildLlmsTxt, LLMS_CONTENT_TYPE } from './llms.js';
import { buildSitemapXml, SITEMAP_CONTENT_TYPE } from './sitemap.js';

function sendError(res: Response, status: number, code: string, message: string, details: unknown = null): void {
  res.status(status);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(JSON.stringify(errorEnvelope(code, message, details)));
}

function isStateChanging(method: string): boolean {
  return method === 'POST' || method === 'PUT' || method === 'PATCH' || method === 'DELETE';
}

function readErrorType(err: unknown): string | undefined {
  if (typeof err === 'object' && err !== null && 'type' in err) {
    const type = (err as { type?: unknown }).type;
    if (typeof type === 'string') return type;
  }
  return undefined;
}

function readMulterCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null) return null;
  const candidate = err as { name?: unknown; code?: unknown };
  if (candidate.name === 'MulterError' && typeof candidate.code === 'string') return candidate.code;
  return null;
}

/** Resolve the SPA directory: only when WEB_DIST is set, exists and contains index.html. */
export function resolveSpaDir(config: Config): { root: string; indexFile: string } | null {
  if (!config.webDist) return null;
  try {
    const stat = fs.statSync(config.webDist);
    if (!stat.isDirectory()) return null;
    const indexFile = path.join(config.webDist, 'index.html');
    if (!fs.statSync(indexFile).isFile()) return null;
    return { root: config.webDist, indexFile };
  } catch {
    return null;
  }
}

export interface AppDependencies {
  /** OSS service; null/undefined when OSS is not configured (or disabled for a test). */
  oss?: OssService | null;
  log?: (line: string) => void;
  errorLog?: (line: string) => void;
}

export function createApp(config: Config, db: DatabaseSync, deps: AppDependencies = {}): express.Express {
  const app = express();
  app.disable('x-powered-by');
  // Only trust X-Forwarded-* from a loopback reverse proxy (nginx on the same host).
  app.set('trust proxy', 'loopback');

  const originPolicy = createOriginPolicy(config.publicOrigin, config.allowedOrigins);
  const ctx: AppContext = {
    config,
    db,
    originPolicy,
    oss: deps.oss ?? null,
    log: deps.log ?? ((line: string) => console.log(line)),
    errorLog: deps.errorLog ?? ((line: string) => console.error(line)),
  };
  const throttle = new LoginThrottle();

  /* ------------------------- Global middleware ------------------------- */

  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
    next();
  });

  // State-changing requests with an Origin header must come from this host or a configured origin.
  app.use((req, _res, next) => {
    if (!isStateChanging(req.method.toUpperCase())) {
      next();
      return;
    }
    if (!isOriginAllowed(req.headers.origin, req.headers.host, originPolicy)) {
      next(forbidden('ORIGIN_FORBIDDEN', '请求来源不被允许'));
      return;
    }
    next();
  });

  /* ----------------------------- API routes ----------------------------- */

  app.use('/api', createPublicRouter(ctx));

  // JSON body parsing for admin endpoints (1mb limit). Public endpoints are body-less.
  app.use('/api/admin', express.json({ limit: '1mb', type: ['application/json', 'application/*+json'], strict: false }));

  app.use('/api/admin', createAdminAuthRouter(ctx, throttle));
  app.use('/api/admin', createAdminAppsRouter(ctx));
  app.use('/api/admin', createAdminUploadsRouter(ctx));
  app.use('/api/admin', createAdminOssRouter(ctx));
  app.use('/api/admin', createAdminMiscRouter(ctx));

  // Unknown /api/* (any method) → JSON 404 envelope, never HTML.
  app.use('/api', (_req, _res, next) => {
    next(notFound('NOT_FOUND', '接口不存在'));
  });

  /* ------------------------------ Sitemap ------------------------------ */

  // Public XML sitemap at /sitemap.xml (Nginx proxies this exact path to Node).
  // Generated per request from the DB; only published apps are listed.
  app.get('/sitemap.xml', (req, res) => {
    const host = req.get('host') ?? 'localhost';
    const requestOrigin = `${req.protocol}://${host}`;
    const xml = buildSitemapXml(db, config, requestOrigin);
    res.setHeader('Content-Type', SITEMAP_CONTENT_TYPE);
    res.setHeader('Cache-Control', 'no-cache');
    res.send(xml);
  });

  // llms.txt: dynamic Markdown site summary for LLMs / AI agents (Nginx proxies this exact path).
  app.get('/llms.txt', (req, res) => {
    const host = req.get('host') ?? 'localhost';
    const requestOrigin = `${req.protocol}://${host}`;
    const text = buildLlmsTxt(db, config, requestOrigin);
    res.setHeader('Content-Type', LLMS_CONTENT_TYPE);
    res.setHeader('Cache-Control', 'no-cache');
    res.send(text);
  });

  /* --------------------------- Optional SPA ---------------------------- */

  const spa = resolveSpaDir(config);
  if (spa) {
    const staticRoot = spa.root;
    const indexHtml = spa.indexFile;
    app.use(
      express.static(staticRoot, {
        index: false,
        dotfiles: 'ignore',
        redirect: false,
        cacheControl: false,
        fallthrough: true,
        setHeaders(res, filePath) {
          const rel = path.relative(staticRoot, filePath).split(path.sep).join('/');
          if (rel.startsWith('assets/')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          else if (rel === 'index.html') res.setHeader('Cache-Control', 'no-cache');
          else res.setHeader('Cache-Control', 'public, max-age=3600');
        },
      }),
    );
    // History fallback for non-/api GET/HEAD requests.
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtml, { cacheControl: false, dotfiles: 'deny' }, (err) => {
        if (err && !res.headersSent) next(err);
      });
    });
  }

  // Everything else (non-API unknown paths) → JSON 404 envelope.
  app.use((_req, _res, next) => {
    next(notFound('NOT_FOUND', '接口或页面不存在'));
  });

  /* --------------------------- Error handler --------------------------- */

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }

    if (err instanceof ApiError) {
      sendError(res, err.status, err.code, err.message, err.details);
      return;
    }

    const multerCode = readMulterCode(err);
    if (multerCode) {
      if (multerCode === 'LIMIT_FILE_SIZE') {
        const limitMb = Math.max(config.maxUploadMb, config.maxImageMb);
        sendError(
          res,
          413,
          'FILE_TOO_LARGE',
          `文件大小超过限制（最大 ${formatMb(limitMb)} MB）`,
          { maxUploadMb: config.maxUploadMb, maxImageMb: config.maxImageMb },
        );
        return;
      }
      const message =
        multerCode === 'LIMIT_UNEXPECTED_FILE'
          ? '上传请求无效：只支持单个 file 字段'
          : multerCode === 'LIMIT_FILE_COUNT'
            ? '一次只能上传一个文件'
            : multerCode === 'LIMIT_FIELD_VALUE' || multerCode === 'LIMIT_FIELD_KEY' || multerCode === 'LIMIT_FIELD_COUNT'
              ? '上传请求的表单字段过多或过长'
              : `上传请求无效（${multerCode}）`;
      sendError(res, 400, 'VALIDATION_ERROR', message, { code: multerCode, message });
      return;
    }

    const bodyErrorType = readErrorType(err);
    if (bodyErrorType === 'entity.parse.failed') {
      sendError(res, 400, 'INVALID_JSON', '请求体不是合法的 JSON', null);
      return;
    }
    if (bodyErrorType === 'entity.too.large') {
      sendError(res, 413, 'PAYLOAD_TOO_LARGE', '请求体过大（最大 1 MB）', null);
      return;
    }
    if (
      bodyErrorType === 'encoding.unsupported' ||
      bodyErrorType === 'charset.unsupported' ||
      bodyErrorType === 'request.size.invalid' ||
      bodyErrorType === 'request.aborted' ||
      bodyErrorType === 'entity.verify.failed'
    ) {
      sendError(res, 400, 'VALIDATION_ERROR', '请求体无法解析', null);
      return;
    }

    // Unexpected error: log server-side, never expose details to clients.
    const detail = err instanceof Error ? (err.stack ?? err.message) : String(err);
    console.error(`[softdock] error ${req.method} ${req.path}: ${detail}`);
    sendError(res, 500, 'INTERNAL_ERROR', '服务器内部错误，请稍后重试', null);
  });

  return app;
}
