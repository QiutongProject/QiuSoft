import { Link } from 'react-router-dom';
import { ArrowRight, Blocks, Code2, FileText, Layers, Palette, Puzzle, Rocket, Sparkles, Workflow } from 'lucide-react';
import { useSite } from '../../context/SiteContext';
import { useDocumentMeta } from '../../lib/hooks';

const SECTION_SNIPPET = `// web/src/registry/detailSections.tsx
import { FaqSection } from '../components/public/detail/FaqSection';

export const detailSections: DetailSectionDefinition[] = [
  { id: 'overview', Component: OverviewSection },
  { id: 'screenshots', when: (app) => app.screenshots.length > 0, Component: ScreenshotsSection },
  { id: 'releases', when: (app) => app.releases.length > 0, Component: ReleasesSection },
  // 注册新模块：下载页会自动渲染，无需改动 AppDetailPage
  { id: 'faq', when: (app) => app.faq.length > 0, Component: FaqSection },
];`;

const PLATFORM_SNIPPET = `// web/src/lib/platforms.tsx
export const PLATFORMS: Record<Platform, PlatformMeta> = {
  // ...
  harmony: {
    id: 'harmony',
    label: 'HarmonyOS',
    shortLabel: 'HarmonyOS',
    tint: '#2f6bff',
    icon: (size) => <HarmonyGlyph size={size} />,
  },
};`;

const API_SNIPPET = `# 1. 先更新契约
docs/API.md

# 2. 服务端：校验、存储、返回字段
server/src/            # 路由 / 校验 / SQLite 数据访问

# 3. 前端：同步类型并消费新字段
web/src/lib/types.ts
web/src/components/public/detail/YourSection.tsx`;

const EXTENSION_POINTS = [
  {
    icon: Puzzle,
    title: '下载页模块',
    path: 'web/src/registry/detailSections.tsx',
    desc: '下载页由模块注册表拼装。新增「常见问题」「系统要求」「视频演示」等区块，只需写一个组件并在注册表追加一项，可附带 when 条件按数据显隐。',
  },
  {
    icon: Layers,
    title: '平台注册表',
    path: 'web/src/lib/platforms.tsx',
    desc: '平台名称、图标与主题色集中管理。新增平台后，软件卡片、筛选器、下载面板、版本编辑器与安装包表单会自动识别。',
  },
  {
    icon: Code2,
    title: '页面与路由',
    path: 'web/src/App.tsx',
    desc: '所有公开页面都是独立路由组件（首页、目录、下载页、更新日志），管理后台的路由集中在 AdminRoutes 中，按需追加即可。',
  },
  {
    icon: Palette,
    title: '设计令牌',
    path: 'web/src/styles/tokens.css',
    desc: '颜色、圆角、阴影、字体与深浅色主题全部由 CSS 变量驱动。改一处令牌，整站（公开页 + 后台）同步生效。',
  },
  {
    icon: FileText,
    title: '内容与接口',
    path: 'docs/API.md · server/src/ · web/src/lib/types.ts',
    desc: '接口契约先行：先在 docs/API.md 定义字段与错误码，再同步服务端校验逻辑与前端类型，前后端可以并行演进。',
  },
  {
    icon: Workflow,
    title: '演示数据',
    path: 'server/src/seed-demo.ts · SEED_DEMO=1',
    desc: '本地预览时可开启 SEED_DEMO=1，服务端会在空数据库里写入虚构的演示软件，便于检查新版下载页的排版与交互。',
  },
];

const STEPS = [
  {
    no: '01',
    title: '发布软件',
    desc: '在「软件管理」中创建软件，填写名称、简介、分类、图标与详细介绍，设置草稿或已发布。',
  },
  {
    no: '02',
    title: '添加版本与安装包',
    desc: '为软件添加版本号、更新说明与下载资源。安装包可本地上传、直传阿里云 OSS 或使用外部链接；本地与 OSS 都会记录文件大小与 SHA-256。',
  },
  {
    no: '03',
    title: '自动同步全站',
    desc: '下载页、软件目录、首页精选、更新日志与下载统计全部由模板自动生成，无需手工维护页面。',
  },
];

