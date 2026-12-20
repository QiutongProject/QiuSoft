# 部署与运维手册

本文记录 QiuSoft 在 `fly117.top` 上的实际部署方式、服务器布局与日常运维步骤。命令均在 2026-12-19 的部署中实际执行并验证。

## 1. 线上环境

| 项目 | 值 |
| --- | --- |
| 域名 | `fly117.top` 已接入 **Cloudflare 代理**（运维时解析为 `104.21.18.150` / `172.67.182.158` 等，由 Cloudflare 回源） |
| 源站 IP | `YOUR_SERVER_IP`（腾讯云）；**SSH / SCP / 部署脚本必须直连源站 IP**，`ssh root@fly117.top` 会连到 Cloudflare 而超时 |
| 主机 | 腾讯云 OpenCloudOS 9.6（内核 6.6，4 vCPU / 3.6 GB 内存 / 40 GB 磁盘） |
| Web 服务器 | 宝塔面板管理的 Nginx 1.28.3（`/www/server/nginx/sbin/nginx`），配置文件在 `/www/server/panel/vhost/nginx/*.conf` |
| 应用运行时 | Node.js v22.23.1（`/usr/local/bin/node`） |
| 进程管理 | systemd：`softdock.service`，以 `www` 用户运行，仅监听 `127.0.0.1:3210` |
| 证书 | Let's Encrypt ECDSA 证书（certbot 5.8.0，webroot `/var/www/letsencrypt`），`/etc/letsencrypt/live/fly117.top/`，到期日 2027-03-19，自动续期 |
| 应用目录 | `/opt/softdock/current`（符号链接，指向 `/opt/softdock/releases/<UTC 时间戳>`） |
| 数据目录 | `/opt/softdock/data/`（`softdock.db`、`softdock.db-wal`、`uploads/`，`www:www 750`） |
| 环境配置 | `/opt/softdock/.env`（`root:root 600`） |
| 日志 | `journalctl -u softdock`（应用）与 `/www/wwwlogs/`（Nginx，沿用 BT 配置） |

> **Cloudflare 说明（2026-12-19 晚）**：`fly117.top` 随后接入了 Cloudflare 代理。源站 Nginx、应用、证书与数据均未迁移；Cloudflare 只代理 80/443。影响：
> - SSH/SCP 请使用 `root@YOUR_SERVER_IP`；`scripts/deploy-release.sh` 通过 `SOFTDOCK_REMOTE` 指定源站，`fly117.top` 的 22 端口不可用。
> - 浏览器直传 OSS 与签名下载都直连 `*.aliyuncs.com`（不经过 Cloudflare），不受 Cloudflare 请求体大小限制；页面与 `/api/` 经 Cloudflare。
> - CSP 已允许 OSS 直传域名与 Cloudflare Web Analytics 注入的脚本（`connect-src 'self' https://*.aliyuncs.com https://cloudflareinsights.com`、`script-src 'self' https://static.cloudflareinsights.com`）；如不需要 Cloudflare Web Analytics，可在 Cloudflare 控制台关闭，CSP 中对应来源也可移除。
> - 证书续期（`certbot renew --dry-run`）在 Cloudflare 代理开启后仍验证成功；HTTP 自动 301 到 HTTPS。

> 本部署**未改动**服务器上已有的其他站点、数据库、phpMyAdmin 或其他服务，只新增了：
> - `/www/server/panel/vhost/nginx/fly117.top.conf`（新虚拟主机）
> - `/etc/systemd/system/softdock.service` 与 `/opt/softdock/`
> - `/etc/letsencrypt/{live,renewal}/fly117.top` 证书与续期配置
> - 证书续期沿用服务器已有的 certbot cron（执行 `certbot renew --quiet --deploy-hook "nginx -s reload"`）；`fly117.top` 的续期配置带有相同 reload hook。

### 注意：Nginx 由宝塔独立管理

服务器上的 `nginx.service` 是 BT 遗留的失败单元，实际 Nginx 进程由宝塔启动。**不要执行 `systemctl restart nginx`**；统一使用：

```bash
/www/server/nginx/sbin/nginx -t && /www/server/nginx/sbin/nginx -s reload
```

## 2. 目录布局

```text
/opt/softdock/
├── .env                        # 生产环境变量，root:root 0600
├── current -> releases/20261219-173213   # 当前线上版本（拦截 APK 走 OSS 默认域名；APK 改本地存储）
├── releases/
│   ├── 20261219-173213/        # APK OSS 防护版本（当前）
│   │   ├── server/index.mjs    # 单文件后端（root:www，目录 750，文件 640；含 ali-oss、sitemap、llms）
│   │   ├── web/                # Vite 静态构建产物（按路由拆包；APK 选择 OSS 时前端拦截提示）
│   │   └── deploy/softdock-security.inc
│   ├── 20261219-161143/        # 性能/无障碍/llms.txt 版本
│   ├── 20261219-160916/        # 首屏拆包版本
│   ├── 20261219-154133/        # 网站地图版本
│   └── 20261219-145452/        # OSS 版本（保留最近 5 个）
├── backup.sh                   # 备份脚本副本（root 700）
├── data/                       # www:www 750 — 唯一可写目录，升级不触碰
│   ├── softdock.db (+ -wal, -shm)
│   └── uploads/                # 随机命名图片与安装包
└── backups/                    # 手动/计划备份目录，root 0700
```

Nginx 的 `root` 指向 `/opt/softdock/current/web`，安全头 `include` 指向 `/opt/softdock/current/deploy/softdock-security.inc`；切换 `current` 后执行一次 `nginx -s reload` 即可让新版本与新的安全头同时生效。

## 3. 线上配置

### 3.1 `/opt/softdock/.env`

模板见 [deploy/env.production.example](../deploy/env.production.example)。实际生产值：

```dotenv
NODE_ENV=production
PORT=3210
HOST=127.0.0.1
DATA_DIR=/opt/softdock/data
PUBLIC_ORIGIN=https://fly117.top
ADMIN_USERNAME=admin
# ADMIN_INITIAL_PASSWORD 首次启动后已移除（管理员已写入 SQLite）
SESSION_TTL_DAYS=7
COOKIE_SECURE=true
MAX_UPLOAD_MB=2048
MAX_IMAGE_MB=8
# 阿里云 OSS 安装包存储（真实 AccessKey 仅保存在服务器 .env，不写入仓库/文档）
OSS_REGION=oss-cn-beijing
OSS_BUCKET=qiusoft-releases-example
OSS_ENDPOINT=oss-cn-beijing.aliyuncs.com
OSS_ACCESS_KEY_ID=<RAM 子账号 YOUR_RAM_USER 的 AccessKey ID>
OSS_ACCESS_KEY_SECRET=<仅保存于服务器 .env>
OSS_UPLOAD_TTL_SECONDS=1800
OSS_DOWNLOAD_TTL_SECONDS=300
```

