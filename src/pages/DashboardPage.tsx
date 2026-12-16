import { useMemo } from 'react';
import { ArrowLeft, BookOpen, Calendar, ClipboardCheck, ShieldAlert } from 'lucide-react';
import {
  computeLessonTelemetry,
  computeOverallReadinessEstimate,
} from '../engines/progress/progressEngine';
import type { WorkspaceSnapshot } from '../shared/firestore/repository';
import { EmptyState } from '../shared/ui/FeedbackUi';
import { StageBar8 } from '../shared/ui/StageBar8';

interface DashboardPageProps {
  workspace: WorkspaceSnapshot;
  onOpenLesson: (lessonId: string) => void;
  onGoToLibrary: () => void;
  onGoToTrainingReview: () => void;
  onOpenRealResultGate: () => void;
}

export default function DashboardPage({
  workspace,
  onOpenLesson,
  onGoToLibrary,
  onGoToTrainingReview,
  onOpenRealResultGate,
}: DashboardPageProps) {
  const activeLessons = useMemo(
    () => workspace.lessons.filter((l) => l.deletedAt === 0),
    [workspace.lessons],
  );

  const telemetries = useMemo(
    () =>
      activeLessons.map((lesson) =>
        computeLessonTelemetry({
          lesson,
          attempts: workspace.attempts,
          questions: workspace.questions,
          settings: workspace.settings,
        }),
      ),
    [activeLessons, workspace.attempts, workspace.questions, workspace.settings],
  );

  const todayLessonTelemetry = useMemo(() => {
    const unmastered = telemetries.filter((t) => t.lesson.masteredAt === 0);
    const sorted = [...(unmastered.length > 0 ? unmastered : telemetries)].sort(
      (a, b) => b.priorityScore - a.priorityScore,
    );
    return sorted[0] || null;
  }, [telemetries]);

  const readiness = useMemo(
    () => computeOverallReadinessEstimate(telemetries),
    [telemetries],
  );

  const openErrors = useMemo(
    () => workspace.attempts.filter((a) => a.status === 'مفتوح'),
    [workspace.attempts],
  );

  const dueReviews = useMemo(
    () => openErrors.filter((a) => a.nextReviewAt > 0 && a.nextReviewAt <= Date.now()),
    [openErrors],
  );

  const weakestErrorTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const att of openErrors) {
      for (const et of att.errorTypes) {
        counts.set(et, (counts.get(et) || 0) + 1);
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 4);
  }, [openErrors]);

  const masteredCount = activeLessons.filter((l) => l.masteredAt > 0).length;
  const daysToNational = useMemo(() => {
    const target = workspace.settings.nationalExamDate
      ? Date.parse(workspace.settings.nationalExamDate)
      : Date.now();
    return Math.max(0, Math.ceil((target - Date.now()) / 86400000));
  }, [workspace.settings.nationalExamDate]);

  const unconfirmedQuestionsCount = workspace.questions.filter(
    (q) => q.deletedAt === 0 && !q.confirmed,
  ).length;

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">لوحة الدراسة اليومية</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            منهجية الهرم المعكوس: تحليل الوطني ثم الفرض ثم التمرين والتصحيح قبل دراسة الدرس.
          </p>
        </div>

        <div className="flex items-center gap-3 text-sm">
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-2.5 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" />
            <span className="text-slate-600 dark:text-slate-400">الوطني بعد</span>
            <strong className="font-mono-math tabular-nums text-slate-900 dark:text-white">
              {daysToNational} يوماً
            </strong>
          </div>
          <button
            type="button"
            onClick={onOpenRealResultGate}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-2.5 text-sm font-medium min-h-[44px] whitespace-nowrap cursor-pointer"
          >
            تسجيل نتيجة فرض حقيقي
          </button>
        </div>
      </div>

      {/* Quiet reminder if real results ignored or pending extraction review */}
      {(workspace.settings.ignoredRealResultPrompts >= 3 && workspace.realResults.length === 0) && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 flex items-center justify-between gap-4 text-sm">
          <span className="text-slate-600 dark:text-slate-300">
            تذكير هادئ: تسجيل نتائج فروضك الحقيقية يساعد في معايرة تقدير الجاهزية واكتشاف أي فجوة غير مغطاة.
          </span>
          <button
            type="button"
            onClick={onOpenRealResultGate}
            className="text-teal-700 dark:text-teal-400 font-semibold whitespace-nowrap cursor-pointer hover:underline"
          >
            تسجيل الآن
          </button>
        </div>
      )}

      {unconfirmedQuestionsCount > 0 && (
        <div className="rounded-2xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/20 px-4 py-3 flex items-center justify-between gap-4 text-sm">
          <span className="text-amber-900 dark:text-amber-200">
            لديك <strong className="tabular-nums">{unconfirmedQuestionsCount}</strong> سؤالاً مستخرجاً ينتظر مراجعتك وتأكيدك قبل إدخاله في التحليل.
          </span>
          <button
            type="button"
            onClick={onGoToLibrary}
            className="text-amber-900 dark:text-amber-200 font-bold underline whitespace-nowrap cursor-pointer"
          >
            مراجعة الآن
          </button>
        </div>
      )}

      {/* Primary Focal Anchor: Today's Lesson */}
      {todayLessonTelemetry ? (
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="space-y-1">
              <div className="text-xs font-medium text-teal-700 dark:text-teal-400">
                درس اليوم المقترح حسب الأولوية ({todayLessonTelemetry.lesson.subject})
              </div>
              <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
                {todayLessonTelemetry.lesson.name}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                المرحلة الحالية: <strong>{todayLessonTelemetry.currentStageNumber}. {todayLessonTelemetry.currentStageTitle}</strong>
                {' · '}الوزن المرصود: <span className="font-mono-math tabular-nums">{todayLessonTelemetry.pointsWeight}</span> ن
              </p>
            </div>

            <button
              type="button"
              onClick={() => onOpenLesson(todayLessonTelemetry.lesson.id)}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-6 py-3 text-sm font-semibold min-h-[44px] shrink-0 transition-colors cursor-pointer"
            >
              <span>متابعة هذا الدرس</span>
              <ArrowLeft className="w-4 h-4" />
            </button>
          </div>

          <StageBar8
            stages={todayLessonTelemetry.lesson.stages}
            activeStageNumber={todayLessonTelemetry.currentStageNumber}
            onSelectStage={() => onOpenLesson(todayLessonTelemetry.lesson.id)}
          />
        </section>
      ) : (
        <EmptyState
          title="لا توجد دروس نشطة بعد"
          description="أضف دروس المقرر الرسمي من صفحة الدروس أو ارفع ملفات الوطنيات للبدء."
          actionLabel="الانتقال إلى المكتبة"
          onAction={onGoToLibrary}
        />
      )}

      {/* 4 Real-Data KPIs (Zero fake numbers) */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">تقدير جاهزية الدروس</div>
          <div className="text-2xl font-bold font-mono-math tabular-nums">
            {readiness.estimate20 !== null ? `${readiness.estimate20} / 20` : '—'}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">{readiness.label}</div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">الدروس المتقنة</div>
          <div className="text-2xl font-bold font-mono-math tabular-nums">
            {masteredCount} / {activeLessons.length}
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            عتبة الإتقان المضبوطة: {Math.round(workspace.settings.masteryThreshold * 100)}%
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">أخطاء مفتوحة للمراجعة</div>
          <div className="text-2xl font-bold font-mono-math tabular-nums">{openErrors.length}</div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            مستحقة الآن بالتباعد الزمني: <strong className="tabular-nums">{dueReviews.length}</strong>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-1">
          <div className="text-xs text-slate-500 dark:text-slate-400">رصيد المكتبة والنتائج</div>
          <div className="text-2xl font-bold font-mono-math tabular-nums">
            {workspace.files.filter((f) => f.deletedAt === 0).length} ملفات
          </div>
          <div className="text-xs text-slate-500 dark:text-slate-400">
            {workspace.questions.filter((q) => q.deletedAt === 0 && q.confirmed).length} سؤال مؤكد ·{' '}
            {workspace.realResults.length} نتائج حقيقية
          </div>
        </div>
      </section>

      {/* Weakest Points & Due Reviews */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-amber-600" />
              <span>أضعف النقاط المرصودة في محاولاتك</span>
            </h3>
            {openErrors.length > 0 && (
              <button
                type="button"
                onClick={onGoToTrainingReview}
                className="text-xs font-semibold text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                فتح مراجعة الأخطاء
              </button>
            )}
          </div>

          {weakestErrorTypes.length === 0 ? (
            <p className="text-sm text-slate-500 dark:text-slate-400">
              لا توجد أخطاء مفتوحة مسجلة بعد. ستظهر أسباب فقدان النقط هنا فور بدئك في غرفة التدريب أو الاختبار الأعمى.
            </p>
          ) : (
            <div className="space-y-2.5">
              {weakestErrorTypes.map(([cat, count]) => (
                <div
                  key={cat}
                  className="flex items-center justify-between rounded-xl bg-slate-50 dark:bg-slate-950 px-3.5 py-2.5 text-sm"
                >
                  <span className="font-medium">{cat}</span>
                  <span className="font-mono-math tabular-nums text-xs text-red-700 dark:text-red-400 font-semibold">
                    {count} حالة مفتوحة
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <h3 className="text-base font-bold flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <span>ترتيب أولوية الدروس القادمة</span>
          </h3>
          {telemetries.length === 0 ? (
            <p className="text-sm text-slate-500">لا توجد دروس مضافة.</p>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800">
              {[...telemetries]
                .sort((a, b) => b.priorityScore - a.priorityScore)
                .slice(0, 4)
                .map((t) => (
                  <div
                    key={t.lesson.id}
                    className="py-2.5 flex items-center justify-between gap-3 text-sm"
                  >
                    <div className="min-w-0">
                      <div className="font-semibold truncate">{t.lesson.name}</div>
                      <div className="text-xs text-slate-500 truncate">
                        {t.lesson.subject} · المرحلة {t.currentStageNumber} ({t.currentStageTitle})
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onOpenLesson(t.lesson.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800 shrink-0 cursor-pointer"
                    >
                      <ClipboardCheck className="w-3.5 h-3.5" />
                      <span>فتح</span>
                    </button>
                  </div>
                ))}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
