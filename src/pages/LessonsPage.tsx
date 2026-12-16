import { useMemo, useState, type FormEvent } from 'react';
import { Award, Plus, Search, Trash2 } from 'lucide-react';
import { getActiveStageNumber } from '../engines/progress/progressEngine';
import {
  createLesson,
  softDeleteLesson,
  type WorkspaceSnapshot,
} from '../shared/firestore/repository';
import { STAGE_METADATA } from '../shared/schemas/domain';
import { EmptyState } from '../shared/ui/FeedbackUi';
import { StageBar8 } from '../shared/ui/StageBar8';

interface LessonsPageProps {
  workspace: WorkspaceSnapshot;
  onOpenLesson: (lessonId: string) => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

export default function LessonsPage({
  workspace,
  onOpenLesson,
  onRefresh,
  onToast,
}: LessonsPageProps) {
  const [search, setSearch] = useState('');
  const [subjectFilter, setSubjectFilter] = useState<string>('الكل');
  const [showAddForm, setShowAddForm] = useState(false);
  const [newSubject, setNewSubject] = useState('الفيزياء والكيمياء');
  const [newName, setNewName] = useState('');
  const [newCompetencies, setNewCompetencies] = useState('');
  const [saving, setSaving] = useState(false);

  const activeLessons = useMemo(
    () => workspace.lessons.filter((l) => l.deletedAt === 0),
    [workspace.lessons],
  );

  const subjects = useMemo(
    () => ['الكل', ...Array.from(new Set(activeLessons.map((l) => l.subject)))],
    [activeLessons],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return activeLessons.filter((l) => {
      if (subjectFilter !== 'الكل' && l.subject !== subjectFilter) return false;
      if (!q) return true;
      return (
        l.name.toLowerCase().includes(q) ||
        l.subject.toLowerCase().includes(q) ||
        l.competencies.some((c) => c.toLowerCase().includes(q))
      );
    });
  }, [activeLessons, subjectFilter, search]);

  async function handleAddLesson(e: FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    setSaving(true);
    try {
      const comps = newCompetencies
        .split('\n')
        .map((s) => s.trim())
        .filter(Boolean);
      const order = activeLessons.filter((l) => l.subject === newSubject).length + 1;
      const lid = await createLesson({
        subject: newSubject.trim(),
        name: newName.trim(),
        order,
        competencies: comps,
      });
      setNewName('');
      setNewCompetencies('');
      setShowAddForm(false);
      await onRefresh();
      onToast('تمت إضافة الدرس إلى المقرر.', 'success');
      onOpenLesson(lid);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر إضافة الدرس.', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">دروس المقرر والمسار الثماني</h1>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            يعمل التطبيق درساً بدرس؛ اختر درساً لتنفيذ مراحل الهندسة العكسية والتدريب حتى الإتقان.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowAddForm((v) => !v)}
          className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2.5 text-sm font-semibold min-h-[44px] cursor-pointer whitespace-nowrap"
        >
          <Plus className="w-4 h-4" />
          <span>إضافة درس رسمي</span>
        </button>
      </div>

      {showAddForm && (
        <form
          onSubmit={handleAddLesson}
          className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3 text-sm"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-slate-500 mb-1">المادة</label>
              <input
                type="text"
                value={newSubject}
                onChange={(e) => setNewSubject(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px]"
                required
              />
            </div>
            <div>
              <label className="block text-xs text-slate-500 mb-1">اسم الدرس (حسب المقرر الرسمي)</label>
              <input
                type="text"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="مثال: ثنائي القطب RC"
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px]"
                required
              />
            </div>
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">
              كفايات الدرس الرسمية (كفاية واحدة في كل سطر)
            </label>
            <textarea
              rows={3}
              value={newCompetencies}
              onChange={(e) => setNewCompetencies(e.target.value)}
              placeholder="إثبات المعادلة التفاضلية&#10;تحديد ثابتة الزمن مبيانياً"
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowAddForm(false)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm min-h-[44px] cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-teal-700 text-white px-5 py-2 text-sm font-semibold min-h-[44px] disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'جاري الحفظ...' : 'حفظ الدرس'}
            </button>
          </div>
        </form>
      )}

      {/* Search & Subject Filter */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute right-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="ابحث باسم الدرس أو الكفاية..."
            className="w-full rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pr-10 pl-3 py-2.5 text-sm min-h-[44px]"
          />
        </div>

        <div className="flex items-center gap-1 rounded-xl bg-slate-100 dark:bg-slate-900 p-1 border border-slate-200 dark:border-slate-800 overflow-x-auto">
          {subjects.map((subj) => (
            <button
              key={subj}
              type="button"
              onClick={() => setSubjectFilter(subj)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                subjectFilter === subj
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              {subj}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          title="لا توجد دروس مطابقة"
          description="جرّب تغيير البحث أو أضف درساً جديداً إلى المقرر الرسمي."
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((lesson) => {
            const activeStageNum = getActiveStageNumber(lesson);
            const activeStageMeta = STAGE_METADATA.find((s) => s.number === activeStageNum);
            const linkedCount = workspace.questions.filter(
              (q) => q.deletedAt === 0 && q.confirmed && q.lessonId === lesson.id,
            ).length;

            return (
              <div
                key={lesson.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4 flex flex-col justify-between"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs text-slate-500 dark:text-slate-400">
                        {lesson.subject} · {linkedCount} أسئلة مؤكدة
                      </div>
                      <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 truncate">
                        {lesson.name}
                      </h3>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {lesson.masteredAt > 0 && (
                        <span
                          title="تم إتقان الدرس"
                          className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400"
                        >
                          <Award className="w-4 h-4" />
                          <span>متقن</span>
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={async () => {
                          await softDeleteLesson(lesson.id, Date.now());
                          await onRefresh();
                          onToast(`نُقل «${lesson.name}» إلى سلة المحذوفات.`, 'info');
                        }}
                        aria-label={`حذف ${lesson.name}`}
                        className="p-1.5 rounded-lg text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <StageBar8
                    stages={lesson.stages}
                    compact
                    activeStageNumber={activeStageNum}
                    onSelectStage={() => onOpenLesson(lesson.id)}
                  />
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-xs text-slate-600 dark:text-slate-400 truncate">
                    المرحلة الحالية: <strong>{activeStageNum}. {activeStageMeta?.title}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenLesson(lesson.id)}
                    className="rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2 text-xs font-semibold min-h-[40px] whitespace-nowrap cursor-pointer"
                  >
                    فتح الدرس
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
