# QiuSoft Server

Backend for **QiuSoft** — an Express 5 + `node:sqlite` API server, bundled with
esbuild into a single ESM file (`dist/index.mjs`) that runs on Node's built-ins
only (express, multer and ali-oss are bundled in). Installer packages can come
from three sources: local uploads (`file`), external links (`external`) or
**Aliyun OSS** (`oss`, direct browser upload + signed download). The API
contract lives in [`../docs/API.md`](../docs/API.md); this file covers running,
building, configuration and implementation notes.

## Requirements

- Node.js **>= 22.13** (uses the built-in `node:sqlite` module; tested on Node 24,
  target runtime Node 22.23). Node 22.5–22.12 need `--experimental-sqlite`, so
  use 22.13+.
- pnpm 12 (workspace root).

## Quick start

```bash
# from the repository root
pnpm install

# development (tsx watch, reads env from your shell)
ADMIN_INITIAL_PASSWORD=dev-password-123 SEED_DEMO=1 pnpm --filter @softdock/server dev

# production bundle
pnpm --filter @softdock/server build        # -> server/dist/index.mjs
SEED_DEMO=1 ADMIN_INITIAL_PASSWORD=dev-password-123 node server/dist/index.mjs
```

The server does **not** auto-load `.env` files; export variables in your shell
or process manager. See [`.env.example`](./.env.example) for every variable.

The built bundle is self-contained: copy `server/dist/index.mjs` to a server with
Node 22.13+ and run it from any directory as long as `DATA_DIR` is absolute
(and `WEB_DIST`, if used, is absolute too). No `node_modules` needed at runtime.

### Scripts

| Script | What it does |
| --- | --- |
| `pnpm --filter @softdock/server dev` | `tsx watch src/index.ts` |
| `pnpm --filter @softdock/server build` | esbuild bundle → `dist/index.mjs` (bundles express/multer/ali-oss; keeps `node:sqlite` external) |
| `pnpm --filter @softdock/server start` | `node dist/index.mjs` |
| `pnpm --filter @softdock/server test` | `node --import tsx --test test/*.test.ts` (60 tests, temp `DATA_DIR`, ephemeral ports, fake OSS transport — no network) |
| `pnpm --filter @softdock/server typecheck` | `tsc --noEmit` (src + tests) |

> **pnpm 12 note:** pnpm may report `ERR_PNPM_IGNORED_BUILDS` for esbuild's
> postinstall script on a fresh install. The build still works (the platform
> binary comes from `@esbuild/win32-x64` / `@esbuild/linux-x64` optional deps),
> but to silence it add `onlyBuiltDependencies: [esbuild]` to
> `pnpm-workspace.yaml` (root-level config, maintained by the project lead).

## Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `PORT` | `3210` | `0` picks an ephemeral port |
| `HOST` | `127.0.0.1` | bind address |
| `DATA_DIR` | `./data` | holds `softdock.db` (+ WAL) and `uploads/`; absolute path recommended |
| `WEB_DIST` | unset | if it exists and contains `index.html`, serve the SPA + history fallback |
| `PUBLIC_ORIGIN` | unset | e.g. `https://fly117.top`; always allowed as an Origin |
| `ALLOWED_ORIGINS` | unset | comma-separated extra origins (e.g. a dev frontend) |
| `ADMIN_USERNAME` | `admin` | used only when `admins` is empty |
| `ADMIN_INITIAL_PASSWORD` | unset | used only when `admins` is empty |
| `SESSION_TTL_DAYS` | `7` | decimals allowed; cookie `Max-Age` = TTL |
| `COOKIE_SECURE` | `auto` | `auto` = Secure when `NODE_ENV=production`; else `true`/`false` |
| `MAX_UPLOAD_MB` | `2048` | package limit (decimals allowed) |
| `MAX_IMAGE_MB` | `8` | image limit |
| `SEED_DEMO` | unset | `1`/`true` → seed demo catalog only when DB has zero apps & zero releases |
| `NODE_ENV` | `development` | `production` enables Secure cookies (auto), generated bootstrap password, and is flagged in demo-seed logs |
| `OSS_REGION` | unset | **required for OSS**, e.g. `oss-cn-beijing` |
| `OSS_BUCKET` | unset | **required for OSS**, e.g. `qiusoft-releases-example` (must stay private) |
| `OSS_ACCESS_KEY_ID` | unset | **required for OSS**; RAM sub-account id, never logged/returned |
| `OSS_ACCESS_KEY_SECRET` | unset | **required for OSS**; never logged/returned |
| `OSS_ENDPOINT` | derived | optional endpoint host; default `oss-<region>.aliyuncs.com`, or `<region>.aliyuncs.com` when `OSS_REGION` already starts with `oss-` (e.g. `oss-cn-beijing` → `oss-cn-beijing.aliyuncs.com`) |
| `OSS_CUSTOM_DOMAIN` | unset | optional CNAME host bound to the bucket (e.g. `oss.example.com`; no scheme/path/port). When set: download GET URLs are signed for this host, and `.apk` uploads to OSS are allowed (Aliyun forbids APK downloads on the default endpoint). Uploads/HEAD/DELETE keep using `OSS_ENDPOINT`. Must have DNS + a valid HTTPS certificate configured before enabling |
| `OSS_UPLOAD_TTL_SECONDS` | `1800` | lifetime of presigned upload `PUT` URLs (1..604800) |
| `OSS_DOWNLOAD_TTL_SECONDS` | `300` | lifetime of presigned download `GET` URLs (1..604800) |

