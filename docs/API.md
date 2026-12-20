# QiuSoft API Contract (v1)

This document is the single source of truth shared by `server/` and `web/`.
The server is an Express + `node:sqlite` app bundled with esbuild. All JSON
responses use UTF-8. Errors always use:

```json
{ "error": { "code": "MACHINE_CODE", "message": "Human readable message", "details": null } }
```

`details` is always present (`null` unless validation fails, then `{ field?, message }`). Never return stack traces or secrets to clients.

Common error codes: `VALIDATION_ERROR` (400), `INVALID_JSON` (400), `INVALID_CREDENTIALS` (401),
`UNAUTHORIZED` (401 admin), `CSRF_FAILED` / `ORIGIN_FORBIDDEN` (403), `APP_NOT_FOUND` /
`RELEASE_NOT_FOUND` / `UPLOAD_NOT_FOUND` / `ASSET_NOT_FOUND` / `MEDIA_NOT_FOUND` / `NOT_FOUND` (404),
`SLUG_TAKEN` / `VERSION_TAKEN` / `UPLOAD_IN_USE` / `OSS_UPLOAD_IN_USE` / `OSS_UPLOAD_INCOMPLETE` (409),
`PAYLOAD_TOO_LARGE` / `FILE_TOO_LARGE` (413), `UNSUPPORTED_MEDIA_TYPE` (415), `TOO_MANY_ATTEMPTS` (429),
`OSS_NOT_CONFIGURED` (503), `OSS_SIGN_FAILED` / `OSS_REQUEST_FAILED` (500). OSS upload not found → `OSS_UPLOAD_NOT_FOUND` (404).
`OSS_REQUEST_FAILED` is returned by `complete` when the OSS HEAD call itself fails (network/auth/timeout), as opposed to an object that is missing or has the wrong size (`409 OSS_UPLOAD_INCOMPLETE`).

## Conventions

- Base URL: `/api`. Same origin in production (`https://fly117.top`), Vite proxy in dev.
- Timestamps: ISO-8601 UTC strings (e.g. `2026-12-19T12:00:00.000Z`).
- Release dates (`releasedAt`): `YYYY-MM-DD` strings chosen by the publisher.
- IDs: UUID v4 strings.
- Booleans are real JSON booleans.
- Platforms (`Platform`): `"windows" | "macos" | "linux" | "android" | "ios" | "web" | "other"`.
- Channels (`Channel`): `"stable" | "beta"`.
- App status: `"draft" | "published"`.
- Admin endpoints under `/api/admin/*` (except login and session probe) require the
  session cookie. All mutating admin requests (`POST`, `PUT`, `PATCH`, `DELETE`) must
  also send `X-CSRF-Token: <csrfToken>`.
- Cookie: `softdock_session`, `HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in
  production / when `COOKIE_SECURE=true`, max-age = session TTL (default 7 days).
- State-changing requests: if an `Origin` header is present it must match the request
  host (`http(s)://<Host>`) or `PUBLIC_ORIGIN` or an entry in `ALLOWED_ORIGINS`.
  Mismatch → 403 `ORIGIN_FORBIDDEN`.
- Login throttling: in-memory, 8 failed attempts per IP within 10 minutes → 429
  `TOO_MANY_ATTEMPTS` with `Retry-After` seconds. Successful login clears the counter.
- Request body limit for JSON: `1mb`.

## Data shapes

### SiteSettings

```ts
interface SiteSettings {
  siteName: string;       // 1..40, default "QiuSoft"
  tagline: string;        // 0..80, default "发现值得安装的好软件"
  description: string;    // 0..300, meta description
  heroBadge: string;      // 0..60, default "独立软件 · 精心挑选 · 安全下载"
  heroTitle: string;      // 0..80, default "好软件，值得被认真下载。"
  heroSubtitle: string;   // 0..240
  announcement: string;   // 0..240, empty = no announcement banner
  footerNote: string;     // 0..200, default "用心打磨的软件，值得被认真下载。"
  icp: string;            // 0..80, optional filing number, empty = hidden
  contactEmail: string;   // 0..120, valid email or empty
  contactGithub: string;  // 0..39, GitHub username (letters/digits/hyphens, no leading/trailing hyphen) or empty
  contactDouyin: string;  // 0..40, Douyin ID (letters/digits/underscore/dot/hyphen) or empty
  contactDouyinUrl: string; // 0..300, https://*.douyin.com/... or https://www.iesdouyin.com/... direct profile URL, or empty
  contactQq: string;      // 0..12, QQ number (5..12 digits, no leading zero) or empty
}
```

