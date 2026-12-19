/**
 * Shared test helpers: isolated temp DATA_DIR + ephemeral-port server, a tiny
 * fetch wrapper with cookie/CSRF handling, and small binary fixtures.
 * Not a test file itself (not listed in the `test` script).
 */
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadConfig, type Config } from '../src/config.js';
import type { OssTransport } from '../src/oss.js';
import { createSoftDockServer, type SoftDockServer } from '../src/server.js';
import { FakeOss } from './fake-oss.js';

export const ADMIN_USERNAME = 'admin';
export const ADMIN_PASSWORD = 'test-password-123';
export const SESSION_COOKIE = 'softdock_session';

/** Dummy OSS env for tests (never real credentials). Enables OSS together with a FakeOss transport. */
export const TEST_OSS_ENV: Readonly<Record<string, string>> = Object.freeze({
  OSS_REGION: 'oss-cn-test',
  OSS_BUCKET: 'test-bucket',
  OSS_ACCESS_KEY_ID: 'test-access-key-id',
  OSS_ACCESS_KEY_SECRET: 'test-access-key-secret',
});

export interface TestServer {
  url: string;
  config: Config;
  db: SoftDockServer['db'];
  server: SoftDockServer;
  dataDir: string;
  logs: string[];
  close(): Promise<void>;
}

/**
 * Boot a server on 127.0.0.1 with an ephemeral port and a fresh temp DATA_DIR.
 * Demo seeding is off unless overridden; the admin password is fixed via env.
 */
export interface TestServerOptions {
  /** Injected OSS transport (tests pass a FakeOss). */
  ossTransport?: OssTransport | null;
}

export async function startTestServer(
  overrides: Record<string, string | undefined> = {},
  options: TestServerOptions = {},
): Promise<TestServer> {
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'softdock-test-'));
  const env: Record<string, string | undefined> = {
    NODE_ENV: 'test',
    DATA_DIR: dataDir,
    PORT: '0',
    HOST: '127.0.0.1',
    ADMIN_USERNAME,
    ADMIN_INITIAL_PASSWORD: ADMIN_PASSWORD,
    COOKIE_SECURE: 'false',
    SEED_DEMO: '0',
    ...overrides,
  };
  for (const key of Object.keys(env)) {
    if (env[key] === undefined) delete env[key];
  }
  const config = loadConfig(env);
  const logs: string[] = [];
  const server = await createSoftDockServer(config, {
    log: (line) => logs.push(line),
    errorLog: (line) => logs.push(line),
    sweeper: false,
    ossTransport: options.ossTransport ?? null,
  });
  return {
    url: server.url,
    config,
    db: server.db,
    server,
    dataDir,
    logs,
    async close() {
      await server.close();
      try {
        rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 50 });
      } catch {
        /* Windows can hold files briefly; temp dir cleanup is best effort */
      }
    },
  };
}

/** Run `fn` against a fresh server, always closing it and cleaning the temp dir. */
export async function withServer(
  fn: (t: TestServer) => Promise<void>,
  overrides: Record<string, string | undefined> = {},
  options: TestServerOptions = {},
): Promise<void> {
  const t = await startTestServer(overrides, options);
  try {
    await fn(t);
  } finally {
    await t.close();
  }
}

/**
 * Run `fn` against a server with OSS enabled (dummy OSS_* env + injected FakeOss).
 * The admin is already logged in; `client` is passed to `fn`.
 */
export async function withOssServer(
  fn: (t: TestServer, oss: FakeOss, client: AdminClient) => Promise<void>,
  envOverrides: Record<string, string | undefined> = {},
  fake: FakeOss = new FakeOss(),
): Promise<void> {
  await withServer(
    async (t) => {
      const client = await loginAs(t);
      await fn(t, fake, client);
    },
    { ...TEST_OSS_ENV, ...envOverrides },
    { ossTransport: fake },
  );
}

