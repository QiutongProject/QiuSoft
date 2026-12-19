# 扩展指南

QiuSoft 只负责通用的「软件发布 + 下载」能力，不内置任何具体软件的页面。每发布一款软件，模板会根据数据自动生成卡片与下载页。本文说明如何在现有框架上继续扩展新的软件下载页能力与页面模块。

> 后台「扩展指南」页面（`/admin/guide`）是本文的精简可视化版本；新增扩展点时可同步更新两处。

## 1. 扩展原则

1. **数据驱动**：页面是数据的投影。新增内容类型时，先扩展数据模型与 API 契约，再写 UI。
2. **契约先行**：`docs/API.md` 是前后端唯一事实来源。顺序：改契约 → 服务端校验/存储 → 前端类型 → 页面。
3. **小模块注册**：下载页区块、平台、页面路由都通过注册表/路由表组合，不把逻辑写进单个大页面。
4. **设计令牌统一**：颜色、圆角、阴影、间距来自 `web/src/styles/tokens.css`，深浅色自动适配。

## 2. 给下载页增加一个模块（例如「常见问题」）

以下步骤以给 App 增加 `faq: Array<{ q: string; a: string }>` 并在下载页展示为例。即使暂时不想改后端，也可以先做纯前端模块（例如基于已有字段的「系统要求」提示卡）。

### 2.1 更新契约与数据层

1. 在 `docs/API.md` 的 AppDetail / AppInput 中声明 `faq` 字段与校验规则（例如最多 10 条，问题 ≤120 字，回答 ≤2000 字）。
2. 服务端：
   - `server/src/db.ts`：为 `apps` 表增加列，或使用 JSON 文本列（与 `tags` / `highlights` / `screenshots` 同样的做法）。如果修改已有表结构，请提供幂等迁移（`PRAGMA table_info(apps)` 检查后 `ALTER TABLE`）。
   - `server/src/validation.ts`：增加字段校验/规范化。
   - `server/src/repo.ts`：读写映射。
   - `server/src/routes/admin-apps.ts`：创建/更新逻辑已透传 AppInput，一般只需校验层与 repo 对接。
3. 前端 `web/src/lib/types.ts`：在 `AppInput` / `AppDetail` 增加 `faq`。
4. 后台编辑器 `web/src/pages/admin/AppEditorPage.tsx`：
   - `FormState` 增加 `faq`（可用多行文本约定格式，如「问题 || 回答」每行一条，或做独立的结构化输入组件）。
   - `formFromApp`、`EMPTY_FORM`、`payload` 映射同步。
   - 增加对应表单控件。

### 2.2 新建区块组件

新建 `web/src/components/public/detail/FaqSection.tsx`：

```tsx
import type { AppDetail } from '../../../lib/types';

export function FaqSection({ app }: { app: AppDetail }) {
  const items = app.faq ?? [];
  if (items.length === 0) return null;
  return (
    <section className="detail-card" id="faq" aria-labelledby="faq-title">
      <div className="detail-card__head">
        <span className="eyebrow">FAQ</span>
        <h2 id="faq-title" className="detail-card__title">常见问题</h2>
      </div>
      <div className="faq-list">
        {items.map((item, index) => (
          <details key={index} className="faq-item">
            <summary>{item.q}</summary>
            <p>{item.a}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
```

在 `web/src/styles/public.css` 添加 `.faq-list` / `.faq-item` 等样式，复用 `var(--surface)`、`var(--line)` 等令牌。

### 2.3 注册到下载页

打开 `web/src/registry/detailSections.tsx`：

```tsx
import { FaqSection } from '../components/public/detail/FaqSection';

export const detailSections: DetailSectionDefinition[] = [
  { id: 'overview', Component: OverviewSection },
  { id: 'screenshots', when: (app) => app.screenshots.length > 0, Component: ScreenshotsSection },
  { id: 'releases', when: (app) => app.releases.length > 0, Component: ReleasesSection },
  // 新增：按数据自动显隐，无需改动 AppDetailPage
  { id: 'faq', when: (app) => (app.faq?.length ?? 0) > 0, Component: FaqSection },
];
```

`AppDetailPage` 会遍历 `detailSections` 并渲染所有满足 `when` 的模块；模块自带 `.detail-card` 外壳与 `id` 即可融入现有布局与右侧粘性信息栏。需要出现在侧栏的内容，可在 `AppDetailPage` 的 `<aside>` 中新增独立信息卡，或把信息卡也做成一个小注册表。

### 2.4 不需要改后端的模块

如果模块只消费已有数据，可完全不碰服务端：