Defaults for other fields:
- `tagline`: `"发现值得安装的好软件"`
- `description`: `"一个为独立软件而生的发布与下载站。浏览软件、选择平台、下载最新版本。"`
- `heroBadge`: `"独立软件 · 精心挑选 · 安全下载"`
- `heroTitle`: `"好软件，值得被认真下载。"`
- `heroSubtitle`: `"这里收录我开发的软件与工具。每一款都经过整理与校验，选择你的平台，一键获取最新版本。"`
- `announcement`: `""`
- `footerNote`: `"用心打磨的软件，值得被认真下载。"`
- `icp`: `""`
- `contactEmail`: `""`
- `contactGithub`: `""`
- `contactDouyin`: `""`
- `contactDouyinUrl`: `""`
- `contactQq`: `""`
- `siteName`: `"QiuSoft"`

### Asset

```ts
interface Asset {
  id: string;
  releaseId: string;
  platform: Platform;
  arch: string;            // 0..24, e.g. "x64", "arm64", "" (optional)
  label: string;           // 1..80, e.g. "Windows 安装包（64 位）"
  fileName: string | null; // original filename for file/oss assets, null for external
  sourceType: "file" | "external" | "oss";
  url: string | null;      // external URL for external assets, null for file/oss assets
  size: number | null;     // bytes, known for file/oss assets
  sha256: string | null;   // hex lowercase, known for file/oss assets (for oss: computed by the admin browser)
  downloads: number;
  sortOrder: number;
  createdAt: string;
}
```

Public download URL for any asset: `GET /api/download/:assetId`.
For file assets the server streams the upload with `Content-Disposition: attachment`.
For external assets the server answers `302` with `Location: url`.
For `oss` assets the server increments the download counters and answers `302` with a
short-lived (default 300 s) signed OSS `GET` URL that carries
`Content-Disposition: attachment` (original filename). OSS object keys are never exposed
by the API; the bucket stays private. A signing failure returns 500 `OSS_SIGN_FAILED`
and must not increment counters. `HEAD` never counts, for any source type.

### Release

```ts
interface Release {
  id: string;
  appId: string;
  version: string;         // 1..30
  channel: Channel;
  title: string;           // 0..100; if empty, displayed as "v{version}"
  notes: string;           // 0..20000, markdown
  releasedAt: string;      // YYYY-MM-DD
  createdAt: string;
  updatedAt: string;
  assets: Asset[];         // sorted by sortOrder asc, then createdAt asc
}
```

### AppSummary

```ts
interface AppSummary {
  id: string;
  slug: string;            // ^[a-z0-9]+(?:-[a-z0-9]+)*$, 2..48
  name: string;
  tagline: string;
  category: string;
  tags: string[];
  icon: string | null;     // absolute http(s) URL or "/api/media/<uploadId>"
  developer: string;
  status: "draft" | "published";
  featured: boolean;
  createdAt: string;
  updatedAt: string;
  downloads: number;       // sum of asset downloads
  releaseCount: number;
  latestRelease: { id: string; version: string; channel: Channel; releasedAt: string } | null;
  platforms: Platform[];   // distinct platforms across all releases, canonical order
}
```

`latestRelease` = most recent **stable** release (by `releasedAt` desc, then `createdAt`
desc); if none, the most recent release overall; `null` if no releases.

### AppDetail

```ts
interface AppDetail extends AppSummary {
  description: string;     // markdown, 0..20000
  website: string | null;  // http(s) URL or null
  license: string | null;
  highlights: string[];    // 0..6 items, each 1..80
  screenshots: string[];   // 0..6 image URLs (http(s) or /api/media/<id>)
  releases: Release[];     // releasedAt desc, then createdAt desc; all channels
}
```

