import { useMemo, useState, type ChangeEvent, type FormEvent } from 'react';
import { Download, RotateCcw, Save, Trash2, Upload } from 'lucide-react';
import {
  importBackupSnapshot,
  permanentlyDeleteFile,
  softDeleteFile,
  softDeleteLesson,
  updateUserSettings,
  type WorkspaceSnapshot,
} from '../shared/firestore/repository';
import { ALLOWED_MODELS } from '../shared/schemas/domain';
import { ConfirmDialog } from '../shared/ui/FeedbackUi';

interface SettingsPageProps {
  workspace: WorkspaceSnapshot;
  onRefresh: () => Promise<void>;
  onThemeChange: (theme: 'light' | 'dark' | 'system') => void;
  onToast: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

const ENGINE_MODEL_LABELS: Array<{ key: string; label: string }> = [
  { key: 'files', label: 'محرك الملفات والاستخراج (Engine 1)' },
  { key: 'nationals', label: 'محرك تحليل الوطنيات (Engine 2)' },
  { key: 'exams', label: 'محرك تحليل الفروض (Engine 3)' },
  { key: 'variations', label: 'محرك تحليل الصياغات (Engine 3b)' },
  { key: 'corrections', label: 'محرك دليل التنقيط (Engine 4)' },
  { key: 'lessonMap', label: 'محرك خريطة الدرس (Engine 5)' },
  { key: 'training', label: 'محرك التدريب والتصحيح (Engine 6)' },
  { key: 'auditor', label: 'مدقق الأسئلة المولدة (Auditor)' },
  { key: 'evolution', label: 'محرك التطور الذاتي (Engine 8)' },
];

export default function SettingsPage({
  workspace,
  onRefresh,
  onThemeChange,
  onToast,
}: SettingsPageProps) {
  const [nationalExamDate, setNationalExamDate] = useState(workspace.settings.nationalExamDate);
  const [masteryThreshold, setMasteryThreshold] = useState(
    String(Math.round(workspace.settings.masteryThreshold * 100)),
  );
  const [minPracticeAttempts, setMinPracticeAttempts] = useState(
    String(workspace.settings.minPracticeAttempts),
  );
  const [timeFactor, setTimeFactor] = useState(String(workspace.settings.timeFactor));
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState(
    String(workspace.settings.dailyGoalMinutes),
  );
  const [theme, setTheme] = useState<'light' | 'dark' | 'system'>(workspace.settings.theme);
  const [models, setModels] = useState<Record<string, string>>(workspace.settings.models);
  const [saving, setSaving] = useState(false);
  const [confirmPurgeOpen, setConfirmPurgeOpen] = useState(false);

  const trashFiles = useMemo(
    () => workspace.files.filter((f) => f.deletedAt > 0),
    [workspace.files],
  );
  const trashLessons = useMemo(
    () => workspace.lessons.filter((l) => l.deletedAt > 0),
    [workspace.lessons],
  );

  const apiStats = useMemo(() => {
    const total = workspace.apiLogs.length;
    const cached = workspace.apiLogs.filter((l) => l.cached).length;
    const failed = workspace.apiLogs.filter((l) => !l.success).length;
    const totalChars = workspace.apiLogs.reduce((acc, l) => acc + (l.inputSize || 0), 0);
    return { total, cached, failed, totalChars };
  }, [workspace.apiLogs]);

  async function handleSaveSettings(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      await updateUserSettings({
        nationalExamDate,
        masteryThreshold: Math.min(1, Math.max(0.5, (Number(masteryThreshold) || 85) / 100)),
        minPracticeAttempts: Math.min(50, Math.max(1, Number(minPracticeAttempts) || 3)),
        timeFactor: Math.min(3, Math.max(0.5, Number(timeFactor) || 1)),
        dailyGoalMinutes: Math.min(720, Math.max(10, Number(dailyGoalMinutes) || 90)),
        theme,
        models,
      });
      onThemeChange(theme);
      await onRefresh();
      onToast('تم حفظ الإعدادات وتطبيقها.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات.', 'error');
    } finally {
      setSaving(false);
    }
  }

