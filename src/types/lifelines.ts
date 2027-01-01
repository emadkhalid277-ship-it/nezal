export type LifelineEffectType =
  | 'double_points'
  | 'extra_time'
  | 'hint'
  | 'freeze_timer'
  | 'switch_question'
  | 'call_friend'
  | 'shield'
  | 'block'
  | 'trap'
  | 'rest'
  | 'custom';

export type LifelineModeScope = 'all' | 'local_only' | 'online_only';

export type LifelineIconKey =
  | 'zap'
  | 'clock'
  | 'lightbulb'
  | 'snowflake'
  | 'refresh'
  | 'phone'
  | 'shield'
  | 'ban'
  | 'bomb'
  | 'hand'
  | 'sparkles'
  | 'star'
  | 'flame'
  | 'crown'
  | 'award';

export interface LifelineDefinition {
  id: string;
  name: string;
  description: string;
  effectType: LifelineEffectType;
  /** Multiplier for double_points (e.g., 2), bonus seconds for extra_time/call_friend (e.g., 20), or custom numeric value. */
  effectValue: number;
  /** Each team can use each chosen lifeline only once per match. */
  usesPerTeam: number;
  iconKey: LifelineIconKey;
  colorHex: string;
  modeScope: LifelineModeScope;
  isActive: boolean;
  isNew?: boolean;
  sortOrder: number;
}

export const MAX_LIFELINES_PER_TEAM = 3;

export interface LifelinesSettings {
  id: 'lifelines';
  enabled: boolean;
  maxPerQuestion: number;
  items: LifelineDefinition[];
  updatedBy?: string;
  updatedAt?: string;
}

export interface ActiveLifelineEffect {
  lifelineId: string;
  name: string;
  effectType: LifelineEffectType;
  effectValue: number;
  teamId: string;
  appliedAt: number;
  hintText?: string;
  targetPlayerName?: string;
  targetTeamId?: string;
  colorHex?: string;
  iconKey?: LifelineIconKey;
}

/** Map of teamId -> lifelineId -> usedCount */
export type LifelineUsageMap = Record<string, Record<string, number>>;

export const LIFELINE_EFFECT_META: Record<
  LifelineEffectType,
  {
    label: string;
    description: string;
    valueLabel: string | null;
    defaultValue: number;
    minValue: number;
    maxValue: number;
    defaultIcon: LifelineIconKey;
    defaultColor: string;
  }
> = {
  double_points: {
    label: 'مضاعفة النقاط',
    description: 'يضاعف نقاط السؤال الحالي عند الإجابة الصحيحة.',
    valueLabel: 'معامل المضاعفة (مثال: 2)',
    defaultValue: 2,
    minValue: 1.5,
    maxValue: 4,
    defaultIcon: 'zap',
    defaultColor: '#F07842',
  },
  extra_time: {
    label: 'تمديد الوقت',
    description: 'يضيف ثوانٍ إضافية إلى مؤقت السؤال الحالي.',
    valueLabel: 'الثواني المضافة',
    defaultValue: 20,
    minValue: 5,
    maxValue: 120,
    defaultIcon: 'clock',
    defaultColor: '#0D9488',
  },
  hint: {
    label: 'تلميح الإجابة',
    description: 'يكشف تلميحاً ذكياً عن الإجابة الصحيحة دون حرقها.',
    valueLabel: null,
    defaultValue: 1,
    minValue: 1,
    maxValue: 3,
    defaultIcon: 'lightbulb',
    defaultColor: '#D97706',
  },
  freeze_timer: {
    label: 'تجميد المؤقت',
    description: 'يوقف العد التنازلي للسؤال الحالي ليمنح الفريق وقتاً للتفكير.',
    valueLabel: null,
    defaultValue: 1,
    minValue: 1,
    maxValue: 1,
    defaultIcon: 'snowflake',
    defaultColor: '#0284C7',
  },
  switch_question: {
    label: 'تبديل السؤال',
    description: 'يستبدل السؤال الحالي بسؤال آخر غير مستخدم من نفس الفئة والقيمة.',
    valueLabel: null,
    defaultValue: 1,
    minValue: 1,
    maxValue: 1,
    defaultIcon: 'refresh',
    defaultColor: '#7C3AED',
  },
  call_friend: {
    label: 'استشارة صديق',
    description: 'يفتح مؤقت استشارة قصير وملاحظة مخصصة للتعاون أو الاتصال بصديق.',
    valueLabel: 'مدة الاستشارة (ثانية)',
    defaultValue: 30,
    minValue: 10,
    maxValue: 120,
    defaultIcon: 'phone',
    defaultColor: '#14543D',
  },
  shield: {
    label: 'حماية / تخطي آمن',
    description: 'يتيح للفريق تجاوز السؤال الحالي وإغلاق الخانة دون خسارة الدور أو التوتر.',
    valueLabel: null,
    defaultValue: 1,
    minValue: 1,
    maxValue: 1,
    defaultIcon: 'shield',
    defaultColor: '#0F766E',
  },
  block: {
    label: 'بلوك',
    description: 'السؤال يكون لك فقط وتمنع الفريق الثاني من التدخل أو استخدام المساعدات أو السرقة.',
    valueLabel: null,
    defaultValue: 1,
    minValue: 1,
    maxValue: 1,
    defaultIcon: 'ban',
    defaultColor: '#991B1B',
  },
  trap: {
    label: 'الفخ',
    description: 'مرّر السؤال للفريق الثاني! وإذا جاوب غلط تُحسب نقاط السؤال لصالح فريقك.',
    valueLabel: 'نسبة النقاط عند الخطأ (%)',
    defaultValue: 100,
    minValue: 50,
    maxValue: 100,
    defaultIcon: 'bomb',
    defaultColor: '#D9A726',
  },
  rest: {
    label: 'استريح',
    description: 'اختر أكثر شخص مثقف في الفريق المنافس وخله يستريح عن المشاركة في هذا السؤال.',
    valueLabel: null,
    defaultValue: 1,
    minValue: 1,
    maxValue: 1,
    defaultIcon: 'hand',
    defaultColor: '#E0483E',
  },
  custom: {
    label: 'مساعدة مخصصة',
    description: 'مساعدة بقواعد مخصصة يحددها المشرف (تظهر كشارة نشطة على السؤال).',
    valueLabel: 'قيمة مخصصة (اختياري)',
    defaultValue: 1,
    minValue: 0,
    maxValue: 500,
    defaultIcon: 'sparkles',
    defaultColor: '#BE123C',
  },
};