OSS is **enabled iff** all four required variables are non-empty; `GET
/api/admin/session` then returns `oss: { enabled: true, apkEnabled: <true iff OSS_CUSTOM_DOMAIN is set> }` and `/api/admin/oss/*`
works. Otherwise `oss.enabled` is false and those endpoints answer 503
`OSS_NOT_CONFIGURED`. `OSS_ENDPOINT` and the TTLs are optional extras.

### First-boot admin

When the `admins` table is empty on boot:

- `ADMIN_INITIAL_PASSWORD` set → that password is used (never logged).
- Production, unset → a 24-char random password is generated and printed **once**
  to stdout: `[softdock] bootstrap admin username=admin password=…`. Store it
  immediately; only the scrypt hash is kept in the DB.
- Non-production, unset → password `softdock-dev` is used and a warning is logged.

Once an admin exists, `ADMIN_USERNAME` / `ADMIN_INITIAL_PASSWORD` are ignored
(they never overwrite an existing account). Change the password via
`POST /api/admin/change-password` (revokes all other sessions).

### Demo seed (`SEED_DEMO=1`)

`src/seed-demo.ts` inserts a fictional catalog **only** when `SEED_DEMO` is
truthy (`1` or `true`) **and** the DB has zero apps and zero releases. It never
runs by default and never in production unless `SEED_DEMO=1` is set explicitly
(the log line says so). Seeding is idempotent and creates **no uploads / binary
files**.

- 4 published fictional apps: `inknote` (featured, 5 platforms), `framesmith`
  (Windows/macOS), `portsentry` (Windows/macOS/Linux), `tidefocus`
  (Windows/macOS/Android/iOS). Icons are `null`; no screenshots.
- 12 releases (stable + beta), 35 external assets on
  `https://example.com/softdock-demo/<slug>/<version>/<file>`.
- `latestRelease` showcases the "stable preferred" rule: e.g. `inknote` has a
  newer `3.3.0-beta.1` but `latestRelease` is `3.2.0`; `tidefocus` has a beta
  released today but `latestRelease` is `1.0.0`.
- 3859 seeded `download_events` spread deterministically over the last 21 UTC
  days (more weight on the last 7), matching each asset's `downloads` counter,
  so stats/`AppSummary.downloads` look alive (~1928 in the last 7 days at seed
  time) without any fake uploads.

## Data layout & schema

```
DATA_DIR/
  softdock.db (+ -wal, -shm)   # WAL, foreign_keys=ON, busy_timeout=5000
  uploads/
    <uuid>.<ext>               # finalized uploads
    <uuid>.part                # in-flight uploads (sweeper removes stale >24h)
```

Tables: `admins`, `sessions`, `settings`, `apps`, `releases`, `assets`,
`uploads`, `oss_uploads`, `download_events`, with unique `apps.slug`, unique
`(releases.app_id, version)`, unique `oss_uploads.object_key`, indexes on all FK
lookups and event day/asset. Schema creation is idempotent (`CREATE TABLE IF
NOT EXISTS`) on every boot.

- `assets.source_type` allows `'file' | 'external' | 'oss'`; OSS assets carry
  `oss_key` (the OSS object key, server-chosen, never exposed by the API) and
  `oss_upload_id` (`REFERENCES oss_uploads(id) ON DELETE RESTRICT`).
- `oss_uploads` rows: `id, app_id, object_key UNIQUE, original_name, size,
  sha256 (NULL while pending), status ('pending'|'ready'), created_at,
  completed_at`. `app_id` deliberately has **no FK**: deleting an app must not
  cascade-delete these rows, so a failed OSS object delete can be retried by the
  sweeper (rows then point at a deleted app id and are cleaned once the object
  is gone).
- **Legacy migration (`PRAGMA user_version` 0 → 2):** databases created before
  OSS have `assets` with `CHECK (source_type IN ('file','external'))` and no
  `oss_*` columns. On boot `migrateAssetsTable()` detects that structurally
  (table columns + CHECK in `sqlite_master`), creates `assets__migrating` with
  the new definition, copies every row in `rowid` order, drops the old table,
  renames, recreates indexes and bumps `user_version`. It runs with
  `PRAGMA foreign_keys = OFF` (outside the transaction) so `DROP TABLE assets`
  does not cascade into `download_events`; row counts and a
  `PRAGMA foreign_key_check` are verified before `COMMIT`, and any failure rolls
  the whole migration back. Migrated rows keep `oss_key`/`oss_upload_id = NULL`;
  old file/external assets, download counters, events, ids and `rowid` order are
  preserved. Running it again (or on a fresh DB) is a no-op.

## Implementation notes

### Auth, sessions, CSRF, origin

- Passwords: scrypt (`N=16384, r=8, p=1`, 64-byte key, 16-byte random salt),
  stored as `scrypt$N$r$p$saltHex$keyHex`; verified with `timingSafeEqual`.
  Unknown usernames still burn an equivalent scrypt against a dummy hash.
- Sessions: 32 random bytes hex in the `softdock_session` cookie; only
  `sha256(token)` is stored in `sessions`. Cookie is `HttpOnly; SameSite=Lax;
  Path=/; Max-Age=<ttl>` (+ `Secure` per `COOKIE_SECURE`). Sliding expiry is not
  used; expired sessions are rejected and cleaned up opportunistically.
