# QiuSoft · 软件发布与下载站框架

[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)
[![GitHub](https://img.shields.io/badge/GitHub-qiutongproject%2FQiuSoft-11130f?logo=github)](https://github.com/qiutongproject/QiuSoft)

> 好软件，值得被认真下载。

QiuSoft 是一个**现代、可扩展的软件发布与下载网站框架**：对外提供软件目录、通用下载页与更新日志，对内提供发布者后台，用来管理软件、版本、安装包与站点文案。项目已开源（MIT）：<https://github.com/qiutongproject/QiuSoft>。

框架本身**不包含任何具体软件的页面或内置内容**：所有软件卡片与下载页都由数据驱动、按模板自动生成。仓库不内置任何软件；线上内容全部来自发布者在后台创建的数据，演示截图中的虚构软件只在本地 `SEED_DEMO=1` 时生成。

> **品牌与内部标识说明**：网站现已更名为 **QiuSoft**，所有面向访客与发布者的界面、默认文案、文档和截图均使用 QiuSoft。为避免破坏现有部署、登录会话与运维脚本，源码中的 `softdock` 包名、`/opt/softdock` 部署路径、`softdock.service` 服务名、`softdock_session` Cookie 与 `softdock-theme` 本地存储键等**内部技术标识保持不变**（可理解为内部代号）。

- 线上站点：<https://fly117.top>
- 发布者后台：<https://fly117.top/admin>
- 首次部署时通过环境变量 `ADMIN_USERNAME` / `ADMIN_INITIAL_PASSWORD` 创建管理员（详见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)）；登录后可在「站点设置 → 账号安全」中修改密码。

![首页（演示数据）](docs/screenshots/home-demo-light.png)

| 通用下载页 | 发布者后台 |
| --- | --- |
| ![下载页（演示数据）](docs/screenshots/download-page-demo-light.png) | ![后台概览（演示数据）](docs/screenshots/admin-dashboard-demo-light.png) |

![版本编辑器：上传安装包 / 阿里云 OSS 直传 / 外部链接（演示数据）](docs/screenshots/oss-upload.png)

> 截图中的演示软件（墨记 InkNote、潮汐专注 TideFocus、帧率工坊 FrameSmith、端口哨兵 PortSentry）是虚构的占位内容，仅在本地开启 `SEED_DEMO=1` 时生成，**不会**出现在生产数据库里。线上当前状态见 [production-home.png](docs/screenshots/production-home.png)、[production-admin-dashboard.png](docs/screenshots/production-admin-dashboard.png)、[production-admin-apps.png](docs/screenshots/production-admin-apps.png)。

---

## 功能总览

### 面向访客

- **首页**：Hero 首屏、公告条（可配置）、软件搜索、热门分类、精选软件、能力介绍与发布者入口。
- **全部软件**：按关键词、分类、平台筛选，支持「最近更新 / 下载最多 / 最新上架 / 名称」排序，筛选条件同步到 URL；空结果有引导。
- **通用下载页 `/apps/:slug`**：自动识别访客系统并选中对应安装包，支持多平台切换、同平台多架构选择；展示版本号、更新日期、下载量、SHA-256 复制、软件亮点、Markdown 详细介绍、预览图画廊（含灯箱）、完整版本记录与安装包列表、侧栏版本信息与官网/联系入口、相关软件推荐。
- **更新日志 `/updates`**：按月份聚合全部已发布软件的版本更新，支持长说明折叠展开。
- **网站地图 `/sitemap.xml`**：根据数据库实时生成，自动包含首页、全部软件、更新日志与所有**已发布**软件（草稿、后台与 API 不收录）；发布、下线、删除软件或更新版本后立即生效，无需手工维护。`robots.txt` 与页面 `<link rel="sitemap">` 均指向它。
- **AI / LLM 站点摘要 `/llms.txt`**：按 [llmstxt.org](https://llmstxt.org/) 规范动态生成 Markdown 摘要（站点信息、主要页面、已发布软件列表），方便大模型与 AI Agent 理解与引用；同样随发布/下线/删除自动更新。
- **全局搜索**：`Ctrl/⌘ + K` 打开搜索面板，键盘上下选择、回车直达下载页。
- **深色 / 浅色主题**：跟随系统偏好，可手动切换并持久化；两套主题的正文/页脚对比度均按 WCAG AA（≥4.5:1）校准，Lighthouse 可访问性 100。
- **响应式与可访问性**：桌面、平板、手机布局；语义化标签、键盘焦点可见、`prefers-reduced-motion` 降级、跳到主要内容链接。
- **加载性能**：首页为唯一首屏页面，其余公开页面（全部软件 / 下载页 / 更新日志 / 404）与搜索弹窗按需拆包；Markdown 渲染独立 chunk，首屏 JS 由约 147 kB gzip 降至约 106 kB gzip；字体与静态资源长缓存。
- **404 页面**、移动端导航抽屉、轻提示。

### 面向发布者（`/admin`）

- **登录与会话**：独立登录页；scrypt 密码哈希；Session Cookie 为 `HttpOnly + SameSite=Lax + Secure`（生产）；登录失败限流；修改密码后吊销其他会话。
- **概览**：已发布软件、累计下载、版本总数、存储占用，近 7 天下载趋势，发布清单进度，最近编辑的软件。
- **软件管理**：搜索、按状态（全部 / 已发布 / 草稿）筛选、编辑、查看下载页、管理版本、删除确认。
- **软件编辑器**：名称与访问路径（自动生成 slug）、简介、分类、开发者、标签、Markdown 详细介绍、功能亮点、预览图（可上传或多链接）、图标上传、官网、许可证、草稿/已发布、精选开关；右侧实时显示公开地址。
- **版本与安装包**：新增/编辑/删除版本；正式版 / 测试版通道；版本号唯一校验；更新说明 Markdown；每个版本最多 20 个下载资源，支持三种来源：**本地上传**（单文件默认最大 2 GB，带上传进度、自动计算大小与 SHA-256）、**阿里云 OSS 直传**（浏览器用后端签发的临时签名直传 OSS，不经过本站服务器；浏览器端分块计算 SHA-256，Bucket 保持私有；下载由后端返回短时签名 302 链接；删除/替换版本时同步清理 OSS 对象；**注意：阿里云禁止通过 OSS 默认域名分发 APK**；配置 `OSS_CUSTOM_DOMAIN`（绑定 Bucket 的自定义下载域名，如 `oss.fly117.top`）后 APK 可正常使用 OSS，未配置时 `.apk` 只能本地上传，后台与服务端都会拦截并提示）或**外部链接**；编辑版本时可保留已有上传文件而无需重新上传。OSS 是否显示由服务端 `OSS_*` 环境变量决定，未配置时自动隐藏。
- **站点设置**：站点名称、标语、描述、联系邮箱、QQ 号、站长 GitHub、抖音号、抖音主页链接、备案号、页脚寄语、顶部公告、首页徽标/主标题/副标题，带实时预览；账号密码修改。联系方式显示在页脚「联系」栏：GitHub 链接到主页；抖音优先使用「抖音主页链接」直达，未填时按抖音号搜索；QQ 点击通过 QQ 官方协议直达资料卡（桌面 `tencent://ContactInfo`，手机 `mqqapi://card/show_pslcard`）。
- **扩展指南**：后台内置图文说明，列出数据模型、扩展点与示例代码。

### 安全与可靠性

- 本地文件通过 `/api/download/:assetId` 以 `Content-Disposition: attachment` 流式下载；外部链接返回 `302` 并同样统计下载次数；OSS 文件先生成短时签名 URL（默认 300 秒）再 `302` 跳转，下载仍经过本站计数，OSS 对象键与 AccessKey 永不下发到浏览器。配置 `OSS_CUSTOM_DOMAIN` 后，OSS 下载签名 URL 使用该自定义域名（Bucket 需绑定 CNAME 并配置 HTTPS 证书）。
- OSS 使用仅授权单个 Bucket 的 RAM 子账号 AccessKey，只保存在服务器 `/opt/softdock/.env`（`root:root 0600`），不写日志、不进代码、不返回给前端；Bucket 为私有 + 阻止公共访问，浏览器直传依赖限定站点的 CORS 规则。
- 上传文件使用随机生成的文件名存储，不在 Web 根目录中执行；图片校验扩展名/MIME 与文件魔数，仅允许 PNG / JPEG / WebP / GIF / AVIF，拒绝 SVG / HTML。
- 所有后台写操作要求会话 Cookie + `X-CSRF-Token` 请求头，并校验 `Origin`；JSON 请求体限制 1 MB。
- 登录错误次数在内存中限流（每 IP 10 分钟 8 次失败），返回 `Retry-After`。
- 生产 Nginx 启用 TLS 1.2/1.3、HSTS、CSP、`X-Content-Type-Options`、`X-Frame-Options: DENY`、`Referrer-Policy`、`Permissions-Policy`、COOP；只反代 `127.0.0.1:3210`。
- systemd 服务以 `www` 用户运行，开启 `NoNewPrivileges`、`ProtectSystem=full`、`ProtectHome`、`PrivateTmp`、`ReadWritePaths=/opt/softdock/data` 等加固项。
- SQLite 开启 WAL 与 `foreign_keys`；删除软件/版本会级联清理版本、资源、下载事件；删除版本/软件时同步清理被移除 OSS 资源对应的对象，孤儿 OSS 上传与本地孤儿文件由清理器在 24 小时后回收。
- 服务端 **65 项**自动化测试覆盖认证、CSRF、限流、应用/版本/上传/下载、设置、统计、演示种子、优雅关闭、OSS 上传/签名下载/清理/旧库迁移，以及网站地图与 `llms.txt` 的静态页/已发布软件/自动更新；前端通过完整的浏览器端到端流程验证（含真实 OSS 的本地与生产 E2E）。

---

## 技术栈

| 层 | 选型 | 说明 |
| --- | --- | --- |
| 前端 | React 19、React Router 7、Vite 8、TypeScript | 原生 CSS 设计令牌 + 组件样式；无重型 UI 框架；后台页面按路由懒加载 |
| 内容渲染 | `marked` + `DOMPurify` | 发布者填写的 Markdown 会经过白名单净化后渲染 |
| 后端 | Node.js 22+、Express 5、`node:sqlite`、multer、`ali-oss` | 使用 Node 内置 SQLite，无需额外数据库服务；OSS 为可选安装包存储 |
| 构建 | esbuild 单文件打包（服务端）+ Vite（前端） | 生产环境只需 Node 22+，服务端无 `node_modules` 依赖；单文件约 2.9 MB（含 ali-oss） |
| 部署 | Nginx、systemd、Let's Encrypt（certbot）、Cloudflare（代理） | 静态资源由 Nginx 直接提供，`/api/*` 反代到本机 Node 服务；页面/API 经 Cloudflare，OSS 直传与下载直连 OSS |

---

## 目录结构

```text
softdock/
├── web/                       # 前端（React + Vite）
│   ├── public/                # favicon、theme-init.js、robots.txt、manifest
│   └── src/
│       ├── components/
│       │   ├── public/        # 站点头部/页脚、搜索、卡片、Hero 插画、下载面板、详情区块
│       │   ├── admin/         # 图标上传、版本编辑弹窗
│       │   └── ui/            # Logo、AppIcon、Markdown、Reveal、ConfirmDialog 等
│       ├── context/           # 主题、Toast、站点设置、后台登录态
│       ├── lib/               # API 客户端、类型、平台注册表、格式化、hooks、剪贴板
│       ├── pages/
│       │   ├── public/        # 首页、目录、下载页、更新日志、404
│       │   └── admin/         # 登录、布局、概览、软件管理、编辑器、版本、设置、指南
│       ├── registry/
│       │   └── detailSections.tsx  # 下载页模块注册表（扩展入口）
│       └── styles/            # tokens / base / public / admin
├── server/                    # 后端（Express 5 + node:sqlite，TypeScript）
│   ├── src/                   # 路由、校验、认证、上传、下载、SQLite、演示种子
│   ├── test/                  # 45 项自动化测试（node:test）
│   ├── scripts/build.mjs      # esbuild 打包为 dist/index.mjs
│   └── README.md              # 后端实现细节、环境变量、错误码
├── deploy/                    # 生产部署配置与脚本
│   ├── nginx/                 # fly117.top.conf（HTTPS）、HTTP 引导配置、安全响应头
│   ├── systemd/softdock.service
│   ├── env.production.example
│   └── backup.sh
├── scripts/deploy-release.sh  # 本地构建 → 上传 → 原子切换 → 重启/健康检查
├── docs/
│   ├── API.md                 # 前后端 API 契约（单一事实来源）
│   ├── ARCHITECTURE.md        # 架构与数据流
│   ├── EXTENDING.md           # 扩展指南：模块、平台、页面、接口
│   ├── DEPLOYMENT.md          # 本次上线记录与运维手册
│   └── screenshots/           # 生产空状态与演示数据截图
├── pnpm-workspace.yaml
└── package.json
```

---

## 本地开发

要求：Node.js ≥ 22.5、pnpm（推荐 11+；仓库使用 pnpm 12 生成锁文件）。

```bash
cd softdock
pnpm install

# 终端 A：启动后端（演示数据 + 开发管理员）
DATA_DIR=./.qa/data SEED_DEMO=1 ADMIN_INITIAL_PASSWORD=dev-password-123 NODE_ENV=development \
  pnpm --filter @softdock/server dev

# 终端 B：启动前端（Vite 将 /api 代理到 127.0.0.1:3210）
pnpm dev:web
```

- 前台：<http://127.0.0.1:5173>
- 后台：<http://127.0.0.1:5173/admin>（`admin` / `dev-password-123`）
- 开启 `SEED_DEMO=1` 且数据库为空时会写入 4 款虚构演示软件（`inknote`、`framesmith`、`portsentry`、`tidefocus`）与约 3,859 条演示下载记录；不需要演示数据时去掉该变量即可得到空站点。
- 后端不自动读取 `.env` 文件，环境变量需在 shell 中导出（生产环境由 systemd `EnvironmentFile=` 注入）。
- 演示模式/首次启动的完整环境变量说明见 [server/README.md](server/README.md) 与 [server/.env.example](server/.env.example)。

### 构建与测试

```bash
pnpm build          # 构建 server/dist/index.mjs + web/dist
pnpm typecheck      # 前端 TypeScript 检查
pnpm test:server    # 后端 45 项测试
pnpm start          # 直接运行构建后的服务端（需自行设置环境变量）
```

### 仅用单个 Node 进程预览构建产物

```bash
pnpm build
DATA_DIR=./.qa/data WEB_DIST=./web/dist PORT=3211 SEED_DEMO=1 \
  ADMIN_INITIAL_PASSWORD=dev-password-123 NODE_ENV=development node server/dist/index.mjs
# 打开 http://127.0.0.1:3211
```

---

## 快速发布一款软件

1. 打开 `/admin` 登录发布者后台。
2. 点击「发布新软件」，填写名称、访问路径、简介、分类、介绍与图标；可以先保存为草稿。
3. 在「版本与安装包」中新增版本，填写版本号、更新说明，选择安装包来源（本地上传 / 阿里云 OSS 直传 / 外部链接）；点击「发布版本」。
4. 回到「编辑基础信息」，把状态改为「已发布」并保存。
5. 下载页 `https://fly117.top/apps/<slug>`、软件目录、首页与更新日志会自动出现这款软件。

> 已发布的软件若还没有安装包，下载页会显示「安装包正在准备中」；后台上传安装包后立即出现下载入口。

---

## 扩展性设计

框架以「数据驱动页面 + 模块注册 + 契约先行」为核心，后续添加新的下载页能力时不需要改动已有页面逻辑：

| 想做什么 | 改哪里 |
| --- | --- |
| 给下载页加一个新区块（常见问题、系统要求、视频演示…） | 新建组件并在 `web/src/registry/detailSections.tsx` 的 `detailSections` 数组追加一项；`AppDetailPage` 自动渲染，可用 `when` 控制显隐 |
| 支持新平台（如 HarmonyOS） | 在 `web/src/lib/types.ts` 的 `Platform` / `PLATFORM_ORDER`、`web/src/lib/platforms.tsx` 注册表和服务端平台白名单中各加一个标识；筛选器、卡片、下载面板与版本表单自动适配 |
| 添加新页面（如开发者文档、常见问题页） | 在 `web/src/pages/public/` 新建页面并在 `web/src/App.tsx` 的公开路由中注册；后台页面同理使用懒加载注册 |
| 新增数据字段或接口 | 先改 `docs/API.md`，再同步 `server/src/` 与 `web/src/lib/types.ts` |
| 调整整体视觉风格 | 修改 `web/src/styles/tokens.css` 中的设计令牌（颜色、圆角、阴影、字体、深浅色）；组件样式在 `base.css` / `public.css` / `admin.css` |
| 更换或扩展下载源 | 当前支持「本地上传」与「外部链接」两种 `sourceType`；可在服务端资源模型与 `DownloadPanel` / `ReleaseEditorModal` 中按同样模式增加第三种来源 |

更详细的步骤、代码示例与注意事项见 [docs/EXTENDING.md](docs/EXTENDING.md)。

---

## 文档索引

- [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) — 线上部署记录、服务器布局、Nginx/systemd/TLS 配置、发布与回滚、备份、排障。
- [docs/CLOUDFLARE.md](docs/CLOUDFLARE.md) — Cloudflare Free 的安全设置、WAF/速率限制/缓存规则、免费额度最大化与部署后自动 Purge。
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — 架构、请求链路、数据模型、认证与安全设计。
- [docs/EXTENDING.md](docs/EXTENDING.md) — 扩展指南与常见扩展做法。
- [docs/API.md](docs/API.md) — 完整 REST API 契约、校验规则与数据形状。
- [server/README.md](server/README.md) — 后端实现细节、环境变量、错误码、测试矩阵。

---

## 环境变量（生产）

生产环境变量位于服务器 `/opt/softdock/.env`（`root:root 0600`，不入库），模板见 [deploy/env.production.example](deploy/env.production.example)。常用项：

| 变量 | 生产值 / 说明 |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` / `HOST` | `3210` / `127.0.0.1`（仅本机监听，由 Nginx 反代） |
| `DATA_DIR` | `/opt/softdock/data`（SQLite 数据库与 `uploads/`） |
| `PUBLIC_ORIGIN` | `https://fly117.top` |
| `COOKIE_SECURE` | `true` |
| `ADMIN_USERNAME` / `ADMIN_INITIAL_PASSWORD` | 仅当管理员表为空时用于首次创建管理员；首次启动后已从 `.env` 移除 |
| `SESSION_TTL_DAYS` | `7` |
| `MAX_UPLOAD_MB` / `MAX_IMAGE_MB` | `2048` / `8`（Nginx `client_max_body_size` 与之匹配；同时约束 OSS 单文件大小） |
| `OSS_REGION` / `OSS_BUCKET` / `OSS_ENDPOINT` | `oss-cn-beijing` / `qiusoft-releases-example` / `oss-cn-beijing.aliyuncs.com` |
| `OSS_CUSTOM_DOMAIN` | `oss.fly117.top`（绑定 Bucket 的自定义下载域名，Cloudflare 橙云代理；OSS 下载签名使用该域名并允许 APK 使用 OSS） |
| `OSS_ACCESS_KEY_ID` / `OSS_ACCESS_KEY_SECRET` | 仅授权该 Bucket 的 RAM 子账号密钥（仅存于 `.env`，`0600`） |
| `OSS_UPLOAD_TTL_SECONDS` / `OSS_DOWNLOAD_TTL_SECONDS` | `1800` / `300`（直传与下载签名 URL 有效期） |
| `SEED_DEMO` | 生产**不要**启用 |

其余变量与默认值见 [server/.env.example](server/.env.example)。

---

## 在线实例（fly117.top）

> 以下为本项目的一个实际线上部署快照，供参考；部署你自己的实例时，服务器、Bucket、域名与账号请替换为你的配置。

- 站点：<https://fly117.top>（Cloudflare 代理 + 源站 Nginx；Let's Encrypt 证书自动续期；HTTP 自动 301 到 HTTPS）。
- 后台：<https://fly117.top/admin>（已初始化管理员账号；管理员密码由站长保管；初始密码不再保存在服务器磁盘上）。
- 内容：线上已有发布者通过后台发布的软件（本仓库不内置任何软件；演示截图中的虚构软件不进入生产数据库）。截至 2026-12-20 线上已有 9 款已发布软件：`xchat`、`tiktok`、`echo-musci`、`qiubrowser`、`inread`、`novelforge`、`libretv`、`qiuaichat`、`qiuexplorer`。
- 安装包存储：已启用阿里云 OSS（`qiusoft-releases-example`，华北2·北京，私有 Bucket + 阻止公共访问）；后台发布版本时可选择「阿里云 OSS」直传，也可继续使用本地上传或外部链接。
- APK 与 OSS：已配置 `OSS_CUSTOM_DOMAIN=oss.fly117.top`（CNAME → OSS Bucket 默认 Endpoint，Cloudflare 橙云代理，HTTPS 由 Cloudflare 边缘证书提供）。线上 7 个 APK 资产（`QiuAiChat.apk`、Echo 正式版/Debug 版、`NovelForge-Android-v1.0.0.apk`、`InkRead-Android-v1.0.0.apk`、`LibreTV.apk`、`TikTok.apk`）已全部迁移到 OSS；`/api/download/:assetId` 返回 302 到 `https://oss.fly117.top/...` 的短时签名 URL（仍经本站计数），实测 Range 206 与整包 SHA-256 校验通过。`InRead.exe`、`QiuBrowser-Setup-1.0.0.exe` 同样经该自定义域名分发；本地仅保留 `NovelForge.exe`、`Xchat-2.0.2.apk.1` 两个文件资源（`data/uploads` 约 117 MB）。
- 网站地图：<https://fly117.top/sitemap.xml> 实时生成，当前已包含已发布软件（如 `/apps/novelforge`）；`robots.txt` 与页面 `<link rel="sitemap">` 已指向该地址，发布/下线/删除软件后自动生效。
- AI / LLM 摘要：<https://fly117.top/llms.txt> 动态生成，包含站点说明、主要页面与已发布软件；与网站地图同样自动更新。
- 服务器路径：`/opt/softdock/current`（当前版本）、`/opt/softdock/releases/`（历史版本，保留最近 5 个）、`/opt/softdock/data`（数据）。
- 运维入口：`systemctl status softdock`、`journalctl -u softdock -f`、`/www/server/panel/vhost/nginx/fly117.top.conf`。
- 发布更新：本地执行 `SOFTDOCK_REMOTE=root@<源站IP> bash scripts/deploy-release.sh`；由于 Cloudflare 代理，SSH/SCP 必须直连源站 `root@<源站IP>`（不要用被代理的域名），细节见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。

## 已知边界

- 单机单进程部署：登录限流与在线会话吊销基于单个 Node 进程 + SQLite；不要对同一 `DATA_DIR` 启动多个实例。
- 不支持断点续传 / Range 下载（OSS 签名 URL 本身由 OSS/Cloudflare 支持 Range，浏览器可断点续传；本站固定返回 302，不代理文件流）；本地大文件通过 Nginx 关闭请求/响应缓冲后直接流式转发；OSS 直传为单次 PUT（≤ 5 GB，本站默认上限 2 GB），大文件在弱网下失败时需要重新上传（24 小时后自动清理未完成的 OSS 上传）。
- 外部下载链接由发布者提供，本站只做 302 跳转与计数，无法校验外部文件完整性；需要校验请使用本地上传（服务端计算 SHA-256）或 OSS 直传（浏览器端分块计算 SHA-256，服务端校验对象存在与大小）。
- APK 分发：阿里云 OSS 默认域名不允许下载 `.apk`（`ApkDownloadForbidden`），即使 Bucket 私有 + 签名 URL + Range 请求也不行；`.exe` 等其他格式正常。要让 APK 走 OSS，需给 Bucket 绑定自定义域名（CNAME，国内 Bucket 通常需 ICP 备案，并配置 HTTPS 证书或 Cloudflare 代理），再设置 `OSS_CUSTOM_DOMAIN`。**生产已启用**：`oss.fly117.top`（Cloudflare 橙云代理）；未配置 `OSS_CUSTOM_DOMAIN` 时 APK 仍可使用本地上传，后台与服务端会拦截 APK 走 OSS。详见 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) 的 OSS 章节。
- 后台「存储占用」统计仅包含本地上传；OSS 用量与费用请在阿里云 OSS 控制台查看，Bucket 的版本控制、生命周期与跨域规则由站外 OSS 配置管理。
- 备份不会自动上传到异地；建议按 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) 定期执行并转存。

## 开源协议

本项目基于 [MIT License](LICENSE) 开源，Copyright © 2026 QiutongProject。

欢迎提交 Issue 与 Pull Request；使用、二次开发或部署到自己的服务器均可，请保留原始版权与许可声明。

- GitHub 仓库：<https://github.com/qiutongproject/QiuSoft>
- 问题反馈：<https://github.com/qiutongproject/QiuSoft/issues>
