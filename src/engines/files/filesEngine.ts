import * as pdfjsLib from 'pdfjs-dist';
import {
  createExamWithItems,
  createFileRecord,
  logApiCall,
  updateFileProgress,
  type LessonDoc,
  type QuestionDoc,
  type SolutionDoc,
} from '../../shared/firestore/repository';
import { uploadPageImage } from '../../shared/firestore/storage';
import { callServerAi } from '../../shared/gemini/clientApi';
import {
  ENGINE_VERSIONS,
  type ExamSession,
  type FileType,
  type LinkConfidence,
} from '../../shared/schemas/domain';
import type { z } from 'zod';
import type { PageExtractionResponseSchema } from '../../shared/schemas/domain';

// Configure pdf.js worker using bundled module URL
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

export interface InferredFileMeta {
  type: FileType;
  subject: string;
  year: number;
  session: ExamSession;
  needsConfirmation: boolean;
}

export function inferMetadataFromFilename(
  filename: string,
  availableSubjects: string[],
): InferredFileMeta {
  const lower = filename.toLowerCase();
  let needsConfirmation = false;

  let type: FileType = 'وطني';
  if (lower.includes('corr') || lower.includes('تصحيح') || lower.includes('عناصر')) {
    type = 'تصحيح';
  } else if (lower.includes('devoir') || lower.includes('فرض') || lower.includes('ds')) {
    type = 'فرض';
  } else if (lower.includes('exo') || lower.includes('exercice') || lower.includes('تمرين') || lower.includes('سلسلة')) {
    type = 'تمرين';
  } else if (lower.includes('cours') || lower.includes('درس') || lower.includes('ملخص')) {
    type = 'درس';
  } else if (!lower.includes('nat') && !lower.includes('وطني') && !lower.includes('bac')) {
    needsConfirmation = true;
  }

  let subject = availableSubjects[0] || 'الفيزياء والكيمياء';
  if (lower.includes('math') || lower.includes('رياضيات')) {
    subject = availableSubjects.find((s) => s.includes('رياضيات')) || 'الرياضيات';
  } else if (lower.includes('svt') || lower.includes('علوم الحياة')) {
    subject = availableSubjects.find((s) => s.includes('الحياة')) || 'علوم الحياة والأرض';
  } else if (lower.includes('pc') || lower.includes('phys') || lower.includes('فيزياء') || lower.includes('كيمياء')) {
    subject = availableSubjects.find((s) => s.includes('الفيزياء')) || 'الفيزياء والكيمياء';
  } else {
    needsConfirmation = true;
  }

  const yearMatch = filename.match(/(20[0-3][0-9]|199[0-9])/);
  const year = yearMatch ? Number(yearMatch[1]) : new Date().getFullYear();
  if (!yearMatch) needsConfirmation = true;

  let session: ExamSession = 'غير محدد';
  if (lower.includes('rat') || lower.includes('استدراك')) {
    session = 'استدراكية';
  } else if (lower.includes('norm') || lower.includes('عادية')) {
    session = 'عادية';
  }

  return { type, subject, year, session, needsConfirmation };
}

async function renderImageFileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(file);
    img.onload = () => {
      const maxWidth = 1450;
      const scale = img.width > maxWidth ? maxWidth / img.width : 1;
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(objectUrl);
        reject(new Error('تعذر تهيئة سياق الرسم للصورة.'));
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(objectUrl);
      resolve(canvas.toDataURL('image/jpeg', 0.85));
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error(`تعذر قراءة الصورة: ${file.name}`));
    };
    img.src = objectUrl;
  });
}

async function renderPdfToPageDataUrls(
  file: File,
  onRenderProgress?: (done: number, total: number) => void,
): Promise<string[]> {
  const arrayBuffer = await file.arrayBuffer();
  const pdf = await pdfjsLib.getDocument({ data: arrayBuffer }).promise;
  const totalPages = Math.min(pdf.numPages, 60);
  const pages: string[] = [];

  for (let pageNum = 1; pageNum <= totalPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.75 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('تعذر تهيئة قراءة PDF.');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;
    pages.push(canvas.toDataURL('image/jpeg', 0.84));
    onRenderProgress?.(pageNum, totalPages);
  }
  return pages;
}

export interface IngestionProgress {
  fileId: string;
  phase: 'rendering' | 'uploading' | 'extracting' | 'saving' | 'done' | 'error';
  processedPages: number;
  totalPages: number;
  estimatedRemainingSec: number;
  message: string;
}

