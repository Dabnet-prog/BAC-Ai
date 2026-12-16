import { auth } from '../firestore/client';
import type { GeminiCallMeta } from './serverClient';

export type ServerAiTask =
  | 'files_extract'
  | 'nationals_analyze'
  | 'exams_analyze'
  | 'variations_analyze'
  | 'corrections_analyze'
  | 'lesson_map_build'
  | 'training_grade'
  | 'training_ocr_handwriting'
  | 'real_result_ocr'
  | 'evolution_propose';

export interface AiApiResponse<T> {
  ok: boolean;
  data?: T;
  meta?: GeminiCallMeta;
  audit?: {
    passed: boolean;
    issues: string[];
  };
  auditMeta?: GeminiCallMeta;
  error?: string;
}

async function getBearerHeader(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('يجب تسجيل الدخول بحساب Google أولاً.');
  }
  const token = await user.getIdToken();
  return `Bearer ${token}`;
}

export async function callServerAi<T>(params: {
  task: ServerAiTask;
  textPayload: string;
  images?: Array<{ mimeType: 'image/jpeg' | 'image/png' | 'image/webp'; base64Data: string }>;
  requestedModel?: string;
  customPromptOverride?: string;
  skipCache?: boolean;
}): Promise<{ data: T; meta: GeminiCallMeta }> {
  const authorization = await getBearerHeader();
  const response = await fetch('/api/ai/run', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authorization,
    },
    body: JSON.stringify(params),
  });

  const payload = (await response.json()) as AiApiResponse<T>;
  if (!response.ok || !payload.ok || !payload.data || !payload.meta) {
    throw new Error(payload.error || 'تعذر تنفيذ الطلب عبر الخادم.');
  }
  return { data: payload.data, meta: payload.meta };
}

export async function callGenerateVerifiedQuestion<T>(params: {
  textPayload: string;
  generatorModel?: string;
  auditorModel?: string;
  customPromptOverride?: string;
}): Promise<{ data: T; meta: GeminiCallMeta; auditMeta?: GeminiCallMeta }> {
  const authorization = await getBearerHeader();
  const response = await fetch('/api/ai/generate-verified-question', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authorization,
    },
    body: JSON.stringify(params),
  });

  const payload = (await response.json()) as AiApiResponse<T>;
  if (!response.ok || !payload.ok || !payload.data || !payload.meta) {
    throw new Error(payload.error || 'تعذر توليد سؤال متحقق منه.');
  }
  return { data: payload.data, meta: payload.meta, auditMeta: payload.auditMeta };
}