- 首次启动时 `ADMIN_INITIAL_PASSWORD` 仅用于在空库中创建管理员；登录验证通过后，该行已被替换为注释并重启服务。**初始密码不再以明文保存在服务器磁盘上**。
- 若需修改上传上限：同时修改 `.env` 中的 `MAX_UPLOAD_MB` 与 Nginx 的 `client_max_body_size`（当前 `2100m`，为 2048 MB 留出 multipart 头部余量），然后 `systemctl restart softdock` 并 reload Nginx。

### 3.2 systemd 单元

文件：[deploy/systemd/softdock.service](../deploy/systemd/softdock.service) → 服务器 `/etc/systemd/system/softdock.service`。

- `ExecStart=/usr/local/bin/node /opt/softdock/current/server/index.mjs`，`WorkingDirectory=/opt/softdock`，`EnvironmentFile=/opt/softdock/.env`。
- 以 `www:www` 运行；`ProtectSystem=full`、`ProtectHome=true`、`PrivateTmp=true`、`NoNewPrivileges=true`、`ReadWritePaths=/opt/softdock/data` 等加固项，仅数据目录可写。
- `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX AF_NETLINK`：**必须包含 `AF_NETLINK`**。OSS SDK 的 HTTP 栈在启动时会调用 `os.networkInterfaces()`/`getifaddrs()`；缺少该协议族时 Node 22 会以 `uv_interface_addresses` `EAFNOSUPPORT`（errno 97）启动失败（本次上线时实际遇到并修复）。
- `Restart=on-failure`；`SIGTERM` 触发服务端优雅关闭（关闭 HTTP 服务与 SQLite）。

常用命令：

```bash
systemctl status softdock
systemctl restart softdock
systemctl stop softdock
journalctl -u softdock -f
journalctl -u softdock -n 100 --no-pager
```

### 3.3 Nginx 虚拟主机

文件：[deploy/nginx/fly117.top.conf](../deploy/nginx/fly117.top.conf) → 服务器 `/www/server/panel/vhost/nginx/fly117.top.conf`（`600 root:root`）。要点：

- `80`：仅保留 `/.well-known/acme-challenge/` 给 certbot，其余 301 到 HTTPS。
- `443`：`http2 on`；TLS 1.2/1.3；证书 `/etc/letsencrypt/live/fly117.top/{fullchain,privkey}.pem`。
- 静态：`root /opt/softdock/current/web`；`/assets/` 1 年 immutable；`/index.html` 与 `/theme-init.js` no-cache；`location /` 做 SPA history fallback（`/apps/:slug`、`/updates`、`/admin/*` 刷新均正常）。
- `/api/`：反代 `http://127.0.0.1:3210`，关闭请求/响应缓冲以流式处理大文件上传与下载，超时 600s，`client_max_body_size 2100m`。
- 安全头（`softdock-security.inc` + server 级 CSP）：HSTS、`X-Content-Type-Options: nosniff`、`X-Frame-Options: DENY`、`Referrer-Policy: strict-origin-when-cross-origin`、`Permissions-Policy`、COOP、CSP。
  - 当前 CSP：`default-src 'self'; script-src 'self' https://static.cloudflareinsights.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self' https://*.aliyuncs.com https://cloudflareinsights.com; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'; upgrade-insecure-requests`。
  - `connect-src` 中的 `https://*.aliyuncs.com` 是 **OSS 浏览器直传必需**（XHR PUT 到 Bucket 域名）；否则线上会报 CSP 拦截（本地无 Nginx CSP 时不会暴露，本次上线时实际遇到并修复）。
  - `script-src https://static.cloudflareinsights.com` 与 `connect-src https://cloudflareinsights.com` 用于放行 Cloudflare 代理自动注入的 Web Analytics 脚本；若在 Cloudflare 控制台关闭 Web Analytics，可移除这两项。
  - CSP 在 `deploy/nginx/fly117.top.conf` 的 server 级与 `/assets/`、`/theme-init.js`、`/index.html` 四处重复定义，修改时需同步全部四处。
- `location = /sitemap.xml` 与 `location = /llms.txt`：精确匹配并反代到 Node（`/sitemap.xml`、`/llms.txt`；**必须显式反代**，否则会落入 SPA fallback 返回 `index.html`）；带安全头 include，后端分别设置 `application/xml; charset=utf-8` / `text/plain; charset=utf-8` 与 `Cache-Control: no-cache`。
- 注意 Nginx `add_header` 不会继承到自带 `add_header` 的 location；因此 `/api/`、`/assets/`、`/theme-init.js`、`/index.html` 都显式 `include` 安全头文件。修改这些 location 时请保留 include。应用 `/api/` 响应不发送 CSP（仅安全头文件中的其他头），不影响前端页面 CSP 的检查。
- **vhost 不在发布包内**：`scripts/deploy-release.sh` 只更新 `releases/`、`current` 与 `softdock-security.inc` 并 reload，不会替换 `/www/server/panel/vhost/nginx/fly117.top.conf`。本次新增 `/sitemap.xml` location 后已手动 `scp` 新 vhost 并 reload；以后修改 vhost 同样需要手动同步。

### 3.4 证书与续期

- 签发命令（已执行）：

```bash
certbot certonly --webroot -w /var/www/letsencrypt -d fly117.top \
  --cert-name fly117.top --non-interactive --agree-tos --key-type ecdsa \
  --deploy-hook "/www/server/nginx/sbin/nginx -s reload"
```

- `certbot renew --cert-name fly117.top --dry-run` 已验证通过（模拟续期成功；**Cloudflare 代理开启后再次验证仍成功**）。续期由 `/etc/cron.d/certbot-e2ee` 驱动；`/etc/letsencrypt/renewal/fly117.top.conf` 中 `authenticator = webroot`、`webroot_path = /var/www/letsencrypt`、`renew_hook = ... nginx -s reload`。
- 手动检查：`certbot certificates | grep -A3 fly117.top`；强制模拟：`certbot renew --cert-name fly117.top --dry-run --no-random-sleep-on-renew`（不加 `--no-random-sleep-on-renew` 时 certbot 会随机延迟最多数分钟）。

### 3.5 阿里云 OSS 安装包存储

安装包支持直传阿里云 OSS，用于把大文件从应用服务器卸载到对象存储；Bucket 保持私有，上传/下载都通过服务端签发的短时签名 URL。

