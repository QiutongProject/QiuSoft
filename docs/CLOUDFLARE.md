# Cloudflare 安全设置与免费额度最大化指南

> 适用站点：`https://fly117.top`（Cloudflare Free 套餐 + 源站 Nginx / Node / SQLite + 阿里云 OSS）。
> 本文中的免费额度按 Cloudflare 官方文档（2026-12）整理；控制台菜单名称与额度可能调整，以控制台实际显示为准。
> 本文只给操作清单；**实际控制台修改需要站长自己的 Cloudflare 账号权限**。仓库已提供部署后自动 Purge 的可选钩子（见第 4 节）。

## 0. 当前实测基线（2026-12-20）

| 项目 | 现状 | 结论 |
| --- | --- | --- |
| TLS / HTTP 协议 | TLS 1.3；响应头 `alt-svc: h3=":443"`（HTTP/3 已开） | 保持 |
| HTTP → HTTPS | `301` 到 HTTPS | 保持 |
| HSTS | `strict-transport-security: max-age=31536000` | 已有；可在 Cloudflare 同步设置 |
| 安全响应头 | CSP、`X-Content-Type-Options`、`X-Frame-Options`、`Referrer-Policy`、`Permissions-Policy` 均由源站输出 | 保持 |
| 静态资源缓存 | `/assets/*.js` / CSS 响应 `Cache-Control: public, max-age=31536000, immutable`；第二次请求 `cf-cache-status: HIT`，带 `Age` | 已生效 |
| HTML 首页 | `/` 为 `cf-cache-status: DYNAMIC`（源站 `no-store`） | **可优化**：边缘缓存 HTML |
| 公共 API | `/api/site`（`no-store`）、`/api/apps`、`/sitemap.xml`、`/llms.txt` 均为 `DYNAMIC` | **可优化**：短 TTL 边缘缓存 |
| 管理后台 / 下载 | `/api/admin/*`、`/api/download/*` 为动态 | **必须保持不缓存** |
| `robots.txt` | Cloudflare 默认缓存（`EXPIRED`） | 保持 |
| Web Analytics | 页面已注入 Cloudflare beacon | 已有，免费 |
| `www.fly117.top` | 未解析 | 可选：加 CNAME + 301 到主域 |
| 海外 TTFB | 从欧洲边缘访问约 1 秒（Cloudflare → 国内源站） | 缓存 HTML/API 后可显著降低 |

> 海外 PSI 的 FCP/LCP 主要卡在 TTFB 与 SPA 首次渲染；本指南第 3 节的 HTML/API 缓存是最值得做的免费优化。

## 1. Free 套餐能用的关键额度

| 功能 | Free 额度 / 限制 |
| --- | --- |
| WAF 自定义规则 | 5 条；支持除 Log 外的动作；**不支持正则**（用 `starts_with` / `ends_with` / `in` 等） |
| 速率限制规则 | **1 条**；计数字段仅 Path 与 Verified Bot；按 IP 计数；窗口 10 秒；封禁 10 秒 |
| WAF 托管规则 | 仅 **Cloudflare Free Managed Ruleset**（含高影响漏洞防护）；Cloudflare Managed Ruleset / OWASP Core Ruleset 需 Pro+ |
| Cache Rules | 10 条 |
| Tiered Cache / Smart 拓扑 | 免费 |
| Crawler Hints（IndexNow） | 免费 |
| Early Hints | 免费（但需源站响应带 `Link: <...>; rel=preload/preconnect` 头才会实际生效；当前站点未输出，暂不产生效果） |
| Web Analytics | 免费（已启用） |
| Zero Trust | Access / Tunnel 有免费额度（免费版通常 50 个用户，以 Zero Trust 控制台为准） |
| 请求体上限 | **100 MB**（Free/Pro；Business 200 MB；Enterprise 可提高） |
| 可缓存文件上限 | 512 MB（Free/Pro/Business） |
| Bot Fight Mode | 免费版可开，但**不能按路径精细跳过**；可能挑战脚本 / 监控 / 部分爬虫，开启前务必测试 |
| 付费功能 | 图片优化（Polish/Mirage）、Cache Reserve、Argo、OWASP 规则集、Logpush 等 Free 不含 |

## 2. 安全设置（按优先级）

菜单路径：`SSL/TLS`、`Security`（新版为 `Security → Security rules` / `WAF`）、`Zero Trust`。不同界面版本名称略有差异。

