/**
 * Upload storage engine (streaming to disk, SHA-256 on the fly) and image
 * magic-byte detection. Nothing here ever buffers a whole upload in memory.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import multer, { type StorageEngine } from 'multer';
import { ApiError } from './errors.js';
import type { Config } from './config.js';

/* ------------------------------------------------------------------ */
/* Image type detection                                                */
/* ------------------------------------------------------------------ */

export interface ImageType {
  type: 'png' | 'jpeg' | 'webp' | 'gif' | 'avif';
  mime: string;
  /** Canonical stored extension (no dot). */
  ext: string;
  /** Accepted client extensions (lowercase, with dot). */
  exts: string[];
  /** Accepted declared Content-Types for this detected type. */
  mimes: string[];
}

export const IMAGE_TYPES: readonly ImageType[] = Object.freeze([
  { type: 'png', mime: 'image/png', ext: 'png', exts: ['.png'], mimes: ['image/png'] },
  { type: 'jpeg', mime: 'image/jpeg', ext: 'jpg', exts: ['.jpg', '.jpeg'], mimes: ['image/jpeg', 'image/jpg', 'image/pjpeg'] },
  { type: 'webp', mime: 'image/webp', ext: 'webp', exts: ['.webp'], mimes: ['image/webp'] },
  { type: 'gif', mime: 'image/gif', ext: 'gif', exts: ['.gif'], mimes: ['image/gif'] },
  { type: 'avif', mime: 'image/avif', ext: 'avif', exts: ['.avif'], mimes: ['image/avif'] },
]);

/** Generic declared types that clients (curl, some HTTP libraries) send regardless of file kind. */
const GENERIC_DECLARED_MIMES = new Set(['', 'application/octet-stream', 'binary/octet-stream', 'application/x-unknown']);

export function normalizeMime(raw: string | undefined | null): string {
  if (typeof raw !== 'string') return '';
  const semi = raw.indexOf(';');
  return (semi >= 0 ? raw.slice(0, semi) : raw).trim().toLowerCase().slice(0, 120);
}

/** Detect an allowed raster image type from its leading bytes. SVG/HTML/anything else → null. */
export function detectImageType(buf: Buffer): ImageType | null {
  if (buf.length >= 8 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) {
    return IMAGE_TYPES[0] ?? null; // PNG
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return IMAGE_TYPES[1] ?? null; // JPEG
  }
  if (buf.length >= 6) {
    const sig = buf.toString('latin1', 0, 6);
    if (sig === 'GIF87a' || sig === 'GIF89a') return IMAGE_TYPES[3] ?? null; // GIF
  }
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    return IMAGE_TYPES[2] ?? null; // WebP
  }
  // AVIF: ISO Base Media File Format: [size:4]['ftyp'][major brand:4][minor version:4][compatible brands...]
  if (buf.length >= 16 && buf.toString('latin1', 4, 8) === 'ftyp') {
    const boxSize = buf.readUInt32BE(0);
    const end = boxSize === 0 ? buf.length : Math.min(Math.max(boxSize, 16), buf.length);
    const major = buf.toString('latin1', 8, 12);
    if (major === 'avif' || major === 'avis') return IMAGE_TYPES[4] ?? null;
    for (let offset = 16; offset + 4 <= end; offset += 4) {
      const brand = buf.toString('latin1', offset, offset + 4);
      if (brand === 'avif' || brand === 'avis') return IMAGE_TYPES[4] ?? null;
    }
  }
  return null;
}

/** Read the first bytes of a file and detect its image type. */
export async function detectImageTypeFromFile(filePath: string): Promise<ImageType | null> {
  const handle = await fs.open(filePath, 'r');
  try {
    const buf = Buffer.alloc(256);
    const { bytesRead } = await handle.read(buf, 0, buf.length, 0);
    return detectImageType(buf.subarray(0, bytesRead));
  } finally {
    await handle.close();
  }
}

function unsupported(message: string): ApiError {
  return new ApiError(415, 'UNSUPPORTED_MEDIA_TYPE', message, { message });
}

function extensionOf(filename: string): string {
  const base = filename.split(/[\\/]/).pop() ?? '';
  const dot = base.lastIndexOf('.');
  if (dot <= 0) return '';
  return base.slice(dot).toLowerCase();
}

/**
 * Validate that the client-declared filename extension and MIME type agree with
 * the magic-byte-detected image type. Throws 415 UNSUPPORTED_MEDIA_TYPE otherwise.
 */
