import type {
  AchievementCategory,
  AchievementDefinition,
  AchievementIconKey,
  AchievementMetricKey,
  AchievementRarity,
  CustomAchievementItem,
  CustomRewardItem,
  FrameStylePresetKey,
  LevelProgressInfo,
  PlayerRewardsContext,
  RewardItemDefinition,
} from '../types/rewards';

export const MAX_PLAYER_LEVEL = 50;

export const FRAME_STYLE_PRESETS: Record<
  FrameStylePresetKey,
  {
    key: FrameStylePresetKey;
    label: string;
    swatchHex: string;
    ringClass: string;
  }
> = {
  emerald: {
    key: 'emerald',
    label: 'زمردي نِزال',
    swatchHex: '#14543D',
    ringClass:
      'ring-[3px] ring-[#14543D] dark:ring-[#5CE0A4] ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A]',
  },
  gold: {
    key: 'gold',
    label: 'ذهبي ملكي',
    swatchHex: '#D97706',
    ringClass:
      'ring-[3px] ring-amber-400 dark:ring-amber-300 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A] shadow-[0_0_12px_rgba(245,158,11,0.4)]',
  },
  flame: {
    key: 'flame',
    label: 'ناري برتقالي',
    swatchHex: '#F07842',
    ringClass:
      'ring-[3px] ring-[#F07842] ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A] shadow-[0_0_0_4px_rgba(240,120,66,0.22)]',
  },
  sapphire: {
    key: 'sapphire',
    label: 'ياقوتي أزرق',
    swatchHex: '#0284C7',
    ringClass:
      'ring-[3px] ring-sky-500 dark:ring-sky-400 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A] shadow-[0_0_10px_rgba(14,165,233,0.3)]',
  },
  violet: {
    key: 'violet',
    label: 'بنفسجي ملكي',
    swatchHex: '#7C3AED',
    ringClass:
      'ring-[3px] ring-violet-500 dark:ring-violet-400 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A] shadow-[0_0_12px_rgba(139,92,246,0.35)]',
  },
  ruby: {
    key: 'ruby',
    label: 'ياقوتي قرمزي',
    swatchHex: '#E11D48',
    ringClass:
      'ring-[3px] ring-rose-600 dark:ring-rose-400 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A] shadow-[0_0_12px_rgba(225,29,72,0.32)]',
  },
  cyan: {
    key: 'cyan',
    label: 'سماوي جليدي',
    swatchHex: '#06B6D4',
    ringClass:
      'ring-[3px] ring-cyan-400 dark:ring-cyan-300 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A] shadow-[0_0_10px_rgba(6,182,212,0.32)]',
  },
  mint: {
    key: 'mint',
    label: 'نعناع مضيء',
    swatchHex: '#10B981',
    ringClass:
      'ring-[3px] ring-emerald-400 dark:ring-emerald-300 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A]',
  },
  rose: {
    key: 'rose',
    label: 'وردي لامع',
    swatchHex: '#EC4899',
    ringClass:
      'ring-[3px] ring-pink-500 dark:ring-pink-400 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A] shadow-[0_0_10px_rgba(236,72,153,0.3)]',
  },
  obsidian: {
    key: 'obsidian',
    label: 'داكن فاخر',
    swatchHex: '#334155',
    ringClass:
      'ring-[3px] ring-slate-700 dark:ring-slate-300 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A]',
  },
  bronze: {
    key: 'bronze',
    label: 'برونزي عتيق',
    swatchHex: '#B45309',
    ringClass:
      'ring-[3px] ring-amber-700 dark:ring-amber-500 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A]',
  },
  sunset: {
    key: 'sunset',
    label: 'وهج الغروب',
    swatchHex: '#EA580C',
    ringClass:
      'ring-[3px] ring-orange-500 dark:ring-amber-400 ring-offset-2 ring-offset-[#FEF2EC] dark:ring-offset-[#2F1D16] shadow-[0_0_14px_rgba(240,120,66,0.45)]',
  },
};

export const FRAME_STYLE_LIST = Object.values(FRAME_STYLE_PRESETS);

export const ACHIEVEMENT_ICON_OPTIONS: Array<{
  key: AchievementIconKey;
  label: string;
}> = [
  { key: 'trophy', label: 'كأس' },
  { key: 'crown', label: 'تاج' },
  { key: 'star', label: 'نجمة' },
  { key: 'flame', label: 'لهب' },
  { key: 'award', label: 'وسام' },
  { key: 'sparkles', label: 'بريق' },
  { key: 'target', label: 'هدف' },
  { key: 'zap', label: 'برق' },
  { key: 'shield', label: 'درع' },
  { key: 'swords', label: 'مواجهة' },
  { key: 'gamepad', label: 'لعب' },
  { key: 'book', label: 'معرفة' },
  { key: 'compass', label: 'استكشاف' },
  { key: 'users', label: 'أصدقاء' },
];