```tsx
// 例：基于最新版本的资源大小生成「下载提示」模块
export function DownloadTips({ app }: { app: AppDetail }) {
  const latest = app.releases.find((r) => r.id === app.latestRelease?.id);
  if (!latest) return null;
  return (
    <section className="detail-card" id="tips">
      {/* 使用 app / latest.assets 渲染提示 */}
    </section>
  );
}
```

在 `detailSections` 中注册即可。

## 3. 新增受支持的平台

以加入 HarmonyOS 为例：

1. `web/src/lib/types.ts`：在 `Platform` 联合类型与 `PLATFORM_ORDER` 数组中加入 `'harmony'`。
2. `web/src/lib/platforms.tsx`：在 `PLATFORMS` 注册名称、短名、主题色与图标：

```tsx
harmony: {
  id: 'harmony',
  label: 'HarmonyOS',
  shortLabel: 'HarmonyOS',
  tint: '#2f6bff',
  icon: (size) => <HarmonyGlyph size={size} />,
},
```

3. 服务端：在 `server/src/validation.ts` 的平台白名单（Platform 列表）加入 `'harmony'`；如涉及数据库约束（CHECK），同步更新建表/迁移。
4. 完成。以下位置会自动适配：首页平台行、软件卡片平台图标、目录平台筛选、下载面板平台切换、软件编辑器图标预览、版本编辑弹窗平台下拉、更新日志平台标签、后台列表平台列。

> 图标可使用 `react-icons/si` 或自绘 SVG；`PlatformIcon` 会读取注册表中的 `icon(size)`。

## 4. 添加新页面

### 4.1 公开页面

1. 在 `web/src/pages/public/` 新建页面组件（使用 `useDocumentMeta` 设置标题与描述，使用 `useSite` 获取站点文案）。
2. 在 `web/src/App.tsx` 的公开 `<Route element={<PublicLayout />}>` 下注册路径，例如：

```tsx
<Route path="docs" element={<DocsPage />} />
```

3. 在 `web/src/components/public/SiteHeader.tsx` 的 `NAV_ITEMS` 与 `SiteFooter.tsx` 中添加导航链接。
4. **网站地图与 llms.txt**：若该页面是希望被搜索引擎 / AI 收录的公开静态页面，在 `server/src/sitemap.ts` 的 `entries` 静态页面列表中加入（例如 `{ loc: `${origin}/docs`, lastmod: latest, changefreq: 'weekly', priority: '0.6' }`），并同步在 `server/src/llms.ts` 的“主要页面”列表加一行 Markdown 链接。软件下载页 `/apps/<slug>` 已由 sitemap 与 llms.txt 自动根据已发布软件生成，无需手工添加；草稿与后台页面不要加入。
5. 如页面需要新的 API，按下一节扩展。

### 4.2 后台页面

1. 在 `web/src/pages/admin/` 新建页面组件。
2. 在 `web/src/App.tsx` 顶部添加懒加载导入（保持后台代码不进入公开站点首包）：

```tsx
const AuditLogPage = lazy(() => import('./pages/admin/AuditLogPage').then((m) => ({ default: m.AuditLogPage })));
```

3. 在 `AdminRoutes` 的受保护 `<Route element={<AdminLayout />}>` 下添加路由：

```tsx
<Route path="audit" element={withSuspense(<AuditLogPage />)} />
```

4. 在 `AdminLayout.tsx` 的 `CONFIG_NAV`（或 `WORKSPACE_NAV`）加入入口与 `sectionLabel` 映射。

## 5. 扩展 API 与数据字段

推荐顺序：

```text
docs/API.md → server/src/validation.ts → server/src/db.ts / repo.ts → server/src/routes/* → web/src/lib/types.ts → web/src/lib/api.ts → UI
```

要点：

- 新字段的校验必须在服务端完成；前端校验只用于体验。
- 错误统一使用 `{ error: { code, message, details } }` 结构；前端 `ApiError` 会读取 `message`。
- 新后台写接口记得走已有的 `requireAuth` / CSRF / Origin 中间件，无需重复实现。
- 新上传类型建议复用 `uploads.ts` 的 `kind` 机制并补充类型白名单与大小限制，而不是绕过校验直接写文件。
- 如果新增后台接口返回 401，前端 `api.ts` 会自动清空登录态，无需额外处理。

## 6. 下载源与 OSS 存储

安装包来源目前有三种，全部内置：

| `sourceType` | 存储位置 | 上传方式 | 下载方式 |
| --- | --- | --- | --- |
| `file` | 本站 `DATA_DIR/uploads/` | 后台上传，服务端流式落盘并计算 SHA-256 | 服务端流式响应 `attachment` |
| `external` | 发布者自己的地址 | 后台只填 URL | 302 跳转 |
| `oss` | 阿里云 OSS（私有 Bucket） | 浏览器用后端签发的预签名 URL 直传 OSS，同时分块计算 SHA-256；`complete` 时服务端 HEAD 校验 | 服务端生成短时签名 GET URL（含 attachment 文件名），计数后 302 |