- CSRF: every mutating admin request needs `X-CSRF-Token` equal to the
  session-bound token (constant-time compare). `POST /api/admin/logout` with a
  valid session but bad CSRF → 403; without a valid session it still clears the
  cookie and returns `{ ok: true }`.
- Origin check (all state-changing requests, before routing): if `Origin` is
  present it must normalize to the request's own `http(s)://<Host>`, or
  `PUBLIC_ORIGIN`, or an `ALLOWED_ORIGINS` entry; otherwise 403
  `ORIGIN_FORBIDDEN`. Requests with no `Origin` (curl, server-to-server) pass;
  CSRF still protects admin mutations. `Origin: null` is rejected.
- Login throttle: in-memory, per client IP, 8 failed logins in a rolling 10
  minutes. The 9th attempt → 429 `TOO_MANY_ATTEMPTS` with `Retry-After` seconds
  (even with the correct password) until the oldest failure ages out; a
  successful login clears the counter. Only actual bad-credential failures count
  (400s and 403s do not). `app.set('trust proxy', 'loopback')` lets a loopback
  reverse proxy supply the client IP via `X-Forwarded-For` without trusting
  arbitrary clients.
- Security headers on every response: `X-Content-Type-Options: nosniff`,
  `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`,
  `Permissions-Policy`. `X-Powered-By` disabled. No CSP is set (the SPA may use
  inline styles / theme bootstrapping; add one at the proxy if desired).
- JSON body limit `1mb` (admin endpoints only, so unknown `/api/*` always yields
  a 404 JSON envelope). Malformed JSON → 400 `INVALID_JSON`; oversized JSON →
  413 `PAYLOAD_TOO_LARGE`. Non-object JSON bodies reach validation → 400
  `VALIDATION_ERROR`.

### Uploads

- `POST /api/admin/uploads` (multipart, field `file`, field `kind` =
  `image|package`). Parsing happens **after** auth + CSRF, so unauthenticated
  requests never write to disk.
- Custom multer storage engine streams straight to
  `uploads/<uuid>.part` (mode `0600`) while hashing SHA-256 incrementally — no
  whole-file buffering, suitable for 2 GB packages. Multer's `fileSize` limit is
  `max(MAX_UPLOAD_MB, MAX_IMAGE_MB)`; the per-kind limit is enforced right after
  parsing. On `LIMIT_FILE_SIZE` → 413 `FILE_TOO_LARGE` with the limit in the
  message. Partial/aborted uploads are removed by multer's abort cleanup and by
  our own error cleanup; stale `.part` files older than 24 h are swept.
- Images: magic-byte detection for PNG, JPEG, WebP, GIF, AVIF (`ftyp` major or
  compatible brand `avif`/`avis`). Extension (`.png`/`.jpg`/`.jpeg`/`.webp`/
  `.gif`/`.avif`) must match the detected type, and the declared MIME must
  either match it or be absent/generic (`application/octet-stream` et al., as
  sent by curl). SVG/HTML/HEIC or any mismatch → 415 `UNSUPPORTED_MEDIA_TYPE`.
  Stored extension and `mime` are canonicalized from the detected type.
- Packages: any content with a non-empty filename (zero-byte allowed). Stored
  extension = original last extension, lowercased, `[a-z0-9]` only, max 16 chars,
  else none; stored name is `<uuid>[.<ext>]`. `originalName` is reduced to a
  basename with control characters stripped (max 200 chars). The declared MIME is
  kept for display only — downloads always use `application/octet-stream`.
- `DELETE /api/admin/uploads/:id` refuses (409 `UPLOAD_IN_USE`) while referenced
  by an asset, an app `icon`, or an app `screenshots` entry; otherwise removes
  row + file.

### Downloads & media

- `GET|HEAD /api/download/:assetId`: only assets of a release of a published app
  (draft/unpublished/unknown → 404 `ASSET_NOT_FOUND`). File assets stream from
  `uploads/<stored_name>` with `Content-Type: application/octet-stream`,
  `Content-Length`, `Cache-Control: no-store`, `nosniff`, and
  `Content-Disposition: attachment; filename="<ascii fallback>";
  filename*=UTF-8''<encoded>`. External assets → 302 with a normalized
  `Location`. Missing file / tampered `stored_name` → 404 `FILE_NOT_FOUND`.
- **OSS assets** (`sourceType: "oss"`): `GET` first asks OSS for a short-lived
  signed `GET` URL (TTL `OSS_DOWNLOAD_TTL_SECONDS`, default 300 s) that carries
  `response-content-disposition: attachment; filename="<ascii fallback>";
  filename*=UTF-8''<encoded original name>`; only after signing succeeds does it
  increment counters and answer `302` with `Location: <signed URL>` +
  `Cache-Control: no-store`. A signing failure (or OSS being disabled while OSS
  assets exist) returns 500 `OSS_SIGN_FAILED` and never increments. `HEAD`
  returns the same 302 without counting. Draft/unpublished apps still 404.
  Object keys are never exposed by the API.
- Counters: a successful `GET` (after the file is confirmed present, or the OSS
  URL is signed) increments `assets.downloads` and inserts a `download_events`
  row in one transaction, so `/api/admin/stats` and `AppSummary.downloads` stay
  consistent. `HEAD` never increments. Failed requests never increment.
