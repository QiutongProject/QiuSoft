import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ExternalLink,
  ImagePlus,
  Info,
  Loader2,
  RefreshCw,
  Save,
  X,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useSite } from '../../context/SiteContext';
import { useToast } from '../../context/ToastContext';
import { adminApi, uploadFile } from '../../lib/api';
import type { AppDetail, AppInput, AppStatus } from '../../lib/types';
import { CATEGORY_SUGGESTIONS } from '../../lib/types';
import { getErrorMessage, slugify, splitLines, splitTags } from '../../lib/format';
import { useDocumentMeta } from '../../lib/hooks';
import { IconUploader } from '../../components/admin/IconUploader';

interface FormState {
  name: string;
  slug: string;
  tagline: string;
  description: string;
  category: string;
  tags: string;
  icon: string;
  developer: string;
  website: string;
  license: string;
  highlights: string;
  screenshots: string[];
  status: AppStatus;
  featured: boolean;
}

const EMPTY_FORM: FormState = {
  name: '',
  slug: '',
  tagline: '',
  description: '',
  category: '',
  tags: '',
  icon: '',
  developer: '',
  website: '',
  license: '',
  highlights: '',
  screenshots: [],
  status: 'draft',
  featured: false,
};

const SLUG_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const IMAGE_URL_PATTERN = /^(https?:\/\/|\/api\/media\/[0-9a-f-]{8,})/i;
const HTTP_URL_PATTERN = /^https?:\/\/\S+$/i;
const ACCEPTED_IMAGES = 'image/png,image/jpeg,image/webp,image/gif,image/avif';

function formFromApp(app: AppDetail): FormState {
  return {
    name: app.name,
    slug: app.slug,
    tagline: app.tagline,
    description: app.description || '',
    category: app.category,
    tags: app.tags.join(', '),
    icon: app.icon || '',
    developer: app.developer || '',
    website: app.website || '',
    license: app.license || '',
    highlights: app.highlights.join('\n'),
    screenshots: app.screenshots || [],
    status: app.status,
    featured: app.featured,
  };
}

function ScreenshotsField({
  value,
  onChange,
  maxImageMb,
}: {
  value: string[];
  onChange: (next: string[]) => void;
  maxImageMb: number;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [urlInput, setUrlInput] = useState('');
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const onPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files || []);
    event.target.value = '';
    if (files.length === 0) return;
    setError(null);
    const room = 6 - value.length;
    if (room <= 0) {
      setError('最多添加 6 张预览图。');
      return;
    }
    const accepted: File[] = [];
    for (const file of files.slice(0, room)) {
      if (!ACCEPTED_IMAGES.split(',').includes(file.type)) {
        setError('仅支持 PNG、JPG、WebP、GIF 或 AVIF 图片。');
        continue;
      }
      if (file.size > maxImageMb * 1024 * 1024) {
        setError(`单张图片不能超过 ${maxImageMb} MB，请压缩后再上传。`);
        continue;
      }
      accepted.push(file);
    }
    if (files.length > room) setError('最多添加 6 张预览图，超出的图片已忽略。');
    if (accepted.length === 0) return;
    setUploading(true);
    const added: string[] = [];
    try {
      for (const file of accepted) {
        setProgress(0);
        const upload = await uploadFile(file, 'image', setProgress);
        if (upload.url) added.push(upload.url);
      }
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      if (added.length > 0) onChange([...value, ...added]);
      setUploading(false);
    }
  };

  const addUrl = () => {
    const url = urlInput.trim();
    if (!url) return;
    if (value.length >= 6) {
      setError('最多添加 6 张预览图。');
      return;
    }
    if (!IMAGE_URL_PATTERN.test(url)) {
      setError('图片链接需要以 http://、https:// 或 /api/media/ 开头。');
      return;
    }
    setError(null);
    onChange([...value, url]);
    setUrlInput('');
  };

  return (
    <div className="shots-field">
      <div className="shots-field__grid">
        {value.map((url, index) => (
          <div key={`${url}-${index}`} className="shot-thumb">
            <img src={url} alt={`预览图 ${index + 1}`} referrerPolicy="no-referrer" />
            <button
              type="button"
              className="shot-thumb__remove"
              onClick={() => onChange(value.filter((_, i) => i !== index))}
              aria-label={`移除第 ${index + 1} 张预览图`}
            >
              <X size={13} />
            </button>
          </div>
        ))}
        {uploading ? (
          <div className="shot-thumb shot-thumb--loading" role="status">
            <Loader2 size={18} className="spin" aria-hidden="true" />
            <span>{progress}%</span>
          </div>
        ) : null}
        {value.length + (uploading ? 1 : 0) < 6 ? (
          <button
            type="button"
            className="shot-add"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
          >
            <ImagePlus size={20} aria-hidden="true" />
            <span>添加预览图</span>
            <em>PNG / JPG / WebP</em>
          </button>
        ) : null}
        <input
          ref={inputRef}
          type="file"
          accept={ACCEPTED_IMAGES}
          multiple
          className="visually-hidden"
          onChange={(event) => void onPick(event)}
          tabIndex={-1}
          aria-hidden="true"
        />
      </div>
      <div className="shots-field__url">
        <input
          type="url"
          className="input input--sm"
          value={urlInput}
          onChange={(event) => setUrlInput(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault();
              addUrl();
            }
          }}
          placeholder="或粘贴图片链接（https://…）后添加"
          aria-label="预览图链接"
          spellCheck={false}
        />
        <button type="button" className="btn btn--ghost btn--sm" onClick={addUrl} disabled={!urlInput.trim()}>
          添加
        </button>
      </div>
      <p className="field__hint">
        最多 6 张，展示在下载页的「界面预览」中。上传单张不超过 {maxImageMb} MB。
      </p>
      {error ? <p className="field__error">{error}</p> : null}
    </div>
  );
}

