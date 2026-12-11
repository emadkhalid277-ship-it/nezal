import type { DifficultyLevel, PointValue } from './game.ts';

export const WALA_KALIMA_MAIN_CATEGORY_ID = 'main-wala-kalima';
export const WALA_KALIMA_MAIN_CATEGORY_NAME = 'ولا كلمة';
export const WALA_KALIMA_LEGACY_MAIN_ID = 'main-1793867682734-xevr';

export interface WalaKalimaPointLevelMeta {
  level: 1 | 2 | 3 | 4 | 5;
  levelLabel: string;
  points: PointValue;
  difficulty: DifficultyLevel;
}

export const WALA_KALIMA_POINT_LEVELS: ReadonlyArray<WalaKalimaPointLevelMeta> = [
  { level: 1, levelLabel: 'المستوى الأول', points: 100, difficulty: 'سهل' },
  { level: 2, levelLabel: 'المستوى الثاني', points: 200, difficulty: 'متوسط' },
  { level: 3, levelLabel: 'المستوى الثالث', points: 300, difficulty: 'صعب' },
  { level: 4, levelLabel: 'المستوى الرابع', points: 400, difficulty: 'صعب جداً' },
  { level: 5, levelLabel: 'المستوى الخامس', points: 500, difficulty: 'خبير' },
];

export function isValidWalaKalimaPointLevel(value: unknown): value is PointValue {
  const num = Number(value);
  return num === 100 || num === 200 || num === 300 || num === 400 || num === 500;
}

export function getWalaKalimaPointLevelMeta(points?: number | null): WalaKalimaPointLevelMeta {
  return (
    WALA_KALIMA_POINT_LEVELS.find((item) => item.points === Number(points)) ||
    WALA_KALIMA_POINT_LEVELS[0]
  );
}

export type BuiltInWalaKalimaContentTypeId =
  | 'football_players'
  | 'anime_characters'
  | 'movies_series_characters'
  | 'general_info'
  | 'countries_cities'
  | 'animals'
  | 'islamic_figures'
  | 'brands_companies'
  | 'objects_tools'
  | 'sports_games'
  | 'inventions_science';

export type WalaKalimaContentTypeId = BuiltInWalaKalimaContentTypeId | (string & {});

export interface WalaKalimaContentTypeMeta {
  id: WalaKalimaContentTypeId;
  label: string;
  subcategoryId: string;
  subcategoryName: string;
  description: string;
}

export interface WalaKalimaDynamicOption extends WalaKalimaContentTypeMeta {
  aliases: string[];
  isBuiltInMapped: boolean;
  isCustomSubcategory: boolean;
  isActive?: boolean;
  isComingSoon?: boolean;
  sortOrder?: number;
}

export interface WalaKalimaSubcategoryLike {
  id: string;
  name: string;
  mainCategoryId?: string | null;
  mainCategory?: string | null;
  description?: string | null;
  isActive?: boolean;
  isComingSoon?: boolean;
  isDeleted?: boolean;
  sortOrder?: number;
}