- `GET|HEAD /api/media/:uploadId`: only `kind = "image"` uploads → inline bytes
  with `Cache-Control: public, max-age=31536000, immutable`, `nosniff`,
  `Content-Disposition: inline; filename="image"`; anything else → 404
  `MEDIA_NOT_FOUND`. SVG/HTML can never be stored or served.
- Stored names are validated against `^<uuid>(.<1-16 alnum>)?$` and resolved
  inside `DATA_DIR/uploads` before any filesystem access (defense in depth
  against a tampered DB).

### Releases & assets (`PUT` semantics)

- `POST` creates the release and its assets (`sortOrder` = array index). File
  assets require `uploadId` (kind `package`); external assets require an http(s)
  `url`. `fileName`/`size`/`sha256` come from the upload, `null` for external.
- `PUT /api/admin/releases/:id` replaces the release fields and the asset list:
  - An asset input with `id` must be an existing asset **of this release**
    (otherwise 400); duplicate ids → 400.
  - Existing asset kept: its `id`, `downloads`, `createdAt` are preserved; the
    other fields are overwritten. If `sourceType` is `file` and `uploadId` is
    omitted, the asset keeps its current upload/fileName/size/sha256. If
    `uploadId` is given, the upload is replaced. A new file asset (or an external
    asset converted to file) must provide `uploadId`.
  - Existing assets omitted from the input are deleted together with their
    `download_events`.
  - In-use checks use the **effective final** upload list: each upload may be
    used at most once in the release and must not be referenced by any asset of
    another release → 409 `UPLOAD_IN_USE`. Uploads freed by assets removed or
    re-pointed in the same update (including swapping uploads between two kept
    assets, or an asset simply keeping its own upload) are allowed.
  - 400 validation errors (unknown upload, non-package upload, missing
    `uploadId`, foreign id) are reported before 409 in-use conflicts.
  - **OSS assets** follow the same rules with `ossUploadId` → 409
    `OSS_UPLOAD_IN_USE`: the upload must be a `ready` row owned by the same app
    (unknown / pending / other app → 400 `VALIDATION_ERROR`, `details.message`
    explains). Existing OSS assets keep their object/metadata when `id` is sent
    without `ossUploadId`; sending a new ready `ossUploadId` replaces the
    object. An `ossUploadId` freed in the same save (asset removed, replaced or
    converted) may be reused by another asset of that save; the object is never
    deleted while any asset still references it. After a successful save, old
    OSS objects that are no longer referenced are deleted best-effort (failures
    are logged, never fail the request, and the row stays for the sweeper).
  - Each `POST`/`PUT` resolves all uploads first (400s), then checks local and
    OSS in-use rules (409s), inside one transaction; failed requests change
    nothing and delete no OSS object.
- All multi-statement writes (app/release/upload delete, release create/update,
  settings, bootstrap, seed, sweeper deletes) run in `BEGIN IMMEDIATE`
  transactions and roll back on any error — a failed request changes nothing.
  OSS object deletion only ever happens **after** the transaction commits.
- `updatedAt` of the parent app is bumped whenever its releases are created,
  updated or deleted (and on app `PUT`), so "recently updated" ordering reflects
  release activity.

### Aliyun OSS storage (optional third asset source)

The server never proxies OSS bytes: the admin browser `PUT`s the package
directly to OSS with a short-lived presigned URL, and public downloads get a
short-lived presigned `GET` URL via `302`. The bucket stays private and the
AccessKey lives only in the server environment (and the ali-oss client).

**Transport seam (`src/oss.ts`).** `OssTransport` is the minimal OSS surface:
`signPutUrl(key, {contentType, expiresSeconds, now})`,
`signGetUrl(key, {filename, expiresSeconds, now})`, `head(key)` and
`deleteObject(key)`. The real implementation (`createAliOssTransport`) uses
`ali-oss@6.23.0`; tests inject `FakeOss` (`test/fake-oss.ts`) through
`createSoftDockServer(config, { ossTransport })`, so no test touches the network
or needs real credentials. `OssService` wraps a transport with the configured
TTLs, the exact `Content-Type` for PUT signatures and the attachment disposition
for GET signatures.

Real-OSS findings baked into the transport (all verified against the real
bucket):

- **Presigned PUT** is signed with
  `signatureUrl(key, { method: 'PUT', expires, 'Content-Type': 'application/octet-stream' })`.
  `upload-url` returns `headers: { 'Content-Type': 'application/octet-stream' }`;
  the browser **must** send exactly that header — a different `Content-Type`
  makes OSS answer 403 `SignatureDoesNotMatch` (the tests/real check confirm
  both sides).
- **Presigned GET** is signed with `signatureUrl(key, { expires, response:
  { 'content-disposition': 'attachment; filename="<ascii>"; filename*=UTF-8\'\'<rfc5987>' } })`.
  OSS returns that exact header; the real-OSS check confirmed a Chinese file
  name (`真实 OSS 测试 安装包 v1.0.exe`) arrives with an ASCII-safe fallback plus
  the RFC 5987 `filename*`.
