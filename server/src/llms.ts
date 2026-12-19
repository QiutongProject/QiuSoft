/**
 * Dynamic /llms.txt (https://llmstxt.org/) — a Markdown summary of the site
 * for large language models and AI agents. Generated from the database on
 * every request, so published apps appear automatically. Only published apps
 * are listed; drafts, /admin and /api are never included.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Config } from './config.js';
import { getSettings } from './repo.js';

export const LLMS_CONTENT_TYPE = 'text/plain; charset=utf-8';

interface LlmsAppRow {
  slug: string;
  name: string;
  tagline: string;
  category: string;
}

/** Collapse whitespace so a title/tagline can never break the Markdown list. */
function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

/** Escape characters that would break Markdown link text. */
function linkText(value: string): string {
  return oneLine(value).replace(/([\[\]\\])/g, '\\$1');
}

/** Build the Markdown content using PUBLIC_ORIGIN when configured, else the request origin. */
export function buildLlmsTxt(db: DatabaseSync, config: Config, requestOrigin: string): string {
  const origin = (config.publicOrigin ?? requestOrigin).replace(/\/+$/, '');
  const settings = getSettings(db);
  const apps = db
    .prepare("SELECT slug, name, tagline, category FROM apps WHERE status = 'published' ORDER BY updated_at DESC, slug ASC")
    .all() as unknown as LlmsAppRow[];

  const lines: string[] = [
    `# ${oneLine(settings.siteName) || 'QiuSoft'}`,
    '',
    `> ${oneLine(settings.tagline) || '发现值得安装的好软件'}`,
    '>',
    `> ${oneLine(settings.description) || '一个为独立软件而生的发布与下载站。浏览软件、选择平台、下载最新版本。'}`,
    '',
    '## 主要页面',
    '',
    `- [首页](${origin}/): 站点首页、搜索与精选软件`,
    `- [全部软件](${origin}/apps): 全部已发布软件，可按关键词、分类与平台筛选`,
    `- [更新日志](${origin}/updates): 各软件版本的更新记录`,
    `- [网站地图](${origin}/sitemap.xml): 供搜索引擎抓取的 XML 网站地图`,
    '',
    '## 已发布软件',
    '',
  ];

  if (apps.length === 0) {
    lines.push('暂无已发布软件。', '');
  } else {
    for (const app of apps) {
      const tagline = oneLine(app.tagline);
      const category = oneLine(app.category);
      const suffix = [tagline, category ? `分类：${category}` : ''].filter(Boolean).join('；');
      lines.push(`- [${linkText(app.name)}](${origin}/apps/${encodeURIComponent(app.slug)})${suffix ? `: ${suffix}` : ''}`);
    }
    lines.push('');
  }

  lines.push(
    '## 说明',
    '',
    '- 本站以中文为主；软件页面包含简介、详细介绍、版本记录与下载资源（含安装包大小与 SHA-256 校验值）。',
    '- 仅列出已发布软件；草稿、管理后台与 API 不在此文件中，也不应被抓取。',
    '- 结构化数据以 [网站地图](' + origin + '/sitemap.xml) 为准，最新内容以各页面为准。',
    '',
  );

  return lines.join('\n');
}
