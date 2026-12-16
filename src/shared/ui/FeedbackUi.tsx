import { Component, type ErrorInfo, type ReactNode, useEffect, useState } from 'react';
import { AlertTriangle, FileText, RefreshCw, X, ZoomIn, ZoomOut } from 'lucide-react';
import type { FileDoc } from '../firestore/repository';
import { resolvePageImageSrc } from '../firestore/storage';

// --- Error Boundary ---
interface EBProps {
  children: ReactNode;
}
interface EBState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<EBProps, EBState> {
  state: EBState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): EBState {
    return { hasError: true, message: error.message };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 dark:bg-slate-950">
          <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 text-center">
            <AlertTriangle className="w-10 h-10 text-amber-600 mx-auto" />
            <h2 className="text-xl font-bold text-slate-900 dark:text-slate-100">
              حدث خطأ غير متوقع في عرض الصفحة
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 break-words">
              يمكنك إعادة تحميل الواجهة للمتابعة دون فقدان بياناتك المحفوظة.
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-5 py-2.5 text-sm font-medium min-h-[44px] cursor-pointer"
            >
              <RefreshCw className="w-4 h-4" />
              <span>إعادة المحاولة</span>
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

// --- Toast ---
export interface ToastItem {
  id: string;
  message: string;
  tone: 'info' | 'success' | 'error';
  undoAction?: () => void;
}

export function ToastContainer({
  toasts,
  onDismiss,
}: {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
}) {
  if (toasts.length === 0) return null;
  return (
    <div
      className="fixed bottom-20 md:bottom-6 left-4 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`pointer-events-auto flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm shadow-sm ${
            t.tone === 'error'
              ? 'bg-red-50 dark:bg-red-950/90 border-red-200 dark:border-red-800 text-red-900 dark:text-red-100'
              : t.tone === 'success'
                ? 'bg-emerald-50 dark:bg-emerald-950/90 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-100'
                : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-700 text-slate-900 dark:text-slate-100'
          }`}
        >
          <span className="leading-snug">{t.message}</span>
          <div className="flex items-center gap-2 shrink-0">
            {t.undoAction && (
              <button
                type="button"
                onClick={() => {
                  t.undoAction?.();
                  onDismiss(t.id);
                }}
                className="text-xs font-bold underline cursor-pointer"
              >
                تراجع
              </button>
            )}
            <button
              type="button"
              onClick={() => onDismiss(t.id)}
              aria-label="إغلاق الإشعار"
              className="p-1 rounded hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

// --- Empty State ---
export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 bg-white/60 dark:bg-slate-900/40 p-8 text-center space-y-3">
      <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">{title}</h3>
      <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto leading-relaxed">
        {description}
      </p>
      {actionLabel && onAction && (
        <div className="pt-2">
          <button
            type="button"
            onClick={onAction}
            className="inline-flex items-center justify-center rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-5 py-2.5 text-sm font-semibold min-h-[44px] transition-colors cursor-pointer"
          >
            {actionLabel}
          </button>
        </div>
      )}
    </div>
  );
}

// --- Skeleton Loader ---
export function SkeletonList({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-label="جاري التحميل">
      {Array.from({ length: rows }).map((_, i) => (
        <div
          key={i}
          className="h-20 rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 animate-pulse"
        />
      ))}
    </div>
  );
}

// --- Confirmation Dialog (supports double confirmation for destructive bulk delete) ---
export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel = 'تأكيد',
  requireDoubleConfirm = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  requireDoubleConfirm?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const [stepTwo, setStepTwo] = useState(false);

  useEffect(() => {
    if (!open) setStepTwo(false);
  }, [open]);

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
      <div className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100">{title}</h3>
        <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
          {stepTwo ? 'تأكيد ثانٍ مطلوب: هل أنت متأكد تماماً من تنفيذ هذا الإجراء؟' : message}
        </p>
        <div className="flex items-center justify-end gap-3 pt-2">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm font-medium min-h-[44px] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
          >
            إلغاء
          </button>
          <button
            type="button"
            onClick={() => {
              if (requireDoubleConfirm && !stepTwo) {
                setStepTwo(true);
              } else {
                onConfirm();
              }
            }}
            className="rounded-xl bg-red-600 hover:bg-red-700 text-white px-4 py-2 text-sm font-semibold min-h-[44px] cursor-pointer"
          >
            {stepTwo ? 'نعم، نفّذ الآن' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

// --- Source Drawer (opens original page image with zoom) ---
export interface SourceDrawerTarget {
  sourceFile: string;
  year: number;
  session: string;
  page: number;
  excerpt?: string;
}

export function SourceDrawer({
  target,
  files,
  onClose,
}: {
  target: SourceDrawerTarget | null;
  files: FileDoc[];
  onClose: () => void;
}) {
  const [imgSrc, setImgSrc] = useState<string | null>(null);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    setZoom(1);
    if (!target) {
      setImgSrc(null);
      return;
    }
    const matchingFile = files.find((f) => f.name === target.sourceFile);
    const urlOrKey = matchingFile?.pageUrls[target.page - 1];
    if (!urlOrKey) {
      setImgSrc(null);
      return;
    }
    let cancelled = false;
    resolvePageImageSrc(urlOrKey).then((resolved) => {
      if (!cancelled) setImgSrc(resolved);
    });
    return () => {
      cancelled = true;
    };
  }, [target, files]);

  if (!target) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-black/45">
      <div className="w-full max-w-2xl h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col">
        <div className="flex items-center justify-between gap-4 px-5 py-4 border-b border-slate-200 dark:border-slate-800">
          <div className="min-w-0">
            <h3 className="text-base font-bold truncate">{target.sourceFile}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
              {target.year} · {target.session} · الصفحة {target.page}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
              aria-label="تصغير الصفحة"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="text-xs font-mono-math tabular-nums w-12 text-center">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
              aria-label="تكبير الصفحة"
              className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق المعاينة"
              className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-auto p-4 space-y-4 bg-slate-50 dark:bg-slate-950">
          {target.excerpt && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 text-sm">
              <div className="text-xs font-semibold text-slate-500 mb-1">النص المقتبس حرفياً:</div>
              <p className="whitespace-pre-wrap leading-relaxed">{target.excerpt}</p>
            </div>
          )}

          {imgSrc ? (
            <div className="overflow-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white p-2">
              <img
                src={imgSrc}
                alt={`${target.sourceFile} صفحة ${target.page}`}
                referrerPolicy="no-referrer"
                style={{ width: `${zoom * 100}%`, maxWidth: 'none' }}
                className="rounded mx-auto"
              />
            </div>
          ) : (
            <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 p-8 text-center text-sm text-slate-500">
              <FileText className="w-8 h-8 mx-auto mb-2 opacity-60" />
              صورة الصفحة الأصلية غير متوفرة محلياً لهذا السجل بعد.
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