- **Complete** calls `client.head(key)`; a missing object (404/NoSuchKey) maps
  to `{ exists: false }`; the object must exist and `Content-Length` must equal
  the declared size. Other HEAD errors (network/auth) are 500
  `OSS_REQUEST_FAILED`, not "incomplete".
- **Delete** treats 404/NoSuchKey as success (idempotent). `HEAD`/`DELETE` use
  a 15 s HTTP timeout.
- Object listing (`list`) is **not** used anywhere; a prefix-scoped RAM policy
  without `ListObjects` is sufficient (`PutObject`, `GetObject`, `HeadObject`,
  `DeleteObject` on `releases/*`).
- The ali-oss dependency is bundled by `scripts/build.mjs`; urllib's optional
  `proxy-agent` peer is stubbed in the bundle (we never enable HTTP proxies; an
  explicit error is thrown if anything tries to).

**Endpoints** (auth + CSRF + Origin; 503 `OSS_NOT_CONFIGURED` when disabled,
checked after auth/CSRF):

- `POST /api/admin/oss/upload-url` — body `{ appId, fileName, size }`:
  - existing app (`404 APP_NOT_FOUND` otherwise); `fileName` 1..255 chars,
    reduced to its base name with control characters stripped (display only,
    never used as a key); `size` integer bytes `1..MAX_UPLOAD_MB*1024*1024`
    (too large → 413 `FILE_TOO_LARGE` with the limit in the message).
  - object key = `releases/<appId>/<uploadId><.ext>` where `uploadId` is a
    fresh UUID v4 and `ext` is the sanitized lowercase extension (`[a-z0-9]`,
    max 16, or none). The client can never influence the key; extra fields
    such as `objectKey`/`key`/`uploadId` in the body are ignored.
  - inserts a `pending` `oss_uploads` row and returns `201 { upload: { id,
    objectKey, uploadUrl, method: "PUT", headers: { "Content-Type":
    "application/octet-stream" }, expiresAt } }` (`expiresAt = now +
    OSS_UPLOAD_TTL_SECONDS`). If signing itself throws: 500 `OSS_SIGN_FAILED`
    and **no row** is inserted.
- `POST /api/admin/oss/complete` — body `{ uploadId, sha256 }` (64 lowercase
  hex): unknown upload → 404 `OSS_UPLOAD_NOT_FOUND`; `HEAD` must confirm the
  object exists with `Content-Length === size` → otherwise 409
  `OSS_UPLOAD_INCOMPLETE`; on success stores `sha256`, sets `status='ready'` +
  `completed_at` and returns `{ upload: { id, kind: "package", provider: "oss",
  originalName, size, sha256, objectKey, createdAt } }`. Already-ready uploads
  are idempotent: no second `HEAD`, the stored record (including the original
  `sha256`) is returned as-is.

**Asset usage** (see `PUT` semantics above): `sourceType: "oss"` with
`ossUploadId`; `fileName`/`size`/`sha256` are copied from the ready
`oss_uploads` row at save time, `url = null`; `Asset` responses keep the
documented shape and never expose `ossKey`, `ossUploadId` or `objectKey`.

**Cleanup** (`src/oss-cleanup.ts`, `src/sweeper.ts`):

- `DELETE /api/admin/releases/:id`: after deleting assets/events in the
  transaction, each freed OSS upload's object is deleted best-effort and its
  `oss_uploads` row removed. A failed object delete logs the upload id, keeps
  the row, and still returns `{ ok: true }`.
- `DELETE /api/admin/apps/:id`: the same for every OSS upload owned by the app
  (`app_id` rows, i.e. all its assets' uploads **and** any pending uploads,
  whose uploaded-but-never-completed object — if any — is removed too). Other
  apps' uploads/objects are never touched.
- `PUT /api/admin/releases/:id`: OSS uploads that are no longer referenced after
  the save (removed assets, replaced objects, source conversions) are cleaned
  the same way; kept or reused uploads are never deleted.
- Sweeper (at boot and **every hour**): `oss_uploads` rows older than 24 h that
  are referenced by no asset (`assets.oss_upload_id`) are removed — including
  rows that never completed (`pending`). For each candidate the object is
  deleted first and the row afterwards; failed deletes are logged and the row is
  kept for the next sweep. Referenced rows are never touched. When OSS is
  disabled the OSS part of the sweep is skipped entirely (rows and objects are
  left for when OSS is configured again). Local upload cleanup is unchanged.
- The sweeper is the safety net for any object whose immediate cleanup failed
  (it becomes eligible as soon as the row is older than 24 h).

**Secrets**: `ossAccessKeyId`/`ossAccessKeySecret` live only in `Config` and
the ali-oss client. Startup logs show `OSS enabled: bucket=… endpoint=… 
uploadTTL=…s downloadTTL=…s` and `oss=on(<bucket>)`; access keys, signed URLs
and signatures are never logged or returned by any endpoint. Startup also logs
the local uploads dir and upload limits only.

### Catalog queries

- `GET /api/apps`: published only; `query` is a case-insensitive substring match
  on name, tagline, developer, category and tags; `category` is exact;
  `platform` filters on any release's assets. Invalid non-empty `sort` or
  `platform` → 400 `VALIDATION_ERROR` (empty values are treated as absent).
  `sort`: `updated` (updatedAt desc), `downloads` (desc), `name` (asc,
  `localeCompare('zh-Hans-CN')`), `newest` (createdAt desc), `featured`
  (featured desc, then updatedAt desc). Ties break deterministically by
  createdAt desc then id.