### 2.1 SSL/TLS（先检查这 6 项）

1. **SSL/TLS → Overview**：加密模式选 **Full (strict)**（源站是有效的 Let's Encrypt 证书；不要用 Flexible，否则回源是明文）。
2. **Minimum TLS Version**：`TLS 1.2`；**TLS 1.3** 保持开启。
3. **Automatic HTTPS Rewrites**：On。
4. **Always Use HTTPS**：On（当前 HTTP 已 301；确保是在 Cloudflare 或源站稳定生效）。
5. **Opportunistic Encryption**：On。
6. **HSTS**（SSL/TLS → Edge Certificates）：开启，`max-age` 建议 6–12 个月；`includeSubDomains` 只在所有子域都强制 HTTPS 时勾选；`preload` 先不要勾（进入浏览器预加载列表后很难撤回）。注意：HSTS 是有粘性的安全策略，确认 HTTPS 长期稳定再开。
7. **0-RTT**：可关（降低重放风险）；**TLS 1.3** 保持开。

### 2.2 Security → Settings

- **Security Level**：`Medium`（日常足够）；不要在非攻击期间长期开启 **I'm Under Attack**（会挑战正常用户和部分爬虫，影响 SEO）。
- **Browser Integrity Check**：On（默认开，保持）。
- **Challenge Passage**：30 分钟（默认即可）。
- **Bot Fight Mode**：**建议先关闭**。原因：免费版 Bot Fight Mode 无法用 WAF 自定义规则按路径跳过，可能挑战合法的非浏览器客户端（下载工具、监控、API 调试）或影响搜索爬虫。如果确实遭遇机器人刷量，再临时开启，并立即验证：
  - Googlebot / Bingbot / Baiduspider / IndexNow 抓取是否 200；
  - 下载与本机自动化管理 API 是否正常。
- **Crawler Hints**：在 **Caching → Configuration** 开启（不是安全菜单；第 3.2 节）。

### 2.3 WAF：托管规则 + 自定义规则（5 条）

**Security → WAF → Managed rules**：部署 **Cloudflare Free Managed Ruleset**（免费版唯一可用的托管规则集），先保持默认动作，观察 `Security → Events` 是否有误报。Cloudflare Managed Ruleset 与 OWASP 规则集为 Pro+，不用纠结。

**Security → WAF → Custom rules** 新建以下规则（自定义规则按顺序执行，Block 会终止后续规则）：

| 顺序 | 名称 | 表达式 | 动作 | 说明 |
| --- | --- | --- | --- | --- |
| 1 | Block scanner paths | `(http.request.uri.path starts_with "/.env" or http.request.uri.path starts_with "/.git" or http.request.uri.path starts_with "/wp-" or http.request.uri.path starts_with "/cgi-bin" or http.request.uri.path starts_with "/actuator" or http.request.uri.path starts_with "/phpmyadmin" or http.request.uri.path ends_with ".php")` | Block | 本站是纯静态 SPA + Node API，不存在 `.php`/WordPress；拦掉常见扫描探测 |
| 2 | Challenge admin UI | `(http.request.uri.path eq "/admin" or http.request.uri.path starts_with "/admin/")` | Managed Challenge | 只挑战后台页面本身，**不要**对 `/api/admin/*` 使用 Challenge（可能破坏后台 XHR / 自动化；后台 API 由登录、CSRF、限流保护） |
| 3 | Block non-GET downloads | `(http.request.uri.path starts_with "/api/download/" and http.request.method ne "GET" and http.request.method ne "HEAD")` | Block | 下载接口只允许 GET/HEAD |
| 4–5 | 预留 | — | — | 例如后续出现针对性刷量时再加 |

> 免费版不支持正则，所以上面的表达式全部使用 `starts_with` / `ends_with` / `eq` / `ne` / `and` / `or`，可直接粘贴到 Custom rules 的表达式编辑器；保存前用表达式预览验证无误。

### 2.4 速率限制（Free 只有 1 条：给后台登录）

**Security → WAF → Rate limiting rules** → 新建：

- 名称：`Admin login brute force`
- 表达式（Free 仅支持 Path / Verified Bot 字段）：`(http.request.uri.path eq "/api/admin/login")`
- Characteristics：`IP`
- Requests：`10` 次 / `10` 秒
- Action：`Block`，Duration：`10` 秒

