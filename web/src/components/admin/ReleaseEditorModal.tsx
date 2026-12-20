import { useEffect, useRef, useState, type DragEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertCircle,
  CloudUpload,
  FileArchive,
  Link2,
  Loader2,
  Plus,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { adminApi, putFileToOss, uploadFile } from '../../lib/api';
import { useAuth } from '../../context/AuthContext';
import type {
  AppDetail,
  Asset,
  AssetInput,
  AssetSourceType,
  Channel,
  OssUpload,
  Platform,
  Release,
  ReleaseInput,
  Upload,
} from '../../lib/types';
import { todayISODate, formatBytes, getErrorMessage, shortSha } from '../../lib/format';
import { PLATFORM_LIST, PLATFORMS } from '../../lib/platforms';
import { hashFileSha256 } from '../../lib/sha256';
import { useEscape, useLockBodyScroll } from '../../lib/hooks';

interface AssetDraft {
  key: string;
  id?: string;
  platform: Platform;
  arch: string;
  label: string;
  sourceType: AssetSourceType;
  url: string;
  /** Local upload (sourceType === 'file'). */
  upload: Upload | null;
  /** Completed direct-to-OSS upload (sourceType === 'oss'). */
  ossUpload: OssUpload | null;
  existing: Asset | null;
  uploading: boolean;
  progress: number;
  hashProgress: number;
  uploadError: string | null;
}

function newKey(): string {
  return `asset-${Math.random().toString(36).slice(2, 10)}`;
}

function emptyAsset(platform: Platform = 'windows'): AssetDraft {
  return {
    key: newKey(),
    platform,
    arch: '',
    label: '',
    sourceType: 'file',
    url: '',
    upload: null,
    ossUpload: null,
    existing: null,
    uploading: false,
    progress: 0,
    hashProgress: 0,
    uploadError: null,
  };
}

function draftFromAsset(asset: Asset): AssetDraft {
  return {
    key: newKey(),
    id: asset.id,
    platform: asset.platform,
    arch: asset.arch || '',
    label: asset.label,
    sourceType: asset.sourceType,
    url: asset.sourceType === 'external' ? asset.url || '' : '',
    upload: null,
    ossUpload: null,
    existing: asset,
    uploading: false,
    progress: 0,
    hashProgress: 0,
    uploadError: null,
  };
}

function autoLabel(platform: Platform): string {
  return `${PLATFORMS[platform].label} 安装包`.slice(0, 80);
}

function AssetRow({
  asset,
  index,
  maxUploadMb,
  ossEnabled,
  ossApkEnabled,
  onChange,
  onRemove,
  onUpload,
}: {
  asset: AssetDraft;
  index: number;
  maxUploadMb: number;
  ossEnabled: boolean;
  ossApkEnabled: boolean;
  onChange: (patch: Partial<AssetDraft>) => void;
  onRemove: () => void;
  onUpload: (file: File) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const canPick = !asset.uploading;
  const isOss = asset.sourceType === 'oss';
  const keptExistingFile =
    asset.sourceType === 'file' && asset.existing?.sourceType === 'file' && !asset.upload;
  const keptExistingOss = isOss && asset.existing?.sourceType === 'oss' && !asset.ossUpload;
  const keptExisting = keptExistingFile || keptExistingOss;
  const shownUpload = asset.upload ?? asset.ossUpload;
  const hasFreshUpload = Boolean(shownUpload);
  const shownName = shownUpload ? shownUpload.originalName : asset.existing?.fileName || '已上传的安装包';
  const shownSize = shownUpload ? shownUpload.size : asset.existing?.size;
  const shownSha = shownUpload ? shownUpload.sha256 : asset.existing?.sha256;

  const pick = () => {
    if (canPick) inputRef.current?.click();
  };

  const onFileInput = (files: FileList | null) => {
    const file = files?.[0];
    if (file) onUpload(file);
    if (inputRef.current) inputRef.current.value = '';
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    if (!canPick) return;
    const file = event.dataTransfer.files?.[0];
    if (file) onUpload(file);
  };

  return (
    <div className="asset-editor">
      <div className="asset-editor__head">
        <span className="asset-editor__no">资源 {String(index + 1).padStart(2, '0')}</span>
        <button type="button" className="link-btn link-btn--danger" onClick={onRemove}>
          <Trash2 size={13} aria-hidden="true" />
          移除资源
        </button>
      </div>

      <div className="form-grid form-grid--3">
        <label className="field">
          <span className="field__label">平台</span>
          <select
            className="select"
            value={asset.platform}
            onChange={(event) => onChange({ platform: event.target.value as Platform })}
          >
            {PLATFORM_LIST.map((platform) => (
              <option key={platform.id} value={platform.id}>
                {platform.label}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span className="field__label">架构（可选）</span>
          <input
            type="text"
            className="input"
            value={asset.arch}
            onChange={(event) => onChange({ arch: event.target.value })}
            placeholder="例如 x64 / arm64"
            maxLength={24}
          />
        </label>
        <label className="field">
          <span className="field__label">
            显示名称 <em className="req">*</em>
          </span>
          <input
            type="text"
            className="input"
            value={asset.label}
            onChange={(event) => onChange({ label: event.target.value })}
            placeholder="例如 Windows 安装包（64 位）"
            maxLength={80}
          />
        </label>
      </div>

      <div className="asset-editor__source">
        <div className="segmented" role="group" aria-label="下载来源">
          <button
            type="button"
            className={`segmented__btn${asset.sourceType === 'file' ? ' is-active' : ''}`}
            onClick={() => onChange({ sourceType: 'file', uploadError: null })}
            disabled={asset.uploading}
          >
            <UploadCloud size={14} aria-hidden="true" />
            上传安装包
          </button>
          {ossEnabled ? (
            <button
              type="button"
              className={`segmented__btn${asset.sourceType === 'oss' ? ' is-active' : ''}`}
              onClick={() => onChange({ sourceType: 'oss', uploadError: null })}
              disabled={asset.uploading}
            >
              <CloudUpload size={14} aria-hidden="true" />
              阿里云 OSS
            </button>
          ) : null}
          <button
            type="button"
            className={`segmented__btn${asset.sourceType === 'external' ? ' is-active' : ''}`}
            onClick={() => onChange({ sourceType: 'external', uploadError: null })}
            disabled={asset.uploading}
          >
            <Link2 size={14} aria-hidden="true" />
            外部链接
          </button>
        </div>

        {asset.sourceType === 'external' ? (
          <div key="asset-source-external" className="field asset-editor__url">
            <input
              type="url"
              className="input"
              value={asset.url}
              onChange={(event) => onChange({ url: event.target.value })}
              placeholder="https://example.com/download/app-1.0.0.zip"
              spellCheck={false}
              aria-label="外部下载链接"
            />
            <span className="field__hint">访问者点击下载时会跳转到这个地址，下载次数仍会被统计。</span>
          </div>
        ) : (
          <div key={isOss ? 'asset-source-oss' : 'asset-source-upload'} className="asset-upload">
            <input
              ref={inputRef}
              type="file"
              className="visually-hidden"
              tabIndex={-1}
              aria-hidden="true"
              onChange={(event) => onFileInput(event.target.files)}
            />

            {asset.uploading ? (
              <div className="asset-upload__progress" role="status">
                <div className="asset-upload__progress-head">
                  <span>
                    <Loader2 size={14} className="spin" aria-hidden="true" />
                    {isOss ? '正在直传阿里云 OSS…' : '正在上传安装包…'}
                  </span>
                  <strong>{asset.progress}%</strong>
                </div>
                <div className="upload-progress">
                  <span style={{ width: `${asset.progress}%` }} />
                </div>
                <p>
                  {isOss
                    ? `浏览器正在计算 SHA-256（${asset.hashProgress}%），上传完成后由服务端校验 OSS 对象。`
                    : '请保持页面打开，上传完成后会自动计算 SHA-256。'}
                </p>
              </div>
            ) : shownUpload || keptExisting ? (
              <div className="asset-upload__done">
                <span className="asset-upload__file-icon" aria-hidden="true">
                  {isOss ? <CloudUpload size={19} /> : <FileArchive size={19} />}
                </span>
                <div className="asset-upload__file">
                  <p className="asset-upload__file-name">{shownName}</p>
                  <p className="asset-upload__file-meta">
                    {isOss ? '阿里云 OSS · ' : ''}
                    {formatBytes(shownSize)}
                    {' · '}
                    SHA-256 {shortSha(shownSha, 16)}
                  </p>
                  {keptExisting ? (
                    <p className="asset-upload__kept">
                      {keptExistingOss
                        ? '当前 OSS 文件已保留，不重新上传也可以直接保存。'
                        : '当前文件已保留，不重新上传也可以直接保存。'}
                    </p>
                  ) : null}
                  {isOss && hasFreshUpload ? (
                    <p className="asset-upload__kept">已上传到阿里云 OSS，保存后访客下载会通过短时签名链接完成。</p>
                  ) : null}
                </div>
                <div className="asset-upload__file-actions">
                  <button type="button" className="btn btn--soft btn--sm" onClick={pick}>
                    更换文件
                  </button>
                  {hasFreshUpload ? (
                    <button
                      type="button"
                      className="icon-btn icon-btn--sm"
                      onClick={() =>
                        onChange({
                          upload: null,
                          ossUpload: null,
                          progress: 0,
                          hashProgress: 0,
                          uploadError: null,
                        })
                      }
                      aria-label="移除已上传的文件"
                      title="移除文件"
                    >
                      <X size={14} />
                    </button>
                  ) : null}
                </div>
              </div>
            ) : (
              <div
                className={`asset-dropzone${dragOver ? ' is-dragover' : ''}`}
                role="button"
                tabIndex={0}
                onClick={pick}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    pick();
                  }
                }}
                onDragOver={(event) => {
                  event.preventDefault();
                  setDragOver(true);
                }}
                onDragLeave={() => setDragOver(false)}
                onDrop={onDrop}
              >
                <span className="asset-dropzone__icon" aria-hidden="true">
                  {isOss ? <CloudUpload size={20} /> : <UploadCloud size={20} />}
                </span>
                <span className="asset-dropzone__text">
                  <strong>点击选择安装包，或拖拽文件到这里</strong>
                  <em>
                    {isOss
                      ? `直传阿里云 OSS · 单个文件最大 ${maxUploadMb} MB · 浏览器计算 SHA-256${ossApkEnabled ? '' : ' · APK 请用「上传安装包」'}`
                      : `单个文件最大 ${maxUploadMb} MB，支持 .exe、.dmg、.zip、.apk 等格式`}
                  </em>
                </span>
              </div>
            )}

            {asset.uploadError ? (
              <p className="field__error" role="alert">
                <AlertCircle size={13} aria-hidden="true" />
                {asset.uploadError}
              </p>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}

export function ReleaseEditorModal({
  open,
  appId,
  appName,
  release,
  maxUploadMb,
  onClose,
  onSaved,
}: {
  open: boolean;
  appId: string;
  appName: string;
  release: Release | null;
  maxUploadMb: number;
  onClose: () => void;
  onSaved: (release: Release, app: AppDetail, mode: 'created' | 'updated') => void;
}) {
  const { ossEnabled, ossApkEnabled } = useAuth();
  const [version, setVersion] = useState('');
  const [channel, setChannel] = useState<Channel>('stable');
  const [title, setTitle] = useState('');
  const [releasedAt, setReleasedAt] = useState(todayISODate());
  const [notes, setNotes] = useState('');
  const [assets, setAssets] = useState<AssetDraft[]>([emptyAsset()]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useLockBodyScroll(open);
  useEscape(() => {
    if (!saving) onClose();
  }, open);

  useEffect(() => {
    if (!open) return;
    setVersion(release?.version || '');
    setChannel(release?.channel || 'stable');
    setTitle(release?.title || '');
    setReleasedAt(release?.releasedAt || todayISODate());
    setNotes(release?.notes || '');
    setAssets(release ? release.assets.map(draftFromAsset) : [emptyAsset()]);
    setError(null);
    setSaving(false);
    window.setTimeout(() => bodyRef.current?.scrollTo({ top: 0 }), 30);
  }, [open, release]);

  if (!open) return null;

  const isEdit = Boolean(release);
  const anyUploading = assets.some((asset) => asset.uploading);

  const updateAsset = (key: string, patch: Partial<AssetDraft>) => {
    setAssets((prev) => prev.map((asset) => (asset.key === key ? { ...asset, ...patch } : asset)));
  };

  const removeAsset = (key: string) => {
    setAssets((prev) => prev.filter((asset) => asset.key !== key));
  };

  const addAsset = () => {
    setAssets((prev) => [...prev, emptyAsset(prev[prev.length - 1]?.platform || 'windows')]);
  };

  const uploadOssAsset = async (key: string, file: File) => {
    if (file.size > maxUploadMb * 1024 * 1024) {
      updateAsset(key, {
        uploadError: `文件大小 ${formatBytes(file.size)} 超过了单个安装包 ${maxUploadMb} MB 的限制。`,
      });
      return;
    }
    if (file.size <= 0) {
      updateAsset(key, { uploadError: '安装包文件内容为空，请重新选择文件。' });
      return;
    }
    // AliCloud OSS rejects APK downloads on the default *.aliyuncs.com domain.
    // APKs are allowed on OSS only when the server has a custom download domain
    // (OSS_CUSTOM_DOMAIN) configured; otherwise keep them on local storage.
    if (/\.apk$/i.test(file.name) && !ossApkEnabled) {
      updateAsset(key, {
        uploadError:
          '阿里云 OSS 默认域名不支持分发 APK 文件，请点击「上传安装包」改用本地存储后上传 APK（或先配置 OSS 自定义下载域名）。',
      });
      return;
    }
    updateAsset(key, { uploading: true, progress: 0, hashProgress: 0, uploadError: null, ossUpload: null });
    try {
      const { upload: ticket } = await adminApi.ossUploadUrl(appId, file.name, file.size);
      const [, sha256] = await Promise.all([
        putFileToOss(ticket, file, (percent) => {
          setAssets((prev) => prev.map((asset) => (asset.key === key ? { ...asset, progress: percent } : asset)));
        }),
        hashFileSha256(file, (percent) => {
          setAssets((prev) =>
            prev.map((asset) => (asset.key === key ? { ...asset, hashProgress: percent } : asset)),
          );
        }),
      ]);
      const { upload } = await adminApi.ossComplete(ticket.id, sha256);
      setAssets((prev) =>
        prev.map((asset) =>
          asset.key === key
            ? {
                ...asset,
                uploading: false,
                progress: 100,
                hashProgress: 100,
                ossUpload: upload,
                label: asset.label.trim() ? asset.label : autoLabel(asset.platform),
              }
            : asset,
        ),
      );
    } catch (err) {
      updateAsset(key, { uploading: false, progress: 0, hashProgress: 0, uploadError: getErrorMessage(err) });
    }
  };

  const uploadAsset = async (key: string, file: File) => {
    const current = assets.find((asset) => asset.key === key);
    if (current?.sourceType === 'oss') {
      await uploadOssAsset(key, file);
      return;
    }
    if (file.size > maxUploadMb * 1024 * 1024) {
      updateAsset(key, {
        uploadError: `文件大小 ${formatBytes(file.size)} 超过了单个安装包 ${maxUploadMb} MB 的限制。`,
      });
      return;
    }
    updateAsset(key, { uploading: true, progress: 0, uploadError: null });
    try {
      const upload = await uploadFile(file, 'package', (percent) => {
        setAssets((prev) => prev.map((asset) => (asset.key === key ? { ...asset, progress: percent } : asset)));
      });
      setAssets((prev) =>
        prev.map((asset) =>
          asset.key === key
            ? {
                ...asset,
                uploading: false,
                progress: 100,
                upload,
                label: asset.label.trim() ? asset.label : autoLabel(asset.platform),
              }
            : asset,
        ),
      );
    } catch (err) {
      updateAsset(key, { uploading: false, progress: 0, uploadError: getErrorMessage(err) });
    }
  };

  const validate = (): string | null => {
    if (!version.trim()) return '请填写版本号，例如 1.0.0。';
    if (version.trim().length > 30) return '版本号不能超过 30 个字符。';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(releasedAt)) return '请选择发布日期。';
    if (title.trim().length > 100) return '版本标题不能超过 100 个字符。';
    if (notes.length > 20000) return '更新说明不能超过 20000 个字符。';
    if (anyUploading) return '请等待安装包上传完成后再保存。';
    if (assets.length === 0) return '至少添加一个下载资源。';
    if (assets.length > 20) return '单个版本最多添加 20 个下载资源。';
    for (let i = 0; i < assets.length; i += 1) {
      const asset = assets[i];
      const label = asset.label.trim();
      const prefix = `资源 ${i + 1}`;
      if (!label) return `${prefix}：请填写显示名称。`;
      if (label.length > 80) return `${prefix}：显示名称不能超过 80 个字符。`;
      if (asset.arch.trim().length > 24) return `${prefix}：架构名称不能超过 24 个字符。`;
      if (asset.sourceType === 'external') {
        if (!/^https?:\/\/\S+$/i.test(asset.url.trim())) {
          return `${prefix}：请填写以 http:// 或 https:// 开头的下载链接。`;
        }
      } else if (asset.sourceType === 'oss') {
        const canKeep = Boolean(asset.id && asset.existing?.sourceType === 'oss');
        if (!asset.ossUpload && !canKeep) return `${prefix}：请上传安装包文件到阿里云 OSS。`;
      } else {
        const canKeep = Boolean(asset.id && asset.existing?.sourceType === 'file');
        if (!asset.upload && !canKeep) return `${prefix}：请上传安装包文件。`;
      }
    }
    return null;
  };

  const onSubmit = async () => {
    if (saving) return;
    const validation = validate();
    if (validation) {
      setError(validation);
      bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    const normalizedAssets: AssetInput[] = assets.map((asset) => {
      const input: AssetInput = {
        platform: asset.platform,
        arch: asset.arch.trim(),
        label: asset.label.trim(),
        sourceType: asset.sourceType,
      };
      if (asset.id) input.id = asset.id;
      if (asset.sourceType === 'file') {
        if (asset.upload) input.uploadId = asset.upload.id;
      } else if (asset.sourceType === 'oss') {
        if (asset.ossUpload) input.ossUploadId = asset.ossUpload.id;
      } else {
        input.url = asset.url.trim();
      }
      return input;
    });
    const payload: ReleaseInput = {
      version: version.trim(),
      channel,
      title: title.trim(),
      notes,
      releasedAt,
      assets: normalizedAssets,
    };
    setSaving(true);
    setError(null);
    try {
      const data = release
        ? await adminApi.updateRelease(release.id, payload)
        : await adminApi.createRelease(appId, payload);
      onSaved(data.release, data.app, release ? 'updated' : 'created');
    } catch (err) {
      setError(getErrorMessage(err));
      bodyRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSaving(false);
    }
  };

  return createPortal(
    <div className="release-modal-backdrop">
      <div className="release-modal" role="dialog" aria-modal="true" aria-labelledby="release-modal-title">
        <header className="release-modal__head">
          <div>
            <span className="eyebrow">{isEdit ? 'EDIT RELEASE' : 'NEW RELEASE'}</span>
            <h2 id="release-modal-title">{isEdit ? `编辑版本 ${release?.version || ''}` : '新增版本与安装包'}</h2>
            <p>{appName} · 填写版本信息并添加下载资源</p>
          </div>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            disabled={saving}
            aria-label="关闭弹窗"
          >
            <X size={19} />
          </button>
        </header>

        <div className="release-modal__body" ref={bodyRef}>
          {error ? (
            <div className="form-alert form-alert--error" role="alert">
              <AlertCircle size={16} aria-hidden="true" />
              <span>{error}</span>
            </div>
          ) : null}

          <div className="form-grid form-grid--3">
            <label className="field">
              <span className="field__label">
                版本号 <em className="req">*</em>
              </span>
              <input
                type="text"
                className="input input--mono"
                value={version}
                onChange={(event) => setVersion(event.target.value)}
                placeholder="例如 1.2.0"
                maxLength={30}
                spellCheck={false}
                autoFocus
              />
              <span className="field__hint">同一软件下版本号不能重复，可带 v 前缀。</span>
            </label>
            <div className="field">
              <span className="field__label">发布通道</span>
              <div className="segmented" role="group" aria-label="发布通道">
                <button
                  type="button"
                  className={`segmented__btn${channel === 'stable' ? ' is-active' : ''}`}
                  onClick={() => setChannel('stable')}
                >
                  正式版
                </button>
                <button
                  type="button"
                  className={`segmented__btn${channel === 'beta' ? ' is-active' : ''}`}
                  onClick={() => setChannel('beta')}
                >
                  测试版
                </button>
              </div>
              <span className="field__hint">下载页会优先推荐最新的正式版。</span>
            </div>
            <label className="field">
              <span className="field__label">
                发布日期 <em className="req">*</em>
              </span>
              <input
                type="date"
                className="input"
                value={releasedAt}
                onChange={(event) => setReleasedAt(event.target.value)}
                max="9999-12-31"
              />
              <span className="field__hint">会显示在版本记录与更新日志中。</span>
            </label>
          </div>

          <label className="field">
            <span className="field__label-row">
              <span className="field__label">版本标题</span>
              <span className="field__count">{title.length}/100</span>
            </span>
            <input
              type="text"
              className="input"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              placeholder="例如：全新界面，支持多端同步"
              maxLength={100}
            />
            <span className="field__hint">可选。留空时会显示为「发布 v{version || '…'}」。</span>
          </label>

          <label className="field">
            <span className="field__label-row">
              <span className="field__label">更新说明</span>
              <span className="field__count">{notes.length}/20000</span>
            </span>
            <textarea
              className="input textarea"
              rows={6}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder={'### 新增\n- 新功能说明\n\n### 修复\n- 问题修复说明'}
              maxLength={20000}
            />
            <span className="field__hint">支持 Markdown，会显示在下载页的版本记录与更新日志中。</span>
          </label>

          <div className="asset-editor-list">
            <div className="asset-editor-list__head">
              <div>
                <h3>下载资源</h3>
                <p>每个版本至少添加一个安装包，可同时提供多个平台或架构。</p>
              </div>
              <span className="asset-editor-list__count">{assets.length}/20</span>
            </div>

            {assets.length === 0 ? (
              <div className="asset-empty">
                <p>还没有下载资源，点击下方按钮添加。</p>
              </div>
            ) : (
              assets.map((asset, index) => (
                <AssetRow
                  key={asset.key}
                  asset={asset}
                  index={index}
                  maxUploadMb={maxUploadMb}
                  ossEnabled={ossEnabled}
                  ossApkEnabled={ossApkEnabled}
                  onChange={(patch) => updateAsset(asset.key, patch)}
                  onRemove={() => removeAsset(asset.key)}
                  onUpload={(file) => void uploadAsset(asset.key, file)}
                />
              ))
            )}

            <button
              type="button"
              className="btn btn--soft asset-add-btn"
              onClick={addAsset}
              disabled={assets.length >= 20}
            >
              <Plus size={16} aria-hidden="true" />
              添加下载资源
            </button>
          </div>
        </div>

        <footer className="release-modal__foot">
          <p className="release-modal__foot-hint">
            {anyUploading
              ? assets.some((asset) => asset.uploading && asset.sourceType === 'oss')
                ? '安装包正在直传阿里云 OSS，请稍候…'
                : '安装包上传中，请稍候…'
              : '保存后，下载页与更新日志会立即同步。'}
          </p>
          <div className="release-modal__foot-actions">
            <button type="button" className="btn btn--ghost" onClick={onClose} disabled={saving}>
              取消
            </button>
            <button
              type="button"
              className="btn btn--primary"
              onClick={() => void onSubmit()}
              disabled={saving || anyUploading}
            >
              {saving ? <Loader2 size={16} className="spin" aria-hidden="true" /> : null}
              {saving ? '正在保存…' : isEdit ? '保存更改' : '发布版本'}
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body,
  );
}
