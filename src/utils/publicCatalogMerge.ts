import {
  DEFAULT_SUBCATEGORIES,
  MAIN_CATEGORIES,
} from '../data/categoriesAndSeed.ts';
import type {
  ApprovalStatus,
  ContactSettings,
  DifficultyLevel,
  MainCategoryIconName,
  MainCategoryMeta,
  PointValue,
  QuestionDedupSettings,
  SubcategoryItem,
  TriviaQuestion,
  VisualEffectsSettings,
} from '../types/game.ts';
import {
  inferQuestionMediaType,
  normalizeAudioMaxPlays,
} from './questionMedia.ts';

export const DELETED_BUILTIN_MANIFEST_DOC_ID = 'deleted_builtin_manifest_v1';

export const REMOVED_MAIN_CATEGORY_IDS = new Set(['main-movies-series']);
export const REMOVED_MAIN_CATEGORY_NAMES = new Set(['مسلسلات وأفلام']);
export const REMOVED_SUBCATEGORY_IDS = new Set([
  'sub-movies-series-general',
  'sub-arabic-drama',
  'sub-cinema-characters',
]);
export const REMOVED_SUBCATEGORY_NAMES = new Set([
  'أفلام ومسلسلات عالمية',
  'مسلسلات وأفلام عربية',
  'خمن الشخصية أو الفيلم',
]);

export const DEFAULT_CONTACT_SETTINGS_VALUE: ContactSettings = {
  id: 'contact',
  heading: 'حنا هنا لمساعدتك!',
  message:
    'يسعدنا في «نِزال» استقبال استفساراتكم وملاحظاتكم واقتراحاتكم في أي وقت. تواصلوا معنا مباشرة عبر القنوات التالية:',
  whatsappUrl: '',
  whatsappDisplay: '',
  emailAddress: '',
  twitterUrl: '',
  instagramUrl: '',
  tiktokUrl: '',
  snapchatUrl: '',
};

export const DEFAULT_VISUAL_EFFECTS_VALUE: VisualEffectsSettings = {
  id: 'visual_effects',
  motionEffectsEnabled: true,
  correctAnswerEffect: true,
  wrongAnswerEffect: true,
  winnerCelebrationEffect: true,
};

export const DEFAULT_QUESTION_DEDUP_VALUE: QuestionDedupSettings = {
  id: 'question_dedup',
  allowRepeatAfterExhaustion: true,
  trackSpectators: false,
};

const LEGACY_SUBCATEGORY_NAME_UPGRADES: Record<string, string> = {
  'ترفيه وأنمي': 'أنمي عام',
  'ون بيس (One Piece)': 'ون بيس',
};

export function isDeletedBuiltinManifestDoc(
  id: string,
  data?: Record<string, unknown> | null
): boolean {
  return id === DELETED_BUILTIN_MANIFEST_DOC_ID || data?.status === 'manifest';
}