后端已有登录限流；这条规则把暴力尝试挡在边缘，省源站资源。如果以后下载被批量刷，需要另做取舍（只有 1 条额度；可把表达式改为同时匹配 `/api/admin/login` 与 `/api/download/`，或升级 Pro）。**不要对 Verified Bot 做限流**（官方明确提醒可能影响 SEO）。

### 2.5 Zero Trust（免费额度里最值钱的安全增强）

1. **Access 保护后台页面（推荐）**
   - 登录 Cloudflare 控制台 → `Zero Trust` → `Access` → `Applications` → `Add an application` → `Self-hosted`。
   - Application domain：`fly117.top`，Path：`admin`（或 `admin/*`；控制台按提示填写）。
   - Policy：`Allow`，Include：`Emails` = 你的管理员邮箱；登录方式用 **One-time PIN**（邮箱验证码，免费，无需外部 IdP）。
   - 效果：访问 `/admin` 前先通过 Cloudflare 邮箱验证码，再输入 QiuSoft 后台账号密码（双重保护）。`/api/admin/*` 仍由后端登录、CSRF 与限流保护；**不要**把 `/api/admin/*` 也套到需要人工验证的 Access 应用里（否则脚本/自动化调用会失效），除非另配 Service Token。
   - 注意：这一步会让你的日常管理员登录多一次邮箱验证码；自动化测试/脚本如走浏览器仍可用，但纯 API 脚本不受影响（因为只保护 `/admin*`）。

2. **Cloudflare Tunnel 隐藏源站（可选、进阶）**
   - 免费额度可用 `cloudflared` 把 `fly117.top` 指向源站本机（Nginx 或 Node），Cloudflare 只通过 Tunnel 回源，不再暴露源站 80/443；再配合防火墙只允许 Cloudflare 回源或关闭公网 80/443。
   - 改动面较大（DNS 记录改为 Tunnel CNAME、Nginx 可只监听 127.0.0.1、certbot 续期方式需调整），**建议在完成 2.1–2.4 与第 3 节后再做**；修改前备份 Nginx 与 DNS。
   - 若不使用 Tunnel：至少用云防火墙/安全组限制 80/443 只接受 Cloudflare IP 段，并考虑 **Authenticated Origin Pulls**（Cloudflare 客户端证书回源校验）；但源站 IP 曾在历史文档/对话/旧配置中出现过，不能假设它保密。**SSH 保持可用**，不要把自己锁在服务器外。

### 2.6 账号与通知

- Cloudflare 账号开启 **2FA**（My Profile → Authentication；优先硬件密钥/验证器 App）。
- 只创建最小权限的 **API Token**，不要使用 Global API Key；不用的 Token 及时吊销。
- `Notifications`：开启邮件通知（如 WAF/速率限制事件、证书/配置异常等可用项）。
- 管理后台与 SSH：SSH 建议改为密钥登录并关闭密码登录；本轮对话中出现过的服务器 root 密码、后台管理员密码、OSS AccessKey 建议全部轮换（轮换 OSS 密钥时同步更新 `/opt/softdock/.env` 与阿里云 RAM 策略）。云账号同样建议开启 2FA。

## 3. 免费性能最大化：缓存规则（重点）

### 3.1 Cache Rules（10 条，按顺序创建）

菜单：**Rules → Cache Rules**（或 Caching → Cache Rules）。**规则顺序很重要**：Bypass 规则必须放最前，否则后续缓存规则会先命中。

| 顺序 | 名称 | 表达式 | Cache eligibility | Edge TTL | Browser TTL |
| --- | --- | --- | --- | --- | --- |
| 1 | Bypass admin & downloads | `(http.request.uri.path starts_with "/api/admin" or http.request.uri.path starts_with "/api/download" or http.request.uri.path starts_with "/admin")` | **Bypass cache** | — | — |
| 2 | HTML shell (short) | `(http.request.uri.path eq "/" or http.request.uri.path eq "/index.html")` | Eligible for cache | **Ignore cache-control header and use this TTL** = 2 分钟 | Bypass cache |
| 3 | Public API (short) | `(http.request.uri.path eq "/api/site" or http.request.uri.path eq "/api/apps" or http.request.uri.path starts_with "/api/apps/")` | Eligible for cache | **Ignore cache-control header and use this TTL** = 60 秒 | Bypass cache |
| 4 | Public media | `(http.request.uri.path starts_with "/api/media/")` | Eligible for cache | **Ignore cache-control header and use this TTL** = 1 个月 | Override origin = 1 个月 |
| 5 | Sitemap & llms.txt | `(http.request.uri.path eq "/sitemap.xml" or http.request.uri.path eq "/llms.txt")` | Eligible for cache | **Ignore cache-control header and use this TTL** = 5 分钟 | Bypass cache |
| 6 | Static assets (optional) | `(http.request.uri.path starts_with "/assets/")` | Eligible for cache | **Ignore cache-control header and use this TTL** = 1 年 | Override origin = 1 年 |

