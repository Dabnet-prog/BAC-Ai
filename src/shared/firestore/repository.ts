import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Timestamp,
} from 'firebase/firestore';
import {
  DEFAULT_MODELS,
  DEFAULT_MOROCCAN_BAC_CURRICULUM,
  ENGINE_VERSIONS,
  type AttemptMode,
  type ConfidenceLevel,
  type CurriculumSubject,
  type DifficultyLevel,
  type ErrorCategory,
  type EvidenceType,
  type ExamSession,
  type FileStatus,
  type FileType,
  type LessonStages,
  type LinkConfidence,
} from '../schemas/domain';
import { auth, db, handleFirestoreError, OperationType } from './client';

export function makeId(prefix = 'id'): string {
  const rand = crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  return `${prefix}_${Date.now().toString(36)}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function requireUid(): string {
  const uid = auth.currentUser?.uid;
  if (!uid) throw new Error('المستخدم غير مسجل الدخول.');
  return uid;
}

function clipStr(val: string | undefined | null, maxLen: number): string {
  const s = (val ?? '').toString();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clipNonEmpty(val: string | undefined | null, fallback: string, maxLen: number): string {
  const s = clipStr(val, maxLen).trim();
  return s.length > 0 ? s : fallback;
}

// --- Domain Document Types (Client Representation) ---

export interface UserProfileDoc {
  id: string;
  ownerId: string;
  displayName: string;
  email: string;
  stream: string;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface FileDoc {
  id: string;
  ownerId: string;
  name: string;
  type: FileType;
  subject: string;
  year: number;
  session: ExamSession;
  status: FileStatus;
  pageCount: number;
  processedPages: number;
  storagePath: string;
  pageUrls: string[];
  warnings: string[];
  deletedAt: number;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface LessonDoc {
  id: string;
  ownerId: string;
  subject: string;
  name: string;
  order: number;
  competencies: string[];
  stages: LessonStages;
  masteredAt: number;
  notes: string;
  deletedAt: number;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface ExamDoc {
  id: string;
  ownerId: string;
  kind: 'وطني' | 'فرض' | 'تمرين' | 'مولد';
  subject: string;
  year: number;
  session: ExamSession;
  sourceFileId: string;
  lessonIds: string[];
  totalPoints: number;
  duration: number;
  deletedAt: number;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface QuestionDoc {
  id: string;
  ownerId: string;
  examId: string;
  exerciseNo: string;
  subNo: string;
  originalText: string;
  latex: string[];
  figuresDescription: string[];
  points: number;
  lessonId: string;
  skill: string;
  difficulty: DifficultyLevel;
  sourceFile: string;
  sourceYear: number;
  sourceSession: string;
  sourcePage: number;
  confirmed: boolean;
  readable: boolean;
  evidenceType: EvidenceType;
  confidence: ConfidenceLevel;
  engineVersion: string;
  deletedAt: number;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface SolutionDoc {
  id: string;
  ownerId: string;
  questionId: string;
  officialText: string;
  pointsBreakdown: Array<{ criterion: string; points: number; note: string }>;
  acceptedMethods: string[];
  lostPointsErrors: string[];
  modelAnswer: string;
  linkConfidence: LinkConfidence;
  linkReason: string;
  sourceFile: string;
  sourceYear: number;
  sourceSession: string;
  sourcePage: number;
  evidenceType: EvidenceType;
  confidence: ConfidenceLevel;
  engineVersion: string;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface AnalysisDoc {
  id: string;
  ownerId: string;
  engine: 'nationals' | 'exams' | 'variations' | 'corrections';
  lessonId: string;
  kind: string;
  content: Record<string, unknown>;
  evidenceType: EvidenceType;
  confidence: ConfidenceLevel;
  references: Array<{ questionId: string; sourceFile: string; page: number }>;
  inputHash: string;
  promptVersion: string;
  engineVersion: string;
  sourceFile: string;
  sourceYear: number;
  sourceSession: string;
  sourcePage: number;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface LessonMapDoc {
  id: string;
  ownerId: string;
  lessonId: string;
  layers: {
    constant: unknown[];
    variable: unknown[];
    probable: unknown[];
    uncovered: unknown[];
  };
  scoringGuideId: string;
  studySection: {
    elements: Array<Record<string, unknown>>;
    guidedStudyOrder: Array<Record<string, unknown>>;
  };
  readCardIds: string[];
  version: number;
  inputHash: string;
  promptVersion: string;
  engineVersion: string;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface AttemptDoc {
  id: string;
  ownerId: string;
  lessonId: string;
  mode: AttemptMode;
  questionRef: string;
  questionKind: 'حقيقي' | 'مولد';
  promptText: string;
  answer: string;
  score: number;
  maxScore: number;
  timeSpent: number;
  usedHint: boolean;
  errorTypes: ErrorCategory[];
  errorReason: string;
  gradingDetails: Record<string, unknown>;
  consecutiveSuccesses: number;
  nextReviewAt: number;
  status: 'مفتوح' | 'مغلق';
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface ProgressDoc {
  id: string;
  ownerId: string;
  lessonId: string;
  stage: number;
  accuracy: number;
  avgTime: number;
  mastery: number;
  openErrors: number;
  nextReviewAt: number;
  xp: number;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface RealResultDoc {
  id: string;
  ownerId: string;
  subject: string;
  date: string;
  kind: 'فرض' | 'وطني' | 'تجريبي';
  score20: number;
  lessonIds: string[];
  perExercisePoints: Array<{ exercise: string; awarded: number; max: number }>;
  timeSpent: number;
  lostPointsErrorTypes: string[];
  uncoveredCompetencyNote: string;
  sheetFileId: string;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface FeedbackDoc {
  id: string;
  ownerId: string;
  analysisId: string;
  rating: 'مفيد' | 'غير دقيق' | 'ناقص';
  reason: string;
  createdAt?: Timestamp | unknown;
}

export interface EvolutionProposalDoc {
  id: string;
  ownerId: string;
  targetEngine: string;
  observation: string;
  evidence: string;
  proposedChange: string;
  expectedImpact: string;
  confidenceLevel: 'عالية' | 'ثقة منخفضة';
  dataPointsCount: number;
  status: 'معلق' | 'مطبق' | 'مرفوض';
  impactBefore: string;
  impactAfter: string;
  appliedAt: number;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface PromptVersionDoc {
  id: string;
  ownerId: string;
  engine: string;
  version: string;
  text: string;
  reason: string;
  active: boolean;
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface UserSettingsDoc {
  id: string;
  ownerId: string;
  nationalExamDate: string;
  masteryThreshold: number;
  minPracticeAttempts: number;
  timeFactor: number;
  models: Record<string, string>;
  theme: 'light' | 'dark' | 'system';
  dailyGoalMinutes: number;
  ignoredRealResultPrompts: number;
  notificationsPrefs: Record<string, boolean>;
  curriculumSubjects: CurriculumSubject[];
  createdAt?: Timestamp | unknown;
  updatedAt?: Timestamp | unknown;
}

export interface ApiLogDoc {
  id: string;
  ownerId: string;
  engine: string;
  model: string;
  promptVersion: string;
  engineVersion: string;
  durationMs: number;
  success: boolean;
  cached: boolean;
  inputSize: number;
  errorMessage: string;
  createdAt?: Timestamp | unknown;
}

export interface WorkspaceSnapshot {
  userProfile: UserProfileDoc | null;
  settings: UserSettingsDoc;
  files: FileDoc[];
  lessons: LessonDoc[];
  exams: ExamDoc[];
  questions: QuestionDoc[];
  solutions: SolutionDoc[];
  analyses: AnalysisDoc[];
  lessonMaps: LessonMapDoc[];
  attempts: AttemptDoc[];
  progress: ProgressDoc[];
  realResults: RealResultDoc[];
  feedback: FeedbackDoc[];
  evolutionProposals: EvolutionProposalDoc[];
  promptVersions: PromptVersionDoc[];
  apiLogs: ApiLogDoc[];
}

export const INITIAL_STAGES: LessonStages = {
  stage1: 'لم تبدأ',
  stage2: 'لم تبدأ',
  stage3: 'لم تبدأ',
  stage4: 'لم تبدأ',
  stage5: 'لم تبدأ',
  stage6: 'لم تبدأ',
  stage7: 'لم تبدأ',
  stage8: 'لم تبدأ',
};

const OFFLINE_CACHE_KEY = 'aibac_offline_workspace_v1';

export function saveOfflineWorkspaceCache(uid: string, data: WorkspaceSnapshot): void {
  try {
    localStorage.setItem(`${OFFLINE_CACHE_KEY}_${uid}`, JSON.stringify(data));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadOfflineWorkspaceCache(uid: string): WorkspaceSnapshot | null {
  try {
    const raw = localStorage.getItem(`${OFFLINE_CACHE_KEY}_${uid}`);
    return raw ? (JSON.parse(raw) as WorkspaceSnapshot) : null;
  } catch {
    return null;
  }
}

async function listOwnedCollection<T>(colName: string, uid: string, maxItems = 250): Promise<T[]> {
  try {
    const q = query(collection(db, colName), where('ownerId', '==', uid), limit(maxItems));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as T);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, colName);
  }
}

export async function ensureUserBootstrapped(): Promise<{
  profile: UserProfileDoc;
  settings: UserSettingsDoc;
}> {
  const user = auth.currentUser;
  if (!user) throw new Error('يجب تسجيل الدخول بحساب Google أولاً.');
  const uid = user.uid;

  let profile: UserProfileDoc | null = null;
  try {
    const profileRef = doc(db, 'users', uid);
    const snap = await getDoc(profileRef);
    if (snap.exists()) {
      profile = { id: snap.id, ...(snap.data() as Omit<UserProfileDoc, 'id'>) };
    } else {
      const payload = {
        ownerId: uid,
        displayName: clipNonEmpty(user.displayName, 'تلميذ الباكالوريا', 120),
        email: clipNonEmpty(user.email, 'student@example.com', 200),
        stream: 'العلوم الفيزيائية / علوم الحياة والأرض',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(profileRef, payload);
      profile = { id: uid, ...payload };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `users/${uid}`);
  }

  let settings: UserSettingsDoc | null = null;
  try {
    const settingsRef = doc(db, 'settings', uid);
    const snap = await getDoc(settingsRef);
    if (snap.exists()) {
      settings = { id: snap.id, ...(snap.data() as Omit<UserSettingsDoc, 'id'>) };
    } else {
      const defaultExamDate = `${new Date().getFullYear() + 1}-06-10`;
      const payload = {
        ownerId: uid,
        nationalExamDate: defaultExamDate,
        masteryThreshold: 0.85,
        minPracticeAttempts: 3,
        timeFactor: 1.0,
        models: { ...DEFAULT_MODELS },
        theme: 'system' as const,
        dailyGoalMinutes: 90,
        ignoredRealResultPrompts: 0,
        notificationsPrefs: {
          reviewReminders: true,
          realResultGate: true,
        },
        curriculumSubjects: DEFAULT_MOROCCAN_BAC_CURRICULUM,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      await setDoc(settingsRef, payload);
      settings = { id: uid, ...payload };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `settings/${uid}`);
  }

  // Seed starter curriculum lessons once if the user has 0 lessons
  try {
    const existingLessons = await listOwnedCollection<LessonDoc>('lessons', uid, 10);
    if (existingLessons.length === 0) {
      const batch = writeBatch(db);
      let count = 0;
      for (const subj of settings.curriculumSubjects) {
        for (const item of subj.lessons) {
          if (count >= 25) break;
          const lid = makeId('les');
          batch.set(doc(db, 'lessons', lid), {
            ownerId: uid,
            subject: clipNonEmpty(subj.name, 'الفيزياء والكيمياء', 80),
            name: clipNonEmpty(item.name, 'درس', 200),
            order: item.order,
            competencies: item.competencies.slice(0, 40).map((c) => clipStr(c, 300)),
            stages: { ...INITIAL_STAGES },
            masteredAt: 0,
            notes: '',
            deletedAt: 0,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
          count += 1;
        }
      }
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'lessons');
  }

  return { profile, settings };
}

export async function loadFullWorkspace(): Promise<WorkspaceSnapshot> {
  const uid = requireUid();
  const { profile, settings } = await ensureUserBootstrapped();

  const [
    files,
    lessons,
    exams,
    questions,
    solutions,
    analyses,
    lessonMaps,
    attempts,
    progress,
    realResults,
    feedback,
    evolutionProposals,
    promptVersions,
    apiLogs,
  ] = await Promise.all([
    listOwnedCollection<FileDoc>('files', uid, 150),
    listOwnedCollection<LessonDoc>('lessons', uid, 150),
    listOwnedCollection<ExamDoc>('exams', uid, 150),
    listOwnedCollection<QuestionDoc>('questions', uid, 400),
    listOwnedCollection<SolutionDoc>('solutions', uid, 400),
    listOwnedCollection<AnalysisDoc>('analyses', uid, 250),
    listOwnedCollection<LessonMapDoc>('lessonMaps', uid, 150),
    listOwnedCollection<AttemptDoc>('attempts', uid, 300),
    listOwnedCollection<ProgressDoc>('progress', uid, 150),
    listOwnedCollection<RealResultDoc>('realResults', uid, 100),
    listOwnedCollection<FeedbackDoc>('feedback', uid, 150),
    listOwnedCollection<EvolutionProposalDoc>('evolutionProposals', uid, 100),
    listOwnedCollection<PromptVersionDoc>('promptVersions', uid, 100),
    listOwnedCollection<ApiLogDoc>('apiLogs', uid, 150),
  ]);

  const snapshot: WorkspaceSnapshot = {
    userProfile: profile,
    settings,
    files,
    lessons: lessons.sort((a, b) => a.subject.localeCompare(b.subject, 'ar') || a.order - b.order),
    exams,
    questions,
    solutions,
    analyses,
    lessonMaps,
    attempts,
    progress,
    realResults,
    feedback,
    evolutionProposals,
    promptVersions,
    apiLogs,
  };

  saveOfflineWorkspaceCache(uid, snapshot);
  return snapshot;
}

// --- CRUD Helpers ---

export async function createFileRecord(input: Omit<FileDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>): Promise<string> {
  const uid = requireUid();
  const id = makeId('file');
  try {
    await setDoc(doc(db, 'files', id), {
      ownerId: uid,
      name: clipNonEmpty(input.name, 'ملف بدون اسم', 250),
      type: input.type,
      subject: clipNonEmpty(input.subject, 'الفيزياء والكيمياء', 80),
      year: Math.min(2100, Math.max(1990, Math.round(input.year))),
      session: input.session,
      status: input.status,
      pageCount: Math.min(200, Math.max(1, Math.round(input.pageCount))),
      processedPages: Math.min(200, Math.max(0, Math.round(input.processedPages))),
      storagePath: clipStr(input.storagePath, 500),
      pageUrls: input.pageUrls.slice(0, 60).map((u) => clipStr(u, 1000)),
      warnings: input.warnings.slice(0, 50).map((w) => clipStr(w, 400)),
      deletedAt: input.deletedAt || 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `files/${id}`);
  }
}

export async function updateFileProgress(
  fileId: string,
  patch: Partial<Pick<FileDoc, 'status' | 'processedPages' | 'pageUrls' | 'warnings'>>,
): Promise<void> {
  requireUid();
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.status !== undefined) clean.status = patch.status;
    if (patch.processedPages !== undefined) clean.processedPages = patch.processedPages;
    if (patch.pageUrls !== undefined) {
      clean.pageUrls = patch.pageUrls.slice(0, 60).map((u) => clipStr(u, 1000));
    }
    if (patch.warnings !== undefined) {
      clean.warnings = patch.warnings.slice(0, 50).map((w) => clipStr(w, 400));
    }
    await updateDoc(doc(db, 'files', fileId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `files/${fileId}`);
  }
}

export async function softDeleteFile(fileId: string, deletedAt: number): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'files', fileId), {
      deletedAt,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `files/${fileId}`);
  }
}

export async function permanentlyDeleteFile(fileId: string): Promise<void> {
  requireUid();
  try {
    await deleteDoc(doc(db, 'files', fileId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `files/${fileId}`);
  }
}

export async function createLesson(input: {
  subject: string;
  name: string;
  order: number;
  competencies: string[];
}): Promise<string> {
  const uid = requireUid();
  const id = makeId('les');
  try {
    await setDoc(doc(db, 'lessons', id), {
      ownerId: uid,
      subject: clipNonEmpty(input.subject, 'مادة علمية', 80),
      name: clipNonEmpty(input.name, 'درس جديد', 200),
      order: Math.max(0, Math.min(500, Math.round(input.order))),
      competencies: input.competencies.slice(0, 40).map((c) => clipStr(c, 300)),
      stages: { ...INITIAL_STAGES },
      masteredAt: 0,
      notes: '',
      deletedAt: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `lessons/${id}`);
  }
}

export async function updateLessonStages(
  lessonId: string,
  stages: LessonStages,
  masteredAt: number,
): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'lessons', lessonId), {
      stages,
      masteredAt,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `lessons/${lessonId}`);
  }
}

export async function updateLessonDetails(
  lessonId: string,
  patch: Partial<Pick<LessonDoc, 'name' | 'subject' | 'order' | 'competencies' | 'notes'>>,
): Promise<void> {
  requireUid();
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.name !== undefined) clean.name = clipNonEmpty(patch.name, 'درس', 200);
    if (patch.subject !== undefined) clean.subject = clipNonEmpty(patch.subject, 'مادة', 80);
    if (patch.order !== undefined) clean.order = patch.order;
    if (patch.competencies !== undefined) {
      clean.competencies = patch.competencies.slice(0, 40).map((c) => clipStr(c, 300));
    }
    if (patch.notes !== undefined) clean.notes = clipStr(patch.notes, 4000);
    await updateDoc(doc(db, 'lessons', lessonId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `lessons/${lessonId}`);
  }
}

export async function softDeleteLesson(lessonId: string, deletedAt: number): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'lessons', lessonId), {
      deletedAt,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `lessons/${lessonId}`);
  }
}

export async function createExamWithItems(params: {
  exam: Omit<ExamDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>;
  questions: Array<Omit<QuestionDoc, 'id' | 'ownerId' | 'examId' | 'createdAt' | 'updatedAt'>>;
  solutions: Array<Omit<SolutionDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>>;
}): Promise<{ examId: string; questionIds: string[]; solutionIds: string[] }> {
  const uid = requireUid();
  const examId = makeId('exm');
  const batch = writeBatch(db);

  batch.set(doc(db, 'exams', examId), {
    ownerId: uid,
    kind: params.exam.kind,
    subject: clipNonEmpty(params.exam.subject, 'الفيزياء والكيمياء', 80),
    year: Math.min(2100, Math.max(1990, Math.round(params.exam.year))),
    session: params.exam.session,
    sourceFileId: clipNonEmpty(params.exam.sourceFileId, 'manual', 128),
    lessonIds: params.exam.lessonIds.slice(0, 30),
    totalPoints: Math.min(100, Math.max(0, params.exam.totalPoints)),
    duration: Math.min(600, Math.max(0, Math.round(params.exam.duration))),
    deletedAt: 0,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  const questionIds: string[] = [];
  for (const q of params.questions) {
    const qid = makeId('que');
    questionIds.push(qid);
    batch.set(doc(db, 'questions', qid), {
      ownerId: uid,
      examId,
      exerciseNo: clipNonEmpty(q.exerciseNo, '1', 40),
      subNo: clipNonEmpty(q.subNo, '1', 40),
      originalText: clipNonEmpty(q.originalText, 'سؤال غير مقروء', 8000),
      latex: q.latex.slice(0, 30).map((l) => clipStr(l, 1000)),
      figuresDescription: q.figuresDescription.slice(0, 20).map((f) => clipStr(f, 1000)),
      points: Math.min(40, Math.max(0, q.points)),
      lessonId: clipNonEmpty(q.lessonId, 'unassigned', 128),
      skill: clipStr(q.skill, 240),
      difficulty: q.difficulty,
      sourceFile: clipNonEmpty(q.sourceFile, 'file', 250),
      sourceYear: Math.min(2100, Math.max(1990, Math.round(q.sourceYear))),
      sourceSession: clipNonEmpty(q.sourceSession, 'غير محدد', 40),
      sourcePage: Math.min(200, Math.max(1, Math.round(q.sourcePage))),
      confirmed: q.confirmed,
      readable: q.readable,
      evidenceType: q.evidenceType,
      confidence: q.confidence,
      engineVersion: clipNonEmpty(q.engineVersion, ENGINE_VERSIONS.files, 40),
      deletedAt: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const solutionIds: string[] = [];
  for (const s of params.solutions) {
    const sid = makeId('sol');
    solutionIds.push(sid);
    batch.set(doc(db, 'solutions', sid), {
      ownerId: uid,
      questionId: clipNonEmpty(s.questionId, 'unlinked', 128),
      officialText: clipStr(s.officialText, 8000),
      pointsBreakdown: s.pointsBreakdown.slice(0, 30),
      acceptedMethods: s.acceptedMethods.slice(0, 15).map((m) => clipStr(m, 600)),
      lostPointsErrors: s.lostPointsErrors.slice(0, 20).map((e) => clipStr(e, 600)),
      modelAnswer: clipStr(s.modelAnswer, 8000),
      linkConfidence: s.linkConfidence,
      linkReason: clipStr(s.linkReason, 500),
      sourceFile: clipNonEmpty(s.sourceFile, 'file', 250),
      sourceYear: Math.min(2100, Math.max(1990, Math.round(s.sourceYear))),
      sourceSession: clipNonEmpty(s.sourceSession, 'غير محدد', 40),
      sourcePage: Math.min(200, Math.max(1, Math.round(s.sourcePage))),
      evidenceType: s.evidenceType,
      confidence: s.confidence,
      engineVersion: clipNonEmpty(s.engineVersion, ENGINE_VERSIONS.files, 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    return { examId, questionIds, solutionIds };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'exams_questions_solutions_batch');
  }
}

export async function updateQuestionReview(
  questionId: string,
  patch: Partial<
    Pick<
      QuestionDoc,
      | 'confirmed'
      | 'readable'
      | 'lessonId'
      | 'skill'
      | 'points'
      | 'difficulty'
      | 'exerciseNo'
      | 'subNo'
      | 'latex'
      | 'figuresDescription'
    >
  >,
): Promise<void> {
  requireUid();
  try {
    const clean: Record<string, unknown> = { updatedAt: serverTimestamp() };
    if (patch.confirmed !== undefined) clean.confirmed = patch.confirmed;
    if (patch.readable !== undefined) clean.readable = patch.readable;
    if (patch.lessonId !== undefined) clean.lessonId = clipNonEmpty(patch.lessonId, 'unassigned', 128);
    if (patch.skill !== undefined) clean.skill = clipStr(patch.skill, 240);
    if (patch.points !== undefined) clean.points = Math.min(40, Math.max(0, patch.points));
    if (patch.difficulty !== undefined) clean.difficulty = patch.difficulty;
    if (patch.exerciseNo !== undefined) clean.exerciseNo = clipNonEmpty(patch.exerciseNo, '1', 40);
    if (patch.subNo !== undefined) clean.subNo = clipNonEmpty(patch.subNo, '1', 40);
    if (patch.latex !== undefined) clean.latex = patch.latex.slice(0, 30).map((l) => clipStr(l, 1000));
    if (patch.figuresDescription !== undefined) {
      clean.figuresDescription = patch.figuresDescription.slice(0, 20).map((f) => clipStr(f, 1000));
    }
    await updateDoc(doc(db, 'questions', questionId), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `questions/${questionId}`);
  }
}

export async function confirmQuestionsBatch(questionIds: string[]): Promise<void> {
  requireUid();
  try {
    const batch = writeBatch(db);
    for (const qid of questionIds) {
      batch.update(doc(db, 'questions', qid), {
        confirmed: true,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'questions_batch_confirm');
  }
}

export async function updateSolutionLink(
  solutionId: string,
  patch: Pick<SolutionDoc, 'questionId' | 'linkConfidence' | 'linkReason'>,
): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'solutions', solutionId), {
      questionId: clipNonEmpty(patch.questionId, 'unlinked', 128),
      linkConfidence: patch.linkConfidence,
      linkReason: clipStr(patch.linkReason, 500),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `solutions/${solutionId}`);
  }
}

export async function saveAnalysisRecord(
  input: Omit<AnalysisDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const uid = requireUid();
  const id = makeId('ana');
  try {
    await setDoc(doc(db, 'analyses', id), {
      ownerId: uid,
      engine: input.engine,
      lessonId: input.lessonId,
      kind: clipNonEmpty(input.kind, 'report', 80),
      content: input.content,
      evidenceType: input.evidenceType,
      confidence: input.confidence,
      references: input.references.slice(0, 80),
      inputHash: clipNonEmpty(input.inputHash, 'hash', 128),
      promptVersion: clipNonEmpty(input.promptVersion, '1.0', 40),
      engineVersion: clipNonEmpty(input.engineVersion, '1.0.0', 40),
      sourceFile: clipNonEmpty(input.sourceFile, 'ملفات الدرس', 250),
      sourceYear: input.sourceYear || new Date().getFullYear(),
      sourceSession: clipNonEmpty(input.sourceSession, 'غير محدد', 40),
      sourcePage: Math.max(1, input.sourcePage || 1),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `analyses/${id}`);
  }
}

export async function saveLessonMapRecord(
  input: Omit<LessonMapDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const uid = requireUid();
  const id = makeId('map');
  try {
    await setDoc(doc(db, 'lessonMaps', id), {
      ownerId: uid,
      lessonId: input.lessonId,
      layers: input.layers,
      scoringGuideId: clipStr(input.scoringGuideId, 128),
      studySection: input.studySection,
      readCardIds: input.readCardIds.slice(0, 100),
      version: Math.max(1, input.version),
      inputHash: clipNonEmpty(input.inputHash, 'hash', 128),
      promptVersion: clipNonEmpty(input.promptVersion, '1.0', 40),
      engineVersion: clipNonEmpty(input.engineVersion, ENGINE_VERSIONS.lessonMap, 40),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `lessonMaps/${id}`);
  }
}

export async function updateLessonMapReadCards(mapId: string, readCardIds: string[]): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'lessonMaps', mapId), {
      readCardIds: readCardIds.slice(0, 100),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `lessonMaps/${mapId}`);
  }
}

export async function createAttemptRecord(
  input: Omit<AttemptDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const uid = requireUid();
  const id = makeId('att');
  try {
    await setDoc(doc(db, 'attempts', id), {
      ownerId: uid,
      lessonId: input.lessonId,
      mode: input.mode,
      questionRef: clipNonEmpty(input.questionRef, 'ref', 200),
      questionKind: input.questionKind,
      promptText: clipNonEmpty(input.promptText, 'سؤال', 8000),
      answer: clipStr(input.answer, 10000),
      score: Math.min(40, Math.max(0, input.score)),
      maxScore: Math.min(40, Math.max(0.25, input.maxScore)),
      timeSpent: Math.min(36000, Math.max(0, Math.round(input.timeSpent))),
      usedHint: input.usedHint,
      errorTypes: input.errorTypes.slice(0, 10),
      errorReason: clipStr(input.errorReason, 1000),
      gradingDetails: input.gradingDetails,
      consecutiveSuccesses: Math.min(10, Math.max(0, input.consecutiveSuccesses)),
      nextReviewAt: Math.max(0, Math.round(input.nextReviewAt)),
      status: input.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `attempts/${id}`);
  }
}

export async function updateAttemptReviewStatus(
  attemptId: string,
  patch: Pick<AttemptDoc, 'consecutiveSuccesses' | 'nextReviewAt' | 'status'>,
): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'attempts', attemptId), {
      consecutiveSuccesses: patch.consecutiveSuccesses,
      nextReviewAt: patch.nextReviewAt,
      status: patch.status,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `attempts/${attemptId}`);
  }
}

export async function upsertLessonProgress(
  existingId: string | null,
  input: Omit<ProgressDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const uid = requireUid();
  const id = existingId || makeId('prog');
  try {
    if (existingId) {
      await updateDoc(doc(db, 'progress', id), {
        stage: input.stage,
        accuracy: Math.min(1, Math.max(0, input.accuracy)),
        avgTime: Math.max(0, input.avgTime),
        mastery: Math.min(1, Math.max(0, input.mastery)),
        openErrors: Math.max(0, Math.round(input.openErrors)),
        nextReviewAt: Math.max(0, Math.round(input.nextReviewAt)),
        xp: Math.max(0, Math.round(input.xp)),
        updatedAt: serverTimestamp(),
      });
    } else {
      await setDoc(doc(db, 'progress', id), {
        ownerId: uid,
        lessonId: input.lessonId,
        stage: input.stage,
        accuracy: Math.min(1, Math.max(0, input.accuracy)),
        avgTime: Math.max(0, input.avgTime),
        mastery: Math.min(1, Math.max(0, input.mastery)),
        openErrors: Math.max(0, Math.round(input.openErrors)),
        nextReviewAt: Math.max(0, Math.round(input.nextReviewAt)),
        xp: Math.max(0, Math.round(input.xp)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `progress/${id}`);
  }
}

export async function createRealResultRecord(
  input: Omit<RealResultDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const uid = requireUid();
  const id = makeId('real');
  try {
    await setDoc(doc(db, 'realResults', id), {
      ownerId: uid,
      subject: clipNonEmpty(input.subject, 'الفيزياء والكيمياء', 80),
      date: clipNonEmpty(input.date, new Date().toISOString().slice(0, 10), 40),
      kind: input.kind,
      score20: Math.min(20, Math.max(0, input.score20)),
      lessonIds: input.lessonIds.slice(0, 30),
      perExercisePoints: input.perExercisePoints.slice(0, 15),
      timeSpent: Math.min(36000, Math.max(0, Math.round(input.timeSpent))),
      lostPointsErrorTypes: input.lostPointsErrorTypes.slice(0, 15),
      uncoveredCompetencyNote: clipStr(input.uncoveredCompetencyNote, 2000),
      sheetFileId: clipStr(input.sheetFileId, 128),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `realResults/${id}`);
  }
}

export async function createFeedbackRecord(
  input: Omit<FeedbackDoc, 'id' | 'ownerId' | 'createdAt'>,
): Promise<string> {
  const uid = requireUid();
  const id = makeId('fb');
  try {
    await setDoc(doc(db, 'feedback', id), {
      ownerId: uid,
      analysisId: input.analysisId,
      rating: input.rating,
      reason: clipStr(input.reason, 1000),
      createdAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `feedback/${id}`);
  }
}

export async function createEvolutionProposal(
  input: Omit<EvolutionProposalDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const uid = requireUid();
  const id = makeId('evo');
  try {
    await setDoc(doc(db, 'evolutionProposals', id), {
      ownerId: uid,
      targetEngine: clipNonEmpty(input.targetEngine, 'general', 60),
      observation: clipNonEmpty(input.observation, 'ملاحظة', 1500),
      evidence: clipNonEmpty(input.evidence, 'دليل', 2000),
      proposedChange: clipNonEmpty(input.proposedChange, 'تعديل', 2000),
      expectedImpact: clipNonEmpty(input.expectedImpact, 'أثر', 1000),
      confidenceLevel: input.confidenceLevel,
      dataPointsCount: Math.max(0, Math.round(input.dataPointsCount)),
      status: 'معلق',
      impactBefore: clipStr(input.impactBefore, 500),
      impactAfter: clipStr(input.impactAfter, 500),
      appliedAt: 0,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `evolutionProposals/${id}`);
  }
}

export async function decideEvolutionProposal(
  proposalId: string,
  decision: 'مطبق' | 'مرفوض',
  impactAfter: string,
): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'evolutionProposals', proposalId), {
      status: decision,
      impactAfter: clipStr(impactAfter, 500),
      appliedAt: decision === 'مطبق' ? Date.now() : 0,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `evolutionProposals/${proposalId}`);
  }
}

export async function savePromptVersionRecord(
  input: Omit<PromptVersionDoc, 'id' | 'ownerId' | 'createdAt' | 'updatedAt'>,
): Promise<string> {
  const uid = requireUid();
  const id = makeId('pv');
  try {
    await setDoc(doc(db, 'promptVersions', id), {
      ownerId: uid,
      engine: clipNonEmpty(input.engine, 'general', 60),
      version: clipNonEmpty(input.version, 'v1.0', 40),
      text: clipNonEmpty(input.text, '', 12000),
      reason: clipStr(input.reason, 500),
      active: input.active,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `promptVersions/${id}`);
  }
}

export async function togglePromptVersionActive(versionId: string, active: boolean): Promise<void> {
  requireUid();
  try {
    await updateDoc(doc(db, 'promptVersions', versionId), {
      active,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `promptVersions/${versionId}`);
  }
}

export async function updateUserSettings(
  patch: Partial<
    Pick<
      UserSettingsDoc,
      | 'nationalExamDate'
      | 'masteryThreshold'
      | 'minPracticeAttempts'
      | 'timeFactor'
      | 'models'
      | 'theme'
      | 'dailyGoalMinutes'
      | 'ignoredRealResultPrompts'
      | 'notificationsPrefs'
      | 'curriculumSubjects'
    >
  >,
): Promise<void> {
  const uid = requireUid();
  try {
    await updateDoc(doc(db, 'settings', uid), {
      ...patch,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `settings/${uid}`);
  }
}

export async function logApiCall(
  input: Omit<ApiLogDoc, 'id' | 'ownerId' | 'createdAt'>,
): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const id = makeId('log');
  try {
    await setDoc(doc(db, 'apiLogs', id), {
      ownerId: uid,
      engine: clipNonEmpty(input.engine, 'unknown', 60),
      model: clipNonEmpty(input.model, 'gemini-4-hydrogen', 80),
      promptVersion: clipNonEmpty(input.promptVersion, 'v1', 40),
      engineVersion: clipNonEmpty(input.engineVersion, '1.0.0', 40),
      durationMs: Math.max(0, Math.round(input.durationMs)),
      success: input.success,
      cached: input.cached,
      inputSize: Math.max(0, Math.round(input.inputSize)),
      errorMessage: clipStr(input.errorMessage, 500),
      createdAt: serverTimestamp(),
    });
  } catch {
    // Telemetry logging failure should never block the primary workflow
  }
}

export async function importBackupSnapshot(snapshot: Partial<WorkspaceSnapshot>): Promise<number> {
  const uid = requireUid();
  let importedCount = 0;

  // Import sequentially by dependency order so Firestore existsAfter checks pass cleanly
  const writeCollection = async (colName: string, items: Array<Record<string, unknown>> | undefined) => {
    if (!items || items.length === 0) return;
    const chunks = [];
    for (let i = 0; i < items.length; i += 200) {
      chunks.push(items.slice(i, i + 200));
    }
    for (const chunk of chunks) {
      const batch = writeBatch(db);
      for (const item of chunk) {
        const rawId = typeof item.id === 'string' && /^[a-zA-Z0-9_-]+$/.test(item.id) ? item.id : makeId(colName.slice(0, 3));
        const copy = { ...item };
        delete copy.id;
        copy.ownerId = uid;
        copy.createdAt = serverTimestamp();
        if (colName !== 'feedback' && colName !== 'apiLogs') {
          copy.updatedAt = serverTimestamp();
        }
        batch.set(doc(db, colName, rawId), copy);
        importedCount += 1;
      }
      await batch.commit();
    }
  };

  try {
    if (snapshot.settings) {
      const sCopy = { ...snapshot.settings } as Record<string, unknown>;
      delete sCopy.id;
      sCopy.ownerId = uid;
      sCopy.createdAt = serverTimestamp();
      sCopy.updatedAt = serverTimestamp();
      await setDoc(doc(db, 'settings', uid), sCopy);
      importedCount += 1;
    }
    await writeCollection('lessons', snapshot.lessons as unknown as Array<Record<string, unknown>>);
    await writeCollection('files', snapshot.files as unknown as Array<Record<string, unknown>>);
    await writeCollection('exams', snapshot.exams as unknown as Array<Record<string, unknown>>);
    await writeCollection('questions', snapshot.questions as unknown as Array<Record<string, unknown>>);
    await writeCollection('solutions', snapshot.solutions as unknown as Array<Record<string, unknown>>);
    await writeCollection('analyses', snapshot.analyses as unknown as Array<Record<string, unknown>>);
    await writeCollection('lessonMaps', snapshot.lessonMaps as unknown as Array<Record<string, unknown>>);
    await writeCollection('attempts', snapshot.attempts as unknown as Array<Record<string, unknown>>);
    await writeCollection('progress', snapshot.progress as unknown as Array<Record<string, unknown>>);
    await writeCollection('realResults', snapshot.realResults as unknown as Array<Record<string, unknown>>);
    await writeCollection('feedback', snapshot.feedback as unknown as Array<Record<string, unknown>>);
    await writeCollection('evolutionProposals', snapshot.evolutionProposals as unknown as Array<Record<string, unknown>>);
    await writeCollection('promptVersions', snapshot.promptVersions as unknown as Array<Record<string, unknown>>);
    return importedCount;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'backup_import');
  }
}
