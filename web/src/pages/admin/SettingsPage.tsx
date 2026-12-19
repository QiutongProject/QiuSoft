import { useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Info,
  Loader2,
  LockKeyhole,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useSite } from '../../context/SiteContext';
import { useToast } from '../../context/ToastContext';
import { adminApi } from '../../lib/api';
import type { SiteSettings } from '../../lib/types';
import { getErrorMessage } from '../../lib/format';
import { useDocumentMeta } from '../../lib/hooks';

function PreviewHero({ settings }: { settings: SiteSettings }) {
  const raw = (settings.heroTitle || '').trim() || '好软件，值得被认真下载。';
  const parts = raw
    .split(/[，,]/)
    .map((part) => part.trim())
    .filter(Boolean);
  const firstLine = parts.length > 1 ? `${parts.slice(0, -1).join('，')}，` : '';
  const last = parts[parts.length - 1] || raw;
  return (
    <div className="settings-preview">
      <div className="settings-preview__grid" aria-hidden="true" />
      <div className="settings-preview__top">
        <span className="settings-preview__brand">
          <span className="settings-preview__logo" aria-hidden="true">
            <Sparkles size={13} />
          </span>
          {settings.siteName || 'QiuSoft'}
        </span>
        {settings.announcement ? (
          <span className="settings-preview__announce">{settings.announcement}</span>
        ) : null}
      </div>
      {settings.heroBadge ? (
        <span className="settings-preview__badge">
          <span className="settings-preview__dot" />
          {settings.heroBadge}
        </span>
      ) : null}
      <p className="settings-preview__title">
        {firstLine ? (
          <>
            {firstLine}
            <br />
          </>
        ) : null}
        <span className="settings-preview__marker">{last}</span>
      </p>
      {settings.heroSubtitle ? <p className="settings-preview__sub">{settings.heroSubtitle}</p> : null}
      <div className="settings-preview__search" aria-hidden="true">
        <span>搜索软件、分类或标签…</span>
        <em>搜索</em>
      </div>
      <p className="settings-preview__tip">
        <Info size={12} aria-hidden="true" />
        保存后，首页、导航与页脚会立即使用新的文案。
      </p>
    </div>
  );
}