说明：

- 第 2、3 条之所以必须选 **Ignore cache-control header and use this TTL**：源站对 `/` 发送 `Cache-Control: no-cache, no-store, must-revalidate`，对 `/api/site` 发送 `no-store`；默认 Cloudflare 不缓存 HTML/JSON，且会尊重 `no-store`。只有 Cache Rule 的 Edge TTL 覆盖才能让它们进边缘缓存。
- 第 1 条 Bypass 确保后台、下载（302/大文件/计数）与登录永远不缓存；不要在下载接口上做缓存，否则下载计数、签名 URL 与 302 会错乱。
- 静态 `/assets/*` 默认已经按扩展名缓存且实测 `HIT`；第 6 条是可选的显式固化（1 年），不会影响带 hash 的文件名。
- API 缓存 60 秒意味着：在后台发布软件、改版本或改站点设置后，公开首页/下载页最多 60 秒后才看到变化；如果希望立即生效，在 `Caching → Configuration → Purge Everything` 手动清一次，或使用第 4 节的自动 Purge。
- `/llms.txt`、`/sitemap.xml` 缓存 5 分钟，新软件发布后网站地图/llms 最多延迟 5 分钟；可接受；搜索爬虫不会受影响。
- 不要缓存 `/api/admin`、`/api/download`、`/admin`；也不要在 Cache Key 里加入 Cookie/Header（免费版无自定义头缓存键，也避免污染）。
- 浏览器 TTL 设为 Bypass：浏览器每次都回源到 Cloudflare 边缘（命中时很快），部署后 Purge 即可立刻拿到新 HTML，不会因为浏览器本地缓存旧 `index.html` 而引用不到新 hash 资源。

> **HTML 缓存与部署的配合（必读）**：`index.html` 引用带 hash 的 JS/CSS；如果部署后旧的 `index.html` 还在边缘缓存，而新的 release 里已经删除旧 hash 文件，就会 404。**每次部署后必须 Purge**（Purge Everything 最稳妥，或至少 `/`、`/index.html`、`/api/site`、`/api/apps`）。仓库的 `scripts/deploy-release.sh` 已支持自动 Purge（见第 4 节）；未配置 Token 时脚本会提醒你手动 Purge。

### 3.2 其他免费开关

- **Tiered Cache（推荐）**：`Caching → Tiered Cache` → 开启；拓扑选 **Smart Tiered Cache**（Free 可用）。可提高命中率、减少回源。源站是腾讯云（不在 Smart 支持的 AWS/GCP/Azure/Oracle hint 列表里），保持默认让 Cloudflare 探测即可。
- **Crawler Hints（推荐）**：`Caching → Configuration` → 开启。Cloudflare 会在缓存 MISS 时通过 IndexNow 通知搜索引擎；对 HTML 生效的前提就是第 3.1 节把 HTML 设为可缓存（否则 HTML 永远是 DYNAMIC，不会触发）；带 query 的 URL 不触发；`X-Robots-Tag: noindex` 的响应不触发。它不能替代 Google Search Console / Bing Webmaster Tools 的站点验证与 sitemap 提交。
- **Web Analytics**：保留开启（当前已经在页面上注入 beacon）；免费、无 Cookie 负担；CSP 已允许相关脚本。
- **HTTP/3、Brotli**：保持开启（HTTP/3 已生效）。
- **Early Hints**：免费，但 Cloudflare 只会对源站返回的 `Link: <...>; rel=preload` 响应生成 103；当前源站不发送 `Link` 头，所以开了也不会有效果。后续如果要在 Nginx 给 Vite 资源加 `Link` 预加载头再开启；不要为了它引入错误。
- **不要开**：Rocket Loader（可能破坏 React 水合/脚本顺序）、Auto Minify（已过时，Vite 已压缩）、Always Online（对动态站意义小）。
- **`www` 子域**：目前 `www.fly117.top` 未解析。若需要，添加 `CNAME www → fly117.top`（Proxied），再加 Redirect Rule 301 到 `https://fly117.top`；不做也不影响主站。
- **图片**：应用图标已在 OSS/ `/api/media`（小图）；Polish/Mirage 是付费功能，无需考虑。

