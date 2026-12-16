import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  GeminiProxyError,
  runStructuredPrompt,
  SERVER_TASK_SCHEMAS,
} from './src/shared/gemini/serverClient.ts';
import { PROMPT_REGISTRY } from './src/shared/prompts/registry.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const firebaseConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const firebaseConfig = JSON.parse(fs.readFileSync(firebaseConfigPath, 'utf-8')) as {
  projectId: string;
};

interface AuthedRequest extends Request {
  authUid?: string;
}

// --- Firebase ID Token RS256 Verification (Zero-IAM, Starter-Tier Compatible) ---
let cachedCerts: { certs: Record<string, string>; expiresAt: number } | null = null;

async function getFirebasePublicCerts(): Promise<Record<string, string>> {
  const now = Date.now();
  if (cachedCerts && now < cachedCerts.expiresAt) {
    return cachedCerts.certs;
  }
  const resp = await fetch(
    'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com',
  );
  if (!resp.ok) {
    throw new Error(`Failed to fetch Firebase certs: ${resp.status}`);
  }
  const certs = (await resp.json()) as Record<string, string>;
  const cacheControl = resp.headers.get('cache-control') || '';
  const maxAgeMatch = cacheControl.match(/max-age=(\d+)/);
  const maxAgeSec = maxAgeMatch ? Number(maxAgeMatch[1]) : 3600;
  cachedCerts = { certs, expiresAt: now + maxAgeSec * 1000 };
  return certs;
}

function base64UrlDecode(segment: string): Buffer {
  const padLen = (4 - (segment.length % 4)) % 4;
  const normalized = segment.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  return Buffer.from(normalized, 'base64');
}

async function verifyFirebaseBearerToken(token: string): Promise<string> {
  const parts = token.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed JWT');
  }
  const [headerB64, payloadB64, sigB64] = parts;
  const header = JSON.parse(base64UrlDecode(headerB64).toString('utf-8')) as {
    alg?: string;
    kid?: string;
  };
  const payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf-8')) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
    email_verified?: boolean;
  };

  if (header.alg !== 'RS256' || !header.kid) {
    throw new Error('Invalid token algorithm or key id');
  }
  const certs = await getFirebasePublicCerts();
  const cert = certs[header.kid];
  if (!cert) {
    throw new Error('Unknown signing key');
  }

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();
  const validSig = verifier.verify(cert, base64UrlDecode(sigB64));
  if (!validSig) {
    throw new Error('Invalid token signature');
  }

  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) {
    throw new Error('Token expired');
  }
  if (payload.aud !== firebaseConfig.projectId) {
    throw new Error('Invalid token audience');
  }
  if (payload.iss !== `https://securetoken.google.com/${firebaseConfig.projectId}`) {
    throw new Error('Invalid token issuer');
  }
  if (!payload.sub || typeof payload.sub !== 'string') {
    throw new Error('Missing subject');
  }
  if (payload.email_verified !== true) {
    throw new Error('Email must be verified');
  }
  return payload.sub;
}

async function requireFirebaseAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction,
): Promise<void> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ ok: false, error: 'يجب تسجيل الدخول أولاً لتنفيذ هذا الطلب.' });
    return;
  }
  const token = authHeader.slice(7).trim();
  try {
    req.authUid = await verifyFirebaseBearerToken(token);
    next();
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Unauthorized';
    res.status(401).json({ ok: false, error: `جلسة غير صالحة: ${reason}` });
  }
}

const ImageInputSchema = z.object({
  mimeType: z.enum(['image/jpeg', 'image/png', 'image/webp']),
  base64Data: z.string().min(10).max(12_000_000),
});

const RunTaskBodySchema = z.object({
  task: z.enum([
    'files_extract',
    'nationals_analyze',
    'exams_analyze',
    'variations_analyze',
    'corrections_analyze',
    'lesson_map_build',
    'training_grade',
    'training_ocr_handwriting',
    'real_result_ocr',
    'evolution_propose',
  ]),
  textPayload: z.string().min(1).max(120_000),
  images: z.array(ImageInputSchema).max(6).optional(),
  requestedModel: z.string().max(80).optional(),
  customPromptOverride: z.string().max(12_000).optional(),
  skipCache: z.boolean().optional(),
});

