import type { z } from 'zod';
import {
  logApiCall,
  saveAnalysisRecord,
  updateLessonStages,
  type AnalysisDoc,
  type ExamDoc,
  type LessonDoc,
  type QuestionDoc,
} from '../../shared/firestore/repository';
import { callServerAi } from '../../shared/gemini/clientApi';
import {
  ENGINE_VERSIONS,
  type ExamsDecompositionSchema,
  type LessonStages,
  type VariationMapSchema,
} from '../../shared/schemas/domain';

export type ExamsDecompositionReport = z.infer<typeof ExamsDecompositionSchema>;
export type VariationMapReport = z.infer<typeof VariationMapSchema>;

export async function runExamsDecomposition(params: {
  lesson: LessonDoc;
  questions: QuestionDoc[];
  exams: ExamDoc[];
  nationalsAnalysis?: AnalysisDoc;
  modelName: string;
  customPromptOverride?: string;
}): Promise<{ analysisId: string; report: ExamsDecompositionReport }> {
  const { lesson, questions, exams, nationalsAnalysis, modelName, customPromptOverride } = params;

  const classExamIds = new Set(
    exams.filter((e) => e.deletedAt === 0 && e.kind === 'فرض').map((e) => e.id),
  );

  const confirmedDevoirQuestions = questions.filter(
    (q) =>
      q.deletedAt === 0 &&
      q.confirmed &&
      q.readable &&
      q.lessonId === lesson.id &&
      classExamIds.has(q.examId),
  );

  if (confirmedDevoirQuestions.length === 0) {
    throw new Error(
      'لا توجد أسئلة فروض محروسة مؤكدة لهذا الدرس. ارفع فرضاً واحداً على الأقل أو صرّح بغياب الفروض لتجاوز المرحلة.',
    );
  }

  const textPayload = JSON.stringify(
    {
      lesson: { id: lesson.id, subject: lesson.subject, name: lesson.name },
      confirmedClassExamQuestions: confirmedDevoirQuestions.map((q) => ({
        questionId: q.id,
        originalText: q.originalText,
        latex: q.latex,
        skill: q.skill,
        points: q.points,
        sourceFile: q.sourceFile,
        year: q.sourceYear,
        page: q.sourcePage,
      })),
      nationalsReferenceSummary: nationalsAnalysis ? nationalsAnalysis.content : null,
    },
    null,
    2,
  );

  const { data, meta } = await callServerAi<ExamsDecompositionReport>({
    task: 'exams_analyze',
    textPayload,
    requestedModel: modelName,
    customPromptOverride,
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

  const firstQ = confirmedDevoirQuestions[0];
  const analysisId = await saveAnalysisRecord({
    engine: 'exams',
    lessonId: lesson.id,
    kind: 'تقرير الفروض',
    content: data as unknown as Record<string, unknown>,
    evidenceType: 'ظهر فعلاً',
    confidence: confirmedDevoirQuestions.length >= 2 ? 'عالية' : 'متوسطة',
    references: confirmedDevoirQuestions.slice(0, 40).map((q) => ({
      questionId: q.id,
      sourceFile: q.sourceFile,
      page: q.sourcePage,
    })),
    inputHash: meta.inputHash,
    promptVersion: meta.promptVersion,
    engineVersion: ENGINE_VERSIONS.exams,
    sourceFile: firstQ.sourceFile,
    sourceYear: firstQ.sourceYear,
    sourceSession: firstQ.sourceSession,
    sourcePage: firstQ.sourcePage,
  });

  await updateLessonStages(
    lesson.id,
    { ...lesson.stages, stage2: 'مكتملة' },
    lesson.masteredAt,
  );

  return { analysisId, report: data };
}

export async function runVariationsAnalysis(params: {
  lesson: LessonDoc;
  questions: QuestionDoc[];
  modelName: string;
  customPromptOverride?: string;
}): Promise<{ analysisId: string; report: VariationMapReport }> {
  const { lesson, questions, modelName, customPromptOverride } = params;

  const lessonQuestions = questions.filter(
    (q) => q.deletedAt === 0 && q.confirmed && q.readable && q.lessonId === lesson.id,
  );

  if (lessonQuestions.length === 0) {
    throw new Error(
      'لا توجد أسئلة أو تمارين مؤكدة لهذا الدرس. يرجى تأكيد سؤالين على الأقل أو التصريح بالنقص.',
    );
  }

  const textPayload = JSON.stringify(
    {
      lesson: {
        id: lesson.id,
        subject: lesson.subject,
        name: lesson.name,
        competencies: lesson.competencies,
      },
      questions: lessonQuestions.map((q) => ({
        questionId: q.id,
        originalText: q.originalText,
        latex: q.latex,
        figuresDescription: q.figuresDescription,
        skill: q.skill,
        sourceFile: q.sourceFile,
        year: q.sourceYear,
        page: q.sourcePage,
      })),
    },
    null,
    2,
  );

  const { data, meta } = await callServerAi<VariationMapReport>({
    task: 'variations_analyze',
    textPayload,
    requestedModel: modelName,
    customPromptOverride,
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

  const firstQ = lessonQuestions[0];
  const analysisId = await saveAnalysisRecord({
    engine: 'variations',
    lessonId: lesson.id,
    kind: 'خريطة الصياغات',
    content: data as unknown as Record<string, unknown>,
    evidenceType: 'استنتاج',
    confidence: lessonQuestions.length >= 4 ? 'عالية' : 'متوسطة',
    references: lessonQuestions.slice(0, 40).map((q) => ({
      questionId: q.id,
      sourceFile: q.sourceFile,
      page: q.sourcePage,
    })),
    inputHash: meta.inputHash,
    promptVersion: meta.promptVersion,
    engineVersion: ENGINE_VERSIONS.variations,
    sourceFile: firstQ.sourceFile,
    sourceYear: firstQ.sourceYear,
    sourceSession: firstQ.sourceSession,
    sourcePage: firstQ.sourcePage,
  });

  await updateLessonStages(
    lesson.id,
    { ...lesson.stages, stage3: 'مكتملة' },
    lesson.masteredAt,
  );

  return { analysisId, report: data };
}

export async function declareStageBypass(
  lesson: LessonDoc,
  stageKey: keyof Pick<LessonStages, 'stage1' | 'stage2' | 'stage3' | 'stage4'>,
): Promise<void> {
  await updateLessonStages(
    lesson.id,
    { ...lesson.stages, [stageKey]: 'متجاوزة بإقراري' },
    lesson.masteredAt,
  );
}