### 3.3 验证方法

```bash
# 1) HTML：第一次 MISS，第二次 HIT（带 Age）
curl -sI https://fly117.top/ | grep -iE 'cf-cache-status|age|cache-control'
curl -sI https://fly117.top/ | grep -iE 'cf-cache-status|age|cache-control'

# 2) 公共 API：同上（HIT 后 Age 增长）
curl -sI https://fly117.top/api/apps | grep -iE 'cf-cache-status|age'
curl -sI https://fly117.top/api/site | grep -iE 'cf-cache-status|age'

# 3) 后台与下载必须保持动态
curl -sI https://fly117.top/admin | grep -iE 'HTTP/|cf-cache-status'
curl -sI https://fly117.top/api/admin/settings | grep -iE 'HTTP/|cf-cache-status'   # 未登录应为 401
curl -sI https://fly117.top/api/download/<assetId> | grep -iE 'HTTP/|location|cf-cache-status|cache-control'

# 4) 验证搜索爬虫不被挑战（应返回 200）
for ua in 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)' 'Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)' 'Mozilla/5.0 (compatible; Baiduspider/2.0; +http://www.baidu.com/search/spider.html)'; do
  curl -s -o /dev/null -A "$ua" -w "%{http_code} " https://fly117.top/
done; echo

# 5) 静态资源命中与压缩
JS=$(curl -s https://fly117.top/ | grep -oE '/assets/index-[A-Za-z0-9_-]+\.js' | head -1)
curl -sI "https://fly117.top$JS" | grep -iE 'HTTP/|cf-cache-status|content-encoding|cache-control'
```

预期：`/` 与 `/api/apps` 第二请求 `HIT`；`/admin`、`/api/admin/settings`、`/api/download/...` 保持 `DYNAMIC` 或 `BYPASS`，下载仍能正确计数/302。修改 WAF/缓存后，用无痕窗口 + 管理员登录完整测试一遍「登录 → 发布/编辑 → 前台看到 → 下载」。

### 3.4 Free 套餐的坑

- **100 MB 上传限制**：后台通过浏览器上传本地安装包经过 Cloudflare，单请求 >100 MB 会失败（413）。处理方式：
  - `.exe` / `.zip` 等大文件可继续用「阿里云 OSS」直传（浏览器直连 OSS，不经过 Cloudflare 的 100 MB 限制）；
  - `.apk` 已配置 `OSS_CUSTOM_DOMAIN=oss.fly117.top`（Cloudflare 橙云代理）：后台「阿里云 OSS」上传 APK 时浏览器直连 OSS 默认端点（不经过 Cloudflare 的 100 MB 限制）；下载由 `/api/download/:id` 302 到 `https://oss.fly117.top/...` 的短时签名 URL，经 Cloudflare 边缘代理到 OSS。当前 7 个 APK 已全部在 OSS；`oss.fly117.top` 的 HTTPS 由 Cloudflare 边缘证书提供（源站 OSS 未部署自定义证书也能回源）。**未配置 `OSS_CUSTOM_DOMAIN` 时 APK 不能走 OSS 默认域名**，只能使用本地存储或服务器侧上传（见 docs/DEPLOYMENT.md 的 OSS 章节）。
- **速率限制只有 1 条且只能按 Path 计数**：不能按方法/Header 过滤；把额度留给 `/api/admin/login`。
- **Bot Fight Mode 不可按路径跳过**：优先用 Free Managed Ruleset + 自定义规则；开启 Bot Fight Mode 前先做爬虫/客户端测试。
- **自定义规则不支持正则**：不要把 PCRE 正则粘贴进表达式；`starts_with`/`ends_with` 足够覆盖本站场景。
- **HTML/API 缓存需要手动或自动 Purge**：这是 HTML 缓存的主要风险点；如果不想维护 Purge，只缓存 `/api/*` 与媒体、不缓存 HTML，也是安全的折中方案（但 PSI 的 TTFB 改善会小很多）。
- **Cloudflare 与源站都设 HSTS 时保持一致**：源站已发 `max-age=31536000`；Cloudflare 端设置不要反而更短。
- **不要开启开发模式长期使用**：`Caching → Configuration → Development Mode` 只用于临时调试，记得关闭。