export const LIFELINE_TEMPLATES: Array<
  Omit<LifelineDefinition, 'id' | 'sortOrder'>
> = [
  {
    name: 'دبل النقاط',
    description: 'ضاعف قيمة نقاط هذا السؤال ×2 عند الإجابة الصحيحة.',
    effectType: 'double_points',
    effectValue: 2,
    usesPerTeam: 1,
    iconKey: 'zap',
    colorHex: '#F07842',
    modeScope: 'all',
    isActive: true,
  },
  {
    name: 'تمديد الوقت',
    description: 'أضف 20 ثانية إضافية لمؤقت السؤال الحالي.',
    effectType: 'extra_time',
    effectValue: 20,
    usesPerTeam: 1,
    iconKey: 'clock',
    colorHex: '#0D9488',
    modeScope: 'all',
    isActive: true,
  },
  {
    name: 'تلميح ذكي',
    description: 'اكشف أول حرف وعدد الكلمات والحروف في الإجابة.',
    effectType: 'hint',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'lightbulb',
    colorHex: '#D97706',
    modeScope: 'all',
    isActive: true,
  },
  {
    name: 'تجميد المؤقت',
    description: 'أوقف العد التنازلي تماماً حتى يجيب الفريق.',
    effectType: 'freeze_timer',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'snowflake',
    colorHex: '#0284C7',
    modeScope: 'all',
    isActive: true,
  },
  {
    name: 'تبديل السؤال',
    description: 'غيّر السؤال الحالي بسؤال جديد من نفس الفئة والنقاط.',
    effectType: 'switch_question',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'refresh',
    colorHex: '#7C3AED',
    modeScope: 'all',
    isActive: true,
  },
  {
    name: 'اتصال بصديق',
    description: 'استشارة لمدة 30 ثانية قبل تسليم الإجابة.',
    effectType: 'call_friend',
    effectValue: 30,
    usesPerTeam: 1,
    iconKey: 'phone',
    colorHex: '#14543D',
    modeScope: 'all',
    isActive: true,
  },
  {
    name: 'حماية وتخطي',
    description: 'تخطَّ هذا السؤال بأمان مع إغلاق الخانة بدون نقاط.',
    effectType: 'shield',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'shield',
    colorHex: '#0F766E',
    modeScope: 'all',
    isActive: true,
  },
  {
    name: 'بلوك',
    description: 'السؤال يكون بس لك وتمنع الفريق الثاني من استخدام المساعدات أو السرقة.',
    effectType: 'block',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'ban',
    colorHex: '#991B1B',
    modeScope: 'all',
    isActive: true,
    isNew: true,
  },
  {
    name: 'الفخ',
    description: 'ما عرفت الجواب؟ عط السؤال للفريق الثاني! وإذا جاوب غلط تروح النقاط لك.',
    effectType: 'trap',
    effectValue: 100,
    usesPerTeam: 1,
    iconKey: 'bomb',
    colorHex: '#D9A726',
    modeScope: 'all',
    isActive: true,
  },
  {
    name: 'استريح',
    description: 'اختار أكثر شخص مثقف ضدك، وخله يستريح شوي عن المشاركة في هذا السؤال.',
    effectType: 'rest',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'hand',
    colorHex: '#E0483E',
    modeScope: 'all',
    isActive: true,
  },
];