- `latestRelease` = newest **stable** release by `releasedAt` desc then
  `createdAt` desc; if there is no stable release, the newest release overall;
  `null` with no releases. Releases in `AppDetail` are `releasedAt` desc then
  `createdAt` desc (all channels).
- `platforms` uses canonical order: `windows, macos, linux, android, ios, web,
  other`.
- `GET /api/updates`: all releases of published apps, `releasedAt` desc then
  `createdAt` desc; `limit` defaults to 20 and is clamped to 1..50 (non-numeric
  → 20).

### Stats

`GET /api/admin/stats` computes `downloads.total` from `download_events`,
`byDay` as exactly 7 UTC-day buckets ending today (oldest → newest),
`last7Days` = sum of `byDay`, `storage` from the **local** `uploads` table
(OSS usage is not included — it lives in the OSS console), and `recentApps` as
up to 5 `AppSummary` objects by `updatedAt` desc. OSS asset downloads count
exactly like file/external downloads (one event per counted `GET`, none for
`HEAD` or failed signing).

### Error envelope & codes

All errors: `{ "error": { "code", "message", "details" } }` (`details` is always
present, `null` unless noted). No stack traces or secrets are ever returned;
unexpected errors are logged server-side and answered with 500 `INTERNAL_ERROR`.

| HTTP | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | invalid body/query/fields; `details = { field?, message }` |
| 400 | `INVALID_JSON` | malformed JSON body |
| 401 | `UNAUTHORIZED` | missing/expired/invalid session on an admin endpoint |
| 401 | `INVALID_CREDENTIALS` | bad login, or wrong current password on change-password |
| 403 | `CSRF_FAILED` | mutating admin request without/with wrong `X-CSRF-Token` |
| 403 | `ORIGIN_FORBIDDEN` | state-changing request with a disallowed `Origin` |
| 404 | `NOT_FOUND` | unknown `/api/*` route (or non-API path without `WEB_DIST`) |
| 404 | `APP_NOT_FOUND` | unknown app id / unpublished or unknown slug |
| 404 | `RELEASE_NOT_FOUND` | unknown release id |
| 404 | `ASSET_NOT_FOUND` | unknown asset, or asset of an unpublished app |
| 404 | `FILE_NOT_FOUND` | file asset whose upload/file is missing on disk |
| 404 | `MEDIA_NOT_FOUND` | unknown/non-image upload, or missing image file |
| 404 | `UPLOAD_NOT_FOUND` | unknown upload id on delete |
| 404 | `OSS_UPLOAD_NOT_FOUND` | unknown `uploadId` on `POST /api/admin/oss/complete` |
| 409 | `SLUG_TAKEN` | duplicate app slug (create or update) |
| 409 | `VERSION_TAKEN` | duplicate release version within an app |
| 409 | `UPLOAD_IN_USE` | upload already referenced, or reused twice in a release |
| 409 | `UPLOAD_IN_USE` | deleting an upload still referenced by asset/icon/screenshot |
| 409 | `OSS_UPLOAD_IN_USE` | OSS upload already referenced by another asset, or reused twice in one release |
| 409 | `OSS_UPLOAD_INCOMPLETE` | `complete`: OSS object missing or `Content-Length` differs from the declared `size` |
| 413 | `FILE_TOO_LARGE` | local upload exceeds `MAX_UPLOAD_MB` / `MAX_IMAGE_MB`, or OSS `upload-url` `size` exceeds `MAX_UPLOAD_MB` (message includes the limit) |
| 413 | `PAYLOAD_TOO_LARGE` | JSON body over 1 MB |
| 415 | `UNSUPPORTED_MEDIA_TYPE` | image that is not a valid PNG/JPEG/WebP/GIF/AVIF or mismatches extension/MIME |
| 429 | `TOO_MANY_ATTEMPTS` | 8 failed logins per IP in 10 minutes; `Retry-After` header set |
| 500 | `OSS_SIGN_FAILED` | signing a PUT (`upload-url`) or GET (download) URL failed; downloads are not counted |
| 500 | `OSS_REQUEST_FAILED` | OSS `HEAD` during `complete` failed at the transport level (not "object missing") — **extra code**, see limitations |
| 500 | `INTERNAL_ERROR` | unexpected server error (details never exposed) |
| 503 | `OSS_NOT_CONFIGURED` | `/api/admin/oss/*` called while any of the four required OSS env vars is missing |

### SPA hosting (`WEB_DIST`)

If `WEB_DIST` is set, exists and contains `index.html`, the server serves it:
hashed files under `/assets/*` get `Cache-Control: public, max-age=31536000,
immutable`; other static files get `public, max-age=3600`; `index.html` (both
direct and via history fallback) gets `Cache-Control: no-cache`; dotfiles are
never served. Every non-`/api` GET/HEAD falls back to `index.html`; `/api/*`
always takes precedence and unknown API routes stay JSON 404s. If `WEB_DIST` is
missing or lacks `index.html`, the server logs a note and runs API-only.

### Sweeper & lifecycle

