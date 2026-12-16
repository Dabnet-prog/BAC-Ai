import { useState, type ChangeEvent, type FormEvent } from 'react';
import { Camera, Loader2, X } from 'lucide-react';
import { extractRealResultFromSheet, recordRealResult } from '../../engines/evolution/evolutionEngine';
import type { LessonDoc, UserSettingsDoc } from '../firestore/repository';
import { ERROR_CATEGORIES } from '../schemas/domain';

interface RealResultGateModalProps {
  open: boolean;
  lessons: LessonDoc[];
  settings: UserSettingsDoc;
  onSaved: () => void;
  onDismiss: (ignored: boolean) => void;
}

export function RealResultGateModal({
  open,
  lessons,
  settings,
  onSaved,
  onDismiss,
}: RealResultGateModalProps) {
  const subjects = Array.from(new Set(lessons.map((l) => l.subject)));
  const [subject, setSubject] = useState(subjects[0] || 'الفيزياء والكيمياء');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [kind, setKind] = useState<'فرض' | 'وطني' | 'تجريبي'>('فرض');
  const [score20, setScore20] = useState('14');
  const [timeSpentMin, setTimeSpentMin] = useState('120');
  const [selectedLessonIds, setSelectedLessonIds] = useState<string[]>([]);
  const [lostErrors, setLostErrors] = useState<string[]>([]);
  const [uncoveredNote, setUncoveredNote] = useState('');
  const [hasUncovered, setHasUncovered] = useState(false);
  const [ocrLoading, setOcrLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [errMsg, setErrMsg] = useState('');

  if (!open) return null;

  const subjectLessons = lessons.filter((l) => l.deletedAt === 0 && l.subject === subject);

  async function handleSheetUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setOcrLoading(true);
    setErrMsg('');
    try {
      const base64 = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const str = String(reader.result || '');
          resolve(str.split(',')[1] || '');
        };
        reader.onerror = () => reject(new Error('تعذر قراءة الصورة'));
        reader.readAsDataURL(file);
      });
      const mimeType =
        file.type === 'image/png'
          ? 'image/png'
          : file.type === 'image/webp'
            ? 'image/webp'
            : 'image/jpeg';
      const extracted = await extractRealResultFromSheet({
        imageBase64: base64,
        mimeType,
        modelName: settings.models.evolution || 'gemini-4-hydrogen',
      });
      if (extracted.subject) setSubject(extracted.subject);
      if (extracted.date) setDate(extracted.date);
      setKind(extracted.kind);
      setScore20(String(extracted.score20));
      setLostErrors(extracted.lostPointsErrorTypes);
      if (extracted.uncoveredCompetencyNote) {
        setHasUncovered(true);
        setUncoveredNote(extracted.uncoveredCompetencyNote);
      }
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر استخراج المعطيات من الورقة.');
    } finally {
      setOcrLoading(false);
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setErrMsg('');
    try {
      await recordRealResult({
        subject,
        date,
        kind,
        score20: Number(score20) || 0,
        lessonIds: selectedLessonIds,
        perExercisePoints: [],
        timeSpent: (Number(timeSpentMin) || 60) * 60,
        lostPointsErrorTypes: lostErrors,
        uncoveredCompetencyNote: hasUncovered ? uncoveredNote.trim() : '',
        sheetFileId: '',
      });
      onSaved();
    } catch (err) {
      setErrMsg(err instanceof Error ? err.message : 'تعذر حفظ النتيجة الحقيقية.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto">
      <div className="max-w-lg w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-4 my-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-bold">بوابة النتيجة الحقيقية (أقل من دقيقة)</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              تسجيل نقطتك الفعلية يعاير تقدير الجاهزية ويكشف الكفايات غير المغطاة.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onDismiss(true)}
            aria-label="تأجيل البوابة"
            className="p-2 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-teal-400 dark:border-teal-700 bg-teal-50/50 dark:bg-teal-950/20 px-4 py-3 text-sm font-medium text-teal-800 dark:text-teal-300 cursor-pointer hover:bg-teal-50 dark:hover:bg-teal-950/40">
          {ocrLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Camera className="w-4 h-4" />}
          <span>{ocrLoading ? 'جاري قراءة الورقة المصححة...' : 'اختياري: رفع صورة ورقة الفرض المصححة لاستخراج المعطيات آلياً'}</span>
          <input type="file" accept="image/*" className="hidden" onChange={handleSheetUpload} />
        </label>

        {errMsg && (
          <div className="rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 p-3 text-xs text-red-800 dark:text-red-200">
            {errMsg}
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3 text-sm">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">المادة</label>
              <select
                value={subject}
                onChange={(e) => setSubject(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px]"
              >
                {subjects.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">النوع</label>
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as 'فرض' | 'وطني' | 'تجريبي')}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px]"
              >
                <option value="فرض">فرض</option>
                <option value="وطني">وطني</option>
                <option value="تجريبي">تجريبي</option>
              </select>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">النقطة من 20</label>
              <input
                type="number"
                step="0.25"
                min="0"
                max="20"
                value={score20}
                onChange={(e) => setScore20(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px] font-mono-math tabular-nums"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">المدة (دقيقة)</label>
              <input
                type="number"
                min="10"
                max="360"
                value={timeSpentMin}
                onChange={(e) => setTimeSpentMin(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px] font-mono-math tabular-nums"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">التاريخ</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 px-3 py-2 min-h-[44px] font-mono-math"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">الدروس المشمولة</label>
            <div className="max-h-24 overflow-y-auto flex flex-wrap gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 p-2">
              {subjectLessons.map((l) => {
                const active = selectedLessonIds.includes(l.id);
                return (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() =>
                      setSelectedLessonIds((prev) =>
                        active ? prev.filter((x) => x !== l.id) : [...prev, l.id],
                      )
                    }
                    className={`rounded-lg px-2.5 py-1 text-xs border transition-colors cursor-pointer ${
                      active
                        ? 'bg-teal-700 text-white border-teal-700'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {l.name}
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
              أنواع الأخطاء التي فقدت بها نقطاً
            </label>
            <div className="flex flex-wrap gap-1.5">
              {ERROR_CATEGORIES.map((cat) => {
                const active = lostErrors.includes(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() =>
                      setLostErrors((prev) =>
                        active ? prev.filter((x) => x !== cat) : [...prev, cat],
                      )
                    }
                    className={`rounded-lg px-2.5 py-1 text-xs border cursor-pointer ${
                      active
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-slate-50 dark:bg-slate-800 border-slate-200 dark:border-slate-700'
                    }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs font-medium cursor-pointer">
              <input
                type="checkbox"
                checked={hasUncovered}
                onChange={(e) => setHasUncovered(e.target.checked)}
              />
              <span>هل ظهرت كفاية غير موجودة في خريطة الدرس؟</span>
            </label>
            {hasUncovered && (
              <textarea
                rows={2}
                value={uncoveredNote}
                onChange={(e) => setUncoveredNote(e.target.value)}
                placeholder="صف الكفاية التي ظهرت ولم تكن مغطاة في الخريطة..."
                className="w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 p-2.5 text-sm"
              />
            )}
          </div>

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={() => onDismiss(true)}
              className="rounded-xl border border-slate-200 dark:border-slate-700 px-4 py-2 text-sm min-h-[44px] cursor-pointer"
            >
              ليس الآن
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-teal-700 hover:bg-teal-600 text-white px-5 py-2 text-sm font-semibold min-h-[44px] disabled:opacity-60 cursor-pointer"
            >
              {saving ? 'جاري الحفظ...' : 'حفظ النتيجة الحقيقية'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
