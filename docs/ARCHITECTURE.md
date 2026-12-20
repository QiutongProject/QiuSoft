# 架构说明

## 1. 总览

QiuSoft 是一个前后端分离、但同源部署的全栈应用：

```text
                         ┌────────────────────────────────────────────────┐
 访客 / 发布者  ──HTTPS──▶│ Nginx (443, Let's Encrypt TLS)                 │
                         │  ├─ /assets/*, /, /index.html  → 静态 SPA 文件   │
                         │  └─ /api/*  ──反代──▶ 127.0.0.1:3210           │
                         └────────────────────────────────────────────────┘
                                                         │
                                          ┌──────────────▼───────────────┐
                                          │ Node 22 + Express 5          │
                                          │  ├─ REST API (/api/*)        │
                                          │  ├─ 会话 / CSRF / 限流 / 上传  │
                                          │  ├─ 下载流式响应 / 外部 302    │
                                          │  └─ node:sqlite (WAL)        │
                                          │      /opt/softdock/data/     │
                                          │        softdock.db + uploads │
                                          └──────────────────────────────┘
```

- **前端**：React 19 单页应用（Vite 构建），静态资源由 Nginx 直接提供；后台代码按路由懒加载，访客不会下载后台 JavaScript。
- **后端**：Express 5 应用，由 esbuild 打成单文件 `server/index.mjs`，生产环境不依赖 `node_modules`，只需要 Node 22+。
- **数据库**：Node 内置 `node:sqlite`（`DatabaseSync`），WAL 模式、外键开启；单文件数据库 + 上传目录。
- **存储**：SQLite 保存元数据；上传的图片与安装包保存在 `DATA_DIR/uploads/<uuid>.<ext>`，由 API 读取/流式发送，不暴露为静态目录。

## 2. 代码组织

### 后端 `server/src/`

| 模块 | 职责 |
| --- | --- |
| `index.ts` / `server.ts` / `app.ts` | 启动、优雅关闭、Express 应用装配、请求日志与错误兜底、静态 SPA 托管（可选 `WEB_DIST`） |
| `config.ts` | 读取环境变量并给出默认值/校验（端口、数据目录、上传限制、Cookie、Origin、`OSS_*` 等） |
| `db.ts` / `repo.ts` | 建表与迁移（含旧 `assets` 表到 `oss` 来源的安全重建）、查询与聚合（应用、版本、资源、上传、`oss_uploads`、下载事件、统计） |
| `oss.ts` / `oss-cleanup.ts` | 阿里云 OSS 集成：`ali-oss` transport、预签名 PUT/GET、HEAD 校验、附件文件名、对象删除与清理辅助 |
| `routes/admin-oss.ts` | `POST /api/admin/oss/upload-url`、`POST /api/admin/oss/complete` |
| `auth.ts` / `security.ts` | scrypt 密码哈希、会话令牌哈希存储、CSRF 校验、Origin 校验、登录限流、安全响应头 |
| `validation.ts` | 对 App / Release / Asset / Settings 的输入校验与规范化 |
| `uploads.ts` | multer 落盘、图片魔数/MIME 校验、SHA-256、包文件存储与读取、孤儿清理 |
| `routes/public.ts` | `/api/site`、`/api/apps`、`/api/apps/:slug`、`/api/updates`、`/api/download/:assetId`、`/api/media/:id` |
| `sitemap.ts` + `app.ts` 中的 `/sitemap.xml` | 每次请求从数据库生成 XML 网站地图：静态公开页 + 所有 `status='published'` 的软件（`/apps/<slug>`），使用 `PUBLIC_ORIGIN`（或请求 Host）生成绝对地址，草稿/后台/API 不收录 |
| `llms.ts` + `app.ts` 中的 `/llms.txt` | 每次请求从数据库生成 llmstxt.org 规范的 Markdown 站点摘要：H1、引用摘要、主要页面、已发布软件列表；草稿/后台/API 不收录 |
| `routes/admin-auth.ts` | 登录、会话探测、登出、修改密码 |
| `routes/admin-apps.ts` | 后台应用 / 版本 / 资源 CRUD |
| `routes/admin-uploads.ts` | 上传、删除未引用上传 |
| `routes/admin-misc.ts` | 设置、统计 |
| `bootstrap.ts` / `seed-demo.ts` | 首次启动管理员创建、演示数据种子（仅 `SEED_DEMO=1`） |
| `sweeper.ts` | 启动时及每小时清理超过 24 小时且未被引用的本地上传与 `oss_uploads`（先删 OSS 对象再删行；失败保留重试；OSS 未启用时跳过 OSS 部分） |