export const ACHIEVEMENT_METRIC_META: Record<
  AchievementMetricKey,
  {
    key: AchievementMetricKey;
    label: string;
    defaultUnit: string;
    suggestedCategory: AchievementCategory;
    getValue: (ctx: PlayerRewardsContext) => number;
  }
> = {
  totalMatches: {
    key: 'totalMatches',
    label: 'إجمالي المباريات',
    defaultUnit: 'مباراة',
    suggestedCategory: 'matches',
    getValue: (ctx) => ctx.totalMatches,
  },
  completedMatches: {
    key: 'completedMatches',
    label: 'المباريات المكتملة',
    defaultUnit: 'مباراة مكتملة',
    suggestedCategory: 'matches',
    getValue: (ctx) => ctx.completedMatches,
  },
  localMatches: {
    key: 'localMatches',
    label: 'المباريات المحلية',
    defaultUnit: 'مباراة محلية',
    suggestedCategory: 'modes',
    getValue: (ctx) => ctx.localMatches,
  },
  onlineMatches: {
    key: 'onlineMatches',
    label: 'مباريات الأونلاين',
    defaultUnit: 'مباراة أونلاين',
    suggestedCategory: 'modes',
    getValue: (ctx) => ctx.onlineMatches,
  },
  wins: {
    key: 'wins',
    label: 'عدد الانتصارات (أونلاين أو محلي)',
    defaultUnit: 'فوز',
    suggestedCategory: 'wins',
    getValue: (ctx) => ctx.wins,
  },
  winRate: {
    key: 'winRate',
    label: 'نسبة الفوز (%) (يتطلب 5 مباريات مكتملة)',
    defaultUnit: '% نسبة فوز',
    suggestedCategory: 'wins',
    getValue: (ctx) => (ctx.completedOnlineWithOutcome >= 5 ? ctx.winRate : 0),
  },
  totalQuestionsPlayed: {
    key: 'totalQuestionsPlayed',
    label: 'إجمالي الأسئلة الملعوبة',
    defaultUnit: 'سؤالاً',
    suggestedCategory: 'questions',
    getValue: (ctx) => ctx.totalQuestionsPlayed,
  },
  highestScore: {
    key: 'highestScore',
    label: 'أعلى نتيجة في مباراة واحدة',
    defaultUnit: 'نقطة',
    suggestedCategory: 'score',
    getValue: (ctx) => ctx.highestScore,
  },
  totalPointsScored: {
    key: 'totalPointsScored',
    label: 'إجمالي النقاط التراكمية',
    defaultUnit: 'نقطة',
    suggestedCategory: 'score',
    getValue: (ctx) => ctx.totalPointsScored,
  },
  distinctSubcategoriesCount: {
    key: 'distinctSubcategoriesCount',
    label: 'عدد الفئات الفرعية المختلفة',
    defaultUnit: 'فئات',
    suggestedCategory: 'questions',
    getValue: (ctx) => ctx.distinctSubcategoriesCount,
  },
  friendsCount: {
    key: 'friendsCount',
    label: 'عدد الأصدقاء',
    defaultUnit: 'أصدقاء',
    suggestedCategory: 'social',
    getValue: (ctx) => ctx.friendsCount,
  },
  profileCompletedSteps: {
    key: 'profileCompletedSteps',
    label: 'إكمال الملف الشخصي (نبذة + فئة مفضلة = 2)',
    defaultUnit: 'خطوات',
    suggestedCategory: 'modes',
    getValue: (ctx) =>
      (ctx.hasProfileBio ? 1 : 0) + (ctx.hasFavoriteCategory ? 1 : 0),
  },
  modesPlayedCount: {
    key: 'modesPlayedCount',
    label: 'تجربة الأنماط محلي وأونلاين (الحد الأقصى 2)',
    defaultUnit: 'أنماط',
    suggestedCategory: 'modes',
    getValue: (ctx) =>
      (ctx.localMatches > 0 ? 1 : 0) + (ctx.onlineMatches > 0 ? 1 : 0),
  },
};

export const ACHIEVEMENT_METRIC_LIST = Object.values(ACHIEVEMENT_METRIC_META);

export const ACHIEVEMENT_CATEGORY_LABELS: Record<
  'all' | AchievementCategory,
  string
> = {
  all: 'الكل',
  matches: 'المباريات',
  wins: 'الانتصارات',
  score: 'النقاط',
  questions: 'المعرفة',
  social: 'الاجتماعي',
  modes: 'الأنماط والهوية',
};