/**
 * Six built-in tactical lifelines supported identically in both local and online matches.
 * Shown directly inside Team Setup so every team can immediately pick 3 out of 6.
 */
export const DEFAULT_SIX_LIFELINES: LifelineDefinition[] = [
  {
    id: 'builtin_double_points',
    name: 'دبل النقاط',
    description: 'يضاعف نقاط السؤال الحالي ×2 عند الإجابة الصحيحة.',
    effectType: 'double_points',
    effectValue: 2,
    usesPerTeam: 1,
    iconKey: 'zap',
    colorHex: '#F07842',
    modeScope: 'all',
    isActive: true,
    sortOrder: 0,
  },
  {
    id: 'builtin_extra_time',
    name: 'تمديد الوقت',
    description: 'يضيف 20 ثانية إضافية إلى مؤقت السؤال الحالي.',
    effectType: 'extra_time',
    effectValue: 20,
    usesPerTeam: 1,
    iconKey: 'clock',
    colorHex: '#0D9488',
    modeScope: 'all',
    isActive: true,
    sortOrder: 1,
  },
  {
    id: 'builtin_hint',
    name: 'تلميح ذكي',
    description: 'يكشف تلميحاً بسيطاً عن الإجابة دون حرقها.',
    effectType: 'hint',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'lightbulb',
    colorHex: '#D97706',
    modeScope: 'all',
    isActive: true,
    sortOrder: 2,
  },
  {
    id: 'builtin_freeze_timer',
    name: 'تجميد المؤقت',
    description: 'يوقف العد التنازلي تماماً حتى يجيب الفريق.',
    effectType: 'freeze_timer',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'snowflake',
    colorHex: '#0284C7',
    modeScope: 'all',
    isActive: true,
    sortOrder: 3,
  },
  {
    id: 'builtin_call_friend',
    name: 'اتصال بصديق',
    description: 'مؤقت استشارة لمدة 30 ثانية قبل تسليم الإجابة.',
    effectType: 'call_friend',
    effectValue: 30,
    usesPerTeam: 1,
    iconKey: 'phone',
    colorHex: '#14543D',
    modeScope: 'all',
    isActive: true,
    sortOrder: 4,
  },
  {
    id: 'builtin_shield',
    name: 'حماية وتخطي',
    description: 'تخطَّ السؤال بأمان وإغلاق الخانة بدون نقاط.',
    effectType: 'shield',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'shield',
    colorHex: '#0F766E',
    modeScope: 'all',
    isActive: true,
    sortOrder: 5,
  },
  {
    id: 'builtin_block',
    name: 'بلوك',
    description: 'السؤال يكون بس لك وتمنع الفريق الثاني من استخدام المساعدات أو السرقة.',
    effectType: 'block',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'ban',
    colorHex: '#991B1B',
    modeScope: 'all',
    isActive: true,
    isNew: true,
    sortOrder: 6,
  },
  {
    id: 'builtin_trap',
    name: 'الفخ',
    description: 'ما عرفت الجواب؟ عط السؤال للفريق الثاني! وإذا جاوب غلط تروح النقاط لك.',
    effectType: 'trap',
    effectValue: 100,
    usesPerTeam: 1,
    iconKey: 'bomb',
    colorHex: '#D9A726',
    modeScope: 'all',
    isActive: true,
    sortOrder: 7,
  },
  {
    id: 'builtin_rest',
    name: 'استريح',
    description: 'اختار أكثر شخص مثقف ضدك، وخله يستريح شوي عن المشاركة في هذا السؤال.',
    effectType: 'rest',
    effectValue: 1,
    usesPerTeam: 1,
    iconKey: 'hand',
    colorHex: '#E0483E',
    modeScope: 'all',
    isActive: true,
    sortOrder: 8,
  },
];

export const NEW_TACTICAL_LIFELINES: LifelineDefinition[] =
  DEFAULT_SIX_LIFELINES.filter(
    (item) =>
      item.id === 'builtin_block' ||
      item.id === 'builtin_trap' ||
      item.id === 'builtin_rest'
  );