  function handleExportBackup() {
    const payload = {
      exportedAt: new Date().toISOString(),
      app: 'AI BAC',
      data: workspace,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ai-bac-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onToast('تم تصدير النسخة الاحتياطية بصيغة JSON.', 'success');
  }

  async function handleImportBackup(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as { data?: Partial<WorkspaceSnapshot> } | Partial<WorkspaceSnapshot>;
      const snapshot = 'data' in parsed && parsed.data ? parsed.data : (parsed as Partial<WorkspaceSnapshot>);
      const count = await importBackupSnapshot(snapshot);
      await onRefresh();
      onToast(`تم استيراد ${count} سجل بنجاح إلى حسابك.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'تعذر استيراد ملف النسخة الاحتياطية.', 'error');
    }
  }

  async function handlePurgeTrash() {
    for (const f of trashFiles) {
      await permanentlyDeleteFile(f.id);
    }
    setConfirmPurgeOpen(false);
    await onRefresh();
    onToast('تم تفريغ الملفات المحذوفة نهائياً.', 'info');
  }

  return (
    <div className="space-y-6 max-w-4xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">الإعدادات والنسخ الاحتياطي</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          تخصيص عتبات الإتقان، نماذج الذكاء الاصطناعي لكل محرك، استهلاك الحصة، وسلة المحذوفات.
        </p>
      </div>

      <form
        onSubmit={handleSaveSettings}
        className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 text-sm"
      >
        <h2 className="text-base font-bold">ضبط المسار والهدف</h2>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1">تاريخ الامتحان الوطني</label>
            <input
              type="date"
              value={nationalExamDate}
              onChange={(e) => setNationalExamDate(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px] font-mono-math"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">عتبة الإتقان (%)</label>
            <input
              type="number"
              min="50"
              max="100"
              value={masteryThreshold}
              onChange={(e) => setMasteryThreshold(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px] font-mono-math tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">الحد الأدنى لمحاولات التدريب (م6)</label>
            <input
              type="number"
              min="1"
              max="50"
              value={minPracticeAttempts}
              onChange={(e) => setMinPracticeAttempts(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px] font-mono-math tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">معامل الزمن المسموح</label>
            <input
              type="number"
              step="0.1"
              min="0.5"
              max="3"
              value={timeFactor}
              onChange={(e) => setTimeFactor(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px] font-mono-math tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">الهدف اليومي (دقائق)</label>
            <input
              type="number"
              min="10"
              max="720"
              value={dailyGoalMinutes}
              onChange={(e) => setDailyGoalMinutes(e.target.value)}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px] font-mono-math tabular-nums"
            />
          </div>
          <div>
            <label className="block text-xs text-slate-500 mb-1">المظهر (الثيم)</label>
            <select
              value={theme}
              onChange={(e) => setTheme(e.target.value as 'light' | 'dark' | 'system')}
              className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px]"
            >
              <option value="system">تلقائي حسب الجهاز</option>
              <option value="light">الوضع الفاتح</option>
              <option value="dark">الوضع الداكن</option>
            </select>
          </div>
        </div>

        <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
          <h3 className="text-base font-bold">نماذج Gemini المجانية لكل محرك</h3>
          <p className="text-xs text-slate-500">
            يمكنك التبديل بين النماذج المجانية فقط (Free Tier) لكل محرك دون أي تكلفة أو مفتاح مدفوع.
          </p>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {ENGINE_MODEL_LABELS.map(({ key, label }) => {
              const selectedModel = ALLOWED_MODELS.some((m) => m.id === models[key])
                ? models[key]
                : 'gemini-4-hydrogen';
              return (
                <div key={key}>
                  <label className="block text-xs text-slate-500 mb-1">{label}</label>
                  <select
                    value={selectedModel}
                    onChange={(e) => setModels((m) => ({ ...m, [key]: e.target.value }))}
                    className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 px-3 py-2 min-h-[44px] text-xs"
                  >
                    {ALLOWED_MODELS.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.label}
                      </option>
                    ))}
                  </select>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-6 py-2.5 text-sm font-semibold min-h-[44px] disabled:opacity-50 cursor-pointer"
          >
            <Save className="w-4 h-4" />
            <span>{saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}</span>
          </button>
        </div>
      </form>

      {/* Approximate Gemini Quota & Usage Counter */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-3">
        <h2 className="text-base font-bold">عدّاد استهالك Gemini التقريبي</h2>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
            <div className="text-xs text-slate-500">إجمالي الاستدعاءات</div>
            <div className="text-lg font-bold font-mono-math tabular-nums">{apiStats.total}</div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
            <div className="text-xs text-slate-500">وفّرها الكاش (Cache)</div>
            <div className="text-lg font-bold font-mono-math tabular-nums text-emerald-700 dark:text-emerald-400">
              {apiStats.cached}
            </div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
            <div className="text-xs text-slate-500">أخطاء مسجلة</div>
            <div className="text-lg font-bold font-mono-math tabular-nums">{apiStats.failed}</div>
          </div>
          <div className="rounded-xl bg-slate-50 dark:bg-slate-950 p-3">
            <div className="text-xs text-slate-500">حجم المدخلات التقريبي</div>
            <div className="text-lg font-bold font-mono-math tabular-nums">
              {Math.round(apiStats.totalChars / 1024)} KB
            </div>
          </div>
        </div>
      </section>

      {/* Backup & Portability */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div>
          <h2 className="text-base font-bold">النسخ الاحتياطي وقابلية النقل لحساب آخر</h2>
          <p className="text-xs text-slate-500">
            يمكنك تصدير جميع المجموعات (الدروس، الملفات، الأسئلة، الخرائط، المحاولات، والنتائج) بصيغة JSON واستيرادها في أي حساب Google آخر.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={handleExportBackup}
            className="inline-flex items-center gap-2 rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-4 py-2.5 text-sm font-semibold min-h-[44px] cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>نسخة احتياطية (تصدير JSON)</span>
          </button>

          <label className="inline-flex items-center gap-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 px-4 py-2.5 text-sm font-semibold min-h-[44px] cursor-pointer">
            <Upload className="w-4 h-4" />
            <span>استيراد نسخة احتياطية JSON</span>
            <input type="file" accept="application/json" className="hidden" onChange={handleImportBackup} />
          </label>
        </div>
      </section>

      {/* 30-Day Trash Bin */}
      <section className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold">سلة المحذوفات (الاحتفاظ لمدة 30 يوماً)</h2>
            <p className="text-xs text-slate-500">
              لا يُحذف أي سجل نهائياً عند الحذف المباشر، بل ينتقل إلى هنا لاسترجاعه أو حذفه بتأكيد مزدوج.
            </p>
          </div>
          {trashFiles.length > 0 && (
            <button
              type="button"
              onClick={() => setConfirmPurgeOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white px-3.5 py-2 text-xs font-semibold min-h-[40px] cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>تفريغ الملفات نهائياً</span>
            </button>
          )}
        </div>

        {trashFiles.length === 0 && trashLessons.length === 0 ? (
          <p className="text-sm text-slate-500">سلة المحذوفات فارغة.</p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
            {trashFiles.map((f) => (
              <div key={f.id} className="py-2.5 flex items-center justify-between gap-3">
                <span>
                  ملف: <strong>{f.name}</strong> ({f.type})
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await softDeleteFile(f.id, 0);
                    await onRefresh();
                    onToast(`تمت استعادة «${f.name}».`, 'success');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>استعادة</span>
                </button>
              </div>
            ))}
            {trashLessons.map((l) => (
              <div key={l.id} className="py-2.5 flex items-center justify-between gap-3">
                <span>
                  درس: <strong>{l.name}</strong> ({l.subject})
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await softDeleteLesson(l.id, 0);
                    await onRefresh();
                    onToast(`تمت استعادة درس «${l.name}».`, 'success');
                  }}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-semibold cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>استعادة</span>
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      <ConfirmDialog
        open={confirmPurgeOpen}
        title="تفريغ سلة المحذوفات نهائياً"
        message={`سيتم حذف ${trashFiles.length} ملفات نهائياً من قاعدة البيانات. هل تريد المتابعة؟`}
        confirmLabel="حذف نهائي"
        requireDoubleConfirm
        onConfirm={handlePurgeTrash}
        onCancel={() => setConfirmPurgeOpen(false)}
      />
    </div>
  );
}