const GenerateVerifiedQuestionBodySchema = z.object({
  textPayload: z.string().min(1).max(80_000),
  generatorModel: z.string().max(80).optional(),
  auditorModel: z.string().max(80).optional(),
  customPromptOverride: z.string().max(12_000).optional(),
});

async function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '25mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      hasGeminiKey: Boolean(
        process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY',
      ),
      prompts: Object.entries(PROMPT_REGISTRY).map(([key, def]) => ({
        key,
        engine: def.engine,
        version: def.version,
        description: def.description,
      })),
    });
  });

  app.post('/api/ai/run', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const parsed = RunTaskBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        ok: false,
        error: 'بيانات الطلب غير صالحة.',
        details: parsed.error.issues.map((i) => i.message),
      });
      return;
    }

    const { task, textPayload, images, requestedModel, customPromptOverride, skipCache } =
      parsed.data;
    const schema = SERVER_TASK_SCHEMAS[task];
    const enforceNoPrediction = [
      'nationals_analyze',
      'exams_analyze',
      'variations_analyze',
      'lesson_map_build',
      'evolution_propose',
    ].includes(task);

    try {
      const result = await runStructuredPrompt({
        promptKey: task,
        schema: schema as z.ZodType<unknown>,
        textPayload,
        images,
        requestedModel,
        customPromptOverride,
        skipCache,
        enforceNoPrediction,
      });
      res.json({ ok: true, data: result.data, meta: result.meta });
    } catch (err) {
      if (err instanceof GeminiProxyError) {
        res.status(err.status).json({ ok: false, error: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'خطأ غير متوقع في الخادم.';
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.post(
    '/api/ai/generate-verified-question',
    requireFirebaseAuth,
    async (req: AuthedRequest, res: Response) => {
      const parsed = GenerateVerifiedQuestionBodySchema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({ ok: false, error: 'بيانات توليد السؤال غير صالحة.' });
        return;
      }

      const { textPayload, generatorModel, auditorModel, customPromptOverride } = parsed.data;
      const rejectionNotes: string[] = [];

      try {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          const genInput =
            rejectionNotes.length > 0
              ? `${textPayload}\n\n[ملاحظات المدقق على المحاولة السابقة — تجنبها]: ${rejectionNotes.join(' | ')}`
              : textPayload;

          const generated = await runStructuredPrompt({
            promptKey: 'training_generate',
            schema: SERVER_TASK_SCHEMAS.training_generate,
            textPayload: genInput,
            requestedModel: generatorModel,
            customPromptOverride,
            skipCache: true,
          });

          const auditInput = JSON.stringify({
            question: generated.data,
            originalContext: textPayload.slice(0, 8000),
          });

          const audit = await runStructuredPrompt({
            promptKey: 'training_audit',
            schema: SERVER_TASK_SCHEMAS.training_audit,
            textPayload: auditInput,
            requestedModel: auditorModel || generatorModel,
            overrideThinkingLevel: 'high',
            skipCache: true,
          });

          if (
            audit.data.passed &&
            audit.data.withinMoroccanCurriculum &&
            audit.data.solvableWithGivenData &&
            audit.data.unitsAndDataConsistent &&
            audit.data.modelAnswerCorrect
          ) {
            res.json({
              ok: true,
              data: generated.data,
              audit: audit.data,
              meta: generated.meta,
              auditMeta: audit.meta,
            });
            return;
          }

          rejectionNotes.push(...audit.data.issues);
        }

        res.status(422).json({
          ok: false,
          error: `استبعد المدقق الأسئلة المولدة لعدم استيفاء شروط الجودة: ${rejectionNotes.join('؛ ')}`,
        });
      } catch (err) {
        if (err instanceof GeminiProxyError) {
          res.status(err.status).json({ ok: false, error: err.message });
          return;
        }
        const message = err instanceof Error ? err.message : 'خطأ غير متوقع في التوليد.';
        res.status(500).json({ ok: false, error: message });
      }
    },
  );

  const port = Number(process.env.PORT) || 3000;
  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        port,
        middlewareMode: { server: httpServer },
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(`AI BAC server running on http://0.0.0.0:${port}`);
  });
}

createApp().catch((err) => {
  console.error('Failed to start AI BAC server:', err);
  process.exit(1);
});
