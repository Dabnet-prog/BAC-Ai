import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import { z, type ZodType } from 'zod';
import { PROMPT_REGISTRY, SHARED_SYSTEM_PREAMBLE } from '../prompts/registry.ts';
import {
  ALLOWED_MODELS,
  AttemptGradingSchema,
  ENGINE_VERSIONS,
  EvolutionProposalsResponseSchema,
  ExamsDecompositionSchema,
  GeneratedQuestionOutputSchema,
  HandwritingOcrSchema,
  LessonMapGeneratedSchema,
  NationalsReportSchema,
  PageExtractionResponseSchema,
  QuestionAuditResultSchema,
  RealResultOcrSchema,
  ScoringGuideSchema,
  VariationMapSchema,
} from '../schemas/domain.ts';

export interface GeminiCallMeta {
  engine: string;
  model: string;
  promptVersion: string;
  engineVersion: string;
  durationMs: number;
  cached: boolean;
  inputSize: number;
  inputHash: string;
}

const FORBIDDEN_PREDICTION_PATTERNS = [
  /سيأتي\s+في\s+الوطني/u,
  /متوقع\s+في\s+الوطني\s+القادم/u,
  /سيُطرح\s+حتماً/u,
  /سيطرح\s+حتما/u,
  /مضمون\s+في\s+الامتحان/u,
];

const ALLOWED_MODEL_IDS = new Set<string>(ALLOWED_MODELS.map((m) => m.id));

let cachedClient: GoogleGenAI | null = null;
function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new GeminiProxyError(
      'مفتاح Gemini API غير مضبوط في إعدادات الخادم (Settings > Secrets).',
      503,
    );
  }
  if (!cachedClient) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return cachedClient;
}

export class GeminiProxyError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.status = status;
  }
}

// --- In-memory LRU cache keyed by SHA-256(input + engine + promptVersion + model) ---
const CACHE_LIMIT = 250;
const responseCache = new Map<string, { data: unknown; storedAt: number }>();

function getCached(key: string): unknown | null {
  const hit = responseCache.get(key);
  if (!hit) return null;
  responseCache.delete(key);
  responseCache.set(key, hit);
  return hit.data;
}

function setCached(key: string, data: unknown): void {
  if (responseCache.size >= CACHE_LIMIT) {
    const oldestKey = responseCache.keys().next().value;
    if (oldestKey) responseCache.delete(oldestKey);
  }
  responseCache.set(key, { data, storedAt: Date.now() });
}

// --- Rate-limiting task queue ---
let queueTail: Promise<void> = Promise.resolve();
let lastDispatchAt = 0;
const MIN_GAP_MS = 650;

