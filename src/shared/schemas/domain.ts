import { z } from 'zod';

export const ENGINE_VERSIONS = {
  files: '1.0.0',
  nationals: '1.0.0',
  exams: '1.0.0',
  variations: '1.0.0',
  corrections: '1.0.0',
  lessonMap: '1.0.0',
  training: '1.0.0',
  progress: '1.0.0',
  evolution: '1.0.0',
} as const;

export type FileType = 'وطني' | 'فرض' | 'تمرين' | 'تصحيح' | 'درس';
export type ExamSession = 'عادية' | 'استدراكية' | 'غير محدد';
export type FileStatus = 'مرفوع' | 'قيد المعالجة' | 'مكتمل' | 'فيه تنبيهات' | 'فشل';
export type StageStatus = 'لم تبدأ' | 'جارية' | 'مكتملة' | 'متجاوزة بإقراري';
export type EvidenceType = 'ظهر فعلاً' | 'استنتاج' | 'احتمال';
export type ConfidenceLevel = 'عالية' | 'متوسطة' | 'منخفضة';
export type LinkConfidence = 'مؤكد' | 'محتمل' | 'غير مؤكد';
export type DifficultyLevel = 'أساسي' | 'متوسط' | 'متقدم';
export type AttemptMode = 'تدريب' | 'أعمى' | 'امتحان كامل';
export type ErrorCategory =
  | 'فهم المطلوب'
  | 'اختيار القانون/الطريقة'
  | 'حساب أو وحدات'
  | 'نقص تعليل أو تفسير'
  | 'ترتيب الاستدلال'
  | 'ضياع وقت';

export const ERROR_CATEGORIES: ErrorCategory[] = [
  'فهم المطلوب',
  'اختيار القانون/الطريقة',
  'حساب أو وحدات',
  'نقص تعليل أو تفسير',
  'ترتيب الاستدلال',
  'ضياع وقت',
];

export interface LessonStages {
  stage1: StageStatus; // تحليل الوطنيات
  stage2: StageStatus; // تحليل الفروض
  stage3: StageStatus; // تحليل التمارين
  stage4: StageStatus; // تحليل التصحيح
  stage5: StageStatus; // دراسة الدرس (خريطة الدرس)
  stage6: StageStatus; // بناء القدرة
  stage7: StageStatus; // اختبار الإتقان
  stage8: StageStatus; // التصحيح والتطوير
}

export const STAGE_METADATA: Array<{
  key: keyof LessonStages;
  number: number;
  title: string;
  techName: string;
  completionRule: string;
}> = [
  {
    key: 'stage1',
    number: 1,
    title: 'تحليل الوطنيات',
    techName: 'Reverse Engineering',
    completionRule: 'كل الأسئلة مؤكدة ومنسوبة للدرس',
  },
  {
    key: 'stage2',
    number: 2,
    title: 'تحليل الفروض',
    techName: 'Internal Decomposition',
    completionRule: 'وجود فرض واحد على الأقل أو تصريح بغيابه',
  },
  {
    key: 'stage3',
    number: 3,
    title: 'تحليل التمارين',
    techName: 'Variation Analysis',
    completionRule: 'تغطية كل مهارة بتمرينين على الأقل أو تصريح بالنقص',
  },
  {
    key: 'stage4',
    number: 4,
    title: 'تحليل التصحيح',
    techName: 'Correction Analysis',
    completionRule: 'ربط مؤكد لأغلب الأسئلة بتصحيحها',
  },
  {
    key: 'stage5',
    number: 5,
    title: 'دراسة الدرس',
    techName: 'Targeted Learning',
    completionRule: 'قراءة كل بطاقة وعلامة «فهمت»',
  },
  {
    key: 'stage6',
    number: 6,
    title: 'بناء القدرة',
    techName: 'Independent Practice',
    completionRule: 'إنجاز العدد الأدنى من المحاولات بلا تلميح',
  },
  {
    key: 'stage7',
    number: 7,
    title: 'اختبار الإتقان',
    techName: 'Blind Testing',
    completionRule: 'دقة فوق عتبة الإتقان ضمن الزمن',
  },
  {
    key: 'stage8',
    number: 8,
    title: 'التصحيح والتطوير',
    techName: 'Feedback Loop',
    completionRule: 'إغلاق كل الأخطاء المفتوحة',
  },
];

export interface CurriculumSubject {
  name: string;
  lessons: Array<{
    name: string;
    order: number;
    competencies: string[];
  }>;
}

