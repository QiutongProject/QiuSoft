/**
 * Helpers for OSS tests: run the browser-side upload flow (upload-url → fake
 * PUT → complete) against a test server and build OSS asset inputs.
 */
import { createHash } from 'node:crypto';
import { adminRequest, type AdminClient, type TestServer } from './helpers.js';
import type { FakeOss } from './fake-oss.js';

export function sha256Hex(data: Buffer | string): string {
  return createHash('sha256').update(data).digest('hex');
}

export interface UploadUrlResponse {
  id: string;
  objectKey: string;
  uploadUrl: string;
  method: string;
  headers: Record<string, string>;
  expiresAt: string;
}

/** Call POST /api/admin/oss/upload-url and assert 201; returns the upload ticket. */
export async function requestOssUploadUrl(
  t: TestServer,
  client: AdminClient,
  appId: string,
  fileName: string,
  size: number,
): Promise<UploadUrlResponse> {
  const res = await adminRequest(t, client, 'POST', '/api/admin/oss/upload-url', { body: { appId, fileName, size } });
  if (res.status !== 201) throw new Error(`upload-url failed: ${res.status} ${res.text}`);
  return res.json.upload as UploadUrlResponse;
}

/** Call POST /api/admin/oss/complete with the given sha256 (defaults to 64 zeros). */
export async function completeOssUpload(t: TestServer, client: AdminClient, uploadId: string, sha256: string = '0'.repeat(64)) {
  return adminRequest(t, client, 'POST', '/api/admin/oss/complete', { body: { uploadId, sha256 } });
}

export interface ReadyOssUpload {
  uploadId: string;
  objectKey: string;
  sha256: string;
  data: Buffer;
  fileName: string;
  /** Response body of the successful complete call. */
  completed: any;
}

/**
 * Full happy-path flow: upload-url → simulated browser PUT (Content-Type
 * application/octet-stream) → complete. Returns the ready upload.
 */
export async function createReadyOssUpload(
  t: TestServer,
  client: AdminClient,
  fake: FakeOss,
  options: { appId: string; fileName: string; data: Buffer | string; upload?: boolean },
): Promise<ReadyOssUpload> {
  const data = Buffer.isBuffer(options.data) ? Buffer.from(options.data) : Buffer.from(options.data);
  const ticket = await requestOssUploadUrl(t, client, options.appId, options.fileName, data.length);
  if (options.upload !== false) {
    fake.browserUpload(ticket.objectKey, data, ticket.headers['Content-Type'] ?? 'application/octet-stream');
  }
  const sha256 = sha256Hex(data);
  const res = await completeOssUpload(t, client, ticket.id, sha256);
  if (res.status !== 200) throw new Error(`complete failed: ${res.status} ${res.text}`);
  return { uploadId: ticket.id, objectKey: ticket.objectKey, sha256, data, fileName: options.fileName, completed: res.json };
}

/** Build an AssetInput for an OSS upload (extra fields allowed for override/negative tests). */
export function ossAssetInput(
  ossUploadId: string | undefined,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const input: Record<string, unknown> = {
    platform: 'windows',
    arch: 'x64',
    label: 'Windows 安装包（OSS）',
    sourceType: 'oss',
    ...overrides,
  };
  if (ossUploadId !== undefined) input.ossUploadId = ossUploadId;
  return input;
}

/** Convenience: a valid release payload with a single OSS asset (override version/assets as needed). */
export function ossReleasePayload(ossUploadId: string, overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: '1.0.0',
    channel: 'stable',
    title: 'OSS 版本',
    notes: '## 更新\n\n- 通过 OSS 分发的安装包',
    releasedAt: '2026-06-01',
    assets: [ossAssetInput(ossUploadId)],
    ...overrides,
  };
}