### Upload

```ts
interface Upload {
  id: string;
  kind: "image" | "package";
  originalName: string;
  mime: string;
  size: number;
  sha256: string;
  createdAt: string;
  url: string | null;      // "/api/media/<id>" for images, null for packages
}
```

## Public endpoints

### `GET /api/health`
→ `{ ok: true, name: "softdock", time: "<iso>" }`

### `GET /api/site`
→ `{ settings: SiteSettings }`

### `GET /api/apps`
Published apps only. Query params (all optional):
- `query`: case-insensitive substring match on name, tagline, developer, category, tags.
- `category`: exact category.
- `platform`: one of Platform; only apps with that platform in any release.
- `sort`: `updated` (default) | `downloads` | `name` | `newest` | `featured`.
  - `updated`: `updatedAt` desc.
  - `newest`: `createdAt` desc.
  - `name`: `name` ascending (`localeCompare` / lower-case compare).
  - `featured`: `featured` desc, then `updatedAt` desc.
  - An invalid non-empty `sort` or `platform` value → 400 `VALIDATION_ERROR` (empty values are ignored).
- Response: `{ items: AppSummary[], total: number }`.

### `GET /api/apps/:slug`
Published app by slug. Draft / unknown → 404 `APP_NOT_FOUND`.
→ `{ app: AppDetail }`

### `GET /api/updates`
Query: `limit` (default 20; clamped to 1..50).
Published apps' releases sorted by `releasedAt` desc, then `createdAt` desc.
→
```ts
{
  items: Array<{
    id: string; version: string; channel: Channel; title: string; notes: string;
    releasedAt: string; createdAt: string;
    app: { id: string; slug: string; name: string; icon: string | null; tagline: string; category: string };
    assetCount: number;
    platforms: Platform[];
  }>;
}
```

### `GET /api/download/:assetId`
Only assets belonging to a release of a **published** app.
- File asset: increment counters, stream the file with:
  `Content-Disposition: attachment; filename="<ascii fallback>"; filename*=UTF-8''<encoded>`,
  `Content-Type: application/octet-stream`, `Content-Length`, `X-Content-Type-Options: nosniff`.
- External asset: increment counters and `302` to the URL.
- Unknown / unpublished → 404 `ASSET_NOT_FOUND`; missing file on disk → 404 `FILE_NOT_FOUND`.
- `HEAD` must not increment counters.

### `GET /api/media/:uploadId`
Only `kind = "image"` uploads. Inline `Content-Type` (image/png, image/jpeg, image/webp,
image/gif, image/avif), `Content-Length`, `Cache-Control: public, max-age=31536000, immutable`,
`X-Content-Type-Options: nosniff`, plus `Content-Disposition: inline; filename="image"`.
Non-image or unknown → 404 `MEDIA_NOT_FOUND`. Never serve SVG/HTML.

