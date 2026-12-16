import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Loader2,
  Play,
  SkipForward,
  ThumbsDown,
  ThumbsUp,
} from 'lucide-react';
import {
  runCorrectionsAnalysis,
  type ScoringGuideReport,
} from '../engines/corrections/correctionsEngine';
import {
  declareStageBypass,
  runExamsDecomposition,
  runVariationsAnalysis,
  type ExamsDecompositionReport,
  type VariationMapReport,
} from '../engines/exams/examsEngine';
import {
  buildLessonMap,
  canEnterStage5,
  toggleStudyCardUnderstood,
} from '../engines/lessonMap/lessonMapEngine';
import { runNationalsAnalysis, type NationalsReport } from '../engines/nationals/nationalsEngine';
import { getActiveStageNumber } from '../engines/progress/progressEngine';
import {
  createFeedbackRecord,
  type AnalysisDoc,
  type LessonDoc,
  type LessonMapDoc,
  type WorkspaceSnapshot,
} from '../shared/firestore/repository';
import { STAGE_METADATA, type ConfidenceLevel, type EvidenceType } from '../shared/schemas/domain';
import { EvidenceBadge } from '../shared/ui/EvidenceBadge';
import { EmptyState, type SourceDrawerTarget } from '../shared/ui/FeedbackUi';
import { MathText } from '../shared/ui/MathText';
import { StageBar8 } from '../shared/ui/StageBar8';