export function validateDeclaredImage(originalName: string, declaredMime: string, detected: ImageType): void {
  const ext = extensionOf(originalName);
  if (!ext || !detected.exts.includes(ext)) {
    throw unsupported(`图片扩展名与文件内容不匹配，仅支持 ${detected.exts.join(' / ')}（检测到 ${detected.type.toUpperCase()}）`);
  }
  const mime = normalizeMime(declaredMime);
  if (!GENERIC_DECLARED_MIMES.has(mime) && !detected.mimes.includes(mime)) {
    throw unsupported(`图片 MIME 类型（${mime}）与文件内容不匹配，应为 ${detected.mime}`);
  }
}

/** Allowed MIME types → canonical extension, for serving stored images. */
export function imageTypeByMime(mime: string): ImageType | null {
  return IMAGE_TYPES.find((item) => item.mime === mime) ?? null;
}

/* ------------------------------------------------------------------ */
/* Streaming storage engine                                            */
/* ------------------------------------------------------------------ */

export interface StoredFileInfo {
  uploadId: string;
  tmpPath: string;
  size: number;
  sha256: string;
}

export type UploadedFile = Express.Multer.File & Partial<StoredFileInfo>;

async function rmForce(target: string): Promise<void> {
  try {
    await fs.rm(target, { force: true });
  } catch {
    /* best effort */
  }
}

/**
 * Multer storage engine: streams each upload to `<uploadsDir>/<uuid>.part`
 * (mode 0600), hashing incrementally. The route validates and renames it to
 * its final `<uuid>.<ext>` name. On any error/abort the partial file is removed.
 */
export function createUploadStorage(uploadsDir: string): StorageEngine {
  return {
    _handleFile(req, file, callback) {
      const uploadId = randomUUID();
      const tmpPath = path.join(uploadsDir, `${uploadId}.part`);
      const out = createWriteStream(tmpPath, { flags: 'wx', mode: 0o600 });
      const hash = createHash('sha256');
      let size = 0;
      let settled = false;
      let finished = false;
      let failure: Error | null = null;

      const settle = (err: Error | null, info?: StoredFileInfo): void => {
        if (settled) return;
        settled = true;
        if (err) {
          file.stream.unpipe(out);
          rmForce(tmpPath).then(
            () => callback(err),
            () => callback(err),
          );
          return;
        }
        callback(null, { path: tmpPath, ...info } as Partial<Express.Multer.File>);
      };

      const fail = (err: Error): void => {
        if (settled || failure) return;
        failure = err;
        file.stream.unpipe(out);
        out.destroy();
      };

      file.stream.on('data', (chunk: Buffer) => {
        hash.update(chunk);
        size += chunk.length;
      });
      file.stream.on('error', (err: Error) => fail(err));
      out.on('error', (err: Error) => {
        // Drain the source so busboy does not stall; multer will abort the request.
        file.stream.unpipe(out);
        file.stream.resume();
        fail(err);
      });
      out.on('finish', () => {
        finished = true;
        try {
          const sha256 = hash.digest('hex');
          settle(null, { uploadId, tmpPath, size, sha256 });
        } catch (err) {
          failure = err as Error;
          settle(err as Error);
        }
      });
      out.on('close', () => {
        if (finished || settled) return;
        settle(failure ?? new Error('upload aborted before completion'));
      });

      file.stream.pipe(out);
    },
    _removeFile(_req, file, callback) {
      const target = (file as UploadedFile).tmpPath ?? (file as Express.Multer.File).path;
      if (!target) {
        callback(null);
        return;
      }
      rmForce(target).then(
        () => callback(null),
        () => callback(null),
      );
    },
  };
}

/**
 * Resolve a stored upload name inside the uploads directory. Stored names are
 * always generated (`<uuid>.<ext>` or `<uuid>`); anything path-like is refused.
 */
export function safeUploadPath(uploadsDir: string, storedName: string): string | null {
  if (typeof storedName !== 'string' || !/^[0-9a-f-]{36}(?:\.[a-z0-9]{1,16})?$/i.test(storedName)) return null;
  if (storedName.includes('/') || storedName.includes('\\') || storedName.includes('..')) return null;
  const base = path.resolve(uploadsDir);
  const target = path.resolve(base, storedName);
  if (path.dirname(target) !== base) return null;
  return target;
}

/** Build the multer middleware used by POST /api/admin/uploads. */
export function createUploadMiddleware(config: Config): multer.Multer {
  const globalMaxBytes = Math.max(config.maxUploadBytes, config.maxImageBytes);
  return multer({
    storage: createUploadStorage(config.uploadsDir),
    defParamCharset: 'utf8',
    limits: {
      fileSize: globalMaxBytes,
      files: 1,
      fields: 8,
      fieldSize: 4096,
      parts: 12,
      fieldNameSize: 100,
    },
  });
}
