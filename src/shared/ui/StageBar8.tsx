import { Check, Clock, AlertCircle, Circle } from 'lucide-react';
import { STAGE_METADATA, type LessonStages, type StageStatus } from '../schemas/domain';

interface StageBar8Props {
  stages: LessonStages;
  compact?: boolean;
  activeStageNumber?: number;
  onSelectStage?: (stageNumber: number) => void;
}

function getStatusVisual(status: StageStatus) {
  switch (status) {
    case 'مكتملة':
      return {
        bg: 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200',
        icon: Check,
      };
    case 'جارية':
      return {
        bg: 'bg-teal-50 dark:bg-teal-950/40 border-teal-400 dark:border-teal-700 text-teal-900 dark:text-teal-200',
        icon: Clock,
      };
    case 'متجاوزة بإقراري':
      return {
        bg: 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-200',
        icon: AlertCircle,
      };
    default:
      return {
        bg: 'bg-slate-100 dark:bg-slate-800/60 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400',
        icon: Circle,
      };
  }
}

export function StageBar8({
  stages,
  compact = false,
  activeStageNumber,
  onSelectStage,
}: StageBar8Props) {
  if (compact) {
    return (
      <div className="grid grid-cols-8 gap-1.5" aria-label="شريط المراحل الثماني">
        {STAGE_METADATA.map((meta) => {
          const status = stages[meta.key];
          const vis = getStatusVisual(status);
          const isCurrent = activeStageNumber === meta.number;
          return (
            <button
              key={meta.key}
              type="button"
              onClick={() => onSelectStage?.(meta.number)}
              title={`${meta.number}. ${meta.title}: ${status}`}
              className={`h-7 rounded-md border text-[11px] font-medium tabular-nums flex items-center justify-center transition-colors ${vis.bg} ${
                isCurrent ? 'ring-2 ring-teal-600 dark:ring-teal-400' : ''
              } ${onSelectStage ? 'cursor-pointer hover:opacity-90' : 'cursor-default'}`}
            >
              {meta.number}
            </button>
          );
        })}
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2" aria-label="شريط المراحل الثماني">
      {STAGE_METADATA.map((meta) => {
        const status = stages[meta.key];
        const vis = getStatusVisual(status);
        const Icon = vis.icon;
        const isCurrent = activeStageNumber === meta.number;
        return (
          <button
            key={meta.key}
            type="button"
            onClick={() => onSelectStage?.(meta.number)}
            className={`text-right rounded-xl border p-2.5 transition-all min-h-[44px] flex flex-col justify-between gap-1.5 ${vis.bg} ${
              isCurrent ? 'ring-2 ring-teal-600 dark:ring-teal-400' : ''
            } ${onSelectStage ? 'cursor-pointer hover:brightness-98' : 'cursor-default'}`}
          >
            <div className="flex items-center justify-between gap-1 w-full">
              <span className="text-xs font-bold tabular-nums">{meta.number}</span>
              <Icon className="w-3.5 h-3.5 shrink-0" />
            </div>
            <div className="text-xs font-semibold leading-snug line-clamp-2">{meta.title}</div>
            <div className="text-[11px] opacity-85 truncate">{status}</div>
          </button>
        );
      })}
    </div>
  );
}
