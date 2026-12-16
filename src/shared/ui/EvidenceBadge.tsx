import { CheckCircle2, HelpCircle, Lightbulb, FileText } from 'lucide-react';
import type { ConfidenceLevel, EvidenceType } from '../schemas/domain';

interface EvidenceBadgeProps {
  evidenceType: EvidenceType;
  confidence: ConfidenceLevel;
  sourceLabel?: string;
  onOpenSource?: () => void;
}

export function EvidenceBadge({
  evidenceType,
  confidence,
  sourceLabel,
  onOpenSource,
}: EvidenceBadgeProps) {
  const evidenceConfig =
    evidenceType === 'ظهر فعلاً'
      ? {
          icon: CheckCircle2,
          cls: 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border-emerald-200 dark:border-emerald-800/60',
        }
      : evidenceType === 'استنتاج'
        ? {
            icon: Lightbulb,
            cls: 'text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/50 border-amber-200 dark:border-amber-800/60',
          }
        : {
            icon: HelpCircle,
            cls: 'text-sky-700 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800/60',
          };

  const Icon = evidenceConfig.icon;

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs">
      <span
        className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-medium whitespace-nowrap ${evidenceConfig.cls}`}
      >
        <Icon className="w-3.5 h-3.5 shrink-0" />
        <span>{evidenceType}</span>
      </span>

      <span className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
        الثقة: <strong className="font-medium text-slate-700 dark:text-slate-200">{confidence}</strong>
      </span>

      {sourceLabel && (
        <>
          <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
            ·
          </span>
          {onOpenSource ? (
            <button
              type="button"
              onClick={onOpenSource}
              className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:underline focus-visible:outline-2 focus-visible:outline-teal-600 rounded px-1 py-0.5 cursor-pointer"
            >
              <FileText className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[220px]">{sourceLabel}</span>
            </button>
          ) : (
            <span className="text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
              {sourceLabel}
            </span>
          )}
        </>
      )}
    </div>
  );
}
