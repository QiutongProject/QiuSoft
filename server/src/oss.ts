/**
 * Aliyun OSS integration.
 *
 * `OssTransport` is the minimal set of OSS operations the server needs:
 * presign a browser `PUT`, presign a download `GET`, `HEAD` an object (complete
 * verification) and delete an object. The real implementation uses `ali-oss`;
 * tests inject a fake transport so no network or real credentials are needed.
 *
 * `OssService` adds our policy on top of a transport: TTLs from config, the
 * exact `Content-Type` bound into PUT signatures, and the attachment
 * `Content-Disposition` for downloads.
 *
 * AccessKey id/secret only ever live in `Config` and inside the ali-oss client.
 * They are never logged and never included in any API response.
 */
import OSS from 'ali-oss';
import type { Config } from './config.js';
import { buildAttachmentDisposition } from './security.js';

/** The browser must send exactly this Content-Type; it is part of the PUT signature. */
export const OSS_PUT_CONTENT_TYPE = 'application/octet-stream';

/** Network operations (HEAD/DELETE) against OSS must not hang requests indefinitely. */
const OSS_HTTP_TIMEOUT_MS = 15_000;

export interface OssHeadResult {
  exists: boolean;
  contentLength: number | null;
}

export interface OssTransport {
  /** Returns a presigned URL that allows `PUT` with exactly `contentType` until it expires. */
  signPutUrl(objectKey: string, options: { contentType: string; expiresSeconds: number; now: Date }): Promise<string>;
  /** Returns a presigned `GET` URL that makes OSS answer with an attachment Content-Disposition. */
  signGetUrl(objectKey: string, options: { filename: string; expiresSeconds: number; now: Date }): Promise<string>;
  /** HEAD the object; missing objects resolve to `{ exists: false }`, transport errors reject. */
  head(objectKey: string): Promise<OssHeadResult>;
  /** Delete the object; a missing object counts as success. */
  deleteObject(objectKey: string): Promise<void>;
}

export interface OssService {
  readonly bucket: string;
  createPutUrl(objectKey: string, now?: Date): Promise<{ url: string; expiresAt: string }>;
  createDownloadUrl(objectKey: string, filename: string, now?: Date): Promise<{ url: string; expiresAt: string }>;
  head(objectKey: string): Promise<OssHeadResult>;
  deleteObject(objectKey: string): Promise<void>;
}

function errorStatus(err: unknown): number | null {
  if (typeof err !== 'object' || err === null) return null;
  const candidate = err as { status?: unknown; statusCode?: unknown };
  if (typeof candidate.status === 'number') return candidate.status;
  if (typeof candidate.statusCode === 'number') return candidate.statusCode;
  return null;
}

function errorCode(err: unknown): string | null {
  if (typeof err !== 'object' || err === null) return null;
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

function isMissingObjectError(err: unknown): boolean {
  return errorStatus(err) === 404 || errorCode(err) === 'NoSuchKey' || errorCode(err) === 'NoSuchObject';
}

/** Real transport backed by ali-oss. Only constructed when OSS is enabled. */
export function createAliOssTransport(config: Config): OssTransport {
  if (!config.ossEnabled || !config.ossRegion || !config.ossBucket || !config.ossAccessKeyId || !config.ossAccessKeySecret) {
    throw new Error('OSS is not configured');
  }
  const client = new OSS({
    region: config.ossRegion,
    accessKeyId: config.ossAccessKeyId,
    accessKeySecret: config.ossAccessKeySecret,
    bucket: config.ossBucket,
    endpoint: config.ossEndpoint || undefined,
    secure: true,
    timeout: OSS_HTTP_TIMEOUT_MS,
  });
  // Downloads may use a custom domain (CNAME) bound to the bucket. `cname: true`
  // makes ali-oss put the custom host in the URL while keeping the canonical
  // resource `/bucket/object` in the signature. Uploads/HEAD/DELETE keep using
  // the default endpoint so enabling a domain never affects admin uploads.
  const downloadClient = config.ossCustomDomain
    ? new OSS({
        region: config.ossRegion,
        accessKeyId: config.ossAccessKeyId,
        accessKeySecret: config.ossAccessKeySecret,
        bucket: config.ossBucket,
        endpoint: config.ossCustomDomain,
        cname: true,
        secure: true,
        timeout: OSS_HTTP_TIMEOUT_MS,
      })
    : client;

  return {
    async signPutUrl(objectKey, { contentType, expiresSeconds }) {
      // The Content-Type is bound into the signature: the browser must send the exact same header.
      return String(
        client.signatureUrl(objectKey, {
          method: 'PUT',
          expires: expiresSeconds,
          'Content-Type': contentType,
        }),
      );
    },
    async signGetUrl(objectKey, { filename, expiresSeconds }) {
      const disposition = buildAttachmentDisposition(filename);
      return String(
        downloadClient.signatureUrl(objectKey, {
          expires: expiresSeconds,
          response: { 'content-disposition': disposition },
        }),
      );
    },
    async head(objectKey) {
      try {
        const result = await client.head(objectKey);
        const headers = (result?.res?.headers ?? {}) as Record<string, unknown>;
        const rawLength = headers['content-length'] ?? headers['Content-Length'];
        const parsed = rawLength === undefined || rawLength === null || rawLength === '' ? NaN : Number(rawLength);
        const contentLength = Number.isFinite(parsed) ? parsed : null;
        const exists = typeof result?.status === 'number' ? result.status >= 200 && result.status < 300 : contentLength !== null;
        return { exists, contentLength };
      } catch (err) {
        if (isMissingObjectError(err)) return { exists: false, contentLength: null };
        throw err;
      }
    },
    async deleteObject(objectKey) {
      try {
        await client.delete(objectKey);
      } catch (err) {
        // Deleting an object that no longer exists is success for our purposes (idempotent cleanup).
        if (isMissingObjectError(err)) return;
        throw err;
      }
    },
  };
}

/**
 * Build the OSS service, or null when OSS is disabled (any of the four required
 * env vars missing). `transportOverride` is used by tests; production passes none.
 */
export function createOssService(config: Config, transportOverride?: OssTransport | null): OssService | null {
  if (!config.ossEnabled) return null;
  const transport = transportOverride ?? createAliOssTransport(config);
  const bucket = config.ossBucket ?? '';

  return {
    bucket,
    async createPutUrl(objectKey, now = new Date()) {
      const expiresSeconds = config.ossUploadTtlSeconds;
      const url = await transport.signPutUrl(objectKey, { contentType: OSS_PUT_CONTENT_TYPE, expiresSeconds, now });
      return { url, expiresAt: new Date(now.getTime() + expiresSeconds * 1000).toISOString() };
    },
    async createDownloadUrl(objectKey, filename, now = new Date()) {
      const expiresSeconds = config.ossDownloadTtlSeconds;
      const url = await transport.signGetUrl(objectKey, { filename, expiresSeconds, now });
      return { url, expiresAt: new Date(now.getTime() + expiresSeconds * 1000).toISOString() };
    },
    head: (objectKey) => transport.head(objectKey),
    deleteObject: (objectKey) => transport.deleteObject(objectKey),
  };
}