## 4. 部署后自动 Purge（已加入仓库）

`scripts/deploy-release.sh` 在发布成功后，如检测到以下本地环境变量，会调用 Cloudflare API 执行 `purge_everything`：

```bash
export CLOUDFLARE_ZONE_ID="<你的 Zone ID>"          # 控制台域名 Overview 页右下角可复制
export CLOUDFLARE_API_TOKEN="<最小权限 API Token>"   # My Profile → API Tokens → Create Token
SOFTDOCK_REMOTE=root@<源站IP> bash scripts/deploy-release.sh
```

Token 创建：`My Profile → API Tokens → Create Token → Create Custom Token`，权限只给 **`Zone → Cache Purge → Purge`**，Zone Resources 选 `fly117.top`。不要把 Token 写进仓库、`.env.production.example` 或文档；只放在你自己的 shell 环境/密码管理器。未设置变量时脚本会打印 `Cloudflare purge skipped`，此时请手动 `Purge Everything`。Purge 失败不会让已上线的发布回滚，但会打印 WARNING，请手动补一次 Purge。

> 提示：如果后续把 `CLOUDFLARE_API_TOKEN` 交给我来配置/验证更多规则，请使用最小权限、可随时吊销的临时 Token，并在完成后吊销；不要把 Cloudflare 账号密码发给我。

## 5. 推荐实施顺序（约 30–60 分钟）

1. 账号安全：Cloudflare 2FA、通知；轮换聊天中出现过的服务器/后台/OSS 凭据。
2. SSL/TLS：确认 Full (strict)、TLS 1.2+、HSTS、Always Use HTTPS、Automatic HTTPS Rewrites。测一遍 `http://`、`https://`、`/admin`。
3. 安全规则：Free Managed Ruleset → 第 2.3 节 3 条 Custom rules → 第 2.4 节 1 条 Rate limiting；用浏览器 + `curl` 验证首页、后台、下载、爬虫 UA。
4. 缓存规则：先建 Bypass 规则，再建 HTML/API/Media/Sitemap 规则；部署一次或 Purge Everything；按 3.3 验证 `cf-cache-status`；用后台发布/设置修改验证 60 秒缓存行为。
5. 其他免费开关：Tiered Cache、Crawler Hints、Web Analytics；确认 Rocket Loader 关闭。
6. 进阶：Zero Trust Access 保护 `/admin*` → 再评估 Tunnel / 源站防火墙 / Authenticated Origin Pulls。
7. （可选）配置第 4 节自动 Purge；之后每次 `deploy-release.sh` 不再需要手动清缓存。

## 6. 备注：本仓库为 Cloudflare 所做的配合

- `scripts/deploy-release.sh`：新增可选 Cloudflare 缓存 Purge（`CLOUDFLARE_ZONE_ID` + `CLOUDFLARE_API_TOKEN`，可配 `CLOUDFLARE_API_BASE` 用于测试）。
- `web/public/robots.txt`、`/sitemap.xml`、`/llms.txt`、`<link rel="sitemap">` 与 Cloudflare 缓存规则配合：`Crawler Hints` 开启后，HTML 缓存 MISS 可触发 IndexNow 提示。
- 站内下载与 OSS 直传保持不经过 Cloudflare 缓存（OSS 直连阿里云；本地下载走 `/api/download` 并已 Bypass）。
- **未**在 Cloudflare 控制台做任何修改（本指南需要站长账号操作）；控制台操作完成后，可用第 3.3 节命令与 PSI 复测。

## 参考

- [Cloudflare 自定义规则额度](https://developers.cloudflare.com/waf/custom-rules/)
- [Cloudflare 速率限制规则额度](https://developers.cloudflare.com/waf/rate-limiting-rules/)
- [Cloudflare 托管规则可用性](https://developers.cloudflare.com/waf/managed-rules/)
- [Cache Rules 设置与额度](https://developers.cloudflare.com/cache/how-to/cache-rules/settings/)
- [默认缓存行为与上传/可缓存大小限制](https://developers.cloudflare.com/cache/concepts/default-cache-behavior/)
- [Tiered Cache](https://developers.cloudflare.com/cache/how-to/tiered-cache/)
- [Crawler Hints](https://developers.cloudflare.com/cache/advanced-configuration/crawler-hints/)
- [Early Hints](https://developers.cloudflare.com/cache/advanced-configuration/early-hints/)