function matchLessonId(
  suggestedName: string,
  subject: string,
  lessons: LessonDoc[],
): string {
  const active = lessons.filter((l) => l.deletedAt === 0);
  const bySubject = active.filter((l) => l.subject === subject);
  const pool = bySubject.length > 0 ? bySubject : active;
  const normalized = suggestedName.trim().toLowerCase();

  const exact = pool.find((l) => l.name.trim().toLowerCase() === normalized);
  if (exact) return exact.id;

  const partial = pool.find(
    (l) =>
      l.name.toLowerCase().includes(normalized) ||
      normalized.includes(l.name.toLowerCase()),
  );
  if (partial) return partial.id;

  // Token overlap fallback
  const tokens = normalized.split(/\s+/).filter((t) => t.length > 2);
  let bestId = 'unassigned';
  let bestScore = 0;
  for (const lesson of pool) {
    const target = `${lesson.name} ${lesson.competencies.join(' ')}`.toLowerCase();
    let score = 0;
    for (const t of tokens) {
      if (target.includes(t)) score += 1;
    }
    if (score > bestScore) {
      bestScore = score;
      bestId = lesson.id;
    }
  }
  return bestScore > 0 ? bestId : 'unassigned';
}

function normalizeNumToken(val: string): string {
  return val.replace(/[^\da-zA-Z.]/g, '').toLowerCase();
}

export function matchSolutionToQuestion(
  solMeta: { year: number; session: string; exerciseNo: string; subNo: string },
  questions: QuestionDoc[],
): { questionId: string; linkConfidence: LinkConfidence; linkReason: string } {
  const candidates = questions.filter((q) => q.deletedAt === 0 && q.sourceYear === solMeta.year);
  if (candidates.length === 0) {
    return {
      questionId: 'unlinked',
      linkConfidence: 'غير مؤكد',
      linkReason: `لا توجد أسئلة مستخرجة لسنة ${solMeta.year} بعد.`,
    };
  }

  const solEx = normalizeNumToken(solMeta.exerciseNo);
  const solSub = normalizeNumToken(solMeta.subNo);

  const exact = candidates.find(
    (q) =>
      q.sourceSession === solMeta.session &&
      normalizeNumToken(q.exerciseNo) === solEx &&
      normalizeNumToken(q.subNo) === solSub,
  );
  if (exact) {
    return {
      questionId: exact.id,
      linkConfidence: 'مؤكد',
      linkReason: `تطابق تام على السنة (${solMeta.year}) والدورة (${solMeta.session}) والتمرين (${solMeta.exerciseNo}) والسؤال (${solMeta.subNo}).`,
    };
  }

  const probable = candidates.find(
    (q) =>
      normalizeNumToken(q.exerciseNo) === solEx &&
      normalizeNumToken(q.subNo) === solSub,
  );
  if (probable) {
    return {
      questionId: probable.id,
      linkConfidence: 'محتمل',
      linkReason: `تطابق السنة والتمرين والسؤال مع اختلاف أو غياب اسم الدورة (${probable.sourceSession} مقابل ${solMeta.session}).`,
    };
  }

  return {
    questionId: 'unlinked',
    linkConfidence: 'غير مؤكد',
    linkReason: `لم يتم العثور على مطابقة دقيقة للتمرين ${solMeta.exerciseNo} السؤال ${solMeta.subNo} في سنة ${solMeta.year}.`,
  };
}