### 前端 `web/src/`

| 目录 | 职责 |
| --- | --- |
| `App.tsx` | 路由表：公开页（`PublicLayout` 包裹）+ 后台（`AuthProvider` + 懒加载路由） |
| `pages/public/` | 首页、全部软件、下载页、更新日志、404 |
| `pages/admin/` | 登录、后台布局、概览、软件管理、编辑器、版本管理、站点设置、扩展指南 |
| `components/public/` | 头部、页脚、搜索面板、Hero 插画、软件卡片、下载面板、下载页区块（概览 / 预览图 / 版本记录） |
| `components/admin/` | 图标上传器、版本编辑弹窗（本地上传 / 阿里云 OSS 直传 / 外部链接三种来源） |
| `components/ui/` | Logo、AppIcon（自动文字图标）、Markdown 渲染、Reveal 入场动画、确认弹窗、主题切换 |
| `registry/detailSections.tsx` | **下载页模块注册表**：按顺序拼装下载页区块，新模块只需注册一项 |
| `lib/platforms.tsx` | **平台注册表**：平台 ID、名称、主色、图标；所有平台相关 UI 从这里读取 |
| `lib/types.ts` | 与 `docs/API.md` 对齐的 TypeScript 类型、默认站点设置、分类建议 |
| `lib/api.ts` | 统一 `fetch` 封装、错误模型、CSRF 头注入、XHR 上传进度、401 广播；OSS 票据申请、直传 XHR PUT、`complete` 调用 |
| `lib/sha256.ts` | 浏览器端分块 SHA-256（`js-sha256`，8 MB 分块，不整文件入内存） |
| `context/` | 主题、Toast、站点设置、后台登录态、上传限制与 `ossEnabled`（来自 session 的 `oss.enabled`） |
| `styles/` | `tokens.css` 设计令牌；`base.css` 重置与通用组件；`public.css` 公开站；`admin.css` 后台 |

## 3. 数据模型

```text
admins 1 ──< sessions
settings (key/value JSON)
uploads (1) ──被引用── assets | apps.icon | apps.screenshots
oss_uploads (1) ──被引用── assets.oss_upload_id      # 阿里云 OSS 直传安装包（pending → ready）

apps (id, slug UNIQUE, name, tagline, description, category, tags JSON, icon, developer,
      website, license, status, featured, highlights JSON, screenshots JSON, timestamps)
  │ 1
  ├────< releases (id, app_id, version, channel, title, notes, released_at, timestamps)
  │          │ 1
  │          └────< assets (id, release_id, app_id, platform, arch, label, source_type,
  │                        url, upload_id, oss_key, oss_upload_id, file_name, size, sha256,
  │                        downloads, sort_order)
  │
  └────< download_events (id, app_id, release_id, asset_id, created_at)   # 统计与 7 日趋势
```

关键规则：

- `apps.slug` 全局唯一，只允许 `[a-z0-9-]`；`releases (app_id, version)` 唯一。
- 每款软件的 `latestRelease` 优先取最新**正式版**（按发布日期倒序，其次创建时间），没有正式版时退回最新版本。
- 资产的 `sourceType`：
  - `file`：引用 `uploads` 中的安装包；`fileName / size / sha256` 由服务端在创建/更新时填入。
  - `external`：保存外部 `url`，下载接口返回 302。
  - `oss`：引用 `oss_uploads`（`oss_upload_id`）并保存服务端生成的对象键 `oss_key`；`fileName / size / sha256` 由 OSS 上传记录填入。对象键只由服务端生成（`releases/<appId>/<uploadId><ext>`），Bucket 为私有；下载接口返回短时签名 302。**`.apk` 使用 `oss` 来源需要配置 `OSS_CUSTOM_DOMAIN`**（绑定 Bucket 的自定义域名，例如 `oss.fly117.top`）：阿里云禁止通过 OSS 默认域名分发 APK（`ApkDownloadForbidden`），即使签名 URL/Range 也不行。配置后：`upload-url` 允许 `.apk`、后台放行、下载签名 URL 使用自定义域名（ali-oss `cname: true`），`GET /api/admin/session` 返回 `oss.apkEnabled=true`；未配置时 `upload-url` 返回 400 `VALIDATION_ERROR`、后台选 APK 时提示改用「上传安装包」。`.exe` 等其他格式不受影响。