export function normalizeOptionalCatalogTimestamp(
  val: unknown
): string | undefined {
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? val : undefined;
  }
  if (
    val &&
    typeof val === 'object' &&
    typeof (val as { toDate?: () => Date }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return undefined;
}

export function normalizeCatalogTimestamp(val: unknown): string {
  return normalizeOptionalCatalogTimestamp(val) || new Date().toISOString();
}

export function resolveMainCategoryIdByName(
  mainName: string,
  mainCategories: MainCategoryMeta[] = MAIN_CATEGORIES
): string {
  const trimmed = mainName.trim();
  const match = mainCategories.find((m) => m.name.trim() === trimmed);
  if (match) return match.id;
  if (trimmed === 'رياضة' || trimmed === 'رياضات') return 'main-sports';
  const defMatch = MAIN_CATEGORIES.find((m) => m.name.trim() === trimmed);
  return defMatch ? defMatch.id : 'main-general';
}

export function requiresMcqOptionsToMakeSense(
  questionText: string,
  correctAnswer: string,
  questionType?: string
): boolean {
  const qText = (questionText || '').trim();
  if (questionType === 'top10') {
    return qText.length < 3;
  }
  const cAns = (correctAnswer || '').trim();
  if (!cAns || qText.length < 3) return true;
  return /(أي مما يلي|أيٌّ مما يلي|أي من التالي|من بين الخيارات|اختر من الخيارات|من الخيارات التالية|أي من الخيارات|أيّ من التالي)/.test(
    qText
  );
}

export function mapRawDocToQuestion(
  id: string,
  data: Record<string, unknown>,
  options?: { sanitizeAuthor?: boolean }
): TriviaQuestion {
  const questionText = String(data.questionText || '');
  const correctAnswer = String(data.correctAnswer || '');
  const rawStatus = (data.status || 'approved') as ApprovalStatus;
  const needsReview = requiresMcqOptionsToMakeSense(
    questionText,
    correctAnswer,
    typeof data.questionType === 'string' ? data.questionType : undefined
  );
  const effectiveStatus: ApprovalStatus =
    rawStatus === 'approved' && needsReview ? 'pending' : rawStatus;

  const rawImageUrl =
    typeof data.imageUrl === 'string' ? data.imageUrl.trim() : '';
  const safeImageUrl =
    rawImageUrl.startsWith('http://') ||
    rawImageUrl.startsWith('https://') ||
    (rawImageUrl.startsWith('/assets/') && !rawImageUrl.includes('..'))
      ? rawImageUrl
      : '';
  const safeStoragePath =
    typeof data.imageStoragePath === 'string'
      ? data.imageStoragePath.trim()
      : '';
  const rawAnswerImageUrl =
    typeof data.answerImageUrl === 'string' ? data.answerImageUrl.trim() : '';
  const safeAnswerImageUrl =
    rawAnswerImageUrl.startsWith('http://') ||
    rawAnswerImageUrl.startsWith('https://') ||
    (rawAnswerImageUrl.startsWith('/assets/') && !rawAnswerImageUrl.includes('..'))
      ? rawAnswerImageUrl
      : '';
  const safeAnswerStoragePath =
    typeof data.answerImageStoragePath === 'string'
      ? data.answerImageStoragePath.trim()
      : '';

  const rawAudioUrl =
    typeof data.audioUrl === 'string' ? data.audioUrl.trim() : '';
  const safeAudioUrl =
    rawAudioUrl.startsWith('http://') || rawAudioUrl.startsWith('https://')
      ? rawAudioUrl
      : '';
  const safeAudioStoragePath =
    typeof data.audioStoragePath === 'string'
      ? data.audioStoragePath.trim()
      : '';
  const safeAudioMaxPlays = normalizeAudioMaxPlays(data.audioMaxPlays);
  const resolvedMediaType = inferQuestionMediaType({
    mediaType: data.mediaType,
    audioUrl: safeAudioUrl,
    imageUrl: safeImageUrl,
  });

  const rawAuthorId = String(data.authorId || '');
  const safeAuthorId = options?.sanitizeAuthor
    ? rawAuthorId === 'system'
      ? 'system'
      : ''
    : rawAuthorId;

  const rawAcceptedAnswers = Array.isArray(data.acceptedAnswers)
    ? data.acceptedAnswers
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .map((v) => v.trim())
    : undefined;

  const parsedTop10Entries = Array.isArray(data.top10Entries)
    ? data.top10Entries
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === 'object'
        )
        .map((item) => ({
          rank: Number(item.rank),
          answer: String(item.answer || '').trim(),
          ...(Array.isArray(item.acceptedAnswers)
            ? {
                acceptedAnswers: item.acceptedAnswers
                  .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
                  .map((a) => a.trim()),
              }
            : {}),
        }))
        .filter((item) => Number.isInteger(item.rank) && item.rank >= 1 && item.rank <= 10 && item.answer.length > 0)
        .sort((a, b) => a.rank - b.rank)
    : undefined;

  const isTop10Type =
    data.questionType === 'top10' &&
    Boolean(parsedTop10Entries && parsedTop10Entries.length === 10);

  const parsedTop10Tiebreakers =
    isTop10Type && Array.isArray(data.top10Tiebreakers)
      ? data.top10Tiebreakers
          .filter(
            (item): item is Record<string, unknown> =>
              Boolean(item) && typeof item === 'object'
          )
          .map((item, idx) => ({
            id: String(item.id || `tb-${idx + 1}`).trim(),
            prompt: String(item.prompt || '').trim(),
            correctAnswer: String(item.correctAnswer || '').trim(),
            ...(Array.isArray(item.acceptedAnswers)
              ? {
                  acceptedAnswers: item.acceptedAnswers
                    .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
                    .map((a) => a.trim()),
                }
              : {}),
          }))
          .filter((item) => item.prompt.length > 0 && item.correctAnswer.length > 0)
      : undefined;

  return {
    id: typeof data.id === 'string' && data.id ? data.id : id,
    subcategoryId:
      typeof data.subcategoryId === 'string' ? data.subcategoryId : undefined,
    category: String(data.category || ''),
    questionText,
    questionType: isTop10Type ? 'top10' : 'direct',
    mediaType: resolvedMediaType,
    difficulty: data.difficulty as DifficultyLevel,
    points: Number(data.points || 100) as PointValue,
    options: [],
    correctAnswer,
    ...(rawAcceptedAnswers && rawAcceptedAnswers.length > 0
      ? { acceptedAnswers: rawAcceptedAnswers }
      : {}),
    ...(isTop10Type && parsedTop10Entries
      ? {
          top10Entries: parsedTop10Entries,
          ...(typeof data.top10Criteria === 'string' && data.top10Criteria.trim()
            ? { top10Criteria: data.top10Criteria.trim() }
            : {}),
          ...(typeof data.top10RelevantDate === 'string' && data.top10RelevantDate.trim()
            ? { top10RelevantDate: data.top10RelevantDate.trim() }
            : {}),
          ...(parsedTop10Tiebreakers && parsedTop10Tiebreakers.length > 0
            ? { top10Tiebreakers: parsedTop10Tiebreakers }
            : {}),
        }
      : {}),
    explanation: String(data.explanation || ''),
    source: String(data.source || ''),
    status: effectiveStatus,
    imageUrl: safeImageUrl || undefined,
    imageStoragePath: safeStoragePath || undefined,
    answerImageUrl: safeAnswerImageUrl || undefined,
    answerImageStoragePath: safeAnswerStoragePath || undefined,
    audioUrl: safeAudioUrl || undefined,
    audioStoragePath: safeAudioStoragePath || undefined,
    audioMaxPlays: safeAudioMaxPlays,
    authorId: safeAuthorId,
    createdAt: normalizeCatalogTimestamp(data.createdAt),
    reviewedAt: normalizeCatalogTimestamp(data.reviewedAt),
  };
}