export function SettingsPage() {
  const { settings: siteSettings, refresh: refreshSite } = useSite();
  const { toast } = useToast();

  const [form, setForm] = useState<SiteSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwError, setPwError] = useState<string | null>(null);
  const [pwSaving, setPwSaving] = useState(false);

  useDocumentMeta(`站点设置 · ${siteSettings.siteName} Studio`);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    adminApi
      .getSettings(controller.signal)
      .then((data) => setForm(data.settings))
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setLoadError(getErrorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [reloadKey]);

  const update = <K extends keyof SiteSettings>(key: K, value: SiteSettings[K]) => {
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    if (!form || saving) return;
    if (!form.siteName.trim()) {
      setFormError('站点名称不能为空。');
      return;
    }
    if (form.contactEmail.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.contactEmail.trim())) {
      setFormError('联系邮箱格式不正确，请检查或留空。');
      return;
    }
    if (form.contactQq.trim() && !/^[1-9][0-9]{4,11}$/.test(form.contactQq.trim())) {
      setFormError('QQ 号格式不正确，应为 5–12 位数字且不能以 0 开头。');
      return;
    }
    if (
      form.contactGithub.trim() &&
      !/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(form.contactGithub.trim())
    ) {
      setFormError('GitHub 用户名格式不正确，仅支持字母、数字和连字符，且不能以连字符开头或结尾。');
      return;
    }
    if (form.contactDouyin.trim() && !/^[A-Za-z0-9_.-]{1,40}$/.test(form.contactDouyin.trim())) {
      setFormError('抖音号格式不正确，仅支持字母、数字、下划线、点号和连字符。');
      return;
    }
    if (
      form.contactDouyinUrl.trim() &&
      !/^https:\/\/(?:(?:www|v)\.)?douyin\.com\/\S+$|^https:\/\/www\.iesdouyin\.com\/\S+$/i.test(
        form.contactDouyinUrl.trim(),
      )
    ) {
      setFormError('抖音主页链接格式不正确，需为 douyin.com 或 iesdouyin.com 的 https 链接。');
      return;
    }
    setSaving(true);
    setFormError(null);
    try {
      const data = await adminApi.updateSettings(form);
      setForm(data.settings);
      await refreshSite();
      toast('success', '站点设置已保存', '首页文案与页脚信息已经更新。');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      const message = getErrorMessage(err);
      setFormError(message);
      toast('error', '保存失败', message);
    } finally {
      setSaving(false);
    }
  };

  const onChangePassword = async (event: FormEvent) => {
    event.preventDefault();
    if (pwSaving) return;
    setPwError(null);
    if (!currentPassword || !newPassword || !confirmPassword) {
      setPwError('请完整填写当前密码、新密码与确认密码。');
      return;
    }
    if (newPassword.length < 8) {
      setPwError('新密码至少需要 8 个字符。');
      return;
    }
    if (newPassword.length > 128) {
      setPwError('新密码不能超过 128 个字符。');
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwError('两次输入的新密码不一致。');
      return;
    }
    if (newPassword === currentPassword) {
      setPwError('新密码不能与当前密码相同。');
      return;
    }
    setPwSaving(true);
    try {
      await adminApi.changePassword(currentPassword, newPassword);
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
      toast('success', '登录密码已更新', '其他设备上的登录会话已失效。');
    } catch (err) {
      setPwError(getErrorMessage(err));
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <div className="admin-page settings-page">
      <header className="admin-page__head">
        <div>
          <span className="eyebrow">SITE SETTINGS</span>
          <h1 className="admin-page__title">站点设置</h1>
          <p className="admin-page__desc">自定义站点名称、首页文案与页脚信息，并管理发布者账号的登录密码。</p>
        </div>
        <div className="admin-page__actions">
          <button type="submit" form="settings-form" className="btn btn--primary" disabled={!form || saving || loading}>
            {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
            {saving ? '正在保存…' : '保存设置'}
          </button>
        </div>
      </header>

      {formError ? (
        <div className="form-alert form-alert--error" role="alert">
          <AlertCircle size={16} aria-hidden="true" />
          <span>{formError}</span>
        </div>
      ) : null}

      {loading ? (
        <div className="settings-layout" aria-label="正在加载站点设置" role="status">
          <div className="settings-main">
            <div className="admin-card admin-card--pad">
              <span className="skeleton skeleton--title" />
              <span className="skeleton skeleton--block skeleton--block-sm" />
              <span className="skeleton skeleton--block skeleton--block-sm" />
            </div>
            <div className="admin-card admin-card--pad">
              <span className="skeleton skeleton--title" />
              <span className="skeleton skeleton--block skeleton--block-sm" />
            </div>
          </div>
          <div className="settings-side">
            <div className="admin-card admin-card--pad">
              <span className="skeleton skeleton--title" />
              <span className="skeleton skeleton--block" />
            </div>
          </div>
        </div>
      ) : loadError || !form ? (
        <div className="state-card state-card--error" role="alert">
          <p className="state-card__title">站点设置暂时没有加载出来</p>
          <p className="state-card__desc">{loadError || '请稍后重试。'}</p>
          <button type="button" className="btn btn--soft btn--sm" onClick={() => setReloadKey((k) => k + 1)}>
            <RefreshCw size={14} aria-hidden="true" />
            重新加载
          </button>
        </div>
      ) : (
        <div className="settings-layout">
          <form id="settings-form" className="settings-main" onSubmit={onSave} noValidate>
            <section className="admin-card admin-card--pad">
              <div className="admin-card__head admin-card__head--stack">
                <div>
                  <h2 className="admin-card__title">站点信息</h2>
                  <p className="admin-card__sub">用于浏览器标题、页脚与联系入口。</p>
                </div>
              </div>

              <div className="form-grid form-grid--2">
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">
                      站点名称 <em className="req">*</em>
                    </span>
                    <span className="field__count">{form.siteName.length}/40</span>
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={form.siteName}
                    onChange={(event) => update('siteName', event.target.value)}
                    placeholder="例如：QiuSoft"
                    maxLength={40}
                    required
                  />
                </label>
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">站点标语</span>
                    <span className="field__count">{form.tagline.length}/80</span>
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={form.tagline}
                    onChange={(event) => update('tagline', event.target.value)}
                    placeholder="显示在浏览器标题与页脚"
                    maxLength={80}
                  />
                </label>
              </div>

              <label className="field">
                <span className="field__label-row">
                  <span className="field__label">站点描述</span>
                  <span className="field__count">{form.description.length}/300</span>
                </span>
                <textarea
                  className="input textarea"
                  rows={3}
                  value={form.description}
                  onChange={(event) => update('description', event.target.value)}
                  placeholder="用于搜索引擎摘要与分享卡片"
                  maxLength={300}
                />
                <span className="field__hint">会作为首页的 meta description，建议 80–150 字。</span>
              </label>

              <div className="form-grid form-grid--2">
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">联系邮箱</span>
                    <span className="field__count">{form.contactEmail.length}/120</span>
                  </span>
                  <input
                    type="email"
                    className="input"
                    value={form.contactEmail}
                    onChange={(event) => update('contactEmail', event.target.value)}
                    placeholder="hello@example.com（可选）"
                    maxLength={120}
                    spellCheck={false}
                  />
                  <span className="field__hint">留空时，页脚与下载页不会显示邮箱联系入口。</span>
                </label>
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">QQ 号</span>
                    <span className="field__count">{form.contactQq.length}/12</span>
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={form.contactQq}
                    onChange={(event) => update('contactQq', event.target.value)}
                    placeholder="例如：123456789（可选）"
                    maxLength={12}
                    inputMode="numeric"
                    spellCheck={false}
                    autoComplete="off"
                  />
                  <span className="field__hint">
                    显示为「QQ：QQ号」；点击通过 QQ 官方协议直达 QQ 资料卡（需已安装并登录 QQ）。
                  </span>
                </label>
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">站长 GitHub</span>
                    <span className="field__count">{form.contactGithub.length}/39</span>
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={form.contactGithub}
                    onChange={(event) => update('contactGithub', event.target.value)}
                    placeholder="yourname（可选）"
                    maxLength={39}
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                  />
                  <span className="field__hint">
                    填写 GitHub 用户名（不含 @ 或链接），会以「站长GitHub：用户名」显示在页脚「联系」栏并链接到主页。
                  </span>
                </label>
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">抖音号</span>
                    <span className="field__count">{form.contactDouyin.length}/40</span>
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={form.contactDouyin}
                    onChange={(event) => update('contactDouyin', event.target.value)}
                    placeholder="例如：123456789（可选）"
                    maxLength={40}
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                  />
                  <span className="field__hint">
                    显示为「抖音：抖音号」。未填写下方主页链接时，点击会打开抖音搜索；填写主页链接后点击直达主页。
                  </span>
                </label>
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">抖音主页链接</span>
                    <span className="field__count">{form.contactDouyinUrl.length}/300</span>
                  </span>
                  <input
                    type="url"
                    className="input"
                    value={form.contactDouyinUrl}
                    onChange={(event) => update('contactDouyinUrl', event.target.value)}
                    placeholder="https://www.douyin.com/user/...（可选）"
                    maxLength={300}
                    spellCheck={false}
                    autoCapitalize="none"
                    autoCorrect="off"
                  />
                  <span className="field__hint">
                    填写后点击页脚「抖音」直接打开你的抖音主页；支持 douyin.com / v.douyin.com / iesdouyin.com 的 https
                    链接。留空时按抖音号打开搜索。
                  </span>
                </label>
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">备案号</span>
                    <span className="field__count">{form.icp.length}/80</span>
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={form.icp}
                    onChange={(event) => update('icp', event.target.value)}
                    placeholder="例如：京ICP备00000000号（可选）"
                    maxLength={80}
                  />
                  <span className="field__hint">填写后会显示在页脚底部，并链接到备案查询网站。</span>
                </label>
              </div>

              <label className="field">
                <span className="field__label-row">
                  <span className="field__label">页脚寄语</span>
                  <span className="field__count">{form.footerNote.length}/200</span>
                </span>
                <input
                  type="text"
                  className="input"
                  value={form.footerNote}
                  onChange={(event) => update('footerNote', event.target.value)}
                  placeholder="一句话表达站点的态度"
                  maxLength={200}
                />
              </label>
            </section>

            <section className="admin-card admin-card--pad">
              <div className="admin-card__head admin-card__head--stack">
                <div>
                  <h2 className="admin-card__title">首页文案</h2>
                  <p className="admin-card__sub">控制首页首屏的标题、副标题与公告内容。</p>
                </div>
              </div>

              <label className="field">
                <span className="field__label-row">
                  <span className="field__label">顶部公告</span>
                  <span className="field__count">{form.announcement.length}/240</span>
                </span>
                <textarea
                  className="input textarea"
                  rows={2}
                  value={form.announcement}
                  onChange={(event) => update('announcement', event.target.value)}
                  placeholder="例如：新版本现已上线，欢迎下载体验。留空则不显示公告条。"
                  maxLength={240}
                />
                <span className="field__hint">显示在网站最顶部，适合发布重要通知；留空即隐藏。</span>
              </label>

              <label className="field">
                <span className="field__label-row">
                  <span className="field__label">首屏徽标文案</span>
                  <span className="field__count">{form.heroBadge.length}/60</span>
                </span>
                <input
                  type="text"
                  className="input"
                  value={form.heroBadge}
                  onChange={(event) => update('heroBadge', event.target.value)}
                  placeholder="例如：独立软件 · 精心挑选 · 安全下载"
                  maxLength={60}
                />
              </label>

              <label className="field">
                <span className="field__label-row">
                  <span className="field__label">首屏主标题</span>
                  <span className="field__count">{form.heroTitle.length}/80</span>
                </span>
                <input
                  type="text"
                  className="input"
                  value={form.heroTitle}
                  onChange={(event) => update('heroTitle', event.target.value)}
                  placeholder="例如：好软件，值得被认真下载。"
                  maxLength={80}
                />
                <span className="field__hint">用逗号分隔会分成两行，后半句会自动加上荧光笔高亮效果。</span>
              </label>

              <label className="field">
                <span className="field__label-row">
                  <span className="field__label">首屏副标题</span>
                  <span className="field__count">{form.heroSubtitle.length}/240</span>
                </span>
                <textarea
                  className="input textarea"
                  rows={3}
                  value={form.heroSubtitle}
                  onChange={(event) => update('heroSubtitle', event.target.value)}
                  placeholder="用一两句话介绍这个站点收录的软件"
                  maxLength={240}
                />
              </label>

              <div className="settings-actions">
                <button type="submit" className="btn btn--primary" disabled={saving}>
                  {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                  {saving ? '正在保存…' : '保存设置'}
                </button>
                <span className="settings-actions__hint">保存后立即生效，无需重启服务。</span>
              </div>
            </section>
          </form>

          <aside className="settings-side">
            <section className="admin-card admin-card--pad">
              <div className="admin-card__head admin-card__head--stack">
                <div>
                  <h2 className="admin-card__title">实时预览</h2>
                  <p className="admin-card__sub">首页首屏文案的大致效果，实际排版会随屏幕宽度自适应。</p>
                </div>
              </div>
              <PreviewHero settings={form} />
            </section>

            <form className="admin-card admin-card--pad" onSubmit={onChangePassword} noValidate>
              <div className="admin-card__head admin-card__head--stack">
                <div>
                  <h2 className="admin-card__title">账号安全</h2>
                  <p className="admin-card__sub">定期更新登录密码，保护发布者后台。</p>
                </div>
              </div>

              {pwError ? (
                <div className="form-alert form-alert--error" role="alert">
                  <AlertCircle size={15} aria-hidden="true" />
                  <span>{pwError}</span>
                </div>
              ) : null}

              <label className="field">
                <span className="field__label">当前密码</span>
                <input
                  type="password"
                  className="input"
                  value={currentPassword}
                  onChange={(event) => setCurrentPassword(event.target.value)}
                  placeholder="输入当前登录密码"
                  autoComplete="current-password"
                  disabled={pwSaving}
                />
              </label>
              <div className="form-grid form-grid--2">
                <label className="field">
                  <span className="field__label">新密码</span>
                  <input
                    type="password"
                    className="input"
                    value={newPassword}
                    onChange={(event) => setNewPassword(event.target.value)}
                    placeholder="至少 8 个字符"
                    autoComplete="new-password"
                    disabled={pwSaving}
                  />
                </label>
                <label className="field">
                  <span className="field__label">确认新密码</span>
                  <input
                    type="password"
                    className="input"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    placeholder="再次输入新密码"
                    autoComplete="new-password"
                    disabled={pwSaving}
                  />
                </label>
              </div>

              <div className="pw-note">
                <ShieldCheck size={15} aria-hidden="true" />
                <span>修改密码后，其他设备上的登录会话会自动失效，当前浏览器保持登录。</span>
              </div>

              <button type="submit" className="btn btn--soft btn--block" disabled={pwSaving}>
                {pwSaving ? <Loader2 size={15} className="spin" aria-hidden="true" /> : <LockKeyhole size={15} aria-hidden="true" />}
                {pwSaving ? '正在更新密码…' : '更新登录密码'}
              </button>
            </form>
          </aside>
        </div>
      )}
    </div>
  );
}
