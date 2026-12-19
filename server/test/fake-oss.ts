/**
 * In-memory fake of the OSS transport for tests: no network, no credentials.
 * It records every signing/HEAD/DELETE call and lets tests simulate the browser
 * uploading an object (or not), OSS failures, etc.
 */
import type { OssHeadResult, OssTransport } from '../src/oss.js';

export interface FakeOssObject {
  body: Buffer;
  contentType: string;
}

export class FakeOss implements OssTransport {
  /** Objects that "exist" in the fake bucket, keyed by object key. */
  readonly objects = new Map<string, FakeOssObject>();
  readonly signPutCalls: Array<{ objectKey: string; contentType: string; expiresSeconds: number; now: Date }> = [];
  readonly signGetCalls: Array<{ objectKey: string; filename: string; expiresSeconds: number; now: Date }> = [];
  readonly headCalls: string[] = [];
  readonly deleteCalls: string[] = [];

  failSignPut = false;
  failSignGet = false;
  failHead = false;
  failDeleteAll = false;
  /** Object keys whose DELETE should fail (simulates transient OSS errors). */
  readonly failDeleteKeys = new Set<string>();

  baseUrl = 'https://fake-oss.test';

  /** Simulate the admin browser uploading bytes after a presigned PUT. */
  browserUpload(objectKey: string, data: Buffer | string, contentType = 'application/octet-stream'): void {
    this.objects.set(objectKey, { body: Buffer.isBuffer(data) ? Buffer.from(data) : Buffer.from(data), contentType });
  }

  resetCalls(): void {
    this.signPutCalls.length = 0;
    this.signGetCalls.length = 0;
    this.headCalls.length = 0;
    this.deleteCalls.length = 0;
  }

  async signPutUrl(
    objectKey: string,
    options: { contentType: string; expiresSeconds: number; now: Date },
  ): Promise<string> {
    if (this.failSignPut) throw new Error('fake OSS sign PUT failure');
    this.signPutCalls.push({ objectKey, ...options });
    return `${this.baseUrl}/${objectKey}?x-oss-signature=put-${this.signPutCalls.length}&x-oss-expires=${options.expiresSeconds}`;
  }

  async signGetUrl(
    objectKey: string,
    options: { filename: string; expiresSeconds: number; now: Date },
  ): Promise<string> {
    if (this.failSignGet) throw new Error('fake OSS sign GET failure');
    this.signGetCalls.push({ objectKey, ...options });
    const disposition = `attachment; filename*=UTF-8''${encodeURIComponent(options.filename)}`;
    return `${this.baseUrl}/${objectKey}?x-oss-signature=get-${this.signGetCalls.length}&x-oss-expires=${options.expiresSeconds}&response-content-disposition=${encodeURIComponent(disposition)}`;
  }

  async head(objectKey: string): Promise<OssHeadResult> {
    this.headCalls.push(objectKey);
    if (this.failHead) throw new Error('fake OSS HEAD failure');
    const object = this.objects.get(objectKey);
    if (!object) return { exists: false, contentLength: null };
    return { exists: true, contentLength: object.body.length };
  }

  async deleteObject(objectKey: string): Promise<void> {
    this.deleteCalls.push(objectKey);
    if (this.failDeleteAll || this.failDeleteKeys.has(objectKey)) throw new Error('fake OSS DELETE failure');
    // Deleting a missing object is a success (idempotent), like the real transport.
    this.objects.delete(objectKey);
  }
}