- OSS 上传记录生命周期：`pending`（已签发上传 URL，尚未校验）→ `ready`（服务端 HEAD 校验对象存在且大小一致，并保存浏览器计算的 SHA-256）。每个 OSS 上传最多被一个 asset 引用（409 `OSS_UPLOAD_IN_USE`）。
- 下载计数：每次 `GET /api/download/:assetId` 在一个事务内递增 `assets.downloads` 并写入 `download_events`；`HEAD` 不计数。删除资源/版本/软件时对应事件一并删除。
- 删除软件级联删除其版本、资源、下载事件；上传文件由孤儿清理器在 24 小时后回收（避免误删正在编辑中的上传）。
- OSS 清理：删除/替换版本资源时立即 best-effort 删除被移除对象与对应 `oss_uploads` 行；失败则保留行由孤儿清理器重试。清理器同时删除超过 24 小时且未被任何 asset 引用的 `oss_uploads`（含从未 completed 的 pending 上传）及其 OSS 对象。
- 站点设置以键值对存储，读取时与默认值合并；`GET /api/site` 只暴露公开字段。

字段级约束和校验规则见 [API.md](API.md)。

## 4. 关键流程

### 4.1 发布流程

```text
后台 AppEditorPage
  ├─ POST /api/admin/apps                 创建草稿/已发布软件
  ├─ POST /api/admin/uploads (icon)       上传图标，返回 /api/media/<id>
  └─ 跳转 ReleasesPage?new=1
       └─ ReleaseEditorModal
            ├─ 本地上传：POST /api/admin/uploads (package) → 流式落盘 + 服务端 SHA-256
            ├─ OSS 直传：POST /api/admin/oss/upload-url → 浏览器 PUT 到 OSS（同时分块计算 SHA-256）
            │            → POST /api/admin/oss/complete（服务端 HEAD 校验对象与大小）
            └─ POST /api/admin/apps/:id/releases  版本 + 资源（uploadId / ossUploadId / 外部 url）
公开页面刷新后自动出现：
  GET /api/apps          → 卡片
  GET /api/apps/:slug    → 下载页（含版本、资源、校验值）
  GET /api/updates       → 更新日志
```

### 4.2 下载流程

```text
访客点击「下载」
  └─ GET /api/download/:assetId
       ├─ 本地文件：事务计数 → 读取 uploads/<stored> → 流式响应 attachment
       ├─ OSS 文件：生成短时签名 GET URL（含 attachment 文件名；配置 OSS_CUSTOM_DOMAIN 时使用自定义域名）→ 事务计数 → 302 到 OSS（未配置自定义域名时 APK 不允许走 OSS）
       └─ 外部链接：事务计数 → 302 Location: <url>
```

公开下载只允许属于「已发布软件」的资源；草稿软件的下载接口返回 404。

### 4.3 认证流程

```text
POST /api/admin/login {username,password}
  ├─ 限流检查（IP，8 次失败 / 10 分钟）
  ├─ 校验 scrypt 哈希（timing-safe）
  ├─ 生成 32 字节随机会话令牌；DB 只存 SHA-256 摘要；CSRF 令牌随会话存储
  └─ Set-Cookie: softdock_session=<token>; HttpOnly; SameSite=Lax; Secure; Path=/
后台写请求：
  Cookie + X-CSRF-Token + Origin 校验 → 通过后执行
GET /api/admin/session
  返回 { authenticated, user, csrfToken, limits }
```

- 前端 `AuthProvider` 启动时探测会话，保存 CSRF 令牌到内存；所有后台写请求由 `api.ts` 自动附带 `X-CSRF-Token`。
- 任一后台请求返回 401 时派发 `softdock:unauthorized` 事件，登录态被清空，受保护路由跳转登录页。
- 修改密码会更新哈希并删除该管理员的其他会话，当前会话保留。

### 4.4 网站地图（`/sitemap.xml`）

```text
爬虫 / 浏览器 → GET https://fly117.top/sitemap.xml
  └─ Nginx `location = /sitemap.xml`（精确匹配，避免被 SPA fallback 成 index.html）
       └─ 反代 http://127.0.0.1:3210/sitemap.xml
            └─ Node: SELECT slug, updated_at FROM apps WHERE status='published' ORDER BY updated_at DESC, slug ASC
                 → 生成 urlset：/、/apps、/updates + 每个 /apps/<slug>（lastmod = updatedAt）
```