export const WALA_KALIMA_CONTENT_TYPES: WalaKalimaContentTypeMeta[] = [
  {
    id: 'football_players',
    label: 'لاعبو كرة القدم',
    subcategoryId: 'sub-wk-football-players',
    subcategoryName: 'لاعبو كرة القدم',
    description: 'نجوم الملاعب العالمية والعربية والسعودية بالتمثيل الصامت والحركات الشهيرة بدون كلام.',
  },
  {
    id: 'anime_characters',
    label: 'شخصيات الأنمي',
    subcategoryId: 'sub-wk-anime-characters',
    subcategoryName: 'شخصيات الأنمي',
    description: 'أشهر أبطال وخصوم عالم الأنمي عبر الحركات والإشارات والوضعيات الشهيرة دون كلام.',
  },
  {
    id: 'movies_series_characters',
    label: 'شخصيات الأفلام والمسلسلات',
    subcategoryId: 'sub-wk-movies-series-characters',
    subcategoryName: 'شخصيات الأفلام والمسلسلات',
    description: 'شخصيات سينمائية وتلفزيونية أيقونية من الأعمال العربية والعالمية بالتمثيل الصامت.',
  },
  {
    id: 'general_info',
    label: 'معلومات عامة',
    subcategoryId: 'sub-wk-general-info',
    subcategoryName: 'معلومات عامة (ولا كلمة)',
    description: 'مفاهيم ومواقف وظواهر متنوعة تُؤدى بالتمثيل الصامت خلال 45 ثانية.',
  },
  {
    id: 'countries_cities',
    label: 'دول ومدن',
    subcategoryId: 'sub-wk-countries-cities',
    subcategoryName: 'دول ومدن',
    description: 'عواصم ودول ومعالم جغرافية مشهورة حول العالم عبر الإشارات والحركات فقط.',
  },
  {
    id: 'animals',
    label: 'حيوانات',
    subcategoryId: 'sub-wk-animals',
    subcategoryName: 'حيوانات',
    description: 'كائنات برية وبحرية وطيور بأسلوب التمثيل الصامت وتعبيرات الجسد.',
  },
  {
    id: 'islamic_figures',
    label: 'شخصيات إسلامية',
    subcategoryId: 'sub-wk-islamic-figures',
    subcategoryName: 'شخصيات إسلامية',
    description: 'صحابة وعلماء وقادة بارزون في التاريخ الإسلامي بأسلوب هادف وممتع دون كلام.',
  },
  {
    id: 'brands_companies',
    label: 'شركات وعلامات تجارية',
    subcategoryId: 'sub-wk-brands-companies',
    subcategoryName: 'شركات وعلامات تجارية',
    description: 'علامات تجارية وشركات تقنية وعالمية ومحلية شهيرة بالتمثيل الإيمائي.',
  },
  {
    id: 'objects_tools',
    label: 'أشياء وأدوات',
    subcategoryId: 'sub-wk-objects-tools',
    subcategoryName: 'أشياء وأدوات',
    description: 'أغراض يومية وأدوات منزلية وتقنية في تحدي التمثيل الصامت الدقيق.',
  },
  {
    id: 'sports_games',
    label: 'رياضات وألعاب',
    subcategoryId: 'sub-wk-sports-games',
    subcategoryName: 'رياضات وألعاب',
    description: 'رياضات أولمبية وشعبية وألعاب معروفة عبر الحركات الرياضية الصامتة.',
  },
  {
    id: 'inventions_science',
    label: 'اختراعات وعلوم',
    subcategoryId: 'sub-wk-inventions-science',
    subcategoryName: 'اختراعات وعلوم',
    description: 'ابتكارات غيرت التاريخ وظواهر علمية مشهورة بالتمثيل الصامت.',
  },
];

export const BUILT_IN_WALA_KALIMA_CONTENT_TYPE_IDS = new Set<string>(
  WALA_KALIMA_CONTENT_TYPES.map((ct) => ct.id)
);

export interface WalaKalimaSettings {
  enabled: boolean;
  timerSeconds: number;
  maxSkips: number;
  wordsPerRound: number;
  pointsPerCorrectWord: number;
  enabledContentTypes: WalaKalimaContentTypeId[];
  disabledContentTypes?: WalaKalimaContentTypeId[];
  updatedAt?: string;
}

export const DEFAULT_WALA_KALIMA_SETTINGS: WalaKalimaSettings = {
  enabled: true,
  timerSeconds: 45,
  maxSkips: 3,
  wordsPerRound: 4,
  pointsPerCorrectWord: 100,
  enabledContentTypes: WALA_KALIMA_CONTENT_TYPES.map((ct) => ct.id),
  disabledContentTypes: [],
};