export async function ingestAndExtractFiles(params: {
  uid: string;
  selectedFiles: File[];
  metadata: {
    displayName: string;
    type: FileType;
    subject: string;
    year: number;
    session: ExamSession;
  };
  lessons: LessonDoc[];
  existingQuestions: QuestionDoc[];
  modelName: string;
  customPromptOverride?: string;
  onProgress: (prog: IngestionProgress) => void;
}): Promise<{ fileId: string; warnings: string[]; questionsCount: number; solutionsCount: number }> {
  const { uid, selectedFiles, metadata, lessons, existingQuestions, modelName, onProgress } =
    params;

  // 1. Render all PDF pages / camera photos into ordered JPEG data URLs
  const pageDataUrls: string[] = [];
  for (const f of selectedFiles) {
    if (f.type === 'application/pdf' || f.name.toLowerCase().endsWith('.pdf')) {
      const pdfPages = await renderPdfToPageDataUrls(f, (done, total) => {
        onProgress({
          fileId: 'pending',
          phase: 'rendering',
          processedPages: done,
          totalPages: total,
          estimatedRemainingSec: Math.max(2, (total - done) * 2),
          message: `تحويل صفحات PDF إلى صور (${done}/${total})...`,
        });
      });
      pageDataUrls.push(...pdfPages);
    } else if (f.type.startsWith('image/')) {
      const imgDataUrl = await renderImageFileToDataUrl(f);
      pageDataUrls.push(imgDataUrl);
    }
  }

  if (pageDataUrls.length === 0) {
    throw new Error('لم يتم العثور على صفحات صالحة (PDF أو صور) في الملفات المختارة.');
  }

  const totalPages = pageDataUrls.length;
  const fileId = await createFileRecord({
    name: metadata.displayName,
    type: metadata.type,
    subject: metadata.subject,
    year: metadata.year,
    session: metadata.session,
    status: 'قيد المعالجة',
    pageCount: totalPages,
    processedPages: 0,
    storagePath: `users/${uid}/files/${metadata.displayName}`,
    pageUrls: [],
    warnings: [],
    deletedAt: 0,
  });

  // 2. Upload page images (with offline IndexedDB fallback)
  const pageUrls: string[] = [];
  for (let i = 0; i < totalPages; i += 1) {
    onProgress({
      fileId,
      phase: 'uploading',
      processedPages: i,
      totalPages,
      estimatedRemainingSec: Math.max(2, (totalPages - i) * 3),
      message: `حفظ صورة الصفحة ${i + 1} من ${totalPages}...`,
    });
    const url = await uploadPageImage(uid, fileId, i + 1, pageDataUrls[i]);
    pageUrls.push(url);
  }

  await updateFileProgress(fileId, { pageUrls });

  // 3. Process pages in batches of 3 via Gemini multimodal API
  const BATCH_SIZE = 3;
  const curriculumContext = lessons
    .filter((l) => l.deletedAt === 0 && l.subject === metadata.subject)
    .map((l) => `- ${l.name} (كفايات: ${l.competencies.join('، ')})`)
    .join('\n');

  const allExtractedQuestions: Array<z.infer<typeof PageExtractionResponseSchema>['questions'][number]> = [];
  const allExtractedSolutions: Array<z.infer<typeof PageExtractionResponseSchema>['solutions'][number]> = [];
  const warnings: string[] = [];
  let detectedTotalPoints = 20;
  let detectedDuration = metadata.type === 'وطني' ? 180 : 120;

  const startMs = Date.now();
  for (let offset = 0; offset < totalPages; offset += BATCH_SIZE) {
    const batchSlice = pageDataUrls.slice(offset, offset + BATCH_SIZE);
    const pageNumbers = batchSlice.map((_, idx) => offset + idx + 1);

    const elapsedSec = (Date.now() - startMs) / 1000;
    const pagesDone = offset;
    const secPerPage = pagesDone > 0 ? elapsedSec / pagesDone : 4;
    const estRem = Math.max(2, Math.round((totalPages - pagesDone) * secPerPage));

    onProgress({
      fileId,
      phase: 'extracting',
      processedPages: pagesDone,
      totalPages,
      estimatedRemainingSec: estRem,
      message: `استخراج الأسئلة والرموز الرياضية للصفحات ${pageNumbers.join('، ')}...`,
    });

    const images = batchSlice.map((dataUrl) => ({
      mimeType: 'image/jpeg' as const,
      base64Data: dataUrl.split(',')[1],
    }));

    const textPayload = `معلومات الملف المؤكدة:
- اسم الملف: ${metadata.displayName}
- النوع: ${metadata.type}
- المادة: ${metadata.subject}
- السنة: ${metadata.year}
- الدورة: ${metadata.session}
- أرقام الصفحات في هذه الدفعة: ${pageNumbers.join('، ')}

قائمة دروس المقرر الرسمي المعتمدة لهذه المادة (انسب كل سؤال لأحدها فقط):
${curriculumContext || 'لا توجد دروس مسجلة لهذه المادة بعد — ضع suggestedLessonName فارغاً إذا لم يطابق.'}

تعليمات إضافية: أرجع sourcePage مطابقاً لرقم الصفحة الفعلي من الأرقام (${pageNumbers.join('، ')}).`;

    try {
      const { data, meta } = await callServerAi<z.infer<typeof PageExtractionResponseSchema>>({
        task: 'files_extract',
        textPayload,
        images,
        requestedModel: modelName,
        customPromptOverride: params.customPromptOverride,
      });

      await logApiCall({
        engine: meta.engine,
        model: meta.model,
        promptVersion: meta.promptVersion,
        engineVersion: meta.engineVersion,
        durationMs: meta.durationMs,
        success: true,
        cached: meta.cached,
        inputSize: meta.inputSize,
        errorMessage: '',
      });

      if (data.detectedMetadata.totalPoints > 0) {
        detectedTotalPoints = data.detectedMetadata.totalPoints;
      }
      if (data.detectedMetadata.durationMinutes > 0) {
        detectedDuration = data.detectedMetadata.durationMinutes;
      }

      allExtractedQuestions.push(...data.questions);
      allExtractedSolutions.push(...data.solutions);
      warnings.push(...data.warnings);
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      warnings.push(`تعذر استخراج الصفحات ${pageNumbers.join('، ')}: ${errMsg}`);
      await logApiCall({
        engine: 'files',
        model: modelName,
        promptVersion: 'files-v1.0',
        engineVersion: ENGINE_VERSIONS.files,
        durationMs: 0,
        success: false,
        cached: false,
        inputSize: 0,
        errorMessage: errMsg,
      });
    }

    await updateFileProgress(fileId, {
      processedPages: Math.min(totalPages, offset + batchSlice.length),
      warnings,
    });
  }

  onProgress({
    fileId,
    phase: 'saving',
    processedPages: totalPages,
    totalPages,
    estimatedRemainingSec: 1,
    message: 'حفظ الأسئلة والربط الأولي بالتصحيحات...',
  });

  const mappedQuestions = allExtractedQuestions.map((q) => ({
    exerciseNo: q.exerciseNo,
    subNo: q.subNo,
    originalText: q.originalText,
    latex: q.latex,
    figuresDescription: q.figuresDescription,
    points: q.points,
    lessonId: matchLessonId(q.suggestedLessonName, metadata.subject, lessons),
    skill: q.skill,
    difficulty: q.difficulty,
    sourceFile: metadata.displayName,
    sourceYear: metadata.year,
    sourceSession: metadata.session,
    sourcePage: q.sourcePage,
    confirmed: false,
    readable: q.readable,
    evidenceType: q.evidenceType,
    confidence: q.confidence,
    engineVersion: ENGINE_VERSIONS.files,
    deletedAt: 0,
  }));

  const uniqueLessonIds = Array.from(
    new Set(mappedQuestions.map((q) => q.lessonId).filter((id) => id !== 'unassigned')),
  );

  // If this file contains corrections (or mixed exam+correction), match against existingQuestions
  const mappedSolutions = allExtractedSolutions.map((sol) => {
    const match = matchSolutionToQuestion(
      {
        year: metadata.year,
        session: metadata.session,
        exerciseNo: sol.exerciseNo,
        subNo: sol.subNo,
      },
      existingQuestions,
    );
    if (match.linkConfidence === 'غير مؤكد') {
      warnings.push(
        `تصحيح التمرين ${sol.exerciseNo} سؤال ${sol.subNo} غير مؤكد الربط: ${match.linkReason}`,
      );
    }
    return {
      questionId: match.questionId,
      officialText: sol.officialText,
      pointsBreakdown: sol.pointsBreakdown,
      acceptedMethods: sol.acceptedMethods,
      lostPointsErrors: sol.lostPointsErrors,
      modelAnswer: sol.modelAnswer,
      linkConfidence: match.linkConfidence,
      linkReason: match.linkReason,
      sourceFile: metadata.displayName,
      sourceYear: metadata.year,
      sourceSession: metadata.session,
      sourcePage: sol.sourcePage,
      evidenceType: 'ظهر فعلاً' as const,
      confidence: match.linkConfidence === 'مؤكد' ? ('عالية' as const) : ('متوسطة' as const),
      engineVersion: ENGINE_VERSIONS.files,
    };
  });

  if (mappedQuestions.some((q) => !q.readable)) {
    warnings.push('توجد أسئلة موسومة «غير مقروء» تتطلب مراجعتك قبل دخولها في التحليل.');
  }

  await createExamWithItems({
    exam: {
      kind: metadata.type === 'وطني' ? 'وطني' : metadata.type === 'فرض' ? 'فرض' : 'تمرين',
      subject: metadata.subject,
      year: metadata.year,
      session: metadata.session,
      sourceFileId: fileId,
      lessonIds: uniqueLessonIds,
      totalPoints: detectedTotalPoints,
      duration: detectedDuration,
      deletedAt: 0,
    },
    questions: mappedQuestions,
    solutions: mappedSolutions,
  });

  const finalStatus =
    allExtractedQuestions.length === 0 && allExtractedSolutions.length === 0 && warnings.length > 0
      ? 'فشل'
      : warnings.length > 0
        ? 'فيه تنبيهات'
        : 'مكتمل';

  await updateFileProgress(fileId, {
    status: finalStatus,
    processedPages: totalPages,
    warnings,
  });

  onProgress({
    fileId,
    phase: 'done',
    processedPages: totalPages,
    totalPages,
    estimatedRemainingSec: 0,
    message: 'اكتمل الاستخراج والمطابقة الأولية.',
  });

  return {
    fileId,
    warnings,
    questionsCount: mappedQuestions.length,
    solutionsCount: mappedSolutions.length,
  };
}