/* ------------------------------------------------------------------ */
/* HTTP helpers                                                        */
/* ------------------------------------------------------------------ */

export interface RequestOptions {
  body?: unknown;
  /** Raw request body; sent as-is (use for malformed JSON tests). */
  rawBody?: string | Buffer;
  form?: FormData;
  headers?: Record<string, string>;
  cookie?: string;
  csrf?: string;
  redirect?: 'manual' | 'follow';
}

export interface ApiResult {
  status: number;
  headers: Headers;
  text: string;
  json: any;
  buffer: Buffer;
}

export async function request(t: TestServer, method: string, apiPath: string, opts: RequestOptions = {}): Promise<ApiResult> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.cookie) headers.Cookie = opts.cookie;
  if (opts.csrf) headers['X-CSRF-Token'] = opts.csrf;

  let body: RequestInit['body'] | undefined;
  if (opts.form !== undefined) {
    body = opts.form;
  } else if (opts.rawBody !== undefined) {
    body = typeof opts.rawBody === 'string' ? opts.rawBody : new Uint8Array(opts.rawBody);
    if (!('Content-Type' in headers) && !('content-type' in headers)) headers['Content-Type'] = 'application/json';
  } else if (opts.body !== undefined) {
    if (!('Content-Type' in headers) && !('content-type' in headers)) headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }

  const res = await fetch(t.url + apiPath, { method, headers, body, redirect: opts.redirect ?? 'manual' });
  const buffer = Buffer.from(await res.arrayBuffer());
  const text = buffer.toString('utf8');
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, headers: res.headers, text, json, buffer };
}

export interface AdminClient {
  cookie: string;
  csrf: string;
  username: string;
}

export function sessionCookieFrom(res: ApiResult): string | null {
  const cookies = res.headers.getSetCookie();
  for (const cookie of cookies) {
    const pair = cookie.split(';')[0] ?? '';
    if (pair.startsWith(`${SESSION_COOKIE}=`) && pair.length > `${SESSION_COOKIE}=`.length) return pair;
  }
  return null;
}

export async function loginAs(
  t: TestServer,
  username: string = ADMIN_USERNAME,
  password: string = ADMIN_PASSWORD,
): Promise<AdminClient> {
  const res = await request(t, 'POST', '/api/admin/login', { body: { username, password } });
  if (res.status !== 200) throw new Error(`login failed: ${res.status} ${res.text}`);
  const cookie = sessionCookieFrom(res);
  if (!cookie) throw new Error('login did not set a session cookie');
  return { cookie, csrf: res.json.csrfToken, username };
}

/** Authenticated admin request: sends the cookie, plus X-CSRF-Token on mutating methods. */
export function adminRequest(
  t: TestServer,
  client: AdminClient,
  method: string,
  apiPath: string,
  opts: Omit<RequestOptions, 'cookie' | 'csrf'> = {},
): Promise<ApiResult> {
  const mutating = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(method.toUpperCase());
  return request(t, method, apiPath, { ...opts, cookie: client.cookie, csrf: mutating ? client.csrf : undefined });
}

/* ------------------------------------------------------------------ */
/* Fixtures                                                            */
/* ------------------------------------------------------------------ */

/** Valid 1×1 PNG. */
export const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

/** Valid 1×1 GIF. */
export const GIF_1X1 = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');

/** Minimal JPEG with a valid SOI/APP0/JFIF marker prefix. */
export const JPEG_TINY = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43,
  0x00, 0xff, 0xd9,
]);