interface LessonDetailPageProps {
  lesson: LessonDoc;
  workspace: WorkspaceSnapshot;
  onBack: () => void;
  onStartTraining: (lessonId: string, mode: 'تدريب' | 'أعمى') => void;
  onOpenSource: (target: SourceDrawerTarget) => void;
  onPromptRealResultGate: () => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type ReportTab = 'nationals' | 'years' | 'exams' | 'variations' | 'corrections' | 'map';

export default function LessonDetailPage({
  lesson,
  workspace,
  onBack,
  onStartTraining,
  onOpenSource,
  onPromptRealResultGate,
  onRefresh,
  onToast,
}: LessonDetailPageProps) {
  const activeStageNum = getActiveStageNumber(lesson);
  const activeStageMeta = STAGE_METADATA.find((s) => s.number === activeStageNum);
  const [tab, setTab] = useState<ReportTab>(
    activeStageNum === 1
      ? 'nationals'
      : activeStageNum === 2
        ? 'exams'
        : activeStageNum === 3
          ? 'variations'
          : activeStageNum === 4
            ? 'corrections'
            : 'map',
  );
  const [runningTask, setRunningTask] = useState<string | null>(null);
  const [selectedMapVersionIdx, setSelectedMapVersionIdx] = useState(0);
  const [collapsedLayers, setCollapsedLayers] = useState<Record<string, boolean>>({});
  const [feedbackReason, setFeedbackReason] = useState('');
  const [feedbackTargetId, setFeedbackTargetId] = useState<string | null>(null);

  const lessonQuestions = useMemo(
    () =>
      workspace.questions
        .filter((q) => q.deletedAt === 0 && q.confirmed && q.lessonId === lesson.id)
        .sort((a, b) => b.sourceYear - a.sourceYear || a.sourcePage - b.sourcePage),
    [workspace.questions, lesson.id],
  );

  const analysesForLesson = useMemo(
    () => workspace.analyses.filter((a) => a.lessonId === lesson.id),
    [workspace.analyses, lesson.id],
  );

  const latestByEngine = useMemo(() => {
    const map: Partial<Record<'nationals' | 'exams' | 'variations' | 'corrections', AnalysisDoc>> =
      {};
    for (const a of analysesForLesson) {
      map[a.engine] = a;
    }
    return map;
  }, [analysesForLesson]);

  const lessonMaps = useMemo(
    () =>
      workspace.lessonMaps
        .filter((m) => m.lessonId === lesson.id)
        .sort((a, b) => b.version - a.version),
    [workspace.lessonMaps, lesson.id],
  );
  const activeMap: LessonMapDoc | undefined = lessonMaps[selectedMapVersionIdx] || lessonMaps[0];
  const latestMap = lessonMaps[0];

  const toMillis = (ts: unknown): number => {
    if (!ts) return 0;
    if (typeof ts === 'number') return ts;
    if (typeof ts === 'object' && ts !== null) {
      const obj = ts as { toMillis?: () => number; seconds?: number };
      if (typeof obj.toMillis === 'function') return obj.toMillis();
      if (typeof obj.seconds === 'number') return obj.seconds * 1000;
    }
    if (typeof ts === 'string') {
      const parsed = Date.parse(ts);
      return Number.isNaN(parsed) ? 0 : parsed;
    }
    return 0;
  };

  const hasNewerInputsForMap = useMemo(() => {
    if (!latestMap) return false;
    const mapMs = toMillis(latestMap.createdAt);
    if (mapMs === 0) return false;
    const newerQuestion = lessonQuestions.some((q) => toMillis(q.createdAt) > mapMs);
    const newerAnalysis = analysesForLesson.some((a) => toMillis(a.createdAt) > mapMs);
    return newerQuestion || newerAnalysis;
  }, [latestMap, lessonQuestions, analysesForLesson]);

  const realUncoveredNotes = useMemo(
    () =>
      workspace.realResults.filter(
        (r) =>
          r.uncoveredCompetencyNote.trim().length > 0 &&
          (r.lessonIds.includes(lesson.id) || (r.lessonIds.length === 0 && r.subject === lesson.subject)),
      ),
    [workspace.realResults, lesson.id, lesson.subject],
  );

  const nationalsReport = latestByEngine.nationals?.content as NationalsReport | undefined;
  const examsReport = latestByEngine.exams?.content as ExamsDecompositionReport | undefined;
  const variationsReport = latestByEngine.variations?.content as VariationMapReport | undefined;
  const scoringReport = latestByEngine.corrections?.content as ScoringGuideReport | undefined;

  const readyForStage5 = canEnterStage5(lesson);

  async function handleRunPrimaryAction() {
    if (activeStageNum === 1) {
      setTab('nationals');
      await executeStage1();
    } else if (activeStageNum === 2) {
      setTab('exams');
      await executeStage2();
    } else if (activeStageNum === 3) {
      setTab('variations');
      await executeStage3();
    } else if (activeStageNum === 4) {
      setTab('corrections');
      await executeStage4();
    } else if (activeStageNum === 5) {
      setTab('map');
      if (!activeMap) {
        await executeStage5();
      }
    } else if (activeStageNum === 6) {
      onStartTraining(lesson.id, 'تدريب');
    } else {
      onStartTraining(lesson.id, 'أعمى');
    }
  }

  async function executeStage1() {
    setRunningTask('stage1');
    try {
      await runNationalsAnalysis({
        lesson,
        questions: workspace.questions,
        exams: workspace.exams,
        modelName: workspace.settings.models.nationals || 'gemini-4-hydrogen',
      });
      await onRefresh();
      onToast('اكتمل تحليل الوطنيات للدرس.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر تشغيل تحليل الوطنيات.', 'error');
    } finally {
      setRunningTask(null);
    }
  }

  async function executeStage2() {
    setRunningTask('stage2');
    try {
      await runExamsDecomposition({
        lesson,
        questions: workspace.questions,
        exams: workspace.exams,
        nationalsAnalysis: latestByEngine.nationals,
        modelName: workspace.settings.models.exams || 'gemini-4-hydrogen',
      });
      await onRefresh();
      onToast('اكتمل تفكيك الفروض ومقارنتها بالوطني.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر تحليل الفروض.', 'error');
    } finally {
      setRunningTask(null);
    }
  }

  async function executeStage3() {
    setRunningTask('stage3');
    try {
      await runVariationsAnalysis({
        lesson,
        questions: workspace.questions,
        modelName: workspace.settings.models.variations || 'gemini-4-hydrogen',
      });
      await onRefresh();
      onToast('اكتملت خريطة الصياغات والتحويلات.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر تحليل الصياغات.', 'error');
    } finally {
      setRunningTask(null);
    }
  }

  async function executeStage4() {
    setRunningTask('stage4');
    try {
      await runCorrectionsAnalysis({
        lesson,
        questions: workspace.questions,
        solutions: workspace.solutions,
        modelName: workspace.settings.models.corrections || 'gemini-4-hydrogen',
      });
      await onRefresh();
      onToast('تم استخراج دليل التنقيط الحرفي.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر بناء دليل التنقيط.', 'error');
    } finally {
      setRunningTask(null);
    }
  }

  async function executeStage5() {
    setRunningTask('stage5');
    try {
      const res = await buildLessonMap({
        lesson,
        analyses: workspace.analyses,
        existingMaps: workspace.lessonMaps,
        modelName: workspace.settings.models.lessonMap || 'gemini-4-hydrogen',
      });
      await onRefresh();
      onToast(`تم بناء خريطة الدرس (الإصدار ${res.version}).`, 'success');
      onPromptRealResultGate();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر بناء خريطة الدرس.', 'error');
    } finally {
      setRunningTask(null);
    }
  }

  async function handleBypass(stageKey: 'stage1' | 'stage2' | 'stage3' | 'stage4') {
    await declareStageBypass(lesson, stageKey);
    await onRefresh();
    onToast('تم تسجيل تجاوز المرحلة بإقرارك الصريح.', 'info');
  }

  async function handleRateAnalysis(analysisId: string, rating: 'مفيد' | 'غير دقيق' | 'ناقص') {
    if (rating !== 'مفيد' && feedbackTargetId !== analysisId) {
      setFeedbackTargetId(analysisId);
      return;
    }
    await createFeedbackRecord({
      analysisId,
      rating,
      reason: feedbackReason.trim(),
    });
    setFeedbackTargetId(null);
    setFeedbackReason('');
    await onRefresh();
    onToast('تم حفظ تقييمك لتحسين دقة التحليل لاحقاً.', 'success');
  }

  function renderFeedbackBar(analysis?: AnalysisDoc) {
    if (!analysis) return null;
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <span className="text-slate-600 dark:text-slate-400">
          تقييم جودة هذا التقرير (النسخة {analysis.promptVersion}):
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => handleRateAnalysis(analysis.id, 'مفيد')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 cursor-pointer"
          >
            <ThumbsUp className="w-3.5 h-3.5 text-emerald-600" />
            <span>مفيد</span>
          </button>
          <button
            type="button"
            onClick={() => handleRateAnalysis(analysis.id, 'ناقص')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 hover:bg-amber-50 dark:hover:bg-amber-950/30 cursor-pointer"
          >
            <span>ناقص</span>
          </button>
          <button
            type="button"
            onClick={() => handleRateAnalysis(analysis.id, 'غير دقيق')}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
          >
            <ThumbsDown className="w-3.5 h-3.5 text-red-600" />
            <span>غير دقيق</span>
          </button>
        </div>

        {feedbackTargetId === analysis.id && (
          <div className="w-full flex items-center gap-2 pt-2">
            <input
              type="text"
              value={feedbackReason}
              onChange={(e) => setFeedbackReason(e.target.value)}
              placeholder="ما السبب تحديداً؟ (اختياري)"
              className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5"
            />
            <button
              type="button"
              onClick={() => handleRateAnalysis(analysis.id, 'ناقص')}
              className="rounded-lg bg-teal-700 text-white px-3 py-1.5 font-semibold cursor-pointer"
            >
              إرسال
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header & Single Prominent CTA */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
          >
            <ArrowRight className="w-3.5 h-3.5" />
            <span>العودة إلى قائمة الدروس</span>
          </button>
          <h1 className="text-2xl font-bold tracking-tight">{lesson.name}</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {lesson.subject} · المرحلة الحالية:{' '}
            <strong>
              {activeStageNum}. {activeStageMeta?.title}
            </strong>{' '}
            ({activeStageMeta?.completionRule})
          </p>
        </div>

        <button
          type="button"
          disabled={Boolean(runningTask)}
          onClick={handleRunPrimaryAction}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-6 py-3 text-sm font-semibold min-h-[44px] disabled:opacity-60 shrink-0 cursor-pointer"
        >
          {runningTask ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
          <span>
            {activeStageNum <= 5
              ? `تابع: ${activeStageMeta?.title}`
              : activeStageNum === 6
                ? 'تابع: غرفة التدريب'
                : 'تابع: الاختبار الأعمى'}
          </span>
        </button>
      </div>

      {/* 8-Stage Bar */}
      <StageBar8
        stages={lesson.stages}
        activeStageNumber={activeStageNum}
        onSelectStage={(num) => {
          if (num === 1) setTab('nationals');
          else if (num === 2) setTab('exams');
          else if (num === 3) setTab('variations');
          else if (num === 4) setTab('corrections');
          else if (num === 5) setTab('map');
          else if (num === 6) onStartTraining(lesson.id, 'تدريب');
          else onStartTraining(lesson.id, 'أعمى');
        }}
      />

      {/* Tabs */}
      <div className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800 overflow-x-auto">
        {(
          [
            ['nationals', '1. تقرير الوطنيات'],
            ['years', 'سجل السنوات'],
            ['exams', '2. تقرير الفروض'],
            ['variations', '3. تقرير الصياغات'],
            ['corrections', '4. دليل التنقيط'],
            ['map', '5. خريطة الدرس'],
          ] as Array<[ReportTab, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setTab(key)}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              tab === key
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Tab 1: Nationals Report */}
      {tab === 'nationals' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">تقرير الهندسة العكسية للوطنيات</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={Boolean(runningTask)}
                onClick={executeStage1}
                className="rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-60 cursor-pointer"
              >
                {runningTask === 'stage1' ? 'جاري التحليل...' : 'تشغيل / تحديث تحليل الوطنيات'}
              </button>
              {lesson.stages.stage1 === 'لم تبدأ' && (
                <button
                  type="button"
                  onClick={() => handleBypass('stage1')}
                  className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs min-h-[40px] cursor-pointer"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                  <span>تجاوز بإقراري</span>
                </button>
              )}
            </div>
          </div>

          {!nationalsReport ? (
            <EmptyState
              title="لم يُنشأ تقرير الوطنيات بعد"
              description="تأكد من رفع وتأكيد أسئلة الوطنيات الخاصة بهذا الدرس في المكتبة ثم اضغط «تشغيل تحليل الوطنيات»."
              actionLabel="تشغيل تحليل الوطنيات"
              onAction={executeStage1}
            />
          ) : (
            <div className="space-y-5">
              {renderFeedbackBar(latestByEngine.nationals)}

              {(
                [
                  ['1. التكرار عبر السنوات والدورات', nationalsReport.frequency],
                  ['2. البنية والمهارات الكامنة', nationalsReport.structure],
                  ['3. توظيف المعرفة والقوانين', nationalsReport.knowledgeUsage],
                  ['4. أنواع المشكلات', nationalsReport.problemTypes],
                  ['5. الحدود (ما لا يُستنتج من المعطيات)', nationalsReport.limits],
                  ['7. الكفايات غير المغطاة بما يكفي', nationalsReport.uncoveredCompetencies],
                ] as const
              ).map(([sectionTitle, items]) => (
                <div
                  key={sectionTitle}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
                >
                  <h3 className="text-base font-bold">{sectionTitle}</h3>
                  {items.length === 0 ? (
                    <p className="text-sm text-slate-500">غير موجود في الملفات المرفوعة.</p>
                  ) : (
                    <div className="space-y-3 divide-y divide-slate-100 dark:divide-slate-800">
                      {items.map((item, idx) => {
                        const firstRef = item.references[0];
                        return (
                          <div key={idx} className="pt-3 first:pt-0 space-y-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="font-semibold text-sm">{item.title}</div>
                              <span className="text-xs text-slate-500">{item.timeScope}</span>
                            </div>
                            <div className="text-sm text-slate-700 dark:text-slate-300">
                              <MathText text={item.detail} />
                            </div>
                            <EvidenceBadge
                              evidenceType={item.evidenceType}
                              confidence={item.confidence}
                              sourceLabel={
                                firstRef
                                  ? `${firstRef.sourceFile} (${firstRef.year} · ص ${firstRef.page})`
                                  : undefined
                              }
                              onOpenSource={
                                firstRef
                                  ? () =>
                                      onOpenSource({
                                        sourceFile: firstRef.sourceFile,
                                        year: firstRef.year,
                                        session: firstRef.session,
                                        page: firstRef.page,
                                      })
                                  : undefined
                              }
                            />
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              ))}

              {/* 6. Weights table */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h3 className="text-base font-bold">6. وزن الدرس في الوطنيات</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-right">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <tr>
                        <th className="py-2 px-3">السنة</th>
                        <th className="py-2 px-3">الدورة</th>
                        <th className="py-2 px-3">النقط</th>
                        <th className="py-2 px-3">المصدر</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {nationalsReport.weights.map((w, idx) => (
                        <tr key={idx}>
                          <td className="py-2 px-3 font-mono-math tabular-nums">{w.year}</td>
                          <td className="py-2 px-3">{w.session}</td>
                          <td className="py-2 px-3 font-mono-math tabular-nums font-semibold">
                            {w.points} ن
                          </td>
                          <td className="py-2 px-3">
                            <button
                              type="button"
                              onClick={() =>
                                onOpenSource({
                                  sourceFile: w.sourceFile,
                                  year: w.year,
                                  session: w.session,
                                  page: w.page,
                                })
                              }
                              className="text-teal-700 dark:text-teal-400 hover:underline text-xs cursor-pointer"
                            >
                              {w.sourceFile} (ص {w.page})
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Years Archive Tab */}
      {tab === 'years' && (
        <div className="space-y-4">
          <h2 className="text-lg font-bold">سجل السنوات والأسئلة المؤكدة لهذا الدرس</h2>
          {lessonQuestions.length === 0 ? (
            <EmptyState
              title="لا توجد أسئلة مؤكدة لهذا الدرس"
              description="أكد استخراج الأسئلة من تبويب «مراجعة الاستخراج» في المكتبة لتظهر هنا بمصدرها."
            />
          ) : (
            <div className="space-y-3">
              {lessonQuestions.map((q) => (
                <div
                  key={q.id}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500 tabular-nums">
                    <span>
                      <strong className="text-slate-900 dark:text-slate-100">
                        {q.sourceYear} · {q.sourceSession}
                      </strong>{' '}
                      — التمرين {q.exerciseNo} السؤال {q.subNo} · {q.points} ن · {q.skill}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenSource({
                          sourceFile: q.sourceFile,
                          year: q.sourceYear,
                          session: q.sourceSession,
                          page: q.sourcePage,
                          excerpt: q.originalText,
                        })
                      }
                      className="text-teal-700 dark:text-teal-400 font-semibold hover:underline cursor-pointer"
                    >
                      {q.sourceFile} (ص {q.sourcePage})
                    </button>
                  </div>
                  <MathText text={q.originalText} latexList={q.latex} />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Class Exams Decomposition */}
      {tab === 'exams' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">تقرير الفروض (المكبّر الداخلي للدرس)</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={Boolean(runningTask)}
                onClick={executeStage2}
                className="rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-60 cursor-pointer"
              >
                {runningTask === 'stage2' ? 'جاري التحليل...' : 'تحليل الفروض'}
              </button>
              <button
                type="button"
                onClick={() => handleBypass('stage2')}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs min-h-[40px] cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>تصريح بغياب الفروض</span>
              </button>
            </div>
          </div>

          {!examsReport ? (
            <EmptyState
              title="لم يُحلل أي فرض لهذا الدرس بعد"
              description="ارفع فرضاً محروساً واحداً على الأقل أو صرّح بغياب الفروض إذا أردت المتابعة."
            />
          ) : (
            <div className="space-y-5">
              {renderFeedbackBar(latestByEngine.exams)}

              <div className="space-y-3">
                {examsReport.decomposedSkills.map((sk, idx) => (
                  <div
                    key={idx}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-bold text-base">{sk.skill}</h3>
                      <span className="text-xs font-mono-math tabular-nums text-slate-500">
                        {sk.difficultyLevel} · الصعوبة {sk.difficultyScore}/10
                      </span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-sm">
                      <div>
                        <div className="text-xs font-semibold text-slate-500 mb-1">المتطلبات المسبقة</div>
                        <ul className="list-disc pr-4 space-y-1">
                          {sk.prerequisites.map((p, i) => (
                            <li key={i}>{p}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <div className="text-xs font-semibold text-slate-500 mb-1">الشروط</div>
                        <ul className="list-disc pr-4 space-y-1">
                          {sk.conditions.map((c, i) => (
                            <li key={i}>{c}</li>
                          ))}
                        </ul>
                      </div>
                      <div>
                        <div className="text-xs font-semibold text-slate-500 mb-1">مراحل الحل</div>
                        <ol className="list-decimal pr-4 space-y-1">
                          {sk.solvingSteps.map((st, i) => (
                            <li key={i}>{st}</li>
                          ))}
                        </ol>
                      </div>
                    </div>
                    <EvidenceBadge
                      evidenceType={sk.evidenceType}
                      confidence={sk.confidence}
                      sourceLabel={
                        sk.references[0]
                          ? `${sk.references[0].sourceFile} (ص ${sk.references[0].page})`
                          : undefined
                      }
                      onOpenSource={
                        sk.references[0]
                          ? () =>
                              onOpenSource({
                                sourceFile: sk.references[0].sourceFile,
                                year: new Date().getFullYear(),
                                session: '',
                                page: sk.references[0].page,
                              })
                          : undefined
                      }
                    />
                  </div>
                ))}
              </div>

              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h3 className="font-bold text-base">مقارنة الفروض بالوطني</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm text-right">
                    <thead className="border-b border-slate-200 dark:border-slate-800 text-xs text-slate-500">
                      <tr>
                        <th className="py-2 px-3">المحور</th>
                        <th className="py-2 px-3">في الفروض</th>
                        <th className="py-2 px-3">في الوطني</th>
                        <th className="py-2 px-3">الطبقة الداخلية المكشوفة</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                      {examsReport.comparisonTable.map((row, idx) => (
                        <tr key={idx}>
                          <td className="py-2.5 px-3 font-semibold">{row.aspect}</td>
                          <td className="py-2.5 px-3">{row.inExams}</td>
                          <td className="py-2.5 px-3">{row.inNationals}</td>
                          <td className="py-2.5 px-3 text-teal-800 dark:text-teal-300">
                            {row.internalLayerRevealed}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Variation Analysis */}
      {tab === 'variations' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">خريطة الصياغات والتحويلات</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={Boolean(runningTask)}
                onClick={executeStage3}
                className="rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-60 cursor-pointer"
              >
                {runningTask === 'stage3' ? 'جاري التحليل...' : 'تحليل التمارين والصياغات'}
              </button>
              <button
                type="button"
                onClick={() => handleBypass('stage3')}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs min-h-[40px] cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>تصريح بالنقص</span>
              </button>
            </div>
          </div>

          {!variationsReport ? (
            <EmptyState
              title="لم تُبنَ خريطة الصياغات بعد"
              description="تعتمد خريطة الصياغات على الأسئلة والتمارين المؤكدة لفصل الثابت عن المتغير والتحويلات."
            />
          ) : (
            <div className="space-y-4">
              {renderFeedbackBar(latestByEngine.variations)}
              {variationsReport.skillVariations.map((sv, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
                >
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-base font-bold">{sv.skill}</h3>
                    <span className="text-xs font-mono-math tabular-nums text-slate-500">
                      مؤشر الصعوبة: {sv.difficultyIndex}/10
                    </span>
                  </div>

                  <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3.5 text-sm">
                    <div className="text-xs font-bold text-emerald-700 dark:text-emerald-400 mb-1">
                      الثابت (الكفاءة الجوهرية):
                    </div>
                    <MathText text={sv.constantCore} />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                    <div>
                      <div className="text-xs font-bold text-amber-700 dark:text-amber-400 mb-1">
                        المتغيرات (المعطيات والوثائق والسياق):
                      </div>
                      <ul className="list-disc pr-4 space-y-1 text-xs">
                        <li>المعطيات: {sv.variables.givenData.join('، ') || '—'}</li>
                        <li>الوثائق: {sv.variables.documents.join('، ') || '—'}</li>
                        <li>المطلوب: {sv.variables.askedTarget.join('، ') || '—'}</li>
                        <li>الصياغة: {sv.variables.questionPhasing.join('، ') || '—'}</li>
                      </ul>
                    </div>

                    <div>
                      <div className="text-xs font-bold text-slate-600 dark:text-slate-300 mb-1">
                        التحويلات الممكنة مع بقاء الكفاءة:
                      </div>
                      <ul className="list-disc pr-4 space-y-1 text-xs">
                        {sv.transformations.map((tr, i) => (
                          <li key={i}>{tr}</li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {sv.newPossibilities.length > 0 && (
                    <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                      <div className="text-xs font-bold text-sky-700 dark:text-sky-400">
                        احتمالات جديدة ضمن المقرر (اقتراح للتمرن فقط):
                      </div>
                      {sv.newPossibilities.map((np, i) => (
                        <div key={i} className="text-sm flex flex-wrap items-center gap-2">
                          <span className="rounded border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 px-2 py-0.5 text-xs font-semibold text-sky-800 dark:text-sky-300">
                            {np.label}
                          </span>
                          <span>{np.idea}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 4: Corrections & Scoring Guide */}
      {tab === 'corrections' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-lg font-bold">دليل التنقيط الرسمي المستخرج</h2>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={Boolean(runningTask)}
                onClick={executeStage4}
                className="rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-60 cursor-pointer"
              >
                {runningTask === 'stage4' ? 'جاري الاستخراج...' : 'بناء دليل التنقيط'}
              </button>
              <button
                type="button"
                onClick={() => handleBypass('stage4')}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs min-h-[40px] cursor-pointer"
              >
                <SkipForward className="w-3.5 h-3.5" />
                <span>تجاوز بإقراري</span>
              </button>
            </div>
          </div>

          {!scoringReport ? (
            <EmptyState
              title="لا يوجد دليل تنقيط مستخرج بعد"
              description="اربط أسئلة الدرس بتصحيحاتها الرسمية في المكتبة ثم اضغط «بناء دليل التنقيط»."
            />
          ) : (
            <div className="space-y-4">
              {renderFeedbackBar(latestByEngine.corrections)}

              {scoringReport.unconfirmedQuestionsWarning.length > 0 && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/20 p-4 text-xs text-amber-900 dark:text-amber-200 space-y-1">
                  <div className="font-bold">أسئلة «بلا دليل تنقيط» (لم يُربط لها تصحيح مؤكد):</div>
                  {scoringReport.unconfirmedQuestionsWarning.map((w, i) => (
                    <div key={i}>• {w}</div>
                  ))}
                </div>
              )}

              {scoringReport.rules.map((rule, idx) => (
                <div
                  key={idx}
                  className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
                >
                  <h3 className="font-bold text-base">{rule.skillOrQuestionType}</h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
                      <div className="font-semibold text-slate-500 mb-1">اختيار القانون</div>
                      <p>{rule.lawSelectionPoints}</p>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
                      <div className="font-semibold text-slate-500 mb-1">التطبيق العددي</div>
                      <p>{rule.numericalAppPoints}</p>
                    </div>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
                      <div className="font-semibold text-slate-500 mb-1">النتيجة والوحدة</div>
                      <p>{rule.unitAndResultPoints}</p>
                    </div>
                  </div>

                  <div className="text-sm space-y-1">
                    <div>
                      <strong>التبرير والتعليل:</strong> {rule.justificationRequirement}
                    </div>
                    <div>
                      <strong>التفسير العلمي:</strong> {rule.interpretationRequirement}
                    </div>
                    <div>
                      <strong>ترتيب المراحل:</strong> {rule.orderSensitivity}
                    </div>
                  </div>

                  {rule.costlyErrors.length > 0 && (
                    <div className="text-xs text-red-700 dark:text-red-400">
                      <strong>أخطاء تفقد النقط:</strong> {rule.costlyErrors.join(' · ')}
                    </div>
                  )}

                  <div className="rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-800/60 p-3 text-sm">
                    <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300 mb-1">
                      الصيغة النموذجية لجواب بنقطة كاملة:
                    </div>
                    <MathText text={rule.idealFullMarkTemplate} />
                  </div>

                  <EvidenceBadge
                    evidenceType={rule.evidenceType}
                    confidence={rule.confidence}
                    sourceLabel={
                      rule.references[0]
                        ? `${rule.references[0].sourceFile} (ص ${rule.references[0].page})`
                        : undefined
                    }
                    onOpenSource={
                      rule.references[0]
                        ? () =>
                            onOpenSource({
                              sourceFile: rule.references[0].sourceFile,
                              year: new Date().getFullYear(),
                              session: '',
                              page: rule.references[0].page,
                            })
                        : undefined
                    }
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 5: Lesson Map (Stage 5) */}
      {tab === 'map' && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold">خريطة الدرس الموجهة بالغاية (4 طبقات + الدراسة)</h2>
              <p className="text-xs text-slate-500">
                تفتح فقط بعد إكمال المراحل 1 إلى 4 أو تجاوزها بإقرارك.
              </p>
            </div>
            <div className="flex items-center gap-2">
              {lessonMaps.length > 1 && (
                <select
                  value={selectedMapVersionIdx}
                  onChange={(e) => setSelectedMapVersionIdx(Number(e.target.value))}
                  className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs min-h-[40px]"
                >
                  {lessonMaps.map((m, idx) => (
                    <option key={m.id} value={idx}>
                      الإصدار {m.version}
                    </option>
                  ))}
                </select>
              )}
              <button
                type="button"
                disabled={!readyForStage5 || Boolean(runningTask)}
                onClick={executeStage5}
                className="rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-50 cursor-pointer"
              >
                {runningTask === 'stage5'
                  ? 'جاري التجميع...'
                  : activeMap
                    ? 'تحديث الخريطة (إصدار جديد)'
                    : 'بناء خريطة الدرس'}
              </button>
            </div>
          </div>

          {!readyForStage5 ? (
            <EmptyState
              title="المرحلة 5 مقفلة حالياً"
              description="أكمل المراحل 1 إلى 4 (الوطنيات، الفروض، الصياغات، والتصحيح) أو سجّل إقرارك بتجاوز النقص في كل مرحلة غير مكتملة أولاً."
            />
          ) : !activeMap ? (
            <EmptyState
              title="خريطة الدرس جاهزة للإنشاء"
              description="اضغط «بناء خريطة الدرس» لتجميع الطبقات الأربع وخطة الدراسة الموجهة."
              actionLabel="بناء خريطة الدرس الآن"
              onAction={executeStage5}
            />
          ) : (
            <div className="space-y-6">
              {hasNewerInputsForMap && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/20 p-4 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-900 dark:text-amber-200">
                  <span>
                    توفرت أسئلة مؤكدة أو تقارير جديدة بعد إنشاء الإصدار {latestMap?.version} — يُستحسن تحديث خريطة الدرس لنسخة جديدة.
                  </span>
                  <button
                    type="button"
                    disabled={Boolean(runningTask)}
                    onClick={executeStage5}
                    className="rounded-lg bg-amber-700 hover:bg-amber-600 text-white px-3 py-1.5 font-semibold cursor-pointer"
                  >
                    تحديث الخريطة الآن
                  </button>
                </div>
              )}

              {realUncoveredNotes.length > 0 && (
                <div className="rounded-xl border border-rose-200 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/20 p-4 space-y-1.5 text-xs text-rose-900 dark:text-rose-200">
                  <div className="font-bold">كفايات مرصودة من نتائجك الحقيقية أُضيفت للأولوية:</div>
                  {realUncoveredNotes.map((r) => (
                    <div key={r.id}>
                      • {r.uncoveredCompetencyNote} ({r.kind} — {r.date})
                    </div>
                  ))}
                </div>
              )}

              {/* 4 Collapsible Layers */}
              <div className="space-y-3">
                {(
                  [
                    ['constant', '1. الثابت (دليل تاريخي متكرر)'],
                    ['variable', '2. المتغير (تحليل الصياغات)'],
                    ['probable', '3. المحتمل (اختبار الكفاءة بطرق جديدة)'],
                    ['uncovered', '4. غير المغطى (فجوات تستحق التدريب)'],
                  ] as const
                ).map(([layerKey, layerTitle]) => {
                  const items = (activeMap.layers[layerKey] || []) as Array<{
                    title: string;
                    detail: string;
                    evidenceType: EvidenceType;
                    confidence: ConfidenceLevel;
                    references?: Array<{ sourceFile: string; year: number; session: string; page: number }>;
                  }>;
                  const isCollapsed = collapsedLayers[layerKey];

                  return (
                    <div
                      key={layerKey}
                      className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setCollapsedLayers((prev) => ({ ...prev, [layerKey]: !prev[layerKey] }))
                        }
                        className="w-full px-5 py-4 flex items-center justify-between text-right hover:bg-slate-50 dark:hover:bg-slate-800/50 cursor-pointer"
                      >
                        <span className="font-bold text-base">
                          {layerTitle} ({items.length})
                        </span>
                        {isCollapsed ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronUp className="w-4 h-4" />
                        )}
                      </button>

                      {!isCollapsed && (
                        <div className="px-5 pb-5 space-y-3 divide-y divide-slate-100 dark:divide-slate-800">
                          {items.length === 0 ? (
                            <p className="text-sm text-slate-500">لا توجد عناصر في هذه الطبقة.</p>
                          ) : (
                            items.map((item, idx) => {
                              const ref0 = item.references?.[0];
                              return (
                                <div key={idx} className="pt-3 first:pt-0 space-y-2">
                                  <div className="font-semibold text-sm">{item.title}</div>
                                  <MathText text={item.detail} className="text-sm text-slate-700 dark:text-slate-300" />
                                  <EvidenceBadge
                                    evidenceType={item.evidenceType}
                                    confidence={item.confidence}
                                    sourceLabel={
                                      ref0 ? `${ref0.sourceFile} (ص ${ref0.page})` : undefined
                                    }
                                    onOpenSource={
                                      ref0
                                        ? () =>
                                            onOpenSource({
                                              sourceFile: ref0.sourceFile,
                                              year: ref0.year || new Date().getFullYear(),
                                              session: ref0.session || '',
                                              page: ref0.page || 1,
                                            })
                                        : undefined
                                    }
                                  />
                                </div>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Guided Study Section */}
              <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-lg font-bold">قسم الدراسة الموجه (خطة القراءة بالترتيب)</h3>
                    <p className="text-xs text-slate-500">
                      مقروءة ومفهومة: {activeMap.readCardIds.length} /{' '}
                      {activeMap.studySection.elements.length}
                    </p>
                  </div>
                  {lesson.stages.stage5 === 'مكتملة' && (
                    <button
                      type="button"
                      onClick={() => onStartTraining(lesson.id, 'تدريب')}
                      className="rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[40px] cursor-pointer"
                    >
                      الانتقال إلى بناء القدرة (المرحلة 6)
                    </button>
                  )}
                </div>

                <div className="space-y-3">
                  {activeMap.studySection.elements.map((rawEl, idx) => {
                    const el = rawEl as {
                      id: string;
                      kind: string;
                      title: string;
                      content: string;
                      latex?: string[];
                      whyNeeded: string;
                      usageConditions: string;
                      limits: string;
                      pointsWeightHint: string;
                      evidenceType: EvidenceType;
                      confidence: ConfidenceLevel;
                    };
                    const isRead = activeMap.readCardIds.includes(el.id);

                    return (
                      <div
                        key={el.id || idx}
                        className={`rounded-xl border p-4 space-y-3 ${
                          isRead
                            ? 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/30 dark:bg-emerald-950/10'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/50'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="space-y-0.5">
                            <span className="text-xs text-teal-700 dark:text-teal-400 font-semibold">
                              {idx + 1}. {el.kind} · {el.pointsWeightHint}
                            </span>
                            <h4 className="font-bold text-base">{el.title}</h4>
                          </div>

                          <button
                            type="button"
                            onClick={async () => {
                              await toggleStudyCardUnderstood({
                                lesson,
                                map: activeMap,
                                cardId: el.id,
                              });
                              await onRefresh();
                              onToast(isRead ? 'تم إلغاء العلامة.' : 'تم تسجيل «فهمت» على البطاقة.', 'success');
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold min-h-[40px] cursor-pointer ${
                              isRead
                                ? 'bg-emerald-600 text-white'
                                : 'border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800'
                            }`}
                          >
                            <CheckCircle2 className="w-4 h-4" />
                            <span>{isRead ? 'فهمت (مكتمل)' : 'علّم بـ «فهمت»'}</span>
                          </button>
                        </div>

                        <MathText text={el.content} latexList={el.latex} />

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs text-slate-600 dark:text-slate-400 pt-1">
                          <div>
                            <strong>لماذا نحتاجه:</strong> {el.whyNeeded}
                          </div>
                          <div>
                            <strong>شروط الاستعمال:</strong> {el.usageConditions}
                          </div>
                          <div>
                            <strong>حدود الاستعمال:</strong> {el.limits}
                          </div>
                        </div>

                        <EvidenceBadge
                          evidenceType={el.evidenceType}
                          confidence={el.confidence}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