export function mapRawDocToSubcategory(
  id: string,
  data: Record<string, unknown>,
  options?: { sanitizeAuthor?: boolean }
): SubcategoryItem {
  const mainCatName = String(data.mainCategory || 'عام');
  const mainCatId =
    typeof data.mainCategoryId === 'string' && data.mainCategoryId.trim()
      ? data.mainCategoryId.trim()
      : resolveMainCategoryIdByName(mainCatName);

  const rawAuthorId = String(data.authorId || '');
  return {
    id: typeof data.id === 'string' && data.id ? data.id : id,
    name: String(data.name || ''),
    mainCategoryId: mainCatId,
    mainCategory: mainCatName,
    description: String(data.description || ''),
    sortOrder: Number(data.sortOrder ?? 1),
    isActive: data.isActive !== false,
    isComingSoon: data.isComingSoon === true,
    isDeleted: data.isDeleted === true,
    imageUrl: typeof data.imageUrl === 'string' ? data.imageUrl : '',
    authorId: options?.sanitizeAuthor ? '' : rawAuthorId,
    createdAt: normalizeOptionalCatalogTimestamp(data.createdAt),
    updatedAt: normalizeOptionalCatalogTimestamp(data.updatedAt),
  };
}

export function mergeMainCategoriesFromDocs(
  docs: Array<{ id: string; data: Record<string, unknown> }>,
  options?: { sanitizeAuthor?: boolean }
): MainCategoryMeta[] {
  const byId = new Map<string, MainCategoryMeta>();

  for (const def of MAIN_CATEGORIES) {
    if (
      REMOVED_MAIN_CATEGORY_IDS.has(def.id) ||
      REMOVED_MAIN_CATEGORY_NAMES.has(def.name)
    ) {
      continue;
    }
    byId.set(def.id, { ...def, isDeleted: false });
  }

  const canonicalLoadedIds = new Set<string>();
  const firestoreDocIds = new Set(docs.map((d) => d.id));
  const deletedMainIds = new Set<string>(REMOVED_MAIN_CATEGORY_IDS);

  for (const d of docs) {
    const data = d.data || {};
    const docId = d.id;
    const docName = typeof data.name === 'string' ? data.name.trim() : '';

    if (
      REMOVED_MAIN_CATEGORY_IDS.has(docId) ||
      REMOVED_MAIN_CATEGORY_NAMES.has(docName)
    ) {
      deletedMainIds.add(docId);
      byId.delete(docId);
      continue;
    }

    if (data.isDeleted === true) {
      deletedMainIds.add(docId);
      byId.delete(docId);
      continue;
    }

    const existingDef =
      byId.get(docId) ||
      Array.from(byId.values()).find(
        (m) => m.name === docName && !deletedMainIds.has(m.id)
      );

    const targetId = existingDef ? existingDef.id : docId;
    if (docId === targetId) {
      canonicalLoadedIds.add(targetId);
    } else if (
      canonicalLoadedIds.has(targetId) ||
      firestoreDocIds.has(targetId)
    ) {
      continue;
    }

    const resolvedName =
      docName || (existingDef ? existingDef.name : 'فئة رئيسية');
    const resolvedDescription =
      typeof data.description === 'string' && data.description.trim()
        ? data.description.trim()
        : existingDef?.description || '';
    const resolvedTagline =
      typeof data.tagline === 'string' && data.tagline.trim()
        ? data.tagline.trim()
        : resolvedDescription || existingDef?.tagline || '';
    const resolvedImageUrl =
      typeof data.imageUrl === 'string'
        ? data.imageUrl
        : existingDef?.imageUrl || '';
    const resolvedSortOrder =
      typeof data.sortOrder === 'number' && Number.isFinite(data.sortOrder)
        ? data.sortOrder
        : existingDef?.sortOrder ?? byId.size + 1;
    const resolvedIsActive =
      typeof data.isActive === 'boolean'
        ? data.isActive
        : existingDef?.isActive ?? true;
    const resolvedIsComingSoon =
      typeof data.isComingSoon === 'boolean'
        ? data.isComingSoon
        : Boolean(existingDef?.isComingSoon);

    const validIcons: MainCategoryIconName[] = [
      'compass',
      'football',
      'trophy',
      'moon',
      'globe',
      'sparkles',
      'gamepad',
    ];
    const rawIcon = String(data.iconName || existingDef?.iconName || 'compass');
    const resolvedIcon: MainCategoryIconName = validIcons.includes(
      rawIcon as MainCategoryIconName
    )
      ? (rawIcon as MainCategoryIconName)
      : 'compass';

    byId.set(targetId, {
      id: targetId,
      name: resolvedName,
      description: resolvedDescription,
      tagline: resolvedTagline,
      imageUrl: resolvedImageUrl,
      sortOrder: resolvedSortOrder,
      isActive: resolvedIsActive,
      isComingSoon: resolvedIsComingSoon,
      isDeleted: false,
      accentColor:
        typeof data.accentColor === 'string' && data.accentColor.trim()
          ? data.accentColor.trim()
          : existingDef?.accentColor || '#14543D',
      bgTint:
        typeof data.bgTint === 'string' && data.bgTint.trim()
          ? data.bgTint.trim()
          : existingDef?.bgTint || '#EAF2EE',
      borderTint:
        typeof data.borderTint === 'string' && data.borderTint.trim()
          ? data.borderTint.trim()
          : existingDef?.borderTint || '#C5DDD1',
      iconName: resolvedIcon,
      updatedBy: options?.sanitizeAuthor ? '' : String(data.updatedBy || ''),
      updatedAt: normalizeOptionalCatalogTimestamp(data.updatedAt),
    });
  }

  return Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder);
}

