import type { z } from 'zod';
import {
  createEvolutionProposal,
  createRealResultRecord,
  decideEvolutionProposal,
  logApiCall,
  savePromptVersionRecord,
  togglePromptVersionActive,
  type AttemptDoc,
  type EvolutionProposalDoc,
  type FeedbackDoc,
  type PromptVersionDoc,
  type RealResultDoc,
  type UserSettingsDoc,
} from '../../shared/firestore/repository';
import { callServerAi } from '../../shared/gemini/clientApi';
import type {
  EvolutionProposalsResponseSchema,
  RealResultOcrSchema,
} from '../../shared/schemas/domain';

export type RealResultOcr = z.infer<typeof RealResultOcrSchema>;
export type EvolutionProposalsPayload = z.infer<typeof EvolutionProposalsResponseSchema>;

export async function extractRealResultFromSheet(params: {
  imageBase64: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  modelName: string;
}): Promise<RealResultOcr> {
  const { data, meta } = await callServerAi<RealResultOcr>({
    task: 'real_result_ocr',
    textPayload: 'استخرج بيانات النتيجة الحقيقية وتفصيل النقط والأخطاء من ورقة الفرض المصورة.',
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

export async function recordRealResult(
  input: Omit<RealResultDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  return createRealResultRecord(input);
}

export function computeCalibrationSummary(params: {
  realResults: RealResultDoc[];
  readinessEstimate20: number | null;
  feedback: FeedbackDoc[];
}): {
  realAverage20: number | null;
  calibrationDelta: number | null;
  uncoveredCount: number;
  positiveFeedbackRatio: number | null;
  dataPointsCount: number;
  hasSufficientData: boolean;
} {
  const { realResults, readinessEstimate20, feedback } = params;
  const dataPointsCount = realResults.length + feedback.length;
  const hasSufficientData = realResults.length >= 3 || dataPointsCount >= 3;

  const realAverage20 =
    realResults.length > 0
      ? Number(
          (realResults.reduce((sum, r) => sum + r.score20, 0) / realResults.length).toFixed(2),
        )
      : null;

  const calibrationDelta =
    realAverage20 !== null && readinessEstimate20 !== null
      ? Number((readinessEstimate20 - realAverage20).toFixed(2))
      : null;

  const uncoveredCount = realResults.filter(
    (r) => r.uncoveredCompetencyNote.trim().length > 0,
  ).length;

  const positiveFeedbackRatio =
    feedback.length > 0
      ? Number(
          (feedback.filter((f) => f.rating === 'مفيد').length / feedback.length).toFixed(2),
        )
      : null;

  return {
    realAverage20,
    calibrationDelta,
    uncoveredCount,
    positiveFeedbackRatio,
    dataPointsCount,
    hasSufficientData,
  };
}

export async function generateControlledEvolutionProposals(params: {
  realResults: RealResultDoc[];
  attempts: AttemptDoc[];
  feedback: FeedbackDoc[];
  readinessEstimate20: number | null;
  settings: UserSettingsDoc;
}): Promise<string[]> {
  const { realResults, attempts, feedback, readinessEstimate20, settings } = params;
  const summary = computeCalibrationSummary({ realResults, readinessEstimate20, feedback });

  if (summary.dataPointsCount === 0 && attempts.length === 0) {
    throw new Error(
      'لا توجد نتائج حقيقية أو تقييمات أو محاولات كافية بعد. أضف بياناتك الحقيقية أولاً.',
    );
  }

  const textPayload = JSON.stringify(
    {
      dataPointsCount: summary.dataPointsCount,
      minimumRequiredForHighConfidence: 3,
      realResults: realResults.map((r) => ({
        subject: r.subject,
        date: r.date,
        kind: r.kind,
        score20: r.score20,
        lostPointsErrorTypes: r.lostPointsErrorTypes,
        uncoveredCompetencyNote: r.uncoveredCompetencyNote,
      })),
      readinessEstimate20,
      calibrationDelta: summary.calibrationDelta,
      feedbackRatings: feedback.map((f) => ({
        rating: f.rating,
        reason: f.reason,
      })),
      errorFrequencyInAttempts: attempts.reduce<Record<string, number>>((acc, a) => {
        for (const err of a.errorTypes) {
          acc[err] = (acc[err] || 0) + 1;
        }
        return acc;
      }, {}),
    },
    null,
    2,
  );

  const { data, meta } = await callServerAi<EvolutionProposalsPayload>({
    task: 'evolution_propose',
    textPayload,
    requestedModel: settings.models.evolution || 'gemini-4-hydrogen',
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

  const confidenceLevel = summary.hasSufficientData ? ('عالية' as const) : ('ثقة منخفضة' as const);
  const createdIds: string[] = [];

  for (const prop of data.proposals) {
    const id = await createEvolutionProposal({
      targetEngine: prop.targetEngine,
      observation: prop.observation,
      evidence: prop.evidence,
      proposedChange: prop.proposedChange,
      expectedImpact: prop.expectedImpact,
      confidenceLevel,
      dataPointsCount: summary.dataPointsCount,
      status: 'معلق',
      impactBefore:
        summary.realAverage20 !== null
          ? `المعدل الحقيقي: ${summary.realAverage20}/20`
          : `محاولات مسجلة: ${attempts.length}`,
      impactAfter: '',
      appliedAt: 0,
    });
    createdIds.push(id);
  }

  return createdIds;
}

export async function approveProposalWithPromptSnapshot(params: {
  proposal: EvolutionProposalDoc;
  existingPromptVersions: PromptVersionDoc[];
}): Promise<void> {
  const { proposal, existingPromptVersions } = params;
  if (proposal.confidenceLevel === 'ثقة منخفضة' && proposal.dataPointsCount < 3) {
    throw new Error(
      'الضابط الصارم يمنع تطبيق مقترح بثقة منخفضة قبل توفر 3 نقاط بيانات حقيقية على الأقل.',
    );
  }

  // Deactivate previous active versions for the same engine
  const sameEngine = existingPromptVersions.filter((pv) => pv.engine === proposal.targetEngine);
  for (const pv of sameEngine) {
    if (pv.active) {
      await togglePromptVersionActive(pv.id, false);
    }
  }

  const nextVerNum = sameEngine.length + 1;
  await savePromptVersionRecord({
    engine: proposal.targetEngine,
    version: `v1.${nextVerNum}`,
    text: proposal.proposedChange,
    reason: proposal.observation,
    active: true,
  });

  await decideEvolutionProposal(proposal.id, 'مطبق', 'مفعّل — في انتظار قياس النتائج التالية');
}

export async function rejectProposal(proposalId: string): Promise<void> {
  await decideEvolutionProposal(proposalId, 'مرفوض', 'مرفوض من التلميذ');
}

export async function rollbackPromptVersion(params: {
  targetVersion: PromptVersionDoc;
  allVersions: PromptVersionDoc[];
}): Promise<void> {
  const { targetVersion, allVersions } = params;
  const sameEngine = allVersions.filter((pv) => pv.engine === targetVersion.engine);
  for (const pv of sameEngine) {
    if (pv.id === targetVersion.id) {
      await togglePromptVersionActive(pv.id, true);
    } else if (pv.active) {
      await togglePromptVersionActive(pv.id, false);
    }
  }
}