| 项目 | 配置 |
| --- | --- |
| 账号 / RAM 用户 | 账号 `YOUR_ALIYUN_ACCOUNT_ID`；RAM 用户 `YOUR_RAM_USER`（仅用于 QiuSoft OSS 的 AccessKey） |
| Bucket | `qiusoft-releases-example`，华北2（北京），Endpoint `oss-cn-beijing.aliyuncs.com` |
| Bucket 属性 | 标准存储、同城冗余（ZRS）、版本控制关闭、**阻止公共访问开启**、读写权限**私有**、服务端加密无 |
| CORS 规则 | 来源：`https://fly117.top`、`http://127.0.0.1:5173`、`http://localhost:5173`、`http://127.0.0.1:3212`、`http://localhost:3212`；方法：`PUT`、`GET`、`HEAD`；允许 Headers：`*`；暴露 Headers：`ETag`、`x-oss-request-id`；缓存 600s |
| 服务端配置 | `/opt/softdock/.env` 中的 `OSS_REGION`、`OSS_BUCKET`、`OSS_ENDPOINT`、`OSS_CUSTOM_DOMAIN=oss.fly117.top`、`OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET`、`OSS_UPLOAD_TTL_SECONDS=1800`、`OSS_DOWNLOAD_TTL_SECONDS=300`（`root:root 0600`） |
| 自定义下载域名 | `oss.fly117.top`：CNAME → Bucket 默认 Endpoint；Cloudflare 橙云代理（边缘证书 `CN=fly117.top` 覆盖 `*.fly117.top`）；OSS 侧未上传自定义证书，Cloudflare 回源正常；`OSS_CUSTOM_DOMAIN=oss.fly117.top`（2026-12-20 启用） |
| 对象键 | 服务端生成 `releases/<appId>/<uploadId><ext>`，客户端不可指定；下载名由签名 URL 的 `response-content-disposition` 还原原名 |
| 清理 | 删除/替换版本资源时立即 best-effort 删除被移除对象及 `oss_uploads` 行；孤儿/未完成上传 24 小时后由 sweeper 清理并重试失败的删除 |

#### APK 分发限制与事件处理（2026-12-20）

- **现象**：点击 OSS 托管的 APK 下载时，浏览器最终打开 OSS 默认域名并显示 `ApkDownloadForbidden`（`The APK file is not allowed to be distributed in a public network using the OSS endpoint, please use CNAME instead.`）。阿里云禁止通过 `*.aliyuncs.com` 默认域名分发 `.apk`；实测即使 Bucket 私有、带签名 URL、带 `Range` 请求，GET 仍返回 400，HEAD 与 `.exe` 的 GET 正常（203/206，已验证 `InRead.exe` 与 `QiuBrowser` 安装包）。
- **受影响资产**（修复前）：`echo-musci` 的 `Echo-Music-1.0.0-release.apk`（12,997,285 B，SHA-256 `54bf4b45…`）与 `tiktok` 的 `TikTok.apk`（485,042,032 B，SHA-256 `1440dacb…`），均为 `sourceType=oss`；其余 APK 原本就在本地存储。另 `InRead.exe`、`QiuBrowser` 为 OSS 托管的 `.exe`，不受影响。
- **修复**：用本地原文件（与数据库 SHA-256 完全一致）在服务器本机回环通过后台上传 API 注册为本地上传，再通过后台发布版本 API 把两个 APK 资源由 `oss` 切换为 `file`（其他资源保持不变）；旧 OSS 对象由后端自动删除（HEAD → `NoSuchKey`/404），`oss_uploads` 对应行清理。下载恢复为走 `https://fly117.top/api/download/<assetId>`，HEAD 校验 `Content-Length` 与 `Content-Disposition` 正确。
- **防复发**：`POST /api/admin/oss/upload-url` 与 `ReleaseEditorModal` 在**未配置 `OSS_CUSTOM_DOMAIN` 时**对 `.apk`（不区分大小写）直接拒绝并提示改用「上传安装包」（本地存储）；后端不会插入 pending 行、不会签名。`server/test/oss.test.ts` 增加 `.apk` / `.APK` / `.Apk` 断言及自定义域名放行用例。
- **当前存储分工（2026-12-20 迁移后）**：OSS 托管 9 个对象：7 个 APK（`QiuAiChat.apk`、`Echo-Music-1.0.0-release.apk`、`Echo-Music-1.0.0-debug.apk`、`NovelForge-Android-v1.0.0.apk`、`InkRead-Android-v1.0.0.apk`、`LibreTV.apk`、`TikTok.apk`）以及 `InkRead.exe`、`QiuBrowser-Setup-1.0.0.exe`。本地文件资源只剩 `NovelForge.exe`、`Xchat-2.0.2.apk.1`；`data/uploads` 约 117 MB，磁盘余量约 21 GB。
- **让 APK 走 OSS（已启用）**：
  1. 阿里云 OSS 控制台 → Bucket → 域名管理 → 绑定自定义域名 `oss.fly117.top`（已完成；国内 Bucket 通常要求域名已 ICP 备案）。
  2. HTTPS：实际采用 **Cloudflare 橙云代理**，浏览器→Cloudflare 边缘证书（覆盖 `*.fly117.top`）提供 HTTPS；Cloudflare→OSS 回源在当前 SSL 配置下正常（`oss.fly117.top` 未在 OSS 上传自定义证书也可回源成功，响应 403 OSS XML 的 `HostId` 为 `oss.fly117.top`，证明 OSS 按自定义域名路由）。若改为灰云直连，则必须在 OSS 自定义域名上部署公网可信证书（阿里云证书服务/Let's Encrypt 等）。
  3. Cloudflare DNS：`oss` CNAME → Bucket 默认 Endpoint，**Proxied（橙云）**（已完成；公网 DNS 解析到 Cloudflare 104.21.18.150 / 172.67.182.158，本机若缓存旧 OSS IP 需等 TTL 或刷新 DNS）。
  4. 验证：`curl -I https://oss.fly117.top/` 返回 Cloudflare 边缘的 403 OSS XML（`curl ssl_verify=0`，证书 `CN=fly117.top`），无证书错误；临时 APK 对象经 `oss.fly117.top` 签名 GET 返回 206，默认端点对照返回 400 `ApkDownloadForbidden`。
  5. `.env` 已增加 `OSS_CUSTOM_DOMAIN=oss.fly117.top` 并重启；启动日志 `downloadDomain=oss.fly117.top`，`GET /api/admin/session` 返回 `oss: { enabled: true, apkEnabled: true }`；后台可用「阿里云 OSS」上传 APK，下载签名 URL 使用自定义域名。
  6. 迁移现有本地 APK（已完成）：通过后台上传票据（`upload-url` → PUT 到 OSS 默认端点 → `complete`）与版本资源更新把 7 个本地 APK 全部切为 `oss`；本地原文件（8 条旧 `uploads` 记录，含 1 条重复记录）已清理，释放约 698.6 MB；旧 OSS 待清理对象（中断上传）与 pending 记录已删除，`oss_uploads` 现为 9 ready / 0 pending。
  - 回退：移除 `OSS_CUSTOM_DOMAIN` 并重启即可恢复「APK 仅本地上传」模式（已存于 OSS 的 APK 将无法通过默认域名下载，需先迁回本地）；当前线上不回退。
  - 迁移方式说明：本地已有的 APK 从本机直传 OSS（约 5.5–6.6 MB/s），仅存于服务器的 LibreTV 先下载到本机再上传；服务器直传 OSS 实测约 0.4 MB/s，TikTok 这类大文件不宜走服务器单连接上传。