- **无需发布钩子/静态文件**：每次请求实时查询 SQLite，因此发布、下线、删除软件或增删改版本（会更新 `apps.updatedAt`）后，下一次抓取立即反映；`Cache-Control: no-cache`，Cloudflare 默认不缓存 XML（响应头 `cf-cache-status: DYNAMIC`）。
- `/apps/<slug>` 只在 `status='published'` 时出现；草稿、`/admin`、`/api` 永不收录。
- `robots.txt`（`Sitemap: https://fly117.top/sitemap.xml`）与 `index.html` 的 `<link rel="sitemap">` 帮助爬虫发现地图。
- 新增公开路由页面后，记得把该页面加入 `server/src/sitemap.ts` 的静态 URL 列表（当前为 `/`、`/apps`、`/updates`），并同步 `server/src/llms.ts` 的“主要页面”列表。
- 测试：`server/test/sitemap.test.ts` 覆盖空库/草稿、`PUBLIC_ORIGIN`、只收录已发布、`lastmod`、发布/版本更新/下线/删除后的自动变化、`HEAD`。

### 4.5 LLMs 摘要（`/llms.txt`）

```text
AI Agent / LLM → GET https://fly117.top/llms.txt
  └─ Nginx `location = /llms.txt`（精确匹配，避免被 SPA fallback 成 index.html）
       └─ 反代 http://127.0.0.1:3210/llms.txt
            └─ Node: getSettings(db) + SELECT slug, name, tagline, category FROM apps WHERE status='published'
                 → Markdown：H1 站点名、blockquote 简介、主要页面、已发布软件、说明
```

- 与 `sitemap.xml` 一样实时查询 SQLite，无缓存（`Cache-Control: no-cache`），发布/下线/删除软件后立即更新。
- 只列出 `status='published'` 的软件；草稿、`/admin`、`/api` 不收录。链接文本会转义 `[` `]` `\`，标题/简介折叠为单行，避免破坏 Markdown 结构。
- 面向 AI Agent / LLM 的可发现性：Lighthouse 13 的 `agentic-browsing` 分类中 `llms-txt` 审计因此通过（配合无障碍树与 CLS 检查，线上目标分 100）。
- 测试：`server/test/llms.test.ts` 覆盖空库/草稿、`PUBLIC_ORIGIN`、只收录已发布、链接文本转义、发布/下线/删除自动更新、`HEAD`。

### 4.6 前端渲染与扩展点

- 下载页 `AppDetailPage` 由三部分组成：Hero（下载面板 `DownloadPanel`）+ 模块注册表渲染的区块 + 侧栏信息卡。`detailSections` 中每个条目可带 `when(app)` 条件，新增模块无需改动页面文件。
- 平台相关 UI（卡片图标、筛选、下载面板、版本弹窗、后台列表）都通过 `PLATFORMS` 注册表获取名称、颜色与图标。
- 样式全部通过 `tokens.css` 的 CSS 变量驱动，`[data-theme='dark']` 覆盖同名变量即可切换深浅色；`public.css` 与 `admin.css` 不直接写死品牌色（少数深色 CTA 与展示卡片除外）。浅色 `--muted`（`#64695d`）与页脚半透明文字（`rgba(245,243,238,0.62)`）均满足 WCAG AA ≥4.5:1，两套主题下 Lighthouse 可访问性均为 100。
- 代码分割：`App.tsx` 仅首屏 `HomePage` 为 eager import；`AppsPage`、`AppDetailPage`、`UpdatesPage`、`NotFoundPage` 使用 `React.lazy`，`PublicLayout` 用 `<Suspense>` 包裹 `<Outlet />`（加载占位 `.public-route-loading`）；`SearchDialog` 首次打开时才下载；`marked` + `DOMPurify` 因此落在独立的 `Markdown` chunk。首屏 JS 约 106 kB gzip，其余页面按需加载。

## 5. 安全设计摘要