- At boot and every **hour** (`SWEEP_INTERVAL_MS = 3_600_000`):
  - deletes local `uploads` rows + files older than 24 h that are referenced by
    no asset/icon/screenshot (uploads freed by deleting apps or releases are
    reclaimed this way);
  - removes stale `.part` files older than 24 h;
  - when OSS is enabled, deletes `oss_uploads` rows older than 24 h that are
    referenced by no asset (`assets.oss_upload_id`) — ready or pending — by
    first deleting the OSS object and then the row; failed object deletes are
    logged and the row is kept for the next sweep; referenced rows are never
    touched; skipped entirely when OSS is disabled;
  - deletes expired sessions.
  The timer is `unref()`ed and cleared on close.
- `SIGINT`/`SIGTERM`: stops accepting connections, closes idle keep-alive
  sockets, waits up to 5 s for in-flight requests, closes the DB and exits 0;
  repeated signals are ignored. A failing close logs and exits 1.
- Node's request timeout is raised to 1 hour so large uploads/downloads are not
  cut off mid-transfer.

## Tests

`pnpm --filter @softdock/server test` runs `test/*.test.ts` with `node:test` +
`tsx` (**60 tests**). Each test boots its own server on an ephemeral port with a
fresh temp `DATA_DIR`, so tests are independent, never use `SEED_DEMO` (except
the dedicated seed tests), and clean up afterwards. OSS tests use dummy `OSS_*`
env values and an injected in-memory `FakeOss` transport (no network, no real
credentials). `test/fake-oss.ts`, `test/oss-flow.ts` and `test/helpers.ts` are
support modules, not test files.

| File | Coverage |
| --- | --- |
| `public.test.ts` | health, site defaults, headers, JSON 404/parse/limit envelopes, empty catalog, query validation, SPA hosting/cache/fallback |
| `auth.test.ts` | login validation/bad/good, cookie attributes, `limits`, session probe, auth + CSRF guards, change-password & session revocation, logout semantics, throttle + `Retry-After`, origin policy, bootstrap (dev default / production generated password once / existing admin untouched), session TTL |
| `apps.test.ts` | app CRUD, defaults, normalization, every field validation, slug conflicts, partial update/clear, unknown keys, 404s, admin list filters, delete cascade, public sort/query/category/platform, draft visibility |
| `releases.test.ts` | release create validation/defaults/file+external asset filling, version conflicts, upload in-use rules, `latestRelease` selection, `PUT` keep/update/remove/swap uploads, file→external conversion + upload takeover in one save, preserved counters & createdAt, deleted events, foreign/duplicate ids, upload conflicts, delete cascade |
| `uploads.test.ts` | PNG/JPEG/GIF/WebP/AVIF magic-byte acceptance, 415 rejections (SVG/HTML/mismatch/HEIC), package naming/Chinese/path-like names, SHA-256, 413 limits (multer + per-kind) with no leftovers, media serving, upload delete reference rules, orphan sweeper + startup sweep |
| `downloads.test.ts` | file streaming bytes/headers/Content-Disposition (incl. quotes/CRLF/non-ASCII), counters/events, HEAD no-increment, external 302, draft/unpublished/missing-file 404s, tampered `stored_name`, unsafe stored URLs |
| `admin.test.ts` | settings defaults/partial update/clear/limits/email/atomic validation, stats shape/byDay/totals/storage/recentApps, counter↔event consistency |
| `seed.test.ts` | seeding off by default & in production unless explicit, demo catalog contents, stable-preferred `latestRelease`, stats/event consistency, idempotence on reboot |
| `lifecycle.test.ts` | SIGINT/SIGTERM graceful shutdown via injected emitter (close server+DB, exit 0 once, ignore repeat), failing close → exit 1 |
| `oss.test.ts` | session `oss.enabled` + disabled 503 (after auth/CSRF), secret-free logs; `upload-url` validation / server-generated keys / pending rows / presigned PUT params + TTLs / sign failure; `complete` validation, HEAD existence + size checks, success shape, idempotency, transport failure; OSS asset creation/metadata/in-use/ownership/mixed sources; signed 302 downloads (TTL, filename), counters, HEAD no-count, signing failure no-count, draft 404, OSS disabled at runtime; `PUT` keep/replace/convert/takeover/cleanup/failed-cleanup-then-sweeper; DELETE release/app cleanup + failure tolerance; sweeper 24 h rules (ready + pending), retry, referenced/young kept, skipped when disabled; startup sweep |
| `oss-migration.test.ts` | legacy DB (old `assets` CHECK, no `oss_*`, no `oss_uploads`) built from the exact v1 schema → boot migration preserves every app/release/asset/upload field, `rowid` order, counters and download events (incl. AUTOINCREMENT sequence), rebuilds indexes, passes `foreign_key_check`/`integrity_check`, bumps `user_version`; old file/external assets still download and are editable; new OSS releases work; reboot is idempotent; direct `migrateAssetsTable` idempotency + zero-row legacy table + CHECK/FK behavior + fresh DB |

## Reverse-proxy deployment notes (out of scope for `server/`, for reference)

- Bind `HOST=127.0.0.1` and proxy `/api` (and `/` when serving the SPA through
  the same origin) from nginx/Caddy; pass the original `Host` header so the
  origin check matches, or set `PUBLIC_ORIGIN`.
- Run with `NODE_ENV=production`, `DATA_DIR=/var/lib/softdock`,
  `WEB_DIST=/opt/softdock/web`, `COOKIE_SECURE=auto` (HTTPS only), and a set
  `ADMIN_INITIAL_PASSWORD` (or capture the generated one from the first boot
  log). Back up `DATA_DIR` (DB + uploads).
