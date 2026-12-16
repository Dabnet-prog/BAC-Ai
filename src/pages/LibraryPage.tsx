import { useEffect, useMemo, useState, type ChangeEvent, type DragEvent } from 'react';
import {
  AlertTriangle,
  Camera,
  Check,
  CheckCheck,
  EyeOff,
  FileUp,
  Link2,
  Loader2,
  Pencil,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import {
  inferMetadataFromFilename,
  ingestAndExtractFiles,
  type IngestionProgress,
} from '../engines/files/filesEngine';
import {
  confirmQuestionsBatch,
  softDeleteFile,
  updateQuestionReview,
  updateSolutionLink,
  type FileDoc,
  type QuestionDoc,
  type WorkspaceSnapshot,
} from '../shared/firestore/repository';
import { resolvePageImageSrc } from '../shared/firestore/storage';
import type { DifficultyLevel, ExamSession, FileType } from '../shared/schemas/domain';
import { EmptyState } from '../shared/ui/FeedbackUi';
import { MathText } from '../shared/ui/MathText';

interface LibraryPageProps {
  uid: string;
  workspace: WorkspaceSnapshot;
  initialTab?: 'library' | 'review' | 'links';
  openUploadTrigger?: number;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export default function LibraryPage({
  uid,
  workspace,
  initialTab = 'library',
  openUploadTrigger = 0,
  onRefresh,
  onToast,
}: LibraryPageProps) {
  const [tab, setTab] = useState<'library' | 'review' | 'links'>(initialTab);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [displayName, setDisplayName] = useState('');
  const [fileType, setFileType] = useState<FileType>('وطني');
  const [subject, setSubject] = useState(
    workspace.settings.curriculumSubjects[0]?.name || 'الفيزياء والكيمياء',
  );
  const [year, setYear] = useState(new Date().getFullYear());
  const [session, setSession] = useState<ExamSession>('عادية');
  const [needsConfirmMeta, setNeedsConfirmMeta] = useState(false);
  const [ingestion, setIngestion] = useState<IngestionProgress | null>(null);
  const [dragging, setDragging] = useState(false);

  // Review state
  const activeFiles = useMemo(
    () => workspace.files.filter((f) => f.deletedAt === 0),
    [workspace.files],
  );
  const [reviewFileId, setReviewFileId] = useState<string>('');
  const [reviewPage, setReviewPage] = useState<number>(1);
  const [reviewZoom, setReviewZoom] = useState<number>(1);
  const [pageImageSrc, setPageImageSrc] = useState<string | null>(null);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<{
    lessonId: string;
    skill: string;
    points: string;
    difficulty: DifficultyLevel;
    exerciseNo: string;
    subNo: string;
  }>({
    lessonId: 'unassigned',
    skill: '',
    points: '1',
    difficulty: 'متوسط',
    exerciseNo: '1',
    subNo: '1',
  });

  // Solution link editing
  const [linkingSolId, setLinkingSolId] = useState<string | null>(null);
  const [selectedQuestionForLink, setSelectedQuestionForLink] = useState<string>('');

  const availableSubjects = useMemo(() => {
    const fromLessons = workspace.lessons.filter((l) => l.deletedAt === 0).map((l) => l.subject);
    const fromSettings = workspace.settings.curriculumSubjects.map((s) => s.name);
    return Array.from(new Set([...fromLessons, ...fromSettings]));
  }, [workspace.lessons, workspace.settings.curriculumSubjects]);

  useEffect(() => {
    if (openUploadTrigger > 0) {
      setTab('library');
    }
  }, [openUploadTrigger]);

  useEffect(() => {
    if (!reviewFileId && activeFiles.length > 0) {
      setReviewFileId(activeFiles[0].id);
      setReviewPage(1);
    }
  }, [activeFiles, reviewFileId]);

  const currentReviewFile: FileDoc | undefined = activeFiles.find((f) => f.id === reviewFileId);

  useEffect(() => {
    if (!currentReviewFile) {
      setPageImageSrc(null);
      return;
    }
    const urlOrKey = currentReviewFile.pageUrls[reviewPage - 1];
    if (!urlOrKey) {
      setPageImageSrc(null);
      return;
    }
    let cancelled = false;
    resolvePageImageSrc(urlOrKey).then((res) => {
      if (!cancelled) setPageImageSrc(res);
    });
    return () => {
      cancelled = true;
    };
  }, [currentReviewFile, reviewPage]);

  const fileQuestions = useMemo(() => {
    if (!currentReviewFile) return [];
    const fileExams = new Set(
      workspace.exams
        .filter((e) => e.deletedAt === 0 && e.sourceFileId === currentReviewFile.id)
        .map((e) => e.id),
    );
    return workspace.questions.filter(
      (q) =>
        q.deletedAt === 0 &&
        (fileExams.has(q.examId) || q.sourceFile === currentReviewFile.name) &&
        q.sourcePage === reviewPage,
    );
  }, [workspace.exams, workspace.questions, currentReviewFile, reviewPage]);

  const unconfirmedCount = useMemo(
    () => workspace.questions.filter((q) => q.deletedAt === 0 && !q.confirmed).length,
    [workspace.questions],
  );

  const uncertainSolutions = useMemo(
    () =>
      workspace.solutions.filter(
        (s) => s.linkConfidence === 'غير مؤكد' || s.linkConfidence === 'محتمل',
      ),
    [workspace.solutions],
  );

  function handlePickedFiles(filesList: FileList | null) {
    if (!filesList || filesList.length === 0) return;
    const arr = Array.from(filesList);
    setSelectedFiles(arr);
    const first = arr[0];
    const inferred = inferMetadataFromFilename(first.name, availableSubjects);
    setDisplayName(
      arr.length > 1
        ? `${inferred.type}_${inferred.subject}_${inferred.year}_${arr.length}صفحات`
        : first.name.replace(/\.[^.]+$/, ''),
    );
    setFileType(inferred.type);
    setSubject(inferred.subject);
    setYear(inferred.year);
    setSession(inferred.session);
    setNeedsConfirmMeta(inferred.needsConfirmation);
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    handlePickedFiles(e.dataTransfer.files);
  }

  async function startExtraction() {
    if (selectedFiles.length === 0) return;
    try {
      const result = await ingestAndExtractFiles({
        uid,
        selectedFiles,
        metadata: {
          displayName: displayName.trim() || selectedFiles[0].name,
          type: fileType,
          subject,
          year: Number(year) || new Date().getFullYear(),
          session,
        },
        lessons: workspace.lessons,
        existingQuestions: workspace.questions,
        modelName: workspace.settings.models.files || 'gemini-4-hydrogen',
        onProgress: setIngestion,
      });

      setSelectedFiles([]);
      setDisplayName('');
      await onRefresh();
      setReviewFileId(result.fileId);
      setReviewPage(1);
      setTab('review');
      onToast(
        `تم استخراج ${result.questionsCount} سؤالاً و ${result.solutionsCount} تصحيحاً. يرجى المراجعة والتأكيد.`,
        result.warnings.length > 0 ? 'info' : 'success',
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'فشلت معالجة الملف.', 'error');
    } finally {
      setIngestion(null);
    }
  }

  async function handleConfirmQuestion(q: QuestionDoc) {
    await updateQuestionReview(q.id, { confirmed: true });
    await onRefresh();
    onToast('تم تأكيد السؤال بنجاح.', 'success');
  }

  async function handleMarkUnreadable(q: QuestionDoc) {
    await updateQuestionReview(q.id, { readable: !q.readable, confirmed: false });
    await onRefresh();
    onToast(q.readable ? 'تم وسم السؤال «غير مقروء».' : 'تمت إعادة السؤال إلى مقروء للمراجعة.', 'info');
  }

  async function handleConfirmAllForFile() {
    if (!currentReviewFile) return;
    const fileExams = new Set(
      workspace.exams
        .filter((e) => e.deletedAt === 0 && e.sourceFileId === currentReviewFile.id)
        .map((e) => e.id),
    );
    const pendingIds = workspace.questions
      .filter(
        (q) =>
          q.deletedAt === 0 &&
          !q.confirmed &&
          q.readable &&
          (fileExams.has(q.examId) || q.sourceFile === currentReviewFile.name),
      )
      .map((q) => q.id);

    if (pendingIds.length === 0) {
      onToast('كل الأسئلة المقروءة في هذا الملف مؤكدة بالفعل.', 'info');
      return;
    }
    await confirmQuestionsBatch(pendingIds);
    await onRefresh();
    onToast(`تم تأكيد ${pendingIds.length} سؤالاً بعد فحص العينة.`, 'success');
  }

  function startEditQuestion(q: QuestionDoc) {
    setEditingQuestionId(q.id);
    setEditDraft({
      lessonId: q.lessonId,
      skill: q.skill,
      points: String(q.points),
      difficulty: q.difficulty,
      exerciseNo: q.exerciseNo,
      subNo: q.subNo,
    });
  }

  async function saveQuestionEdit(qId: string) {
    await updateQuestionReview(qId, {
      lessonId: editDraft.lessonId,
      skill: editDraft.skill,
      points: Number(editDraft.points) || 0,
      difficulty: editDraft.difficulty,
      exerciseNo: editDraft.exerciseNo,
      subNo: editDraft.subNo,
      confirmed: true,
    });
    setEditingQuestionId(null);
    await onRefresh();
    onToast('تم حفظ التعديل وتأكيد السؤال.', 'success');
  }

  async function handleSoftDeleteFile(file: FileDoc) {
    await softDeleteFile(file.id, Date.now());
    await onRefresh();
    onToast(`نُقل الملف «${file.name}» إلى سلة المحذوفات (30 يوماً).`, 'info');
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">المكتبة ومراجعة الاستخراج</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            مكتبة مركزية واحدة للوطنيات والفروض والتمارين والتصحيحات · لا يدخل سؤال في التحليل قبل تأكيده.
          </p>
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800">
          <button
            type="button"
            onClick={() => setTab('library')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'library'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            المكتبة والرفع ({activeFiles.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('review')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'review'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            مراجعة الاستخراج ({unconfirmedCount})
          </button>
          <button
            type="button"
            onClick={() => setTab('links')}
            className={`px-3.5 py-2 text-xs font-semibold rounded-lg whitespace-nowrap transition-colors cursor-pointer ${
              tab === 'links'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            مراجعة الربط ({uncertainSolutions.length})
          </button>
        </div>
      </div>

      {tab === 'library' && (
        <div className="space-y-6">
          {/* Dropzone & Upload Form */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            className={`rounded-2xl border-2 border-dashed p-6 transition-colors ${
              dragging
                ? 'border-teal-600 bg-teal-50/40 dark:bg-teal-950/20'
                : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900'
            }`}
          >
            <div className="flex flex-col md:flex-row items-center justify-between gap-4">
              <div className="space-y-1 text-center md:text-right">
                <h2 className="text-lg font-bold">إضافة ملف أو تصوير صفحات بالكاميرا</h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  اسحب ملف PDF أو اختر عدة صور لصفحات متتالية ليتم تجميعها واستخراجها بدفعات منظمة.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <label className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2.5 text-sm font-semibold min-h-[44px] cursor-pointer whitespace-nowrap">
                  <FileUp className="w-4 h-4" />
                  <span>اختيار PDF أو صور</span>
                  <input
                    type="file"
                    accept="application/pdf,image/*"
                    multiple
                    className="hidden"
                    onChange={(e: ChangeEvent<HTMLInputElement>) => handlePickedFiles(e.target.files)}
                  />
                </label>
                <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-2.5 text-sm font-medium min-h-[44px] cursor-pointer whitespace-nowrap">
                  <Camera className="w-4 h-4" />
                  <span>كاميرا الهاتف</span>
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    multiple
                    className="hidden"
                    onChange={(e: ChangeEvent<HTMLInputElement>) => handlePickedFiles(e.target.files)}
                  />
                </label>
              </div>
            </div>

            {selectedFiles.length > 0 && (
              <div className="mt-6 pt-5 border-t border-slate-200 dark:border-slate-800 space-y-4">
                <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-400">
                  <span>
                    الملفات المختارة: <strong>{selectedFiles.length}</strong> (
                    {selectedFiles.map((f) => f.name).join('، ')})
                  </span>
                  {needsConfirmMeta && (
                    <span className="text-amber-700 dark:text-amber-400 font-medium">
                      بعض القيم مقترحة — يرجى تأكيدها قبل البدء
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-sm">
                  <div className="lg:col-span-2">
                    <label className="block text-xs text-slate-500 mb-1">اسم السجل</label>
                    <input
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">النوع</label>
                    <select
                      value={fileType}
                      onChange={(e) => setFileType(e.target.value as FileType)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px]"
                    >
                      <option value="وطني">وطني</option>
                      <option value="فرض">فرض</option>
                      <option value="تمرين">تمرين</option>
                      <option value="تصحيح">تصحيح</option>
                      <option value="درس">درس</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-slate-500 mb-1">المادة</label>
                    <select
                      value={subject}
                      onChange={(e) => setSubject(e.target.value)}
                      className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px]"
                    >
                      {availableSubjects.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">السنة</label>
                      <input
                        type="number"
                        value={year}
                        onChange={(e) => setYear(Number(e.target.value))}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2.5 py-2 min-h-[44px] font-mono-math tabular-nums"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-500 mb-1">الدورة</label>
                      <select
                        value={session}
                        onChange={(e) => setSession(e.target.value as ExamSession)}
                        className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-2 py-2 min-h-[44px]"
                      >
                        <option value="عادية">عادية</option>
                        <option value="استدراكية">استدراكية</option>
                        <option value="غير محدد">غير محدد</option>
                      </select>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-end gap-3">
                  <button
                    type="button"
                    onClick={() => setSelectedFiles([])}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm min-h-[44px] cursor-pointer"
                  >
                    إلغاء
                  </button>
                  <button
                    type="button"
                    disabled={Boolean(ingestion)}
                    onClick={startExtraction}
                    className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-5 py-2 text-sm font-semibold min-h-[44px] disabled:opacity-60 cursor-pointer"
                  >
                    {ingestion ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                    <span>{ingestion ? 'جاري الاستخراج...' : 'تأكيد وبدء الاستخراج'}</span>
                  </button>
                </div>
              </div>
            )}

            {ingestion && (
              <div className="mt-4 rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/30 p-4 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium">
                  <span>{ingestion.message}</span>
                  <span className="font-mono-math tabular-nums">
                    {ingestion.processedPages} / {ingestion.totalPages} · متبقي ~{ingestion.estimatedRemainingSec} ث
                  </span>
                </div>
                <div className="h-2 rounded-full bg-teal-100 dark:bg-teal-900 overflow-hidden">
                  <div
                    className="h-full bg-teal-600 transition-all"
                    style={{
                      width: `${Math.round(
                        (ingestion.processedPages / Math.max(1, ingestion.totalPages)) * 100,
                      )}%`,
                    }}
                  />
                </div>
              </div>
            )}
          </div>

          {/* Files List */}
          {activeFiles.length === 0 ? (
            <EmptyState
              title="المكتبة فارغة حالياً"
              description="ارفع أول امتحان وطني أو فرض محروس أو تصحيح لتبدأ المنظومة باستخراج الأسئلة وربطها بالدروس."
            />
          ) : (
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
              {activeFiles.map((f) => (
                <div
                  key={f.id}
                  className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {f.name}
                      </span>
                      <span className="text-xs text-slate-500">
                        {f.type} · {f.subject} · {f.year} · {f.session}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 flex flex-wrap items-center gap-3 tabular-nums">
                      <span>
                        الحالة:{' '}
                        <strong
                          className={
                            f.status === 'مكتمل'
                              ? 'text-emerald-700 dark:text-emerald-400'
                              : f.status === 'فيه تنبيهات'
                                ? 'text-amber-700 dark:text-amber-400'
                                : f.status === 'فشل'
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-teal-700 dark:text-teal-400'
                          }
                        >
                          {f.status}
                        </strong>
                      </span>
                      <span>·</span>
                      <span>
                        الصفحات: {f.processedPages}/{f.pageCount}
                      </span>
                    </div>
                    {f.warnings.length > 0 && (
                      <div className="text-xs text-amber-700 dark:text-amber-400 flex items-start gap-1.5 pt-1">
                        <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{f.warnings.join(' | ')}</span>
                      </div>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setReviewFileId(f.id);
                        setReviewPage(1);
                        setTab('review');
                      }}
                      className="rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold min-h-[40px] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      مراجعة الأسئلة
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSoftDeleteFile(f)}
                      aria-label={`نقل ${f.name} إلى سلة المحذوفات`}
                      className="rounded-xl border border-slate-200 dark:border-slate-700 p-2 text-slate-500 hover:text-red-600 min-h-[40px] min-w-[40px] flex items-center justify-center cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {tab === 'review' && (
        <div className="space-y-4">
          {activeFiles.length === 0 ? (
            <EmptyState
              title="لا توجد ملفات للمراجعة"
              description="ارفع ملف امتحان أولاً من تبويب «المكتبة والرفع» لتظهر صفحاته وأسئلته المستخرجة هنا."
              actionLabel="الانتقال إلى الرفع"
              onAction={() => setTab('library')}
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
                <div className="flex flex-wrap items-center gap-3">
                  <select
                    value={reviewFileId}
                    onChange={(e) => {
                      setReviewFileId(e.target.value);
                      setReviewPage(1);
                    }}
                    className="rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 text-sm min-h-[44px]"
                  >
                    {activeFiles.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name} ({f.pageCount} ص)
                      </option>
                    ))}
                  </select>

                  {currentReviewFile && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={reviewPage <= 1}
                        onClick={() => setReviewPage((p) => Math.max(1, p - 1))}
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs disabled:opacity-40 cursor-pointer"
                      >
                        السابقة
                      </button>
                      <span className="text-xs font-mono-math tabular-nums px-2">
                        ص {reviewPage} / {currentReviewFile.pageCount}
                      </span>
                      <button
                        type="button"
                        disabled={reviewPage >= currentReviewFile.pageCount}
                        onClick={() =>
                          setReviewPage((p) => Math.min(currentReviewFile.pageCount, p + 1))
                        }
                        className="rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs disabled:opacity-40 cursor-pointer"
                      >
                        التالية
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={handleConfirmAllForFile}
                  className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[44px] cursor-pointer"
                >
                  <CheckCheck className="w-4 h-4" />
                  <span>تأكيد الكل بعد فحص العينة</span>
                </button>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
                {/* Original Page Image */}
                <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold">صورة الصفحة الأصلية (صفحة {reviewPage})</h3>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setReviewZoom((z) => Math.max(1, Number((z - 0.25).toFixed(2))))}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                        aria-label="تصغير"
                      >
                        <ZoomOut className="w-4 h-4" />
                      </button>
                      <span className="text-xs font-mono-math tabular-nums w-10 text-center">
                        {Math.round(reviewZoom * 100)}%
                      </span>
                      <button
                        type="button"
                        onClick={() => setReviewZoom((z) => Math.min(2.5, Number((z + 0.25).toFixed(2))))}
                        className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                        aria-label="تكبير"
                      >
                        <ZoomIn className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-[70vh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-2">
                    {pageImageSrc ? (
                      <img
                        src={pageImageSrc}
                        alt={`صفحة ${reviewPage}`}
                        referrerPolicy="no-referrer"
                        style={{ width: `${reviewZoom * 100}%`, maxWidth: 'none' }}
                        className="rounded mx-auto"
                      />
                    ) : (
                      <div className="py-16 text-center text-sm text-slate-500">
                        صورة الصفحة غير متاحة محلياً.
                      </div>
                    )}
                  </div>
                </div>

                {/* Extracted Questions for this page */}
                <div className="space-y-4">
                  {fileQuestions.length === 0 ? (
                    <EmptyState
                      title="لا توجد أسئلة مستخرجة في هذه الصفحة"
                      description="قد تكون الصفحة غلافاً أو معطيات تمهيدية أو صفحة تصحيح. تنقّل بين الصفحات أعلاه."
                    />
                  ) : (
                    fileQuestions.map((q) => {
                      const lesson = workspace.lessons.find((l) => l.id === q.lessonId);
                      const isEditing = editingQuestionId === q.id;

                      return (
                        <div
                          key={q.id}
                          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs text-slate-500 flex flex-wrap items-center gap-2 tabular-nums">
                              <strong className="text-slate-900 dark:text-slate-100">
                                التمرين {q.exerciseNo} · سؤال {q.subNo}
                              </strong>
                              <span>·</span>
                              <span>{q.points} ن</span>
                              <span>·</span>
                              <span>{lesson ? lesson.name : 'غير منسوب لدرس'}</span>
                            </div>

                            <span
                              className={`text-xs font-semibold ${
                                !q.readable
                                  ? 'text-red-600 dark:text-red-400'
                                  : q.confirmed
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : 'text-amber-700 dark:text-amber-400'
                              }`}
                            >
                              {!q.readable ? 'غير مقروء' : q.confirmed ? 'مؤكد' : 'ينتظر التأكيد'}
                            </span>
                          </div>

                          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 border border-slate-200 dark:border-slate-800">
                            <MathText text={q.originalText} latexList={q.latex} />
                          </div>

                          {q.figuresDescription.length > 0 && (
                            <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1">
                              <div className="font-semibold">وصف الأشكال والمنحنيات:</div>
                              {q.figuresDescription.map((fig, idx) => (
                                <p key={idx}>• {fig}</p>
                              ))}
                            </div>
                          )}

                          {isEditing && (
                            <div className="rounded-xl border border-teal-200 dark:border-teal-800 bg-teal-50/40 dark:bg-teal-950/20 p-3 space-y-3 text-xs">
                              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <div>
                                  <label className="block mb-1 font-medium">الدرس الرسمي</label>
                                  <select
                                    value={editDraft.lessonId}
                                    onChange={(e) =>
                                      setEditDraft((d) => ({ ...d, lessonId: e.target.value }))
                                    }
                                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2"
                                  >
                                    <option value="unassigned">— غير منسوب —</option>
                                    {workspace.lessons
                                      .filter((l) => l.deletedAt === 0)
                                      .map((l) => (
                                        <option key={l.id} value={l.id}>
                                          {l.subject} — {l.name}
                                        </option>
                                      ))}
                                  </select>
                                </div>
                                <div>
                                  <label className="block mb-1 font-medium">المهارة المستهدفة</label>
                                  <input
                                    type="text"
                                    value={editDraft.skill}
                                    onChange={(e) =>
                                      setEditDraft((d) => ({ ...d, skill: e.target.value }))
                                    }
                                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-2"
                                  />
                                </div>
                              </div>

                              <div className="grid grid-cols-4 gap-2">
                                <div>
                                  <label className="block mb-1 font-medium">التمرين</label>
                                  <input
                                    type="text"
                                    value={editDraft.exerciseNo}
                                    onChange={(e) =>
                                      setEditDraft((d) => ({ ...d, exerciseNo: e.target.value }))
                                    }
                                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                                  />
                                </div>
                                <div>
                                  <label className="block mb-1 font-medium">السؤال</label>
                                  <input
                                    type="text"
                                    value={editDraft.subNo}
                                    onChange={(e) =>
                                      setEditDraft((d) => ({ ...d, subNo: e.target.value }))
                                    }
                                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                                  />
                                </div>
                                <div>
                                  <label className="block mb-1 font-medium">النقطة</label>
                                  <input
                                    type="number"
                                    step="0.25"
                                    value={editDraft.points}
                                    onChange={(e) =>
                                      setEditDraft((d) => ({ ...d, points: e.target.value }))
                                    }
                                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 font-mono-math"
                                  />
                                </div>
                                <div>
                                  <label className="block mb-1 font-medium">الصعوبة</label>
                                  <select
                                    value={editDraft.difficulty}
                                    onChange={(e) =>
                                      setEditDraft((d) => ({
                                        ...d,
                                        difficulty: e.target.value as DifficultyLevel,
                                      }))
                                    }
                                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5"
                                  >
                                    <option value="أساسي">أساسي</option>
                                    <option value="متوسط">متوسط</option>
                                    <option value="متقدم">متقدم</option>
                                  </select>
                                </div>
                              </div>

                              <div className="flex justify-end gap-2">
                                <button
                                  type="button"
                                  onClick={() => setEditingQuestionId(null)}
                                  className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 cursor-pointer"
                                >
                                  إلغاء
                                </button>
                                <button
                                  type="button"
                                  onClick={() => saveQuestionEdit(q.id)}
                                  className="px-3 py-1.5 rounded-lg bg-teal-700 text-white font-semibold cursor-pointer"
                                >
                                  حفظ وتأكيد
                                </button>
                              </div>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {!q.confirmed && q.readable && (
                              <button
                                type="button"
                                onClick={() => handleConfirmQuestion(q)}
                                className="inline-flex items-center gap-1.5 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-3.5 py-2 text-xs font-semibold min-h-[40px] cursor-pointer"
                              >
                                <Check className="w-3.5 h-3.5" />
                                <span>تأكيد</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => startEditQuestion(q)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium min-h-[40px] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              <span>تعديل التصنيف</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleMarkUnreadable(q)}
                              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-medium min-h-[40px] hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <EyeOff className="w-3.5 h-3.5" />
                              <span>{q.readable ? 'غير مقروء' : 'إعادة كمقروء'}</span>
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {tab === 'links' && (
        <div className="space-y-4">
          {uncertainSolutions.length === 0 ? (
            <EmptyState
              title="لا توجد روابط تصحيح غير مؤكدة"
              description="عند رفع ملفات تصحيح، ستظهر هنا أي عناصر تحتاج إلى ربط يدوي أو تأكيد لمطابقتها مع أسئلتها."
            />
          ) : (
            <div className="space-y-3">
              {uncertainSolutions.map((sol) => {
                const candidateQuestions = workspace.questions.filter(
                  (q) => q.deletedAt === 0 && q.sourceYear === sol.sourceYear,
                );
                const pool =
                  candidateQuestions.length > 0
                    ? candidateQuestions
                    : workspace.questions.filter((q) => q.deletedAt === 0);

                return (
                  <div
                    key={sol.id}
                    className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs text-slate-500">
                        <strong className="text-slate-900 dark:text-slate-100">{sol.sourceFile}</strong> ·
                        سنة {sol.sourceYear} · ص {sol.sourcePage}
                      </div>
                      <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
                        الربط: {sol.linkConfidence}
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      سبب التقييم: {sol.linkReason}
                    </p>
                    <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3 text-sm">
                      <MathText text={sol.officialText || sol.modelAnswer} />
                    </div>

                    {linkingSolId === sol.id ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          value={selectedQuestionForLink}
                          onChange={(e) => setSelectedQuestionForLink(e.target.value)}
                          className="flex-1 min-w-[220px] rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 text-xs min-h-[40px]"
                        >
                          <option value="">اختر السؤال المطابق...</option>
                          {pool.map((q) => (
                            <option key={q.id} value={q.id}>
                              {q.sourceFile} ({q.sourceYear}) — ت{q.exerciseNo} س{q.subNo}:{' '}
                              {q.originalText.slice(0, 60)}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={!selectedQuestionForLink}
                          onClick={async () => {
                            await updateSolutionLink(sol.id, {
                              questionId: selectedQuestionForLink,
                              linkConfidence: 'مؤكد',
                              linkReason: 'ربط مؤكد يدوياً بعد المراجعة.',
                            });
                            setLinkingSolId(null);
                            await onRefresh();
                            onToast('تم تأكيد ربط التصحيح بالسؤال.', 'success');
                          }}
                          className="rounded-xl bg-teal-700 text-white px-4 py-2 text-xs font-semibold min-h-[40px] disabled:opacity-50 cursor-pointer"
                        >
                          حفظ الربط المؤكد
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setLinkingSolId(sol.id);
                          setSelectedQuestionForLink(sol.questionId !== 'unlinked' ? sol.questionId : '');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3.5 py-2 text-xs font-semibold min-h-[40px] cursor-pointer"
                      >
                        <Link2 className="w-4 h-4" />
                        <span>تحديد السؤال وتأكيد الربط</span>
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