export const RARITY_META: Record<
  AchievementRarity,
  {
    label: string;
    textClass: string;
    borderClass: string;
    accentBgClass: string;
  }
> = {
  common: {
    label: 'عادي',
    textClass: 'text-[#52574E] dark:text-[#B5BFB7]',
    borderClass: 'border-[#E5E8DD] dark:border-[#2B3830]',
    accentBgClass: 'bg-[#F3F5E9] dark:bg-[#1E2722]',
  },
  rare: {
    label: 'نادر',
    textClass: 'text-[#14543D] dark:text-[#5CE0A4]',
    borderClass: 'border-[#14543D]/25 dark:border-[#5CE0A4]/30',
    accentBgClass: 'bg-[#EAF2EE] dark:bg-[#143326]',
  },
  epic: {
    label: 'ملحمي',
    textClass: 'text-[#C24B18] dark:text-[#F69B71]',
    borderClass: 'border-[#F07842]/35 dark:border-[#F07842]/45',
    accentBgClass: 'bg-[#FEF2EC] dark:bg-[#2F1D16]',
  },
  legendary: {
    label: 'أسطوري',
    textClass: 'text-amber-700 dark:text-amber-300',
    borderClass: 'border-amber-400/50 dark:border-amber-500/45',
    accentBgClass: 'bg-amber-50 dark:bg-amber-950/40',
  },
};

export const DEFAULT_TITLE_ID = 'title_nizal_player';