function EditorSkeleton() {
  return (
    <div className="editor-layout" aria-label="正在加载软件信息" role="status">
      <div className="editor-main">
        <div className="admin-card admin-card--pad">
          <span className="skeleton skeleton--title" />
          <span className="skeleton skeleton--block skeleton--block-sm" />
          <span className="skeleton skeleton--block skeleton--block-sm" />
        </div>
        <div className="admin-card admin-card--pad">
          <span className="skeleton skeleton--title" />
          <span className="skeleton skeleton--block" />
        </div>
      </div>
      <div className="editor-side">
        <div className="admin-card admin-card--pad">
          <span className="skeleton skeleton--title" />
          <span className="skeleton skeleton--block skeleton--block-sm" />
        </div>
      </div>
    </div>
  );
}

export function AppEditorPage() {
  const { id } = useParams<{ id: string }>();
  const isEdit = Boolean(id);
  const navigate = useNavigate();
  const { limits } = useAuth();
  const { settings } = useSite();
  const { toast } = useToast();

  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [loadedApp, setLoadedApp] = useState<AppDetail | null>(null);
  const [loading, setLoading] = useState(isEdit);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [slugTouched, setSlugTouched] = useState(false);

  useDocumentMeta(
    isEdit
      ? `编辑 ${loadedApp?.name || '软件'} · ${settings.siteName} Studio`
      : `发布新软件 · ${settings.siteName} Studio`,
  );

  useEffect(() => {
    if (!isEdit || !id) {
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    setLoadError(null);
    adminApi
      .app(id, controller.signal)
      .then((data) => {
        setLoadedApp(data.app);
        setForm(formFromApp(data.app));
      })
      .catch((err) => {
        if ((err as Error).name === 'AbortError') return;
        setLoadError(getErrorMessage(err));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, isEdit, reloadKey]);

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
  };

  const parsedTags = useMemo(() => splitTags(form.tags), [form.tags]);
  const parsedHighlights = useMemo(() => splitLines(form.highlights), [form.highlights]);
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const publicUrl = `${origin}/apps/${form.slug || 'your-app'}`;

  const validate = (): string | null => {
    const name = form.name.trim();
    const slug = form.slug.trim();
    const tagline = form.tagline.trim();
    const category = form.category.trim();
    if (!name) return '请填写软件名称。';
    if (name.length > 60) return '软件名称不能超过 60 个字符。';
    if (!slug) return '请填写访问路径（英文小写、数字和连字符）。';
    if (slug.length < 2 || slug.length > 48 || !SLUG_PATTERN.test(slug)) {
      return '访问路径需为 2–48 位小写字母、数字或连字符，且不能以连字符开头或结尾。';
    }
    if (!tagline) return '请填写一句话简介，它会显示在软件卡片与下载页上。';
    if (tagline.length > 120) return '一句话简介不能超过 120 个字符。';
    if (!category) return '请填写软件分类。';
    if (category.length > 30) return '分类名称不能超过 30 个字符。';
    if (form.developer.trim().length > 60) return '开发者名称不能超过 60 个字符。';
    if (form.license.trim().length > 40) return '许可证说明不能超过 40 个字符。';
    if (parsedTags.length > 8) return '标签最多填写 8 个。';
    if (parsedTags.some((tag) => tag.length > 20)) return '单个标签不能超过 20 个字符。';
    if (parsedHighlights.length > 6) return '功能亮点最多填写 6 条。';
    if (parsedHighlights.some((item) => item.length > 80)) return '单条功能亮点不能超过 80 个字符。';
    if (form.icon.trim() && !IMAGE_URL_PATTERN.test(form.icon.trim())) {
      return '图标需要是上传的图片或 http(s) 图片链接。';
    }
    if (form.website.trim() && !HTTP_URL_PATTERN.test(form.website.trim())) {
      return '官网地址需要以 http:// 或 https:// 开头。';
    }
    if (form.screenshots.length > 6) return '预览图最多 6 张。';
    if (form.screenshots.some((url) => !IMAGE_URL_PATTERN.test(url))) {
      return '预览图链接需要以 http://、https:// 或 /api/media/ 开头。';
    }
    return null;
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving || loading) return;
    const validation = validate();
    if (validation) {
      setFormError(validation);
      toast('error', '请检查表单内容', validation);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const payload: AppInput = {
      name: form.name.trim(),
      slug: form.slug.trim(),
      tagline: form.tagline.trim(),
      description: form.description,
      category: form.category.trim(),
      tags: parsedTags,
      icon: form.icon.trim() || null,
      developer: form.developer.trim(),
      website: form.website.trim() || null,
      license: form.license.trim() || null,
      highlights: parsedHighlights,
      screenshots: form.screenshots,
      status: form.status,
      featured: form.featured,
    };
    setSaving(true);
    setFormError(null);
    try {
      if (isEdit && id) {
        const data = await adminApi.updateApp(id, payload);
        setLoadedApp(data.app);
        setForm(formFromApp(data.app));
        setSlugTouched(false);
        toast('success', '已保存更改', '软件信息已更新。');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      } else {
        const data = await adminApi.createApp(payload);
        toast('success', '基础信息已保存', '接下来添加版本与安装包，完成后即可在下载页获取。');
        navigate(`/admin/apps/${data.app.id}/releases?new=1`, { replace: true });
      }
    } catch (err) {
      const message = getErrorMessage(err);
      setFormError(message);
      toast('error', isEdit ? '保存失败' : '发布失败', message);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  const publishedWithoutRelease =
    form.status === 'published' && (isEdit ? (loadedApp?.releaseCount ?? 0) === 0 : true);

  return (
    <div className="admin-page editor-page">
      <Link to="/admin/apps" className="back-link">
        <ArrowLeft size={15} aria-hidden="true" />
        软件管理
      </Link>

      <header className="admin-page__head">
        <div>
          <span className="eyebrow">{isEdit ? 'EDIT SOFTWARE' : 'NEW SOFTWARE'}</span>
          <h1 className="admin-page__title">{isEdit ? '编辑软件' : '发布新软件'}</h1>
          <p className="admin-page__desc">
            {isEdit
              ? '修改软件的基础信息、展示内容与发布状态。版本与安装包在单独的页面中管理。'
              : '先填写软件的基础信息，保存后即可继续添加版本与安装包。'}
          </p>
        </div>
        <div className="admin-page__actions">
          <Link to="/admin/apps" className="btn btn--ghost">
            取消
          </Link>
          {isEdit && loadedApp?.status === 'published' ? (
            <a
              href={`/apps/${loadedApp.slug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn btn--soft"
            >
              <ExternalLink size={15} aria-hidden="true" />
              查看下载页
            </a>
          ) : null}
          <button
            type="submit"
            form="app-form"
            className="btn btn--primary"
            disabled={saving || loading || Boolean(loadError)}
          >
            {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
            {saving ? '正在保存…' : isEdit ? '保存更改' : '保存并继续'}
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
        <EditorSkeleton />
      ) : loadError ? (
        <div className="state-card state-card--error" role="alert">
          <p className="state-card__title">软件信息暂时没有加载出来</p>
          <p className="state-card__desc">{loadError}</p>
          <div className="state-card__actions">
            <button type="button" className="btn btn--soft btn--sm" onClick={() => setReloadKey((k) => k + 1)}>
              <RefreshCw size={14} aria-hidden="true" />
              重新加载
            </button>
            <Link to="/admin/apps" className="btn btn--ghost btn--sm">
              返回软件管理
            </Link>
          </div>
        </div>
      ) : (
        <form id="app-form" className="editor-layout" onSubmit={onSubmit} noValidate>
          <div className="editor-main">
            <section className="admin-card admin-card--pad">
              <div className="admin-card__head admin-card__head--stack">
                <div>
                  <h2 className="admin-card__title">基本信息</h2>
                  <p className="admin-card__sub">这些信息会显示在软件卡片、下载页与更新日志中。</p>
                </div>
              </div>

              <div className="form-grid form-grid--2">
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">
                      软件名称 <em className="req">*</em>
                    </span>
                    <span className="field__count">{form.name.length}/60</span>
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={form.name}
                    onChange={(event) => {
                      const value = event.target.value;
                      setForm((prev) => ({
                        ...prev,
                        name: value,
                        slug: !isEdit && !slugTouched ? slugify(value) : prev.slug,
                      }));
                    }}
                    placeholder="例如：FlowNote"
                    maxLength={60}
                    autoComplete="off"
                    required
                  />
                </label>

                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">
                      访问路径 <em className="req">*</em>
                    </span>
                    <span className="field__count">/apps/{form.slug || '…'}</span>
                  </span>
                  <input
                    type="text"
                    className="input input--mono"
                    value={form.slug}
                    onChange={(event) => {
                      setSlugTouched(true);
                      update('slug', event.target.value.toLowerCase().replace(/\s+/g, '-'));
                    }}
                    placeholder="例如：flownote"
                    maxLength={48}
                    autoComplete="off"
                    spellCheck={false}
                    required
                  />
                  <span className="field__hint">
                    仅支持小写字母、数字与连字符
                    {isEdit && loadedApp && loadedApp.slug !== form.slug.trim()
                      ? '，修改后公开下载页地址会随之变化。'
                      : '。'}
                  </span>
                </label>
              </div>

              <label className="field">
                <span className="field__label-row">
                  <span className="field__label">
                    一句话简介 <em className="req">*</em>
                  </span>
                  <span className="field__count">{form.tagline.length}/120</span>
                </span>
                <input
                  type="text"
                  className="input"
                  value={form.tagline}
                  onChange={(event) => update('tagline', event.target.value)}
                  placeholder="用一句话说清楚这款软件能帮用户做什么"
                  maxLength={120}
                  required
                />
              </label>

              <div className="form-grid form-grid--2">
                <label className="field">
                  <span className="field__label">
                    分类 <em className="req">*</em>
                  </span>
                  <input
                    type="text"
                    className="input"
                    list="category-suggestions"
                    value={form.category}
                    onChange={(event) => update('category', event.target.value)}
                    placeholder="选择或输入分类"
                    maxLength={30}
                    required
                  />
                  <datalist id="category-suggestions">
                    {CATEGORY_SUGGESTIONS.map((item) => (
                      <option key={item} value={item} />
                    ))}
                  </datalist>
                </label>
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">开发者</span>
                    <span className="field__count">{form.developer.length}/60</span>
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={form.developer}
                    onChange={(event) => update('developer', event.target.value)}
                    placeholder={`留空则显示站点名称「${settings.siteName}」`}
                    maxLength={60}
                  />
                </label>
              </div>

              <label className="field">
                <span className="field__label-row">
                  <span className="field__label">标签</span>
                  <span className="field__count">{parsedTags.length}/8</span>
                </span>
                <input
                  type="text"
                  className="input"
                  value={form.tags}
                  onChange={(event) => update('tags', event.target.value)}
                  placeholder="用逗号分隔，例如：效率, 本地优先, 跨平台"
                />
                {parsedTags.length > 0 ? (
                  <span className="tag-preview">
                    {parsedTags.map((tag) => (
                      <span key={tag} className="tag tag--plain">
                        {tag}
                      </span>
                    ))}
                  </span>
                ) : (
                  <span className="field__hint">最多 8 个标签，每个不超过 20 个字符，用于搜索与关联展示。</span>
                )}
              </label>

              <label className="field">
                <span className="field__label-row">
                  <span className="field__label">详细介绍</span>
                  <span className="field__count">{form.description.length}/20000</span>
                </span>
                <textarea
                  className="input textarea"
                  rows={10}
                  value={form.description}
                  onChange={(event) => update('description', event.target.value)}
                  placeholder={'介绍这款软件的用途、特色与使用场景。\n\n支持 Markdown：## 小标题、**加粗**、- 列表、[链接](https://example.com) 与 `代码`。'}
                  maxLength={20000}
                />
                <span className="field__hint">支持 Markdown 语法，会显示在下载页的「软件概览」中。</span>
              </label>
            </section>

            <section className="admin-card admin-card--pad">
              <div className="admin-card__head admin-card__head--stack">
                <div>
                  <h2 className="admin-card__title">展示与内容</h2>
                  <p className="admin-card__sub">亮点与预览图会让下载页更有说服力，都是可选内容。</p>
                </div>
              </div>

              <label className="field">
                <span className="field__label-row">
                  <span className="field__label">功能亮点</span>
                  <span className="field__count">{parsedHighlights.length}/6</span>
                </span>
                <textarea
                  className="input textarea"
                  rows={6}
                  value={form.highlights}
                  onChange={(event) => update('highlights', event.target.value)}
                  placeholder={'每行一条，例如：\n本地优先，数据保存在你的设备上\n支持多端同步，随时接着用'}
                />
                <span className="field__hint">每行一条，最多 6 条，每条不超过 80 个字符。</span>
              </label>

              <div className="field">
                <span className="field__label-row">
                  <span className="field__label">界面预览图</span>
                  <span className="field__count">{form.screenshots.length}/6</span>
                </span>
                <ScreenshotsField
                  value={form.screenshots}
                  onChange={(next) => update('screenshots', next)}
                  maxImageMb={limits.maxImageMb}
                />
              </div>
            </section>

            <section className="admin-card admin-card--pad">
              <div className="admin-card__head admin-card__head--stack">
                <div>
                  <h2 className="admin-card__title">链接与许可</h2>
                  <p className="admin-card__sub">帮助访客进一步了解软件与使用条款。</p>
                </div>
              </div>
              <div className="form-grid form-grid--2">
                <label className="field">
                  <span className="field__label">官方网站</span>
                  <input
                    type="url"
                    className="input"
                    value={form.website}
                    onChange={(event) => update('website', event.target.value)}
                    placeholder="https://example.com"
                    spellCheck={false}
                  />
                  <span className="field__hint">可选，会显示在下载页信息栏中。</span>
                </label>
                <label className="field">
                  <span className="field__label-row">
                    <span className="field__label">许可证</span>
                    <span className="field__count">{form.license.length}/40</span>
                  </span>
                  <input
                    type="text"
                    className="input"
                    value={form.license}
                    onChange={(event) => update('license', event.target.value)}
                    placeholder="例如：MIT、专有软件、免费使用"
                    maxLength={40}
                  />
                  <span className="field__hint">可选，会显示在下载按钮下方与信息栏中。</span>
                </label>
              </div>
            </section>
          </div>

          <aside className="editor-side">
            <section className="admin-card admin-card--pad">
              <h2 className="admin-card__title">发布设置</h2>
              <p className="admin-card__sub">决定软件何时出现在公开页面上。</p>

              <div className="status-options" role="radiogroup" aria-label="发布状态">
                <button
                  type="button"
                  role="radio"
                  aria-checked={form.status === 'draft'}
                  className={`status-option${form.status === 'draft' ? ' is-active' : ''}`}
                  onClick={() => update('status', 'draft')}
                >
                  <span className="status-option__radio" aria-hidden="true" />
                  <span className="status-option__text">
                    <strong>草稿</strong>
                    <em>仅后台可见，随时可以继续编辑</em>
                  </span>
                </button>
                <button
                  type="button"
                  role="radio"
                  aria-checked={form.status === 'published'}
                  className={`status-option${form.status === 'published' ? ' is-active' : ''}`}
                  onClick={() => update('status', 'published')}
                >
                  <span className="status-option__radio" aria-hidden="true" />
                  <span className="status-option__text">
                    <strong>已发布</strong>
                    <em>出现在软件目录、下载页与更新日志</em>
                  </span>
                </button>
              </div>

              {publishedWithoutRelease ? (
                <div className="form-note form-note--warn">
                  <AlertTriangle size={15} aria-hidden="true" />
                  <span>
                    还没有版本与安装包：访客能看到下载页，但暂时无法下载，页面会显示「安装包正在准备中」。
                  </span>
                </div>
              ) : null}

              <label className="switch-row">
                <span className="switch-row__text">
                  <strong>设为精选</strong>
                  <em>在首页与软件目录中获得优先展示</em>
                </span>
                <input
                  type="checkbox"
                  className="visually-hidden"
                  checked={form.featured}
                  onChange={(event) => update('featured', event.target.checked)}
                />
                <span className={`switch${form.featured ? ' is-on' : ''}`} aria-hidden="true">
                  <span className="switch__thumb" />
                </span>
              </label>

              <div className="publish-preview">
                <span className="publish-preview__label">公开访问地址</span>
                <code className="publish-preview__url">{publicUrl}</code>
                <span className="publish-preview__hint">
                  <Info size={12} aria-hidden="true" />
                  {form.status === 'published' ? '保存后即可通过此地址访问。' : '草稿状态不会对外展示。'}
                </span>
              </div>

              <div className="editor-save">
                <button type="submit" className="btn btn--primary btn--block" disabled={saving}>
                  {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : <Save size={16} aria-hidden="true" />}
                  {saving ? '正在保存…' : isEdit ? '保存更改' : '保存并继续添加版本'}
                </button>
                <Link to="/admin/apps" className="btn btn--ghost btn--block">
                  取消并返回
                </Link>
              </div>
            </section>

            <section className="admin-card admin-card--pad">
              <h2 className="admin-card__title">应用图标</h2>
              <p className="admin-card__sub">图标会出现在软件卡片、下载页与后台列表中。</p>
              <IconUploader
                name={form.name || 'QiuSoft'}
                value={form.icon}
                maxImageMb={limits.maxImageMb}
                onChange={(value) => update('icon', value)}
              />
            </section>

            <section className="admin-card admin-card--pad editor-tips">
              <h2 className="admin-card__title">下一步</h2>
              <ol className="tips-list">
                <li>保存基础信息后，前往「版本与安装包」上传安装包。</li>
                <li>每个版本至少需要添加一个下载资源，支持本地上传、阿里云 OSS 直传或外部链接。</li>
                <li>确认发布状态为「已发布」，软件就会出现在公开页面上。</li>
              </ol>
            </section>
          </aside>
        </form>
      )}
    </div>
  );
}