function enqueueRateLimited<T>(fn: () => Promise<T>): Promise<T> {
  const task = queueTail.then(async () => {
    const now = Date.now();
    const waitMs = Math.max(0, MIN_GAP_MS - (now - lastDispatchAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    lastDispatchAt = Date.now();
    return fn();
  });
  queueTail = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

function sanitizeJsonSchema(node: unknown): unknown {
  if (Array.isArray(node)) {
    return node.map(sanitizeJsonSchema);
  }
  if (node && typeof node === 'object') {
    const record = node as Record<string, unknown>;
    const cleaned: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(record)) {
      if (k === '$schema' || k === 'additionalProperties') continue;
      if (k === 'const') {
        cleaned.enum = [v];
        continue;
      }
      cleaned[k] = sanitizeJsonSchema(v);
    }
    return cleaned;
  }
  return node;
}

function toGeminiSchema(zodSchema: ZodType): Record<string, unknown> {
  const raw = z.toJSONSchema(zodSchema);
  return sanitizeJsonSchema(raw) as Record<string, unknown>;
}

function resolveModel(requestedModel?: string): string {
  if (requestedModel && ALLOWED_MODEL_IDS.has(requestedModel)) {
    return requestedModel;
  }
  return 'gemini-4-hydrogen';
}

function resolveThinkingConfig(
  model: string,
  level: 'low' | 'medium' | 'high',
): Record<string, unknown> | undefined {
  if (model === 'gemini-3.5-flash-lite') {
    return undefined;
  }
  return { thinking_level: level };
}

function checkForbiddenPredictions(serialized: string): string | null {
  for (const pattern of FORBIDDEN_PREDICTION_PATTERNS) {
    if (pattern.test(serialized)) {
      return `تم رصد عبارة تنبؤ مخالفة لقواعد المنظومة (${pattern.source})`;
    }
  }
  return null;
}

function mapSdkError(err: unknown): GeminiProxyError {
  if (err instanceof GeminiProxyError) return err;
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    return new GeminiProxyError(
      'تم تجاوز حصة الطلبات المؤقتة لنموذج Gemini. انتظر قليلاً أو استعمل نموذجاً مجانياً في الإعدادات.',
      429,
    );
  }
  if (msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    return new GeminiProxyError(
      'تعذر المصادقة مع مفتاح Gemini API أو أن النموذج المختار يتطلب مفتاحاً مدفوعاً في Settings > Secrets.',
      403,
    );
  }
  if (msg.includes('404') || msg.includes('NOT_FOUND')) {
    return new GeminiProxyError('النموذج المحدد غير متاح حالياً.', 404);
  }
  return new GeminiProxyError(`حدث خطأ أثناء استدعاء الذكاء الاصطناعي: ${msg}`, 500);
}

function isRetryableError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return (
    msg.includes('429') ||
    msg.includes('RESOURCE_EXHAUSTED') ||
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('ECONNRESET') ||
    msg.includes('ETIMEDOUT') ||
    msg.includes('fetch failed')
  );
}

async function callWithBackoff<T>(fn: () => Promise<T>, maxRetries = 3): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await fn();
    } catch (err) {
      if (!isRetryableError(err) || attempt >= maxRetries) {
        throw err;
      }
      const jitter = Math.floor(Math.random() * 450);
      const delayMs = 900 * Math.pow(2, attempt) + jitter;
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      attempt += 1;
    }
  }
}