/** Minimal WebP container (RIFF....WEBP + VP8 chunk header). */
export function webpFixture(): Buffer {
  const vp8 = Buffer.from([0x30, 0x01, 0x00, 0x9d, 0x01, 0x2a, 0x01, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const chunk = Buffer.concat([Buffer.from('VP8 ', 'latin1'), Buffer.from([vp8.length & 0xff, 0, 0, 0]), vp8]);
  const riffSize = 4 + chunk.length;
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(riffSize, 4);
  header.write('WEBP', 8, 'latin1');
  return Buffer.concat([header, chunk]);
}

/** Minimal AVIF `ftyp` box with major brand `avif` and compatible brands `mif1`/`avif`. */
export function avifFixture(): Buffer {
  const box = Buffer.alloc(24);
  box.writeUInt32BE(24, 0);
  box.write('ftyp', 4, 'latin1');
  box.write('avif', 8, 'latin1');
  box.writeUInt32BE(0, 12);
  box.write('mif1', 16, 'latin1');
  box.write('avif', 20, 'latin1');
  return box;
}

/** HEIC-style ftyp (major `heic`) — must be rejected (not AVIF). */
export function heicFixture(): Buffer {
  const box = Buffer.alloc(24);
  box.writeUInt32BE(24, 0);
  box.write('ftyp', 4, 'latin1');
  box.write('heic', 8, 'latin1');
  box.writeUInt32BE(0, 12);
  box.write('mif1', 16, 'latin1');
  box.write('heic', 20, 'latin1');
  return box;
}

export function makeForm(fields: Record<string, string>, file?: { data: Buffer | string; name: string; type?: string }, fieldName = 'file'): FormData {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.append(key, value);
  if (file) {
    const type = file.type ?? 'application/octet-stream';
    form.append(fieldName, new Blob([typeof file.data === 'string' ? Buffer.from(file.data) : new Uint8Array(file.data)], { type }), file.name);
  }
  return form;
}

export interface UploadedRecord {
  id: string;
  kind: 'image' | 'package';
  originalName: string;
  mime: string;
  size: number;
  sha256: string;
  createdAt: string;
  url: string | null;
}

/** Upload a file as admin and assert success; returns the Upload object. */
export async function uploadFile(
  t: TestServer,
  client: AdminClient,
  kind: 'image' | 'package',
  file: { data: Buffer | string; name: string; type?: string },
  extraFields: Record<string, string> = {},
): Promise<UploadedRecord> {
  const res = await adminRequest(t, client, 'POST', '/api/admin/uploads', {
    form: makeForm({ kind, ...extraFields }, file),
  });
  if (res.status !== 201) throw new Error(`upload failed: ${res.status} ${res.text}`);
  return res.json.upload as UploadedRecord;
}

/** A small, valid app payload for POST /api/admin/apps. */
export function appPayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    name: '测试应用 TestApp',
    slug: 'test-app',
    tagline: '一款用于自动化测试的示例应用',
    description: '## 简介\n\n这是测试应用的详细介绍。',
    category: '效率工具',
    tags: ['测试', '示例'],
    developer: '测试工作室',
    website: 'https://example.com/test-app',
    license: 'MIT',
    highlights: ['亮点一', '亮点二'],
    status: 'draft',
    featured: false,
    ...overrides,
  };
}

/** A valid external-only release payload. */
export function releasePayload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    version: '1.0.0',
    channel: 'stable',
    title: '首个版本',
    notes: '## 更新内容\n\n- 初始发布',
    releasedAt: '2026-01-15',
    assets: [
      { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', sourceType: 'external', url: 'https://example.com/downloads/test-app-1.0.0-win.exe' },
      { platform: 'macos', arch: 'arm64', label: 'macOS 安装包', sourceType: 'external', url: 'https://example.com/downloads/test-app-1.0.0-mac.dmg' },
    ],
    ...overrides,
  };
}

/** Create an app (default draft) and return its AppDetail id. */
export async function createApp(t: TestServer, client: AdminClient, overrides: Record<string, unknown> = {}): Promise<any> {
  const res = await adminRequest(t, client, 'POST', '/api/admin/apps', { body: appPayload(overrides) });
  if (res.status !== 201) throw new Error(`create app failed: ${res.status} ${res.text}`);
  return res.json.app;
}
