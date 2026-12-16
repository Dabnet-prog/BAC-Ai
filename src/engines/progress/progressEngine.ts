import {
  upsertLessonProgress,
  type AttemptDoc,
  type LessonDoc,
  type ProgressDoc,
  type QuestionDoc,
  type UserSettingsDoc,
} from '../../shared/firestore/repository';
import { STAGE_METADATA } from '../../shared/schemas/domain';

export interface LessonTelemetry {
  lesson: LessonDoc;
  currentStageNumber: number;
  currentStageTitle: string;
  attemptsCount: number;
  accuracy: number | null;
  avgTimeSec: number | null;
  mastery: number | null;
  openErrorsCount: number;
  nextReviewAt: number;
  xp: number;
  priorityScore: number;
  pointsWeight: number;
}

export function getActiveStageNumber(lesson: LessonDoc): number {
  for (const meta of STAGE_METADATA) {
    const status = lesson.stages[meta.key];
    if (status === 'لم تبدأ' || status === 'جارية') {
      return meta.number;
    }
  }
  return 8;
}

export function computeLessonTelemetry(params: {
  lesson: LessonDoc;
  attempts: AttemptDoc[];
  questions: QuestionDoc[];
  settings: UserSettingsDoc;
}): LessonTelemetry {
  const { lesson, attempts, questions, settings } = params;
  const lessonAttempts = attempts.filter((a) => a.lessonId === lesson.id);
  const currentStageNumber = getActiveStageNumber(lesson);
  const currentStageTitle =
    STAGE_METADATA.find((s) => s.number === currentStageNumber)?.title || 'التصحيح والتطوير';

  const lessonQuestions = questions.filter(
    (q) => q.deletedAt === 0 && q.confirmed && q.lessonId === lesson.id,
  );
  const pointsWeight = lessonQuestions.reduce((acc, q) => acc + (q.points || 1), 0) || 2;

  const examMs = settings.nationalExamDate ? Date.parse(settings.nationalExamDate) : Date.now() + 90 * 86400000;
  const daysLeft = Math.max(1, Math.ceil((examMs - Date.now()) / 86400000));
  const examProximity = Math.min(3, 30 / daysLeft + 0.5);

  if (lessonAttempts.length === 0) {
    const weakness = 1.0;
    return {
      lesson,
      currentStageNumber,
      currentStageTitle,
      attemptsCount: 0,
      accuracy: null,
      avgTimeSec: null,
      mastery: null,
      openErrorsCount: 0,
      nextReviewAt: 0,
      xp: 0,
      priorityScore: Number((pointsWeight * weakness * examProximity).toFixed(2)),
      pointsWeight,
    };
  }

  // Weight recent attempts and harder modes higher
  let weightedSum = 0;
  let weightTotal = 0;
  let totalRatio = 0;
  let totalTime = 0;
  let xp = 0;

  lessonAttempts.forEach((att, idx) => {
    const ratio = att.maxScore > 0 ? Math.min(1, att.score / att.maxScore) : 0;
    const recencyWeight = 1 + (idx / lessonAttempts.length) * 1.2;
    const modeWeight = att.mode === 'امتحان كامل' ? 1.5 : att.mode === 'أعمى' ? 1.3 : 1.0;
    const w = recencyWeight * modeWeight;
    weightedSum += ratio * w;
    weightTotal += w;
    totalRatio += ratio;
    totalTime += att.timeSpent;
    xp += Math.round(ratio * 25 + (att.mode === 'أعمى' ? 15 : 5));
  });

  const accuracy = Number((totalRatio / lessonAttempts.length).toFixed(3));
  const avgTimeSec = Math.round(totalTime / lessonAttempts.length);
  const mastery = Number((weightedSum / Math.max(1, weightTotal)).toFixed(3));
  const openErrorsCount = lessonAttempts.filter((a) => a.status === 'مفتوح').length;

  const futureReviews = lessonAttempts
    .map((a) => a.nextReviewAt)
    .filter((t) => t > 0)
    .sort((a, b) => a - b);
  const nextReviewAt = futureReviews[0] || 0;

  const weakness = Math.max(0.1, 1 - mastery + openErrorsCount * 0.15);
  const priorityScore = Number((pointsWeight * weakness * examProximity).toFixed(2));

  return {
    lesson,
    currentStageNumber,
    currentStageTitle,
    attemptsCount: lessonAttempts.length,
    accuracy,
    avgTimeSec,
    mastery,
    openErrorsCount,
    nextReviewAt,
    xp,
    priorityScore,
    pointsWeight,
  };
}

export async function syncLessonProgressToFirestore(params: {
  telemetry: LessonTelemetry;
  existingProgress?: ProgressDoc;
}): Promise<string> {
  const { telemetry, existingProgress } = params;
  return upsertLessonProgress(existingProgress?.id || null, {
    lessonId: telemetry.lesson.id,
    stage: telemetry.currentStageNumber,
    accuracy: telemetry.accuracy ?? 0,
    avgTime: telemetry.avgTimeSec ?? 0,
    mastery: telemetry.mastery ?? 0,
    openErrors: telemetry.openErrorsCount,
    nextReviewAt: telemetry.nextReviewAt,
    xp: telemetry.xp,
  });
}

export function computeOverallReadinessEstimate(telemetries: LessonTelemetry[]): {
  estimate20: number | null;
  basedOnLessonsCount: number;
  label: string;
} {
  const measured = telemetries.filter((t) => t.mastery !== null);
  if (measured.length === 0) {
    return {
      estimate20: null,
      basedOnLessonsCount: 0,
      label: 'تقدير مبني على بياناتي فقط — لا توجد محاولات مسجلة بعد',
    };
  }
  const avgMastery = measured.reduce((sum, t) => sum + (t.mastery ?? 0), 0) / measured.length;
  return {
    estimate20: Number((avgMastery * 20).toFixed(1)),
    basedOnLessonsCount: measured.length,
    label: `تقدير مبني على بياناتي فقط (${measured.length} دروس ممارسة)`,
  };
}