export const REWARD_ITEMS: RewardItemDefinition[] = [
  // --- Player Titles (ألقاب اللاعب) ---
  {
    id: DEFAULT_TITLE_ID,
    type: 'title',
    label: 'لاعب نِزال',
    description: 'اللقب الأساسي لكل متسابق في ساحة نِزال.',
    rarity: 'common',
    source: 'default',
    swatchHex: '#14543D',
    titleAccentClass: 'text-[#14543D] dark:text-[#5CE0A4]',
  },
  {
    id: 'title_rookie_challenger',
    type: 'title',
    label: 'مبتدئ الساحة',
    description: 'يُفتح بإنجاز «أول مواجهة» بعد خوض مباراتك الأولى.',
    rarity: 'common',
    source: 'achievement',
    requiredAchievementId: 'first_match',
    swatchHex: '#14543D',
    titleAccentClass: 'text-[#14543D] dark:text-[#5CE0A4]',
  },
  {
    id: 'title_online_winner',
    type: 'title',
    label: 'فارس المواجهات',
    description: 'يُفتح بتحقيق أول انتصار في مباراة مكتملة (أونلاين أو محلية).',
    rarity: 'common',
    source: 'achievement',
    requiredAchievementId: 'first_win',
    swatchHex: '#0D9488',
    titleAccentClass: 'text-teal-700 dark:text-teal-300',
  },
  {
    id: 'title_online_sniper',
    type: 'title',
    label: 'قناص المواجهات',
    description: 'يُفتح بتحقيق 5 انتصارات في المباريات (أونلاين أو محلية).',
    rarity: 'rare',
    source: 'achievement',
    requiredAchievementId: 'wins_5',
    swatchHex: '#0F766E',
    titleAccentClass: 'text-teal-800 dark:text-teal-300',
  },
  {
    id: 'title_point_hunter',
    type: 'title',
    label: 'صائد النقاط',
    description: 'يُفتح بتسجيل 2,500 نقطة أو أكثر في مباراة واحدة.',
    rarity: 'rare',
    source: 'achievement',
    requiredAchievementId: 'score_2500',
    swatchHex: '#F07842',
    titleAccentClass: 'text-[#C24B18] dark:text-[#F69B71]',
  },
  {
    id: 'title_encyclopedia',
    type: 'title',
    label: 'موسوعة نِزال',
    description: 'يُفتح بعد الإجابة على 200 سؤال عبر مختلف الفئات.',
    rarity: 'epic',
    source: 'achievement',
    requiredAchievementId: 'questions_200',
    swatchHex: '#4338CA',
    titleAccentClass: 'text-indigo-700 dark:text-indigo-300',
  },
  {
    id: 'title_session_legend',
    type: 'title',
    label: 'أسطورة المجالس',
    description: 'يُفتح بعد خوض 30 مباراة في نِزال.',
    rarity: 'epic',
    source: 'achievement',
    requiredAchievementId: 'matches_30',
    swatchHex: '#C24B18',
    titleAccentClass: 'text-[#C24B18] dark:text-[#F69B71]',
  },
  {
    id: 'title_crown_keeper',
    type: 'title',
    label: 'حامل اللقب',
    description: 'يُفتح بتحقيق نسبة فوز 65% فأكثر في 5 مواجهات مكتملة (أونلاين أو محلية).',
    rarity: 'legendary',
    source: 'achievement',
    requiredAchievementId: 'high_winrate',
    swatchHex: '#D97706',
    titleAccentClass: 'text-amber-700 dark:text-amber-300',
  },
  {
    id: 'title_night_champion',
    type: 'title',
    label: 'بطل السهرات',
    description: 'لقب مميز لعشّاق التجمعات والتحديات الليلية.',
    rarity: 'rare',
    source: 'shop',
    costPoints: 120,
    swatchHex: '#1E3A5F',
    titleAccentClass: 'text-slate-700 dark:text-slate-300',
  },
  {
    id: 'title_speed_mind',
    type: 'title',
    label: 'سرعة البديهة',
    description: 'لمن يحسم الجولة قبل انتهاء العداد بثوانٍ.',
    rarity: 'epic',
    source: 'shop',
    costPoints: 180,
    swatchHex: '#F07842',
    titleAccentClass: 'text-[#C24B18] dark:text-[#F69B71]',
  },
  {
    id: 'title_grandmaster',
    type: 'title',
    label: 'كبير المتحدين',
    description: 'أرفع ألقاب المتجر لأصحاب الرصيد الكبير والخبرة الطويلة.',
    rarity: 'legendary',
    source: 'shop',
    costPoints: 350,
    swatchHex: '#B45309',
    titleAccentClass: 'text-amber-700 dark:text-amber-300',
  },

  // --- Avatar Frames (إطارات الأفاتار) ---
  {
    id: 'frame_emerald_ring',
    type: 'frame',
    label: 'الإطار الزمردي',
    description: 'إطار بهوية نِزال الخضراء. يُفتح بإنجاز «روح المنافسة».',
    rarity: 'rare',
    source: 'achievement',
    requiredAchievementId: 'matches_15',
    swatchHex: '#14543D',
    frameRingClass:
      'ring-[3px] ring-[#14543D] dark:ring-[#5CE0A4] ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A]',
  },
  {
    id: 'frame_sapphire_ring',
    type: 'frame',
    label: 'الإطار الياقوتي',
    description: 'إطار أزرق عميق يُفتح بإنجاز «نخبة الجلسة» (5 أصدقاء).',
    rarity: 'rare',
    source: 'achievement',
    requiredAchievementId: 'friends_5',
    swatchHex: '#1D4ED8',
    frameRingClass:
      'ring-[3px] ring-sky-500 dark:ring-sky-400 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A]',
  },
  {
    id: 'frame_flame_ring',
    type: 'frame',
    label: 'الإطار الناري',
    description: 'إطار برتقالي متوهّج يُفتح بإنجاز «هيبة البطل» (15 فوزاً).',
    rarity: 'epic',
    source: 'achievement',
    requiredAchievementId: 'wins_15',
    swatchHex: '#F07842',
    frameRingClass:
      'ring-[3px] ring-[#F07842] ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A] shadow-[0_0_0_4px_rgba(240,120,66,0.22)]',
  },
  {
    id: 'frame_amber_crown',
    type: 'frame',
    label: 'الإطار الذهبي الملكي',
    description: 'إطار ذهبي فاخر يُفتح بتسجيل 4,000 نقطة في مباراة واحدة.',
    rarity: 'legendary',
    source: 'achievement',
    requiredAchievementId: 'score_4000',
    swatchHex: '#D97706',
    frameRingClass:
      'ring-[3px] ring-amber-400 dark:ring-amber-300 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A] shadow-[0_0_12px_rgba(245,158,11,0.35)]',
  },
  {
    id: 'frame_mint_spark',
    type: 'frame',
    label: 'إطار النعناع المضيء',
    description: 'إطار هادئ وأنيق يبرز صورتك في القوائم والغرف.',
    rarity: 'common',
    source: 'shop',
    costPoints: 90,
    swatchHex: '#10B981',
    frameRingClass:
      'ring-[3px] ring-emerald-400 dark:ring-emerald-300 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A]',
  },
  {
    id: 'frame_obsidian_edge',
    type: 'frame',
    label: 'الإطار الملكي الداكن',
    description: 'إطار رمادي فحمي بتفاصيل بارزة يليق بالمحترفين.',
    rarity: 'rare',
    source: 'shop',
    costPoints: 160,
    swatchHex: '#334155',
    frameRingClass:
      'ring-[3px] ring-slate-600 dark:ring-slate-300 ring-offset-2 ring-offset-[#FFFFFF] dark:ring-offset-[#171E1A]',
  },
  {
    id: 'frame_legend_aura',
    type: 'frame',
    label: 'هالة الأساطير',
    description: 'إطار مزدوج ذهبي برتقالي حصري لمتجر المكافآت.',
    rarity: 'legendary',
    source: 'shop',
    costPoints: 300,
    swatchHex: '#EA580C',
    frameRingClass:
      'ring-[3px] ring-amber-500 dark:ring-amber-400 ring-offset-2 ring-offset-[#FEF2EC] dark:ring-offset-[#2F1D16] shadow-[0_0_14px_rgba(240,120,66,0.4)]',
  },
];