| 风险 | 措施 |
| --- | --- |
| 密码泄露 | scrypt + 每密码随机盐；DB 不存明文；日志不打印密码/令牌/Cookie；初始引导密码首次启动后从 `.env` 移除 |
| 会话劫持 | 随机会话令牌仅存哈希；`HttpOnly`、`SameSite=Lax`、生产 `Secure`；可修改密码吊销其他会话 |
| CSRF | 自定义头 `X-CSRF-Token`（不依赖跨站可发的简单请求）+ `SameSite` + `Origin` 白名单校验 |
| 暴力登录 | 内存限流 + `Retry-After`；错误信息不区分用户名/密码 |
| 恶意上传 | 随机存储名；图片扩展名/MIME/魔数三重校验；禁止 SVG/HTML；上传目录不可被 Web 服务器执行或直接访问 |
| 路径穿越 | 上传/下载只通过数据库 ID 查找，绝不拼接用户提供的路径；下载文件名经过清洗与编码 |
| XSS | React 默认转义；发布者 Markdown 经 `marked` + `DOMPurify` 白名单净化，外链加 `noopener noreferrer nofollow`；Nginx CSP 禁止内联脚本 |
| 点击劫持 / 嗅探 | `X-Frame-Options: DENY`、CSP `frame-ancestors 'none'`、`X-Content-Type-Options: nosniff` |
| 传输安全 | Let's Encrypt TLS，HTTP→HTTPS 301，HSTS；仅本机回环监听应用端口 |
| 越权 | 所有 `/api/admin/*`（除登录/会话探测）需有效会话；公开接口只返回已发布内容 |
| OSS 凭据与直传 | AccessKey 只存于服务器 `.env`（`root:root 0600`），仅授权单个 Bucket 的 RAM 子账号，不写日志、不进代码/前端；预签名 URL 限定单个对象、单个方法（PUT/GET）和短有效期；对象键由服务端生成；上传票据与 complete 仅管理员可调用；Bucket 私有 + 阻止公共访问；CORS 只允许站点来源；SHA-256 由管理员浏览器分块计算、服务端校验对象存在与大小 |
| 大文件滥用 | Nginx 与后端双重上传上限（默认 2 GB / 8 MB）；OSS 直传服务端同样校验 `size ≤ MAX_UPLOAD_MB`；JSON 体 1 MB 上限；单版本最多 20 个资源 |
| 进程权限 | systemd `User=www` + 只读系统 + 仅 `data/` 可写；`.env` 为 root-only |

## 6. 运行时与部署

- 生产发布由 `scripts/deploy-release.sh` 完成：本地构建 → 上传到 `/opt/softdock/releases/<UTC 时间戳>` → 设置 `root:www` 只读权限 → 原子切换 `/opt/softdock/current` 符号链接 → 重启 `softdock.service` → 轮询 `/api/health` → `nginx -t && nginx -s reload` → 清理旧版本（保留 5 个）。
- Nginx 动态配置（安全头片段）也随发布包进入 releases 目录，切换后 reload 即生效；但 vhost 本身（如 `/sitemap.xml`、`/llms.txt` 的精确反代 location）不在发布包内，修改后需手动 `scp` 到 `/www/server/panel/vhost/nginx/fly117.top.conf` 并 reload。
- 数据目录位于 releases 之外，升级不会触碰 `/opt/softdock/data` 与 `/opt/softdock/.env`；数据库结构迁移（例如为 `oss` 来源重建 `assets` 表）在启动时自动、幂等执行，升级前仍应备份。
- 线上 `fly117.top` 与 `oss.fly117.top` 均由 Cloudflare 代理：页面、`/api/` 与 OSS 签名下载（`https://oss.fly117.top/...`）经 Cloudflare；浏览器直传 OSS（`upload-url` 返回的 `*.aliyuncs.com` 预签名 PUT）不经过 Cloudflare；Cloudflare 不代理 SSH，部署脚本通过 `SOFTDOCK_REMOTE` 指定源站（例如 `SOFTDOCK_REMOTE=root@YOUR_SERVER_IP`）。
- OSS 默认域名（`*.aliyuncs.com`）禁止公网分发 `.apk`：签名 GET 与 Range 请求也会返回 400 `ApkDownloadForbidden`（HEAD 正常）；必须绑定自定义 CNAME 域名才能从 OSS 分发 APK。后端通过 `OSS_CUSTOM_DOMAIN` 支持该模式：下载 GET 使用 ali-oss `cname: true` 对自定义域名签名，PUT/HEAD/DELETE 仍走默认端点；`/api/admin/session` 暴露 `oss.apkEnabled`，配置后才允许 APK 使用 OSS。**生产已配置 `OSS_CUSTOM_DOMAIN=oss.fly117.top`（Cloudflare 橙云代理），7 个 APK 资产全部使用 OSS 分发**；未配置时 APK 使用本地上传/本地存储，`.exe` 等可继续使用 OSS。
- systemd 单元需要 `RestrictAddressFamilies=... AF_NETLINK`（OSS SDK 启动时调用 `os.networkInterfaces()`）；Nginx CSP 的 `connect-src` 必须包含 `https://*.aliyuncs.com`（浏览器直传 OSS），并放行 Cloudflare Web Analytics 所需来源。
- 详细部署步骤与线上配置见 [DEPLOYMENT.md](DEPLOYMENT.md)。
