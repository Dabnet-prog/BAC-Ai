import type { z } from 'zod';
import {
  logApiCall,
  saveAnalysisRecord,
  updateLessonStages,
  type LessonDoc,
  type QuestionDoc,
  type SolutionDoc,
} from '../../shared/firestore/repository';
import { callServerAi } from '../../shared/gemini/clientApi';
import { ENGINE_VERSIONS, type ScoringGuideSchema } from '../../shared/schemas/domain';

export type ScoringGuideReport = z.infer<typeof ScoringGuideSchema>;

export async function runCorrectionsAnalysis(params: {
  lesson: LessonDoc;
  questions: QuestionDoc[];
  solutions: SolutionDoc[];
  modelName: string;
  customPromptOverride?: string;
}): Promise<{ analysisId: string; report: ScoringGuideReport }> {
  const { lesson, questions, solutions, modelName, customPromptOverride } = params;

  const lessonQuestions = questions.filter(
    (q) => q.deletedAt === 0 && q.confirmed && q.lessonId === lesson.id,
  );

  if (lessonQuestions.length === 0) {
    throw new Error('لا توجد أسئلة مؤكدة لهذا الدرس بعد.');
  }

  const paired = lessonQuestions.map((q) => {
    const linked = solutions.find(
      (s) => s.questionId === q.id && (s.linkConfidence === 'مؤكد' || s.linkConfidence === 'محتمل'),
    );
    return { q, linked };
  });

  const withSolution = paired.filter((p) => Boolean(p.linked));
  if (withSolution.length === 0) {
    throw new Error(
      'لم يتم ربط أي سؤال من هذا الدرس بتصحيح رسمي مؤكد بعد. ارفع ملف التصحيح أو صرّح بتجاوز النقص.',
    );
  }

  const textPayload = JSON.stringify(
    {
      lesson: { id: lesson.id, subject: lesson.subject, name: lesson.name },
      linkedPairs: withSolution.map(({ q, linked }) => ({
        questionId: q.id,
        questionText: q.originalText,
        points: q.points,
        sourceFile: q.sourceFile,
        page: q.sourcePage,
        solution: {
          officialText: linked!.officialText,
          pointsBreakdown: linked!.pointsBreakdown,
          acceptedMethods: linked!.acceptedMethods,
          lostPointsErrors: linked!.lostPointsErrors,
          modelAnswer: linked!.modelAnswer,
          linkConfidence: linked!.linkConfidence,
          solutionFile: linked!.sourceFile,
          solutionPage: linked!.sourcePage,
        },
      })),
      questionsWithoutConfirmedSolution: paired
        .filter((p) => !p.linked)
        .map((p) => `${p.q.sourceFile} (ص ${p.q.sourcePage}) - ت${p.q.exerciseNo} س${p.q.subNo}`),
    },
    null,
    2,
  );

  const { data, meta } = await callServerAi<ScoringGuideReport>({
    task: 'corrections_analyze',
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

  const firstQ = withSolution[0].q;
  const analysisId = await saveAnalysisRecord({
    engine: 'corrections',
    lessonId: lesson.id,
    kind: 'دليل التنقيط',
    content: data as unknown as Record<string, unknown>,
    evidenceType: 'ظهر فعلاً',
    confidence: withSolution.length >= lessonQuestions.length * 0.5 ? 'عالية' : 'متوسطة',
    references: withSolution.slice(0, 40).map(({ q }) => ({
      questionId: q.id,
      sourceFile: q.sourceFile,
      page: q.sourcePage,
    })),
    inputHash: meta.inputHash,
    promptVersion: meta.promptVersion,
    engineVersion: ENGINE_VERSIONS.corrections,
    sourceFile: firstQ.sourceFile,
    sourceYear: firstQ.sourceYear,
    sourceSession: firstQ.sourceSession,
    sourcePage: firstQ.sourcePage,
  });

  await updateLessonStages(
    lesson.id,
    { ...lesson.stages, stage4: 'مكتملة' },
    lesson.masteredAt,
  );

  return { analysisId, report: data };
}