export function GuidePage() {
  const { settings } = useSite();
  useDocumentMeta(`扩展指南 · ${settings.siteName} Studio`);

  return (
    <div className="admin-page guide-page">
      <header className="admin-page__head">
        <div>
          <span className="eyebrow">EXTENDING QIUSOFT</span>
          <h1 className="admin-page__title">扩展指南</h1>
          <p className="admin-page__desc">
            QiuSoft 是模板驱动的发布框架：只提供通用的软件发布与下载能力，不包含任何具体软件页面。了解扩展点，快速添加新的下载页模块。
          </p>
        </div>
        <div className="admin-page__actions">
          <Link to="/admin/apps/new" className="btn btn--primary">
            <Rocket size={16} aria-hidden="true" />
            发布一款软件试试
          </Link>
        </div>
      </header>

      <section className="guide-hero">
        <div className="guide-hero__grid" aria-hidden="true" />
        <div className="guide-hero__copy">
          <span className="eyebrow eyebrow--light">FRAMEWORK FIRST</span>
          <h2>数据驱动页面，模块拼装下载页。</h2>
          <p>
            站点里没有写死任何一款软件的页面。每发布一款软件，模板会根据数据自动渲染卡片与下载页；想让下载页多一个区块，只需注册一个新模块。
          </p>
          <div className="guide-hero__chips">
            <span>
              <Blocks size={14} aria-hidden="true" />
              模块化下载页
            </span>
            <span>
              <Sparkles size={14} aria-hidden="true" />
              零硬编码软件
            </span>
            <span>
              <Puzzle size={14} aria-hidden="true" />
              契约先行 API
            </span>
          </div>
        </div>
        <div className="guide-hero__diagram" aria-hidden="true">
          <div className="guide-flow">
            <span className="guide-flow__node guide-flow__node--ink">App 软件</span>
            <span className="guide-flow__arrow">→</span>
            <span className="guide-flow__node guide-flow__node--cobalt">Release 版本</span>
            <span className="guide-flow__arrow">→</span>
            <span className="guide-flow__node guide-flow__node--lime">Asset 安装包</span>
          </div>
          <div className="guide-flow guide-flow--down">
            <span className="guide-flow__arrow">↓</span>
          </div>
          <div className="guide-flow__result">
            <span>下载页</span>
            <span>软件目录</span>
            <span>更新日志</span>
            <span>下载统计</span>
          </div>
        </div>
      </section>

      <section className="guide-section">
        <div className="guide-section__head">
          <span className="eyebrow">HOW IT WORKS</span>
          <h2>发布一款软件，只需要三步</h2>
        </div>
        <div className="guide-steps">
          {STEPS.map((step) => (
            <article key={step.no} className="guide-step admin-card">
              <span className="guide-step__no">{step.no}</span>
              <h3>{step.title}</h3>
              <p>{step.desc}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="guide-section">
        <div className="guide-section__head">
          <span className="eyebrow">DATA MODEL</span>
          <h2>清晰的数据模型</h2>
          <p>页面只是数据的投影。软件、版本、安装包与站点设置分层存储，方便后续扩展任意内容类型。</p>
        </div>
        <div className="guide-model">
          <article className="guide-model__card admin-card">
            <span className="guide-model__tag">App</span>
            <h3>软件</h3>
            <p>名称、访问路径、简介、详细介绍、分类、标签、图标、预览图、亮点、发布状态与精选标记。</p>
          </article>
          <article className="guide-model__card admin-card">
            <span className="guide-model__tag">Release</span>
            <h3>版本</h3>
            <p>版本号、正式版 / 测试版通道、版本标题、Markdown 更新说明与发布日期。同一软件下版本号唯一。</p>
          </article>
          <article className="guide-model__card admin-card">
            <span className="guide-model__tag">Asset</span>
            <h3>安装包</h3>
            <p>平台、架构、显示名称、下载来源（本地文件、阿里云 OSS 或外部链接）、大小、SHA-256 与下载次数。</p>
          </article>
          <article className="guide-model__card admin-card">
            <span className="guide-model__tag">Site</span>
            <h3>站点与上传</h3>
            <p>站点文案设置、管理员账号与会话、本地与 OSS 上传记录、按天下载事件，供首页文案与后台统计使用。</p>
          </article>
        </div>
      </section>

      <section className="guide-section">
        <div className="guide-section__head">
          <span className="eyebrow">EXTENSION POINTS</span>
          <h2>六个主要扩展点</h2>
          <p>它们分布在前后端的关键位置，改动范围小、职责清晰。</p>
        </div>
        <div className="guide-extensions">
          {EXTENSION_POINTS.map((item) => {
            const Icon = item.icon;
            return (
              <article key={item.title} className="guide-ext admin-card">
                <span className="guide-ext__icon" aria-hidden="true">
                  <Icon size={19} />
                </span>
                <div>
                  <h3>{item.title}</h3>
                  <code className="guide-ext__path">{item.path}</code>
                  <p>{item.desc}</p>
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <section className="guide-section">
        <div className="guide-section__head">
          <span className="eyebrow">RECIPES</span>
          <h2>常见扩展做法</h2>
        </div>
        <div className="guide-recipes">
          <article className="guide-recipe admin-card">
            <h3>
              <span className="guide-recipe__no">A</span>
              给下载页加一个「常见问题」模块
            </h3>
            <ol className="guide-recipe__steps">
              <li>在 <code>docs/API.md</code> 为 App 增加 <code>faq</code> 字段（问题 / 回答数组），并更新服务端校验与前端 <code>AppDetail</code> 类型。</li>
              <li>在后台软件编辑器里增加对应的表单控件。</li>
              <li>
                新建 <code>web/src/components/public/detail/FaqSection.tsx</code>，然后在 <code>web/src/registry/detailSections.tsx</code> 注册：
              </li>
            </ol>
            <pre className="guide-code">
              <code>{SECTION_SNIPPET}</code>
            </pre>
          </article>

          <article className="guide-recipe admin-card">
            <h3>
              <span className="guide-recipe__no">B</span>
              新增一个受支持的平台
            </h3>
            <ol className="guide-recipe__steps">
              <li>在 <code>web/src/lib/types.ts</code> 的 <code>Platform</code> 与 <code>PLATFORM_ORDER</code> 中加入新平台标识。</li>
              <li>
                在 <code>web/src/lib/platforms.tsx</code> 注册它的名称、主题色与图标：
              </li>
            </ol>
            <pre className="guide-code">
              <code>{PLATFORM_SNIPPET}</code>
            </pre>
            <p className="guide-recipe__note">同步在服务端的平台白名单里加入同一标识，前后端即可自动识别。</p>
          </article>

          <article className="guide-recipe admin-card">
            <h3>
              <span className="guide-recipe__no">C</span>
              扩展接口与字段
            </h3>
            <p>推荐按「契约 → 服务端 → 前端」的顺序推进，保证数据形状始终一致：</p>
            <pre className="guide-code">
              <code>{API_SNIPPET}</code>
            </pre>
            <div className="guide-recipe__links">
              <Link to="/admin/settings" className="btn btn--soft btn--sm">
                调整站点文案
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
              <Link to="/admin/apps" className="btn btn--ghost btn--sm">
                管理已有软件
              </Link>
            </div>
          </article>
        </div>
      </section>
    </div>
  );
}