export const DEFAULT_MOROCCAN_BAC_CURRICULUM: CurriculumSubject[] = [
  {
    name: 'الفيزياء والكيمياء',
    lessons: [
      {
        name: 'الموجات الميكانيكية المتوالية',
        order: 1,
        competencies: ['حساب سرعة الانتشار', 'تحديد التأخر الزمني', 'استغلال منحنى الاستطالة'],
      },
      {
        name: 'الموجات الميكانيكية المتوالية الدورية',
        order: 2,
        competencies: ['حساب طول الموجة والتردد', 'ظاهرة الحيود', 'الوسط المبدد'],
      },
      {
        name: 'انتشار موجة ضوئية',
        order: 3,
        competencies: ['حيود الضوء أحادي اللون', 'تحديد معامل الانكسار', 'العلاقة بين طول الموجة وزاوية الحيود'],
      },
      {
        name: 'التناقص الإشعاعي',
        order: 4,
        competencies: ['قانون التناقص الإشعاعي', 'حساب عمر النصف وثابتة الزمن', 'التأريخ بالنشاط الإشعاعي'],
      },
      {
        name: 'النوى: الكتلة والطاقة',
        order: 5,
        competencies: ['حساب طاقة الربط', 'منحنى أستون', 'الحصيلة الطاقية لتفاعل نووي'],
      },
      {
        name: 'ثنائي القطب RC',
        order: 6,
        competencies: ['إثبات المعادلة التفاضلية', 'تحديد ثابتة الزمن مبيانياً', 'الطاقة المخزونة في المكثف'],
      },
      {
        name: 'ثنائي القطب RL',
        order: 7,
        competencies: ['المعادلة التفاضلية للتيار', 'تحديد معامل التحريض L والمقاومة r', 'انقطاع التيار والطاقة المغناطيسية'],
      },
      {
        name: 'التذبذبات الحرة في دارة RLC متوالية',
        order: 8,
        competencies: ['أنظمة التذبذب', 'حساب الدور الخاص وشبه الدور', 'تبدد الطاقة وصيانتها'],
      },
      {
        name: 'التحولات السريعة والبطيئة',
        order: 9,
        competencies: ['كتابة معادلة أكسدة-اختزال', 'العوامل الحركية', 'طرق تتبع التحول الكيميائي'],
      },
      {
        name: 'التتبع الزمني لتحول كيميائي - سرعة التفاعل',
        order: 10,
        competencies: ['الجدول الوصفي والتقدم الأقصى', 'السرعة الحجمية للتفاعل', 'زمن نصف التفاعل t1/2'],
      },
      {
        name: 'التحولات الكيميائية التي تحدث في منحيين',
        order: 11,
        competencies: ['حساب نسبة التقدم النهائي', 'تعريف الحمض والقاعدة حسب برونشتد', 'تحديد pH محلول'],
      },
      {
        name: 'توازن مجموعة كيميائية',
        order: 12,
        competencies: ['حساب خارج التفاعل Qr', 'ثابتة التوازن K', 'المعايرة الحمضية القاعدية وتحديد التكافؤ'],
      },
    ],
  },
  {
    name: 'الرياضيات',
    lessons: [
      {
        name: 'الاتصال والاشتقاق ودراسة الدوال',
        order: 1,
        competencies: ['مبرهنة القيم الوسيطية', 'تحديد الفروع اللانهائية', 'الدالة العكسية واشتقاقها'],
      },
      {
        name: 'المتتاليات العددية',
        order: 2,
        competencies: ['البرهان بالترجع', 'دراسة الرتابة والتقارب', 'المتتالية الهندسية والحسابية المساعدة'],
      },
      {
        name: 'الدوال اللوغاريتمية والأسية',
        order: 3,
        competencies: ['حل المعادلات والمتراجحات', 'النهايات الاعتيادية', 'إنشاء المنحنى انطلاقاً من جدول التغيرات'],
      },
      {
        name: 'الأعداد العقدية',
        order: 4,
        competencies: ['الشكل المثلثي والأسي', 'الطبيعة الهندسية للتحويلات (إزاحة، تحاكي، دوران)', 'حساب المسافات والزوايا'],
      },
      {
        name: 'الحساب التكاملي',
        order: 5,
        competencies: ['المكاملة بالأجزاء', 'تحديد الدوال الأصلية', 'حساب المساحات والحجوم'],
      },
      {
        name: 'المعادلات التفاضلية',
        order: 6,
        competencies: ['حل معادلة من الدرجة الأولى y\'=ay+b', 'حل معادلة من الدرجة الثانية بالشروط البدئية'],
      },
      {
        name: 'الهندسة الفضائية',
        order: 7,
        competencies: ['الجداء السلمي والمتجهي', 'معادلة الفلكة والمستوى', 'التقاطع والمسافة بين نقطة ومستوى أو فلكة'],
      },
      {
        name: 'حساب الاحتمالات',
        order: 8,
        competencies: ['السحب تآنياً وبالتتابع', 'الاحتمال الشرطي والاستقلالية', 'المتغير العشوائي والاختبار الحداني'],
      },
    ],
  },
  {
    name: 'علوم الحياة والأرض',
    lessons: [
      {
        name: 'استهلاك المادة العضوية وتدفق الطاقة',
        order: 1,
        competencies: ['التنفس الخلوي والتخمر', 'دور الميتوكوندري في إنتاج ATP', 'دور العضلة الهيكلية المخططة'],
      },
      {
        name: 'طبيعة الخبر الوراثي وآلية تعبيره',
        order: 2,
        competencies: ['مضاعفة ADN', 'النسخ والترجمة', 'تحديد العلاقة مورثة-بروتين-صفة'],
      },
      {
        name: 'نقل الخبر الوراثي عبر التوالد الجنسي',
        order: 3,
        competencies: ['الانقسام الاختزالي والتخليط الضمصبغي والبيصبغي', 'القوانين الإحصائية لانتقال الصفات', 'الهندسة الوراثية'],
      },
      {
        name: 'علم المناعة',
        order: 4,
        competencies: ['الاستجابة المناعية غير النوعية والنوعية', 'المسلك الخلطي والخلوي', 'قصور المناعة والتلقيح'],
      },
    ],
  },
];

