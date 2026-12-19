import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Circle,
  Download,
  HardDrive,
  Layers,
  ListChecks,
  Package,
  PackageCheck,
  PlusCircle,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSite } from '../../context/SiteContext';
import { adminApi } from '../../lib/api';
import type { AdminStats } from '../../lib/types';
import { formatBytes, formatCount, formatRelative, getErrorMessage, shortVersion } from '../../lib/format';
import { useDocumentMeta } from '../../lib/hooks';
import { AppIcon } from '../../components/ui/AppIcon';

function dashboardGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 6) return '夜深了';
  if (hour < 12) return '上午好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function DashboardSkeleton() {
  return (
    <div className="dashboard-skeleton" aria-label="正在加载工作台数据" role="status">
      <div className="admin-stats">
        {Array.from({ length: 4 }).map((_, index) => (
          <div key={index} className="admin-card admin-card--pad">
            <span className="skeleton skeleton--line skeleton--short" />
            <span className="skeleton skeleton--title-lg" />
            <span className="skeleton skeleton--line skeleton--short" />
          </div>
        ))}
      </div>
      <div className="dash-grid">
        <div className="admin-card admin-card--pad">
          <span className="skeleton skeleton--title" />
          <span className="skeleton skeleton--chart" />
        </div>
        <div className="admin-card admin-card--pad">
          <span className="skeleton skeleton--title" />
          <span className="skeleton skeleton--line" />
          <span className="skeleton skeleton--line" />
          <span className="skeleton skeleton--line skeleton--short" />
        </div>
      </div>
      <div className="admin-card admin-card--pad">
        <span className="skeleton skeleton--title" />
        <span className="skeleton skeleton--block skeleton--block-sm" />
      </div>
    </div>
  );
}

function dayLabel(date: string): string {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  if (!parts) return date;
  return `${Number(parts[2])}/${Number(parts[3])}`;
}

