/**
 * Demo catalog seeding (SEED_DEMO=1 only).
 *
 * Everything here is fictional placeholder content: four made-up products, no
 * binary uploads, external download links on https://example.com/..., and
 * seeded download_events so the dashboard and stats look alive. It only runs
 * when the database has zero apps and zero releases. Never enabled implicitly,
 * and never in production unless SEED_DEMO=1 is set explicitly.
 */
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type { Config } from './config.js';
import { withTransaction } from './db.js';
import type { Channel, Platform } from './types.js';

const DAY_MS = 86_400_000;
const DEMO_BASE = 'https://example.com/softdock-demo';

interface DemoAsset {
  platform: Platform;
  arch: string;
  label: string;
  /** File name appended to `${DEMO_BASE}/${appSlug}/${version}/`. */
  file: string;
  /** Seeded total downloads for this asset (download_events are generated to match). */
  downloads: number;
}

interface DemoRelease {
  version: string;
  channel: Channel;
  title: string;
  notes: string;
  /** Release date = today (UTC) minus this many days. */
  daysAgo: number;
  assets: DemoAsset[];
}

interface DemoApp {
  slug: string;
  name: string;
  tagline: string;
  description: string;
  category: string;
  tags: string[];
  developer: string;
  license: string;
  highlights: string[];
  featured: boolean;
  createdDaysAgo: number;
  /** Last activity = today minus this many days (drives updatedAt). */
  updatedDaysAgo: number;
  releases: DemoRelease[];
}

