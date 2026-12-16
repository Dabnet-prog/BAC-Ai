import type { z } from 'zod';
import {
  createAttemptRecord,
  logApiCall,
  updateAttemptReviewStatus,
  updateLessonStages,
  type AnalysisDoc,
  type AttemptDoc,
  type LessonDoc,
  type LessonMapDoc,
  type UserSettingsDoc,
} from '../../shared/firestore/repository';
import { callGenerateVerifiedQuestion, callServerAi } from '../../shared/gemini/clientApi';
import {
  ENGINE_VERSIONS,
  type AttemptGradingSchema,
  type GeneratedQuestionOutputSchema,
  type HandwritingOcrSchema,
} from '../../shared/schemas/domain';

export type GeneratedBlindQuestion = z.infer<typeof GeneratedQuestionOutputSchema>;
export type AttemptGradingResult = z.infer<typeof AttemptGradingSchema>;
export type HandwritingOcrResult = z.infer<typeof HandwritingOcrSchema>;

export function canStartBlindTesting(lesson: LessonDoc): boolean {
  return lesson.stages.stage6 === 'مكتملة';
}

export async function generateVerifiedQuestion(params: {
  lesson: LessonDoc;
  lessonMap?: LessonMapDoc;
  scoringGuide?: AnalysisDoc;
  targetSkill?: string;
  difficultyBias?: 'أساسي' | 'متوسط' | 'متقدم';
  modeLabel: string;
  generatorModel: string;
  auditorModel: string;
  customPromptOverride?: string;
}): Promise<GeneratedBlindQuestion> {
  const textPayload = JSON.stringify(
    {
      lesson: {
        subject: params.lesson.subject,
        name: params.lesson.name,
        competencies: params.lesson.competencies,
      },
      mode: params.modeLabel,
      targetSkill: params.targetSkill || params.lesson.competencies[0] || params.lesson.name,
      difficultyBias: params.difficultyBias || 'متوسط',
      lessonMapLayers: params.lessonMap?.layers || null,
      scoringGuideSummary: params.scoringGuide?.content || null,
    },
    null,
    2,
  );

  const { data, meta, auditMeta } = await callGenerateVerifiedQuestion<GeneratedBlindQuestion>({
    textPayload,
    generatorModel: params.generatorModel,
    auditorModel: params.auditorModel,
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
  if (auditMeta) {
    await logApiCall({
      engine: auditMeta.engine,
      model: auditMeta.model,
      promptVersion: auditMeta.promptVersion,
      engineVersion: auditMeta.engineVersion,
      durationMs: auditMeta.durationMs,
      success: true,
      cached: auditMeta.cached,
      inputSize: auditMeta.inputSize,
      errorMessage: '',
    });
  }

  return data;
}

export async function transcribeHandwrittenAnswer(params: {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  questionText: string;
  modelName: string;
}): Promise<HandwritingOcrResult> {
  const { data, meta } = await callServerAi<HandwritingOcrResult>({
    task: 'training_ocr_handwriting',
    textPayload: `اقرأ إجابة التلميذ المكتوبة بخط اليد لهذا السؤال كما هي بالضبط:\n${params.questionText}`,
    images: [{ mimeType: params.mimeType, base64Data: params.imageBase64 }],
    requestedModel: params.modelName,
    skipCache: true,
  });

  await logApiCall({
    engine: meta.engine,
    model: meta.model,
    promptVersion: meta.promptVersion,
    engineVersion: meta.engineVersion,
    durationMs: meta.durationMs,
    success: true,
    cached: false,
    inputSize: meta.inputSize,
    errorMessage: '',
  });

  return data;
}

function computeNextReviewMs(params: {
  accuracy: number;
  consecutiveSuccesses: number;
  timeFactor: number;
}): number {
  const dayMs = 24 * 60 * 60 * 1000;
  if (params.accuracy < 0.5) {
    return Date.now() + Math.round(0.5 * dayMs);
  }
  if (params.accuracy < 0.85) {
    return Date.now() + Math.round(1 * dayMs);
  }
  const spacingDays = Math.min(21, Math.pow(2, params.consecutiveSuccesses + 1) * params.timeFactor);
  return Date.now() + Math.round(spacingDays * dayMs);
}

export async function gradeAndRecordAttempt(params: {
  lesson: LessonDoc;
  mode: 'تدريب' | 'أعمى' | 'امتحان كامل';
  questionRef: string;
  questionKind: 'حقيقي' | 'مولد';
  promptText: string;
  maxScore: number;
  expectedSeconds: number;
  studentAnswer: string;
  timeSpentSec: number;
  usedHint: boolean;
  scoringGuide?: AnalysisDoc;
  officialAnswerHint?: string;
  lessonAttempts: AttemptDoc[];
  settings: UserSettingsDoc;
  reviewingOpenAttempt?: AttemptDoc;
}): Promise<{ attemptId: string; grading: AttemptGradingResult; stagesUpdated: LessonDoc['stages'] }> {
  const {
    lesson,
    mode,
    questionRef,
    questionKind,
    promptText,
    maxScore,
    expectedSeconds,
    studentAnswer,
    timeSpentSec,
    usedHint,
    scoringGuide,
    officialAnswerHint,
    lessonAttempts,
    settings,
    reviewingOpenAttempt,
  } = params;

  const textPayload = JSON.stringify(
    {
      lesson: { subject: lesson.subject, name: lesson.name },
      questionText: promptText,
      maxScore,
      usedHint,
      timeSpentSeconds: timeSpentSec,
      expectedSeconds,
      studentAnswer,
      officialAnswerOrRubric: officialAnswerHint || null,
      lessonScoringGuide: scoringGuide?.content || null,
    },
    null,
    2,
  );

  const { data: grading, meta } = await callServerAi<AttemptGradingResult>({
    task: 'training_grade',
    textPayload,
    requestedModel: settings.models.training || 'gemini-4-hydrogen',
    skipCache: true,
  });

  await logApiCall({
    engine: meta.engine,
    model: meta.model,
    promptVersion: meta.promptVersion,
    engineVersion: meta.engineVersion,
    durationMs: meta.durationMs,
    success: true,
    cached: false,
    inputSize: meta.inputSize,
    errorMessage: '',
  });

  // Penalize score slightly if hint was used during practice (documented in UI)
  const effectiveScore = usedHint
    ? Math.max(0, Number((grading.score * 0.85).toFixed(2)))
    : Math.min(maxScore, grading.score);

  const ratio = maxScore > 0 ? effectiveScore / maxScore : 0;
  const hasErrors = grading.errorTypes.length > 0 || ratio < settings.masteryThreshold;

  const nextConsecutive = !hasErrors ? 1 : 0;
  const nextReviewAt = computeNextReviewMs({
    accuracy: ratio,
    consecutiveSuccesses: nextConsecutive,
    timeFactor: settings.timeFactor,
  });

  const attemptStatus = hasErrors ? ('مفتوح' as const) : ('مغلق' as const);

  const attemptId = await createAttemptRecord({
    lessonId: lesson.id,
    mode,
    questionRef,
    questionKind,
    promptText,
    answer: studentAnswer,
    score: effectiveScore,
    maxScore,
    timeSpent: timeSpentSec,
    usedHint,
    errorTypes: grading.errorTypes,
    errorReason: grading.rootCauseSentence,
    gradingDetails: grading as unknown as Record<string, unknown>,
    consecutiveSuccesses: nextConsecutive,
    nextReviewAt,
    status: attemptStatus,
  });

  // If this attempt is reviewing an existing open error in Stage 8:
  let closedReviewedAttempt = false;
  if (reviewingOpenAttempt && reviewingOpenAttempt.status === 'مفتوح') {
    if (!hasErrors) {
      const updatedConsecutive = reviewingOpenAttempt.consecutiveSuccesses + 1;
      const isNowClosed = updatedConsecutive >= 2;
      if (isNowClosed) closedReviewedAttempt = true;
      await updateAttemptReviewStatus(reviewingOpenAttempt.id, {
        consecutiveSuccesses: updatedConsecutive,
        nextReviewAt: computeNextReviewMs({
          accuracy: ratio,
          consecutiveSuccesses: updatedConsecutive,
          timeFactor: settings.timeFactor,
        }),
        status: isNowClosed ? 'مغلق' : 'مفتوح',
      });
    } else {
      await updateAttemptReviewStatus(reviewingOpenAttempt.id, {
        consecutiveSuccesses: 0,
        nextReviewAt: Date.now() + 12 * 60 * 60 * 1000,
        status: 'مفتوح',
      });
    }
  }

  // Recompute lesson stages 6, 7, 8
  const allAttempts = [
    ...lessonAttempts,
    {
      id: attemptId,
      ownerId: lesson.ownerId,
      lessonId: lesson.id,
      mode,
      questionRef,
      questionKind,
      promptText,
      answer: studentAnswer,
      score: effectiveScore,
      maxScore,
      timeSpent: timeSpentSec,
      usedHint,
      errorTypes: grading.errorTypes,
      errorReason: grading.rootCauseSentence,
      gradingDetails: grading as unknown as Record<string, unknown>,
      consecutiveSuccesses: nextConsecutive,
      nextReviewAt,
      status: attemptStatus,
    },
  ];

  const practiceNoHintCount = allAttempts.filter(
    (a) => a.mode === 'تدريب' && !a.usedHint,
  ).length;
  const openErrorCount = allAttempts.filter((a) => {
    if (closedReviewedAttempt && reviewingOpenAttempt && a.id === reviewingOpenAttempt.id) {
      return false;
    }
    return a.status === 'مفتوح';
  }).length;

  const blindAttempts = allAttempts.filter((a) => a.mode === 'أعمى' || a.mode === 'امتحان كامل');
  const latestBlind = blindAttempts[blindAttempts.length - 1];
  const latestBlindAccuracy =
    latestBlind && latestBlind.maxScore > 0 ? latestBlind.score / latestBlind.maxScore : 0;

  const nextStages = { ...lesson.stages };
  if (practiceNoHintCount >= settings.minPracticeAttempts) {
    nextStages.stage6 = 'مكتملة';
  } else if (practiceNoHintCount > 0) {
    nextStages.stage6 = 'جارية';
  }

  let masteredAt = lesson.masteredAt;
  if (nextStages.stage6 === 'مكتملة') {
    if (mode === 'أعمى' || mode === 'امتحان كامل') {
      const withinTime = timeSpentSec <= expectedSeconds * settings.timeFactor;
      if (latestBlindAccuracy >= settings.masteryThreshold && withinTime && openErrorCount === 0) {
        nextStages.stage7 = 'مكتملة';
        nextStages.stage8 = 'مكتملة';
        masteredAt = Date.now();
      } else {
        nextStages.stage7 = 'جارية';
        nextStages.stage8 = openErrorCount > 0 ? 'جارية' : nextStages.stage8;
      }
    } else if (reviewingOpenAttempt && openErrorCount === 0 && nextStages.stage7 === 'مكتملة') {
      nextStages.stage8 = 'مكتملة';
      masteredAt = Date.now();
    } else if (openErrorCount > 0 && nextStages.stage7 !== 'لم تبدأ') {
      // Section 3 rule: Stage 8 loops back to Stage 7 until open errors close
      nextStages.stage7 = 'جارية';
      nextStages.stage8 = 'جارية';
    }
  }

  await updateLessonStages(lesson.id, nextStages, masteredAt);

  return {
    attemptId,
    grading: { ...grading, score: effectiveScore },
    stagesUpdated: nextStages,
  };
}

export const TRAINING_ENGINE_VERSION = ENGINE_VERSIONS.training;