- `node:sqlite` emits no warning on Node 22.13+; on some Node versions an
  `ExperimentalWarning` may appear on stderr — harmless.

## Contract choices & known limitations

- **Error codes not named by API.md** (frontend only relies on status/message,
  but tests may check codes): unauthenticated admin request → `UNAUTHORIZED`;
  unknown release/upload → `RELEASE_NOT_FOUND` / `UPLOAD_NOT_FOUND`; malformed
  JSON → `INVALID_JSON`; JSON > 1 MB → `PAYLOAD_TOO_LARGE`; unexpected → 
  `INTERNAL_ERROR`. `details` is always included (`null` unless validation,
  where it is `{ field?, message }`).
- **Query params**: invalid non-empty `sort` / `platform` / admin `status` return
  400 `VALIDATION_ERROR`; empty values are ignored. `updates` `limit` is clamped
  to 1..50 and defaults to 20 on non-numeric input.
- **Release mutations bump the parent app's `updatedAt`** (not spelled out in
  API.md; makes "recently updated" ordering and admin lists reflect new
  releases).
- **Image MIME check**: a declared MIME of `application/octet-stream` (or empty)
  is tolerated when extension + magic bytes agree, so curl-style uploads work;
  any explicit mismatched MIME or extension is 415.
- **`Content-Type` on downloads** is always `application/octet-stream` and
  `Cache-Control: no-store` is added so counted downloads are not cached.
- **No range requests / resumable downloads** (downloads are full-streamed with
  `Content-Length`); HEAD is supported without counting.
- **No CSP header** is emitted; add one at the reverse proxy if required.
- **Single-process in-memory throttle**: counters reset on restart and are not
  shared across multiple server processes/replicas.
- **SQLite** is a single-writer database; one server process per `DATA_DIR` is
  assumed (WAL + `busy_timeout` make concurrent readers safe).
- **`node:sqlite` requirement**: Node >= 22.13. The package `engines` field
  reflects this (root `package.json` says >= 22.5; 22.5–22.12 would need
  `--experimental-sqlite`).
- **Demo icons are `null`** because seeding never creates uploads; the frontend
  must render its fallback icon for demo apps.
- **OSS `upload-url` signing failure** is reported as 500 `OSS_SIGN_FAILED` (the
  same code as download signing failures); API.md only describes that code for
  downloads. No pending row is inserted in that case.
- **OSS `HEAD` transport failures** during `complete` (network/auth/5xx — i.e.
  not a missing object) return 500 `OSS_REQUEST_FAILED`. This code is **not
  listed in API.md** (only common codes are); the frontend should fall back to
  the returned message. A missing object or a size mismatch is always 409
  `OSS_UPLOAD_INCOMPLETE`.
- **Idempotent `complete`** on an already-ready upload returns the stored record
  unchanged (the original `sha256`, no second `HEAD`); a different `sha256` in a
  replay is ignored rather than overwriting the stored hash.
- **`upload-url` `fileName`** is reduced to its basename and control characters
  are stripped before the 1..255 length check on the sanitized value (clients
  cannot smuggle paths into `originalName`).
- **OSS delete timing**: release/app `DELETE` and release `PUT` await best-effort
  OSS object deletion before responding (15 s HTTP timeout); an OSS failure never
  fails the DB operation and leaves the row for the hourly sweeper. The
  "immediate" cleanup is therefore synchronous-but-tolerant rather than
  fire-and-forget.
- **`DELETE /api/admin/apps/:id` also cleans pending `oss_uploads` rows/objects
  owned by that app** (not only uploads referenced by assets), so deleting an
  app leaves no OSS objects behind. This is a superset of API.md's wording.
- **Deleting an OSS upload via `DELETE /api/admin/releases` while OSS is
  disabled** keeps the `oss_uploads` row (and object) untouched; once OSS is
  configured again, the hourly/startup sweeper removes unreferenced rows older
  than 24 h.
- **Object listing / lifecycle rules** are not used; only `PutObject`,
  `GetObject`, `HeadObject` and `DeleteObject` (plus presigning) are needed, so a
  prefix-scoped RAM policy with no `ListObjects` permission works (verified
  against the real bucket).
- **ali-oss deprecation warning**: ali-oss 6.23 calls `url.parse()`, which makes
  Node 24 print a one-off `DEP0169` DeprecationWarning on startup; harmless.
  `proxy-agent` (optional urllib peer) is stubbed in the bundle and not
  installed; OSS requests go direct (no HTTP proxy support in the bundle).
- **Legacy `assets` migration** rebuilds the table on boot; a DB with very large
  asset tables will be briefly locked during that boot. The migration is
  transactional and rolled back on any inconsistency.
- **Tiny cleanup race (admin-only, theoretical)**: OSS object deletion for
  removed/replaced uploads is awaited after the DB commit. If a second admin
  request created a new asset from the just-freed `ossUploadId` during that
  await, the object delete would still proceed (the row delete is re-checked and
  skipped, so the row survives). The admin UI only offers uploads from the
  current editor session, so this requires deliberately racing two admin
  requests.
- **Old softdock naming**: package/identifiers such as `softdock_session` and
  `@softdock/server` are unchanged; only user-facing defaults were rebranded to
  QiuSoft earlier.
