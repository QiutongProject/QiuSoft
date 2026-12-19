import { useRef, useState, type ChangeEvent } from 'react';
import { Loader2, Trash2, Upload } from 'lucide-react';
import { uploadFile } from '../../lib/api';
import { getErrorMessage } from '../../lib/format';
import { AppIcon } from '../ui/AppIcon';

const ACCEPTED_IMAGES = 'image/png,image/jpeg,image/webp,image/gif,image/avif';

export function IconUploader({
  name,
  value,
  maxImageMb,
  onChange,
}: {
  name: string;
  value: string;
  maxImageMb: number;
  onChange: (value: string) => void;
}) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const isUploaded = value.startsWith('/api/media/');

  const onPick = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setError(null);
    if (!ACCEPTED_IMAGES.split(',').includes(file.type)) {
      setError('仅支持 PNG、JPG、WebP、GIF 或 AVIF 图片。');
      return;
    }
    if (file.size > maxImageMb * 1024 * 1024) {
      setError(`图片不能超过 ${maxImageMb} MB，请压缩后再上传。`);
      return;
    }
    setUploading(true);
    setProgress(0);
    try {
      const upload = await uploadFile(file, 'image', setProgress);
      if (upload.url) onChange(upload.url);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="icon-uploader">
      <div className="icon-uploader__preview">
        <AppIcon name={name || 'QiuSoft'} icon={value || null} size={88} />
      </div>
      <div className="icon-uploader__controls">
        <div className="icon-uploader__buttons">
          <button
            type="button"
            className="btn btn--soft btn--sm"
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
          >
            {uploading ? <Loader2 size={14} className="spin" aria-hidden="true" /> : <Upload size={14} aria-hidden="true" />}
            {uploading ? `上传中 ${progress}%` : value ? '更换图标' : '上传图标'}
          </button>
          {value ? (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={() => {
                setError(null);
                onChange('');
              }}
              disabled={uploading}
            >
              <Trash2 size={14} aria-hidden="true" />
              移除
            </button>
          ) : null}
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPTED_IMAGES}
            className="visually-hidden"
            onChange={(event) => void onPick(event)}
            tabIndex={-1}
            aria-hidden="true"
          />
        </div>
        {uploading ? (
          <div className="upload-progress" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${progress}%` }} />
          </div>
        ) : null}
        <p className="field__hint">
          建议 512 × 512 的 PNG / JPG / WebP，不超过 {maxImageMb} MB。不上传时使用自动生成的文字图标。
        </p>
        {error ? <p className="field__error">{error}</p> : null}
        <input
          type="url"
          className="input input--sm"
          value={isUploaded ? '' : value}
          onChange={(event) => {
            setError(null);
            onChange(event.target.value);
          }}
          placeholder={isUploaded ? '粘贴新图片 URL 可替换' : '或粘贴图片 URL'}
          aria-label="应用图标图片链接"
          spellCheck={false}
        />
      </div>
    </div>
  );
}