export function mergeSubcategoriesPure(
  firestoreSubs: SubcategoryItem[],
  mainCategories: MainCategoryMeta[] = MAIN_CATEGORIES
): SubcategoryItem[] {
  const byId = new Map<string, SubcategoryItem>();
  const explicitlyDeletedIds = new Set<string>(REMOVED_SUBCATEGORY_IDS);
  const mainById = new Map<string, MainCategoryMeta>();
  const mainByName = new Map<string, MainCategoryMeta>();

  mainCategories.forEach((m) => {
    mainById.set(m.id, m);
    mainByName.set(m.name.trim(), m);
    if (m.id === 'main-sports') {
      mainByName.set('رياضة', m);
      mainByName.set('رياضات', m);
    }
  });

  if (firestoreSubs.length === 0) {
    for (const def of DEFAULT_SUBCATEGORIES) {
      if (
        REMOVED_SUBCATEGORY_IDS.has(def.id) ||
        REMOVED_SUBCATEGORY_NAMES.has(def.name) ||
        REMOVED_MAIN_CATEGORY_IDS.has(def.mainCategoryId) ||
        REMOVED_MAIN_CATEGORY_NAMES.has(def.mainCategory)
      ) {
        continue;
      }
      const parentMain =
        mainById.get(def.mainCategoryId) || mainByName.get(def.mainCategory.trim());
      byId.set(def.id, {
        ...def,
        mainCategoryId: parentMain ? parentMain.id : def.mainCategoryId,
        mainCategory: parentMain ? parentMain.name : def.mainCategory,
        imageUrl: def.imageUrl || '',
        isDeleted: false,
      });
    }
    return Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder);
  }

  for (const sub of firestoreSubs) {
    if (sub.id === 'sub-naruto-aot' && sub.name === 'ناروتو وهجوم العمالقة') {
      explicitlyDeletedIds.add(sub.id);
      continue;
    }
    if (
      REMOVED_SUBCATEGORY_IDS.has(sub.id) ||
      REMOVED_SUBCATEGORY_NAMES.has(sub.name) ||
      REMOVED_MAIN_CATEGORY_IDS.has(sub.mainCategoryId) ||
      REMOVED_MAIN_CATEGORY_NAMES.has(sub.mainCategory)
    ) {
      explicitlyDeletedIds.add(sub.id);
      byId.delete(sub.id);
      continue;
    }
    if (sub.isDeleted) {
      explicitlyDeletedIds.add(sub.id);
      byId.delete(sub.id);
      continue;
    }

    const upgradedName = LEGACY_SUBCATEGORY_NAME_UPGRADES[sub.name] || sub.name;
    const resolvedMainId =
      sub.mainCategoryId ||
      resolveMainCategoryIdByName(sub.mainCategory, mainCategories);
    const parentMain =
      mainById.get(resolvedMainId) || mainByName.get(sub.mainCategory.trim());

    byId.set(sub.id, {
      ...sub,
      name: upgradedName,
      mainCategoryId: parentMain ? parentMain.id : resolvedMainId,
      mainCategory: parentMain ? parentMain.name : sub.mainCategory,
      imageUrl: sub.imageUrl || '',
      sortOrder: Number.isFinite(sub.sortOrder) ? sub.sortOrder : 1,
      isDeleted: false,
    });
  }

  const walaMain =
    mainByName.get('ولا كلمة') ||
    mainById.get('main-wala-kalima') ||
    mainById.get('main-1793867682734-xevr');
  for (const def of DEFAULT_SUBCATEGORIES) {
    if (!def.id.startsWith('sub-wk-')) continue;
    if (explicitlyDeletedIds.has(def.id)) continue;
    if (!byId.has(def.id)) {
      byId.set(def.id, {
        ...def,
        mainCategoryId: walaMain ? walaMain.id : def.mainCategoryId,
        mainCategory: walaMain ? walaMain.name : def.mainCategory,
        imageUrl: def.imageUrl || '',
        isDeleted: false,
      });
    }
  }

  return Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder);
}

