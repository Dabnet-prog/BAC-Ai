import type { z } from 'zod';
import {
  logApiCall,
  saveAnalysisRecord,
  updateLessonStages,
  type ExamDoc,
  type LessonDoc,
  type QuestionDoc,
} from '../../shared/firestore/repository';
import { callServerAi } from '../../shared/gemini/clientApi';
import { ENGINE_VERSIONS, type NationalsReportSchema } from '../../shared/schemas/domain';

export type NationalsReport = z.infer<typeof NationalsReportSchema>;

export async function runNationalsAnalysis(params: {
  lesson: LessonDoc;
  questions: QuestionDoc[];
  exams: ExamDoc[];
  modelName: string;
  customPromptOverride?: string;
}): Promise<{ analysisId: string; report: NationalsReport }> {
  const { lesson, questions, exams, modelName, customPromptOverride } = params;

  const nationalExamIds = new Set(
    exams.filter((e) => e.deletedAt === 0 && e.kind === 'وطني').map((e) => e.id),
  );

  const confirmedNationalQuestions = questions.filter(
    (q) =>
      q.deletedAt === 0 &&
      q.confirmed &&
      q.readable &&
      q.lessonId === lesson.id &&
      nationalExamIds.has(q.examId),
  );

  if (confirmedNationalQuestions.length === 0) {
    throw new Error(
      'لا توجد أسئلة وطنيات مؤكدة ومنسوبة لهذا الدرس بعد. يرجى رفع ملفات الوطنيات وتأكيد استخراجها في المكتبة أولاً.',
    );
  }

  const textPayload = JSON.stringify(
    {
      lesson: {
        id: lesson.id,
        subject: lesson.subject,
        name: lesson.name,
        officialCompetencies: lesson.competencies,
      },
      confirmedQuestions: confirmedNationalQuestions.map((q) => ({
        questionId: q.id,
        exerciseNo: q.exerciseNo,
        subNo: q.subNo,
        originalText: q.originalText,
        latex: q.latex,
        figuresDescription: q.figuresDescription,
        points: q.points,
        skill: q.skill,
        sourceFile: q.sourceFile,
        year: q.sourceYear,
        session: q.sourceSession,
        page: q.sourcePage,
      })),
    },
    null,
    2,
  );

  const { data, meta } = await callServerAi<NationalsReport>({
    task: 'nationals_analyze',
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

  const firstQ = confirmedNationalQuestions[0];
  const allRefs = confirmedNationalQuestions.slice(0, 40).map((q) => ({
    questionId: q.id,
    sourceFile: q.sourceFile,
    page: q.sourcePage,
  }));

  const analysisId = await saveAnalysisRecord({
    engine: 'nationals',
    lessonId: lesson.id,
    kind: 'تقرير الوطنيات',
    content: data as unknown as Record<string, unknown>,
    evidenceType: 'ظهر فعلاً',
    confidence: confirmedNationalQuestions.length >= 3 ? 'عالية' : 'متوسطة',
    references: allRefs,
    inputHash: meta.inputHash,
    promptVersion: meta.promptVersion,
    engineVersion: ENGINE_VERSIONS.nationals,
    sourceFile: firstQ.sourceFile,
    sourceYear: firstQ.sourceYear,
    sourceSession: firstQ.sourceSession,
    sourcePage: firstQ.sourcePage,
  });

  await updateLessonStages(
    lesson.id,
    { ...lesson.stages, stage1: 'مكتملة' },
    lesson.masteredAt,
  );

  return { analysisId, report: data };
}