const BUILTIN_REWARD_ITEM_MAP = new Map<string, RewardItemDefinition>(
  REWARD_ITEMS.map((item) => [item.id, item])
);

let customRewardDefinitions: RewardItemDefinition[] = [];
let customRewardMap = new Map<string, RewardItemDefinition>();
let customAchievementDefinitions: AchievementDefinition[] = [];
let customAchievementMap = new Map<string, AchievementDefinition>();
let rewardsCatalogVersion = 0;
const rewardsCatalogListeners = new Set<() => void>();

function notifyRewardsCatalogListeners() {
  rewardsCatalogVersion += 1;
  rewardsCatalogListeners.forEach((cb) => {
    try {
      cb();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeRewardsCatalog(listener: () => void): () => void {
  rewardsCatalogListeners.add(listener);
  return () => {
    rewardsCatalogListeners.delete(listener);
  };
}

export function getRewardsCatalogVersion(): number {
  return rewardsCatalogVersion;
}

export function materializeCustomRewardItem(
  item: CustomRewardItem
): RewardItemDefinition {
  const framePreset =
    item.type === 'frame'
      ? FRAME_STYLE_PRESETS[item.frameStyleKey || 'emerald'] ||
        FRAME_STYLE_PRESETS.emerald
      : undefined;

  return {
    id: item.id,
    type: item.type,
    label: item.label,
    description: item.description,
    rarity: item.rarity,
    source: item.source,
    costPoints: item.source === 'shop' ? Math.max(0, Math.round(item.costPoints || 0)) : undefined,
    frameStyleKey: framePreset?.key,
    frameRingClass: framePreset?.ringClass,
    iconKey: item.iconKey || (item.type === 'badge' ? 'trophy' : 'award'),
    swatchHex: framePreset?.swatchHex || item.swatchHex || '#14543D',
    titleAccentClass:
      item.rarity === 'legendary'
        ? 'text-amber-700 dark:text-amber-300'
        : item.rarity === 'epic'
        ? 'text-[#C24B18] dark:text-[#F69B71]'
        : item.rarity === 'rare'
        ? 'text-[#14543D] dark:text-[#5CE0A4]'
        : 'text-[#52574E] dark:text-[#B5BFB7]',
    isCustom: true,
    isActive: item.isActive !== false,
  };
}

export function materializeCustomAchievementItem(
  item: CustomAchievementItem
): AchievementDefinition {
  const metric =
    ACHIEVEMENT_METRIC_META[item.metricKey] ||
    ACHIEVEMENT_METRIC_META.totalMatches;
  return {
    id: item.id,
    title: item.title,
    description: item.description,
    category: item.category,
    rarity: item.rarity,
    iconKey: item.iconKey || 'trophy',
    metricKey: metric.key,
    target: Math.max(1, Math.round(item.target || 1)),
    unitLabel: item.unitLabel || metric.defaultUnit,
    xpReward: Math.max(1, Math.round(item.xpReward || 10)),
    pointsReward: Math.max(1, Math.round(item.pointsReward || 5)),
    unlocksRewardId: item.unlocksRewardId || undefined,
    isCustom: true,
    isActive: item.isActive !== false,
    getCurrentValue: metric.getValue,
  };
}

export function registerCustomRewardsCatalog(
  customItems?: CustomRewardItem[],
  customChallenges?: CustomAchievementItem[]
): void {
  const nextRewards: RewardItemDefinition[] = [];
  const nextRewardMap = new Map<string, RewardItemDefinition>();
  for (const raw of customItems || []) {
    if (!raw?.id || BUILTIN_REWARD_ITEM_MAP.has(raw.id)) continue;
    const def = materializeCustomRewardItem(raw);
    nextRewards.push(def);
    nextRewardMap.set(def.id, def);
  }

  const nextAchs: AchievementDefinition[] = [];
  const nextAchMap = new Map<string, AchievementDefinition>();
  for (const raw of customChallenges || []) {
    if (!raw?.id || BUILTIN_ACHIEVEMENT_MAP.has(raw.id)) continue;
    const def = materializeCustomAchievementItem(raw);
    nextAchs.push(def);
    nextAchMap.set(def.id, def);
  }

  customRewardDefinitions = nextRewards;
  customRewardMap = nextRewardMap;
  customAchievementDefinitions = nextAchs;
  customAchievementMap = nextAchMap;
  notifyRewardsCatalogListeners();
}

export function getAllRewardItems(options?: {
  includeInactive?: boolean;
}): RewardItemDefinition[] {
  const includeInactive = options?.includeInactive === true;
  const activeCustom = includeInactive
    ? customRewardDefinitions
    : customRewardDefinitions.filter((item) => item.isActive !== false);
  return [...REWARD_ITEMS, ...activeCustom];
}

export function getAllAchievements(options?: {
  includeInactive?: boolean;
}): AchievementDefinition[] {
  const includeInactive = options?.includeInactive === true;
  const activeCustom = includeInactive
    ? customAchievementDefinitions
    : customAchievementDefinitions.filter((ach) => ach.isActive !== false);
  return [...ACHIEVEMENTS_CATALOG, ...activeCustom];
}

export function getRewardItemById(
  id?: string | null
): RewardItemDefinition | null {
  if (!id) return null;
  const key = String(id).trim();
  return BUILTIN_REWARD_ITEM_MAP.get(key) || customRewardMap.get(key) || null;
}

export function getTitleRewardLabel(id?: string | null): string | null {
  const item = getRewardItemById(id);
  if (!item || item.type !== 'title') return null;
  return item.label;
}

export function getFrameRingClass(id?: string | null): string {
  const item = getRewardItemById(id);
  if (!item || item.type !== 'frame' || !item.frameRingClass) return '';
  return item.frameRingClass;
}

export function getDefaultRewardItemIds(): string[] {
  return getAllRewardItems()
    .filter((item) => item.source === 'default')
    .map((item) => item.id);
}

export function getRewardTypeLabel(type: RewardItemDefinition['type']): string {
  if (type === 'frame') return 'إطار أفاتار';
  if (type === 'badge') return 'جائزة / وسام';
  return 'لقب لاعب';
}

export const ACHIEVEMENTS_CATALOG: AchievementDefinition[] = [
  // --- Matches ---
  {
    id: 'first_match',
    title: 'أول مواجهة',
    description: 'خض أول مباراة لك في نِزال سواء مع الأصدقاء أو أونلاين.',
    category: 'matches',
    rarity: 'common',
    iconKey: 'gamepad',
    target: 1,
    unitLabel: 'مباراة',
    xpReward: 60,
    pointsReward: 30,
    unlocksRewardId: 'title_rookie_challenger',
    getCurrentValue: (ctx) => ctx.totalMatches,
  },
  {
    id: 'matches_5',
    title: 'متمرّس الجلسات',
    description: 'العب 5 مباريات مسجلة في حسابك.',
    category: 'matches',
    rarity: 'common',
    iconKey: 'flame',
    target: 5,
    unitLabel: 'مباريات',
    xpReward: 120,
    pointsReward: 60,
    getCurrentValue: (ctx) => ctx.totalMatches,
  },
  {
    id: 'matches_15',
    title: 'روح المنافسة',
    description: 'واصل التحدي وأكمل سجل 15 مباراة.',
    category: 'matches',
    rarity: 'rare',
    iconKey: 'shield',
    target: 15,
    unitLabel: 'مباراة',
    xpReward: 250,
    pointsReward: 120,
    unlocksRewardId: 'frame_emerald_ring',
    getCurrentValue: (ctx) => ctx.totalMatches,
  },
  {
    id: 'matches_30',
    title: 'أسطورة المجالس',
    description: 'الوصول إلى 30 مباراة مسجلة في سجل نِزال.',
    category: 'matches',
    rarity: 'epic',
    iconKey: 'crown',
    target: 30,
    unitLabel: 'مباراة',
    xpReward: 500,
    pointsReward: 250,
    unlocksRewardId: 'title_session_legend',
    getCurrentValue: (ctx) => ctx.totalMatches,
  },
  {
    id: 'complete_5',
    title: 'حتى النهاية',
    description: 'أنهِ 5 مباريات كاملة دون انسحاب.',
    category: 'matches',
    rarity: 'common',
    iconKey: 'award',
    target: 5,
    unitLabel: 'مباراة مكتملة',
    xpReward: 140,
    pointsReward: 70,
    getCurrentValue: (ctx) => ctx.completedMatches,
  },

  // --- Wins ---
  {
    id: 'first_win',
    title: 'طعم الفوز الأول',
    description: 'حقق أول انتصار في مواجهة مكتملة (أونلاين أو محلية).',
    category: 'wins',
    rarity: 'common',
    iconKey: 'trophy',
    target: 1,
    unitLabel: 'فوز',
    xpReward: 100,
    pointsReward: 50,
    unlocksRewardId: 'title_online_winner',
    getCurrentValue: (ctx) => ctx.wins,
  },
  {
    id: 'wins_5',
    title: 'قناص المواجهات',
    description: 'حقق 5 انتصارات في المباريات (أونلاين أو محلية).',
    category: 'wins',
    rarity: 'rare',
    iconKey: 'swords',
    target: 5,
    unitLabel: 'انتصارات',
    xpReward: 280,
    pointsReward: 150,
    unlocksRewardId: 'title_online_sniper',
    getCurrentValue: (ctx) => ctx.wins,
  },
  {
    id: 'wins_15',
    title: 'هيبة البطل',
    description: 'سجّل 15 فوزاً في المواجهات المكتملة (أونلاين أو محلية).',
    category: 'wins',
    rarity: 'epic',
    iconKey: 'flame',
    target: 15,
    unitLabel: 'فوزاً',
    xpReward: 550,
    pointsReward: 300,
    unlocksRewardId: 'frame_flame_ring',
    getCurrentValue: (ctx) => ctx.wins,
  },
  {
    id: 'high_winrate',
    title: 'ثبات القمة',
    description: 'حافظ على نسبة فوز 65% فأكثر مع 5 مواجهات مكتملة على الأقل (أونلاين أو محلية).',
    category: 'wins',
    rarity: 'legendary',
    iconKey: 'crown',
    target: 65,
    unitLabel: '% نسبة فوز',
    xpReward: 600,
    pointsReward: 320,
    unlocksRewardId: 'title_crown_keeper',
    getCurrentValue: (ctx) =>
      ctx.completedOnlineWithOutcome >= 5 ? ctx.winRate : 0,
  },

  // --- Score ---
  {
    id: 'score_1000',
    title: 'كسر حاجز الألف',
    description: 'سجّل 1,000 نقطة أو أكثر في مباراة واحدة.',
    category: 'score',
    rarity: 'common',
    iconKey: 'zap',
    target: 1000,
    unitLabel: 'نقطة',
    xpReward: 90,
    pointsReward: 45,
    getCurrentValue: (ctx) => ctx.highestScore,
  },
  {
    id: 'score_2500',
    title: 'صائد النقاط',
    description: 'احسم مباراة بتسجيل 2,500 نقطة على الأقل.',
    category: 'score',
    rarity: 'rare',
    iconKey: 'target',
    target: 2500,
    unitLabel: 'نقطة',
    xpReward: 220,
    pointsReward: 110,
    unlocksRewardId: 'title_point_hunter',
    getCurrentValue: (ctx) => ctx.highestScore,
  },
  {
    id: 'score_4000',
    title: 'علامة فارقة',
    description: 'حقّق نتيجة استثنائية تتجاوز 4,000 نقطة في مباراة واحدة.',
    category: 'score',
    rarity: 'legendary',
    iconKey: 'star',
    target: 4000,
    unitLabel: 'نقطة',
    xpReward: 420,
    pointsReward: 220,
    unlocksRewardId: 'frame_amber_crown',
    getCurrentValue: (ctx) => ctx.highestScore,
  },
  {
    id: 'total_pts_10000',
    title: 'ثروة معرفية',
    description: 'اجمع 10,000 نقطة تراكمية عبر جميع مبارياتك.',
    category: 'score',
    rarity: 'rare',
    iconKey: 'sparkles',
    target: 10000,
    unitLabel: 'نقطة',
    xpReward: 300,
    pointsReward: 160,
    getCurrentValue: (ctx) => ctx.totalPointsScored,
  },

  // --- Questions & Variety ---
  {
    id: 'questions_50',
    title: 'باحث المعرفة',
    description: 'خُض تجربة 50 سؤالاً خلال مبارياتك.',
    category: 'questions',
    rarity: 'common',
    iconKey: 'book',
    target: 50,
    unitLabel: 'سؤالاً',
    xpReward: 110,
    pointsReward: 55,
    getCurrentValue: (ctx) => ctx.totalQuestionsPlayed,
  },
  {
    id: 'questions_200',
    title: 'موسوعة نِزال',
    description: 'أجب وشارك في 200 سؤال عبر مختلف الجولات.',
    category: 'questions',
    rarity: 'epic',
    iconKey: 'book',
    target: 200,
    unitLabel: 'سؤالاً',
    xpReward: 380,
    pointsReward: 200,
    unlocksRewardId: 'title_encyclopedia',
    getCurrentValue: (ctx) => ctx.totalQuestionsPlayed,
  },
  {
    id: 'categories_6',
    title: 'متعدّد المواهب',
    description: 'العب في 6 فئات فرعية مختلفة على الأقل.',
    category: 'questions',
    rarity: 'rare',
    iconKey: 'compass',
    target: 6,
    unitLabel: 'فئات',
    xpReward: 180,
    pointsReward: 90,
    getCurrentValue: (ctx) => ctx.distinctSubcategoriesCount,
  },

  // --- Social ---
  {
    id: 'first_friend',
    title: 'رفيق التحدي',
    description: 'أضف أول صديق إلى قائمتك في نِزال.',
    category: 'social',
    rarity: 'common',
    iconKey: 'users',
    target: 1,
    unitLabel: 'صديق',
    xpReward: 80,
    pointsReward: 40,
    getCurrentValue: (ctx) => ctx.friendsCount,
  },
  {
    id: 'friends_5',
    title: 'نخبة الجلسة',
    description: 'كوّن مجتمعك بإضافة 5 أصدقاء على الأقل.',
    category: 'social',
    rarity: 'rare',
    iconKey: 'users',
    target: 5,
    unitLabel: 'أصدقاء',
    xpReward: 240,
    pointsReward: 120,
    unlocksRewardId: 'frame_sapphire_ring',
    getCurrentValue: (ctx) => ctx.friendsCount,
  },

  // --- Modes & Identity ---
  {
    id: 'profile_complete',
    title: 'هوية مكتملة',
    description: 'أضف نبذة شخصية واختر فئتك المفضلة في ملفك الشخصي.',
    category: 'modes',
    rarity: 'common',
    iconKey: 'sparkles',
    target: 2,
    unitLabel: 'خطوات',
    xpReward: 75,
    pointsReward: 40,
    getCurrentValue: (ctx) =>
      (ctx.hasProfileBio ? 1 : 0) + (ctx.hasFavoriteCategory ? 1 : 0),
  },
  {
    id: 'both_modes',
    title: 'بطل الميدانين',
    description: 'جرّب اللعب المحلي والأونلاين معاً (مباراة واحدة لكل نمط).',
    category: 'modes',
    rarity: 'rare',
    iconKey: 'compass',
    target: 2,
    unitLabel: 'أنماط',
    xpReward: 150,
    pointsReward: 75,
    getCurrentValue: (ctx) =>
      (ctx.localMatches > 0 ? 1 : 0) + (ctx.onlineMatches > 0 ? 1 : 0),
  },
];

const BUILTIN_ACHIEVEMENT_MAP = new Map<string, AchievementDefinition>(
  ACHIEVEMENTS_CATALOG.map((a) => [a.id, a])
);

export function getAchievementById(id: string): AchievementDefinition | null {
  if (!id) return null;
  const key = String(id).trim();
  return BUILTIN_ACHIEVEMENT_MAP.get(key) || customAchievementMap.get(key) || null;
}

export function getTotalXpRequiredForLevel(level: number): number {
  const safeLevel = Math.max(1, Math.min(MAX_PLAYER_LEVEL, Math.floor(level)));
  const n = safeLevel - 1;
  return 100 * n + Math.floor((25 * n * (n - 1)) / 2);
}

export function getLevelRankLabel(level: number): string {
  if (level >= 25) return 'أسطورة نِزال';
  if (level >= 15) return 'بطل الساحة';
  if (level >= 10) return 'خبير المواجهات';
  if (level >= 6) return 'منافس بارز';
  if (level >= 3) return 'متحدٍّ صاعد';
  return 'مبتدئ الساحة';
}

export function computeLevelFromXp(rawXp: number): LevelProgressInfo {
  const totalXp = Math.max(0, Math.floor(Number(rawXp) || 0));
  let level = 1;
  while (
    level < MAX_PLAYER_LEVEL &&
    totalXp >= getTotalXpRequiredForLevel(level + 1)
  ) {
    level++;
  }
  const currentLevelStartXp = getTotalXpRequiredForLevel(level);
  const isMaxLevel = level >= MAX_PLAYER_LEVEL;
  const nextLevelXp = isMaxLevel
    ? currentLevelStartXp
    : getTotalXpRequiredForLevel(level + 1);
  const xpIntoLevel = Math.max(0, totalXp - currentLevelStartXp);
  const xpNeededForNext = isMaxLevel
    ? 0
    : Math.max(1, nextLevelXp - currentLevelStartXp);
  const progressPct = isMaxLevel
    ? 100
    : Math.min(100, Math.round((xpIntoLevel / xpNeededForNext) * 100));

  return {
    level,
    rankLabel: getLevelRankLabel(level),
    totalXp,
    currentLevelStartXp,
    nextLevelXp,
    xpIntoLevel,
    xpNeededForNext,
    progressPct,
    isMaxLevel,
  };
}