export function normalizeContactSettingsDoc(
  data?: Record<string, unknown> | null,
  options?: { sanitizeAuthor?: boolean }
): ContactSettings {
  if (!data) return DEFAULT_CONTACT_SETTINGS_VALUE;
  return {
    id: 'contact',
    heading: String(data.heading || DEFAULT_CONTACT_SETTINGS_VALUE.heading),
    message: String(data.message ?? DEFAULT_CONTACT_SETTINGS_VALUE.message),
    whatsappUrl: String(data.whatsappUrl || ''),
    whatsappDisplay: String(data.whatsappDisplay || ''),
    emailAddress: String(data.emailAddress || ''),
    twitterUrl: String(data.twitterUrl || ''),
    instagramUrl: String(data.instagramUrl || ''),
    tiktokUrl: String(data.tiktokUrl || ''),
    snapchatUrl: String(data.snapchatUrl || ''),
    updatedBy: options?.sanitizeAuthor ? '' : String(data.updatedBy || ''),
    updatedAt: normalizeCatalogTimestamp(data.updatedAt),
  };
}

export function normalizeVisualEffectsDoc(
  data?: Record<string, unknown> | null,
  options?: { sanitizeAuthor?: boolean }
): VisualEffectsSettings {
  if (!data) return DEFAULT_VISUAL_EFFECTS_VALUE;
  return {
    id: 'visual_effects',
    motionEffectsEnabled:
      typeof data.motionEffectsEnabled === 'boolean'
        ? data.motionEffectsEnabled
        : true,
    correctAnswerEffect:
      typeof data.correctAnswerEffect === 'boolean'
        ? data.correctAnswerEffect
        : true,
    wrongAnswerEffect:
      typeof data.wrongAnswerEffect === 'boolean'
        ? data.wrongAnswerEffect
        : true,
    winnerCelebrationEffect:
      typeof data.winnerCelebrationEffect === 'boolean'
        ? data.winnerCelebrationEffect
        : true,
    updatedBy: options?.sanitizeAuthor
      ? undefined
      : typeof data.updatedBy === 'string'
      ? data.updatedBy
      : undefined,
    updatedAt:
      typeof data.updatedAt === 'string' ? data.updatedAt : undefined,
  };
}

export function normalizeQuestionDedupDoc(
  data?: Record<string, unknown> | null,
  options?: { sanitizeAuthor?: boolean }
): QuestionDedupSettings {
  if (!data) return DEFAULT_QUESTION_DEDUP_VALUE;
  return {
    id: 'question_dedup',
    allowRepeatAfterExhaustion:
      typeof data.allowRepeatAfterExhaustion === 'boolean'
        ? data.allowRepeatAfterExhaustion
        : true,
    trackSpectators: Boolean(data.trackSpectators),
    updatedBy: options?.sanitizeAuthor ? '' : String(data.updatedBy || ''),
    updatedAt: normalizeCatalogTimestamp(data.updatedAt),
  };
}
