import { useEffect, useMemo, useState, type ChangeEvent } from 'react';
import {
  AlertCircle,
  Award,
  Camera,
  CheckCircle2,
  Clock,
  HelpCircle,
  Loader2,
  Play,
  RotateCcw,
  Send,
} from 'lucide-react';
import {
  canStartBlindTesting,
  generateVerifiedQuestion,
  gradeAndRecordAttempt,
  transcribeHandwrittenAnswer,
  type AttemptGradingResult,
  type GeneratedBlindQuestion,
} from '../engines/training/trainingEngine';
import type { AttemptDoc, LessonDoc, WorkspaceSnapshot } from '../shared/firestore/repository';
import { EmptyState } from '../shared/ui/FeedbackUi';
import { MathText } from '../shared/ui/MathText';

interface TrainingPageProps {
  workspace: WorkspaceSnapshot;
  initialLessonId?: string;
  initialTab?: 'practice' | 'blind' | 'errors';
  onOpenLesson: (lessonId: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type TrainingTab = 'practice' | 'blind' | 'errors';
type BlindModeOption = 'سؤال مفرد' | 'تمرين كامل' | 'فرض' | 'وطني';

interface ActiveExerciseSession {
  mode: 'تدريب' | 'أعمى' | 'امتحان كامل';
  blindOption?: BlindModeOption;
  lesson: LessonDoc;
  questionRef: string;
  questionKind: 'حقيقي' | 'مولد';
  promptText: string;
  latex: string[];
  figuresDescription: string[];
  maxScore: number;
  expectedSeconds: number;
  officialAnswerHint?: string;
  timerMandatory: boolean;
  reviewingOpenAttempt?: AttemptDoc;
}

export default function TrainingPage({
  workspace,
  initialLessonId,
  initialTab = 'practice',
  onOpenLesson,
  onRefresh,
  onToast,
}: TrainingPageProps) {
  const [tab, setTab] = useState<TrainingTab>(initialTab);
  const activeLessons = useMemo(
    () => workspace.lessons.filter((l) => l.deletedAt === 0),
    [workspace.lessons],
  );
  const [selectedLessonId, setSelectedLessonId] = useState<string>(
    initialLessonId || activeLessons[0]?.id || '',
  );
  const [blindOption, setBlindOption] = useState<BlindModeOption>('سؤال مفرد');
  const [useTimerInPractice, setUseTimerInPractice] = useState(false);

  const [session, setSession] = useState<ActiveExerciseSession | null>(null);
  const [answerText, setAnswerText] = useState('');
  const [pendingOcrText, setPendingOcrText] = useState<string | null>(null);
  const [ocrUnclear, setOcrUnclear] = useState<string[]>([]);
  const [usedHint, setUsedHint] = useState(false);
  const [showHintBox, setShowHintBox] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [loadingGen, setLoadingGen] = useState(false);
  const [loadingOcr, setLoadingOcr] = useState(false);
  const [loadingGrade, setLoadingGrade] = useState(false);
  const [gradingResult, setGradingResult] = useState<AttemptGradingResult | null>(null);
  const [justMasteredLesson, setJustMasteredLesson] = useState<LessonDoc | null>(null);

  useEffect(() => {
    if (initialLessonId) setSelectedLessonId(initialLessonId);
  }, [initialLessonId]);

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    if (!session || gradingResult) return;
    if (!session.timerMandatory && !useTimerInPractice) return;
    const id = window.setInterval(() => {
      setElapsedSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [session, gradingResult, useTimerInPractice]);

  const selectedLesson = activeLessons.find((l) => l.id === selectedLessonId) || activeLessons[0];

  const openErrorAttempts = useMemo(
    () =>
      workspace.attempts
        .filter((a) => a.status === 'مفتوح')
        .sort((a, b) => a.nextReviewAt - b.nextReviewAt),
    [workspace.attempts],
  );

  function formatTimer(totalSec: number): string {
    const mins = Math.floor(totalSec / 60);
    const secs = totalSec % 60;
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }

  function resetRunner() {
    setSession(null);
    setAnswerText('');
    setPendingOcrText(null);
    setOcrUnclear([]);
    setUsedHint(false);
    setShowHintBox(false);
    setElapsedSec(0);
    setGradingResult(null);
  }

  function startRealPracticeQuestion() {
    if (!selectedLesson) return;
    const realQs = workspace.questions.filter(
      (q) => q.deletedAt === 0 && q.confirmed && q.readable && q.lessonId === selectedLesson.id,
    );
    if (realQs.length === 0) {
      onToast('لا توجد أسئلة حقيقية مؤكدة لهذا الدرس بعد — يمكنك توليد سؤال تدريبي من الخريطة.', 'info');
      return;
    }
    const picked = realQs[Math.floor(Math.random() * realQs.length)];
    const sol = workspace.solutions.find((s) => s.questionId === picked.id);

    resetRunner();
    setSession({
      mode: 'تدريب',
      lesson: selectedLesson,
      questionRef: `${picked.sourceFile} (ص ${picked.sourcePage}) — ت${picked.exerciseNo} س${picked.subNo}`,
      questionKind: 'حقيقي',
      promptText: picked.originalText,
      latex: picked.latex,
      figuresDescription: picked.figuresDescription,
      maxScore: picked.points || 2,
      expectedSeconds: Math.max(300, Math.round((picked.points || 2) * 300)),
      officialAnswerHint: sol?.modelAnswer || sol?.officialText || undefined,
      timerMandatory: false,
    });
  }

  async function startGeneratedSession(params: {
    mode: 'تدريب' | 'أعمى' | 'امتحان كامل';
    lesson: LessonDoc;
    blindOpt?: BlindModeOption;
    reviewAttempt?: AttemptDoc;
  }) {
    const { mode, lesson, blindOpt, reviewAttempt } = params;
    if (mode !== 'تدريب' && !canStartBlindTesting(lesson) && !reviewAttempt) {
      onToast('لا تبدأ المرحلة 7 (الاختبار الأعمى) قبل إكمال المرحلة 6 (بناء القدرة).', 'error');
      return;
    }

    setLoadingGen(true);
    resetRunner();
    try {
      const lessonMap = workspace.lessonMaps
        .filter((m) => m.lessonId === lesson.id)
        .sort((a, b) => b.version - a.version)[0];
      const scoringGuide = workspace.analyses.find(
        (a) => a.lessonId === lesson.id && a.engine === 'corrections',
      );

      const modeDesc = reviewAttempt
        ? `إعادة اختبار نقطة ضعف بصياغة مختلفة: ${reviewAttempt.errorReason}`
        : blindOpt || 'تدريب موجه من الخريطة';

      const generated: GeneratedBlindQuestion = await generateVerifiedQuestion({
        lesson,
        lessonMap,
        scoringGuide,
        targetSkill: reviewAttempt ? reviewAttempt.errorTypes.join('، ') : undefined,
        difficultyBias: blindOpt === 'وطني' || blindOpt === 'فرض' ? 'متقدم' : 'متوسط',
        modeLabel: modeDesc,
        generatorModel: workspace.settings.models.training || 'gemini-4-hydrogen',
        auditorModel: workspace.settings.models.auditor || 'gemini-4-hydrogen',
      });

      const defaultSec =
        blindOpt === 'وطني'
          ? 180 * 60
          : blindOpt === 'فرض'
            ? 120 * 60
            : Math.max(300, generated.expectedMinutes * 60);

      setSession({
        mode,
        blindOption: blindOpt,
        lesson,
        questionRef: `${generated.label} — ${generated.targetSkill}`,
        questionKind: 'مولد',
        promptText: generated.promptText,
        latex: generated.latex,
        figuresDescription: generated.figuresDescription,
        maxScore: generated.maxScore,
        expectedSeconds: defaultSec,
        officialAnswerHint: generated.modelAnswer,
        timerMandatory: blindOpt === 'فرض' || blindOpt === 'وطني' || mode !== 'تدريب',
        reviewingOpenAttempt: reviewAttempt,
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر توليد السؤال المتحقق منه.', 'error');
    } finally {
      setLoadingGen(false);
    }
  }

  async function handleHandwritingUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !session) return;
    setLoadingOcr(true);
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || '').split(',')[1] || '');
        reader.onerror = () => reject(new Error('تعذر قراءة الصورة.'));
        reader.readAsDataURL(file);
      });
      const mimeType =
        file.type === 'image/png'
          ? 'image/png'
          : file.type === 'image/webp'
            ? 'image/webp'
            : 'image/jpeg';

