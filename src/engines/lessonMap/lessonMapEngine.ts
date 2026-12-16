import type { z } from 'zod';
import {
  logApiCall,
  saveLessonMapRecord,
  updateLessonMapReadCards,
  updateLessonStages,
  type AnalysisDoc,
  type LessonDoc,
  type LessonMapDoc,
} from '../../shared/firestore/repository';
import { callServerAi } from '../../shared/gemini/clientApi';
import { ENGINE_VERSIONS, type LessonMapGeneratedSchema } from '../../shared/schemas/domain';

export type GeneratedLessonMap = z.infer<typeof LessonMapGeneratedSchema>;

export function canEnterStage5(lesson: LessonDoc): boolean {
  const ok = (s: string) => s === 'مكتملة' || s === 'متجاوزة بإقراري';
  return (
    ok(lesson.stages.stage1) &&
    ok(lesson.stages.stage2) &&
    ok(lesson.stages.stage3) &&
    ok(lesson.stages.stage4)
  );
}

export async function buildLessonMap(params: {
  lesson: LessonDoc;
  analyses: AnalysisDoc[];
  existingMaps: LessonMapDoc[];
  modelName: string;
  customPromptOverride?: string;
}): Promise<{ mapId: string; version: number; generated: GeneratedLessonMap }> {
  const { lesson, analyses, existingMaps, modelName, customPromptOverride } = params;

  if (!canEnterStage5(lesson)) {
    throw new Error(
      'لا يمكن بدء المرحلة 5 (خريطة الدرس) قبل إكمال المراحل 1 إلى 4 أو الإقرار بتجاوز النقص في كل منها.',
    );
  }

  const lessonAnalyses = analyses.filter((a) => a.lessonId === lesson.id);
  const nationals = lessonAnalyses.find((a) => a.engine === 'nationals');
  const exams = lessonAnalyses.find((a) => a.engine === 'exams');
  const variations = lessonAnalyses.find((a) => a.engine === 'variations');
  const corrections = lessonAnalyses.find((a) => a.engine === 'corrections');

  const textPayload = JSON.stringify(
    {
      lesson: {
        id: lesson.id,
        subject: lesson.subject,
        name: lesson.name,
        officialCompetencies: lesson.competencies,
      },
      nationalsReport: nationals?.content || null,
      examsReport: exams?.content || null,
      variationsReport: variations?.content || null,
      scoringGuide: corrections?.content || null,
    },
    null,
    2,
  );

  const { data, meta } = await callServerAi<GeneratedLessonMap>({
    task: 'lesson_map_build',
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

  const latestVersion = existingMaps
    .filter((m) => m.lessonId === lesson.id)
    .reduce((max, m) => Math.max(max, m.version), 0);
  const nextVersion = latestVersion + 1;

  const mapId = await saveLessonMapRecord({
    lessonId: lesson.id,
    layers: data.layers,
    scoringGuideId: corrections?.id || '',
    studySection: data.studySection as unknown as {
      elements: Array<Record<string, unknown>>;
      guidedStudyOrder: Array<Record<string, unknown>>;
    },
    readCardIds: [],
    version: nextVersion,
    inputHash: meta.inputHash,
    promptVersion: meta.promptVersion,
    engineVersion: ENGINE_VERSIONS.lessonMap,
  });

  if (lesson.stages.stage5 === 'لم تبدأ') {
    await updateLessonStages(
      lesson.id,
      { ...lesson.stages, stage5: 'جارية' },
      lesson.masteredAt,
    );
  }

  return { mapId, version: nextVersion, generated: data };
}

export async function toggleStudyCardUnderstood(params: {
  lesson: LessonDoc;
  map: LessonMapDoc;
  cardId: string;
}): Promise<string[]> {
  const { lesson, map, cardId } = params;
  const exists = map.readCardIds.includes(cardId);
  const updated = exists
    ? map.readCardIds.filter((id) => id !== cardId)
    : [...map.readCardIds, cardId];

  await updateLessonMapReadCards(map.id, updated);

  const totalStudyCards = map.studySection.elements.length;
  const allRead = totalStudyCards > 0 && updated.length >= totalStudyCards;
  const nextStage5 = allRead ? 'مكتملة' : 'جارية';

  if (lesson.stages.stage5 !== nextStage5) {
    await updateLessonStages(
      lesson.id,
      { ...lesson.stages, stage5: nextStage5 },
      lesson.masteredAt,
    );
  }

  return updated;
}