export async function runStructuredPrompt<T>(params: {
  promptKey: keyof typeof PROMPT_REGISTRY;
  schema: ZodType<T>;
  textPayload: string;
  images?: Array<{ mimeType: string; base64Data: string }>;
  requestedModel?: string;
  customPromptOverride?: string;
  overrideThinkingLevel?: 'low' | 'medium' | 'high';
  skipCache?: boolean;
  enforceNoPrediction?: boolean;
}): Promise<{ data: T; meta: GeminiCallMeta }> {
  const def = PROMPT_REGISTRY[params.promptKey];
  if (!def) {
    throw new GeminiProxyError(`معرّف برومبت غير معروف: ${String(params.promptKey)}`, 400);
  }

  const model = resolveModel(params.requestedModel);
  const promptText = params.customPromptOverride?.trim() || def.template;
  const engineVersion =
    ENGINE_VERSIONS[def.engine as keyof typeof ENGINE_VERSIONS] || '1.0.0';

  const hashInput = JSON.stringify({
    promptKey: params.promptKey,
    version: def.version,
    promptText,
    model,
    textPayload: params.textPayload,
    imageHashes: (params.images || []).map((img) =>
      crypto.createHash('sha256').update(img.base64Data).digest('hex'),
    ),
  });
  const inputHash = crypto.createHash('sha256').update(hashInput).digest('hex');
  const inputSize =
    params.textPayload.length +
    (params.images || []).reduce((acc, i) => acc + i.base64Data.length, 0);

  if (!params.skipCache) {
    const cached = getCached(inputHash);
    if (cached !== null) {
      return {
        data: cached as T,
        meta: {
          engine: def.engine,
          model,
          promptVersion: def.version,
          engineVersion,
          durationMs: 0,
          cached: true,
          inputSize,
          inputHash,
        },
      };
    }
  }

  const ai = getAiClient();
  const jsonSchema = toGeminiSchema(params.schema);
  const systemInstruction = `${SHARED_SYSTEM_PREAMBLE}\n\n${promptText}`;
  const thinkingLevel = params.overrideThinkingLevel || def.thinkingLevel;
  const generationConfig = resolveThinkingConfig(model, thinkingLevel);

  const startedAt = Date.now();
  let schemaAttempt = 0;
  let correctiveNote = '';

  while (schemaAttempt <= 2) {
    const fullText = correctiveNote
      ? `${params.textPayload}\n\n[تنبيه تصحيح المخطط]: ${correctiveNote}`
      : params.textPayload;

    const inputBlocks: Array<
      | { type: 'image'; mime_type: string; data: string }
      | { type: 'text'; text: string }
    > = [];

    for (const img of params.images || []) {
      inputBlocks.push({
        type: 'image',
        mime_type: img.mimeType,
        data: img.base64Data,
      });
    }
    inputBlocks.push({ type: 'text', text: fullText });

    let rawText = '';
    try {
      const interaction = await enqueueRateLimited(() =>
        callWithBackoff(() =>
          ai.interactions.create({
            model,
            input: params.images && params.images.length > 0 ? inputBlocks : fullText,
            system_instruction: systemInstruction,
            ...(generationConfig ? { generation_config: generationConfig } : {}),
            response_format: {
              type: 'text',
              mime_type: 'application/json',
              schema: jsonSchema,
            },
            store: false,
          }),
        ),
      );
      rawText = interaction.output_text?.trim() || '';
    } catch (err) {
      throw mapSdkError(err);
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch {
      correctiveNote = 'الإخراج السابق لم يكن JSON صالحاً. أعد الإخراج بصيغة JSON صالحة فقط.';
      schemaAttempt += 1;
      continue;
    }

    const validated = params.schema.safeParse(parsedJson);
    if (!validated.success) {
      const issueSummary = validated.error.issues
        .slice(0, 4)
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join(' | ');
      correctiveNote = `المخطط غير مطابق: ${issueSummary}`;
      schemaAttempt += 1;
      continue;
    }

    if (params.enforceNoPrediction) {
      const violation = checkForbiddenPredictions(JSON.stringify(validated.data));
      if (violation) {
        correctiveNote = `${violation}. استبدلها بصياغة علمية محايدة بدون تنبؤ.`;
        schemaAttempt += 1;
        continue;
      }
    }

    const durationMs = Date.now() - startedAt;
    if (!params.skipCache) {
      setCached(inputHash, validated.data);
    }

    return {
      data: validated.data,
      meta: {
        engine: def.engine,
        model,
        promptVersion: def.version,
        engineVersion,
        durationMs,
        cached: false,
        inputSize,
        inputHash,
      },
    };
  }

  throw new GeminiProxyError(
    'تعذر الحصول على استجابة مطابقة للمخطط بعد محاولتين إضافيتين. تم تعليم العملية بتنبيه للمراجعة.',
    422,
  );
}

export const SERVER_TASK_SCHEMAS = {
  files_extract: PageExtractionResponseSchema,
  nationals_analyze: NationalsReportSchema,
  exams_analyze: ExamsDecompositionSchema,
  variations_analyze: VariationMapSchema,
  corrections_analyze: ScoringGuideSchema,
  lesson_map_build: LessonMapGeneratedSchema,
  training_generate: GeneratedQuestionOutputSchema,
  training_audit: QuestionAuditResultSchema,
  training_grade: AttemptGradingSchema,
  training_ocr_handwriting: HandwritingOcrSchema,
  real_result_ocr: RealResultOcrSchema,
  evolution_propose: EvolutionProposalsResponseSchema,
};