OSS 存储的配置、RAM 最小权限策略、CORS 与清理规则见 [docs/API.md](API.md) 的 “OSS storage (Aliyun OSS)” 与 [docs/DEPLOYMENT.md](DEPLOYMENT.md)；线上 `.env` 配置项见 [deploy/env.production.example](../deploy/env.production.example)。要点：

- `OSS_REGION`、`OSS_BUCKET`、`OSS_ACCESS_KEY_ID`、`OSS_ACCESS_KEY_SECRET` 全部非空才启用；未配置时后台隐藏「阿里云 OSS」选项，其余两种来源不受影响。
- Bucket 保持**私有 + 阻止公共访问**；只允许站点来源跨域 `PUT/GET/HEAD`（`https://fly117.top`；本地开发可用 `http://127.0.0.1:5173`、`http://localhost:3212` 等）。
- RAM 子账号只授权该 Bucket：对象级 `PutObject` / `GetObject` / `DeleteObject` / `AbortMultipartUpload` / `ListParts`，以及可选的 `GetBucketInfo` / `GetBucketCors` / `PutBucketCors`（仅用于诊断或自动配置 CORS，运行时不需要）。
- 替换或删除 OSS 资源时，服务端立即 best-effort 删除被移除对象；失败的删除与 24 小时前的孤儿/未完成上传由 sweeper 重试或清理。
- 上传对象键固定为 `releases/<appId>/<uploadId><ext>`，客户端不能指定 key；`GET /api/admin/session` 的 `oss.enabled` 驱动前端显隐。

### 新增第四种来源（如 GitHub Releases / CDN）

以 `oss` 实现为参照：

1. **契约**：在 `docs/API.md` 的 Asset 中新增 `sourceType` 及必要字段（仓库、tag、对象 key 等）。
2. **服务端**：新增对应模块（签名/解析/校验）；`validation.ts` 校验必填字段；`routes/admin-apps.ts` 在解析 asset 时填入 `fileName/size/sha256`；`routes/public.ts` 的下载处理器返回 302 到签名地址或代理流式响应，计数与事件写入沿用同一事务逻辑；`sweeper.ts` 加入对应清理。
3. **后台编辑**：`ReleaseEditorModal.tsx` 的 `sourceType` 分段控件新增选项与字段；`AssetDraft` 增加对应状态；提交映射与校验同步。
4. **下载面板与版本记录**：`DownloadPanel.tsx` 与 `ReleasesSection.tsx` 目前把非 `external` 来源当作本站托管下载处理；新来源若语义不同，改为按来源映射（如 `DOWNLOAD_SOURCE_META`）。
5. **测试**：在 `server/test/` 补充新来源的校验、响应、下载计数与清理用例；`web/src/lib/types.ts` 同步 `AssetSourceType`。

## 7. 调整视觉与品牌

- **颜色 / 字体 / 圆角 / 阴影**：修改 `web/src/styles/tokens.css` 的 `:root` 与 `[data-theme='dark']`。例如把主色从钴蓝改为其他颜色，只需替换 `--cobalt*`、`--cobalt-soft`、`--cobalt-ring` 等令牌。
- **高亮笔颜色**：`--marker`（亮色下为荧光绿，深色下切换为蓝色以保持可读性）。
- **首页默认文案**：默认值在 `web/src/lib/types.ts` 的 `DEFAULT_SETTINGS` 与服务端 `config`/默认设置中保持一致；线上可直接在「站点设置」中修改，无需改代码。
- **Logo / 图标**：`web/src/components/ui/Logo.tsx`、`web/public/favicon.svg`、`web/public/site.webmanifest`；Hero 装饰插画在 `web/src/components/public/HeroArt.tsx`。
- **后台侧栏**：`admin.css` 中的 `.admin-sidebar*` 使用独立深色令牌；如需浅色侧栏，可在 `admin.css` 覆盖变量/背景。
- 修改样式后建议同时检查浅色、深色、移动端（390px）与后台页面；完整检查项见 `docs/DEPLOYMENT.md` 的「发布前检查清单」。

## 8. 扩展后的验证

```bash
pnpm typecheck       # 前端类型
pnpm test:server     # 后端测试（扩展 API 时同步补测试）
pnpm build           # 生产构建
```

发布到生产前，可按 `docs/DEPLOYMENT.md` 的方式先在本地或临时端口验证，再运行 `bash scripts/deploy-release.sh`。如果新增了数据库迁移，请先备份 `/opt/softdock/data/softdock.db` 与 `uploads/`（`deploy/backup.sh`）。