RAM 子账号 `YOUR_RAM_USER` 已附加自定义策略 `QiuSoftOssReleasesPolicy`（只允许访问该 Bucket）：

```json
{
  "Version": "1",
  "Statement": [
    {
      "Effect": "Allow",
      "Action": [
        "oss:PutObject",
        "oss:GetObject",
        "oss:DeleteObject",
        "oss:AbortMultipartUpload",
        "oss:ListParts"
      ],
      "Resource": ["acs:oss:*:*:qiusoft-releases-example/*"]
    },
    {
      "Effect": "Allow",
      "Action": ["oss:GetBucketInfo", "oss:GetBucketCors", "oss:PutBucketCors"],
      "Resource": ["acs:oss:*:*:qiusoft-releases-example"]
    }
  ]
}
```

- 运行时只需要对象级权限（`PutObject`/`GetObject`/`DeleteObject` 等）；Bucket 级 `GetBucketInfo`/`GetBucketCors`/`PutBucketCors` 仅用于诊断与配置 CORS，可按需移除或直接改为在 OSS 控制台维护 CORS。
- 更换 AccessKey 时：在 RAM 控制台新建 Key → 写入 `/opt/softdock/.env` → `systemctl restart softdock` → 验证上传/下载 → 禁用旧 Key。**AccessKey Secret 不会写入代码仓库、文档、日志或任何 API 响应**；若疑似泄露请立即在 RAM 控制台禁用并轮换。
- 站点 `CORS` 来源变更（例如换域名）时，需要同步更新 Bucket CORS 规则；当前来源已包含本地 E2E 端口 `3212`，可按需移除。
- 后台“存储占用”只统计本地上传；OSS 用量、版本控制与生命周期规则在阿里云 OSS 控制台管理。
- **CSP**：`deploy/nginx/fly117.top.conf` 的 `connect-src` 必须包含 `https://*.aliyuncs.com`，否则浏览器直传 OSS 会被 CSP 拦截（`connect-src 'self'` 不够；本地直接用 Node 托管页面时没有 CSP，不会暴露此问题）。当前配置已包含，并在四处 CSP 中同步；生产 E2E 已验证。
- **systemd**：单元必须允许 `AF_NETLINK`（见 3.2），否则 OSS SDK 启动时会导致 Node 22 `EAFNOSUPPORT`。更新该单元后需 `systemctl daemon-reload` 并重启服务；`deploy-release.sh` 不会自动更新单元文件。
- **Cloudflare**：OSS 直传（`PUT https://qiusoft-releases-example.oss-cn-beijing.aliyuncs.com/...`）与签名下载均直达 OSS，不经过 Cloudflare；Cloudflare 只承载页面与 `/api/`。因此 Cloudflare 的 100 MB 请求体限制不影响大安装包上传；站点 CSP 对 Cloudflare 注入的 Web Analytics 已放行（见 3.3）。
- E2E 测试结束后，Bucket 内测试对象均已通过服务端清理逻辑删除（`oss_uploads=0`，脚本对每个创建的对象做 HEAD 校验不存在）；RAM 子账号无 `ListObjects` 权限，未使用列举接口。

### 3.6 网站地图（`/sitemap.xml`）

- **动态生成，无静态文件、无发布钩子**：`server/src/sitemap.ts` 在每次请求时查询 `apps WHERE status='published'`，输出 `/`、`/apps`、`/updates` 与全部已发布软件的 `/apps/<slug>`（`lastmod` 取 `apps.updatedAt`；草稿、`/admin`、`/api` 不收录）。因此发布、下线、删除软件或修改版本后，下一次抓取立即更新。
- **Nginx**：`location = /sitemap.xml` 精确反代到 Node（见 3.3）；Cloudflare 仍代理该路径，但响应头为 `Cache-Control: no-cache`，Cloudflare 返回 `cf-cache-status: DYNAMIC`（不缓存）。
- **发现入口**：`web/public/robots.txt` 含 `Sitemap: https://fly117.top/sitemap.xml`；`web/index.html` 含 `<link rel="sitemap" type="application/xml" href="/sitemap.xml" />`。
- **本地开发**：Vite 已将 `/sitemap.xml` 代理到 `127.0.0.1:3210`；直接用后端 + `WEB_DIST` 运行时由 Express 提供（无需 Nginx）。
- **验证命令**：

```bash
curl -fsS https://fly117.top/sitemap.xml
curl -fsS https://fly117.top/robots.txt | grep Sitemap
```

- 当前线上输出 4 个 URL：`/`、`/apps`、`/updates`、`/apps/novelforge`（全部 `lastmod=2026-12-19T13:11:35.799Z`，与软件 `updatedAt` 一致）。新增公开静态页面时应同步 `server/src/sitemap.ts` 的静态列表（见 `docs/EXTENDING.md` 4.1）。

### 3.7 LLMs 摘要与 AI Agent 可发现性（`/llms.txt`）

