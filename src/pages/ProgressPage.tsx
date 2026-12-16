import { useMemo, useState } from 'react';
import { Check, Loader2, RotateCcw, Sparkles, X } from 'lucide-react';
import {
  approveProposalWithPromptSnapshot,
  computeCalibrationSummary,
  generateControlledEvolutionProposals,
  rejectProposal,
  rollbackPromptVersion,
} from '../engines/evolution/evolutionEngine';
import {
  computeLessonTelemetry,
  computeOverallReadinessEstimate,
} from '../engines/progress/progressEngine';
import type { WorkspaceSnapshot } from '../shared/firestore/repository';
import { ERROR_CATEGORIES } from '../shared/schemas/domain';
import { EmptyState } from '../shared/ui/FeedbackUi';

interface ProgressPageProps {
  workspace: WorkspaceSnapshot;
  onOpenLesson: (lessonId: string) => void;
  onOpenRealResultGate: () => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type ProgressTab = 'overview' | 'errors' | 'evolution';

export default function ProgressPage({
  workspace,
  onOpenLesson,
  onOpenRealResultGate,
  onRefresh,
  onToast,
}: ProgressPageProps) {
  const [tab, setTab] = useState<ProgressTab>('overview');
  const [errorStatusFilter, setErrorStatusFilter] = useState<'الكل' | 'مفتوح' | 'مغلق'>('الكل');
  const [errorTypeFilter, setErrorTypeFilter] = useState<string>('الكل');
  const [proposalFilter, setProposalFilter] = useState<'الكل' | 'معلق' | 'مطبق' | 'مرفوض'>('الكل');
  const [generatingEvo, setGeneratingEvo] = useState(false);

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

  const readiness = useMemo(() => computeOverallReadinessEstimate(telemetries), [telemetries]);

  const calibration = useMemo(
    () =>
      computeCalibrationSummary({
        realResults: workspace.realResults,
        readinessEstimate20: readiness.estimate20,
        feedback: workspace.feedback,
      }),
    [workspace.realResults, readiness.estimate20, workspace.feedback],
  );

  const filteredAttempts = useMemo(() => {
    return workspace.attempts.filter((a) => {
      if (errorStatusFilter !== 'الكل' && a.status !== errorStatusFilter) return false;
      if (errorTypeFilter !== 'الكل' && !a.errorTypes.includes(errorTypeFilter as never)) return false;
      return true;
    });
  }, [workspace.attempts, errorStatusFilter, errorTypeFilter]);

  const filteredProposals = useMemo(() => {
    if (proposalFilter === 'الكل') return workspace.evolutionProposals;
    return workspace.evolutionProposals.filter((p) => p.status === proposalFilter);
  }, [workspace.evolutionProposals, proposalFilter]);

  async function handleGenerateProposals() {
    setGeneratingEvo(true);
    try {
      const ids = await generateControlledEvolutionProposals({
        realResults: workspace.realResults,
        attempts: workspace.attempts,
        feedback: workspace.feedback,
        readinessEstimate20: readiness.estimate20,
        settings: workspace.settings,
      });
      await onRefresh();
      onToast(`تم توليد ${ids.length} مقترحات تطوير للمراجعة.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر توليد مقترحات التطور.', 'error');
    } finally {
      setGeneratingEvo(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">التقدم وسجل الأخطاء ومختبر التطور</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            جميع الأرقام مشتقة حصرياً من محاولاتك ونتائجك الحقيقية المسجلة.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setTab('overview')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
              tab === 'overview'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            التقدم والإتقان
          </button>
          <button
            type="button"
            onClick={() => setTab('errors')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
              tab === 'errors'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            سجل الأخطاء ({workspace.attempts.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('evolution')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
              tab === 'evolution'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            مختبر التطور ({workspace.evolutionProposals.filter((p) => p.status === 'معلق').length})
          </button>
        </div>
      </div>

      {/* Tab 1: Progress Overview */}
      {tab === 'overview' && (
        <div className="space-y-6">
          {workspace.attempts.length === 0 ? (
            <EmptyState
              title="لا توجد بيانات تدريب مسجلة بعد"
              description="أكمل أول محاولة في غرفة التدريب أو الاختبار الأعمى لتظهر رسوم الدقة ومتوسط الزمن والإتقان لكل درس."
            />
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-base font-bold">مؤشرات الأداء لكل درس</h2>
                <span className="text-xs text-slate-500">{readiness.label}</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-sm text-right">
                  <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                    <tr>
                      <th className="py-2.5 px-3">الدرس</th>
                      <th className="py-2.5 px-3">المرحلة</th>
                      <th className="py-2.5 px-3">المحاولات</th>
                      <th className="py-2.5 px-3">الدقة</th>
                      <th className="py-2.5 px-3">متوسط الزمن</th>
                      <th className="py-2.5 px-3">الإتقان</th>
                      <th className="py-2.5 px-3">أخطاء مفتوحة</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                    {telemetries.map((t) => (
                      <tr
                        key={t.lesson.id}
                        onClick={() => onOpenLesson(t.lesson.id)}
                        className="hover:bg-slate-50 dark:hover:bg-slate-800/40 cursor-pointer"
                      >
                        <td className="py-3 px-3">
                          <div className="font-semibold">{t.lesson.name}</div>
                          <div className="text-xs text-slate-500">{t.lesson.subject}</div>
                        </td>
                        <td className="py-3 px-3 text-xs">
                          {t.currentStageNumber}. {t.currentStageTitle}
                        </td>
                        <td className="py-3 px-3 font-mono-math tabular-nums">{t.attemptsCount}</td>
                        <td className="py-3 px-3 font-mono-math tabular-nums">
                          {t.accuracy !== null ? `${Math.round(t.accuracy * 100)}%` : '—'}
                        </td>
                        <td className="py-3 px-3 font-mono-math tabular-nums">
                          {t.avgTimeSec !== null ? `${Math.round(t.avgTimeSec / 60)} د` : '—'}
                        </td>
                        <td className="py-3 px-3">
                          {t.mastery !== null ? (
                            <div className="flex items-center gap-2">
                              <div className="w-20 h-2 rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                                <div
                                  className={`h-full ${
                                    t.mastery >= workspace.settings.masteryThreshold
                                      ? 'bg-emerald-600'
                                      : 'bg-teal-600'
                                  }`}
                                  style={{ width: `${Math.round(t.mastery * 100)}%` }}
                                />
                              </div>
                              <span className="text-xs font-mono-math tabular-nums">
                                {Math.round(t.mastery * 100)}%
                              </span>
                            </div>
                          ) : (
                            '—'
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono-math tabular-nums">
                          {t.openErrorsCount}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Error Log */}
      {tab === 'errors' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <select
              value={errorStatusFilter}
              onChange={(e) => setErrorStatusFilter(e.target.value as 'الكل' | 'مفتوح' | 'مغلق')}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs min-h-[40px]"
            >
              <option value="الكل">كل الحالات</option>
              <option value="مفتوح">مفتوح</option>
              <option value="مغلق">مغلق</option>
            </select>

            <select
              value={errorTypeFilter}
              onChange={(e) => setErrorTypeFilter(e.target.value)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs min-h-[40px]"
            >
              <option value="الكل">كل أسباب الأخطاء</option>
              {ERROR_CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>

          {filteredAttempts.length === 0 ? (
            <EmptyState
              title="لا توجد سجلات مطابقة"
              description="ستظهر هنا كل المحاولات المصنفة بالسبب والنتيجة وحالة الإغالق."
            />
          ) : (
            <div className="space-y-3">
              {filteredAttempts.map((att) => {
                const lesson = activeLessons.find((l) => l.id === att.lessonId);
                return (
                  <div
                    key={att.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="font-bold text-slate-900 dark:text-slate-100">
                        {lesson?.name || 'درس'} · {att.mode} ({att.questionKind})
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono-math tabular-nums font-semibold">
                          {att.score} / {att.maxScore}
                        </span>
                        <span
                          className={`font-semibold ${
                            att.status === 'مغلق'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : 'text-red-700 dark:text-red-400'
                          }`}
                        >
                          {att.status}
                        </span>
                      </div>
                    </div>
                    <p className="text-sm text-slate-700 dark:text-slate-300">
                      {att.errorReason || 'إجابة صحيحة بدون خطأ جذري.'}
                    </p>
                    {att.errorTypes.length > 0 && (
                      <div className="text-xs text-slate-500">
                        التصنيف: {att.errorTypes.join(' · ')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Controlled Evolution Lab */}
      {tab === 'evolution' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
              <div className="text-xs text-slate-500">معدل نتائجك الحقيقية</div>
              <div className="text-2xl font-bold font-mono-math tabular-nums">
                {calibration.realAverage20 !== null ? `${calibration.realAverage20} / 20` : '—'}
              </div>
              <div className="text-xs text-slate-500">{workspace.realResults.length} نتائج مسجلة</div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
              <div className="text-xs text-slate-500">فارق المعايرة (تقدير مقابل حقيقي)</div>
              <div className="text-2xl font-bold font-mono-math tabular-nums">
                {calibration.calibrationDelta !== null
                  ? `${calibration.calibrationDelta > 0 ? '+' : ''}${calibration.calibrationDelta}`
                  : '—'}
              </div>
              <div className="text-xs text-slate-500">يعرض الارتباط لا السببية</div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
              <div className="text-xs text-slate-500">فجوات خريطة مرصودة</div>
              <div className="text-2xl font-bold font-mono-math tabular-nums">
                {calibration.uncoveredCount}
              </div>
              <div className="text-xs text-slate-500">كفايات ظهرت في الواقع ولم تغطَّ</div>
            </div>

            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1">
              <div className="text-xs text-slate-500">رضا التقييمات على التقارير</div>
              <div className="text-2xl font-bold font-mono-math tabular-nums">
                {calibration.positiveFeedbackRatio !== null
                  ? `${Math.round(calibration.positiveFeedbackRatio * 100)}%`
                  : '—'}
              </div>
              <div className="text-xs text-slate-500">من {workspace.feedback.length} تقييمات</div>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-600 dark:text-slate-400">
              {calibration.hasSufficientData
                ? `تتوفر ${calibration.dataPointsCount} نقاط بيانات — مؤهل لتوليد مقترحات بثقة عالية.`
                : `البيانات الحالية (${calibration.dataPointsCount}/3) أقل من الحد الأدنى؛ أي مقترح سيُوسم «ثقة منخفضة» ولن يُطبَّق.`}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onOpenRealResultGate}
                className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold min-h-[40px] cursor-pointer"
              >
                إضافة نتيجة حقيقية
              </button>
              <button
                type="button"
                disabled={generatingEvo}
                onClick={handleGenerateProposals}
                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-50 cursor-pointer"
              >
                {generatingEvo ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>تحليل البيانات واقتراح تحسينات</span>
              </button>
            </div>
          </div>

          {/* Real Results Timeline */}
          {workspace.realResults.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h3 className="text-base font-bold">الخط الزمني للنتائج الحقيقية</h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {workspace.realResults.map((r) => (
                  <div key={r.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <strong>{r.subject}</strong> · {r.kind} ·{' '}
                      <span className="font-mono-math text-xs text-slate-500">{r.date}</span>
                      {r.uncoveredCompetencyNote && (
                        <div className="text-xs text-amber-700 dark:text-amber-400">
                          كفاية غير مغطاة: {r.uncoveredCompetencyNote}
                        </div>
                      )}
                    </div>
                    <span className="font-mono-math tabular-nums font-bold text-base">
                      {r.score20} / 20
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Proposals List */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold">مقترحات التطور الذاتي (لا تُطبَّق صامتاً أبداً)</h3>
              <select
                value={proposalFilter}
                onChange={(e) => setProposalFilter(e.target.value as typeof proposalFilter)}
                className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs"
              >
                <option value="الكل">الكل</option>
                <option value="معلق">معلق</option>
                <option value="مطبق">مطبق</option>
                <option value="مرفوض">مرفوض</option>
              </select>
            </div>

            {filteredProposals.length === 0 ? (
              <EmptyState
                title="لا توجد مقترحات في هذه الفئة"
                description="عند توفر نتائج حقيقية وتقييمات لتقارير الدروس، يمكنك توليد مقترحات واضحة للموافقة عليها أو رفضها."
              />
            ) : (
              filteredProposals.map((p) => (
                <div
                  key={p.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-teal-700 dark:text-teal-400">
                      المحرك المستهدف: {p.targetEngine} · {p.confidenceLevel} ({p.dataPointsCount}{' '}
                      نقاط)
                    </span>
                    <span className="font-semibold">الحالة: {p.status}</span>
                  </div>
                  <div className="text-sm space-y-1.5">
                    <div>
                      <strong>الملاحظة:</strong> {p.observation}
                    </div>
                    <div>
                      <strong>الدليل من بياناتي:</strong> {p.evidence}
                    </div>
                    <div>
                      <strong>التغيير المقترح:</strong> {p.proposedChange}
                    </div>
                    <div>
                      <strong>الأثر المتوقع:</strong> {p.expectedImpact}
                    </div>
                    <div className="text-xs text-slate-500">
                      قبل: {p.impactBefore || '—'} {p.impactAfter ? `· بعد: ${p.impactAfter}` : ''}
                    </div>
                  </div>

                  {p.status === 'معلق' && (
                    <div className="flex items-center gap-2 pt-1">
                      <button
                        type="button"
                        disabled={p.confidenceLevel === 'ثقة منخفضة'}
                        onClick={async () => {
                          try {
                            await approveProposalWithPromptSnapshot({
                              proposal: p,
                              existingPromptVersions: workspace.promptVersions,
                            });
                            await onRefresh();
                            onToast('تم اعتماد المقترح وحفظ نسخة البرومبت الجديدة.', 'success');
                          } catch (err) {
                            onToast(err instanceof Error ? err.message : 'تعذر التطبيق.', 'error');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-40 cursor-pointer"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>موافقة وتطبيق</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await rejectProposal(p.id);
                          await onRefresh();
                          onToast('تم رفض المقترح.', 'info');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-xs font-semibold min-h-[40px] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>رفض</span>
                      </button>
                    </div>
                  )}
                </div>
              ))
            )}
          </div>

          {/* Prompt Version History & Rollback */}
          {workspace.promptVersions.length > 0 && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h3 className="text-base font-bold">سجل نسخ البرومبتات (الرجوع بنقرة)</h3>
              <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                {workspace.promptVersions.map((pv) => (
                  <div key={pv.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="font-semibold">
                        {pv.engine} — {pv.version} {pv.active ? '(مفعّلة حالياً)' : ''}
                      </div>
                      <div className="text-xs text-slate-500">{pv.reason}</div>
                    </div>
                    {!pv.active && (
                      <button
                        type="button"
                        onClick={async () => {
                          await rollbackPromptVersion({
                            targetVersion: pv,
                            allVersions: workspace.promptVersions,
                          });
                          await onRefresh();
                          onToast(`تم الرجوع إلى النسخة ${pv.version}.`, 'success');
                        }}
                        className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>رجوع لهذه النسخة</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