export function DashboardPage() {
  const { user } = useAuth();
  const { settings } = useSite();
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useDocumentMeta(`概览 · ${settings.siteName} Studio`);

  useEffect(() => {
    const controller = new AbortController();
    setError(null);
    adminApi
      .stats(controller.signal)
      .then((data) => setStats(data))
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setError(getErrorMessage(err));
      });
    return () => controller.abort();
  }, [reloadKey]);

  const steps = stats
    ? [
        {
          id: 'site',
          title: '站点基础信息已就绪',
          desc: '站点名称、首页文案与页脚都可以在「站点设置」中随时调整。',
          done: true,
          to: '/admin/settings',
          actionLabel: '站点设置',
        },
        {
          id: 'app',
          title: '发布第一款软件',
          desc: '填写软件介绍、上传图标，选择发布状态即可上架到软件目录。',
          done: stats.apps.total > 0,
          to: '/admin/apps/new',
          actionLabel: '发布新软件',
        },
        {
          id: 'release',
          title: '上传安装包并发布版本',
          desc: '至少添加一个下载版本，访客才能在你的下载页获取安装包。',
          done: stats.releases > 0,
          to: stats.apps.total > 0 ? '/admin/apps' : '/admin/apps/new',
          actionLabel: stats.apps.total > 0 ? '管理软件版本' : '先发布软件',
        },
      ]
    : [];
  const doneSteps = steps.filter((step) => step.done).length;
  const allDone = steps.length > 0 && doneSteps === steps.length;
  const chartData = stats?.downloads.byDay || [];
  const chartMax = Math.max(1, ...chartData.map((day) => day.count));
  const hasChartData = chartData.some((day) => day.count > 0);

  return (
    <div className="admin-page dashboard-page">
      <header className="admin-page__head">
        <div>
          <span className="eyebrow">OVERVIEW</span>
          <h1 className="admin-page__title">概览</h1>
          <p className="admin-page__desc">
            {dashboardGreeting()}，{user?.username || '发布者'}。这里是你的发布工作台。
          </p>
        </div>
        <div className="admin-page__actions">
          <Link to="/admin/apps/new" className="btn btn--primary">
            <PlusCircle size={17} aria-hidden="true" />
            发布新软件
          </Link>
        </div>
      </header>

      {error ? (
        <div className="state-card state-card--error" role="alert">
          <p className="state-card__title">工作台数据暂时没有加载出来</p>
          <p className="state-card__desc">{error}</p>
          <button type="button" className="btn btn--soft btn--sm" onClick={() => setReloadKey((k) => k + 1)}>
            <RefreshCw size={14} aria-hidden="true" />
            重新加载
          </button>
        </div>
      ) : !stats ? (
        <DashboardSkeleton />
      ) : (
        <>
          <div className="admin-stats">
            <div className="stat-card">
              <div className="stat-card__top">
                <span className="stat-card__label">已发布软件</span>
                <span className="stat-card__icon stat-card__icon--blue" aria-hidden="true">
                  <PackageCheck size={19} />
                </span>
              </div>
              <p className="stat-card__value">{stats.apps.published}</p>
              <p className="stat-card__sub">
                <Package size={13} aria-hidden="true" />
                {stats.apps.drafts > 0 ? `另有 ${stats.apps.drafts} 篇草稿` : '全部软件均已发布'}
              </p>
            </div>

            <div className="stat-card stat-card--accent">
              <div className="stat-card__top">
                <span className="stat-card__label">累计下载</span>
                <span className="stat-card__icon stat-card__icon--on-accent" aria-hidden="true">
                  <Download size={19} />
                </span>
              </div>
              <p className="stat-card__value">{formatCount(stats.downloads.total)}</p>
              <p className="stat-card__sub">
                <Sparkles size={13} aria-hidden="true" />
                近 7 天新增 {formatCount(stats.downloads.last7Days)} 次
              </p>
            </div>

            <div className="stat-card">
              <div className="stat-card__top">
                <span className="stat-card__label">版本总数</span>
                <span className="stat-card__icon stat-card__icon--green" aria-hidden="true">
                  <Layers size={19} />
                </span>
              </div>
              <p className="stat-card__value">{stats.releases}</p>
              <p className="stat-card__sub">
                <Layers size={13} aria-hidden="true" />
                正式版与测试版统一管理
              </p>
            </div>

            <div className="stat-card">
              <div className="stat-card__top">
                <span className="stat-card__label">存储占用</span>
                <span className="stat-card__icon stat-card__icon--amber" aria-hidden="true">
                  <HardDrive size={19} />
                </span>
              </div>
              <p className="stat-card__value">{formatBytes(stats.storage.bytes)}</p>
              <p className="stat-card__sub">
                <HardDrive size={13} aria-hidden="true" />
                {stats.storage.uploads} 个上传文件
              </p>
            </div>
          </div>

          <div className="dash-grid">
            <section className="admin-card chart-card" aria-labelledby="chart-title">
              <div className="admin-card__head">
                <div>
                  <h2 id="chart-title" className="admin-card__title">
                    近 7 天下载趋势
                  </h2>
                  <p className="admin-card__sub">按天统计安装包下载次数（UTC）</p>
                </div>
                <div className="chart-card__total">
                  <span className="chart-card__total-value">{formatCount(stats.downloads.last7Days)}</span>
                  <span className="chart-card__total-label">近 7 天下载</span>
                </div>
              </div>

              {hasChartData ? (
                <div className="chart" role="img" aria-label="近 7 天下载次数柱状图">
                  {chartData.map((day) => {
                    const height = Math.max(5, Math.round((day.count / chartMax) * 100));
                    return (
                      <div key={day.date} className="chart__col">
                        <span className="chart__value">{day.count > 0 ? day.count : ''}</span>
                        <div className="chart__track">
                          <div
                            className={`chart__bar${day.count === 0 ? ' chart__bar--zero' : ''}`}
                            style={{ height: `${height}%` }}
                            title={`${day.date}：${day.count} 次下载`}
                          />
                        </div>
                        <span className="chart__label">{dayLabel(day.date)}</span>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="chart-empty">
                  <span className="chart-empty__icon" aria-hidden="true">
                    <Download size={22} />
                  </span>
                  <p>还没有下载记录</p>
                  <span>发布软件后，每一次下载都会在这里留下痕迹。</span>
                </div>
              )}
            </section>

            <section className="admin-card checklist-card" aria-labelledby="checklist-title">
              <div className="admin-card__head">
                <div>
                  <h2 id="checklist-title" className="admin-card__title">
                    发布清单
                  </h2>
                  <p className="admin-card__sub">
                    {allDone ? '一切就绪，站点正在等待访客。' : `已完成 ${doneSteps} / ${steps.length} 步`}
                  </p>
                </div>
                <span className={`checklist-card__badge${allDone ? ' is-done' : ''}`}>
                  {allDone ? <Sparkles size={13} aria-hidden="true" /> : <ListChecks size={13} aria-hidden="true" />}
                  {Math.round((doneSteps / Math.max(1, steps.length)) * 100)}%
                </span>
              </div>

              <div className="checklist-progress" aria-hidden="true">
                <span style={{ width: `${(doneSteps / Math.max(1, steps.length)) * 100}%` }} />
              </div>

              <ol className="checklist">
                {steps.map((step, index) => (
                  <li key={step.id} className={`checklist__item${step.done ? ' is-done' : ''}`}>
                    <span className="checklist__marker" aria-hidden="true">
                      {step.done ? <Check size={13} strokeWidth={3} /> : <Circle size={13} />}
                    </span>
                    <div className="checklist__body">
                      <div className="checklist__title-row">
                        <span className="checklist__index">{String(index + 1).padStart(2, '0')}</span>
                        <h3>{step.title}</h3>
                      </div>
                      <p>{step.desc}</p>
                      {!step.done ? (
                        <Link to={step.to} className="checklist__action">
                          {step.actionLabel}
                          <ArrowRight size={13} aria-hidden="true" />
                        </Link>
                      ) : null}
                    </div>
                  </li>
                ))}
              </ol>
            </section>
          </div>

          <section className="admin-card recent-card" aria-labelledby="recent-title">
            <div className="admin-card__head">
              <div>
                <h2 id="recent-title" className="admin-card__title">
                  最近编辑的软件
                </h2>
                <p className="admin-card__sub">快速回到你最近处理过的发布项</p>
              </div>
              <Link to="/admin/apps" className="admin-card__link">
                全部软件
                <ArrowRight size={14} aria-hidden="true" />
              </Link>
            </div>

            {stats.recentApps.length === 0 ? (
              <div className="empty-panel">
                <span className="empty-panel__icon" aria-hidden="true">
                  <Package size={24} />
                </span>
                <h3>还没有发布任何软件</h3>
                <p>从第一款软件开始吧。填写基本信息并上传安装包，专属下载页会自动生成。</p>
                <Link to="/admin/apps/new" className="btn btn--primary">
                  <PlusCircle size={16} aria-hidden="true" />
                  发布第一款软件
                </Link>
              </div>
            ) : (
              <div className="table-scroll">
                <table className="admin-table">
                  <thead>
                    <tr>
                      <th>软件</th>
                      <th>状态</th>
                      <th>最新版本</th>
                      <th>下载</th>
                      <th>最近更新</th>
                      <th aria-label="操作" />
                    </tr>
                  </thead>
                  <tbody>
                    {stats.recentApps.map((app) => (
                      <tr key={app.id}>
                        <td>
                          <div className="table-app">
                            <AppIcon name={app.name} icon={app.icon} size={40} />
                            <div className="table-app__text">
                              <Link to={`/admin/apps/${app.id}/edit`} className="table-app__name">
                                {app.name}
                              </Link>
                              <span className="table-app__sub">{app.category}</span>
                            </div>
                          </div>
                        </td>
                        <td>
                          <span className={`status-pill status-pill--${app.status}`}>
                            <span className="status-pill__dot" />
                            {app.status === 'published' ? '已发布' : '草稿'}
                          </span>
                        </td>
                        <td className="table-mono">
                          {app.latestRelease ? shortVersion(app.latestRelease.version) : '—'}
                        </td>
                        <td>{formatCount(app.downloads)}</td>
                        <td className="table-muted">{formatRelative(app.updatedAt)}</td>
                        <td className="table-actions-cell">
                          <Link
                            to={`/admin/apps/${app.id}/releases`}
                            className="icon-btn icon-btn--sm"
                            title="版本与安装包"
                            aria-label={`管理 ${app.name} 的版本`}
                          >
                            <Layers size={16} />
                          </Link>
                          <Link
                            to={`/admin/apps/${app.id}/edit`}
                            className="icon-btn icon-btn--sm"
                            title="编辑软件"
                            aria-label={`编辑 ${app.name}`}
                          >
                            <ArrowUpRight size={16} />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
}