### `GET /sitemap.xml` (root path, not under `/api`)
Dynamic XML sitemap generated from the database on **every request** (no persisted file, no cache), so publishing, unpublishing, deleting an app or changing its releases (which bumps `apps.updatedAt`) is reflected immediately.
- Nginx proxies the exact path `/sitemap.xml` to Node (`location = /sitemap.xml`), otherwise the SPA fallback would return `index.html`; the Vite dev server proxies it too.
- `200`, `Content-Type: application/xml; charset=utf-8`, `Cache-Control: no-cache`; `HEAD` supported with an empty body.
- URLs (absolute, using `PUBLIC_ORIGIN` when configured, else the request's scheme + Host):
  - `/`, `/apps`, `/updates`
  - `/apps/<slug>` for every app with `status === "published"` (ordered by `updatedAt` desc, then slug asc). Drafts are never included; `/admin`, `/api` and draft URLs are never included.
- `<lastmod>` uses `apps.updatedAt` as W3C/ISO UTC; static pages use the most recently updated published app; omitted on static pages when no app is published.
- `changefreq` / `priority` are included for static pages and apps. All values are XML-escaped.
- `web/public/robots.txt` declares `Sitemap: https://fly117.top/sitemap.xml`; `web/index.html` includes `<link rel="sitemap" type="application/xml" href="/sitemap.xml" />`.

### `GET /llms.txt` (root path, not under `/api`)
Dynamic Markdown site summary following [llmstxt.org](https://llmstxt.org/) for large language models and AI agents; generated from the database on every request (no cache), so published apps appear/disappear automatically.
- Nginx proxies the exact path `/llms.txt` to Node (`location = /llms.txt`); Vite dev server proxies it too.
- `200`, `Content-Type: text/plain; charset=utf-8`, `Cache-Control: no-cache`; `HEAD` supported with an empty body.
- Content: `# <siteName>` H1, a blockquote with site tagline + description, `## 主要页面` (`/`, `/apps`, `/updates`, `/sitemap.xml` absolute links), `## 已发布软件` (one Markdown link per published app: `- [Name](<origin>/apps/<slug>): <tagline>；分类：<category>`, or `暂无已发布软件`), and a short `## 说明`.
- Only `status === "published"` apps are listed; drafts, `/admin` and `/api` never appear. Link text is escaped (`[` `]` `\`) and titles/taglines are collapsed to one line.
- Tests: `server/test/llms.test.ts` (empty/draft state, published apps, link escaping, publish/unpublish/delete auto-update, `HEAD`).

## Admin auth endpoints

### `POST /api/admin/login`
Body `{ username, password }` (both strings, required).
Success → sets cookie, returns `{ user: { username }, csrfToken }`.
Failure → 401 `INVALID_CREDENTIALS` ("用户名或密码不正确"). Missing fields → 400 `VALIDATION_ERROR`.
Rate limited → 429 `TOO_MANY_ATTEMPTS`.

### `GET /api/admin/session`
Always 200:
- Authenticated: `{ authenticated: true, user: { username }, csrfToken, limits: { maxUploadMb, maxImageMb }, oss: { enabled: boolean, apkEnabled: boolean } }`
- Otherwise: `{ authenticated: false }`

`oss.enabled` is true iff `OSS_REGION`, `OSS_BUCKET`, `OSS_ACCESS_KEY_ID` and
`OSS_ACCESS_KEY_SECRET` are all configured on the server. `maxUploadMb` applies to both
local package uploads and OSS uploads. When OSS is disabled the admin UI hides the OSS
source option and every `/api/admin/oss/*` endpoint returns 503 `OSS_NOT_CONFIGURED`.
See [OSS storage](#oss-storage-aliyun-oss) for configuration, endpoints and lifecycle.

### `POST /api/admin/logout`
Requires auth + CSRF. Deletes current session, clears cookie → `{ ok: true }`.
(If no valid session, still clears cookie and returns `{ ok: true }`; if a valid session
exists but CSRF is wrong → 403 `CSRF_FAILED`.)

### `POST /api/admin/change-password`
Requires auth + CSRF. Body `{ currentPassword, newPassword }`.
- Verify current password (401 `INVALID_CREDENTIALS` if wrong).
- `newPassword`: 8..128 chars, must differ from current (400 `VALIDATION_ERROR`).
- Updates hash, deletes all other sessions of this admin, keeps current session.
→ `{ ok: true }`

## Admin app endpoints

Admin app responses use the same `AppDetail` shape (including drafts).
Release create/update/delete bumps the parent app's `updatedAt`.

### `GET /api/admin/apps`
Query: `query`, `status` (`all` | `draft` | `published`, default `all`; any other non-empty value → 400 `VALIDATION_ERROR`).
Sorted `updatedAt` desc.
→ `{ items: AppSummary[] }`

### `POST /api/admin/apps`
Body (`AppInput`):
```ts
{
  name: string;            // 1..60
  slug: string;            // pattern above, 2..48, unique
  tagline: string;         // 1..120
  description?: string;    // 0..20000, default ""
  category: string;        // 1..30
  tags?: string[];         // 0..8, each 1..20, trimmed, deduped, empty removed
  icon?: string | null;    // "" / null = none; http(s) URL or /api/media/<uuid> or data? NO data URIs
  developer?: string;      // 0..60
  website?: string | null; // "" / null = none; must be http(s) URL
  license?: string | null; // 0..40
  highlights?: string[];   // 0..6, each 1..80
  screenshots?: string[];  // 0..6, each http(s) URL or /api/media/<uuid>
  status?: "draft" | "published"; // default "draft"
  featured?: boolean;      // default false
}
```
Slug conflict → 409 `SLUG_TAKEN`. Validation → 400 `VALIDATION_ERROR`.
→ 201 `{ app: AppDetail }`

### `GET /api/admin/apps/:id`
→ `{ app: AppDetail }` or 404 `APP_NOT_FOUND`.

### `PUT /api/admin/apps/:id`
Same body as create; all fields optional except any provided are validated; omitted
fields keep current values. Slug conflict → 409 `SLUG_TAKEN`.
→ `{ app: AppDetail }`

### `DELETE /api/admin/apps/:id`
Deletes app, its releases, assets, download events. Uploaded files are cleaned up by
the periodic orphan sweeper. → `{ ok: true }`

## Admin release endpoints

### `POST /api/admin/apps/:id/releases`
Body (`ReleaseInput`):
```ts
{
  version: string;         // 1..30, trimmed, must be unique within the app (409 VERSION_TAKEN)
  channel?: Channel;       // default "stable"
  title?: string;          // 0..100, default ""
  notes?: string;          // 0..20000, default ""
  releasedAt?: string;     // YYYY-MM-DD, default today (UTC)
  assets: AssetInput[];    // 1..20
}
```
`AssetInput`:
```ts
{
  platform: Platform;
  arch?: string;           // 0..24, default ""
  label: string;           // 1..80
  sourceType: "file" | "external" | "oss";
  uploadId?: string;       // required when sourceType === "file", EXCEPT when updating an existing file asset by `id` and keeping its current file: then omit uploadId to keep the existing upload/fileName/size/sha256. Upload kind must be "package".
  ossUploadId?: string;    // required when sourceType === "oss", EXCEPT when updating an existing OSS asset by `id` and keeping its current object: then omit ossUploadId. Must reference a completed ("ready") OSS upload for the same app; may be used by at most one asset.
  url?: string;            // required when sourceType === "external"; must be http(s)
  id?: string;             // existing asset id (PUT release only) to keep/update that asset
}
```
Server fills `fileName`, `size`, `sha256` for file assets from the upload and for OSS
assets from the OSS upload record; null for external assets. The server chooses OSS object
keys and never accepts a key from the client. `sortOrder` = array index. At least one
asset; each uploadId may be used at most once across all assets (409 `UPLOAD_IN_USE` if
already referenced by another asset; a release's own existing asset may keep/reuse its
current uploadId). The same uniqueness rule applies to `ossUploadId` → 409
`OSS_UPLOAD_IN_USE`. Omitting `uploadId`/`ossUploadId` for a file/oss asset without a
matching existing asset of the same source type → 400 `VALIDATION_ERROR`. Unknown or
not-yet-completed OSS upload → 400 `VALIDATION_ERROR` (details.message explains).
`Asset` in responses does not need to expose `uploadId` or `ossUploadId`.
→ 201 `{ release: Release, app: AppDetail }`

### `PUT /api/admin/releases/:id`
Same body as create. Replaces release fields and the full asset list. Existing assets:
to keep an asset, include its `id` in the asset input; otherwise it is deleted (its
downloads are removed with it). A new asset with an existing `id` must belong to this
release. `uploadId` reuse rules as above. Version unique within app (excluding self).
→ `{ release: Release, app: AppDetail }`

### `DELETE /api/admin/releases/:id`
Deletes release, its assets, its download events. → `{ ok: true }`

## Admin upload endpoints

### `POST /api/admin/uploads`
`multipart/form-data`, field `file`, plus field `kind` = `"image" | "package"`.
- image: max `MAX_IMAGE_MB` (default 8). Allowed detected types: PNG, JPEG, WebP, GIF,
  AVIF (validate extension, declared MIME and magic bytes; declared MIME must match the
  detected type, except an empty or generic `application/octet-stream` MIME is tolerated
  when extension + magic agree). Stored with an extension matching the detected type.
  SVG, HTML, HEIC and any mismatch → 415 `UNSUPPORTED_MEDIA_TYPE`.
- package: max `MAX_UPLOAD_MB` (default 2048). Any file with a non-empty filename. Stored
  with the original extension (sanitized, lowercase, max 16 chars) or no extension.
- Too large → 413 `FILE_TOO_LARGE` (message includes the limit).
- Missing file → 400 `VALIDATION_ERROR`.
- Stored name is `<uuid>.<ext>` under `DATA_DIR/uploads`; compute SHA-256 while streaming
  (or after write) and persist an `uploads` row.
→ 201 `{ upload: Upload }`

### `DELETE /api/admin/uploads/:id`
Deletes an upload only if unreferenced by any asset, app icon, or app screenshot.
Referenced → 409 `UPLOAD_IN_USE`. Otherwise removes file and row → `{ ok: true }`.

## OSS storage (Aliyun OSS)

Optional third asset source. Installer packages are uploaded **directly from the admin
browser to AliCloud OSS** with a short-lived presigned `PUT` URL, and public downloads are
served through short-lived presigned `GET` URLs (302 redirect). The bucket remains
private; the server is the only holder of the AccessKey. Local uploads (`file`) and
external links (`external`) keep working unchanged.

### Server configuration

Feature is enabled iff all four required variables are non-empty:

| Variable | Required | Default | Meaning |
| --- | --- | --- | --- |
| `OSS_REGION` | yes | — | e.g. `oss-cn-beijing` |
| `OSS_BUCKET` | yes | — | e.g. `qiusoft-releases-example` |
| `OSS_ACCESS_KEY_ID` | yes | — | RAM sub-account AccessKey ID (OSS-only policy) |
| `OSS_ACCESS_KEY_SECRET` | yes | — | RAM sub-account AccessKey Secret |
| `OSS_ENDPOINT` | no | `oss-<region>.aliyuncs.com` | OSS endpoint host (uploads, HEAD, DELETE) |
| `OSS_CUSTOM_DOMAIN` | no | — | optional CNAME host bound to the bucket (e.g. `oss.example.com`; no scheme/path/port). When set, download GET URLs are signed for this host (ali-oss `cname` mode) and `.apk` objects are allowed in OSS; `oss.apkEnabled` becomes true. The custom domain needs working DNS + HTTPS before enabling |
| `OSS_UPLOAD_TTL_SECONDS` | no | `1800` | lifetime of presigned upload URLs |
| `OSS_DOWNLOAD_TTL_SECONDS` | no | `300` | lifetime of presigned download URLs |

When `OSS_CUSTOM_DOMAIN` is set, `GET /api/download/:assetId` for OSS assets returns a 302
whose `Location` is a short-lived signed URL on the custom domain (e.g.
`https://oss.fly117.top/releases/<appId>/<uploadId>.apk?...`); non-APK OSS assets use the
same custom domain while it is configured. Uploads (`PUT`), `complete` HEAD checks and
DELETE cleanup keep using `OSS_ENDPOINT`.

Production note (2026-12-20): `OSS_CUSTOM_DOMAIN=oss.fly117.top` (Cloudflare proxied) is
configured; all 7 APK assets and both `.exe` assets are served through OSS via signed
302 redirects to `https://oss.fly117.top/...`.

Secrets only come from the server environment (production `/opt/softdock/.env`,
`root:root 600`); they are never logged, returned by any API or shipped to the browser.
The bucket must be private, and its CORS rules must allow the site origin(s) with methods
`GET`, `PUT`, `HEAD`, headers `*`, and expose `ETag` (for browser direct upload).

### `POST /api/admin/oss/upload-url`
Requires auth + CSRF + Origin. Body `{ appId, fileName, size }`:
- `appId`: existing app id → otherwise 404 `APP_NOT_FOUND`.
- `fileName`: 1..255 chars (base name used for display; not used as the object key).
  - **APK handling**: AliCloud OSS forbids distributing APK objects through the default `*.aliyuncs.com` endpoint (`ApkDownloadForbidden`), even with signed URLs/Range. A name ending in `.apk` (case-insensitive) is therefore rejected with 400 `VALIDATION_ERROR` (`details.field = "fileName"`, message asks to use local upload「上传安装包」) **unless `OSS_CUSTOM_DOMAIN` is configured**. With a custom download domain configured, APK tickets are issued normally and the signed GET URL uses the custom domain. Rejections insert no pending row and sign nothing. `.exe` and other extensions are always unaffected.
- `size`: integer bytes, `1 .. MAX_UPLOAD_MB * 1024 * 1024` → too large 413 `FILE_TOO_LARGE`.
- Creates a pending `oss_uploads` row and chooses the object key
  `releases/<appId>/<uploadId><ext>` (`ext` = sanitized lowercase extension, max 16 chars,
  or none) — clients cannot choose keys.
→ 201 `{ upload: { id, objectKey, uploadUrl, method: "PUT", headers: { "Content-Type": "application/octet-stream" }, expiresAt } }`

The browser must `PUT` the file bytes to `uploadUrl` with **exactly** the returned
`headers` (the `Content-Type` is part of the signature). The URL expires after
`OSS_UPLOAD_TTL_SECONDS`; a new `upload-url` call is needed after expiry.
OSS not configured → 503 `OSS_NOT_CONFIGURED`.

### `POST /api/admin/oss/complete`
Requires auth + CSRF + Origin. Body `{ uploadId, sha256 }` (`sha256` = 64 lowercase hex,
computed incrementally by the admin browser while uploading):
- Unknown upload → 404 `OSS_UPLOAD_NOT_FOUND`.
- Server performs an OSS `HEAD` on the object and requires it to exist with
  `Content-Length === size`; otherwise 409 `OSS_UPLOAD_INCOMPLETE` (client should re-upload).
  If the HEAD call itself fails (network/auth/timeout) → 500 `OSS_REQUEST_FAILED`.
- Persists `sha256`, marks the row `ready`. Idempotent: repeating `complete` on an
  already-ready upload returns the stored record unchanged (no second HEAD; a different
  `sha256` is ignored).
- `upload-url` signing failure → 500 `OSS_SIGN_FAILED` and no pending row is created.
→ 200 `{ upload: { id, kind: "package", provider: "oss", originalName, size, sha256, objectKey, createdAt } }`

### Lifecycle / cleanup
- `DELETE /api/admin/releases/:id` and `DELETE /api/admin/apps/:id` delete OSS objects of
  the removed OSS assets immediately (best effort, logged on failure). Deleting an app
  also removes its pending `oss_uploads` rows/objects (superset of the asset cleanup).
- `PUT` release: replaced/removed OSS assets' old objects are deleted; kept OSS assets are
  untouched.
- The orphan sweeper (startup + hourly) deletes unreferenced `oss_uploads` rows and their
  objects after 24 hours, including uploads that were never completed. Failed OSS deletes
  stay in the table and are retried on the next sweep.
- `GET /api/admin/stats` `storage` still reports **local** uploads only; OSS usage lives in
  the OSS console.
- Demo seeding never creates OSS assets.

## Admin settings & stats endpoints

### `GET /api/admin/settings`
→ `{ settings: SiteSettings }`

### `PUT /api/admin/settings`
Body: partial `SiteSettings`. Unknown keys ignored; provided values validated per field
(`contactEmail` must be a valid email or empty; `contactGithub` must be a GitHub username or empty;
`contactDouyin` must be a Douyin ID or empty; `contactDouyinUrl` must be an https douyin.com / iesdouyin.com URL or empty;
`contactQq` must be a 5–12 digit QQ number or empty). → `{ settings: SiteSettings }`

### `GET /api/admin/stats`
```ts
{
  apps: { total: number; published: number; drafts: number };
  releases: number;
  downloads: { total: number; last7Days: number; byDay: Array<{ date: "YYYY-MM-DD"; count: number }> }; // 7 entries, oldest → newest, UTC dates ending today
  storage: { bytes: number; uploads: number }; // uploads table totals
  recentApps: AppSummary[]; // up to 5, updatedAt desc
}
```

## Server implementation requirements

- Source in `server/src/` (TypeScript, ESM). Build with esbuild to `server/dist/index.mjs`
  (`pnpm --filter @softdock/server build`), bundling express/multer etc. so production
  requires only Node 22+ built-ins. `node:sqlite` is a builtin and must stay external.
- Scripts in `server/package.json`: `dev` (`tsx watch src/index.ts`), `build`, `start`
  (`node dist/index.mjs`), `test` (`node --test` via tsx or compiled tests — keep simple:
  tests run against the built bundle or tsx with `node --import tsx --test`).
- Use `DatabaseSync` from `node:sqlite`; enable WAL (`PRAGMA journal_mode = WAL`),
  `PRAGMA foreign_keys = ON`, `busy_timeout`. Create schema on boot (idempotent).
- Tables: `admins`, `sessions`, `settings`, `apps`, `releases`, `assets`, `uploads`,
  `download_events`. Sensible indexes (unique slug, unique app_id+version,
  index paths on foreign keys).
- Env:
  - `PORT` (default `3210`), `HOST` (default `127.0.0.1`)
  - `DATA_DIR` (default `./data`)
  - `WEB_DIST` (optional; if set and directory exists, serve the SPA + static assets with
    history fallback for non-`/api` GET requests; hashed `/assets/*` immutable cache,
    `index.html` no-cache)
  - `PUBLIC_ORIGIN` (e.g. `https://fly117.top`), `ALLOWED_ORIGINS` (comma separated)
  - `ADMIN_USERNAME` (default `admin`), `ADMIN_INITIAL_PASSWORD` (used only when the
    `admins` table is empty). In production if unset, generate a strong random password
    and print it once to stdout (`[softdock] bootstrap admin ...`). In non-production
    if unset, use `softdock-dev` (log a warning).
  - `SESSION_TTL_DAYS` (default 7), `COOKIE_SECURE` (`auto` | `true` | `false`, default auto)
  - `MAX_UPLOAD_MB` (default 2048), `MAX_IMAGE_MB` (default 8)
  - `SEED_DEMO` (`1` → when DB has zero apps and zero releases, insert the fictional demo
    catalog used for local previews; never enabled in production). Demo data must include
    only fictional placeholder products and no uploaded binary files; external assets can
    point to `https://example.com/...` or use local dummy text files? Prefer file assets
    only if demo seeding can create dummy files; simplest: external assets only, and make
    download counts seeded via download_events. Keep demo seeding in a separate module
    `src/seed-demo.ts` so it is easy to skip/replace. Frontend expects demo apps to render
    richly: 3–4 apps, multiple releases, highlights, no screenshots needed.
  - `NODE_ENV` (`production` on the server).
- Security: security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`); JSON body
  limit 1mb; no directory traversal on media/download; sanitize `Content-Disposition`
  filenames; store only password hashes (scrypt with random salt, timing-safe compare);
  store only session token hashes (SHA-256) in DB — cookie holds raw token; never log
  passwords, tokens, or cookies; uploads served with generated names, never executed.
- Structured simple logging to stdout: startup, listening port, errors. No morgan needed.
- Bundle should work from any cwd if `DATA_DIR` is absolute. Graceful shutdown on
  SIGINT/SIGTERM (close server + DB).
- Tests (`server/test/*.test.ts`): cover auth, CSRF, CRUD, release validation, upload
  (image + package), download streaming/redirect/counters, visibility of drafts, settings,
  stats, password change. Use temp DATA_DIR and ephemeral port; do not depend on demo data.
- Keep test fixtures small (tiny PNG, small text package) and clean up temp dirs.