const DEMO_APPS: DemoApp[] = [
  /* ------------------------------------------------------------------ */
  /* 1. 墨记 InkNote — featured, most platforms, stable + newer beta     */
  /* ------------------------------------------------------------------ */
  {
    slug: 'inknote',
    name: '墨记 InkNote',
    tagline: '把灵感、笔记与知识库装进同一个安静的空间',
    category: '效率工具',
    tags: ['笔记', '知识管理', 'Markdown', '双链'],
    developer: '墨记工作室',
    license: '免费增值',
    featured: true,
    createdDaysAgo: 180,
    updatedDaysAgo: 1,
    highlights: [
      '双向链接与知识图谱，让零散笔记自然连成网络',
      '原生 Markdown 编辑，支持代码块、公式与表格',
      '本地优先存储，离线可用，可选端到端加密同步',
      '全局快捷捕捉窗口，三秒记录稍纵即逝的想法',
      '每日回顾与模板系统，帮你把笔记变成行动',
      '深色模式与十余套精心调校的主题',
    ],
    description: `墨记 InkNote 是一款本地优先的笔记与知识管理工具，适合写作者、研究者与需要长期积累资料的你。它把「快速记录」和「系统整理」放在同一个空间里：随手写下的想法可以沉淀为永久笔记，再通过双向链接逐步长出属于你的知识网络。

## 你可以用它做什么

- **捕捉灵感**：全局快捷键唤出速记窗口，三秒记下脑中的句子，稍后再整理。
- **搭建知识库**：双向链接、标签与知识图谱，让笔记之间自然产生联系。
- **写作与整理**：原生 Markdown 编辑，专注模式隐藏一切干扰。
- **多端同步**：桌面端与移动端通过端到端加密同步保持一致，离线时也能照常使用。

## 关于数据

所有笔记默认保存在本机，你拥有完整的数据控制权。同步为可选功能，开启后数据在离开设备前完成加密。

> 注：本页面为 QiuSoft 的演示数据，墨记 InkNote 是虚构的示例产品。`,
    releases: [
      {
        version: '3.2.0',
        channel: 'stable',
        title: '冬日焕新：全新标签面板与更快同步',
        daysAgo: 4,
        notes: `## 新增

- 全新的**标签面板**：支持按颜色分组、拖拽排序与批量重命名。
- 编辑器新增「专注段落」模式，光标所在段落之外的内容会自动淡出。
- 同步引擎支持断点续传，弱网环境下的大附件上传成功率明显提升。

## 改进

- 知识图谱渲染性能提升约 40%，千篇笔记的图谱也能流畅拖拽。
- 优化中文断行与标点挤压，长文阅读更舒服。
- 导出 PDF 时保留自定义字体与页眉页脚设置。

## 修复

- 修复部分 Windows 设备在休眠唤醒后同步卡在「正在连接」的问题。
- 修复从网页剪藏带表格的内容时，表格首行偶发丢失的问题。
- 修复移动端在分屏模式下标题栏被遮挡的问题。

> 升级前建议先备份笔记库。若从 3.0 之前的版本升级，首次启动会花一点时间重建索引，请耐心等待。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'InkNote-3.2.0-win-x64.exe', downloads: 620 },
          { platform: 'macos', arch: 'arm64', label: 'macOS 安装包（Apple 芯片）', file: 'InkNote-3.2.0-mac-arm64.dmg', downloads: 380 },
          { platform: 'macos', arch: 'x64', label: 'macOS 安装包（Intel 芯片）', file: 'InkNote-3.2.0-mac-x64.dmg', downloads: 170 },
          { platform: 'linux', arch: 'x64', label: 'Linux 安装包（AppImage，64 位）', file: 'InkNote-3.2.0-linux-x64.AppImage', downloads: 130 },
          { platform: 'android', arch: 'arm64', label: 'Android 安装包（通用）', file: 'InkNote-3.2.0-android.apk', downloads: 210 },
          { platform: 'ios', arch: '', label: 'iOS 版（App Store）', file: 'ios', downloads: 110 },
        ],
      },
      {
        version: '3.3.0-beta.1',
        channel: 'beta',
        title: '3.3 测试版：白板视图与 AI 大纲抢先体验',
        daysAgo: 1,
        notes: `这是一个**测试版本**，适合喜欢尝鲜并愿意反馈问题的朋友。它可能不太稳定，请不要在存放重要资料的笔记库上直接试用。

## 抢先体验

- **白板视图**：把任意笔记拖到无限画布上，用连线梳理它们之间的关系。
- **AI 大纲**：选中一段长文，一键生成层级大纲与待办清单（需要自行配置模型服务）。
- 命令面板新增「在笔记库中查找相似段落」。

## 已知问题

- 白板上的卡片超过 200 张时缩放会有些掉帧，我们正在优化。
- AI 大纲目前只支持中文与英文内容。
- macOS 版本首次打开白板时可能短暂白屏，重新切换视图即可恢复。

## 如何反馈

在应用内「帮助 → 反馈问题」中提交日志即可。感谢每一位参与测试的用户。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'InkNote-3.3.0-beta.1-win-x64.exe', downloads: 70 },
          { platform: 'macos', arch: 'arm64', label: 'macOS 安装包（Apple 芯片）', file: 'InkNote-3.3.0-beta.1-mac-arm64.dmg', downloads: 45 },
          { platform: 'android', arch: 'arm64', label: 'Android 安装包（通用）', file: 'InkNote-3.3.0-beta.1-android.apk', downloads: 30 },
        ],
      },
      {
        version: '3.1.2',
        channel: 'stable',
        title: '稳定性更新：修复同步冲突与导出异常',
        daysAgo: 24,
        notes: `## 修复

- 修复两台设备同时编辑同一段落时，可能生成重复「同步冲突」副本的问题。
- 修复导出为 HTML 时，含数学公式的笔记会丢失公式的问题。
- 修复部分 Android 机型上图片附件缩略图不显示的问题。

## 改进

- 首次同步时只上传缺失的附件，减少不必要的流量消耗。
- 退出应用时会提示尚未同步完成的更改，避免数据丢失。

这是一个维护版本，没有新增功能，建议所有 3.1 用户升级。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'InkNote-3.1.2-win-x64.exe', downloads: 140 },
          { platform: 'macos', arch: 'x64', label: 'macOS 安装包（Intel 芯片）', file: 'InkNote-3.1.2-mac-x64.dmg', downloads: 80 },
        ],
      },
    ],
  },

  /* ------------------------------------------------------------------ */
  /* 2. 帧率工坊 FrameSmith — video creation, Windows + macOS            */
  /* ------------------------------------------------------------------ */
  {
    slug: 'framesmith',
    name: '帧率工坊 FrameSmith',
    tagline: '把高帧率录屏与剪辑装进一条轻巧的时间线',
    category: '影音创作',
    tags: ['视频剪辑', '录屏', '高帧率', '创作'],
    developer: '帧率工坊',
    license: '商业授权',
    featured: false,
    createdDaysAgo: 140,
    updatedDaysAgo: 2,
    highlights: [
      '支持 4K 120fps 硬件加速录制，画面稳定不掉帧',
      '智能补帧与运动模糊，让慢动作素材依旧顺滑',
      '多轨道时间线与关键帧曲线，剪辑手感接近专业软件',
      '一键导出适配 B 站、YouTube 与短视频平台的预设',
      '内置素材代理，老旧笔记本也能流畅剪辑',
    ],
    description: `帧率工坊 FrameSmith 是一套为内容创作者打造的高帧率录屏与剪辑工具。它把录制、粗剪、调色和导出放进同一个工作流：按下录制键，素材就已经带着时间码与帧率信息进入时间线。

## 核心能力

- **高帧率录制**：调用显卡硬件编码，最高支持 4K 120fps，并同时保存一份轻量代理文件。
- **智能补帧**：把 30fps 素材补到 60/120fps，配合运动模糊让慢动作镜头更自然。
- **多轨道剪辑**：视频、音频、字幕与特效轨道分开管理，关键帧曲线可自由拖动。
- **平台预设**：内置主流视频平台的码率与分辨率预设，导出不再纠结参数。

## 适合谁

游戏高光剪辑、软件演示录制、课程与口播视频的创作者，以及任何对画面流畅度有要求的人。

> 注：本页面为 QiuSoft 的演示数据，帧率工坊 FrameSmith 是虚构的示例产品。`,
    releases: [
      {
        version: '2.4.0',
        channel: 'stable',
        title: '2.4 正式版：智能补帧 2.0 与导出提速',
        daysAgo: 6,
        notes: `## 新增

- **智能补帧 2.0**：重写了光流估计模型，快速运动画面的撕裂与残影明显减少。
- 导出队列：可以一次添加多个导出任务，并按顺序在后台执行。
- 新增三套字幕样式模板，支持导出 SRT 与 ASS 字幕。

## 改进

- H.265 导出速度在支持硬件编码的设备上提升约 35%。
- 时间线缩放与拖动更加跟手，长视频工程的滚动更稳定。
- 录制时的鼠标高亮效果现在可以自定义颜色与半径。

## 修复

- 修复在 120fps 工程中分割素材后，音频波形错位的问题。
- 修复部分 NVIDIA 显卡驱动下录制文件结尾损坏的问题。
- 修复导出竖屏视频时字幕位置偏移的问题。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'FrameSmith-2.4.0-win-x64.exe', downloads: 330 },
          { platform: 'macos', arch: 'arm64', label: 'macOS 安装包（Apple 芯片）', file: 'FrameSmith-2.4.0-mac-arm64.dmg', downloads: 190 },
          { platform: 'macos', arch: 'x64', label: 'macOS 安装包（Intel 芯片）', file: 'FrameSmith-2.4.0-mac-x64.dmg', downloads: 90 },
        ],
      },
      {
        version: '2.5.0-beta.2',
        channel: 'beta',
        title: '2.5 测试版：多机位剪辑与代理工作流',
        daysAgo: 2,
        notes: `这是 2.5 系列的第二轮公开测试，重点验证**多机位剪辑**与全新的**代理工作流**。

## 新增

- 多机位剪辑：最多支持 6 路机位同步，按时间码或音频波形自动对齐。
- 代理工作流：导入素材时可自动生成 720p 代理文件，剪辑完成后一键切回原始素材导出。
- 新增「录屏倒计时」与「录制区域记忆」。

## 已知问题

- 多机位切换预览在全屏模式下偶发闪烁。
- 首次生成代理文件时 CPU 占用较高，建议在空闲时进行。
- Windows 版本在部分 4K 显示器上界面缩放异常。

## 升级提示

测试版工程文件在正式版中不一定能打开，尝鲜请使用副本工程。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'FrameSmith-2.5.0-beta.2-win-x64.exe', downloads: 55 },
          { platform: 'macos', arch: 'arm64', label: 'macOS 安装包（Apple 芯片）', file: 'FrameSmith-2.5.0-beta.2-mac-arm64.dmg', downloads: 35 },
        ],
      },
      {
        version: '2.3.1',
        channel: 'stable',
        title: '2.3.1 修复：高负载下的音画同步偏移',
        daysAgo: 33,
        notes: `## 修复

- 修复长时间录制（超过 2 小时）后音画出现数百毫秒偏移的问题。
- 修复在 4K 120fps 工程中关闭代理后预览卡顿的问题。
- 修复导出的 MP4 在部分播放器中无法拖动进度条的问题。

## 改进

- 录制过程中每 10 秒自动写入一次索引，异常退出后也能恢复大部分内容。
- 降低了空闲时的显存占用。

建议所有 2.3 用户升级到此版本。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'FrameSmith-2.3.1-win-x64.exe', downloads: 70 },
          { platform: 'macos', arch: 'x64', label: 'macOS 安装包（Intel 芯片）', file: 'FrameSmith-2.3.1-mac-x64.dmg', downloads: 40 },
        ],
      },
    ],
  },

  /* ------------------------------------------------------------------ */
  /* 3. 端口哨兵 PortSentry — developer tool, Windows + Linux + macOS    */
  /* ------------------------------------------------------------------ */
  {
    slug: 'portsentry',
    name: '端口哨兵 PortSentry',
    tagline: '面向开发者的本机端口与进程监控小工具',
    category: '开发工具',
    tags: ['开发', '网络', '监控', '命令行'],
    developer: '哨兵实验室',
    license: 'MIT',
    featured: false,
    createdDaysAgo: 95,
    updatedDaysAgo: 3,
    highlights: [
      '实时列出本机监听端口与对应进程，占用一目了然',
      '端口冲突时给出占用来源，并支持一键结束进程',
      '支持自定义告警规则与桌面通知',
      '提供命令行版本，可接入脚本与 CI 流程',
      '完全离线运行，不上传任何本机数据',
    ],
    description: `端口哨兵 PortSentry 是一款常驻系统托盘的小工具，专门解决开发者日常里的两个小麻烦：**「这个端口被谁占了？」** 和 **「刚才那个服务还在监听吗？」**

它每隔两秒扫描一次本机监听端口，把端口、协议、地址、进程名与命令行整理成一张清晰的列表；发现端口冲突或意料之外的监听时，可以用桌面通知提醒你。

## 功能一览

- 端口与进程的实时对照表，支持按端口、进程名与状态筛选。
- 一键结束占用端口的进程（会先请求确认）。
- 自定义规则：例如「3000-3999 端口出现新的监听时通知我」。
- 命令行版本 portsentry-cli，支持 JSON 输出，方便写进脚本与流水线。
- 规则与界面设置可导入导出。

## 隐私说明

所有扫描都在本机完成，不联网、不上传任何数据。

> 注：本页面为 QiuSoft 的演示数据，端口哨兵 PortSentry 是虚构的示例产品。`,
    releases: [
      {
        version: '1.4.2',
        channel: 'stable',
        title: '1.4.2：进程树视图与规则导入导出',
        daysAgo: 9,
        notes: `## 新增

- **进程树视图**：在端口详情中展开父子进程，快速定位是哪一个服务拉起了监听。
- 规则支持导入与导出（JSON 文件），方便在多台机器之间同步。
- 托盘菜单新增「复制为 Markdown 表格」，写排查记录时很方便。

## 改进

- 扫描逻辑改为增量比对，空闲时的 CPU 占用降到 1% 以下。
- 端口列表支持按进程名模糊搜索。

## 修复

- 修复部分 Windows 机器上以管理员身份运行时进程名显示为「未知」的问题。
- 修复规则通知在系统免打扰时段仍然弹出的问题。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'PortSentry-1.4.2-win-x64.exe', downloads: 180 },
          { platform: 'linux', arch: 'x64', label: 'Linux 安装包（deb，64 位）', file: 'PortSentry-1.4.2-linux-x64.deb', downloads: 140 },
          { platform: 'macos', arch: 'arm64', label: 'macOS 安装包（Apple 芯片）', file: 'PortSentry-1.4.2-mac-arm64.dmg', downloads: 60 },
        ],
      },
      {
        version: '1.5.0-beta.1',
        channel: 'beta',
        title: '1.5 测试版：远程主机端口面板（SSH）',
        daysAgo: 3,
        notes: `这是 1.5 系列的首个测试版，带来大家呼声最高的**远程主机面板**。

## 新增

- 远程主机面板：通过 SSH 连接一台或多台服务器，查看其监听端口与进程。
- 支持保存主机分组与跳板机配置（凭据仅保存在本机钥匙串中）。
- 新增「端口变更时间线」，记录某台主机上端口开关的历史。

## 已知问题

- 远程面板目前只支持 Linux 主机，macOS 与 Windows 主机的支持仍在开发中。
- 网络抖动时远程刷新可能重复出现同一条记录。
- 主机数量超过 10 台时界面切换会有轻微卡顿。

## 注意

测试版会修改本机规则文件的存储格式，降级回 1.4 前请先导出规则。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'PortSentry-1.5.0-beta.1-win-x64.exe', downloads: 30 },
          { platform: 'linux', arch: 'x64', label: 'Linux 安装包（deb，64 位）', file: 'PortSentry-1.5.0-beta.1-linux-x64.deb', downloads: 22 },
        ],
      },
      {
        version: '1.4.0',
        channel: 'stable',
        title: '1.4.0：全新仪表盘与深色主题',
        daysAgo: 40,
        notes: `## 新增

- 全新仪表盘：一屏查看端口总数、新增监听、冲突提醒与最近变更。
- 深色主题与跟随系统主题。
- 命令行版本 portsentry-cli 正式提供，支持 --json 输出。

## 改进

- 重写了端口扫描模块，启动速度提升明显。
- 桌面通知现在可以直接跳转到对应的端口详情。

## 修复

- 修复退出应用后托盘图标偶发残留的问题。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'PortSentry-1.4.0-win-x64.exe', downloads: 60 },
          { platform: 'linux', arch: 'x64', label: 'Linux 安装包（deb，64 位）', file: 'PortSentry-1.4.0-linux-x64.deb', downloads: 45 },
          { platform: 'macos', arch: 'arm64', label: 'macOS 安装包（Apple 芯片）', file: 'PortSentry-1.4.0-mac-arm64.dmg', downloads: 25 },
        ],
      },
    ],
  },

  /* ------------------------------------------------------------------ */
  /* 4. 潮汐专注 TideFocus — lifestyle, newest beta today, multiple OS   */
  /* ------------------------------------------------------------------ */
  {
    slug: 'tidefocus',
    name: '潮汐专注 TideFocus',
    tagline: '跟着潮汐节奏工作与休息的极简专注计时器',
    category: '生活健康',
    tags: ['专注', '番茄钟', '白噪音', '习惯'],
    developer: '潮汐小组',
    license: '免费',
    featured: false,
    createdDaysAgo: 60,
    updatedDaysAgo: 0,
    highlights: [
      '潮汐式专注计时：45 分钟深度工作 + 15 分钟自然休息',
      '二十余种现场录制的白噪音与氛围音',
      '专注记录与周报，回看自己的节奏',
      '支持多设备同步与桌面小组件',
      '无广告、无社交，打开就能开始',
    ],
    description: `潮汐专注 TideFocus 是一款极简的专注计时器：没有复杂的任务系统，也没有社交榜单，打开它，选一个想做的事情，然后跟着潮汐的节奏开始工作与休息。

## 为什么是「潮汐」

传统的番茄钟把时间切成 25 分钟，但很多人进入深度状态需要更长的预热。TideFocus 默认采用 **45 分钟专注 + 15 分钟休息** 的潮汐节奏，你也可以按自己的习惯调整；连续完成四个潮汐后，会安排一次更长的休息。

## 功能一览

- 专注计时与休息计时自动衔接，支持「严格模式」防止中途分心。
- 二十余种白噪音：雨声、海浪、咖啡馆、壁炉、深夜书房……
- 自动记录每次专注的时长与被打断的次数，生成每周节奏报告。
- 桌面端与移动端数据同步，支持桌面小组件查看今日进度。
- 所有氛围音均可离线播放。

> 注：本页面为 QiuSoft 的演示数据，潮汐专注 TideFocus 是虚构的示例产品。`,
    releases: [
      {
        version: '1.1.0-beta.1',
        channel: 'beta',
        title: '1.1 测试版：桌面小组件与团队专注房间',
        daysAgo: 0,
        notes: `这是 1.1 系列的首个测试版本，欢迎尝鲜并反馈。

## 新增

- 桌面小组件：在桌面直接查看今日专注时长与下一次休息时间（Windows 与 macOS）。
- 团队专注房间：输入房间码，与朋友在同一时间开始专注（不显示排名，只显示在场状态）。
- 新增「呼吸引导」模式，休息时跟着动画做几次深呼吸。

## 已知问题

- 团队房间在网络不稳定时可能显示错误的在场人数。
- 小组件在系统缩放调整后需要重新添加一次。
- 呼吸引导暂不支持自定义节奏。

## 升级提示

1.1 与 1.0 共用同一份数据，但测试期间建议同时保留一份导出的专注记录备份。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'TideFocus-1.1.0-beta.1-win-x64.exe', downloads: 18 },
          { platform: 'macos', arch: 'arm64', label: 'macOS 安装包（Apple 芯片）', file: 'TideFocus-1.1.0-beta.1-mac-arm64.dmg', downloads: 10 },
          { platform: 'android', arch: 'arm64', label: 'Android 安装包（通用）', file: 'TideFocus-1.1.0-beta.1-android.apk', downloads: 14 },
        ],
      },
      {
        version: '1.0.0',
        channel: 'stable',
        title: '1.0 正式版：潮汐节奏与周报上线',
        daysAgo: 5,
        notes: `经过八个测试版本，潮汐专注 1.0 正式发布。

## 新增

- **潮汐节奏**：45 分钟专注 + 15 分钟休息的默认节奏，可在设置中自定义时长。
- **每周节奏报告**：汇总本周专注时长、完成率与最专注的时段。
- 全新引导流程，第一次打开就能快速开始。

## 改进

- 白噪音混音器支持同时叠加三种声音，并可分别调节音量。
- 移动端新增「翻转手机开始专注」的快捷方式。
- 优化了后台计时精度，锁屏后不再出现计时漂移。

## 修复

- 修复部分设备上专注结束时提示音延迟的问题。
- 修复同步后周报数据丢失最后一天的问题。

感谢参与测试的每一位朋友，希望 1.0 能陪你度过更多专注的时光。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'TideFocus-1.0.0-win-x64.exe', downloads: 140 },
          { platform: 'macos', arch: 'arm64', label: 'macOS 安装包（Apple 芯片）', file: 'TideFocus-1.0.0-mac-arm64.dmg', downloads: 70 },
          { platform: 'android', arch: 'arm64', label: 'Android 安装包（通用）', file: 'TideFocus-1.0.0-android.apk', downloads: 95 },
          { platform: 'ios', arch: '', label: 'iOS 版（App Store）', file: 'ios', downloads: 80 },
        ],
      },
      {
        version: '0.9.4',
        channel: 'stable',
        title: '0.9.4：白噪音混音器与新主题',
        daysAgo: 21,
        notes: `## 新增

- 白噪音混音器：雨声、海浪、咖啡馆等声音可以自由叠加与混音。
- 新增「深夜书房」与「清晨海岸」两套主题。

## 改进

- 专注记录页面加载速度提升，数据较多时也不再卡顿。
- 休息倒计时支持在通知栏显示剩余时间。

## 修复

- 修复退出应用后白噪音仍在后台播放的问题。
- 修复部分 Android 机型上计时器被系统清理的问题。`,
        assets: [
          { platform: 'windows', arch: 'x64', label: 'Windows 安装包（64 位）', file: 'TideFocus-0.9.4-win-x64.exe', downloads: 40 },
          { platform: 'android', arch: 'arm64', label: 'Android 安装包（通用）', file: 'TideFocus-0.9.4-android.apk', downloads: 35 },
        ],
      },
    ],
  },
];

/* ------------------------------------------------------------------ */
/* Deterministic download-event distribution                           */
/* ------------------------------------------------------------------ */

const EVENT_DAYS = 21;

/**
 * Split `total` downloads across the last 21 UTC days (oldest → newest) with
 * more weight on recent days, so both `last7Days` and `byDay` look alive.
 */
function distributeAcrossDays(total: number, now: Date): Array<{ day: string; count: number }> {
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const startMs = todayStart - (EVENT_DAYS - 1) * DAY_MS;
  const weights: number[] = [];
  for (let i = 0; i < EVENT_DAYS; i += 1) {
    const daysAgo = EVENT_DAYS - 1 - i;
    weights.push(daysAgo <= 6 ? 3 : daysAgo <= 13 ? 2 : 1);
  }
  const sumW = weights.reduce((a, b) => a + b, 0);
  const raw = weights.map((w) => (total * w) / sumW);
  const counts = raw.map((v) => Math.floor(v));
  let remainder = total - counts.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, frac: v - Math.floor(v) })).sort((a, b) => b.frac - a.frac || b.i - a.i);
  for (let k = 0; k < remainder; k += 1) {
    const target = order[k % EVENT_DAYS]!.i;
    counts[target] = (counts[target] ?? 0) + 1;
  }
  return counts.map((count, i) => ({ day: new Date(startMs + i * DAY_MS).toISOString().slice(0, 10), count }));
}

/** Today UTC minus `daysAgo` days, as YYYY-MM-DD. */
function dateDaysAgo(now: Date, daysAgo: number): string {
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return new Date(todayStart - daysAgo * DAY_MS).toISOString().slice(0, 10);
}

export interface SeedResult {
  seeded: boolean;
  apps: number;
  releases: number;
  assets: number;
  events: number;
}

/**
 * Insert the fictional demo catalog when SEED_DEMO=1 and the database has zero
 * apps and zero releases. Returns counts (seeded=false when skipped).
 */
export function seedDemoCatalog(db: DatabaseSync, config: Config, log: (line: string) => void = console.log): SeedResult {
  if (!config.seedDemo) return { seeded: false, apps: 0, releases: 0, assets: 0, events: 0 };

  const appCount = Number((db.prepare('SELECT COUNT(*) AS c FROM apps').get() as unknown as { c: number } | undefined)?.c ?? 0);
  const releaseCount = Number((db.prepare('SELECT COUNT(*) AS c FROM releases').get() as unknown as { c: number } | undefined)?.c ?? 0);
  if (appCount > 0 || releaseCount > 0) return { seeded: false, apps: 0, releases: 0, assets: 0, events: 0 };

  const now = new Date();
  const nowMs = now.getTime();
  let releaseTotal = 0;
  let assetTotal = 0;
  let eventTotal = 0;

  withTransaction(db, () => {
    const insertApp = db.prepare(
      `INSERT INTO apps (id, slug, name, tagline, description, category, tags, icon, developer, website, license, highlights, screenshots, status, featured, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, '[]', 'published', ?, ?, ?)`,
    );
    const insertRelease = db.prepare(
      `INSERT INTO releases (id, app_id, version, channel, title, notes, released_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertAsset = db.prepare(
      `INSERT INTO assets (id, release_id, platform, arch, label, source_type, upload_id, file_name, url, size, sha256, downloads, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, 'external', NULL, NULL, ?, NULL, NULL, ?, ?, ?)`,
    );
    const insertEvent = db.prepare('INSERT INTO download_events (asset_id, created_at, day) VALUES (?, ?, ?)');

    let globalAssetSeq = 0;

    for (const app of DEMO_APPS) {
      const appId = randomUUID();
      const createdAt = new Date(nowMs - app.createdDaysAgo * DAY_MS).toISOString();
      const updatedAt = new Date(nowMs - app.updatedDaysAgo * DAY_MS - 30 * 60_000).toISOString();
      insertApp.run(
        appId,
        app.slug,
        app.name,
        app.tagline,
        app.description,
        app.category,
        JSON.stringify(app.tags),
        app.developer,
        `${DEMO_BASE}/${app.slug}`,
        app.license,
        JSON.stringify(app.highlights),
        app.featured ? 1 : 0,
        createdAt,
        updatedAt,
      );

      app.releases.forEach((release, releaseIndex) => {
        const releaseId = randomUUID();
        const releasedAt = dateDaysAgo(now, release.daysAgo);
        // Distinct createdAt per release, always in the past and older than the app's updatedAt.
        const releaseCreatedAt = new Date(nowMs - release.daysAgo * DAY_MS - (releaseIndex + 1) * 3600_000).toISOString();
        insertRelease.run(releaseId, appId, release.version, release.channel, release.title, release.notes, releasedAt, releaseCreatedAt, releaseCreatedAt);
        releaseTotal += 1;

        release.assets.forEach((asset, assetIndex) => {
          const assetId = randomUUID();
          const assetCreatedAt = new Date(Date.parse(releaseCreatedAt) + (assetIndex + 1) * 60_000).toISOString();
          const url = `${DEMO_BASE}/${app.slug}/${release.version}/${asset.file}`;
          insertAsset.run(
            assetId,
            releaseId,
            asset.platform,
            asset.arch,
            asset.label,
            url,
            asset.downloads,
            assetIndex,
            assetCreatedAt,
          );
          assetTotal += 1;
          globalAssetSeq += 1;

          // Generate download_events matching the asset's seeded `downloads` counter.
          let eventSeq = 0;
          for (const bucket of distributeAcrossDays(asset.downloads, now)) {
            const dayStartMs = Date.parse(`${bucket.day}T00:00:00.000Z`);
            for (let k = 0; k < bucket.count; k += 1) {
              // Deterministic pseudo-random time of day, clamped into the past for today's bucket.
              const span = 86_400;
              const offsetSeconds = (globalAssetSeq * 7919 + k * 2971 + eventSeq * 104729) % span;
              let timestamp = dayStartMs + offsetSeconds * 1000;
              if (timestamp > nowMs) {
                timestamp = Math.max(dayStartMs, nowMs - ((eventSeq % 300) + 1) * 1000);
              }
              const iso = new Date(timestamp).toISOString();
              insertEvent.run(assetId, iso, iso.slice(0, 10));
              eventTotal += 1;
              eventSeq += 1;
            }
          }
        });
      });
    }
  });

  log(
    `[softdock] seeded demo catalog: ${DEMO_APPS.length} apps, ${releaseTotal} releases, ${assetTotal} assets, ${eventTotal} download events${
      config.isProduction ? ' (SEED_DEMO=1 was set explicitly in production)' : ''
    }`,
  );
  return { seeded: true, apps: DEMO_APPS.length, releases: releaseTotal, assets: assetTotal, events: eventTotal };
}

/** Slugs of the demo apps (for docs/tests). */
export const DEMO_APP_SLUGS: readonly string[] = DEMO_APPS.map((app) => app.slug);