      const ocr = await transcribeHandwrittenAnswer({
        imageBase64: base64,
        mimeType,
        questionText: session.promptText,
        modelName: workspace.settings.models.files || 'gemini-4-hydrogen',
      });

      const combined = [
        ocr.transcribedText,
        ...ocr.latexExpressions.map((l) => `$$${l}$$`),
      ]
        .filter(Boolean)
        .join('\n');

      setPendingOcrText(combined);
      setOcrUnclear(ocr.unclearSegments);
      onToast('تمت قراءة خط اليد — يرجى مراجعة النص وتأكيده قبل التصحيح.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر قراءة صورة الإجابة.', 'error');
    } finally {
      setLoadingOcr(false);
    }
  }

  async function handleSubmitAnswer() {
    if (!session || !answerText.trim()) {
      onToast('اكتب إجابتك أو أكد النص المقروء أولاً.', 'error');
      return;
    }

    setLoadingGrade(true);
    try {
      const scoringGuide = workspace.analyses.find(
        (a) => a.lessonId === session.lesson.id && a.engine === 'corrections',
      );
      const lessonAttempts = workspace.attempts.filter((a) => a.lessonId === session.lesson.id);

      const res = await gradeAndRecordAttempt({
        lesson: session.lesson,
        mode: session.mode,
        questionRef: session.questionRef,
        questionKind: session.questionKind,
        promptText: session.promptText,
        maxScore: session.maxScore,
        expectedSeconds: session.expectedSeconds,
        studentAnswer: answerText.trim(),
        timeSpentSec: elapsedSec,
        usedHint,
        scoringGuide,
        officialAnswerHint: session.officialAnswerHint,
        lessonAttempts,
        settings: workspace.settings,
        reviewingOpenAttempt: session.reviewingOpenAttempt,
      });

      setGradingResult(res.grading);
      if (res.stagesUpdated.stage7 === 'مكتملة' && res.stagesUpdated.stage8 === 'مكتملة') {
        setJustMasteredLesson(session.lesson);
      }
      await onRefresh();
      onToast('تم تصحيح محاولتك بدليل التنقيط وحفظها.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر تصحيح المحاولة.', 'error');
    } finally {
      setLoadingGrade(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">التدريب والاختبار الأعمى</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            حل مستقل بلا تلميح، تصحيح صارم بدليل التنقيط، وإغلاق الأخطاء بالتباعد الزمني.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => {
              resetRunner();
              setTab('practice');
            }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
              tab === 'practice'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            غرفة التدريب (6)
          </button>
          <button
            type="button"
            onClick={() => {
              resetRunner();
              setTab('blind');
            }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
              tab === 'blind'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            الاختبار الأعمى (7)
          </button>
          <button
            type="button"
            onClick={() => {
              resetRunner();
              setTab('errors');
            }}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap cursor-pointer ${
              tab === 'errors'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            مراجعة الأخطاء ({openErrorAttempts.length})
          </button>
        </div>
      </div>

      {/* Mastery Celebration Banner (light & reduced-motion friendly) */}
      {justMasteredLesson && (
        <div className="rounded-2xl border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Award className="w-7 h-7 text-emerald-600 shrink-0 mt-0.5" />
            <div className="space-y-1">
              <h3 className="text-base font-bold text-emerald-900 dark:text-emerald-100">
                تم تحقيق شرط الإتقان لدرس «{justMasteredLesson.name}»
              </h3>
              <p className="text-sm text-emerald-800 dark:text-emerald-200">
                الخطوة النهائية الموصى بها: <strong>العودة إلى الوطنيات لحلّها فعلاً</strong> تحت ضغط الوقت.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenLesson(justMasteredLesson.id)}
            className="rounded-xl bg-emerald-700 text-white px-4 py-2 text-xs font-semibold min-h-[40px] shrink-0 cursor-pointer"
          >
            عرض سجل الوطنيات للدرس
          </button>
        </div>
      )}

      {/* Control Deck when no active session */}
      {!session && tab !== 'errors' && (
        <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-500 mb-1.5">
                اختر الدرس المستهدف
              </label>
              <select
                value={selectedLesson?.id || ''}
                onChange={(e) => setSelectedLessonId(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2.5 text-sm min-h-[44px]"
              >
                {activeLessons.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.subject} — {l.name} (م6: {l.stages.stage6})
                  </option>
                ))}
              </select>
            </div>

            {tab === 'blind' ? (
              <div>
                <label className="block text-xs font-semibold text-slate-500 mb-1.5">
                  وضع الاختبار الأعمى
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['سؤال مفرد', 'تمرين كامل', 'فرض', 'وطني'] as BlindModeOption[]).map((opt) => (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => setBlindOption(opt)}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold min-h-[44px] cursor-pointer ${
                        blindOption === opt
                          ? 'bg-teal-700 text-white border-teal-700'
                          : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800'
                      }`}
                    >
                      {opt}
                    </button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="flex items-end">
                <label className="flex items-center gap-2 text-sm cursor-pointer pb-2">
                  <input
                    type="checkbox"
                    checked={useTimerInPractice}
                    onChange={(e) => setUseTimerInPractice(e.target.checked)}
                  />
                  <span>تفعيل مؤقت اختياري أثناء التدريب</span>
                </label>
              </div>
            )}
          </div>

          {selectedLesson && tab === 'blind' && !canStartBlindTesting(selectedLesson) && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/20 p-3.5 text-xs text-amber-900 dark:text-amber-200">
              المرحلة 7 (الاختبار الأعمى) تتطلب إكمال المرحلة 6 أولاً (إنجاز{' '}
              {workspace.settings.minPracticeAttempts} محاولات تدريب بلا تلميح في غرفة التدريب).
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3 pt-1">
            {tab === 'practice' ? (
              <>
                <button
                  type="button"
                  onClick={startRealPracticeQuestion}
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-5 py-2.5 text-sm font-semibold min-h-[44px] cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  <span>تدريب على سؤال حقيقي من الملفات</span>
                </button>
                <button
                  type="button"
                  disabled={loadingGen || !selectedLesson}
                  onClick={() =>
                    selectedLesson &&
                    startGeneratedSession({ mode: 'تدريب', lesson: selectedLesson })
                  }
                  className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 px-5 py-2.5 text-sm font-semibold min-h-[44px] disabled:opacity-50 cursor-pointer"
                >
                  {loadingGen ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  <span>توليد تمرين جديد من خريطة الدرس</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                disabled={
                  loadingGen ||
                  !selectedLesson ||
                  !canStartBlindTesting(selectedLesson)
                }
                onClick={() =>
                  selectedLesson &&
                  startGeneratedSession({
                    mode: blindOption === 'وطني' || blindOption === 'فرض' ? 'امتحان كامل' : 'أعمى',
                    lesson: selectedLesson,
                    blindOpt: blindOption,
                  })
                }
                className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-6 py-3 text-sm font-semibold min-h-[44px] disabled:opacity-50 cursor-pointer"
              >
                {loadingGen ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                <span>بدء الاختبار الأعمى ({blindOption})</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Error Review Tab (Stage 8) */}
      {tab === 'errors' && !session && (
        <div className="space-y-4">
          {openErrorAttempts.length === 0 ? (
            <EmptyState
              title="لا توجد أخطاء مفتوحة حالياً"
              description="كل الأخطاء إما مغلقة بنجاحين متتاليين بصياغات مختلفة، أو لم تُسجّل أخطاء بعد."
            />
          ) : (
            <div className="space-y-3">
              {openErrorAttempts.map((att) => {
                const lesson = activeLessons.find((l) => l.id === att.lessonId);
                const isDue = att.nextReviewAt <= Date.now();
                return (
                  <div
                    key={att.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="text-xs text-slate-500">
                          {lesson?.name || 'درس'} · النتيجة السابقة: {att.score}/{att.maxScore} ·
                          نجاحات الإغالق: {att.consecutiveSuccesses}/2
                        </div>
                        <h3 className="font-bold text-sm">{att.errorReason || att.questionRef}</h3>
                      </div>
                      <span
                        className={`text-xs font-semibold ${
                          isDue ? 'text-red-600 dark:text-red-400' : 'text-amber-700 dark:text-amber-400'
                        }`}
                      >
                        {isDue
                          ? 'مستحق للمراجعة الآن'
                          : `الموعد القادم: ${new Date(att.nextReviewAt).toLocaleDateString('ar-MA')}`}
                      </span>
                    </div>

                    <div className="text-xs text-slate-600 dark:text-slate-400">
                      التصنيف: {att.errorTypes.join(' · ') || 'مراجعة عامة'}
                    </div>

                    <button
                      type="button"
                      disabled={loadingGen || !lesson}
                      onClick={() =>
                        lesson &&
                        startGeneratedSession({
                          mode: 'أعمى',
                          lesson,
                          blindOpt: 'سؤال مفرد',
                          reviewAttempt: att,
                        })
                      }
                      className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-50 cursor-pointer"
                    >
                      {loadingGen ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
                      <span>إعادة اختبار نقطة الضعف بصياغة جديدة</span>
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Active Session Runner */}
      {session && (
        <div className="space-y-5">
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-slate-800 pb-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 text-xs">
                  <span
                    className={`rounded border px-2 py-0.5 font-semibold ${
                      session.questionKind === 'مولد'
                        ? 'border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300'
                        : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    {session.questionKind === 'مولد' ? 'سؤال مولد (مدقَّق)' : 'سؤال رسمي من المكتبة'}
                  </span>
                  <span className="text-slate-500">{session.lesson.name}</span>
                  <span>·</span>
                  <span className="font-mono-math tabular-nums">{session.maxScore} ن</span>
                </div>
                <div className="text-xs text-slate-500">{session.questionRef}</div>
              </div>

              <div className="flex items-center gap-3">
                {(session.timerMandatory || useTimerInPractice) && (
                  <div className="flex items-center gap-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 px-3 py-1.5 text-sm font-mono-math tabular-nums">
                    <Clock className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                    <span>{formatTimer(elapsedSec)}</span>
                    <span className="text-xs text-slate-500">
                      / {formatTimer(session.expectedSeconds)}
                    </span>
                  </div>
                )}
                <button
                  type="button"
                  onClick={resetRunner}
                  className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  إنهاء الجلسة
                </button>
              </div>
            </div>

            <MathText text={session.promptText} latexList={session.latex} className="text-base" />

            {session.figuresDescription.length > 0 && (
              <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 text-xs text-slate-600 dark:text-slate-400 space-y-1">
                <div className="font-semibold">المعطيات والمنحنيات المرافقة:</div>
                {session.figuresDescription.map((f, i) => (
                  <div key={i}>• {f}</div>
                ))}
              </div>
            )}

            {/* Optional Hint only in Practice Mode */}
            {session.mode === 'تدريب' && !gradingResult && (
              <div>
                {!showHintBox ? (
                  <button
                    type="button"
                    onClick={() => {
                      setUsedHint(true);
                      setShowHintBox(true);
                    }}
                    className="inline-flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>طلب تلميح (يُحتسب كخصم جزئي من النقطة)</span>
                  </button>
                ) : (
                  <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/20 p-3 text-xs">
                    تلميح منهجي: حدد أولاً المعطيات الثابتة في نص السؤال، ثم اكتب القانون العام وحدد شروط تطبيقه قبل التعويض العددي والوحدات.
                  </div>
                )}
              </div>
            )}

            {/* Answer Entry (Typed or Handwriting OCR with mandatory confirmation) */}
            {!gradingResult && (
              <div className="space-y-3 pt-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-sm font-semibold">إجابتك</label>
                  <label className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-800">
                    {loadingOcr ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Camera className="w-3.5 h-3.5" />
                    )}
                    <span>{loadingOcr ? 'جاري قراءة خط اليد...' : 'رفع صورة إجابة مكتوبة بخط اليد'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      className="hidden"
                      onChange={handleHandwritingUpload}
                    />
                  </label>
                </div>

                {pendingOcrText !== null && (
                  <div className="rounded-xl border border-teal-300 dark:border-teal-700 bg-teal-50/50 dark:bg-teal-950/20 p-4 space-y-3">
                    <div className="text-xs font-bold text-teal-900 dark:text-teal-200">
                      مراجعة النص المقروء من خط يدك (أكّده أو صحّحه قبل التصحيح):
                    </div>
                    {ocrUnclear.length > 0 && (
                      <div className="text-xs text-amber-700 dark:text-amber-300">
                        أجزاء غير واضحة: {ocrUnclear.join(' · ')}
                      </div>
                    )}
                    <textarea
                      rows={5}
                      value={pendingOcrText}
                      onChange={(e) => setPendingOcrText(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-3 text-sm"
                    />
                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setPendingOcrText(null)}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs cursor-pointer"
                      >
                        إلغاء
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setAnswerText(pendingOcrText);
                          setPendingOcrText(null);
                        }}
                        className="rounded-lg bg-teal-700 text-white px-4 py-1.5 text-xs font-semibold cursor-pointer"
                      >
                        تأكيد النص المقروء واعتماده للإجابة
                      </button>
                    </div>
                  </div>
                )}

                <textarea
                  rows={6}
                  value={answerText}
                  onChange={(e) => setAnswerText(e.target.value)}
                  placeholder="اكتب خطوات الحل، القانون، التعليل، والتطبيق العددي بالوحدة..."
                  className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3.5 text-sm leading-relaxed"
                />

                <div className="flex justify-end">
                  <button
                    type="button"
                    disabled={loadingGrade || !answerText.trim() || pendingOcrText !== null}
                    onClick={handleSubmitAnswer}
                    className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-6 py-3 text-sm font-semibold min-h-[44px] disabled:opacity-50 cursor-pointer"
                  >
                    {loadingGrade ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Send className="w-4 h-4" />
                    )}
                    <span>{loadingGrade ? 'جاري التصحيح بدليل التنقيط...' : 'تسليم وتصحيح'}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Grading Result (Visible ONLY after submission) */}
          {gradingResult && (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  {gradingResult.score / gradingResult.maxScore >=
                  workspace.settings.masteryThreshold ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-600" />
                  ) : (
                    <AlertCircle className="w-6 h-6 text-amber-600" />
                  )}
                  <h3 className="text-xl font-bold font-mono-math tabular-nums">
                    النقطة: {gradingResult.score} / {gradingResult.maxScore}
                  </h3>
                </div>
                <span className="text-xs text-slate-500 font-mono-math tabular-nums">
                  الزمن المستغرق: {formatTimer(elapsedSec)}
                </span>
              </div>

              <div className="space-y-2">
                <h4 className="text-sm font-bold">تفصيل التنقيط خطوة بخطوة</h4>
                <div className="divide-y divide-slate-100 dark:divide-slate-800 rounded-xl border border-slate-200 dark:border-slate-800">
                  {gradingResult.stepBreakdown.map((st, idx) => (
                    <div key={idx} className="p-3 flex items-start justify-between gap-4 text-sm">
                      <div>
                        <div className="font-semibold">{st.step}</div>
                        <div className="text-xs text-slate-500">{st.reason}</div>
                      </div>
                      <span className="font-mono-math tabular-nums font-bold shrink-0">
                        {st.awarded} / {st.possible}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-sm">
                <div className="rounded-xl bg-emerald-50/60 dark:bg-emerald-950/20 p-3.5">
                  <div className="text-xs font-bold text-emerald-800 dark:text-emerald-300 mb-1">
                    ما أخذت عليه النقط:
                  </div>
                  <p>{gradingResult.whatEarnedPoints}</p>
                </div>
                <div className="rounded-xl bg-red-50/60 dark:bg-red-950/20 p-3.5">
                  <div className="text-xs font-bold text-red-800 dark:text-red-300 mb-1">
                    ما فقدت عليه النقط ولماذا:
                  </div>
                  <p>{gradingResult.whatLostPoints}</p>
                </div>
                <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3.5">
                  <div className="text-xs font-bold text-slate-700 dark:text-slate-300 mb-1">
                    ما كان سيمنح النقطة كاملة:
                  </div>
                  <p>{gradingResult.whatWouldEarnFullMark}</p>
                </div>
              </div>

              {gradingResult.errorTypes.length > 0 && (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800 bg-amber-50/60 dark:bg-amber-950/20 p-3.5 text-sm space-y-1">
                  <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                    تصنيف الخطأ: {gradingResult.errorTypes.join(' · ')}
                  </div>
                  <p className="text-xs">السبب الجذري: {gradingResult.rootCauseSentence}</p>
                </div>
              )}

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 space-y-2">
                <div className="text-xs font-bold text-slate-500">الجواب النموذجي الكامل:</div>
                <MathText text={gradingResult.modelAnswer} />
              </div>

              <div className="flex justify-end gap-3">
                <button
                  type="button"
                  onClick={resetRunner}
                  className="rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-5 py-2.5 text-sm font-semibold min-h-[44px] cursor-pointer"
                >
                  متابعة تمرين آخر
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
