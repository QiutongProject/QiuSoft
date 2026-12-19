/**
 * Dynamic XML sitemap for search engines.
 *
 * Generated from the database on every request, so publishing/unpublishing or
 * deleting an app (or changing its releases, which bumps `apps.updated_at`)
 * is reflected immediately. Only public pages and published apps are listed;
 * drafts and /admin or /api URLs are never included.
 */
import type { DatabaseSync } from 'node:sqlite';
import type { Config } from './config.js';

export const SITEMAP_CONTENT_TYPE = 'application/xml; charset=utf-8';

export interface SitemapAppRow {
  slug: string;
  updated_at: string;
}

/** Escape text for XML element content / attributes. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Normalize a stored timestamp to W3C datetime (UTC ISO-8601); null when invalid. */
function isoLastmod(value: string | null | undefined): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

interface UrlEntry {
  loc: string;
  lastmod?: string | null;
  changefreq?: 'daily' | 'weekly' | 'monthly';
  priority?: string;
}

function renderUrl(entry: UrlEntry): string {
  const lines = ['  <url>', `    <loc>${escapeXml(entry.loc)}</loc>`];
  if (entry.lastmod) lines.push(`    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`);
  if (entry.changefreq) lines.push(`    <changefreq>${entry.changefreq}</changefreq>`);
  if (entry.priority) lines.push(`    <priority>${entry.priority}</priority>`);
  lines.push('  </url>');
  return lines.join('\n');
}

/**
 * Build the sitemap XML. `origin` is PUBLIC_ORIGIN when configured, otherwise
 * the request's own scheme+host (useful for local development/tests).
 */
export function buildSitemapXml(db: DatabaseSync, config: Config, requestOrigin: string): string {
  const origin = (config.publicOrigin ?? requestOrigin).replace(/\/+$/, '');

  const apps = db
    .prepare("SELECT slug, updated_at FROM apps WHERE status = 'published' ORDER BY updated_at DESC, slug ASC")
    .all() as unknown as SitemapAppRow[];
  const latest = apps.length > 0 ? isoLastmod(apps[0].updated_at) : null;

  const entries: UrlEntry[] = [
    { loc: `${origin}/`, lastmod: latest, changefreq: 'daily', priority: '1.0' },
    { loc: `${origin}/apps`, lastmod: latest, changefreq: 'daily', priority: '0.9' },
    { loc: `${origin}/updates`, lastmod: latest, changefreq: 'weekly', priority: '0.7' },
    ...apps.map((app) => ({
      loc: `${origin}/apps/${encodeURIComponent(app.slug)}`,
      lastmod: isoLastmod(app.updated_at),
      changefreq: 'weekly' as const,
      priority: '0.8',
    })),
  ];

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...entries.map(renderUrl),
    '</urlset>',
    '',
  ].join('\n');
}