export const DEFAULT_MODELS = {
  files: 'gemini-4-hydrogen',
  nationals: 'gemini-4-hydrogen',
  exams: 'gemini-4-hydrogen',
  variations: 'gemini-4-hydrogen',
  corrections: 'gemini-4-hydrogen',
  lessonMap: 'gemini-4-hydrogen',
  training: 'gemini-4-hydrogen',
  auditor: 'gemini-4-hydrogen',
  evolution: 'gemini-4-hydrogen',
} as const;

export const ALLOWED_MODELS = [
  { id: 'gemini-4-hydrogen', label: 'Gemini 4 Flash (مجاني — سريع ومتوازن — افتراضي)', tier: 'free' },
  { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash Lite (مجاني — خفيف وسريع للاستخراج)', tier: 'free' },
] as const;

// --- Zod Schemas for Gemini Structured Output & Request Validation ---

export const ExtractedQuestionSchema = z.object({
  exerciseNo: z.string().min(1).max(40),
  subNo: z.string().min(1).max(40),
  originalText: z.string().min(1).max(8000),
  latex: z.array(z.string().max(1000)).max(30),
  figuresDescription: z.array(z.string().max(1000)).max(20),
  points: z.number().min(0).max(40),
  suggestedLessonName: z.string().max(200),
  skill: z.string().max(240),
  difficulty: z.enum(['أساسي', 'متوسط', 'متقدم']),
  sourcePage: z.number().int().min(1).max(200),
  readable: z.boolean(),
  evidenceType: z.enum(['ظهر فعلاً', 'استنتاج', 'احتمال']),
  confidence: z.enum(['عالية', 'متوسطة', 'منخفضة']),
});

export const ExtractedSolutionSchema = z.object({
  exerciseNo: z.string().min(1).max(40),
  subNo: z.string().min(1).max(40),
  officialText: z.string().max(8000),
  pointsBreakdown: z
    .array(
      z.object({
        criterion: z.string().max(400),
        points: z.number().min(0).max(20),
        note: z.string().max(400),
      }),
    )
    .max(30),
  acceptedMethods: z.array(z.string().max(600)).max(15),
  lostPointsErrors: z.array(z.string().max(600)).max(20),
  modelAnswer: z.string().max(8000),
  sourcePage: z.number().int().min(1).max(200),
});

export const PageExtractionResponseSchema = z.object({
  detectedMetadata: z.object({
    type: z.enum(['وطني', 'فرض', 'تمرين', 'تصحيح', 'درس']),
    subject: z.string().max(80),
    year: z.number().int().min(1990).max(2100),
    session: z.enum(['عادية', 'استدراكية', 'غير محدد']),
    totalPoints: z.number().min(0).max(100),
    durationMinutes: z.number().int().min(0).max(600),
  }),
  questions: z.array(ExtractedQuestionSchema).max(60),
  solutions: z.array(ExtractedSolutionSchema).max(60),
  warnings: z.array(z.string().max(400)).max(20),
});

export const EvidenceItemSchema = z.object({
  title: z.string().max(300),
  detail: z.string().max(2000),
  evidenceType: z.enum(['ظهر فعلاً', 'استنتاج', 'احتمال']),
  confidence: z.enum(['عالية', 'متوسطة', 'منخفضة']),
  timeScope: z.string().max(200),
  references: z
    .array(
      z.object({
        questionId: z.string().max(128),
        sourceFile: z.string().max(250),
        year: z.number().int(),
        session: z.string().max(40),
        page: z.number().int().min(1),
      }),
    )
    .max(30),
});

export const NationalsReportSchema = z.object({
  frequency: z.array(EvidenceItemSchema).max(30),
  structure: z.array(EvidenceItemSchema).max(30),
  knowledgeUsage: z.array(EvidenceItemSchema).max(30),
  problemTypes: z.array(EvidenceItemSchema).max(30),
  limits: z.array(EvidenceItemSchema).max(30),
  weights: z
    .array(
      z.object({
        year: z.number().int(),
        session: z.string().max(40),
        points: z.number(),
        sourceFile: z.string().max(250),
        page: z.number().int().min(1),
      }),
    )
    .max(40),
  uncoveredCompetencies: z.array(EvidenceItemSchema).max(30),
  summaryNote: z.string().max(1000),
});

export const ExamsDecompositionSchema = z.object({
  decomposedSkills: z
    .array(
      z.object({
        skill: z.string().max(240),
        prerequisites: z.array(z.string().max(300)).max(10),
        conditions: z.array(z.string().max(300)).max(10),
        solvingSteps: z.array(z.string().max(400)).max(12),
        difficultyLevel: z.enum(['أساسي', 'متوسط', 'متقدم']),
        difficultyScore: z.number().min(1).max(10),
        evidenceType: z.enum(['ظهر فعلاً', 'استنتاج', 'احتمال']),
        confidence: z.enum(['عالية', 'متوسطة', 'منخفضة']),
        references: z
          .array(
            z.object({
              questionId: z.string().max(128),
              sourceFile: z.string().max(250),
              page: z.number().int().min(1),
            }),
          )
          .max(20),
      }),
    )
    .max(30),
  comparisonTable: z
    .array(
      z.object({
        aspect: z.string().max(200),
        inExams: z.string().max(500),
        inNationals: z.string().max(500),
        internalLayerRevealed: z.string().max(500),
      }),
    )
    .max(20),
});

export const VariationMapSchema = z.object({
  skillVariations: z
    .array(
      z.object({
        skill: z.string().max(240),
        difficultyIndex: z.number().min(1).max(10),
        constantCore: z.string().max(600),
        variables: z.object({
          givenData: z.array(z.string().max(300)).max(8),
          documents: z.array(z.string().max(300)).max(8),
          askedTarget: z.array(z.string().max(300)).max(8),
          context: z.array(z.string().max(300)).max(8),
          questionPhasing: z.array(z.string().max(300)).max(8),
        }),
        transformations: z.array(z.string().max(500)).max(10),
        newPossibilities: z
          .array(
            z.object({
              label: z.literal('اقتراح'),
              idea: z.string().max(600),
              evidenceType: z.literal('احتمال'),
              confidence: z.enum(['عالية', 'متوسطة', 'منخفضة']),
            }),
          )
          .max(8),
        references: z
          .array(
            z.object({
              questionId: z.string().max(128),
              sourceFile: z.string().max(250),
              page: z.number().int().min(1),
            }),
          )
          .max(20),
      }),
    )
    .max(30),
});

export const ScoringGuideSchema = z.object({
  rules: z
    .array(
      z.object({
        skillOrQuestionType: z.string().max(240),
        lawSelectionPoints: z.string().max(400),
        numericalAppPoints: z.string().max(400),
        unitAndResultPoints: z.string().max(400),
        justificationRequirement: z.string().max(500),
        interpretationRequirement: z.string().max(500),
        orderSensitivity: z.string().max(400),
        costlyErrors: z.array(z.string().max(300)).max(10),
        acceptedAlternatives: z.array(z.string().max(400)).max(10),
        idealFullMarkTemplate: z.string().max(2000),
        evidenceType: z.enum(['ظهر فعلاً', 'استنتاج', 'احتمال']),
        confidence: z.enum(['عالية', 'متوسطة', 'منخفضة']),
        references: z
          .array(
            z.object({
              questionId: z.string().max(128),
              sourceFile: z.string().max(250),
              page: z.number().int().min(1),
            }),
          )
          .max(20),
      }),
    )
    .max(30),
  unconfirmedQuestionsWarning: z.array(z.string().max(300)).max(30),
});

export const LessonMapGeneratedSchema = z.object({
  layers: z.object({
    constant: z.array(EvidenceItemSchema).max(20),
    variable: z.array(EvidenceItemSchema).max(20),
    probable: z.array(EvidenceItemSchema).max(20),
    uncovered: z.array(EvidenceItemSchema).max(20),
  }),
  studySection: z.object({
    elements: z
      .array(
        z.object({
          id: z.string().max(80),
          kind: z.enum(['قانون', 'مفهوم', 'اشتقاق', 'شرط', 'حد استعمال']),
          title: z.string().max(240),
          content: z.string().max(2500),
          latex: z.array(z.string().max(800)).max(10),
          whyNeeded: z.string().max(1000),
          usageConditions: z.string().max(800),
          limits: z.string().max(800),
          linkedQuestionRefs: z.array(z.string().max(200)).max(15),
          pointsWeightHint: z.string().max(200),
          evidenceType: z.enum(['ظهر فعلاً', 'استنتاج', 'احتمال']),
          confidence: z.enum(['عالية', 'متوسطة', 'منخفضة']),
        }),
      )
      .max(40),
    guidedStudyOrder: z
      .array(
        z.object({
          order: z.number().int().min(1),
          elementId: z.string().max(80),
          rationale: z.string().max(400),
        }),
      )
      .max(40),
  }),
});

export const GeneratedQuestionOutputSchema = z.object({
  label: z.literal('سؤال مولد'),
  promptText: z.string().min(10).max(5000),
  latex: z.array(z.string().max(800)).max(15),
  figuresDescription: z.array(z.string().max(800)).max(5),
  maxScore: z.number().min(0.25).max(20),
  expectedMinutes: z.number().int().min(1).max(120),
  targetSkill: z.string().max(240),
  scoringSteps: z
    .array(
      z.object({
        step: z.string().max(400),
        points: z.number().min(0).max(10),
      }),
    )
    .max(15),
  modelAnswer: z.string().max(4000),
  curriculumAlignmentNote: z.string().max(500),
});

export const QuestionAuditResultSchema = z.object({
  passed: z.boolean(),
  withinMoroccanCurriculum: z.boolean(),
  solvableWithGivenData: z.boolean(),
  unitsAndDataConsistent: z.boolean(),
  modelAnswerCorrect: z.boolean(),
  issues: z.array(z.string().max(400)).max(10),
});

export const AttemptGradingSchema = z.object({
  score: z.number().min(0).max(40),
  maxScore: z.number().min(0.25).max(40),
  stepBreakdown: z
    .array(
      z.object({
        step: z.string().max(400),
        awarded: z.number().min(0).max(20),
        possible: z.number().min(0).max(20),
        reason: z.string().max(500),
      }),
    )
    .max(20),
  whatEarnedPoints: z.string().max(1500),
  whatLostPoints: z.string().max(1500),
  whatWouldEarnFullMark: z.string().max(1500),
  modelAnswer: z.string().max(4000),
  errorTypes: z
    .array(
      z.enum([
        'فهم المطلوب',
        'اختيار القانون/الطريقة',
        'حساب أو وحدات',
        'نقص تعليل أو تفسير',
        'ترتيب الاستدلال',
        'ضياع وقت',
      ]),
    )
    .max(6),
  rootCauseSentence: z.string().max(600),
});

export const HandwritingOcrSchema = z.object({
  transcribedText: z.string().max(10000),
  latexExpressions: z.array(z.string().max(1000)).max(30),
  unclearSegments: z.array(z.string().max(400)).max(15),
  confidence: z.enum(['عالية', 'متوسطة', 'منخفضة']),
});

export const RealResultOcrSchema = z.object({
  subject: z.string().max(80),
  date: z.string().max(40),
  kind: z.enum(['فرض', 'وطني', 'تجريبي']),
  score20: z.number().min(0).max(20),
  perExercisePoints: z
    .array(
      z.object({
        exercise: z.string().max(40),
        awarded: z.number().min(0).max(20),
        max: z.number().min(0).max(20),
      }),
    )
    .max(15),
  lostPointsErrorTypes: z.array(z.string().max(100)).max(10),
  uncoveredCompetencyNote: z.string().max(1000),
});

export const EvolutionProposalsResponseSchema = z.object({
  proposals: z
    .array(
      z.object({
        targetEngine: z.string().max(60),
        observation: z.string().max(1500),
        evidence: z.string().max(2000),
        proposedChange: z.string().max(2000),
        expectedImpact: z.string().max(1000),
      }),
    )
    .max(6),
});