- **动态生成**：`server/src/llms.ts` 每次请求读取 `settings` 与 `status='published'` 的软件，按 [llmstxt.org](https://llmstxt.org/) 规范输出 Markdown（H1 + 引用摘要 + 主要页面 + 已发布软件 + 说明）；无缓存，发布/下线/删除后立即更新。草稿、`/admin`、`/api` 不收录。
- **Nginx**：`location = /llms.txt` 精确反代到 Node（见 3.3）；Vite dev 已代理；Cloudflare 返回 `cf-cache-status: DYNAMIC`。
- **线上内容**：`Content-Type: text/plain; charset=utf-8`；当前包含 `https://fly117.top/apps/novelforge`（墨言Ai小说工坊）以及 `/`、`/apps`、`/updates`、`/sitemap.xml` 链接。
- **与 Lighthouse**：Lighthouse 13 的 `agentic-browsing` 分类包含 `llms-txt` 审计（要求站点根目录返回 Markdown 且至少一个 H1），补齐后该分类由 67 → 100。`webmcp-*` 与 `ard-schema` 目前权重为 0，无需实现。
- **验证**：`curl -fsS https://fly117.top/llms.txt`；后端测试 `server/test/llms.test.ts`。

### 3.8 前端性能与可访问性（Lighthouse / PSI）

线上 `fly117.top` 的 PageSpeed Insights 报告（2026-12-19，移动端）显示：Performance 94、Accessibility 96、Best Practices 100、SEO 100、Agentic Browsing 67；主要问题为 Footer/段落对比度 9 处不足、缺少 `llms.txt`、以及 Speed Index 6.3s（首屏内容需等 JS 加载渲染；Cloudflare→国内源站 TTFB 约 1s）。

已做优化（发布 `20261219-161143`）：

- 浅色主题 `--muted` 由 `#6f7468` 调深为 `#64695d`，页脚半透明文字由 `.38–.42` 提升到 `.62`，两套主题均满足 WCAG AA ≥4.5:1。
- 首屏只保留 `HomePage`；`AppsPage` / `AppDetailPage` / `UpdatesPage` / `NotFoundPage` 改为 `React.lazy` + `PublicLayout` 的 `<Suspense>`；`SearchDialog` 首次打开才加载；`marked`+`DOMPurify` 独立为 `Markdown` chunk。首屏 JS 约 147 kB → 106 kB gzip，总传输约 267 kB → 227 kB。
- 新增动态 `/llms.txt`（见 3.7）。

复测（本地 Lighthouse 13.9，移动端、**浅色主题**、模拟节流）：Performance 92、Accessibility 100、Best Practices 100、SEO 100、Agentic Browsing 100；FCP/LCP 约 1.5s，TBT 10ms，CLS 0.008；SI 8.1s（本地 TTFB 与节流模型与 Google PSI 不同，分数会有 ±2 波动）。

> 剩余性能瓶颈：① 首屏内容依赖客户端渲染（React SPA），FCP 后仍有渲染延迟；② PSI 从海外抓取，Cloudflare→腾讯云源站跨地域 TTFB 约 1s。可选的进一步优化（需改架构或 Cloudflare 配置）：为 `/`、`/api/site`、`/api/apps` 配置 Cloudflare Cache Rule（短 TTL + 部署后 purge）；或对首页做服务端渲染/预渲染（需改为 SSR/hydration）。当前未启用，以避免缓存一致性与改造成本。

## 4. 首次部署流程（复现参考）

以下为从零在类似服务器上部署的完整顺序（本次部署已按此执行）：

```bash
# 1) 目录与数据目录
install -d -m 0755 -o root -g root /opt/softdock /opt/softdock/releases
install -d -m 0750 -o www -g www /opt/softdock/data
install -d -m 0700 -o root -g root /opt/softdock/backups

# 2) 写入 /opt/softdock/.env（按 env.production.example，root:root 0600）
#    ADMIN_INITIAL_PASSWORD 使用随机强密码；记录在交付信息中，不入库。

# 3) 安装 systemd 单元
install -m 0644 deploy/systemd/softdock.service /etc/systemd/system/softdock.service
systemctl daemon-reload && systemctl enable softdock

# 4) 先用 HTTP-only 配置让 ACME 校验可达
install -m 0600 deploy/nginx/fly117.top.http.conf /www/server/panel/vhost/nginx/fly117.top.conf
/www/server/nginx/sbin/nginx -t && /www/server/nginx/sbin/nginx -s reload

# 5) 签发证书（见 3.4）

# 6) 推送首个版本（本地执行；SSH 访问源站 root@YOUR_SERVER_IP；Cloudflare 下域名 22 端口不可用）
bash scripts/deploy-release.sh
#    上传 release → 切换 current → 启动 softdock → 健康检查 → reload nginx

# 7) 启用最终 HTTPS 配置（此时 current/deploy/softdock-security.inc 已存在）
install -m 0600 deploy/nginx/fly117.top.conf /www/server/panel/vhost/nginx/fly117.top.conf
/www/server/nginx/sbin/nginx -t && /www/server/nginx/sbin/nginx -s reload

# 8) 验证后重置为干净数据目录（本项目交付时执行），并移除 .env 中的 ADMIN_INITIAL_PASSWORD 后重启
```

### 首次启动管理员与忘记密码

- 首次启动读取 `ADMIN_INITIAL_PASSWORD`（仅当 `admins` 表为空）并在日志中打印 `bootstrap admin ... created from ADMIN_INITIAL_PASSWORD`，不打印密码本身。
- **本次交付**：管理员 `admin` 的初始密码已随交付信息单独告知；首次登录验证后已从 `.env` 移除该行并重启服务，确认仍可正常登录。**请登录后尽快在「站点设置 → 账号安全」修改密码。**
- 忘记密码时的重置步骤（需服务器 root）：

```bash
systemctl stop softdock
install -d -m 0700 /opt/softdock/backups
cp -a /opt/softdock/data/softdock.db /opt/softdock/backups/softdock-before-admin-reset-$(date +%s).db
python3 - <<'PY'
import sqlite3
c = sqlite3.connect('/opt/softdock/data/softdock.db')
c.execute('DELETE FROM sessions')
c.execute('DELETE FROM admins')
c.commit(); c.close()
PY
# 编辑 /opt/softdock/.env，临时加入一行：ADMIN_INITIAL_PASSWORD=<新的随机强密码>
systemctl start softdock
# 用新密码登录 → 「站点设置」中修改密码 → 删除 .env 里的 ADMIN_INITIAL_PASSWORD → systemctl restart softdock
```

> 上面的重置只会清空管理员与会话，不影响软件、版本、安装包与下载统计。

## 5. 发布新版本（日常更新）

本地（仓库根目录）。由于 `fly117.top` 已由 Cloudflare 代理，SSH/SCP 需直连源站 `root@YOUR_SERVER_IP`；部署脚本通过 `SOFTDOCK_REMOTE` 指定目标（必填）。需已配置可登录该地址的 SSH 密钥/agent，或交互式输入 root 密码。**不要把密码写进脚本或仓库**；非交互场景可临时用 `SSH_ASKPASS` 辅助：

```bash
SOFTDOCK_REMOTE=root@YOUR_SERVER_IP bash scripts/deploy-release.sh
# 自定义远端目录：SOFTDOCK_REMOTE=root@YOUR_SERVER_IP SOFTDOCK_REMOTE_BASE=/opt/softdock bash scripts/deploy-release.sh
```

脚本行为：

1. `pnpm build` 重新构建服务端单文件包与前端静态资源。
2. 打包为 `releases/<UTC 时间戳>/`（`server/index.mjs`、`web/`、`deploy/softdock-security.inc`），通过 `scp` 上传；可用 `SOFTDOCK_REMOTE`、`SOFTDOCK_REMOTE_BASE` 环境变量覆盖目标。
3. 远端解压，设置 `root:www` 只读权限（目录 750 / 文件 640），原子切换 `/opt/softdock/current`。
4. `systemctl restart softdock`，轮询 `http://127.0.0.1:3210/api/health`；失败时输出最近 40 行 journal 并退出非零。
5. `nginx -t && nginx -s reload`。
6. 保留最新 5 个 release，自动清理更早的版本（不会删除当前激活版本）。

**不修改** `/opt/softdock/.env` 与 `/opt/softdock/data`。脚本也**不会更新** `/etc/systemd/system/softdock.service`；如果本次发布修改了该单元（例如加入 `AF_NETLINK`），需手动 `scp` 到 `/etc/systemd/system/softdock.service` 并执行 `systemctl daemon-reload`（本次已在部署时同步）。若服务启动失败，脚本会打印最近 40 行 journal 并退出非零；注意此时 `current` 已切换，修复后重跑或按下方回滚。

### 回滚

```bash
ls -1dt /opt/softdock/releases/*
ln -sfn /opt/softdock/releases/<要回滚到的时间戳> /opt/softdock/current
systemctl restart softdock
/www/server/nginx/sbin/nginx -t && /www/server/nginx/sbin/nginx -s reload
curl -fsS https://fly117.top/api/health
```

若新版本包含不兼容的数据库迁移，回滚代码前请先将数据库恢复为对应备份（`deploy/backup.sh` 产物），再切换 release。

## 6. 备份与恢复

脚本：[deploy/backup.sh](../deploy/backup.sh)。

```bash
# 把备份脚本放到服务器（本地执行一次）
scp deploy/backup.sh root@fly117.top:/opt/softdock/backup.sh

# 之后在服务器执行（root）
ssh root@fly117.top 'bash /opt/softdock/backup.sh'
# 默认输出到 /opt/softdock/backups/softdock-<UTC 时间戳>/
#   包含 softdock.db（优先 sqlite3 .backup，其次 python3 在线备份，均无需停服）与 uploads.tar.gz
# 可传入自定义目录：bash /opt/softdock/backup.sh /path/to/backups
```

- 建议用 cron 每日执行，并**转存到异地**（对象存储/另一台主机）；当前部署未设置自动异地备份。
- 恢复：

```bash
systemctl stop softdock
cp -a /opt/softdock/backups/softdock-<时间戳>/softdock.db /opt/softdock/data/softdock.db
rm -f /opt/softdock/data/softdock.db-wal /opt/softdock/data/softdock.db-shm
tar -xzf /opt/softdock/backups/softdock-<时间戳>/uploads.tar.gz -C /opt/softdock/data
chown -R www:www /opt/softdock/data
systemctl start softdock
```

- 备份包含管理员密码哈希与全部软件数据，请按敏感数据保管（脚本已设置 `700` 目录权限）。

## 7. 健康检查与常见排障

```bash
# 服务与健康
systemctl is-active softdock
curl -fsS https://fly117.top/api/health
curl -fsS https://fly117.top/api/apps

# 进程与端口
ss -ltnp | grep -E ':3210|:443|:80 '
journalctl -u softdock -n 80 --no-pager

# Nginx 配置测试与日志
/www/server/nginx/sbin/nginx -t
tail -n 80 /www/wwwlogs/fly117.top.error.log 2>/dev/null || tail -n 80 /www/wwwlogs/nginx_error.log
```

| 现象 | 排查方向 |
| --- | --- |
| 502 Bad Gateway | `systemctl status softdock`；`journalctl -u softdock -n 80`；确认 3210 正在监听且 `.env` 可读；`/opt/softdock/data` 属主为 `www:www` |
| 静态页 404 / 旧页面 | 检查 `/opt/softdock/current/web/index.html` 与符号链接；`/www/server/nginx/sbin/nginx -t`；强制刷新（`index.html` 已 no-cache） |
| 上传 413 | 检查 `.env` 的 `MAX_UPLOAD_MB` 与 Nginx `client_max_body_size` 是否一致；文件是否超过 2 GB |
| 登录后仍被踢回登录页 | 确认通过 HTTPS 访问；`COOKIE_SECURE=true` 时 HTTP 下 Cookie 不会发送；确认 `PUBLIC_ORIGIN=https://fly117.top`；检查浏览器是否禁用 Cookie |
| 写操作 403 `CSRF_FAILED` | 刷新页面重新获取会话令牌；确认 Nginx 透传了 `Host` / `Origin`；不要直接对写接口做跨站请求 |
| 证书告警 | `certbot certificates`；`certbot renew --cert-name fly117.top --dry-run --no-random-sleep-on-renew`；确认 `/var/www/letsencrypt` 可被 80 端口 vhost 读取 |
| 磁盘占用增长 | 查看 `/opt/softdock/data/uploads` 与 `/opt/softdock/releases`；孤儿上传会每小时清理（24 小时后）；旧 release 保留 5 个；日志用 `journalctl --vacuum-time=14d` 清理 |
| 页面某个样式/脚本被 CSP 拦截 | 浏览器控制台会给出违规指令；如需加载外部图片，确认使用 `https://`；不要在页面中加入内联脚本（CSP 为 `script-src 'self'`） |

## 8. 本次交付验证记录（2026-12-19）

| 验证项 | 结果 |
| --- | --- |
| 后端自动化测试 `pnpm --filter @softdock/server test` | **65 / 65 通过**（原有 45 + OSS 13 + 旧库迁移 2 + 网站地图 3 + llms.txt 2；后端实现者与 Lead 均完整执行；最终构建 `server/dist/index.mjs` 约 2.9 MB，含 ali-oss） |
| 前端 `pnpm typecheck` / `pnpm build` | 通过；后台按路由拆包，公开首包约 464 kB（gzip 147 kB） |
| 深链滚动 | 从更新日志点击版本号跳转 `/apps/<slug>#releases` 可正确定位到版本记录（已在本地验证） |
| 浏览器端到端（本地演示数据，13 个阶段） | 通过：登录/错误密码/重定向、上传图标与预览图、创建草稿、上传安装包 + 外部链接版本、发布、真实下载字节对比、SHA-256 校验、编辑版本保留原文件、删除版本/软件、站点设置生效与恢复、搜索、筛选/空状态/排序、主题持久化、登录守卫、移动端导航、退出登录 |
| 生产冒烟（`https://fly117.top`，临时测试软件后删除） | 通过：HTTPS/CSP、HttpOnly+Secure Cookie、登录后重定向、经 Nginx 上传图标与安装包、发布、下载字节与 SHA-256 一致且计数 +1、设置保存并反映到首页、级联删除 |
| 数据重置 | 生产数据库已重置为空库并重新引导管理员；`/api/apps` 返回 0 条，`uploads/` 为空，统计全为 0；移除引导密码并重启后登录仍正常 |
| 证书续期模拟 | `certbot renew --cert-name fly117.top --dry-run --no-random-sleep-on-renew` 成功 |
| 备份脚本 | 已上传 `/opt/softdock/backup.sh` 并执行一次：生成 `backups/softdock-20261219-123350/`（`softdock.db` 完整性检查 `ok`，`apps=0`，`admins=1`，`uploads.tar.gz` 112 B） |
| 二次发布 | 修复深链滚动后通过 `scripts/deploy-release.sh` 发布 `20261219-123433`；保留上一版本用于回滚，健康检查与 Nginx reload 成功 |
| 发布后复验 | `https://fly117.top/` 首页、`/admin` 登录、后台概览、退出登录全部正常，浏览器控制台零错误；静态资源带 immutable 缓存与 CSP，`/admin/login` 等深路径返回 SPA shell |
| 品牌更名 QiuSoft | 全站对外品牌由 SoftDock 更名为 QiuSoft 后重新构建、测试并发布 `20261219-124832`；systemd `Description=QiuSoft software publishing & download site` 已同步更新并 `daemon-reload`。生产 `settings` 表仍为 0 行（`siteName` 走新默认值 `QiuSoft`），无需数据迁移；`/api/site` 返回 `siteName=QiuSoft`，HTML 标题为 `QiuSoft · 软件发布站`，前后台 Logo、登录页、指南、页脚与文档截图全部更新。内部标识（`softdock` 包名、服务名、`/opt/softdock`、Cookie 名等）保持不变 |
| OSS 真实 Bucket 端到端（本地，`http://127.0.0.1:3212`，真实 `qiusoft-releases-example`） | 通过（`OSS E2E PASSED`，零控制台错误）：浏览器直传 3 MB 安装包并分块计算 SHA-256 → 创建已发布软件与版本 → 公开下载页真实下载（字节、文件名、SHA-256、下载计数均正确）→ 保留已有 OSS 文件编辑 → 替换文件（旧对象自动删除）→ 删除版本（对象清理）→ 删除软件（DB 中该 app 的 `oss_uploads` 归零） |
| OSS 接入上线（发布 `20261219-145452`） | 备份 `/opt/softdock/backups/softdock-20261219-145425`（迁移前线上已有 **1 款已发布软件「墨言Ai小说工坊」**、2 个本地安装包资源、6 次下载、7 个上传文件，`user_version=0`）→ `.env` 追加 `OSS_*` → 部署 → 自动迁移成功（`user_version=2`，`integrity_check=ok`，`foreign_key_check=[]`，apps/releases/assets/download_events/uploads 数量与迁移前一致） |
| 上线故障与修复 | 首次启动因 systemd `RestrictAddressFamilies` 缺少 `AF_NETLINK`，Node 22 调用 `os.networkInterfaces()` 报 `uv_interface_addresses EAFNOSUPPORT`；在单元中加入 `AF_NETLINK` 后服务正常。Cloudflare 代理下 CSP 的 `connect-src 'self'` 拦截了浏览器直传 OSS；将 CSP 的 `connect-src` 增加 `https://*.aliyuncs.com`（并放行 Cloudflare Web Analytics 所需来源）后，生产 E2E 通过 |
| 生产 OSS 端到端（`https://fly117.top`，经 Cloudflare + 源站 + 真实 OSS） | 通过（`OSS E2E PASSED`，零控制台错误）：登录 → 创建已发布软件 → OSS 直传 → 公开页真实下载校验 → 保留编辑 → 替换并清理旧对象 → 删除版本并清理对象 → 删除软件；测试软件已删除，未触碰「墨言Ai小说工坊」 |
| 生产数据终态 | `apps=1`（`novelforge` 墨言Ai小说工坊，published）、`releases=1`、`assets=2`（本地 file，下载 6）、`download_events=6`、`uploads=7`、`oss_uploads=0`、`admins=1`、`settings=0`；`/api/apps` 仅返回该软件；OSS 测试对象已全部清理 |
| Cloudflare / 证书复验 | 域名经 Cloudflare 代理返回 200，HTTP→HTTPS 301；`certbot renew --cert-name fly117.top --dry-run --no-random-sleep-on-renew` 在 Cloudflare 开启后仍成功；SSH 走源站 `YOUR_SERVER_IP` |
| 网站地图功能上线（发布 `20261219-154133`） | 新增 `server/src/sitemap.ts`、`server/src/app.ts` 的 `/sitemap.xml` 路由、`server/test/sitemap.test.ts`（3 项）；`web/public/robots.txt` 加入 `Sitemap: https://fly117.top/sitemap.xml`；`web/index.html` 加入 `<link rel="sitemap">`；Vite 代理 `/sitemap.xml`；Nginx 新增 `location = /sitemap.xml` 精确反代（vhost 已备份并同步到服务器、reload）。部署前备份 `softdock-20261219-154129` |
| 网站地图线上验证 | `https://fly117.top/sitemap.xml` 返回 200、`Content-Type: application/xml; charset=utf-8`、`Cache-Control: no-cache`、Cloudflare `cf-cache-status: DYNAMIC`；输出 4 个 URL：`/`、`/apps`、`/updates`、`/apps/novelforge`，`lastmod=2026-12-19T13:11:35.799Z`（与 `novelforge.updatedAt` 一致）；`/robots.txt` 含 `Sitemap` 行；首页含 `link rel="sitemap"` |
| 网站地图自动更新 E2E（生产 admin API） | `SITEMAP E2E PASSED`：创建草稿 → 不在 sitemap；发布 → 立即出现且 `lastmod=updatedAt`；下线 → 移除；再次发布 → 出现；删除 → 移除；`novelforge` 始终保留，最终恢复 4 个 URL；测试软件与登录会话已清理 |
| 网站地图部署后数据终态 | `apps=1`（novelforge）、`releases=1`、`assets=2`、`download_events=6`、`uploads=7`、`oss_uploads=0`、`admins=1`、`settings=0`；`integrity_check=ok`、`user_version=2`；在线服务 `20261219-154133`，`active` |
| PSI 报告解读（用户提供的移动端报告，2026-12-19 16:00 UTC） | Performance 94、Accessibility 96、Best Practices 100、SEO 100、Agentic Browsing 67；FCP/LCP 1.1s、TBT 0ms、CLS 0.008、**SI 6.3s**。问题：`color-contrast` 9 处（浅色 `.section-desc` 4.1–4.32、页脚 3.3–3.8）、`llms-txt` 返回 HTML 而非 Markdown、未使用 JS 73 KiB、首屏 JS 148 KB gzip、渲染阻塞 CSS 34 KB |
| 优化上线（发布 `20261219-161143`） | 浅色 `--muted` 调深为 `#64695d`；页脚文字透明度 0.38–0.42 → 0.62；首屏唯一 eager 页面改为 HomePage，其余公开页 + SearchDialog 懒加载（Markdown 独立 chunk）；新增动态 `/llms.txt`（`server/src/llms.ts` + Nginx `location = /llms.txt` + Vite 代理）与 2 项测试。构建：首屏 JS 约 147 → 106 kB gzip；总传输约 267 → 227 kB。vhost 已备份并同步、reload |
| 优化后 Lighthouse 复测（本地 13.9，移动端，强制浅色主题） | **Performance 92 / Accessibility 100 / Best Practices 100 / SEO 100 / Agentic Browsing 100**；FCP 1.5s、LCP 1.5s、TBT 10ms、CLS 0.008、SI 8.1s（本地 TTFB 与节流差异导致 SI/分数与 PSI 有波动；剩余瓶颈与可选优化见 3.8） |
| `/llms.txt` 线上验证 | `https://fly117.top/llms.txt` 返回 200、`text/plain; charset=utf-8`、`Cache-Control: no-cache`、`cf-cache-status: DYNAMIC`；包含 H1 `# QiuSoft`、标签/描述引用、`/`、`/apps`、`/updates`、`/sitemap.xml` 及 `[墨言Ai小说工坊](https://fly117.top/apps/novelforge): 使用ai编写精美小说；分类：设计创作`；草稿/后台/API 不出现 |
| 优化后生产路由冒烟（Playwright，浅色主题） | 首页 → 全部软件 → 下载页 → 更新日志 → 搜索弹窗全部正常，懒加载 chunk 按需加载，控制台零错误；`/sitemap.xml` 仍为 4 个 URL；`/api/apps` 仅 `novelforge` |
| 优化上线后数据终态 | 无数据库结构或内容变更：`apps=1`（novelforge）、`releases=1`、`assets=2`、`download_events=6`、`uploads=7`、`oss_uploads=0`、`admins=1`、`settings=0`；在线服务 `20261219-161143`，`active` |
| APK 通过 OSS 默认域名下载故障（2026-12-20） | 用户点击 OSS 托管的 APK 下载时收到 OSS `ApkDownloadForbidden`（`0048-00000200`）。检查发现线上 `echo-musci` 的正式版 APK（12,997,285 B）与 `tiktok` 的 APK（485,042,032 B）为 `sourceType=oss`；使用现有 AK 对该两个对象做签名 HEAD → 200，但签名 GET（含 Range 0-99）→ 400 `ApkDownloadForbidden`；对照 `InRead.exe` 的签名 GET → 206/200，确认是 OSS 对 APK 默认域名的限制。原失败点击已产生计数（Echo 1、TikTok 2） |
| APK 迁移修复（数据变更，无新表） | 使用本地原文件（Echo `dist/Echo-Music-1.0.0-release.apk`、TikTok `Downloads/TikTok.apk`）核对 SHA-256 与数据库一致后上传服务器；在服务器回环通过后台 API `POST /api/admin/uploads` 注册为本地上传，再 `PUT /api/admin/releases/:id` 将两个 APK 资源由 `oss` 改为 `file`（Echo 的 Debug 版保持原样）。两个旧 OSS 对象删除（HEAD → 404 `NoSuchKey`），`oss_uploads` 只剩 InRead/QiuBrowser 两条 `.exe` 记录；`InRead.exe`、`QiuBrowser` 安装包对象保留。备份 `softdock-20261219-173231` |
| APK 修复后线上验证 | `GET /api/apps/echo-musci` 与 `/api/apps/tiktok` 中 APK 均为 `sourceType=file`、`ossKey=null`；`HEAD /api/download/85729a1e-…` → `200`、`Content-Length: 12997285`；`HEAD /api/download/747cda8e-…` → `200`、`Content-Length: 485042032`、`Content-Disposition: attachment; filename="TikTok.apk"`；本地文件 SHA-256 与迁移前一致；`data/uploads` 约 656 MB，磁盘余量约 22 GB |
| APK 防复发（发布 `20261219-173213`） | 服务端 `upload-url` 与前端在文件名以 `.apk`（不区分大小写）结尾时拒绝并提示改用「上传安装包」；`server/test/oss.test.ts` 增加 3 个文件名断言，`pnpm --filter @softdock/server test` **65 / 65 通过**；线上实测 `POST /api/admin/oss/upload-url` 传 `live-guard-test.apk` → `400 VALIDATION_ERROR`（消息含「APK」「上传安装包」），对照 `.exe` → `201` 正常签发（测试用的 pending 行已清理，`oss_uploads` 仍为 2） |
| 修复后数据终态（2026-12-20 01:35 CST） | `apps=6`（`xchat`、`tiktok`、`echo-musci`、`qiubrowser`、`inread`、`novelforge`）、`releases=5`、`assets=8`、`download_events=9`、`uploads=21`、`oss_uploads=2`、`admins=1`、`settings=10`；`integrity_check=ok`；APK 资产 5 个全部 `sourceType=file`、`oss_key` 为空；OSS 资产仅 `InkRead.exe`、`QiuBrowser-Setup-1.0.0.exe`；在线服务 `20261219-173213`，`active`；`/sitemap.xml` 9 个 URL、`/llms.txt` 含 6 款软件 |
| APK 走 OSS 启用与迁移（2026-12-20） | 站长完成 `oss.fly117.top` 绑定与 Cloudflare 橙云切换；`https://oss.fly117.top/` 返回 OSS 403 XML（Cloudflare 边缘证书有效）；临时 APK 经自定义域名签名 GET 206、默认端点 400。`.env` 增加 `OSS_CUSTOM_DOMAIN=oss.fly117.top` 并重启，session `oss={enabled:true,apkEnabled:true}`；7 个本地 APK 全部迁移为 `oss`（SHA-256 与数据库逐一比对；本地直传约 5.5–6.6 MB/s）；7 个 APK 下载均 302 到 `oss.fly117.top` 签名 URL，经 Cloudflare Range 0-31 全部 206 且 `Content-Disposition` 正确；`QiuAiChat.apk` 整包下载 SHA-256 一致；清理 8 条旧本地 `uploads` 记录（释放约 698.6 MB）与 stale pending 记录/对象；`oss_uploads` 9 ready / 0 pending，迁移前后各备份一次 |
| 生产截图 | [production-home.png](screenshots/production-home.png)、[production-admin-dashboard.png](screenshots/production-admin-dashboard.png)、[production-admin-apps.png](screenshots/production-admin-apps.png)、[production-admin-login.png](screenshots/production-admin-login.png)、[production-mobile-home.png](screenshots/production-mobile-home.png)（均按当前线上状态刷新，含已发布软件） |
| 演示数据截图 | 仅用于文档展示，由本地 `SEED_DEMO=1` 实例生成，见 `docs/screenshots/*-demo-*.png` 与 `oss-upload.png`；**未进入生产数据库** |