export interface WalaKalimaWordEntry {
  id: string;
  word: string;
  forbiddenWords?: string[];
  contentType: WalaKalimaContentTypeId;
  subcategoryId?: string;
  subcategoryName?: string;
  difficulty: DifficultyLevel;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export type WalaKalimaSessionStatus =
  | 'waiting_scan'
  | 'active'
  | 'finished'
  | 'expired'
  | 'cancelled';

export type WalaKalimaEndReason =
  | 'correct_guess'
  | 'time_up'
  | 'completed_all'
  | 'player_finished'
  | 'host_ended'
  | null;

/**
 * Safe public status returned to the Match Screen (NEVER contains secret words).
 */
export interface WalaKalimaSessionPublicStatus {
  sessionId: string;
  matchId: string;
  tileKey: string;
  teamId: string;
  teamName: string;
  playerName: string;
  contentType: WalaKalimaContentTypeId;
  contentTypeLabel: string;
  status: WalaKalimaSessionStatus;
  timerSeconds: number;
  remainingSeconds: number;
  serverNow: number;
  startedAt: number | null;
  expiresAt: number | null;
  totalWords: number;
  currentIndex: number;
  correctCount: number;
  skippedCount: number;
  maxSkips: number;
  remainingSkips: number;
  pointsPerCorrectWord: number;
  earnedPoints: number;
  endReason?: WalaKalimaEndReason;
}

export interface WalaKalimaCreateSessionResponse extends WalaKalimaSessionPublicStatus {
  hostSecret: string;
  qrPath: string;
}

/**
 * Private payload returned ONLY to the single authorized player phone after QR claim.
 */
export interface WalaKalimaPlayerActiveWord {
  word: string;
  contentType: WalaKalimaContentTypeId;
  contentTypeLabel: string;
  difficulty: DifficultyLevel;
  points?: PointValue;
}

export interface WalaKalimaPlayerSessionState {
  sessionId: string;
  playerToken: string;
  matchId: string;
  teamId: string;
  teamName: string;
  playerName: string;
  contentType: WalaKalimaContentTypeId;
  contentTypeLabel: string;
  status: WalaKalimaSessionStatus;
  timerSeconds: number;
  remainingSeconds: number;
  serverNow: number;
  startedAt: number | null;
  expiresAt: number | null;
  totalWords: number;
  currentIndex: number;
  correctCount: number;
  skippedCount: number;
  maxSkips: number;
  remainingSkips: number;
  pointsPerCorrectWord: number;
  earnedPoints: number;
  endReason?: WalaKalimaEndReason;
  activeWord: WalaKalimaPlayerActiveWord | null;
}

const WALA_KALIMA_SUB_ID_SET = new Set<string>(
  WALA_KALIMA_CONTENT_TYPES.map((ct) => ct.subcategoryId)
);

const WALA_KALIMA_SUB_NAME_SET = new Set<string>(
  WALA_KALIMA_CONTENT_TYPES.flatMap((ct) => [ct.subcategoryName, ct.label])
);

export function normalizeWalaKalimaArabicName(raw?: string | null): string {
  return String(raw || '')
    .trim()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[()\[\]«»"'،,.!?:-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function stripWalaKalimaPrefix(normalizedName: string): string {
  return normalizedName
    .replace(/^(?:ولا\s*كلمه|ولا\s*كلمة)\s*/u, '')
    .trim();
}

const BUILT_IN_NORMALIZED_ALIASES = new Map<BuiltInWalaKalimaContentTypeId, string[]>([
  ['football_players', ['لاعبو كرة القدم', 'كرة القدم', 'لاعبي كرة القدم', 'كوره القدم']],
  ['anime_characters', ['شخصيات الانمي', 'انمي', 'الانمي']],
  ['movies_series_characters', ['شخصيات الافلام والمسلسلات', 'افلام ومسلسلات']],
  ['general_info', ['معلومات عامه', 'معلومات عامه ولا كلمه']],
  ['countries_cities', ['دول ومدن']],
  ['animals', ['حيوانات', 'الحيوانات']],
  ['islamic_figures', ['شخصيات اسلاميه', 'اسلاميات']],
  ['brands_companies', ['شركات وعلامات تجاريه', 'شركات', 'علامات تجاريه']],
  ['objects_tools', ['اشياء وادوات', 'الاشياء والادوات']],
  ['sports_games', ['رياضات والعاب', 'رياضه والعاب']],
  ['inventions_science', ['اختراعات وعلوم']],
]);

function findBuiltInMetaBySubcategory(params: {
  subcategoryId?: string | null;
  subcategoryName?: string | null;
  contentType?: string | null;
  excludedBuiltInIds?: Set<string>;
}): WalaKalimaContentTypeMeta | undefined {
  const subId = (params.subcategoryId || '').trim();
  const subName = (params.subcategoryName || '').trim();
  const rawCt = (params.contentType || '').trim();
  const excluded = params.excludedBuiltInIds;

  if (rawCt) {
    const byCt = WALA_KALIMA_CONTENT_TYPES.find(
      (ct) => ct.id === rawCt && !excluded?.has(ct.id)
    );
    if (byCt) return byCt;
  }

  if (subId) {
    const byId = WALA_KALIMA_CONTENT_TYPES.find(
      (ct) => (ct.subcategoryId === subId || ct.id === subId) && !excluded?.has(ct.id)
    );
    if (byId) return byId;
  }

  if (subName) {
    const byExactName = WALA_KALIMA_CONTENT_TYPES.find(
      (ct) =>
        (ct.subcategoryName === subName || ct.label === subName || ct.id === subName) &&
        !excluded?.has(ct.id)
    );
    if (byExactName) return byExactName;

    const norm = normalizeWalaKalimaArabicName(subName);
    const stripped = stripWalaKalimaPrefix(norm);
    for (const ct of WALA_KALIMA_CONTENT_TYPES) {
      if (excluded?.has(ct.id)) continue;
      const aliases = BUILT_IN_NORMALIZED_ALIASES.get(ct.id as BuiltInWalaKalimaContentTypeId) || [];
      for (const alias of aliases) {
        const normAlias = normalizeWalaKalimaArabicName(alias);
        if (norm === normAlias || stripped === normAlias) {
          return ct;
        }
      }
    }
  }

  return undefined;
}

export function isWalaKalimaCategory(params: {
  subcategoryId?: string | null;
  subcategoryName?: string | null;
  mainCategoryId?: string | null;
  mainCategoryName?: string | null;
}): boolean {
  const subId = (params.subcategoryId || '').trim();
  const subName = (params.subcategoryName || '').trim();
  const mainId = (params.mainCategoryId || '').trim();
  const mainName = (params.mainCategoryName || '').trim();

  if (
    mainId === WALA_KALIMA_MAIN_CATEGORY_ID ||
    mainId === WALA_KALIMA_LEGACY_MAIN_ID ||
    mainName === WALA_KALIMA_MAIN_CATEGORY_NAME
  ) {
    return true;
  }
  if (subId && (WALA_KALIMA_SUB_ID_SET.has(subId) || subId.startsWith('sub-wk-'))) {
    return true;
  }
  if (
    subName === WALA_KALIMA_MAIN_CATEGORY_NAME ||
    subName === 'معلومات عامة (ولا كلمة)' ||
    subName.startsWith('ولا كلمة ')
  ) {
    return true;
  }
  // Unique non-colliding WK names
  if (
    subName &&
    subName !== 'معلومات عامة' &&
    WALA_KALIMA_SUB_NAME_SET.has(subName)
  ) {
    return true;
  }
  return false;
}

export function buildWalaKalimaContentOptions(
  subcategories?: WalaKalimaSubcategoryLike[] | null,
  options?: { includeInactive?: boolean }
): WalaKalimaDynamicOption[] {
  const wkSubs = (subcategories || [])
    .filter(
      (s) =>
        Boolean(s?.id) &&
        !s.isDeleted &&
        (options?.includeInactive !== false || s.isActive !== false) &&
        isWalaKalimaCategory({
          subcategoryId: s.id,
          subcategoryName: s.name,
          mainCategoryId: s.mainCategoryId,
          mainCategoryName: s.mainCategory,
        })
    )
    .sort((a, b) => (Number(a.sortOrder) || 999) - (Number(b.sortOrder) || 999));

  if (wkSubs.length === 0) {
    return WALA_KALIMA_CONTENT_TYPES.map((ct, idx) => ({
      ...ct,
      aliases: Array.from(new Set([ct.id, ct.subcategoryId])),
      isBuiltInMapped: true,
      isCustomSubcategory: false,
      isActive: true,
      sortOrder: idx + 1,
    }));
  }

  const claimedBuiltIns = new Set<string>();
  const builtInBySubId = new Map<string, WalaKalimaContentTypeMeta>();

  // Pass 1: exact sub-wk-* ID matches get priority so they claim their canonical built-in slot first
  for (const sub of wkSubs) {
    const exactIdMatch = WALA_KALIMA_CONTENT_TYPES.find((ct) => ct.subcategoryId === sub.id);
    if (exactIdMatch && !claimedBuiltIns.has(exactIdMatch.id)) {
      claimedBuiltIns.add(exactIdMatch.id);
      builtInBySubId.set(sub.id, exactIdMatch);
    }
  }

  // Pass 2: name/alias matches for custom-ID replacements (e.g. sub-1796151978263-nymi = ولا كلمة أشياء وادوات)
  for (const sub of wkSubs) {
    if (builtInBySubId.has(sub.id)) continue;
    const matched = findBuiltInMetaBySubcategory({
      subcategoryId: sub.id,
      subcategoryName: sub.name,
      excludedBuiltInIds: claimedBuiltIns,
    });
    if (matched) {
      claimedBuiltIns.add(matched.id);
      builtInBySubId.set(sub.id, matched);
    }
  }

  return wkSubs.map((sub) => {
    const builtIn = builtInBySubId.get(sub.id);
    const liveName = String(sub.name || '').trim() || builtIn?.label || sub.id;
    if (builtIn) {
      return {
        id: builtIn.id,
        label: liveName,
        subcategoryId: sub.id,
        subcategoryName: liveName,
        description: String(sub.description || '').trim() || builtIn.description,
        aliases: Array.from(new Set([builtIn.id, builtIn.subcategoryId, sub.id])),
        isBuiltInMapped: true,
        isCustomSubcategory: sub.id !== builtIn.subcategoryId,
        isActive: sub.isActive !== false,
        isComingSoon: sub.isComingSoon === true,
        sortOrder: sub.sortOrder,
      };
    }

    return {
      id: sub.id,
      label: liveName,
      subcategoryId: sub.id,
      subcategoryName: liveName,
      description:
        String(sub.description || '').trim() ||
        `تحدي التمثيل الصامت لفئة «${liveName}» عبر رمز QR دون كلام.`,
      aliases: [sub.id],
      isBuiltInMapped: false,
      isCustomSubcategory: true,
      isActive: sub.isActive !== false,
      isComingSoon: sub.isComingSoon === true,
      sortOrder: sub.sortOrder,
    };
  });
}

export function doesWalaKalimaWordMatchOption(
  word: Pick<WalaKalimaWordEntry, 'contentType' | 'subcategoryId'>,
  option: Pick<WalaKalimaDynamicOption, 'id' | 'subcategoryId' | 'aliases'>
): boolean {
  const keys = new Set<string>([option.id, option.subcategoryId, ...(option.aliases || [])].filter(Boolean));
  if (keys.has(word.contentType)) return true;
  if (word.subcategoryId && keys.has(word.subcategoryId)) return true;
  return false;
}

export function getWalaKalimaOptionKeys(option: {
  id?: string | null;
  subcategoryId?: string | null;
  aliases?: string[];
}): string[] {
  return Array.from(
    new Set(
      [option.id, option.subcategoryId, ...(option.aliases || [])]
        .map((v) => String(v || '').trim())
        .filter(Boolean)
    )
  );
}

export function isWalaKalimaOptionEnabled(
  settings: Pick<WalaKalimaSettings, 'enabled' | 'enabledContentTypes' | 'disabledContentTypes'>,
  option: {
    id?: string | null;
    subcategoryId?: string | null;
    aliases?: string[];
  }
): boolean {
  if (!settings.enabled) return false;
  const keys = getWalaKalimaOptionKeys(option);
  const disabledSet = new Set(
    Array.isArray(settings.disabledContentTypes) ? settings.disabledContentTypes : []
  );
  if (keys.some((k) => disabledSet.has(k))) {
    return false;
  }

  const enabledSet = new Set(
    Array.isArray(settings.enabledContentTypes) ? settings.enabledContentTypes : []
  );
  if (keys.some((k) => enabledSet.has(k))) {
    return true;
  }

  const primaryId = String(option.id || '').trim();
  if (primaryId && BUILT_IN_WALA_KALIMA_CONTENT_TYPE_IDS.has(primaryId)) {
    return false;
  }

  // Newly added custom subcategories under "ولا كلمة" are enabled unless explicitly disabled.
  return true;
}

export function resolveWalaKalimaContentType(params: {
  subcategoryId?: string | null;
  subcategoryName?: string | null;
  contentType?: string | null;
  subcategories?: WalaKalimaSubcategoryLike[] | null;
}): WalaKalimaDynamicOption {
  const subId = (params.subcategoryId || '').trim();
  const subName = (params.subcategoryName || '').trim();
  const rawCt = (params.contentType || '').trim();

  if (params.subcategories && params.subcategories.length > 0) {
    const dynamicOptions = buildWalaKalimaContentOptions(params.subcategories, {
      includeInactive: true,
    });
    const matchedDynamic =
      (subId &&
        dynamicOptions.find(
          (opt) => opt.subcategoryId === subId || opt.id === subId || opt.aliases.includes(subId)
        )) ||
      (rawCt &&
        dynamicOptions.find(
          (opt) => opt.id === rawCt || opt.subcategoryId === rawCt || opt.aliases.includes(rawCt)
        )) ||
      (subName &&
        dynamicOptions.find(
          (opt) =>
            opt.label === subName ||
            opt.subcategoryName === subName ||
            normalizeWalaKalimaArabicName(opt.label) === normalizeWalaKalimaArabicName(subName)
        ));
    if (matchedDynamic) {
      return matchedDynamic;
    }
  }

  const builtIn = findBuiltInMetaBySubcategory({
    subcategoryId: subId,
    subcategoryName: subName,
    contentType: rawCt,
  });
  if (builtIn) {
    const displayLabel = subName || builtIn.label;
    return {
      ...builtIn,
      label: displayLabel,
      subcategoryId: subId || builtIn.subcategoryId,
      subcategoryName: displayLabel,
      aliases: Array.from(new Set([builtIn.id, builtIn.subcategoryId, subId].filter(Boolean))),
      isBuiltInMapped: true,
      isCustomSubcategory: Boolean(subId && subId !== builtIn.subcategoryId),
    };
  }

  if (subId || subName || rawCt) {
    const fallbackId = rawCt || subId || `custom_${normalizeWalaKalimaArabicName(subName).replace(/\s+/g, '_')}`;
    const fallbackLabel = subName || rawCt || subId || 'ولا كلمة';
    return {
      id: fallbackId,
      label: fallbackLabel,
      subcategoryId: subId || fallbackId,
      subcategoryName: fallbackLabel,
      description: `تحدي التمثيل الصامت لفئة «${fallbackLabel}» عبر رمز QR دون كلام.`,
      aliases: Array.from(new Set([fallbackId, subId].filter(Boolean))),
      isBuiltInMapped: false,
      isCustomSubcategory: true,
    };
  }

  const first = WALA_KALIMA_CONTENT_TYPES[0];
  return {
    ...first,
    aliases: [first.id, first.subcategoryId],
    isBuiltInMapped: true,
    isCustomSubcategory: false,
  };
}
