import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, Loader2, X } from 'lucide-react';
import { useEscape, useLockBodyScroll } from '../../lib/hooks';

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'danger',
  loading = false,
  onConfirm,
  onClose,
}: {
  open: boolean;
  title: string;
  description?: ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'primary';
  loading?: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  useLockBodyScroll(open);
  useEscape(() => {
    if (!loading) onClose();
  }, open);
  const cancelRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (open) {
      const timer = window.setTimeout(() => cancelRef.current?.focus(), 40);
      return () => window.clearTimeout(timer);
    }
    return undefined;
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !loading) onClose();
      }}
    >
      <div className="confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <button
          type="button"
          className="icon-btn confirm-card__close"
          onClick={onClose}
          disabled={loading}
          aria-label="关闭"
        >
          <X size={17} />
        </button>
        <div className={`confirm-card__icon confirm-card__icon--${tone}`} aria-hidden="true">
          <AlertTriangle size={22} />
        </div>
        <h2 id="confirm-title" className="confirm-card__title">
          {title}
        </h2>
        {description ? <div className="confirm-card__desc">{description}</div> : null}
        <div className="confirm-card__actions">
          <button
            ref={cancelRef}
            type="button"
            className="btn btn--ghost"
            onClick={onClose}
            disabled={loading}
          >
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${tone === 'danger' ? 'btn--danger' : 'btn--primary'}`}
            onClick={onConfirm}
            disabled={loading}
          >
            {loading ? <Loader2 size={16} className="spin" aria-hidden="true" /> : null}
            {loading ? '处理中…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
