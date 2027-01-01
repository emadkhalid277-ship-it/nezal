import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  verifyFirebaseIdToken,
  type VerifiedFirebaseUser,
} from './cloudinarySignCore.ts';
import {
  clearServerQuotaCooldown,
  firestoreBatchGetDocs,
  firestoreCreateDoc,
  firestoreDeleteDoc,
  firestoreGetDoc,
  firestoreListCollectionDocs,
  firestoreRunStructuredQuery,
  firestoreSetDoc,
  FirestoreHttpError,
  runRoomCasTransaction,
} from './firestoreRestClient.ts';
import {
  getPublicCatalogEpoch,
  peekWarmPublicCategoryMeta,
  peekWarmPublicQuestionById,
} from './publicCatalogService.ts';
import { normalizeAnswerText, verifySubmittedAnswer } from '../src/utils/answerVerification.ts';
import { evaluateMatchOutcome } from '../src/utils/matchOutcome.ts';
import { normalizeQuestionTimerDuration } from '../src/utils/timerDuration.ts';
import {
  applyTop10Guess,
  createInitialTop10State,
  endTop10RoundEarly,
  isTop10Question,
  passTop10TurnOnTimeout,
} from '../src/utils/top10Logic.ts';
import {
  getMatchReactionById,
  MAX_ROOM_REACTIONS,
  REACTION_DUPLICATE_COOLDOWN_MS,
  REACTION_MAX_PER_WINDOW,
  REACTION_MIN_COOLDOWN_MS,
  REACTION_WINDOW_MS,
} from '../src/utils/matchReactions.ts';
import { validatePlayerDisplayName } from '../src/utils/playerDisplayName.ts';
import {
  DEFAULT_SUBCATEGORIES,
  INITIAL_SEED_QUESTIONS,
  MAIN_CATEGORIES,
} from '../src/data/categoriesAndSeed.ts';
import { DEFAULT_SIX_LIFELINES, NEW_TACTICAL_LIFELINES } from '../src/types/lifelines.ts';
import { ASSISTANT_SEED_HINTS } from '../src/data/seedHints.ts';
import {
  buildBasicStructureHint,
  buildSmartSimpleHint,
} from '../src/utils/hintGenerator.ts';
import type {
  ActiveQuestionState,
  MatchReactionSenderRole,
  OnlineGameRoom,
  PublicRoomListing,
  RoomEventEntry,
  RoomPlayer,
  RoomReactionEntry,
  RoomSpectator,
  RoomStatus,
  RoomTeam,
  RoomVisibility,
  TurnRole,
} from '../src/types/multiplayer.ts';
import type {
  PointValue,
  QuestionType,
  SubcategoryItem,
  Top10Entry,
  Top10TiebreakerPrompt,
  TriviaQuestion,
} from '../src/types/game.ts';

const ROOMS_COLLECTION = 'gameRooms';
const PUBLIC_ROOMS_COLLECTION = 'publicRooms';
const ROOM_DOC_PREFIX = 'room_';
const VALID_POINTS = new Set<number>([100, 200, 300, 400, 500]);
const MAX_EVENT_LOG_ITEMS = 80;
const PUBLIC_ROOMS_CACHE_TTL_MS = 30_000;
const PUBLIC_ROOM_MAX_AGE_MS = 2 * 60 * 60 * 1000;
const PUBLIC_ROOM_TTL_MS = 4 * 60 * 60 * 1000;
const PUBLIC_ROOM_CREATE_WINDOW_MS = 5 * 60 * 1000;
const MAX_PUBLIC_ROOMS_PER_WINDOW = 3;
const PUBLIC_JOIN_WINDOW_MS = 60 * 1000;
const MAX_PUBLIC_JOIN_ATTEMPTS_PER_WINDOW = 10;

const SECRET_ANSWER_TTL_MS = 2 * 60 * 60 * 1000;

interface CachedQuestionAnswer {
  questionId: string;
  tileKey: string;
  questionType?: QuestionType;
  correctAnswer: string;
  acceptedAnswers?: string[];
  explanation: string;
  answerImageUrl?: string;
  source?: string;
  points: number;
  top10Entries?: Top10Entry[];
  top10Criteria?: string;
  top10RelevantDate?: string;
  top10Tiebreakers?: Top10TiebreakerPrompt[];
  expiresAt?: number;
}

interface AuthoritativeQuestionRecord {
  id: string;
  subcategoryId?: string;
  category: string;
  questionText: string;
  questionType?: QuestionType;
  points: number;
  difficulty: string;
  correctAnswer: string;
  acceptedAnswers?: string[];
  explanation: string;
  source?: string;
  mediaType?: 'text' | 'image' | 'audio';
  imageUrl?: string;
  answerImageUrl?: string;
  audioUrl?: string;
  audioMaxPlays?: number | null;
  top10Entries?: Top10Entry[];
  top10Criteria?: string;
  top10RelevantDate?: string;
  top10Tiebreakers?: Top10TiebreakerPrompt[];
  status?: string;
}

// Per-room in-memory mutex to serialize mutations within this server instance
const roomLocks = new Map<string, Promise<void>>();
// Short-lived secret answer cache so correctAnswer never sits in Firestore before submission
const secretAnswerCache = new Map<string, CachedQuestionAnswer>();

function pruneSecretAnswerCache(now = Date.now()): void {
  for (const [k, v] of secretAnswerCache.entries()) {
    if (v.expiresAt && v.expiresAt <= now) {
      secretAnswerCache.delete(k);
    }
  }
}

function clearRoomSecretAnswers(roomCode: string): void {
  const prefix = `${roomCode}__`;
  for (const key of secretAnswerCache.keys()) {
    if (key.startsWith(prefix)) {
      secretAnswerCache.delete(key);
    }
  }
}

const METADATA_CACHE_TTL_MS = 60 * 60 * 1000;
const PRESENCE_WRITE_MIN_INTERVAL_MS = 65_000;
const HOST_STALE_THRESHOLD_MS = 150_000;

interface TtlCacheEntry<T> {
  value: T;
  expiresAt: number;
}

const firestoreQuestionCache = new Map<string, TtlCacheEntry<AuthoritativeQuestionRecord | null>>();
const inFlightQuestionRequests = new Map<string, Promise<AuthoritativeQuestionRecord | null>>();
const firestoreSubcategoryCache = new Map<string, TtlCacheEntry<SubcategoryItem | null>>();
const firestoreMainCategoryCache = new Map<
  string,
  TtlCacheEntry<{ isComingSoon?: boolean; isActive?: boolean; isDeleted?: boolean } | null>
>();
let observedCatalogEpoch = getPublicCatalogEpoch();

function syncMetadataCachesWithCatalogEpoch(): void {
  const currentEpoch = getPublicCatalogEpoch();
  if (currentEpoch !== observedCatalogEpoch) {
    observedCatalogEpoch = currentEpoch;
    firestoreQuestionCache.clear();
    inFlightQuestionRequests.clear();
    firestoreSubcategoryCache.clear();
    firestoreMainCategoryCache.clear();
  }
}

const reactionRateLimiter = new Map<
  string,
  { timestamps: number[]; lastReactionId?: string; lastSentAt?: number }
>();
const publicRoomCreateRateLimiter = new Map<string, number[]>();
const publicJoinRateLimiter = new Map<string, number[]>();
let publicRoomsCache: { items: PublicRoomListing[]; expiresAt: number } | null = null;
const publicRoomListingFingerprints = new Map<string, string>();

export function clearOnlineDuelCachesForTest(): void {
  firestoreQuestionCache.clear();
  inFlightQuestionRequests.clear();
  firestoreSubcategoryCache.clear();
  firestoreMainCategoryCache.clear();
  secretAnswerCache.clear();
  reactionRateLimiter.clear();
  publicRoomCreateRateLimiter.clear();
  publicJoinRateLimiter.clear();
  publicRoomsCache = null;
  publicRoomListingFingerprints.clear();
  observedCatalogEpoch = getPublicCatalogEpoch();
}

let builtinSubcategoriesCache: Map<string, SubcategoryItem> | null = null;
let builtinQuestionMapCache: {
  questionsById: Map<string, AuthoritativeQuestionRecord>;
  subcategoriesById: Map<string, SubcategoryItem>;
} | null = null;

async function loadBuiltinSubcategories(): Promise<Map<string, SubcategoryItem>> {
  if (!builtinSubcategoriesCache) {
    const subcategoriesById = new Map<string, SubcategoryItem>();
    for (const sub of DEFAULT_SUBCATEGORIES || []) {
      subcategoriesById.set(sub.id, sub);
      subcategoriesById.set(sanitizeDocId(sub.id), sub);
    }
    builtinSubcategoriesCache = subcategoriesById;
  }
  return builtinSubcategoriesCache;
}

function sanitizeDocId(rawId: string): string {
  const cleaned = String(rawId || '')
    .replace(/[^a-zA-Z0-9_-]/g, '-')
    .slice(0, 128);
  return cleaned || `item-${Date.now()}`;
}

function normalizeTextForCompare(val: string): string {
  return String(val || '')
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');
}

const ONLINE_CATEGORY_ALIAS_PAIRS: [string, string][] = [
  ['أنمي عام', 'ترفيه وأنمي'],
  ['ون بيس', 'ون بيس (One Piece)'],
  ['الطب والعلوم', 'علوم'],
  ['تطبيقات', 'تقنية'],
  ['كرة القدم', 'رياضة وكرة قدم'],
  ['جغرافيا', 'جغرافيا وتاريخ'],
  ['العاب عامة', 'ألعاب الفيديو والبلايستيشن'],
  ['القران الكريم', 'القرآن الكريم وعلومه'],
  ['السيرة النبوية', 'السيرة النبوية وقصص الأنبياء'],
  ['الصحابة', 'الصحابة والتاريخ الإسلامي'],
  ['دول وعواصم', 'عواصم ودول العالم'],
  ['اعلام', 'أعلام ومعالم الدول'],
  ['كرة القدم السعودية', 'الدوري السعودي والمنتخب'],
  ['فورملا ون', 'الفورمولا 1 والسباقات'],
  ['فيفا', 'فيفا والألعاب التنافسية'],
  ['كرة السلة', 'الرياضات الأولمبية والعالمية'],
];

const ONLINE_ALIAS_PARTNERS = new Map<string, string[]>();
for (const [a, b] of ONLINE_CATEGORY_ALIAS_PAIRS) {
  const aNorm = normalizeTextForCompare(a);
  const bNorm = normalizeTextForCompare(b);
  ONLINE_ALIAS_PARTNERS.set(aNorm, [...(ONLINE_ALIAS_PARTNERS.get(aNorm) || []), bNorm]);
  ONLINE_ALIAS_PARTNERS.set(bNorm, [...(ONLINE_ALIAS_PARTNERS.get(bNorm) || []), aNorm]);
}

function areSubcategoryNamesCompatible(a: string, b: string): boolean {
  const aNorm = normalizeTextForCompare(a);
  const bNorm = normalizeTextForCompare(b);
  if (!aNorm || !bNorm) return false;
  if (aNorm === bNorm) return true;
  const partners = ONLINE_ALIAS_PARTNERS.get(aNorm);
  return Boolean(partners && partners.includes(bNorm));
}

function withRoomLock<T>(roomCode: string, task: () => Promise<T>): Promise<T> {
  const cleanCode = roomCode.trim().toUpperCase();
  const prev = roomLocks.get(cleanCode) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = prev.then(() => current);
  roomLocks.set(cleanCode, chained);

  return prev.then(task).finally(() => {
    release();
    if (roomLocks.get(cleanCode) === chained) {
      roomLocks.delete(cleanCode);
    }
  });
}

async function loadBuiltinCatalog(): Promise<{
  questionsById: Map<string, AuthoritativeQuestionRecord>;
  subcategoriesById: Map<string, SubcategoryItem>;
}> {
  if (!builtinQuestionMapCache) {
    const questionsById = new Map<string, AuthoritativeQuestionRecord>();
    const [subcategoriesById, expandedMod] = await Promise.all([
      loadBuiltinSubcategories(),
      import('../src/data/questions/index.ts'),
    ]);

    const registerQuestion = (
      q: Partial<TriviaQuestion> & Pick<TriviaQuestion, 'id' | 'category' | 'questionText' | 'points' | 'correctAnswer'>
    ) => {
      const rec: AuthoritativeQuestionRecord = {
        id: q.id,
        subcategoryId: q.subcategoryId,
        category: q.category || 'عام',
        questionText: q.questionText,
        questionType: q.questionType,
        points: Number(q.points) || 100,
        difficulty: q.difficulty || 'سهل',
        correctAnswer: q.correctAnswer,
        acceptedAnswers: Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : undefined,
        explanation: q.explanation || '',
        source: q.source || '',
        mediaType: q.mediaType,
        imageUrl: q.imageUrl,
        answerImageUrl: q.answerImageUrl,
        audioUrl: q.audioUrl,
        audioMaxPlays: q.audioMaxPlays ?? null,
        top10Entries: Array.isArray(q.top10Entries) ? q.top10Entries : undefined,
        top10Criteria: q.top10Criteria,
        top10RelevantDate: q.top10RelevantDate,
        top10Tiebreakers: Array.isArray(q.top10Tiebreakers) ? q.top10Tiebreakers : undefined,
        status: q.status,
      };
      questionsById.set(q.id, rec);
      questionsById.set(sanitizeDocId(q.id), rec);
    };

    for (const q of INITIAL_SEED_QUESTIONS || []) {
      registerQuestion(q);
    }
    for (const q of expandedMod.ALL_EXPANDED_QUESTIONS || []) {
      registerQuestion(q);
    }

    builtinQuestionMapCache = { questionsById, subcategoriesById };
  }
  return builtinQuestionMapCache;
}

async function enrichAuthoritativeRecordWithBuiltinAcceptedAnswers(
  rec: AuthoritativeQuestionRecord
): Promise<AuthoritativeQuestionRecord> {
  const hasAccepted = Array.isArray(rec.acceptedAnswers) && rec.acceptedAnswers.length > 0;
  const hasTop10Entries = Array.isArray(rec.top10Entries) && rec.top10Entries.length === 10;
  if (hasAccepted && (rec.questionType !== 'top10' || hasTop10Entries)) {
    return rec;
  }
  const { questionsById } = await loadBuiltinCatalog();
  const builtin =
    questionsById.get(rec.id) || questionsById.get(sanitizeDocId(rec.id));
  if (!builtin) return rec;
  return {
    ...rec,
    acceptedAnswers:
      !hasAccepted &&
      Array.isArray(builtin.acceptedAnswers) &&
      builtin.acceptedAnswers.length > 0 &&
      normalizeAnswerText(rec.correctAnswer) === normalizeAnswerText(builtin.correctAnswer)
        ? builtin.acceptedAnswers
        : rec.acceptedAnswers,
    ...(rec.questionType === 'top10' && !hasTop10Entries && Array.isArray(builtin.top10Entries)
      ? {
          top10Entries: builtin.top10Entries,
          top10Criteria: rec.top10Criteria || builtin.top10Criteria,
          top10RelevantDate: rec.top10RelevantDate || builtin.top10RelevantDate,
          top10Tiebreakers: rec.top10Tiebreakers || builtin.top10Tiebreakers,
          source: rec.source || builtin.source,
        }
      : {}),
  };
}

async function resolveAuthoritativeQuestion(
  questionId: string,
  idToken?: string
): Promise<AuthoritativeQuestionRecord | null> {
  const rawId = String(questionId || '').trim();
  if (!rawId) return null;
  const cleanId = sanitizeDocId(rawId);

  syncMetadataCachesWithCatalogEpoch();
  const now = Date.now();
  const cachedFs = firestoreQuestionCache.get(cleanId);
  if (cachedFs && cachedFs.expiresAt > now) {
    if (cachedFs.value) {
      return cachedFs.value.status === 'rejected' ? null : cachedFs.value;
    }
    const { questionsById } = await loadBuiltinCatalog();
    return questionsById.get(rawId) || questionsById.get(cleanId) || null;
  }

  // Zero-read fast path: reuse shared server publicCatalog full cache if already warm
  const warmPublicQ = peekWarmPublicQuestionById(rawId) || peekWarmPublicQuestionById(cleanId);
  if (warmPublicQ) {
    const mappedWarmBase: AuthoritativeQuestionRecord = {
      id: warmPublicQ.id || cleanId,
      subcategoryId: warmPublicQ.subcategoryId,
      category: warmPublicQ.category || 'عام',
      questionText: warmPublicQ.questionText || '',
      questionType: warmPublicQ.questionType,
      points: Number(warmPublicQ.points) || 100,
      difficulty: warmPublicQ.difficulty || 'سهل',
      correctAnswer: warmPublicQ.correctAnswer || '',
      acceptedAnswers: Array.isArray((warmPublicQ as TriviaQuestion & { acceptedAnswers?: string[] }).acceptedAnswers)
        ? (warmPublicQ as TriviaQuestion & { acceptedAnswers?: string[] }).acceptedAnswers
        : undefined,
      explanation: warmPublicQ.explanation || '',
      source: warmPublicQ.source || '',
      mediaType: warmPublicQ.mediaType,
      imageUrl: warmPublicQ.imageUrl,
      answerImageUrl: warmPublicQ.answerImageUrl,
      audioUrl: warmPublicQ.audioUrl,
      audioMaxPlays: warmPublicQ.audioMaxPlays ?? null,
      top10Entries: Array.isArray(warmPublicQ.top10Entries) ? warmPublicQ.top10Entries : undefined,
      top10Criteria: warmPublicQ.top10Criteria,
      top10RelevantDate: warmPublicQ.top10RelevantDate,
      top10Tiebreakers: Array.isArray(warmPublicQ.top10Tiebreakers)
        ? warmPublicQ.top10Tiebreakers
        : undefined,
      status: warmPublicQ.status,
    };
    const mappedWarm = await enrichAuthoritativeRecordWithBuiltinAcceptedAnswers(mappedWarmBase);
    firestoreQuestionCache.set(cleanId, {
      value: mappedWarm,
      expiresAt: now + METADATA_CACHE_TTL_MS,
    });
    return mappedWarm.status === 'rejected' ? null : mappedWarm;
  }

  const existingInFlight = inFlightQuestionRequests.get(cleanId);
  if (existingInFlight) {
    return existingInFlight;
  }

  const lookupPromise = (async (): Promise<AuthoritativeQuestionRecord | null> => {
    // 1. Check Firestore first so admin edits/custom approved questions always take precedence (cached 60m)
    try {
      const fsDoc = await firestoreGetDoc<TriviaQuestion & { acceptedAnswers?: string[] }>(
        'questions',
        cleanId,
        idToken
      );
      if (fsDoc.exists && fsDoc.data) {
        const q = fsDoc.data;
        const mappedBase: AuthoritativeQuestionRecord = {
          id: q.id || cleanId,
          subcategoryId: q.subcategoryId,
          category: q.category || 'عام',
          questionText: q.questionText || '',
          questionType: q.questionType,
          points: Number(q.points) || 100,
          difficulty: q.difficulty || 'سهل',
          correctAnswer: q.correctAnswer || '',
          acceptedAnswers: Array.isArray(q.acceptedAnswers) ? q.acceptedAnswers : undefined,
          explanation: q.explanation || '',
          source: q.source || '',
          mediaType: q.mediaType,
          imageUrl: q.imageUrl,
          answerImageUrl: q.answerImageUrl,
          audioUrl: q.audioUrl,
          audioMaxPlays: q.audioMaxPlays ?? null,
          top10Entries: Array.isArray(q.top10Entries) ? q.top10Entries : undefined,
          top10Criteria: q.top10Criteria,
          top10RelevantDate: q.top10RelevantDate,
          top10Tiebreakers: Array.isArray(q.top10Tiebreakers) ? q.top10Tiebreakers : undefined,
          status: q.status,
        };
        const mapped = await enrichAuthoritativeRecordWithBuiltinAcceptedAnswers(mappedBase);
        firestoreQuestionCache.set(cleanId, {
          value: mapped,
          expiresAt: Date.now() + METADATA_CACHE_TTL_MS,
        });
        return q.status === 'rejected' ? null : mapped;
      }
      firestoreQuestionCache.set(cleanId, {
        value: null,
        expiresAt: Date.now() + METADATA_CACHE_TTL_MS,
      });
    } catch (err) {
      if (err instanceof FirestoreHttpError && err.status === 429) {
        if (cachedFs?.value) {
          return cachedFs.value.status === 'rejected' ? null : cachedFs.value;
        }
        const { questionsById } = await loadBuiltinCatalog();
        const builtinFallback = questionsById.get(rawId) || questionsById.get(cleanId) || null;
        if (builtinFallback) {
          return builtinFallback;
        }
        throw err;
      }
      // Fallback to built-in catalog on non-quota transient error
    }

    // 2. Built-in expanded question bank
    const { questionsById } = await loadBuiltinCatalog();
    return questionsById.get(rawId) || questionsById.get(cleanId) || null;
  })();

  inFlightQuestionRequests.set(cleanId, lookupPromise);
  try {
    return await lookupPromise;
  } finally {
    if (inFlightQuestionRequests.get(cleanId) === lookupPromise) {
      inFlightQuestionRequests.delete(cleanId);
    }
  }
}

interface MainCatFlags {
  isComingSoon?: boolean;
  isActive?: boolean;
  isDeleted?: boolean;
}

async function checkSubcategoriesComingSoonBatch(
  subcategoryIds: string[],
  idToken?: string
): Promise<Map<string, { exists: boolean; isComingSoon: boolean; name: string }>> {
  const uniqueRawIds = Array.from(new Set(subcategoryIds.map((id) => String(id || '').trim()).filter(Boolean)));
  const out = new Map<string, { exists: boolean; isComingSoon: boolean; name: string }>();
  if (uniqueRawIds.length === 0) return out;

  syncMetadataCachesWithCatalogEpoch();
  const subcategoriesById = await loadBuiltinSubcategories();
  const now = Date.now();
  const warmMeta = peekWarmPublicCategoryMeta();
  if (warmMeta) {
    for (const rawId of uniqueRawIds) {
      const cleanId = sanitizeDocId(rawId);
      const warmSub = warmMeta.subcategoriesById.get(rawId) || warmMeta.subcategoriesById.get(cleanId);
      if (warmSub) {
        firestoreSubcategoryCache.set(cleanId, {
          value: warmSub,
          expiresAt: now + METADATA_CACHE_TTL_MS,
        });
        if (warmSub.mainCategoryId) {
          const cleanMainId = sanitizeDocId(warmSub.mainCategoryId);
          const warmMain = warmMeta.mainCategoriesById.get(warmSub.mainCategoryId) || warmMeta.mainCategoriesById.get(cleanMainId);
          if (warmMain) {
            firestoreMainCategoryCache.set(cleanMainId, {
              value: {
                isComingSoon: warmMain.isComingSoon,
                isActive: warmMain.isActive,
                isDeleted: warmMain.isDeleted,
              },
              expiresAt: now + METADATA_CACHE_TTL_MS,
            });
          }
        }
      }
    }
  }

  const resolvedState = new Map<
    string,
    {
      rawId: string;
      cleanId: string;
      exists: boolean;
      subName: string;
      subComingSoon: boolean;
      mainCatId: string;
    }
  >();

  const batchTargets: { collectionPath: string; docId: string }[] = [];
  const queuedSubIds = new Set<string>();
  const queuedMainIds = new Set<string>();

  for (const rawId of uniqueRawIds) {
    const cleanId = sanitizeDocId(rawId);
    const builtinSub = subcategoriesById.get(rawId) || subcategoriesById.get(cleanId);
    let exists = Boolean(builtinSub);
    let subName = builtinSub?.name || rawId;
    let subComingSoon = Boolean(builtinSub?.isComingSoon);
    let mainCatId = builtinSub?.mainCategoryId || '';

    const cachedSub = firestoreSubcategoryCache.get(cleanId);
    if (cachedSub && cachedSub.expiresAt > now) {
      const subData = cachedSub.value;
      if (subData) {
        exists = true;
        subName = subData.name || subName;
        subComingSoon = Boolean(subData.isComingSoon);
        if (subData.isDeleted || subData.isActive === false) {
          subComingSoon = true;
        }
        mainCatId = subData.mainCategoryId || mainCatId;
      }
    } else if (!queuedSubIds.has(cleanId)) {
      queuedSubIds.add(cleanId);
      batchTargets.push({ collectionPath: 'subcategories', docId: cleanId });
    }

    if (mainCatId) {
      const cleanMainId = sanitizeDocId(mainCatId);
      const cachedMain = firestoreMainCategoryCache.get(cleanMainId);
      if (!cachedMain || cachedMain.expiresAt <= now) {
        if (!queuedMainIds.has(cleanMainId)) {
          queuedMainIds.add(cleanMainId);
          batchTargets.push({ collectionPath: 'mainCategories', docId: cleanMainId });
        }
      }
    }

    resolvedState.set(rawId, {
      rawId,
      cleanId,
      exists,
      subName,
      subComingSoon,
      mainCatId,
    });
  }

  // First roundtrip: batch-fetch all uncached subcategories (plus known mainCategories) at once
  if (batchTargets.length > 0) {
    try {
      const batchMap = await firestoreBatchGetDocs<SubcategoryItem & MainCatFlags>(batchTargets, idToken);
      for (const subCleanId of queuedSubIds) {
        const res = batchMap.get(`subcategories/${subCleanId}`);
        firestoreSubcategoryCache.set(subCleanId, {
          value: res?.exists && res.data ? (res.data as SubcategoryItem) : null,
          expiresAt: now + METADATA_CACHE_TTL_MS,
        });
      }
      for (const mainCleanId of queuedMainIds) {
        const res = batchMap.get(`mainCategories/${mainCleanId}`);
        firestoreMainCategoryCache.set(mainCleanId, {
          value: res?.exists && res.data ? (res.data as MainCatFlags) : null,
          expiresAt: now + METADATA_CACHE_TTL_MS,
        });
      }
    } catch (err) {
      if (err instanceof FirestoreHttpError && err.status === 429) {
        const allResolvedLocally = Array.from(resolvedState.values()).every((state) => {
          const staleSub = firestoreSubcategoryCache.get(state.cleanId);
          return Boolean(state.exists || staleSub?.value);
        });
        if (!allResolvedLocally) {
          throw err;
        }
      }
      // Fallback to built-in catalog / existing cache
    }
  }

  // Discover any custom subcategory mainCategoryIds that were not in DEFAULT_SUBCATEGORIES
  const extraMainTargets: { collectionPath: string; docId: string }[] = [];
  const queuedExtraMains = new Set<string>();
  const builtinMainById = new Map<string, { isComingSoon?: boolean; isActive?: boolean; isDeleted?: boolean }>();
  for (const m of MAIN_CATEGORIES) {
    builtinMainById.set(sanitizeDocId(m.id), {
      isComingSoon: Boolean(m.isComingSoon),
      isActive: m.isActive,
      isDeleted: Boolean(m.isDeleted),
    });
  }

  for (const state of resolvedState.values()) {
    const cachedSub = firestoreSubcategoryCache.get(state.cleanId);
    if (cachedSub && cachedSub.value) {
      const subData = cachedSub.value;
      state.exists = true;
      state.subName = subData.name || state.subName;
      state.subComingSoon = Boolean(subData.isComingSoon);
      if (subData.isDeleted || subData.isActive === false) {
        state.subComingSoon = true;
      }
      state.mainCatId = subData.mainCategoryId || state.mainCatId;
    }
    if (state.mainCatId) {
      const cleanMainId = sanitizeDocId(state.mainCatId);
      const cachedMain = firestoreMainCategoryCache.get(cleanMainId);
      if (!cachedMain || cachedMain.expiresAt <= now) {
        if (!queuedExtraMains.has(cleanMainId)) {
          queuedExtraMains.add(cleanMainId);
          extraMainTargets.push({ collectionPath: 'mainCategories', docId: cleanMainId });
        }
      }
    }
  }

  if (extraMainTargets.length > 0) {
    try {
      const extraMap = await firestoreBatchGetDocs<MainCatFlags>(extraMainTargets, idToken);
      for (const mainCleanId of queuedExtraMains) {
        const res = extraMap.get(`mainCategories/${mainCleanId}`);
        firestoreMainCategoryCache.set(mainCleanId, {
          value: res?.exists && res.data ? res.data : null,
          expiresAt: now + METADATA_CACHE_TTL_MS,
        });
      }
    } catch (err) {
      if (err instanceof FirestoreHttpError && err.status === 429) {
        const allMainsResolvedLocally = Array.from(queuedExtraMains).every((mainCleanId) => {
          const staleMain = firestoreMainCategoryCache.get(mainCleanId);
          return Boolean(staleMain?.value || builtinMainById.has(mainCleanId));
        });
        if (!allMainsResolvedLocally) {
          throw err;
        }
      }
    }
  }

  for (const state of resolvedState.values()) {
    if (state.mainCatId) {
      const cleanMainId = sanitizeDocId(state.mainCatId);
      const cachedMain = firestoreMainCategoryCache.get(cleanMainId);
      const mainData = cachedMain?.value || builtinMainById.get(cleanMainId);
      if (mainData && (mainData.isComingSoon || mainData.isDeleted || mainData.isActive === false)) {
        state.subComingSoon = true;
      }
    }
    out.set(state.rawId, {
      exists: state.exists,
      isComingSoon: state.subComingSoon,
      name: state.subName,
    });
  }

  return out;
}

async function checkSubcategoryIsComingSoon(
  subcategoryId: string,
  idToken?: string
): Promise<{ exists: boolean; isComingSoon: boolean; name: string }> {
  const map = await checkSubcategoriesComingSoonBatch([subcategoryId], idToken);
  return map.get(subcategoryId.trim()) || { exists: false, isComingSoon: false, name: subcategoryId };
}

function generateRoomCode(): string {
  const chars = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
  let code = '';
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(crypto.randomInt(0, chars.length));
  }
  return code;
}

function makeEventId(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(2).toString('hex')}`;
}

function nextMonotonicTimestamp(room?: Partial<OnlineGameRoom> | null): number {
  const now = Date.now();
  const created = Number(room?.createdAt || 0);
  const updated = Number(room?.updatedAt || 0);
  return Math.max(now, created, updated > 0 ? updated + 1 : 0);
}

function clampActionMessage(raw: string, maxLen = 450): string {
  const clean = String(raw || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 1)).trimEnd()}…`;
}

/**
 * Strips fields not rendered by the frontend event feed or match summary
 * (`actorRole`, `actorName`, `tileKey`, `submittedAnswer`, `correctAnswer`,
 * `earnedPoints`, `nextTurnRole`, `nextTurnName`) and avoids duplicating
 * `questionText` on `question_selected` (shown live in `activeQuestion` and
 * logged once on resolution). Full details remain on `lastResolvedTurn`.
 */
export function compactEventForLog(entry: RoomEventEntry): RoomEventEntry {
  const compact: RoomEventEntry = {
    id: entry.id,
    type: entry.type,
    timestamp: entry.timestamp,
    message: clampActionMessage(entry.message, 450),
  };

  if (entry.type === 'answer_submitted' && typeof entry.isCorrect === 'boolean') {
    compact.isCorrect = entry.isCorrect;
  }

  if (
    (entry.type === 'answer_submitted' || entry.type === 'question_timeout') &&
    entry.questionText
  ) {
    if (entry.subcategoryName) compact.subcategoryName = entry.subcategoryName;
    if (typeof entry.points === 'number') compact.points = entry.points;
    compact.questionText = entry.questionText;
  }

  return compact;
}

function appendEventLog(
  currentLog: RoomEventEntry[] | undefined,
  entry: RoomEventEntry
): RoomEventEntry[] {
  const safeEntry = compactEventForLog(entry);
  const existing = Array.isArray(currentLog) ? currentLog.map(compactEventForLog) : [];
  const list = [...existing, safeEntry];
  if (list.length > MAX_EVENT_LOG_ITEMS) {
    return list.slice(list.length - MAX_EVENT_LOG_ITEMS);
  }
  return list;
}

/**
 * Transitions the pending `question_selected` entry for the current open turn
 * into its final resolved event (`answer_submitted` / `question_timeout`),
 * keeping live feedback while open and 1 clean result row per turn afterward.
 */
function resolveTurnInEventLog(
  currentLog: RoomEventEntry[] | undefined,
  resolvedEntry: RoomEventEntry
): RoomEventEntry[] {
  const existing = Array.isArray(currentLog) ? currentLog.map(compactEventForLog) : [];
  let pendingIdx = -1;
  for (let i = existing.length - 1; i >= 0; i--) {
    const t = existing[i].type;
    if (t === 'question_selected') {
      pendingIdx = i;
      break;
    }
    if (
      t === 'answer_submitted' ||
      t === 'question_timeout' ||
      t === 'match_started' ||
      t === 'match_restarted'
    ) {
      break;
    }
  }
  const filtered =
    pendingIdx >= 0
      ? [...existing.slice(0, pendingIdx), ...existing.slice(pendingIdx + 1)]
      : existing;
  return appendEventLog(filtered, resolvedEntry);
}

function resolveActorRole(room: OnlineGameRoom, uid: string): TurnRole | null {
  const hostUid = room.hostUid || room.hostId;
  const guestUid = room.guestUid || room.guestId || null;
  if (uid === hostUid) return 'host';
  if (guestUid && uid === guestUid) return 'guest';

  const player = room.players?.[uid];
  if (player) {
    if (player.isHost || player.teamId === room.teams?.[0]?.id) return 'host';
    if (player.teamId === room.teams?.[1]?.id) return 'guest';
  }
  return null;
}

function resolveTurnRole(room: OnlineGameRoom): TurnRole {
  if (room.activeTurnRole === 'host' || room.activeTurnRole === 'guest') {
    return room.activeTurnRole;
  }
  return (room.activeTeamIndex || 0) % 2 === 0 ? 'host' : 'guest';
}

function getTeamForRole(room: OnlineGameRoom, role: TurnRole): RoomTeam {
  const idx = role === 'host' ? 0 : 1;
  return (
    room.teams?.[idx] ||
    (role === 'host'
      ? { id: 'team_1', name: 'المضيف', color: '#14543D', score: 0 }
      : { id: 'team_2', name: 'الضيف', color: '#F07842', score: 0 })
  );
}

function getPlayerForRole(room: OnlineGameRoom, role: TurnRole): RoomPlayer | undefined {
  const targetUid = role === 'host' ? room.hostUid || room.hostId : room.guestUid || room.guestId;
  if (targetUid && room.players?.[targetUid]) {
    return room.players[targetUid];
  }
  const teamId = getTeamForRole(room, role).id;
  return Object.values(room.players || {}).find((p) => p.teamId === teamId);
}

function getRoleDisplayName(room: OnlineGameRoom, role: TurnRole): string {
  const p = getPlayerForRole(room, role);
  if (p?.name) return p.name;
  if (role === 'host') return room.hostName || 'المضيف';
  return room.guestName || 'الضيف';
}

function resolveTurnCount(room: OnlineGameRoom): number {
  return (room.selectedSubcategoryIds?.length || 6) * 5;
}

function computeLobbyStatus(room: {
  players: Record<string, RoomPlayer>;
  teamSubcategoryIds: Record<string, string[]>;
  teams: RoomTeam[];
  categoryConfirmations?: { host: boolean; guest: boolean };
  guestUid?: string | null;
}): RoomStatus {
  const hasGuest = Boolean(room.guestUid) || Object.keys(room.players || {}).length >= 2;
  if (!hasGuest) return 'waiting_for_opponent';

  const t1Id = room.teams[0]?.id || 'team_1';
  const t2Id = room.teams[1]?.id || 'team_2';
  const t1Count = (room.teamSubcategoryIds?.[t1Id] || []).length;
  const t2Count = (room.teamSubcategoryIds?.[t2Id] || []).length;
  const hostConfirmed = Boolean(room.categoryConfirmations?.host);
  const guestConfirmed = Boolean(room.categoryConfirmations?.guest);

  if (t1Count === 3 && t2Count === 3 && hostConfirmed && guestConfirmed) {
    return 'ready';
  }
  return 'selecting_categories';
}

const ROOM_TTL_AFTER_FINISH_MS = 7 * 24 * 60 * 60 * 1000;

function computeFinishedExpireAt(nowMs: number): Date {
  return new Date(nowMs + ROOM_TTL_AFTER_FINISH_MS);
}

function buildFinalOutcomeUpdate(
  room: OnlineGameRoom,
  nextTeams: RoomTeam[],
  nextUsedTiles: string[],
  now: number
): {
  isGameFinished: boolean;
  winnerTeamId: string | null;
  winnerTeamName: string | null;
  winnerScore: number;
  finishEvent: RoomEventEntry | null;
  expireAt?: Date;
} {
  const totalTiles = resolveTurnCount(room);
  if (totalTiles <= 0 || nextUsedTiles.length < totalTiles) {
    return {
      isGameFinished: false,
      winnerTeamId: null,
      winnerTeamName: null,
      winnerScore: 0,
      finishEvent: null,
    };
  }

  const outcome = evaluateMatchOutcome(nextTeams);
  const finishMsg = outcome.isZeroScore
    ? 'انتهت المباراة بدون نقاط مسجلة'
    : outcome.isTie
    ? 'انتهت المباراة بالتعادل بين المضيف والضيف!'
    : `انتهت المباراة بفوز ${outcome.winnerTeamName} (${outcome.topScore} نقطة)`;

  return {
    isGameFinished: true,
    winnerTeamId: outcome.winnerTeamId,
    winnerTeamName: outcome.winnerTeamName,
    winnerScore: outcome.topScore,
    finishEvent: {
      id: makeEventId('evt_finish'),
      type: 'match_finished',
      timestamp: now,
      actorRole: 'system',
      message: finishMsg,
    },
    expireAt: computeFinishedExpireAt(now),
  };
}

class ApiError extends Error {
  status: number;
  code: string;
  retryAfterMs?: number;

  constructor(status: number, code: string, message: string, retryAfterMs?: number) {
    super(message);
    this.status = status;
    this.code = code;
    this.retryAfterMs = retryAfterMs;
  }
}

async function requireAuthenticatedUser(req: Request): Promise<{
  user: VerifiedFirebaseUser;
  idToken: string;
}> {
  const rawAuthHeader = req.headers['x-firebase-auth'] ?? req.headers.authorization ?? '';
  const rawAuth = Array.isArray(rawAuthHeader) ? rawAuthHeader[0] || '' : String(rawAuthHeader);
  const tokenMatch = rawAuth.match(/^Bearer\s+(.+)$/i);
  if (!tokenMatch?.[1]) {
    throw new ApiError(
      401,
      'auth/missing-token',
      'غير مصرح. يرجى تسجيل الدخول أولاً.'
    );
  }
  const idToken = tokenMatch[1].trim();
  try {
    const user = await verifyFirebaseIdToken(idToken);
    const retryHeader = String(req.headers['x-nizal-retry'] || '').trim().toLowerCase();
    if (retryHeader === '1' || retryHeader === 'true') {
      clearServerQuotaCooldown();
    }
    return { user, idToken };
  } catch {
    throw new ApiError(
      401,
      'auth/invalid-token',
      'انتهت صلاحية جلسة تسجيل الدخول أو أن الرمز غير صالح.'
    );
  }
}

interface EngineTraceContext {
  endpoint: string;
  actorRole?: 'host' | 'guest' | 'spectator' | 'unknown';
}

const ONLINE_ENDPOINT_LABELS: Record<string, string> = {
  '/api/online-rooms/public': 'جلب الغرف العامة',
  '/api/online-rooms': 'إنشاء الغرفة',
  '/api/online-rooms/:code/join': 'الانضمام إلى الغرفة',
  '/api/online-rooms/:code/presence': 'تحديث حالة الاتصال',
  '/api/online-rooms/:code/leave': 'مغادرة الغرفة',
  '/api/online-rooms/:code/categories/toggle': 'اختيار الفئات',
  '/api/online-rooms/:code/categories/confirm': 'تأكيد الفئات',
  '/api/online-rooms/:code/select-lifelines': 'اختيار المساعدات',
  '/api/online-rooms/:code/start': 'بدء المباراة',
  '/api/online-rooms/:code/select-question': 'فتح السؤال',
  '/api/online-rooms/:code/submit-answer': 'إرسال الإجابة',
  '/api/online-rooms/:code/timeout-question': 'إغلاق أو تخطي السؤال',
  '/api/online-rooms/:code/end-top10': 'إنهاء جولة Top 10',
  '/api/online-rooms/:code/dismiss-result': 'إغلاق نتيجة السؤال',
  '/api/online-rooms/:code/wala-kalima-sync': 'مزامنة ولا كلمة',
  '/api/online-rooms/:code/wala-kalima-commit': 'اعتماد نتيجة ولا كلمة',
  '/api/online-rooms/:code/use-lifeline': 'تفعيل المساعدة',
  '/api/online-rooms/:code/react': 'إرسال التفاعل',
  '/api/online-rooms/:code/finish': 'إنهاء المباراة',
  '/api/online-rooms/:code/restart': 'إعادة بدء المباراة',
  '/api/online-rooms/:code/claim-host': 'نقل صلاحية المضيف',
};

function mapFirestoreHttpMessage(
  err: FirestoreHttpError,
  fallbackMsg: string,
  context?: EngineTraceContext
): string {
  const lowerCode = String(err.code || '').toLowerCase();
  const lowerMsg = String(err.message || '').toLowerCase();

  if (
    err.status === 429 ||
    lowerCode.includes('quota-exceeded') ||
    lowerCode.includes('resource_exhausted') ||
    lowerMsg.includes('quota exceeded')
  ) {
    return err.message && /[\u0600-\u06FF]/.test(err.message)
      ? err.message
      : 'تم تجاوز حصة قاعدة البيانات (Firestore Quota Exceeded) مؤقتاً. تم إيقاف الطلبات المتكررة لحماية الحصة، يرجى الانتظار قليلاً والمحاولة مجدداً.';
  }
  if (
    err.status === 403 ||
    lowerCode.includes('permission_denied') ||
    lowerCode.includes('permission-denied') ||
    lowerMsg.includes('missing or insufficient permissions')
  ) {
    const actionLabel = context?.endpoint ? ONLINE_ENDPOINT_LABELS[context.endpoint] : undefined;
    return actionLabel
      ? `تعذر تنفيذ إجراء «${actionLabel}» بسبب قيود الصلاحيات في قاعدة البيانات. يرجى تحديث الصفحة أو إعادة تسجيل الدخول.`
      : 'تعذر تنفيذ الإجراء بسبب قيود الصلاحيات في قاعدة البيانات. يرجى التحقق من عضويتك في الغرفة أو إعادة الدخول.';
  }
  if (err.status >= 500 || lowerCode.includes('unavailable') || lowerCode.includes('deadline')) {
    return 'تعذر الاتصال بخادم قاعدة البيانات حالياً. يرجى المحاولة مجدداً بعد لحظات.';
  }
  if (err.message && /[\u0600-\u06FF]/.test(err.message)) {
    return err.message;
  }
  return fallbackMsg;
}

function handleEngineError(
  res: Response,
  err: unknown,
  fallbackMsg: string,
  context?: EngineTraceContext
): void {
  const endpoint = context?.endpoint || '/api/online-rooms';
  const actorRole = context?.actorRole || 'unknown';

  if (err instanceof ApiError) {
    console.warn('[NIZAL OnlineDuelEngine Trace]', {
      endpoint,
      actorRole,
      status: err.status,
      code: err.code,
      reason: 'api_validation_or_state_error',
    });
    res.status(err.status).json({
      code: err.code,
      error: err.message,
      ...(typeof err.retryAfterMs === 'number' ? { retryAfterMs: err.retryAfterMs } : {}),
    });
    return;
  }
  if (err instanceof FirestoreHttpError) {
    const friendlyError = mapFirestoreHttpMessage(err, fallbackMsg, context);
    const normalizedStatus = err.status === 429 ? 429 : err.status || 500;
    console.warn('[NIZAL OnlineDuelEngine Trace]', {
      endpoint,
      actorRole,
      status: normalizedStatus,
      code: err.code,
      detail: String(err.message || '').slice(0, 220),
      reason:
        normalizedStatus === 403
          ? 'firestore_permission_denied'
          : normalizedStatus === 429
          ? 'firestore_quota_exceeded'
          : normalizedStatus === 404
          ? 'firestore_not_found'
          : 'firestore_http_error',
    });
    res.status(normalizedStatus).json({
      code: err.code,
      error: friendlyError,
      ...(err.retryAfterMs ? { retryAfterMs: err.retryAfterMs } : {}),
    });
    return;
  }
  const lowerRaw = String((err as { message?: string })?.message || '').toLowerCase();
  const isNetworkLike =
    lowerRaw.includes('fetch failed') ||
    lowerRaw.includes('network') ||
    lowerRaw.includes('econnreset') ||
    lowerRaw.includes('etimedout');
  console.error('[NIZAL OnlineDuelEngine Trace]', {
    endpoint,
    actorRole,
    status: isNetworkLike ? 503 : 400,
    code: isNetworkLike ? 'network/unavailable' : 'online-room/error',
    reason: isNetworkLike ? 'upstream_network_error' : 'unexpected_engine_error',
  });
  res.status(isNetworkLike ? 503 : 400).json({
    code: isNetworkLike ? 'network/unavailable' : 'online-room/error',
    error: isNetworkLike
      ? 'تعذر الاتصال بخادم قاعدة البيانات حالياً. تحقق من الشبكة وأعد المحاولة.'
      : fallbackMsg,
  });
}

function parseRoomCode(raw: string): string {
  const clean = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (clean.length < 4 || clean.length > 12) {
    throw new ApiError(400, 'room/invalid-code', 'رمز الغرفة غير صالح.');
  }
  return clean;
}

function getBodyObject(req: Request): Record<string, unknown> {
  return req.body && typeof req.body === 'object'
    ? (req.body as Record<string, unknown>)
    : {};
}

function resolveRoomVisibility(room: Pick<OnlineGameRoom, 'visibility'>): RoomVisibility {
  return room.visibility === 'public' ? 'public' : 'private';
}

function buildPublicRoomListingPayload(room: OnlineGameRoom): PublicRoomListing & { expireAt: Date } {
  const guestUid = room.guestUid || room.guestId || null;
  const isFinished = room.status === 'finished' || room.status === 'completed';
  const isPlaying = room.status === 'playing' || room.status === 'in_game';
  const hasOpenPlayerSlot = !guestUid && !isPlaying && !isFinished;
  const playersCount = guestUid ? 2 : 1;
  const spectatorsCount = room.spectators && typeof room.spectators === 'object'
    ? Object.keys(room.spectators).length
    : 0;

  return {
    code: room.code,
    visibility: 'public',
    hostName: String(room.hostName || 'المضيف').trim().slice(0, 80) || 'المضيف',
    guestName: guestUid ? String(room.guestName || 'الضيف').trim().slice(0, 80) || 'الضيف' : null,
    status: room.status,
    hasOpenPlayerSlot,
    playersCount,
    maxPlayers: 2,
    spectatorsCount,
    timerDuration: normalizeQuestionTimerDuration(room.timerDuration, 60),
    categoriesPickedCount: Array.isArray(room.selectedSubcategoryIds)
      ? room.selectedSubcategoryIds.length
      : 0,
    createdAt: Number(room.createdAt || Date.now()),
    updatedAt: Number(room.updatedAt || Date.now()),
    expireAt: new Date(Date.now() + PUBLIC_ROOM_TTL_MS),
  };
}

function sanitizePublicRoomListingOutput(raw: Record<string, unknown>, docId: string): PublicRoomListing | null {
  const code = String(raw.code || docId || '').trim().toUpperCase();
  if (!code || code.length < 4 || code.length > 16) return null;
  if (raw.visibility !== 'public') return null;
  const status = String(raw.status || '') as RoomStatus;
  if (status === 'finished' || status === 'completed') return null;

  const updatedAt = Number(raw.updatedAt || raw.createdAt || 0);
  if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > PUBLIC_ROOM_MAX_AGE_MS) {
    return null;
  }

  const playersCount = Math.max(1, Math.min(2, Math.round(Number(raw.playersCount || 1))));
  const maxPlayers = 2;
  const isPlaying = status === 'playing' || status === 'in_game';
  const hasOpenPlayerSlot = Boolean(raw.hasOpenPlayerSlot) && playersCount < maxPlayers && !isPlaying;

  return {
    code,
    visibility: 'public',
    hostName: String(raw.hostName || 'المضيف').trim().slice(0, 80) || 'المضيف',
    guestName: raw.guestName ? String(raw.guestName).trim().slice(0, 80) : null,
    status,
    hasOpenPlayerSlot,
    playersCount,
    maxPlayers,
    spectatorsCount: Math.max(0, Math.min(50, Math.round(Number(raw.spectatorsCount || 0)))),
    timerDuration: normalizeQuestionTimerDuration(raw.timerDuration, 60),
    categoriesPickedCount: Math.max(0, Math.min(6, Math.round(Number(raw.categoriesPickedCount || 0)))),
    createdAt: Number(raw.createdAt || updatedAt),
    updatedAt,
  };
}

function invalidatePublicRoomsCache(): void {
  publicRoomsCache = null;
}

function buildPublicRoomListingFingerprint(payload: PublicRoomListing): string {
  return [
    payload.hostName,
    payload.guestName || '',
    payload.status,
    payload.hasOpenPlayerSlot ? '1' : '0',
    payload.playersCount,
    payload.spectatorsCount,
    payload.timerDuration,
    payload.categoriesPickedCount,
  ].join('|');
}

async function syncPublicRoomListing(room: OnlineGameRoom, idToken: string): Promise<void> {
  if (resolveRoomVisibility(room) !== 'public') {
    return;
  }
  const isFinished = room.status === 'finished' || room.status === 'completed';
  try {
    if (isFinished) {
      publicRoomListingFingerprints.delete(room.code);
      invalidatePublicRoomsCache();
      await firestoreDeleteDoc(PUBLIC_ROOMS_COLLECTION, room.code, idToken);
      return;
    }
    const payload = buildPublicRoomListingPayload(room);
    const fingerprint = buildPublicRoomListingFingerprint(payload);
    if (publicRoomListingFingerprints.get(room.code) === fingerprint) {
      return;
    }
    invalidatePublicRoomsCache();
    await firestoreSetDoc(
      PUBLIC_ROOMS_COLLECTION,
      room.code,
      payload as unknown as Record<string, unknown>,
      idToken
    );
    publicRoomListingFingerprints.set(room.code, fingerprint);
  } catch (err) {
    if (err instanceof FirestoreHttpError && err.status === 429) {
      throw err;
    }
    console.warn('[NIZAL PublicRoom Sync Warning]', {
      code: room.code,
      status: room.status,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

// =========================================================================
// HTTP HANDLERS FOR HOST-VS-GUEST ONLINE DUEL
// =========================================================================

export async function handleListPublicOnlineRooms(req: Request, res: Response): Promise<void> {
  try {
    const { idToken } = await requireAuthenticatedUser(req);
    const now = Date.now();
    if (publicRoomsCache && publicRoomsCache.expiresAt > now) {
      res.json({ rooms: publicRoomsCache.items, cached: true, serverNow: now });
      return;
    }

    let docs: Array<{ id: string; data: Record<string, unknown> }>;
    try {
      docs = await firestoreListCollectionDocs<Record<string, unknown>>(
        PUBLIC_ROOMS_COLLECTION,
        { idToken, pageSize: 50, maxPages: 1 }
      );
    } catch (listErr) {
      const isNonRetryableFirestoreError =
        listErr instanceof FirestoreHttpError &&
        (listErr.status === 401 ||
          listErr.status === 403 ||
          listErr.status === 429 ||
          listErr.code === 'firestore/quota-exceeded');
      if (isNonRetryableFirestoreError) {
        throw listErr;
      }
      docs = await firestoreRunStructuredQuery<Record<string, unknown>>(
        PUBLIC_ROOMS_COLLECTION,
        {
          from: [{ collectionId: PUBLIC_ROOMS_COLLECTION }],
          limit: 50,
        },
        { idToken }
      );
    }

    const items = docs
      .map((d) => sanitizePublicRoomListingOutput(d.data, d.id))
      .filter((item): item is PublicRoomListing => item !== null)
      .sort((a, b) => {
        if (a.hasOpenPlayerSlot !== b.hasOpenPlayerSlot) {
          return a.hasOpenPlayerSlot ? -1 : 1;
        }
        return b.createdAt - a.createdAt;
      })
      .slice(0, 30);

    publicRoomsCache = {
      items,
      expiresAt: Date.now() + PUBLIC_ROOMS_CACHE_TTL_MS,
    };

    res.json({ rooms: items, cached: false, serverNow: Date.now() });
  } catch (err) {
    const isQuotaErr =
      err instanceof FirestoreHttpError &&
      (err.status === 429 || err.code === 'firestore/quota-exceeded');
    if (isQuotaErr && publicRoomsCache) {
      res.json({
        rooms: publicRoomsCache.items,
        cached: true,
        stale: true,
        serverNow: Date.now(),
      });
      return;
    }
    handleEngineError(res, err, 'تعذر تحميل قائمة الغرف العامة.', {
      endpoint: '/api/online-rooms/public',
      actorRole: 'unknown',
    });
  }
}

export async function handleCreateOnlineRoom(req: Request, res: Response): Promise<void> {
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const body = getBodyObject(req);

    const visibility: RoomVisibility = body.visibility === 'public' ? 'public' : 'private';
    const rawHostName =
      body.hostName !== undefined
        ? body.hostName
        : body.playerName !== undefined
        ? body.playerName
        : user.email?.split('@')[0] || 'المضيف';
    const hostNameCheck = validatePlayerDisplayName(rawHostName);
    if (!hostNameCheck.valid) {
      throw new ApiError(400, 'room/invalid-name', hostNameCheck.error || 'يرجى إدخال اسم مضيف صالح.');
    }
    const hostName = hostNameCheck.normalized;

    const now = Date.now();
    if (visibility === 'public') {
      const prevCreates = (publicRoomCreateRateLimiter.get(user.uid) || []).filter(
        (t) => now - t < PUBLIC_ROOM_CREATE_WINDOW_MS
      );
      if (prevCreates.length >= MAX_PUBLIC_ROOMS_PER_WINDOW) {
        const retryAfterMs = Math.max(
          1000,
          PUBLIC_ROOM_CREATE_WINDOW_MS - (now - prevCreates[0])
        );
        throw new ApiError(
          429,
          'room/public-rate-limited',
          'أنشأت عدة غرف عامة مؤخراً. يرجى الانتظار قليلاً قبل إنشاء غرفة عامة جديدة.',
          retryAfterMs
        );
      }
      publicRoomCreateRateLimiter.set(user.uid, [...prevCreates, now]);
    }

    const timerDuration = normalizeQuestionTimerDuration(body.timerDuration, 60);

    const rawCustomTeams = Array.isArray(body.customTeams) ? body.customTeams : [];
    const team1Custom = rawCustomTeams[0] as { name?: string; color?: string } | undefined;
    const team2Custom = rawCustomTeams[1] as { name?: string; color?: string } | undefined;

    const teams: RoomTeam[] = [
      {
        id: 'team_1',
        name: String(team1Custom?.name || `${hostName}`).trim().slice(0, 50) || 'المضيف',
        color: typeof team1Custom?.color === 'string' && team1Custom.color.startsWith('#') ? team1Custom.color : '#14543D',
        score: 0,
      },
      {
        id: 'team_2',
        name: String(team2Custom?.name || 'الضيف').trim().slice(0, 50) || 'الضيف',
        color: typeof team2Custom?.color === 'string' && team2Custom.color.startsWith('#') ? team2Custom.color : '#F07842',
        score: 0,
      },
    ];

    const hostPlayer: RoomPlayer = {
      id: user.uid,
      name: hostName,
      teamId: 'team_1',
      isHost: true,
      joinedAt: now,
      lastSeen: now,
      connectionStatus: 'online',
      userId: user.uid,
    };

    const initialEvent: RoomEventEntry = {
      id: makeEventId('evt_create'),
      type: 'room_created',
      timestamp: now,
      actorRole: 'host',
      actorName: hostName,
      message:
        visibility === 'public'
          ? `أنشأ المضيف ${hostName} غرفة عامة متاحة للجميع، بانتظار دخول الضيف`
          : `أنشأ المضيف ${hostName} غرفة المنافسة الثنائية، بانتظار دخول الضيف`,
    };

    // Retry code generation on unlikely collision
    for (let attempt = 0; attempt < 4; attempt++) {
      const code = generateRoomCode();
      const newRoom: OnlineGameRoom = {
        id: code,
        code,
        mode: 'host_vs_guest',
        ...(visibility === 'public' ? { visibility: 'public' } : {}),
        hostId: user.uid,
        hostUid: user.uid,
        hostName,
        guestUid: null,
        status: 'waiting_for_opponent',
        maxPlayers: 2,
        timerDuration,
        teams,
        players: {
          [user.uid]: hostPlayer,
        },
        selectedSubcategoryIds: [],
        teamSubcategoryIds: {
          team_1: [],
          team_2: [],
        },
        categoryConfirmations: {
          host: false,
          guest: false,
        },
        activeTurnRole: 'host',
        turnNumber: 1,
        activeTeamIndex: 0,
        usedTileKeys: [],
        roundUsedQuestionIds: [],
        eventLog: appendEventLog([], initialEvent),
        lastActionMessage: clampActionMessage(initialEvent.message),
        lastActionAt: now,
        hostLastSeen: now,
        createdAt: now,
        updatedAt: now,
      };

      try {
        const created = await firestoreCreateDoc<Record<string, unknown>>(
          ROOMS_COLLECTION,
          `${ROOM_DOC_PREFIX}${code}`,
          newRoom as unknown as Record<string, unknown>,
          idToken
        );
        if (visibility === 'public') {
          await syncPublicRoomListing(created.data as unknown as OnlineGameRoom, idToken);
        }
        res.status(201).json({ room: created.data, serverNow: Date.now() });
        return;
      } catch (err) {
        if (err instanceof FirestoreHttpError && err.status === 409 && attempt < 3) {
          continue;
        }
        throw err;
      }
    }
  } catch (err) {
    handleEngineError(res, err, 'تعذر إنشاء غرفة اللعب عن بُعد.', {
      endpoint: '/api/online-rooms',
      actorRole: 'host',
    });
  }
}

export async function handleJoinOnlineRoom(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const roleRequested = body.role === 'spectator' ? 'spectator' : 'player';
    const joinSource = body.source === 'public_browser' ? 'public_browser' : 'manual';
    traceActorRole = roleRequested === 'spectator' ? 'spectator' : 'guest';
    const hasExplicitPlayerName = Object.prototype.hasOwnProperty.call(body, 'playerName');
    const rawCandidatePlayerName = hasExplicitPlayerName
      ? body.playerName
      : user.email?.split('@')[0] || 'لاعب';

    if (joinSource === 'public_browser') {
      const nowJoin = Date.now();
      const prevAttempts = (publicJoinRateLimiter.get(user.uid) || []).filter(
        (t) => nowJoin - t < PUBLIC_JOIN_WINDOW_MS
      );
      if (prevAttempts.length >= MAX_PUBLIC_JOIN_ATTEMPTS_PER_WINDOW) {
        const retryAfterMs = Math.max(1000, PUBLIC_JOIN_WINDOW_MS - (nowJoin - prevAttempts[0]));
        throw new ApiError(
          429,
          'room/join-rate-limited',
          'أرسلت محاولات انضمام كثيرة مؤخراً. الرجاء الانتظار قليلاً.',
          retryAfterMs
        );
      }
      publicJoinRateLimiter.set(user.uid, [...prevAttempts, nowJoin]);
    }

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const nameCheck = validatePlayerDisplayName(rawCandidatePlayerName);
          if (!nameCheck.valid) {
            throw new ApiError(400, 'room/invalid-name', nameCheck.error || 'يرجى إدخال اسم عرض صالح.');
          }
          const playerName = nameCheck.normalized;
          const now = nextMonotonicTimestamp(room);
          const hostUid = String(room.hostUid || room.hostId || '').trim();
          if (!hostUid) {
            throw new ApiError(
              409,
              'room/invalid-state',
              'بيانات هذه الغرفة غير مكتملة. يرجى إنشاء غرفة جديدة.'
            );
          }
          const rawGuestId = typeof room.guestUid === 'string' && room.guestUid.trim()
            ? room.guestUid.trim()
            : typeof room.guestId === 'string' && room.guestId.trim()
            ? room.guestId.trim()
            : null;
          const guestUid = rawGuestId;
          const currentSpectators =
            room.spectators && typeof room.spectators === 'object' && !Array.isArray(room.spectators)
              ? room.spectators
              : {};

          if (joinSource === 'public_browser') {
            if (resolveRoomVisibility(room) !== 'public') {
              throw new ApiError(
                403,
                'room/not-public',
                'هذه الغرفة خاصة ولا يمكن الانضمام إليها من قائمة الغرف العامة.'
              );
            }
            const alreadyInRoom =
              user.uid === hostUid ||
              (Boolean(guestUid) && user.uid === guestUid) ||
              Boolean(currentSpectators[user.uid]);
            if (alreadyInRoom) {
              throw new ApiError(
                409,
                'room/already-in-room',
                'أنت موجود بالفعل في هذه الغرفة.'
              );
            }
          }

          if (roleRequested === 'spectator') {
            if (room.status === 'finished' || room.status === 'completed') {
              throw new ApiError(400, 'room/finished', 'المباراة في هذه الغرفة قد انتهت بالفعل.');
            }
            const existingSpec = currentSpectators[user.uid];
            const spectator: RoomSpectator = {
              id: user.uid,
              name: playerName,
              userId: user.uid,
              joinedAt: existingSpec?.joinedAt || now,
              lastSeen: now,
              connectionStatus: 'online',
            };
            return {
              ...room,
              spectators: {
                ...currentSpectators,
                [user.uid]: spectator,
              },
              updatedAt: now,
            } as unknown as Record<string, unknown>;
          }

          const isHostReconnect = user.uid === hostUid;
          const isGuestReconnect = Boolean(guestUid && user.uid === guestUid);

          if (!isHostReconnect && !isGuestReconnect && guestUid && guestUid !== user.uid) {
            throw new ApiError(
              409,
              'room/full',
              'الغرفة مخصصة لمنافسة ثنائية بين المضيف والضيف ومكتملة حالياً — يمكنك الدخول كمشاهد.'
            );
          }

          if (!isHostReconnect && !isGuestReconnect && (room.status === 'finished' || room.status === 'completed')) {
            throw new ApiError(
              400,
              'room/finished',
              'المباراة في هذه الغرفة انتهت بالفعل. يرجى إنشاء غرفة جديدة.'
            );
          }

          const rawTeams = Array.isArray(room.teams) && room.teams.length >= 2
            ? room.teams.slice(0, 2)
            : [
                { id: 'team_1', name: room.hostName || 'المضيف', color: '#14543D', score: 0 },
                { id: 'team_2', name: 'الضيف', color: '#F07842', score: 0 },
              ];
          const normalizedTeams: RoomTeam[] = rawTeams.map((t, idx) => ({
            id: typeof t?.id === 'string' && t.id.trim() ? t.id : idx === 0 ? 'team_1' : 'team_2',
            name: typeof t?.name === 'string' && t.name.trim() ? t.name : idx === 0 ? room.hostName || 'المضيف' : 'الضيف',
            color: typeof t?.color === 'string' && t.color.startsWith('#') ? t.color : idx === 0 ? '#14543D' : '#F07842',
            score: typeof t?.score === 'number' && Number.isFinite(t.score) ? t.score : 0,
          }));

          const team1Id = normalizedTeams[0].id;
          const team2Id = normalizedTeams[1].id;
          const assignedRole: TurnRole = isHostReconnect ? 'host' : 'guest';
          const assignedTeamId = assignedRole === 'host' ? team1Id : team2Id;
          const existingPlayer = room.players?.[user.uid];

          const nextPlayer: RoomPlayer = {
            id: user.uid,
            name: playerName,
            teamId: assignedTeamId,
            isHost: assignedRole === 'host',
            joinedAt: existingPlayer?.joinedAt || now,
            lastSeen: now,
            connectionStatus: 'online',
            userId: user.uid,
          };

          const nextGuestUid = assignedRole === 'guest' ? user.uid : guestUid;
          const nextGuestName = assignedRole === 'guest' ? playerName : room.guestName || null;

          const nextPlayers: Record<string, RoomPlayer> = {};
          if (hostUid && room.players?.[hostUid]) {
            nextPlayers[hostUid] = room.players[hostUid];
          }
          if (nextGuestUid && room.players?.[nextGuestUid]) {
            nextPlayers[nextGuestUid] = room.players[nextGuestUid];
          }
          nextPlayers[user.uid] = nextPlayer;

          const wasSpectator = Boolean(currentSpectators[user.uid]);
          const nextSpectators = wasSpectator ? { ...currentSpectators } : undefined;
          if (nextSpectators) {
            delete nextSpectators[user.uid];
          }

          const nextTeams = normalizedTeams.map((t, idx) => {
            if (
              idx === 1 &&
              assignedRole === 'guest' &&
              (t.name === 'الضيف' ||
                t.name === 'فريق الصقور' ||
                (room.guestName && t.name === room.guestName))
            ) {
              return { ...t, name: playerName };
            }
            if (idx === 0 && isHostReconnect) {
              return { ...t };
            }
            return t;
          });

          const rawConfirmations = room.categoryConfirmations as { host?: unknown; guest?: unknown } | undefined;
          const needsConfirmationRepair =
            !rawConfirmations ||
            typeof rawConfirmations !== 'object' ||
            typeof rawConfirmations.host !== 'boolean' ||
            typeof rawConfirmations.guest !== 'boolean';
          const normalizedConfirmations = {
            host: Boolean(rawConfirmations?.host),
            guest: Boolean(rawConfirmations?.guest),
          };

          const isReconnect = isHostReconnect || isGuestReconnect;

          const isLiveOrEnded =
            room.status === 'playing' ||
            room.status === 'in_game' ||
            room.status === 'finished' ||
            room.status === 'completed';

          const nextStatus: RoomStatus = isLiveOrEnded
            ? room.status
            : computeLobbyStatus({
                players: nextPlayers,
                teamSubcategoryIds: room.teamSubcategoryIds || {},
                teams: nextTeams,
                categoryConfirmations: normalizedConfirmations,
                guestUid: nextGuestUid,
              });

          const eventMsg = clampActionMessage(
            isReconnect
              ? `عاد ${playerName} (${assignedRole === 'host' ? 'المضيف' : 'الضيف'}) للاتصال بالمباراة`
              : `انضم الضيف ${playerName}! اختاروا 3 فئات لكل لاعب ثم أكّدوا الاختيار`
          );

          const evt: RoomEventEntry = {
            id: makeEventId(isReconnect ? 'evt_reconn' : 'evt_join'),
            type: isReconnect ? 'player_reconnected' : 'player_joined',
            timestamp: now,
            actorRole: assignedRole,
            actorName: playerName,
            message: eventMsg,
          };

          return {
            ...room,
            mode: 'host_vs_guest',
            ...(room.hostId !== hostUid ? { hostId: hostUid } : {}),
            hostUid,
            guestId: nextGuestUid,
            guestUid: nextGuestUid,
            guestName: nextGuestName,
            teams: nextTeams,
            players: nextPlayers,
            ...(needsConfirmationRepair ? { categoryConfirmations: normalizedConfirmations } : {}),
            ...(nextSpectators ? { spectators: nextSpectators } : {}),
            status: nextStatus,
            eventLog: appendEventLog(room.eventLog, evt),
            lastActionMessage: eventMsg,
            lastActionAt: now,
            ...(assignedRole === 'host' ? { hostLastSeen: now } : {}),
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    await syncPublicRoomListing(updatedRoom, idToken);
    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    if (err instanceof FirestoreHttpError && err.status === 403) {
      console.warn('[NIZAL JoinRoom 403 Diagnostic]', {
        actorRole: traceActorRole,
        code: err.code,
        detail: String(err.message || '').slice(0, 220),
      });
    }
    handleEngineError(res, err, 'تعذر الانضمام إلى الغرفة.', {
      endpoint: '/api/online-rooms/:code/join',
      actorRole: traceActorRole,
    });
  }
}

export async function handlePresenceUpdate(req: Request, res: Response): Promise<void> {
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const status =
      body.status === 'offline'
        ? 'offline'
        : body.status === 'connecting'
        ? 'connecting'
        : 'online';

    const txOutcome = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          if (room.status === 'finished' || room.status === 'completed') {
            return null;
          }
          const now = nextMonotonicTimestamp(room);
          if (room.players?.[user.uid]) {
            const existing = room.players[user.uid];
            const lastSeenAge = now - Number(existing.lastSeen || 0);
            if (
              existing.connectionStatus === status &&
              lastSeenAge >= 0 &&
              lastSeenAge < PRESENCE_WRITE_MIN_INTERVAL_MS
            ) {
              // Skip redundant Firestore write & onSnapshot fanout when status is unchanged and recently pinged
              return null;
            }
            const isHost = (room.hostUid || room.hostId) === user.uid;
            return {
              ...room,
              players: {
                ...room.players,
                [user.uid]: {
                  ...existing,
                  lastSeen: now,
                  connectionStatus: status,
                },
              },
              ...(isHost ? { hostLastSeen: now } : {}),
              updatedAt: now,
            } as unknown as Record<string, unknown>;
          }
          if (room.spectators?.[user.uid]) {
            const existingSpec = room.spectators[user.uid];
            const nextSpecStatus = status === 'connecting' ? 'online' : status;
            const lastSeenAge = now - Number(existingSpec.lastSeen || 0);
            if (
              existingSpec.connectionStatus === nextSpecStatus &&
              lastSeenAge >= 0 &&
              lastSeenAge < PRESENCE_WRITE_MIN_INTERVAL_MS
            ) {
              return null;
            }
            return {
              ...room,
              spectators: {
                ...room.spectators,
                [user.uid]: {
                  ...existingSpec,
                  lastSeen: now,
                  connectionStatus: nextSpecStatus,
                },
              },
              updatedAt: now,
            } as unknown as Record<string, unknown>;
          }
          return null;
        },
      });
      return {
        room: result.data as unknown as OnlineGameRoom,
        changed: result.changed,
      };
    });

    res.json({ ok: true, changed: txOutcome.changed, room: txOutcome.room, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر تحديث حالة الاتصال.', {
      endpoint: '/api/online-rooms/:code/presence',
      actorRole: 'unknown',
    });
  }
}

export async function handleLeaveOnlineRoom(req: Request, res: Response): Promise<void> {
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));

    const leaveResult = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const now = nextMonotonicTimestamp(room);

          if (room.spectators?.[user.uid] && !room.players?.[user.uid]) {
            const nextSpecs = { ...(room.spectators || {}) };
            delete nextSpecs[user.uid];
            return {
              ...room,
              spectators: nextSpecs,
              updatedAt: now,
            } as unknown as Record<string, unknown>;
          }

          const player = room.players?.[user.uid];
          if (!player) return null;
          if (room.status === 'finished' || room.status === 'completed') return null;

          const role = resolveActorRole(room, user.uid);
          const isLobby =
            room.status === 'waiting_for_opponent' ||
            room.status === 'selecting_categories' ||
            room.status === 'ready' ||
            room.status === 'lobby' ||
            (room.status as string) === 'waiting';

          if (isLobby && role === 'guest') {
            const nextPlayers = { ...(room.players || {}) };
            delete nextPlayers[user.uid];
            const team2Id = room.teams?.[1]?.id || 'team_2';
            const nextTeamSubs = {
              ...(room.teamSubcategoryIds || {}),
              [team2Id]: [],
            };
            const nextConfirmations = {
              host: Boolean(room.categoryConfirmations?.host),
              guest: false,
            };
            const msg = clampActionMessage(`غادر الضيف ${player.name} صالة التحدي`);
            return {
              ...room,
              guestId: null,
              guestUid: null,
              guestName: null,
              players: nextPlayers,
              teamSubcategoryIds: nextTeamSubs,
              categoryConfirmations: nextConfirmations,
              status: 'waiting_for_opponent',
              eventLog: appendEventLog(room.eventLog, {
                id: makeEventId('evt_leave'),
                type: 'player_disconnected',
                timestamp: now,
                actorRole: 'guest',
                actorName: player.name,
                message: msg,
              }),
              lastActionMessage: msg,
              lastActionAt: now,
              updatedAt: now,
            } as unknown as Record<string, unknown>;
          }

          // In active game or host leaving -> keep slot intact & mark offline for seamless reconnect
          const msg = clampActionMessage(`انقطع اتصال ${player.name}`);
          return {
            ...room,
            players: {
              ...room.players,
              [user.uid]: {
                ...player,
                connectionStatus: 'offline',
                lastSeen: now,
              },
            },
            eventLog: appendEventLog(room.eventLog, {
              id: makeEventId('evt_off'),
              type: 'player_disconnected',
              timestamp: now,
              actorRole: role || 'system',
              actorName: player.name,
              message: msg,
            }),
            lastActionMessage: msg,
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result;
    });

    if (leaveResult.changed) {
      await syncPublicRoomListing(leaveResult.data as unknown as OnlineGameRoom, idToken);
    }

    res.json({ ok: true });
  } catch (err) {
    handleEngineError(res, err, 'تعذر مغادرة الغرفة.', {
      endpoint: '/api/online-rooms/:code/leave',
      actorRole: 'unknown',
    });
  }
}

export async function handleToggleCategoryPick(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const subcategoryId = String(body.subcategoryId || '').trim();

    if (!subcategoryId) {
      throw new ApiError(400, 'room/invalid-subcategory', 'معرّف الفئة الفرعية مطلوب.');
    }

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: async (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          if (
            room.status === 'playing' ||
            room.status === 'in_game' ||
            room.status === 'finished' ||
            room.status === 'completed'
          ) {
            throw new ApiError(
              400,
              'room/categories-locked',
              'لا يمكن تغيير الفئات بعد بدء المباراة.'
            );
          }

          const role = resolveActorRole(room, user.uid);
          if (!role) {
            traceActorRole = room.spectators?.[user.uid] ? 'spectator' : 'unknown';
            throw new ApiError(
              403,
              'room/not-a-player',
              'أنت لست لاعباً في هذه الغرفة.'
            );
          }
          traceActorRole = role;

          const isConfirmed =
            role === 'host'
              ? Boolean(room.categoryConfirmations?.host)
              : Boolean(room.categoryConfirmations?.guest);
          if (isConfirmed) {
            throw new ApiError(
              400,
              'room/already-confirmed',
              'لقد أكّدت فئاتك الثلاث بالفعل. اضغط «تعديل الاختيارات» أولاً قبل البدء.'
            );
          }

          const myTeamId = role === 'host' ? room.teams[0]?.id || 'team_1' : room.teams[1]?.id || 'team_2';
          const opponentTeamId = role === 'host' ? room.teams[1]?.id || 'team_2' : room.teams[0]?.id || 'team_1';

          const currentMyPicks = [...(room.teamSubcategoryIds?.[myTeamId] || [])];
          const opponentPicks = [...(room.teamSubcategoryIds?.[opponentTeamId] || [])];

          let nextMyPicks: string[];
          if (currentMyPicks.includes(subcategoryId)) {
            // Removing an already-picked category needs zero metadata reads
            nextMyPicks = currentMyPicks.filter((id) => id !== subcategoryId);
          } else {
            if (opponentPicks.includes(subcategoryId)) {
              throw new ApiError(
                400,
                'room/duplicate-category',
                'هذه الفئة اختارها خصمك بالفعل! يرجى اختيار فئة أخرى ليصبح المجموع 6 فئات مختلفة.'
              );
            }
            if (currentMyPicks.length >= 3) {
              throw new ApiError(
                400,
                'room/max-categories',
                'لقد اخترت الحد الأقصى (3 فئات). أزل فئة أولاً لاختيار غيرها.'
              );
            }
            const subStatus = await checkSubcategoryIsComingSoon(subcategoryId, idToken);
            if (subStatus.isComingSoon) {
              throw new ApiError(
                400,
                'room/category-coming-soon',
                'هذه الفئة في وضع «قريباً» ولا يمكن اختيارها.'
              );
            }
            nextMyPicks = [...currentMyPicks, subcategoryId];
          }

          const nextTeamSubcategoryIds = {
            ...(room.teamSubcategoryIds || {}),
            [myTeamId]: nextMyPicks,
            [opponentTeamId]: opponentPicks,
          };

          const nextConfirmations = {
            host: role === 'host' ? false : Boolean(room.categoryConfirmations?.host),
            guest: role === 'guest' ? false : Boolean(room.categoryConfirmations?.guest),
          };

          const nextStatus = computeLobbyStatus({
            players: room.players || {},
            teamSubcategoryIds: nextTeamSubcategoryIds,
            teams: room.teams || [],
            categoryConfirmations: nextConfirmations,
            guestUid: room.guestUid || room.guestId,
          });

          const now = nextMonotonicTimestamp(room);
          const actorName = getRoleDisplayName(room, role);
          const msg = clampActionMessage(
            `حدّث ${actorName} (${role === 'host' ? 'المضيف' : 'الضيف'}) اختياراته (${nextMyPicks.length}/3 فئات)`
          );

          return {
            ...room,
            teamSubcategoryIds: nextTeamSubcategoryIds,
            categoryConfirmations: nextConfirmations,
            status: nextStatus,
            eventLog: appendEventLog(room.eventLog, {
              id: makeEventId('evt_cat'),
              type: 'categories_updated',
              timestamp: now,
              actorRole: role,
              actorName,
              message: msg,
            }),
            lastActionMessage: msg,
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر تحديث اختيار الفئة.', {
      endpoint: '/api/online-rooms/:code/categories/toggle',
      actorRole: traceActorRole,
    });
  }
}

export async function handleConfirmCategories(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const confirmed = body.confirmed !== undefined ? Boolean(body.confirmed) : true;

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          if (
            room.status === 'playing' ||
            room.status === 'in_game' ||
            room.status === 'finished' ||
            room.status === 'completed'
          ) {
            throw new ApiError(
              400,
              'room/categories-locked',
              'لا يمكن تعديل تأكيد الفئات بعد بدء المباراة.'
            );
          }

          const role = resolveActorRole(room, user.uid);
          if (!role) {
            traceActorRole = room.spectators?.[user.uid] ? 'spectator' : 'unknown';
            throw new ApiError(403, 'room/not-a-player', 'أنت لست لاعباً في هذه الغرفة.');
          }
          traceActorRole = role;

          const myTeamId = role === 'host' ? room.teams[0]?.id || 'team_1' : room.teams[1]?.id || 'team_2';
          const myPicks = room.teamSubcategoryIds?.[myTeamId] || [];

          if (confirmed && myPicks.length !== 3) {
            throw new ApiError(
              400,
              'room/incomplete-categories',
              `يجب اختيار 3 فئات كاملة قبل التأكيد (لديك ${myPicks.length}/3).`
            );
          }

          const nextConfirmations = {
            host: role === 'host' ? confirmed : Boolean(room.categoryConfirmations?.host),
            guest: role === 'guest' ? confirmed : Boolean(room.categoryConfirmations?.guest),
          };

          const nextStatus = computeLobbyStatus({
            players: room.players || {},
            teamSubcategoryIds: room.teamSubcategoryIds || {},
            teams: room.teams || [],
            categoryConfirmations: nextConfirmations,
            guestUid: room.guestUid || room.guestId,
          });

          const now = nextMonotonicTimestamp(room);
          const actorName = getRoleDisplayName(room, role);
          const msg = clampActionMessage(
            confirmed
              ? `أكّد ${actorName} (${role === 'host' ? 'المضيف' : 'الضيف'}) فئاته الثلاث ✓`
              : `أعاد ${actorName} فتح تعديل الفئات`
          );

          return {
            ...room,
            categoryConfirmations: nextConfirmations,
            status: nextStatus,
            eventLog: appendEventLog(room.eventLog, {
              id: makeEventId('evt_conf'),
              type: 'categories_confirmed',
              timestamp: now,
              actorRole: role,
              actorName,
              message: msg,
            }),
            lastActionMessage: msg,
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر تأكيد الفئات.', {
      endpoint: '/api/online-rooms/:code/categories/confirm',
      actorRole: traceActorRole,
    });
  }
}

export async function handleStartOnlineMatch(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: async (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const hostUid = room.hostUid || room.hostId;
          traceActorRole = resolveActorRole(room, user.uid) || 'unknown';
          if (user.uid !== hostUid) {
            throw new ApiError(403, 'room/host-only', 'المضيف فقط يملك صلاحية بدء المباراة.');
          }
          if (room.status === 'playing' || room.status === 'in_game') {
            return null;
          }

          const hasGuest = Boolean(room.guestUid || room.guestId) || Object.keys(room.players || {}).length >= 2;
          if (!hasGuest) {
            throw new ApiError(400, 'room/missing-guest', 'لا يمكن بدء المباراة قبل انضمام الضيف.');
          }

          const t1Id = room.teams[0]?.id || 'team_1';
          const t2Id = room.teams[1]?.id || 'team_2';
          const t1Picks = room.teamSubcategoryIds?.[t1Id] || [];
          const t2Picks = room.teamSubcategoryIds?.[t2Id] || [];

          if (t1Picks.length !== 3 || t2Picks.length !== 3) {
            throw new ApiError(
              400,
              'room/incomplete-categories',
              'يجب أن يختار كل من المضيف والضيف 3 فئات قبل البدء.'
            );
          }

          if (!room.categoryConfirmations?.host || !room.categoryConfirmations?.guest) {
            throw new ApiError(
              400,
              'room/unconfirmed-categories',
              'يجب أن يؤكد كلا اللاعبين (المضيف والضيف) اختياراتهما أولاً قبل بدء المباراة.'
            );
          }

          const merged = [...t1Picks, ...t2Picks];
          if (new Set(merged).size !== 6) {
            throw new ApiError(
              400,
              'room/duplicate-categories',
              'يجب أن تكون الفئات الست المختارة فريدة دون تكرار.'
            );
          }

          const batchChecks = await checkSubcategoriesComingSoonBatch(merged, idToken);
          for (const subId of merged) {
            const check = batchChecks.get(subId);
            if (check?.isComingSoon) {
              throw new ApiError(
                400,
                'room/coming-soon',
                `الفئة «${check.name}» حالياً في وضع «قريباً» ولا يمكن بدء مباراة بها.`
              );
            }
          }

          const now = nextMonotonicTimestamp(room);
          const hostName = getRoleDisplayName(room, 'host');
          const startMsg = clampActionMessage(`انطلقت المنافسة! الدور الأول يبدأ عند المضيف ${hostName} 🔥`);

          return {
            ...room,
            status: 'playing',
            selectedSubcategoryIds: merged,
            teamSubcategoryIds: {
              [t1Id]: t1Picks,
              [t2Id]: t2Picks,
            },
            activeTurnRole: 'host',
            turnNumber: 1,
            activeTeamIndex: 0,
            usedTileKeys: [],
            roundUsedQuestionIds: [],
            activeQuestion: null,
            lastResolvedTurn: null,
            winnerTeamId: null,
            winnerTeamName: null,
            winnerScore: 0,
            lifelineUsage: {},
            eventLog: appendEventLog(room.eventLog, {
              id: makeEventId('evt_start'),
              type: 'match_started',
              timestamp: now,
              actorRole: 'host',
              actorName: hostName,
              nextTurnRole: 'host',
              nextTurnName: hostName,
              message: startMsg,
            }),
            lastActionMessage: startMsg,
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    await syncPublicRoomListing(updatedRoom, idToken);
    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر بدء المباراة.', {
      endpoint: '/api/online-rooms/:code/start',
      actorRole: traceActorRole,
    });
  }
}

export async function handleSelectQuestion(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const tileKey = String(body.tileKey || '').trim();
    const questionId = String(body.questionId || '').trim();
    const subcategoryNameHint = String(body.subcategoryName || '').trim();

    if (!tileKey || !tileKey.includes('__')) {
      throw new ApiError(400, 'room/invalid-tile', 'مفتاح خانة السؤال غير صالح.');
    }

    const lastSep = tileKey.lastIndexOf('__');
    const subId = tileKey.slice(0, lastSep);
    const points = Number(tileKey.slice(lastSep + 2)) as PointValue;

    if (!subId || !VALID_POINTS.has(points)) {
      throw new ApiError(400, 'room/invalid-tile', 'قيمة النقاط أو الفئة غير صالحة.');
    }
    if (!questionId) {
      throw new ApiError(400, 'room/missing-question', 'معرّف السؤال مطلوب.');
    }

    const authQ = await resolveAuthoritativeQuestion(questionId, idToken);
    if (!authQ) {
      throw new ApiError(404, 'room/question-not-found', 'السؤال المطلوب غير موجود أو غير متاح.');
    }
    if (authQ.points !== points) {
      throw new ApiError(400, 'room/question-points-mismatch', 'نقاط السؤال لا تطابق الخانة المختارة.');
    }

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const actorRole = resolveActorRole(room, user.uid);
          if (actorRole) traceActorRole = actorRole;
          else if (room.spectators?.[user.uid]) traceActorRole = 'spectator';

          if (room.status !== 'playing' && room.status !== 'in_game') {
            throw new ApiError(400, 'room/not-playing', 'المباراة ليست نشطة حالياً.');
          }

          const activeRole = resolveTurnRole(room);
          if (!actorRole || actorRole !== activeRole) {
            throw new ApiError(
              403,
              'room/not-your-turn',
              'الدور ليس لك الآن! انتظر إكمال الخصم لدوره.'
            );
          }

          const hasUnresolvedActiveQuestion =
            Boolean(room.activeQuestion) &&
            (Boolean(room.activeQuestion?.isWalaKalima) ||
              (room.activeQuestion?.submissionStatus !== 'resolved' &&
                !room.activeQuestion?.isAnswerRevealed));
          if (hasUnresolvedActiveQuestion) {
            throw new ApiError(
              409,
              'room/question-already-open',
              'يوجد سؤال مفتوح حالياً. يجب إكماله أولاً.'
            );
          }

          if (!(room.selectedSubcategoryIds || []).includes(subId)) {
            throw new ApiError(
              400,
              'room/invalid-subcategory',
              'هذه الفئة غير مدرجة في لوحة المباراة.'
            );
          }

          if ((room.usedTileKeys || []).includes(tileKey)) {
            throw new ApiError(
              409,
              'room/tile-already-used',
              'تم استخدام هذا السؤال مسبقاً.'
            );
          }

          // Verify question belongs to selected subcategory if ID/name metadata present
          const matchesSubId =
            authQ.subcategoryId && sanitizeDocId(authQ.subcategoryId) === sanitizeDocId(subId);
          const matchesSubName =
            subcategoryNameHint &&
            areSubcategoryNamesCompatible(authQ.category, subcategoryNameHint);
          if (authQ.subcategoryId && !matchesSubId && !matchesSubName) {
            throw new ApiError(
              400,
              'room/question-category-mismatch',
              'السؤال لا ينتمي إلى الفئة المختارة.'
            );
          }

          const now = nextMonotonicTimestamp(room);
          const aqTimerDuration = normalizeQuestionTimerDuration(room.timerDuration, 60);
          const expiresAt = now + aqTimerDuration * 1000;
          const actorName = getRoleDisplayName(room, actorRole);
          const subLabel = subcategoryNameHint || authQ.category || 'فئة';
          const isTop10 = isTop10Question({
            questionType: authQ.questionType,
            top10Entries: authQ.top10Entries,
          });
          const top10Teams = (room.teams || []).map((t, idx) => ({
            id: t.id,
            name: t.name,
            color: t.color || (idx === 0 ? '#14543D' : '#F07842'),
          }));

          // Never expose correctAnswer, top10Entries, tiebreaker answers, or explanation to Firestore before completion!
          const publicActiveQuestion: ActiveQuestionState = {
            tileKey,
            questionId: authQ.id,
            subcategoryId: subId,
            subcategoryName: subLabel,
            category: authQ.category,
            points,
            difficulty: authQ.difficulty,
            questionText: authQ.questionText,
            correctAnswer: '',
            ...(isTop10
              ? {
                  isTop10: true,
                  top10State: createInitialTop10State({
                    teams: top10Teams,
                    startingTeamIndex: actorRole === 'host' ? 0 : 1,
                    startingRole: actorRole,
                    question: {
                      top10Entries: authQ.top10Entries,
                      top10Criteria: authQ.top10Criteria,
                      top10RelevantDate: authQ.top10RelevantDate,
                      source: authQ.source || '',
                    },
                  }),
                }
              : {}),
            ...(authQ.mediaType ? { mediaType: authQ.mediaType } : {}),
            ...(authQ.imageUrl ? { imageUrl: authQ.imageUrl } : {}),
            ...(authQ.audioUrl ? { audioUrl: authQ.audioUrl } : {}),
            ...(authQ.audioMaxPlays != null ? { audioMaxPlays: authQ.audioMaxPlays } : {}),
            isAnswerRevealed: false,
            openedAt: now,
            timerDuration: aqTimerDuration,
            expiresAt,
            openedByHostId: user.uid,
            openedByRole: actorRole,
            openedByUid: user.uid,
            openedByName: actorName,
            submissionStatus: 'awaiting_answer',
            earnedPoints: 0,
          };

          pruneSecretAnswerCache(now);
          secretAnswerCache.set(`${code}__${tileKey}__${now}`, {
            questionId: authQ.id,
            tileKey,
            questionType: authQ.questionType,
            correctAnswer: authQ.correctAnswer,
            acceptedAnswers: authQ.acceptedAnswers,
            explanation: authQ.explanation,
            ...(authQ.answerImageUrl ? { answerImageUrl: authQ.answerImageUrl } : {}),
            source: authQ.source,
            points: authQ.points,
            top10Entries: authQ.top10Entries,
            top10Criteria: authQ.top10Criteria,
            top10RelevantDate: authQ.top10RelevantDate,
            top10Tiebreakers: authQ.top10Tiebreakers,
            expiresAt: now + SECRET_ANSWER_TTL_MS,
          });

          const msg = clampActionMessage(
            isTop10
              ? `فتح ${actorName} تحدي Top 10 في ${subLabel} (جائزة الفائز ${points} نقطة)`
              : `اختار ${actorName} (${actorRole === 'host' ? 'المضيف' : 'الضيف'}) سؤال ${subLabel} بقيمة ${points} نقطة`
          );

          return {
            ...room,
            activeQuestion: publicActiveQuestion,
            eventLog: appendEventLog(room.eventLog, {
              id: makeEventId('evt_qsel'),
              type: 'question_selected',
              timestamp: now,
              actorRole,
              actorName,
              tileKey,
              subcategoryName: subLabel,
              points,
              questionText: authQ.questionText,
              message: msg,
            }),
            lastActionMessage: msg,
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر فتح السؤال.', {
      endpoint: '/api/online-rooms/:code/select-question',
      actorRole: traceActorRole,
    });
  }
}

export async function handleSubmitAnswer(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const submittedAnswerRaw = String(body.answer || body.submittedAnswer || '').trim();

    if (!submittedAnswerRaw) {
      throw new ApiError(
        400,
        'room/empty-answer',
        'يرجى كتابة الإجابة قبل الضغط على إرسال الإجابة.'
      );
    }
    if (submittedAnswerRaw.length > 300) {
      throw new ApiError(400, 'room/answer-too-long', 'الإجابة أطول من الحد المسموح به.');
    }

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: async (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const actorRole = resolveActorRole(room, user.uid);
          if (actorRole) traceActorRole = actorRole;
          else if (room.spectators?.[user.uid]) traceActorRole = 'spectator';
          if (room.status !== 'playing' && room.status !== 'in_game') {
            throw new ApiError(400, 'room/not-playing', 'المباراة ليست في حالة لعب حالياً.');
          }

          if (!actorRole) {
            throw new ApiError(
              403,
              'room/not-your-turn',
              'لا يمكنك الإجابة في غير دورك!'
            );
          }

          const aq = room.activeQuestion;
          const activeRole =
            aq?.isTop10 && aq.top10State?.currentTurnRole
              ? aq.top10State.currentTurnRole
              : resolveTurnRole(room);
          if (actorRole !== activeRole) {
            throw new ApiError(
              403,
              'room/not-your-turn',
              'لا يمكنك الإجابة في غير دورك!'
            );
          }

          if (!aq || aq.isWalaKalima) {
            throw new ApiError(404, 'room/no-active-question', 'لا يوجد سؤال مفتوح للإجابة عليه.');
          }
          if (aq.submissionStatus === 'resolved' || aq.isAnswerRevealed) {
            throw new ApiError(409, 'room/already-answered', 'تم إرسال وتقييم إجابة هذا السؤال بالفعل.');
          }
          if ((room.usedTileKeys || []).includes(aq.tileKey)) {
            throw new ApiError(409, 'room/tile-already-scored', 'تم احتساب هذا السؤال مسبقاً.');
          }

          const cacheKey = `${code}__${aq.tileKey}__${aq.openedAt}`;
          let secret = secretAnswerCache.get(cacheKey);
          if (!secret || (aq.isTop10 && (!Array.isArray(secret.top10Entries) || secret.top10Entries.length !== 10))) {
            const authQ = await resolveAuthoritativeQuestion(aq.questionId, idToken);
            if (!authQ) {
              throw new ApiError(500, 'room/missing-answer', 'تعذر استرجاع الإجابة المعتمدة من قاعدة البيانات.');
            }
            secret = {
              questionId: authQ.id,
              tileKey: aq.tileKey,
              questionType: authQ.questionType,
              correctAnswer: authQ.correctAnswer,
              acceptedAnswers: authQ.acceptedAnswers,
              explanation: authQ.explanation,
              ...(authQ.answerImageUrl ? { answerImageUrl: authQ.answerImageUrl } : {}),
              source: authQ.source,
              points: authQ.points,
              top10Entries: authQ.top10Entries,
              top10Criteria: authQ.top10Criteria,
              top10RelevantDate: authQ.top10RelevantDate,
              top10Tiebreakers: authQ.top10Tiebreakers,
              expiresAt: Date.now() + SECRET_ANSWER_TTL_MS,
            };
            secretAnswerCache.set(cacheKey, secret);
          }

          // Top 10 Turn Handling (isolated from normal direct questions)
          if (aq.isTop10 && aq.top10State) {
            if (aq.top10State.phase === 'completed') {
              throw new ApiError(409, 'room/already-answered', 'انتهت جولة Top 10 بالفعل.');
            }
            const top10Entries = Array.isArray(secret.top10Entries) ? secret.top10Entries : [];
            if (top10Entries.length !== 10) {
              throw new ApiError(500, 'room/missing-answer', 'تعذر تحميل قائمة إجابات Top 10 المعتمدة.');
            }

            const now = nextMonotonicTimestamp(room);
            const actorTeamIndex = actorRole === 'host' ? 0 : 1;
            const top10Teams = (room.teams || []).map((t, idx) => ({
              id: t.id,
              name: t.name,
              color: t.color || (idx === 0 ? '#14543D' : '#F07842'),
            }));

            const resGuess = applyTop10Guess({
              state: aq.top10State,
              teams: top10Teams,
              actorTeamIndex,
              actorRole,
              submittedText: submittedAnswerRaw,
              authoritativeQuestion: {
                questionText: aq.questionText,
                points: aq.points as any,
                top10Entries,
                top10Tiebreakers: secret.top10Tiebreakers,
                source: secret.source || aq.top10State.source || '',
                top10Criteria: secret.top10Criteria || aq.top10State.criteria || '',
                top10RelevantDate: secret.top10RelevantDate || aq.top10State.relevantDate || '',
              },
              now,
            });

            if (!resGuess.justCompleted) {
              const timerDurationSec = normalizeQuestionTimerDuration(
                aq.timerDuration ?? room.timerDuration,
                60
              );
              const nextExpiresAt =
                resGuess.outcome === 'duplicate'
                  ? aq.expiresAt || now + timerDurationSec * 1000
                  : now + timerDurationSec * 1000;
              const feedbackMsg = clampActionMessage(
                resGuess.nextState.lastFeedback?.message || 'تم تحديث جولة Top 10'
              );
              const updatedAq: ActiveQuestionState = {
                ...aq,
                expiresAt: nextExpiresAt,
                top10State: resGuess.nextState,
              };
              const turnEvt: RoomEventEntry = {
                id: makeEventId('evt_t10'),
                type: 'answer_submitted',
                timestamp: now,
                actorRole,
                actorName: getRoleDisplayName(room, actorRole),
                tileKey: aq.tileKey,
                subcategoryName: aq.subcategoryName,
                points: aq.points,
                questionText: aq.questionText,
                isCorrect:
                  resGuess.outcome === 'correct' || resGuess.outcome === 'tiebreaker_correct',
                message: feedbackMsg,
              };
              return {
                ...room,
                activeQuestion: updatedAq,
                eventLog: appendEventLog(room.eventLog, turnEvt),
                lastActionMessage: feedbackMsg,
                lastActionAt: now,
                updatedAt: now,
              } as unknown as Record<string, unknown>;
            }

            // Completed Top 10 round -> award ORIGINAL tile points ONCE to winner ONLY
            const winnerTeamIndex =
              typeof resGuess.nextState.winnerTeamIndex === 'number' &&
              resGuess.nextState.winnerTeamIndex >= 0 &&
              resGuess.nextState.winnerTeamIndex < (room.teams || []).length
                ? resGuess.nextState.winnerTeamIndex
                : 0;
            const awardedMainPoints = Number(aq.points || secret.points || 0);
            const nextTeams = (room.teams || []).map((t, idx) =>
              idx === winnerTeamIndex ? { ...t, score: (t.score || 0) + awardedMainPoints } : t
            );
            const nextUsedTileKeys = [...(room.usedTileKeys || []), aq.tileKey];
            const nextRoundUsedQuestionIds = (room.roundUsedQuestionIds || []).includes(aq.questionId)
              ? room.roundUsedQuestionIds
              : [...(room.roundUsedQuestionIds || []), aq.questionId];

            const boardOpenerRole: TurnRole =
              aq.openedByRole === 'host' || aq.openedByRole === 'guest'
                ? aq.openedByRole
                : resolveTurnRole(room);
            const nextTurnRole: TurnRole = boardOpenerRole === 'host' ? 'guest' : 'host';
            const nextTeamIndex = nextTurnRole === 'host' ? 0 : 1;
            const nextTurnNumber = (room.turnNumber || 1) + 1;
            const nextTurnName = getRoleDisplayName(room, nextTurnRole);
            const winnerName =
              resGuess.nextState.winnerTeamName ||
              nextTeams[winnerTeamIndex]?.name ||
              `الفريق ${winnerTeamIndex + 1}`;
            const outcomeData = buildFinalOutcomeUpdate(room, nextTeams, nextUsedTileKeys, now);

            const msg = clampActionMessage(
              `حسم ${winnerName} جولة Top 10 (${aq.subcategoryName}) وكسب +${awardedMainPoints} نقطة رئيسية! الدور التالي: ${nextTurnName}`
            );

            const resolvedAq: ActiveQuestionState = {
              ...aq,
              correctAnswer: winnerName,
              submissionStatus: 'resolved',
              isAnswerRevealed: true,
              submittedByRole: winnerTeamIndex === 0 ? 'host' : 'guest',
              submittedByName: winnerName,
              submittedAnswer: `فوز بجولة Top 10 (${awardedMainPoints} نقطة)`,
              isCorrect: true,
              earnedPoints: awardedMainPoints,
              resolvedAt: now,
              top10State: resGuess.nextState,
            };

            const answerEvent: RoomEventEntry = {
              id: makeEventId('evt_t10_win'),
              type: 'answer_submitted',
              timestamp: now,
              actorRole: winnerTeamIndex === 0 ? 'host' : 'guest',
              actorName: winnerName,
              tileKey: aq.tileKey,
              subcategoryName: aq.subcategoryName,
              points: aq.points,
              questionText: aq.questionText,
              correctAnswer: winnerName,
              isCorrect: true,
              earnedPoints: awardedMainPoints,
              nextTurnRole,
              nextTurnName,
              isTop10Summary: true,
              top10WinnerTeamName: winnerName,
              top10InternalScores: resGuess.nextState.internalScores,
              message: msg,
            };

            let nextLog = resolveTurnInEventLog(room.eventLog, answerEvent);
            if (outcomeData.finishEvent) {
              nextLog = appendEventLog(nextLog, outcomeData.finishEvent);
            }
            secretAnswerCache.delete(cacheKey);

            return {
              ...room,
              teams: nextTeams,
              usedTileKeys: nextUsedTileKeys,
              roundUsedQuestionIds: nextRoundUsedQuestionIds,
              activeQuestion: resolvedAq,
              activeTurnRole: nextTurnRole,
              activeTeamIndex: nextTeamIndex,
              turnNumber: nextTurnNumber,
              lastResolvedTurn: answerEvent,
              eventLog: nextLog,
              status: outcomeData.isGameFinished ? 'finished' : 'playing',
              winnerTeamId: outcomeData.winnerTeamId,
              winnerTeamName: outcomeData.winnerTeamName,
              winnerScore: outcomeData.winnerScore,
              ...(outcomeData.expireAt ? { expireAt: outcomeData.expireAt } : {}),
              lastActionMessage: clampActionMessage(
                outcomeData.finishEvent ? outcomeData.finishEvent.message : msg
              ),
              lastActionAt: now,
              updatedAt: now,
            } as unknown as Record<string, unknown>;
          }

          const verification = verifySubmittedAnswer({
            submittedAnswer: submittedAnswerRaw,
            correctAnswer: secret.correctAnswer,
            acceptedAnswers: secret.acceptedAnswers,
            questionText: aq.questionText,
          });

          const basePoints = Number(aq.points || secret.points || 0);
          const doubleMultiplier = Array.isArray(aq.activeLifelines)
            ? aq.activeLifelines.reduce((maxM, eff) => {
                if (eff?.effectType === 'double_points') {
                  const val = Math.max(1.5, Math.min(4, Number(eff.effectValue) || 2));
                  return Math.max(maxM, val);
                }
                return maxM;
              }, 1)
            : 1;
          const trapEffect = Array.isArray(aq.activeLifelines)
            ? aq.activeLifelines.find((e) => e?.effectType === 'trap')
            : undefined;
          const trapOwnerIdx = trapEffect
            ? (room.teams || []).findIndex((t) => t.id === trapEffect.teamId)
            : -1;
          const trapOwnerRole: TurnRole | null =
            trapOwnerIdx === 0 ? 'host' : trapOwnerIdx === 1 ? 'guest' : null;
          const trapAppliesPenalty = Boolean(
            trapEffect && trapOwnerRole && trapOwnerRole !== actorRole && !verification.isCorrect
          );
          const trapPenaltyRatio = trapEffect
            ? Math.max(50, Math.min(100, Number(trapEffect.effectValue) || 100)) / 100
            : 1;
          const trapAwardedPoints = trapAppliesPenalty
            ? Math.min(2000, Math.round(basePoints * trapPenaltyRatio))
            : 0;

          const earnedPoints = verification.isCorrect
            ? Math.min(2000, Math.round(basePoints * doubleMultiplier))
            : 0;
          const actorName = getRoleDisplayName(room, actorRole);
          const teamIdx = actorRole === 'host' ? 0 : 1;
          const nextTeams = (room.teams || []).map((t, idx) => {
            if (idx === teamIdx && earnedPoints > 0) {
              return { ...t, score: (t.score || 0) + earnedPoints };
            }
            if (trapAppliesPenalty && idx === trapOwnerIdx && trapAwardedPoints > 0) {
              return { ...t, score: (t.score || 0) + trapAwardedPoints };
            }
            return t;
          });

          const nextUsedTileKeys = [...(room.usedTileKeys || []), aq.tileKey];
          const nextRoundUsedQuestionIds = (room.roundUsedQuestionIds || []).includes(aq.questionId)
            ? room.roundUsedQuestionIds
            : [...(room.roundUsedQuestionIds || []), aq.questionId];

          const nextTurnRole: TurnRole = trapOwnerRole
            ? trapOwnerRole === 'host'
              ? 'guest'
              : 'host'
            : actorRole === 'host'
            ? 'guest'
            : 'host';
          const nextTeamIndex = nextTurnRole === 'host' ? 0 : 1;
          const nextTurnNumber = (room.turnNumber || 1) + 1;
          const nextTurnName = getRoleDisplayName(room, nextTurnRole);
          const trapOwnerName = trapOwnerRole ? getRoleDisplayName(room, trapOwnerRole) : '';
          const now = nextMonotonicTimestamp(room);

          const outcomeData = buildFinalOutcomeUpdate(room, nextTeams, nextUsedTileKeys, now);

          const msg = clampActionMessage(
            verification.isCorrect
              ? `أجاب ${actorName} إجابة صحيحة وحصل على +${earnedPoints} نقطة! انتقل الدور إلى ${nextTurnName}`
              : trapAppliesPenalty
              ? `وقع ${actorName} في الفخ! حصل ${trapOwnerName} على +${trapAwardedPoints} نقطة (الصحيحة: ${secret.correctAnswer}). الدور الآن لـ ${nextTurnName}`
              : `أجاب ${actorName} إجابة خاطئة («${submittedAnswerRaw}» — الصحيحة: ${secret.correctAnswer}). انتقل الدور إلى ${nextTurnName}`
          );

          const answerEvent: RoomEventEntry = {
            id: makeEventId('evt_ans'),
            type: 'answer_submitted',
            timestamp: now,
            actorRole,
            actorName,
            tileKey: aq.tileKey,
            subcategoryName: aq.subcategoryName,
            points: aq.points,
            questionText: aq.questionText,
            submittedAnswer: submittedAnswerRaw,
            correctAnswer: secret.correctAnswer,
            isCorrect: verification.isCorrect,
            earnedPoints,
            nextTurnRole,
            nextTurnName,
            message: msg,
          };

          const lastResolvedTurnPayload: RoomEventEntry = {
            ...answerEvent,
            ...(secret.explanation ? { explanation: secret.explanation } : {}),
            ...(secret.answerImageUrl ? { answerImageUrl: secret.answerImageUrl } : {}),
            ...(aq.openedByName ? { openedByName: aq.openedByName } : {}),
          };

          let nextLog = resolveTurnInEventLog(room.eventLog, answerEvent);
          if (outcomeData.finishEvent) {
            nextLog = appendEventLog(nextLog, outcomeData.finishEvent);
          }

          secretAnswerCache.delete(cacheKey);

          return {
            ...room,
            teams: nextTeams,
            usedTileKeys: nextUsedTileKeys,
            roundUsedQuestionIds: nextRoundUsedQuestionIds,
            activeQuestion: null,
            activeTurnRole: nextTurnRole,
            activeTeamIndex: nextTeamIndex,
            turnNumber: nextTurnNumber,
            lastResolvedTurn: lastResolvedTurnPayload,
            eventLog: nextLog,
            status: outcomeData.isGameFinished ? 'finished' : 'playing',
            winnerTeamId: outcomeData.winnerTeamId,
            winnerTeamName: outcomeData.winnerTeamName,
            winnerScore: outcomeData.winnerScore,
            ...(outcomeData.expireAt ? { expireAt: outcomeData.expireAt } : {}),
            lastActionMessage: clampActionMessage(
              outcomeData.finishEvent ? outcomeData.finishEvent.message : msg
            ),
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    if (updatedRoom.status === 'finished' || updatedRoom.status === 'completed') {
      await syncPublicRoomListing(updatedRoom, idToken);
    }

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر إرسال الإجابة وتقييمها.', {
      endpoint: '/api/online-rooms/:code/submit-answer',
      actorRole: traceActorRole,
    });
  }
}

export async function handleTimeoutOrSkipQuestion(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const isAutoTimeout = body.reason === 'timeout';

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: async (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const actorRole = resolveActorRole(room, user.uid);
          if (actorRole) traceActorRole = actorRole;
          else if (room.spectators?.[user.uid]) traceActorRole = 'spectator';

          if (room.status !== 'playing' && room.status !== 'in_game') {
            throw new ApiError(400, 'room/not-playing', 'المباراة ليست نشطة.');
          }

          if (!actorRole) {
            throw new ApiError(403, 'room/not-a-player', 'أنت لست لاعباً في هذه الغرفة.');
          }

          const aq = room.activeQuestion;
          if (!aq || aq.isWalaKalima) return null;
          if (aq.submissionStatus === 'resolved' || aq.isAnswerRevealed) return null;
          if ((room.usedTileKeys || []).includes(aq.tileKey)) return null;

          const activeRole =
            aq.isTop10 && aq.top10State?.currentTurnRole
              ? aq.top10State.currentTurnRole
              : resolveTurnRole(room);
          const now = nextMonotonicTimestamp(room);
          const timerDurationSec = normalizeQuestionTimerDuration(
            aq.timerDuration ?? room.timerDuration,
            60
          );
          const isAudio = aq.mediaType === 'audio' || Boolean(aq.audioUrl);
          const baseExpiresAt =
            typeof aq.expiresAt === 'number' && Number.isFinite(aq.expiresAt) && aq.expiresAt > 0
              ? aq.expiresAt
              : (aq.openedAt || 0) + timerDurationSec * 1000;
          const effectiveExpiresAt = baseExpiresAt + (isAudio ? 8000 : 0);
          const isTimerActuallyExpired = now >= effectiveExpiresAt - 1500;

          if (isAutoTimeout && !isTimerActuallyExpired) {
            throw new ApiError(
              409,
              'room/timer-not-expired',
              'لم ينتهِ وقت السؤال على الخادم بعد.'
            );
          }

          if (actorRole !== activeRole && !isTimerActuallyExpired) {
            throw new ApiError(
              403,
              'room/not-your-turn',
              'لا يمكنك تخطي السؤال في غير دورك قبل انتهاء المؤقت.'
            );
          }

          const cacheKey = `${code}__${aq.tileKey}__${aq.openedAt}`;
          let secret = secretAnswerCache.get(cacheKey);
          if (!secret || (aq.isTop10 && (!Array.isArray(secret.top10Entries) || secret.top10Entries.length !== 10))) {
            const authQ = await resolveAuthoritativeQuestion(aq.questionId, idToken);
            secret = authQ
              ? {
                  questionId: authQ.id,
                  tileKey: aq.tileKey,
                  questionType: authQ.questionType,
                  correctAnswer: authQ.correctAnswer,
                  acceptedAnswers: authQ.acceptedAnswers,
                  explanation: authQ.explanation,
                  ...(authQ.answerImageUrl ? { answerImageUrl: authQ.answerImageUrl } : {}),
                  source: authQ.source,
                  points: authQ.points,
                  top10Entries: authQ.top10Entries,
                  top10Criteria: authQ.top10Criteria,
                  top10RelevantDate: authQ.top10RelevantDate,
                  top10Tiebreakers: authQ.top10Tiebreakers,
                }
              : {
                  questionId: aq.questionId,
                  tileKey: aq.tileKey,
                  correctAnswer: aq.correctAnswer || 'غير متوفرة',
                  explanation: aq.explanation || '',
                  points: aq.points,
                };
          }

          // Top 10 Turn Timeout / Skip Handling (isolated from direct question tile-close)
          if (aq.isTop10 && aq.top10State) {
            if (aq.top10State.phase === 'completed') return null;

            const top10Teams = (room.teams || []).map((t, idx) => ({
              id: t.id,
              name: t.name,
              color: t.color || (idx === 0 ? '#14543D' : '#F07842'),
            }));

            const passRes = passTop10TurnOnTimeout({
              state: aq.top10State,
              teams: top10Teams,
              authoritativeQuestion: {
                points: aq.points as any,
                top10Entries: secret.top10Entries,
                top10Tiebreakers: secret.top10Tiebreakers,
              },
              reason: isAutoTimeout ? 'timeout' : 'skip',
              now,
            });

            if (!passRes.justCompleted) {
              const feedbackMsg = clampActionMessage(
                passRes.nextState.lastFeedback?.message || 'انتقل الدور في Top 10'
              );
              const updatedAq: ActiveQuestionState = {
                ...aq,
                expiresAt: now + timerDurationSec * 1000,
                top10State: passRes.nextState,
              };
              const evt: RoomEventEntry = {
                id: makeEventId('evt_t10_pass'),
                type: 'question_timeout',
                timestamp: now,
                actorRole: activeRole,
                actorName: getRoleDisplayName(room, activeRole),
                tileKey: aq.tileKey,
                subcategoryName: aq.subcategoryName,
                points: aq.points,
                questionText: aq.questionText,
                isCorrect: false,
                message: feedbackMsg,
              };
              return {
                ...room,
                activeQuestion: updatedAq,
                eventLog: appendEventLog(room.eventLog, evt),
                lastActionMessage: feedbackMsg,
                lastActionAt: now,
                updatedAt: now,
              } as unknown as Record<string, unknown>;
            }

            // Tie-breaker skip resolved winner -> award ORIGINAL tile points ONCE
            const winnerTeamIndex =
              typeof passRes.nextState.winnerTeamIndex === 'number' &&
              passRes.nextState.winnerTeamIndex >= 0 &&
              passRes.nextState.winnerTeamIndex < (room.teams || []).length
                ? passRes.nextState.winnerTeamIndex
                : 0;
            const awardedMainPoints = Number(aq.points || secret.points || 0);
            const nextTeams = (room.teams || []).map((t, idx) =>
              idx === winnerTeamIndex ? { ...t, score: (t.score || 0) + awardedMainPoints } : t
            );
            const nextUsedTileKeys = [...(room.usedTileKeys || []), aq.tileKey];
            const nextRoundUsedQuestionIds = (room.roundUsedQuestionIds || []).includes(aq.questionId)
              ? room.roundUsedQuestionIds
              : [...(room.roundUsedQuestionIds || []), aq.questionId];

            const boardOpenerRole: TurnRole =
              aq.openedByRole === 'host' || aq.openedByRole === 'guest'
                ? aq.openedByRole
                : resolveTurnRole(room);
            const nextTurnRole: TurnRole = boardOpenerRole === 'host' ? 'guest' : 'host';
            const nextTeamIndex = nextTurnRole === 'host' ? 0 : 1;
            const nextTurnNumber = (room.turnNumber || 1) + 1;
            const nextTurnName = getRoleDisplayName(room, nextTurnRole);
            const winnerName =
              passRes.nextState.winnerTeamName ||
              nextTeams[winnerTeamIndex]?.name ||
              `الفريق ${winnerTeamIndex + 1}`;
            const outcomeData = buildFinalOutcomeUpdate(room, nextTeams, nextUsedTileKeys, now);
            const msg = clampActionMessage(
              `حسم ${winnerName} جولة Top 10 بكسر التعادل وكسب +${awardedMainPoints} نقطة رئيسية! الدور التالي: ${nextTurnName}`
            );

            const resolvedAq: ActiveQuestionState = {
              ...aq,
              correctAnswer: winnerName,
              submissionStatus: 'resolved',
              isAnswerRevealed: true,
              submittedByRole: winnerTeamIndex === 0 ? 'host' : 'guest',
              submittedByName: winnerName,
              submittedAnswer: `فوز بكسر التعادل (${awardedMainPoints} نقطة)`,
              isCorrect: true,
              earnedPoints: awardedMainPoints,
              resolvedAt: now,
              top10State: passRes.nextState,
            };

            const winEvent: RoomEventEntry = {
              id: makeEventId('evt_t10_win'),
              type: 'answer_submitted',
              timestamp: now,
              actorRole: winnerTeamIndex === 0 ? 'host' : 'guest',
              actorName: winnerName,
              tileKey: aq.tileKey,
              subcategoryName: aq.subcategoryName,
              points: aq.points,
              questionText: aq.questionText,
              correctAnswer: winnerName,
              isCorrect: true,
              earnedPoints: awardedMainPoints,
              nextTurnRole,
              nextTurnName,
              isTop10Summary: true,
              top10WinnerTeamName: winnerName,
              top10InternalScores: passRes.nextState.internalScores,
              message: msg,
            };

            let nextLog = resolveTurnInEventLog(room.eventLog, winEvent);
            if (outcomeData.finishEvent) {
              nextLog = appendEventLog(nextLog, outcomeData.finishEvent);
            }
            secretAnswerCache.delete(cacheKey);

            return {
              ...room,
              teams: nextTeams,
              usedTileKeys: nextUsedTileKeys,
              roundUsedQuestionIds: nextRoundUsedQuestionIds,
              activeQuestion: resolvedAq,
              activeTurnRole: nextTurnRole,
              activeTeamIndex: nextTeamIndex,
              turnNumber: nextTurnNumber,
              lastResolvedTurn: winEvent,
              eventLog: nextLog,
              status: outcomeData.isGameFinished ? 'finished' : 'playing',
              winnerTeamId: outcomeData.winnerTeamId,
              winnerTeamName: outcomeData.winnerTeamName,
              winnerScore: outcomeData.winnerScore,
              ...(outcomeData.expireAt ? { expireAt: outcomeData.expireAt } : {}),
              lastActionMessage: clampActionMessage(
                outcomeData.finishEvent ? outcomeData.finishEvent.message : msg
              ),
              lastActionAt: now,
              updatedAt: now,
            } as unknown as Record<string, unknown>;
          }

          const nextUsedTileKeys = [...(room.usedTileKeys || []), aq.tileKey];
          const nextRoundUsedQuestionIds = (room.roundUsedQuestionIds || []).includes(aq.questionId)
            ? room.roundUsedQuestionIds
            : [...(room.roundUsedQuestionIds || []), aq.questionId];

          const trapEffect = Array.isArray(aq.activeLifelines)
            ? aq.activeLifelines.find((e) => e?.effectType === 'trap')
            : undefined;
          const trapOwnerIdx = trapEffect
            ? (room.teams || []).findIndex((t) => t.id === trapEffect.teamId)
            : -1;
          const trapOwnerRole: TurnRole | null =
            trapOwnerIdx === 0 ? 'host' : trapOwnerIdx === 1 ? 'guest' : null;
          const trapAppliesPenalty = Boolean(
            trapEffect && trapOwnerRole && trapOwnerRole !== activeRole
          );
          const trapPenaltyRatio = trapEffect
            ? Math.max(50, Math.min(100, Number(trapEffect.effectValue) || 100)) / 100
            : 1;
          const trapAwardedPoints = trapAppliesPenalty
            ? Math.min(2000, Math.round(Number(aq.points || secret.points || 0) * trapPenaltyRatio))
            : 0;
          const nextTeams = trapAppliesPenalty
            ? (room.teams || []).map((t, idx) =>
                idx === trapOwnerIdx ? { ...t, score: (t.score || 0) + trapAwardedPoints } : t
              )
            : room.teams || [];

          const nextTurnRole: TurnRole = trapOwnerRole
            ? trapOwnerRole === 'host'
              ? 'guest'
              : 'host'
            : activeRole === 'host'
            ? 'guest'
            : 'host';
          const nextTeamIndex = nextTurnRole === 'host' ? 0 : 1;
          const nextTurnNumber = (room.turnNumber || 1) + 1;
          const activeName = getRoleDisplayName(room, activeRole);
          const nextTurnName = getRoleDisplayName(room, nextTurnRole);
          const trapOwnerName = trapOwnerRole ? getRoleDisplayName(room, trapOwnerRole) : '';

          const outcomeData = buildFinalOutcomeUpdate(room, nextTeams, nextUsedTileKeys, now);

          const msg = clampActionMessage(
            trapAppliesPenalty
              ? `وقع ${activeName} في الفخ (${isTimerActuallyExpired ? 'انتهى الوقت' : 'تم التخطي'})! حصل ${trapOwnerName} على +${trapAwardedPoints} نقطة (الصحيحة: ${secret.correctAnswer}). الدور الآن لـ ${nextTurnName}`
              : isTimerActuallyExpired
              ? `انتهى وقت سؤال ${activeName} دون إجابة (الصحيحة: ${secret.correctAnswer}). انتقل الدور إلى ${nextTurnName}`
              : `تخطّى ${activeName} السؤال بدون نقاط (الصحيحة: ${secret.correctAnswer}). انتقل الدور إلى ${nextTurnName}`
          );

          const timeoutEvent: RoomEventEntry = {
            id: makeEventId('evt_timeout'),
            type: 'question_timeout',
            timestamp: now,
            actorRole: activeRole,
            actorName: activeName,
            tileKey: aq.tileKey,
            subcategoryName: aq.subcategoryName,
            points: aq.points,
            questionText: aq.questionText,
            submittedAnswer: isTimerActuallyExpired ? 'انتهى الوقت' : 'تم التخطي',
            correctAnswer: secret.correctAnswer,
            isCorrect: false,
            earnedPoints: 0,
            nextTurnRole,
            nextTurnName,
            message: msg,
          };

          const lastResolvedTurnPayload: RoomEventEntry = {
            ...timeoutEvent,
            ...(secret.explanation ? { explanation: secret.explanation } : {}),
            ...(secret.answerImageUrl ? { answerImageUrl: secret.answerImageUrl } : {}),
            ...(aq.openedByName ? { openedByName: aq.openedByName } : {}),
          };

          let nextLog = resolveTurnInEventLog(room.eventLog, timeoutEvent);
          if (outcomeData.finishEvent) {
            nextLog = appendEventLog(nextLog, outcomeData.finishEvent);
          }

          secretAnswerCache.delete(cacheKey);

          return {
            ...room,
            teams: nextTeams,
            usedTileKeys: nextUsedTileKeys,
            roundUsedQuestionIds: nextRoundUsedQuestionIds,
            activeQuestion: null,
            activeTurnRole: nextTurnRole,
            activeTeamIndex: nextTeamIndex,
            turnNumber: nextTurnNumber,
            lastResolvedTurn: lastResolvedTurnPayload,
            eventLog: nextLog,
            status: outcomeData.isGameFinished ? 'finished' : 'playing',
            winnerTeamId: outcomeData.winnerTeamId,
            winnerTeamName: outcomeData.winnerTeamName,
            winnerScore: outcomeData.winnerScore,
            ...(outcomeData.expireAt ? { expireAt: outcomeData.expireAt } : {}),
            lastActionMessage: clampActionMessage(
              outcomeData.finishEvent ? outcomeData.finishEvent.message : msg
            ),
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    if (updatedRoom.status === 'finished' || updatedRoom.status === 'completed') {
      await syncPublicRoomListing(updatedRoom, idToken);
    }

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر إغلاق السؤال.', {
      endpoint: '/api/online-rooms/:code/timeout-question',
      actorRole: traceActorRole,
    });
  }
}

export async function handleEndTop10Early(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: async (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const actorRole = resolveActorRole(room, user.uid);
          if (actorRole) traceActorRole = actorRole;
          else if (room.spectators?.[user.uid]) traceActorRole = 'spectator';

          if (room.status !== 'playing' && room.status !== 'in_game') {
            throw new ApiError(400, 'room/not-playing', 'المباراة ليست نشطة حالياً.');
          }

          if (!actorRole) {
            throw new ApiError(
              403,
              'room/not-a-player',
              'فقط المشاركون في المباراة يمكنهم إنهاء السؤال.'
            );
          }

          const aq = room.activeQuestion;
          if (!aq || aq.isWalaKalima || !aq.isTop10 || !aq.top10State) {
            throw new ApiError(
              404,
              'room/no-active-question',
              'لا توجد جولة Top 10 نشطة لإنهائها.'
            );
          }

          if (
            aq.submissionStatus === 'resolved' ||
            aq.isAnswerRevealed ||
            aq.top10State.phase === 'completed' ||
            (room.usedTileKeys || []).includes(aq.tileKey)
          ) {
            throw new ApiError(409, 'room/already-answered', 'تم إنهاء جولة Top 10 بالفعل.');
          }

          if (aq.top10State.phase === 'tiebreaker') {
            throw new ApiError(
              409,
              'room/tiebreaker-active',
              'جولة كسر التعادل قيد اللعب حالياً ولا يمكن إنهاؤها قبل الحسم.'
            );
          }

          const cacheKey = `${code}__${aq.tileKey}__${aq.openedAt}`;
          let secret = secretAnswerCache.get(cacheKey);
          if (
            !secret ||
            !Array.isArray(secret.top10Entries) ||
            secret.top10Entries.length !== 10
          ) {
            const authQ = await resolveAuthoritativeQuestion(aq.questionId, idToken);
            if (!authQ || !Array.isArray(authQ.top10Entries) || authQ.top10Entries.length !== 10) {
              throw new ApiError(
                500,
                'room/missing-answer',
                'تعذر استرجاع قائمة Top 10 المعتمدة من قاعدة البيانات.'
              );
            }
            secret = {
              questionId: authQ.id,
              tileKey: aq.tileKey,
              questionType: authQ.questionType,
              correctAnswer: authQ.correctAnswer,
              acceptedAnswers: authQ.acceptedAnswers,
              explanation: authQ.explanation,
              source: authQ.source,
              points: authQ.points,
              top10Entries: authQ.top10Entries,
              top10Criteria: authQ.top10Criteria,
              top10RelevantDate: authQ.top10RelevantDate,
              top10Tiebreakers: authQ.top10Tiebreakers,
              expiresAt: Date.now() + SECRET_ANSWER_TTL_MS,
            };
            secretAnswerCache.set(cacheKey, secret);
          }

          const now = nextMonotonicTimestamp(room);
          const actorTeamIndex = actorRole === 'host' ? 0 : 1;
          const actorName = getRoleDisplayName(room, actorRole);
          const top10Teams = (room.teams || []).map((t, idx) => ({
            id: t.id,
            name: t.name,
            color: t.color || (idx === 0 ? '#14543D' : '#F07842'),
          }));

          const resEnd = endTop10RoundEarly({
            state: aq.top10State,
            teams: top10Teams,
            actorTeamIndex,
            actorRole,
            actorName,
            authoritativeQuestion: {
              points: aq.points as any,
              top10Entries: secret.top10Entries,
              top10Tiebreakers: secret.top10Tiebreakers,
              source: secret.source || aq.top10State.source || '',
              top10Criteria: secret.top10Criteria || aq.top10State.criteria || '',
              top10RelevantDate: secret.top10RelevantDate || aq.top10State.relevantDate || '',
            },
            now,
          });

          if (resEnd.outcome === 'rejected') {
            throw new ApiError(409, 'room/already-answered', 'تم إنهاء جولة Top 10 بالفعل.');
          }

          // Tied internal scores -> transition cleanly into Tie-Breaker (Rule 6f) while revealing all 10 entries
          if (!resEnd.justCompleted) {
            const timerDurationSec = normalizeQuestionTimerDuration(
              aq.timerDuration ?? room.timerDuration,
              60
            );
            const feedbackMsg = clampActionMessage(
              resEnd.nextState.lastFeedback?.message || 'تم إنهاء السؤال مبكراً وبدأت جولة كسر التعادل.'
            );
            const updatedAq: ActiveQuestionState = {
              ...aq,
              expiresAt: now + timerDurationSec * 1000,
              top10State: resEnd.nextState,
            };
            const tieEvt: RoomEventEntry = {
              id: makeEventId('evt_t10_end_tie'),
              type: 'answer_submitted',
              timestamp: now,
              actorRole,
              actorName,
              tileKey: aq.tileKey,
              subcategoryName: aq.subcategoryName,
              points: aq.points,
              questionText: aq.questionText,
              isCorrect: false,
              message: feedbackMsg,
            };
            return {
              ...room,
              activeQuestion: updatedAq,
              eventLog: appendEventLog(room.eventLog, tieEvt),
              lastActionMessage: feedbackMsg,
              lastActionAt: now,
              updatedAt: now,
            } as unknown as Record<string, unknown>;
          }

          // Clear winner -> stop timer/answers, reveal all 10 entries, and award ORIGINAL tile points ONCE (Rule 6b)
          const winnerTeamIndex =
            typeof resEnd.nextState.winnerTeamIndex === 'number' &&
            resEnd.nextState.winnerTeamIndex >= 0 &&
            resEnd.nextState.winnerTeamIndex < (room.teams || []).length
              ? resEnd.nextState.winnerTeamIndex
              : 0;
          const awardedMainPoints = Number(aq.points || secret.points || 0);
          const nextTeams = (room.teams || []).map((t, idx) =>
            idx === winnerTeamIndex ? { ...t, score: (t.score || 0) + awardedMainPoints } : t
          );
          const nextUsedTileKeys = [...(room.usedTileKeys || []), aq.tileKey];
          const nextRoundUsedQuestionIds = (room.roundUsedQuestionIds || []).includes(aq.questionId)
            ? room.roundUsedQuestionIds
            : [...(room.roundUsedQuestionIds || []), aq.questionId];

          const boardOpenerRole: TurnRole =
            aq.openedByRole === 'host' || aq.openedByRole === 'guest'
              ? aq.openedByRole
              : resolveTurnRole(room);
          const nextTurnRole: TurnRole = boardOpenerRole === 'host' ? 'guest' : 'host';
          const nextTeamIndex = nextTurnRole === 'host' ? 0 : 1;
          const nextTurnNumber = (room.turnNumber || 1) + 1;
          const nextTurnName = getRoleDisplayName(room, nextTurnRole);
          const winnerName =
            resEnd.nextState.winnerTeamName ||
            nextTeams[winnerTeamIndex]?.name ||
            `الفريق ${winnerTeamIndex + 1}`;
          const outcomeData = buildFinalOutcomeUpdate(room, nextTeams, nextUsedTileKeys, now);

          const msg = clampActionMessage(
            `انتهت جولة Top 10 مبكراً (${aq.subcategoryName}) — الفائز: ${winnerName} (+${awardedMainPoints} نقطة رئيسية)! الدور التالي: ${nextTurnName}`
          );

          const resolvedAq: ActiveQuestionState = {
            ...aq,
            correctAnswer: winnerName,
            submissionStatus: 'resolved',
            isAnswerRevealed: true,
            submittedByRole: winnerTeamIndex === 0 ? 'host' : 'guest',
            submittedByName: winnerName,
            submittedAnswer: `إنهاء مبكر لـ Top 10 (${awardedMainPoints} نقطة)`,
            isCorrect: true,
            earnedPoints: awardedMainPoints,
            resolvedAt: now,
            top10State: resEnd.nextState,
          };

          const winEvent: RoomEventEntry = {
            id: makeEventId('evt_t10_end'),
            type: 'answer_submitted',
            timestamp: now,
            actorRole: winnerTeamIndex === 0 ? 'host' : 'guest',
            actorName: winnerName,
            tileKey: aq.tileKey,
            subcategoryName: aq.subcategoryName,
            points: aq.points,
            questionText: aq.questionText,
            correctAnswer: winnerName,
            isCorrect: true,
            earnedPoints: awardedMainPoints,
            nextTurnRole,
            nextTurnName,
            isTop10Summary: true,
            top10WinnerTeamName: winnerName,
            top10InternalScores: resEnd.nextState.internalScores,
            message: msg,
          };

          let nextLog = resolveTurnInEventLog(room.eventLog, winEvent);
          if (outcomeData.finishEvent) {
            nextLog = appendEventLog(nextLog, outcomeData.finishEvent);
          }
          secretAnswerCache.delete(cacheKey);

          return {
            ...room,
            teams: nextTeams,
            usedTileKeys: nextUsedTileKeys,
            roundUsedQuestionIds: nextRoundUsedQuestionIds,
            activeQuestion: resolvedAq,
            activeTurnRole: nextTurnRole,
            activeTeamIndex: nextTeamIndex,
            turnNumber: nextTurnNumber,
            lastResolvedTurn: winEvent,
            eventLog: nextLog,
            status: outcomeData.isGameFinished ? 'finished' : 'playing',
            winnerTeamId: outcomeData.winnerTeamId,
            winnerTeamName: outcomeData.winnerTeamName,
            winnerScore: outcomeData.winnerScore,
            ...(outcomeData.expireAt ? { expireAt: outcomeData.expireAt } : {}),
            lastActionMessage: clampActionMessage(
              outcomeData.finishEvent ? outcomeData.finishEvent.message : msg
            ),
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    if (updatedRoom.status === 'finished' || updatedRoom.status === 'completed') {
      await syncPublicRoomListing(updatedRoom, idToken);
    }

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر إنهاء سؤال Top 10.', {
      endpoint: '/api/online-rooms/:code/end-top10',
      actorRole: traceActorRole,
    });
  }
}

export async function handleDismissResolvedQuestion(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const role = resolveActorRole(room, user.uid);
          if (role) traceActorRole = role;
          else if (room.spectators?.[user.uid]) traceActorRole = 'spectator';

          if (!role) {
            throw new ApiError(403, 'room/not-a-player', 'أنت لست لاعباً في هذه الغرفة.');
          }
          if (!room.activeQuestion) return null;
          if (!room.activeQuestion.isWalaKalima && room.activeQuestion.submissionStatus !== 'resolved') {
            throw new ApiError(
              400,
              'room/question-not-resolved',
              'لا يمكن إغلاق نافذة السؤال قبل إرسال الإجابة أو تخطيها.'
            );
          }
          return {
            ...room,
            activeQuestion: null,
            updatedAt: nextMonotonicTimestamp(room),
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر العودة للوحة.', {
      endpoint: '/api/online-rooms/:code/dismiss-result',
      actorRole: traceActorRole,
    });
  }
}

export async function handleWalaKalimaSyncState(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const questionPayload = body.activeQuestion as ActiveQuestionState | null | undefined;

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const actorRole = resolveActorRole(room, user.uid);
          if (actorRole) traceActorRole = actorRole;
          else if (room.spectators?.[user.uid]) traceActorRole = 'spectator';

          if (room.status !== 'playing' && room.status !== 'in_game') {
            throw new ApiError(400, 'room/not-playing', 'المباراة ليست نشطة حالياً.');
          }
          const activeRole = resolveTurnRole(room);
          if (!actorRole || actorRole !== activeRole) {
            throw new ApiError(403, 'room/not-your-turn', 'الدور ليس لك الآن.');
          }
          const now = nextMonotonicTimestamp(room);
          if (!questionPayload || typeof questionPayload !== 'object') {
            return {
              ...room,
              activeQuestion: null,
              updatedAt: now,
            } as unknown as Record<string, unknown>;
          }

          const rawMeta =
            questionPayload.walaKalimaMeta && typeof questionPayload.walaKalimaMeta === 'object'
              ? questionPayload.walaKalimaMeta
              : null;
          const allowedWkStatuses = new Set(['waiting_scan', 'active', 'finished', 'expired', 'cancelled']);
          const allowedEndReasons = new Set(['correct_guess', 'time_up', 'completed_all', 'player_finished', 'host_ended']);

          const sanitizedActiveQuestion: ActiveQuestionState = {
            tileKey: String(questionPayload.tileKey || '').trim().slice(0, 160),
            questionId: String(questionPayload.questionId || '').trim().slice(0, 128),
            subcategoryId: String(questionPayload.subcategoryId || '').trim().slice(0, 128),
            subcategoryName: String(questionPayload.subcategoryName || 'ولا كلمة').trim().slice(0, 100),
            category: String(questionPayload.category || 'ولا كلمة').trim().slice(0, 100),
            points: Math.max(0, Math.min(2000, Math.round(Number(questionPayload.points || 0)))),
            difficulty: String(questionPayload.difficulty || 'متوسط').trim().slice(0, 30),
            questionText: String(questionPayload.questionText || '').trim().slice(0, 600),
            correctAnswer: '',
            isAnswerRevealed: Boolean(questionPayload.isAnswerRevealed),
            openedAt: Number.isFinite(Number(questionPayload.openedAt))
              ? Number(questionPayload.openedAt)
              : now,
            openedByHostId: user.uid,
            openedByRole: actorRole,
            openedByUid: user.uid,
            openedByName: getRoleDisplayName(room, actorRole),
            isWalaKalima: true,
            ...(rawMeta
              ? {
                  walaKalimaMeta: {
                    sessionId: String(rawMeta.sessionId || '').trim().slice(0, 128),
                    ...(typeof rawMeta.qrPath === 'string' && rawMeta.qrPath.startsWith('/')
                      ? { qrPath: rawMeta.qrPath.slice(0, 500) }
                      : {}),
                    teamId: String(rawMeta.teamId || '').trim().slice(0, 64),
                    teamName: String(rawMeta.teamName || '').trim().slice(0, 80),
                    playerName: String(rawMeta.playerName || '').trim().slice(0, 80),
                    contentTypeLabel: String(rawMeta.contentTypeLabel || '').trim().slice(0, 80),
                    status: allowedWkStatuses.has(String(rawMeta.status))
                      ? (rawMeta.status as NonNullable<ActiveQuestionState['walaKalimaMeta']>['status'])
                      : 'waiting_scan',
                    correctCount: Math.max(0, Math.min(100, Math.round(Number(rawMeta.correctCount || 0)))),
                    skippedCount: Math.max(0, Math.min(100, Math.round(Number(rawMeta.skippedCount || 0)))),
                    ...(rawMeta.maxSkips !== undefined
                      ? { maxSkips: Math.max(0, Math.min(100, Math.round(Number(rawMeta.maxSkips || 0)))) }
                      : {}),
                    ...(rawMeta.remainingSkips !== undefined
                      ? { remainingSkips: Math.max(0, Math.min(100, Math.round(Number(rawMeta.remainingSkips || 0)))) }
                      : {}),
                    ...(rawMeta.pointsPerCorrectWord !== undefined
                      ? { pointsPerCorrectWord: Math.max(0, Math.min(2000, Math.round(Number(rawMeta.pointsPerCorrectWord || 0)))) }
                      : {}),
                    earnedPoints: Math.max(0, Math.min(2000, Math.round(Number(rawMeta.earnedPoints || 0)))),
                    totalWords: Math.max(0, Math.min(200, Math.round(Number(rawMeta.totalWords || 0)))),
                    timerSeconds: Math.max(5, Math.min(600, Math.round(Number(rawMeta.timerSeconds || 60)))),
                    startedAt: Number.isFinite(Number(rawMeta.startedAt)) ? Number(rawMeta.startedAt) : null,
                    expiresAt: Number.isFinite(Number(rawMeta.expiresAt)) ? Number(rawMeta.expiresAt) : null,
                    ...(Number.isFinite(Number(rawMeta.serverNow)) ? { serverNow: Number(rawMeta.serverNow) } : {}),
                    endReason:
                      rawMeta.endReason && allowedEndReasons.has(String(rawMeta.endReason))
                        ? (rawMeta.endReason as NonNullable<ActiveQuestionState['walaKalimaMeta']>['endReason'])
                        : null,
                  },
                }
              : {}),
          };

          if (!sanitizedActiveQuestion.tileKey) {
            throw new ApiError(400, 'room/invalid-tile', 'مفتاح خانة الجولة مطلوب.');
          }

          return {
            ...room,
            activeQuestion: sanitizedActiveQuestion,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر مزامنة جولة ولا كلمة.', {
      endpoint: '/api/online-rooms/:code/wala-kalima-sync',
      actorRole: traceActorRole,
    });
  }
}

export async function handleWalaKalimaCommit(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const tileKey = String(body.tileKey || '').trim();
    const sessionId = String(body.sessionId || '').trim();
    const earnedPoints = Math.max(0, Math.min(2000, Math.floor(Number(body.earnedPoints || 0))));

    if (!tileKey) {
      throw new ApiError(400, 'room/invalid-tile', 'مفتاح الخانة مطلوب.');
    }

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const actorRole = resolveActorRole(room, user.uid);
          if (actorRole) traceActorRole = actorRole;
          else if (room.spectators?.[user.uid]) traceActorRole = 'spectator';

          if (room.status !== 'playing' && room.status !== 'in_game') {
            throw new ApiError(400, 'room/not-playing', 'المباراة ليست نشطة حالياً.');
          }
          const activeRole = resolveTurnRole(room);
          if (!actorRole || actorRole !== activeRole) {
            throw new ApiError(403, 'room/not-your-turn', 'الدور ليس لك الآن.');
          }
          if ((room.usedTileKeys || []).includes(tileKey)) {
            return null;
          }

          const teamIdx = actorRole === 'host' ? 0 : 1;
          const nextTeams = (room.teams || []).map((t, idx) =>
            idx === teamIdx ? { ...t, score: (t.score || 0) + earnedPoints } : t
          );

          const nextUsedTileKeys = [...(room.usedTileKeys || []), tileKey];
          const nextRoundUsedQuestionIds = sessionId && !(room.roundUsedQuestionIds || []).includes(sessionId)
            ? [...(room.roundUsedQuestionIds || []), sessionId]
            : room.roundUsedQuestionIds || [];

          const nextTurnRole: TurnRole = actorRole === 'host' ? 'guest' : 'host';
          const nextTeamIndex = nextTurnRole === 'host' ? 0 : 1;
          const nextTurnNumber = (room.turnNumber || 1) + 1;
          const actorName = getRoleDisplayName(room, actorRole);
          const nextTurnName = getRoleDisplayName(room, nextTurnRole);
          const now = nextMonotonicTimestamp(room);

          const outcomeData = buildFinalOutcomeUpdate(room, nextTeams, nextUsedTileKeys, now);
          const msg = clampActionMessage(
            earnedPoints > 0
              ? `أتمّ ${actorName} جولة ولا كلمة وحصد +${earnedPoints} نقطة! انتقل الدور إلى ${nextTurnName}`
              : `أتمّ ${actorName} جولة ولا كلمة دون نقاط. انتقل الدور إلى ${nextTurnName}`
          );

          const wkEvent: RoomEventEntry = {
            id: makeEventId('evt_wk'),
            type: 'answer_submitted',
            timestamp: now,
            actorRole,
            actorName,
            tileKey,
            subcategoryName:
              room.activeQuestion?.subcategoryName ||
              room.activeQuestion?.walaKalimaMeta?.contentTypeLabel ||
              'ولا كلمة',
            points: earnedPoints,
            questionText: 'جولة تمثيل ولا كلمة (QR)',
            submittedAnswer: `${earnedPoints} نقطة`,
            correctAnswer: earnedPoints > 0 ? 'مكتملة' : 'دون نقاط',
            isCorrect: earnedPoints > 0,
            earnedPoints,
            nextTurnRole,
            nextTurnName,
            message: msg,
          };

          let nextLog = resolveTurnInEventLog(room.eventLog, wkEvent);
          if (outcomeData.finishEvent) {
            nextLog = appendEventLog(nextLog, outcomeData.finishEvent);
          }

          return {
            ...room,
            teams: nextTeams,
            usedTileKeys: nextUsedTileKeys,
            roundUsedQuestionIds: nextRoundUsedQuestionIds,
            activeQuestion: null,
            activeTurnRole: nextTurnRole,
            activeTeamIndex: nextTeamIndex,
            turnNumber: nextTurnNumber,
            lastResolvedTurn: wkEvent,
            eventLog: nextLog,
            status: outcomeData.isGameFinished ? 'finished' : 'playing',
            winnerTeamId: outcomeData.winnerTeamId,
            winnerTeamName: outcomeData.winnerTeamName,
            winnerScore: outcomeData.winnerScore,
            ...(outcomeData.expireAt ? { expireAt: outcomeData.expireAt } : {}),
            lastActionMessage: clampActionMessage(
              outcomeData.finishEvent ? outcomeData.finishEvent.message : msg
            ),
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    if (updatedRoom.status === 'finished' || updatedRoom.status === 'completed') {
      await syncPublicRoomListing(updatedRoom, idToken);
    }

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر اعتماد نتيجة ولا كلمة.', {
      endpoint: '/api/online-rooms/:code/wala-kalima-commit',
      actorRole: traceActorRole,
    });
  }
}

export async function handleFinishOnlineMatch(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const actorRole = resolveActorRole(room, user.uid);
          if (actorRole) traceActorRole = actorRole;
          else if (room.spectators?.[user.uid]) traceActorRole = 'spectator';

          const hostUid = room.hostUid || room.hostId;
          if (user.uid !== hostUid) {
            throw new ApiError(403, 'room/host-only', 'المضيف فقط يملك صلاحية إنهاء المباراة.');
          }
          clearRoomSecretAnswers(code);
          if (room.status === 'finished' || room.status === 'completed') {
            return null;
          }
          const now = nextMonotonicTimestamp(room);
          const outcome = evaluateMatchOutcome(room.teams || []);
          const msg = clampActionMessage(
            outcome.isZeroScore
              ? 'أنهى المضيف المباراة بدون نقاط مسجلة'
              : outcome.isTie
              ? 'انتهت المباراة بالتعادل بين المضيف والضيف!'
              : `انتهت المباراة! مبروك الفوز لـ ${outcome.winnerTeamName} 🏆`
          );

          return {
            ...room,
            status: 'finished',
            activeQuestion: null,
            winnerTeamId: outcome.winnerTeamId,
            winnerTeamName: outcome.winnerTeamName,
            winnerScore: outcome.topScore,
            expireAt: computeFinishedExpireAt(now),
            eventLog: appendEventLog(room.eventLog, {
              id: makeEventId('evt_fin'),
              type: 'match_finished',
              timestamp: now,
              actorRole: 'host',
              actorName: getRoleDisplayName(room, 'host'),
              message: msg,
            }),
            lastActionMessage: msg,
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    await syncPublicRoomListing(updatedRoom, idToken);
    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر إنهاء المباراة.', {
      endpoint: '/api/online-rooms/:code/finish',
      actorRole: traceActorRole,
    });
  }
}

export async function handleRestartOnlineMatch(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const actorRole = resolveActorRole(room, user.uid);
          if (actorRole) traceActorRole = actorRole;
          else if (room.spectators?.[user.uid]) traceActorRole = 'spectator';

          const hostUid = room.hostUid || room.hostId;
          if (user.uid !== hostUid) {
            throw new ApiError(403, 'room/host-only', 'المضيف فقط يملك صلاحية إعادة بدء الجولة.');
          }
          clearRoomSecretAnswers(code);
          const now = nextMonotonicTimestamp(room);
          const resetTeams = (room.teams || []).map((t) => ({ ...t, score: 0 }));
          const hasGuest = Boolean(room.guestUid || room.guestId) || Object.keys(room.players || {}).length >= 2;
          const hostName = getRoleDisplayName(room, 'host');
          const msg = clampActionMessage(
            `أعاد المضيف ${hostName} تشغيل الغرفة لجولة جديدة! اختاروا الفئات وأكّدوها`
          );

          return {
            ...room,
            status: hasGuest ? 'selecting_categories' : 'waiting_for_opponent',
            teams: resetTeams,
            usedTileKeys: [],
            roundUsedQuestionIds: [],
            selectedSubcategoryIds: [],
            teamSubcategoryIds: {
              team_1: [],
              team_2: [],
            },
            categoryConfirmations: {
              host: false,
              guest: false,
            },
            activeQuestion: null,
            lastResolvedTurn: null,
            reactions: [],
            activeTurnRole: 'host',
            activeTeamIndex: 0,
            turnNumber: 1,
            winnerTeamId: null,
            winnerTeamName: null,
            winnerScore: 0,
            lifelineUsage: {},
            expireAt: null,
            eventLog: appendEventLog([], {
              id: makeEventId('evt_restart'),
              type: 'match_restarted',
              timestamp: now,
              actorRole: 'host',
              actorName: hostName,
              message: msg,
            }),
            lastActionMessage: msg,
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    await syncPublicRoomListing(updatedRoom, idToken);
    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر إعادة بدء المباراة.', {
      endpoint: '/api/online-rooms/:code/restart',
      actorRole: traceActorRole,
    });
  }
}

export async function handleClaimHostRole(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const currentHostUid = room.hostUid || room.hostId;
          const candidate = room.players?.[user.uid];
          if (candidate) {
            traceActorRole = candidate.isHost ? 'host' : 'guest';
          } else if (room.spectators?.[user.uid]) {
            traceActorRole = 'spectator';
          }
          if (!candidate) {
            throw new ApiError(403, 'room/not-a-player', 'أنت لست لاعباً في هذه الغرفة.');
          }
          const currentHost = room.players?.[currentHostUid];
          const now = nextMonotonicTimestamp(room);
          const isStale =
            !currentHost ||
            currentHost.connectionStatus === 'offline' ||
            now - (currentHost.lastSeen || 0) > HOST_STALE_THRESHOLD_MS;

          if (!isStale && currentHostUid !== user.uid) {
            throw new ApiError(
              409,
              'room/host-still-active',
              'المضيف الحالي لا يزال متصلاً.'
            );
          }

          if (currentHostUid === user.uid) return null;

          const prevTeams = room.teams || [];
          const swappedTeams =
            prevTeams.length >= 2
              ? [
                  { ...prevTeams[1], id: 'team_1' },
                  { ...prevTeams[0], id: 'team_2' },
                ]
              : prevTeams;

          const prevSubs = room.teamSubcategoryIds || {};
          const swappedSubs = {
            team_1: prevSubs.team_2 || [],
            team_2: prevSubs.team_1 || [],
          };

          const prevLifelineIds =
            room.teamLifelineIds && typeof room.teamLifelineIds === 'object'
              ? room.teamLifelineIds
              : undefined;
          const swappedLifelineIds = prevLifelineIds
            ? {
                team_1: prevLifelineIds.team_2 || [],
                team_2: prevLifelineIds.team_1 || [],
              }
            : undefined;

          const prevLifelineUsage =
            room.lifelineUsage && typeof room.lifelineUsage === 'object'
              ? room.lifelineUsage
              : undefined;
          const swappedLifelineUsage = prevLifelineUsage
            ? {
                ...(prevLifelineUsage.team_2 ? { team_1: prevLifelineUsage.team_2 } : {}),
                ...(prevLifelineUsage.team_1 ? { team_2: prevLifelineUsage.team_1 } : {}),
              }
            : undefined;

          const swappedConfirmations = {
            host: Boolean(room.categoryConfirmations?.guest),
            guest: Boolean(room.categoryConfirmations?.host),
          };

          const prevRole = resolveTurnRole(room);
          const nextRole: TurnRole = prevRole === 'host' ? 'guest' : 'host';

          const nextPlayers = { ...(room.players || {}) };
          if (currentHost) {
            nextPlayers[currentHostUid] = {
              ...currentHost,
              isHost: false,
              teamId: 'team_2',
            };
          }
          nextPlayers[user.uid] = {
            ...candidate,
            isHost: true,
            teamId: 'team_1',
            connectionStatus: 'online',
            lastSeen: now,
          };

          const msg = clampActionMessage(
            `انتقلت صلاحية إدارة الغرفة إلى ${candidate.name} بعد انقطاع المضيف السابق`
          );
          return {
            ...room,
            hostId: user.uid,
            hostUid: user.uid,
            hostName: candidate.name,
            guestId: currentHostUid,
            guestUid: currentHostUid,
            guestName: currentHost?.name || room.hostName,
            teams: swappedTeams,
            teamSubcategoryIds: swappedSubs,
            ...(swappedLifelineIds ? { teamLifelineIds: swappedLifelineIds } : {}),
            ...(swappedLifelineUsage ? { lifelineUsage: swappedLifelineUsage } : {}),
            categoryConfirmations: swappedConfirmations,
            activeTurnRole: nextRole,
            activeTeamIndex: nextRole === 'host' ? 0 : 1,
            hostLastSeen: now,
            players: nextPlayers,
            lastActionMessage: msg,
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    await syncPublicRoomListing(updatedRoom, idToken);
    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر نقل صلاحية المضيف.', {
      endpoint: '/api/online-rooms/:code/claim-host',
      actorRole: traceActorRole,
    });
  }
}

export async function handleSendRoomReaction(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);

    const hasCustomFreeText =
      (typeof body.text === 'string' && body.text.trim().length > 0) ||
      (typeof body.message === 'string' && body.message.trim().length > 0) ||
      (typeof body.customMessage === 'string' && body.customMessage.trim().length > 0);
    if (hasCustomFreeText) {
      throw new ApiError(
        400,
        'room/invalid-reaction',
        'يُسمح فقط بالتفاعلات والرسائل الجاهزة المعتمدة في المباراة.'
      );
    }

    const reaction = getMatchReactionById(String(body.reactionId || ''));
    if (!reaction) {
      throw new ApiError(
        400,
        'room/invalid-reaction',
        'رمز التفاعل المطلوب غير معتمد.'
      );
    }

    const limiterKey = `${code}:${user.uid}`;
    const nowPre = Date.now();
    const cachedRate = reactionRateLimiter.get(limiterKey);
    if (cachedRate) {
      const recentWindow = cachedRate.timestamps.filter((t) => nowPre - t < REACTION_WINDOW_MS);
      cachedRate.timestamps = recentWindow;
      if (cachedRate.lastSentAt && nowPre - cachedRate.lastSentAt < REACTION_MIN_COOLDOWN_MS) {
        const retryAfterMs = REACTION_MIN_COOLDOWN_MS - (nowPre - cachedRate.lastSentAt);
        throw new ApiError(
          429,
          'room/reaction-rate-limited',
          'الرجاء الانتظار لحظة قبل إرسال تفاعل جديد.',
          retryAfterMs
        );
      }
      if (
        cachedRate.lastReactionId === reaction.id &&
        cachedRate.lastSentAt &&
        nowPre - cachedRate.lastSentAt < REACTION_DUPLICATE_COOLDOWN_MS
      ) {
        const retryAfterMs = REACTION_DUPLICATE_COOLDOWN_MS - (nowPre - cachedRate.lastSentAt);
        throw new ApiError(
          429,
          'room/reaction-rate-limited',
          'يرجى الانتظار قليلاً قبل تكرار نفس التفاعل.',
          retryAfterMs
        );
      }
      if (recentWindow.length >= REACTION_MAX_PER_WINDOW) {
        const retryAfterMs = Math.max(1000, REACTION_WINDOW_MS - (nowPre - recentWindow[0]));
        throw new ApiError(
          429,
          'room/reaction-rate-limited',
          'أرسلت عدة تفاعلات متتالية. خفّف الوتيرة قليلاً.',
          retryAfterMs
        );
      }
    }

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          if (room.status === 'finished' || room.status === 'completed') {
            throw new ApiError(
              400,
              'room/finished',
              'انتهت المباراة في هذه الغرفة ولم تعد التفاعلات متاحة.'
            );
          }

          const playerRole = resolveActorRole(room, user.uid);
          const spectatorRecord = room.spectators?.[user.uid];
          let senderRole: MatchReactionSenderRole | null = null;
          let senderName = '';

          if (playerRole) {
            senderRole = playerRole;
            senderName = getRoleDisplayName(room, playerRole);
            traceActorRole = playerRole;
          } else if (spectatorRecord) {
            senderRole = 'spectator';
            senderName = String(spectatorRecord.name || 'مشاهد').trim().slice(0, 60) || 'مشاهد';
            traceActorRole = 'spectator';
          }

          if (!senderRole) {
            throw new ApiError(
              403,
              'room/not-a-member',
              'التفاعلات متاحة لأعضاء الغرفة والمشاهدين فيها فقط.'
            );
          }

          const now = nextMonotonicTimestamp(room);
          const existingReactions: RoomReactionEntry[] = Array.isArray(room.reactions)
            ? room.reactions
            : [];
          const myExisting = existingReactions.filter((r) => r.senderUid === user.uid);
          const myLatest = myExisting.length > 0 ? myExisting[myExisting.length - 1] : null;
          if (myLatest && now - Number(myLatest.timestamp || 0) < REACTION_MIN_COOLDOWN_MS) {
            const retryAfterMs = REACTION_MIN_COOLDOWN_MS - (now - Number(myLatest.timestamp || 0));
            throw new ApiError(
              429,
              'room/reaction-rate-limited',
              'الرجاء الانتظار لحظة قبل إرسال تفاعل جديد.',
              retryAfterMs
            );
          }
          if (
            myLatest &&
            myLatest.reactionId === reaction.id &&
            now - Number(myLatest.timestamp || 0) < REACTION_DUPLICATE_COOLDOWN_MS
          ) {
            const retryAfterMs =
              REACTION_DUPLICATE_COOLDOWN_MS - (now - Number(myLatest.timestamp || 0));
            throw new ApiError(
              429,
              'room/reaction-rate-limited',
              'يرجى الانتظار قليلاً قبل تكرار نفس التفاعل.',
              retryAfterMs
            );
          }
          const myWindowEntries = myExisting.filter(
            (r) => now - Number(r.timestamp || 0) < REACTION_WINDOW_MS
          );
          if (myWindowEntries.length >= REACTION_MAX_PER_WINDOW) {
            const retryAfterMs = Math.max(
              1000,
              REACTION_WINDOW_MS - (now - Number(myWindowEntries[0].timestamp || 0))
            );
            throw new ApiError(
              429,
              'room/reaction-rate-limited',
              'أرسلت عدة تفاعلات متتالية. خفّف الوتيرة قليلاً.',
              retryAfterMs
            );
          }

          const newReaction: RoomReactionEntry = {
            id: makeEventId('react'),
            reactionId: reaction.id,
            kind: reaction.kind,
            text: reaction.label,
            senderUid: user.uid,
            senderName,
            senderRole,
            timestamp: now,
          };

          const boundedReactions = [...existingReactions, newReaction].slice(-MAX_ROOM_REACTIONS);

          const prevTimestamps = (reactionRateLimiter.get(limiterKey)?.timestamps || []).filter(
            (t) => now - t < REACTION_WINDOW_MS
          );
          reactionRateLimiter.set(limiterKey, {
            timestamps: [...prevTimestamps, now],
            lastReactionId: reaction.id,
            lastSentAt: now,
          });

          return {
            ...room,
            reactions: boundedReactions,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر إرسال التفاعل.', {
      endpoint: '/api/online-rooms/:code/react',
      actorRole: traceActorRole,
    });
  }
}

const SERVER_SEED_HINTS_BY_QID = new Map(
  ASSISTANT_SEED_HINTS.map((item) => [item.questionId, item.hintText])
);

function buildServerAnswerHint(correctAnswer: string): string {
  return buildBasicStructureHint(correctAnswer);
}

export async function handleSelectTeamLifelines(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const rawIds = Array.isArray(body.lifelineIds) ? body.lifelineIds : [];
    const requestedIds = Array.from(
      new Set(
        rawIds
          .map((x) => String(x || '').trim().slice(0, 64))
          .filter(Boolean)
      )
    );
    if (requestedIds.length > 3) {
      throw new ApiError(400, 'lifeline/max-three', 'يمكن اختيار 3 مساعدات كحد أقصى لكل فريق.');
    }

    const settingsRes = await firestoreGetDoc<{
      enabled?: boolean;
      items?: Array<{ id: string; modeScope?: string; isActive?: boolean }>;
    }>('settings', 'lifelines', idToken).catch(() => null);
    const settingsDoc = settingsRes?.exists ? settingsRes.data : null;
    if (settingsDoc?.enabled === false) {
      throw new ApiError(400, 'lifeline/disabled', 'نظام المساعدات غير مفعّل حالياً.');
    }
    const baseItems =
      Array.isArray(settingsDoc?.items) && settingsDoc.items.length > 0
        ? settingsDoc.items
        : DEFAULT_SIX_LIFELINES;
    const seenIds = new Set(baseItems.map((i) => i && i.id).filter(Boolean));
    const sourceItems = [
      ...baseItems,
      ...NEW_TACTICAL_LIFELINES.filter((d) => !seenIds.has(d.id)),
    ];
    const validIds = new Set(
      sourceItems
        .filter((i) => i && i.isActive !== false && i.modeScope !== 'local_only')
        .map((i) => i.id)
    );
    const cleanIds = requestedIds.filter((id) => validIds.has(id));
    if (cleanIds.length !== requestedIds.length) {
      throw new ApiError(400, 'lifeline/invalid-selection', 'إحدى المساعدات المختارة غير متاحة للأونلاين.');
    }

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          if (
            room.status === 'playing' ||
            room.status === 'in_game' ||
            room.status === 'finished' ||
            room.status === 'completed'
          ) {
            throw new ApiError(
              400,
              'room/lifelines-locked',
              'لا يمكن تعديل المساعدات بعد بدء المباراة.'
            );
          }
          const role = resolveActorRole(room, user.uid);
          if (!role) {
            traceActorRole = room.spectators?.[user.uid] ? 'spectator' : 'unknown';
            throw new ApiError(403, 'room/not-a-player', 'أنت لست لاعباً في هذه الغرفة.');
          }
          traceActorRole = role;
          const myTeamId =
            role === 'host'
              ? room.teams?.[0]?.id || 'team_1'
              : room.teams?.[1]?.id || 'team_2';
          const prevMap =
            room.teamLifelineIds && typeof room.teamLifelineIds === 'object'
              ? room.teamLifelineIds
              : {};
          const now = nextMonotonicTimestamp(room);
          return {
            ...room,
            teamLifelineIds: {
              ...prevMap,
              [myTeamId]: cleanIds,
            },
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر حفظ اختيارات المساعدات.', {
      endpoint: '/api/online-rooms/:code/select-lifelines',
      actorRole: traceActorRole,
    });
  }
}

export async function handleUseLifeline(req: Request, res: Response): Promise<void> {
  let traceActorRole: 'host' | 'guest' | 'spectator' | 'unknown' = 'unknown';
  try {
    const { user, idToken } = await requireAuthenticatedUser(req);
    const code = parseRoomCode(String(req.params.code || ''));
    const body = getBodyObject(req);
    const lifelineId = String(body.lifelineId || '').trim().slice(0, 64);
    if (!lifelineId) {
      throw new ApiError(400, 'lifeline/missing-id', 'معرّف المساعدة مطلوب.');
    }

    const settingsRes = await firestoreGetDoc<{
      enabled?: boolean;
      maxPerQuestion?: number;
      items?: Array<{
        id: string;
        name: string;
        effectType: string;
        effectValue?: number;
        usesPerTeam?: number;
        iconKey?: string;
        colorHex?: string;
        modeScope?: string;
        isActive?: boolean;
      }>;
    }>('settings', 'lifelines', idToken).catch(() => null);

    const settingsDoc = settingsRes?.exists ? settingsRes.data : null;
    if (settingsDoc?.enabled === false) {
      throw new ApiError(400, 'lifeline/disabled', 'نظام المساعدات غير مفعّل حالياً.');
    }
    const baseItems =
      Array.isArray(settingsDoc?.items) && settingsDoc.items.length > 0
        ? settingsDoc.items
        : DEFAULT_SIX_LIFELINES;
    const seenIds = new Set(baseItems.map((i) => i && i.id).filter(Boolean));
    const seenTypes = new Set(baseItems.map((i) => i && (i as { effectType?: string }).effectType).filter(Boolean));
    const sourceItems = [
      ...baseItems,
      ...NEW_TACTICAL_LIFELINES.filter((d) => !seenIds.has(d.id) && !seenTypes.has(d.effectType)),
    ];
    const lifeline = sourceItems.find((i) => i && i.id === lifelineId && i.isActive !== false);
    if (!lifeline) {
      throw new ApiError(404, 'lifeline/not-found', 'المساعدة المطلوبة غير متاحة أو تم إيقافها.');
    }
    if (lifeline.modeScope === 'local_only') {
      throw new ApiError(400, 'lifeline/local-only', 'هذه المساعدة مخصصة للعب المحلي فقط.');
    }

    const maxPerQuestion = Math.max(1, Math.min(5, Math.round(Number(settingsDoc?.maxPerQuestion) || 2)));

    const updatedRoom = await withRoomLock(code, async () => {
      const result = await runRoomCasTransaction<Record<string, unknown>>({
        roomCode: code,
        idToken,
        mutator: async (raw) => {
          const room = raw as unknown as OnlineGameRoom;
          const actorRole = resolveActorRole(room, user.uid);
          if (actorRole) traceActorRole = actorRole;
          if (!actorRole) {
            throw new ApiError(403, 'room/not-a-player', 'أنت لست لاعباً في هذه الغرفة.');
          }
          if (room.status !== 'playing' && room.status !== 'in_game') {
            throw new ApiError(400, 'room/not-playing', 'المباراة ليست نشطة.');
          }
          const activeRole = resolveTurnRole(room);
          if (actorRole !== activeRole) {
            throw new ApiError(403, 'room/not-your-turn', 'يمكن استخدام المساعدة في دورك فقط.');
          }
          const aq = room.activeQuestion;
          if (!aq || aq.isWalaKalima || aq.isTop10 || aq.submissionStatus === 'resolved' || aq.isAnswerRevealed) {
            throw new ApiError(400, 'lifeline/no-active-question', 'لا يوجد سؤال نشط يمكن تطبيق المساعدة عليه.');
          }

          const teamIdx = actorRole === 'host' ? 0 : 1;
          const teamId = room.teams?.[teamIdx]?.id || (actorRole === 'host' ? 'team_1' : 'team_2');
          const pickedForTeam = room.teamLifelineIds?.[teamId];
          if (Array.isArray(pickedForTeam) && pickedForTeam.length > 0 && !pickedForTeam.includes(lifeline.id)) {
            throw new ApiError(400, 'lifeline/not-selected', 'هذه المساعدة ليست ضمن اختيارات فريقك الثلاث.');
          }
          const prevUsage = room.lifelineUsage || {};
          const prevTeamUsage = prevUsage[teamId] || {};
          const usedCount = Math.max(0, Math.round(Number(prevTeamUsage[lifeline.id]) || 0));
          // Single-use per match per team
          if (usedCount >= 1) {
            throw new ApiError(400, 'lifeline/exhausted', 'تم استخدام هذه المساعدة بالفعل (مرة واحدة فقط في المباراة).');
          }

          const existingEffects = Array.isArray(aq.activeLifelines) ? aq.activeLifelines : [];
          if (existingEffects.some((e) => e.effectType === 'block' && e.teamId !== teamId)) {
            throw new ApiError(
              403,
              'lifeline/blocked',
              'قام الفريق المنافس بتفعيل «بلوك» ولا يمكنك استخدام المساعدات في هذا السؤال.'
            );
          }
          if (existingEffects.length >= maxPerQuestion) {
            throw new ApiError(400, 'lifeline/question-limit', 'وصلت للحد الأقصى للمساعدات في هذا السؤال.');
          }
          if (existingEffects.some((e) => e.lifelineId === lifeline.id)) {
            throw new ApiError(400, 'lifeline/already-active', 'تم تفعيل هذه المساعدة بالفعل في هذا السؤال.');
          }

          const now = nextMonotonicTimestamp(room);
          const actorName = getRoleDisplayName(room, actorRole);
          const nextUsage = {
            ...prevUsage,
            [teamId]: {
              ...prevTeamUsage,
              [lifeline.id]: usedCount + 1,
            },
          };

          const rawVal = Number(lifeline.effectValue);
          const effectValue =
            lifeline.effectType === 'double_points'
              ? Math.max(1.5, Math.min(4, Number.isFinite(rawVal) ? rawVal : 2))
              : Math.max(0, Math.min(500, Number.isFinite(rawVal) ? Math.round(rawVal) : 1));

          const newEffect: Record<string, unknown> = {
            lifelineId: lifeline.id,
            name: String(lifeline.name || '').slice(0, 48),
            effectType: lifeline.effectType,
            effectValue,
            teamId,
            appliedAt: now,
            colorHex: lifeline.colorHex || '#14543D',
            iconKey: lifeline.iconKey || 'sparkles',
          };

          let nextExpiresAt = aq.expiresAt;
          let nextTimerDuration = aq.timerDuration;
          let actionMsg = `فعّل ${actorName} مساعدة «${lifeline.name}»!`;

          if (lifeline.effectType === 'extra_time') {
            const addSec = Math.max(5, Math.min(120, effectValue || 20));
            const baseExp = typeof aq.expiresAt === 'number' && aq.expiresAt > now ? aq.expiresAt : now;
            nextExpiresAt = baseExp + addSec * 1000;
            nextTimerDuration = (Number(aq.timerDuration) || Number(room.timerDuration) || 60) + addSec;
            actionMsg = `فعّل ${actorName} «${lifeline.name}» وأضاف +${addSec} ثانية!`;
          } else if (lifeline.effectType === 'freeze_timer') {
            nextExpiresAt = now + 10 * 60 * 1000;
            actionMsg = `جمّد ${actorName} المؤقت باستخدام «${lifeline.name}»!`;
          } else if (lifeline.effectType === 'hint') {
            let approvedHintText = '';
            let defaultStatus: 'pending' | 'approved' = 'pending';
            let explicitOverride: { questionId?: string; hintText?: string; status?: string } | undefined;
            try {
              const hintsRes = await firestoreGetDoc<{
                defaultStatus?: string;
                items?: Array<{ questionId?: string; hintText?: string; status?: string }>;
              }>('settings', 'hints', idToken).catch(() => null);
              if (hintsRes?.exists) {
                defaultStatus = hintsRes.data?.defaultStatus === 'approved' ? 'approved' : 'pending';
                const hintItems = Array.isArray(hintsRes.data?.items)
                  ? hintsRes.data.items
                  : [];
                explicitOverride = hintItems.find((h) => h && h.questionId === aq.questionId);
                if (explicitOverride?.status === 'approved' && explicitOverride.hintText) {
                  approvedHintText = String(explicitOverride.hintText).trim().slice(0, 140);
                }
              }
            } catch {
              // fallback to simple generated hint
            }

            if (approvedHintText) {
              newEffect.hintText = approvedHintText;
            } else if (!explicitOverride && defaultStatus === 'approved') {
              const seedHint = SERVER_SEED_HINTS_BY_QID.get(aq.questionId);
              if (seedHint) {
                newEffect.hintText = seedHint;
              } else {
                const authQ = await resolveAuthoritativeQuestion(aq.questionId, idToken).catch(() => null);
                if (authQ) {
                  newEffect.hintText = buildSmartSimpleHint(authQ);
                } else {
                  newEffect.hintText = buildServerAnswerHint(aq.correctAnswer || '');
                }
              }
            } else {
              const cacheKey = `${code}__${aq.tileKey}__${aq.openedAt}`;
              let secret = secretAnswerCache.get(cacheKey);
              if (!secret) {
                const authQ = await resolveAuthoritativeQuestion(aq.questionId, idToken);
                if (authQ) {
                  secret = {
                    questionId: authQ.id,
                    tileKey: aq.tileKey,
                    questionType: authQ.questionType,
                    correctAnswer: authQ.correctAnswer,
                    acceptedAnswers: authQ.acceptedAnswers,
                    explanation: authQ.explanation,
                    source: authQ.source,
                    points: authQ.points,
                  };
                }
              }
              newEffect.hintText = buildServerAnswerHint(secret?.correctAnswer || aq.correctAnswer || '');
            }
            actionMsg = `استخدم ${actorName} «${lifeline.name}» لكشف تلميح!`;
          } else if (lifeline.effectType === 'double_points') {
            actionMsg = `فعّل ${actorName} «${lifeline.name}» (×${effectValue}) لهذا السؤال!`;
          } else if (lifeline.effectType === 'call_friend') {
            const consultSec = Math.max(10, Math.min(120, effectValue || 30));
            const baseExp = typeof aq.expiresAt === 'number' && aq.expiresAt > now ? aq.expiresAt : now;
            nextExpiresAt = baseExp + consultSec * 1000;
            actionMsg = `بدأ ${actorName} استشارة «${lifeline.name}» لمدة ${consultSec} ثانية!`;
          } else if (lifeline.effectType === 'shield') {
            actionMsg = `استخدم ${actorName} «${lifeline.name}» لحماية الدور وتخطي السؤال!`;
          }

          let nextTurnRoleOverride: TurnRole | undefined;
          let nextTeamIdxOverride: number | undefined;
          let nextOpenedByRoleOverride: TurnRole | undefined;
          let nextOpenedByUidOverride: string | undefined;
          let nextOpenedByNameOverride: string | undefined;

          const oppRole: TurnRole = actorRole === 'host' ? 'guest' : 'host';
          const oppIdx = oppRole === 'host' ? 0 : 1;
          const oppTeamId = room.teams?.[oppIdx]?.id || (oppRole === 'host' ? 'team_1' : 'team_2');
          const oppName = getRoleDisplayName(room, oppRole);

          if (lifeline.effectType === 'block') {
            newEffect.targetTeamId = oppTeamId;
            actionMsg = `فعّل ${actorName} «بلوك»! السؤال محصور له فقط وممنوع تدخل ${oppName}!`;
          } else if (lifeline.effectType === 'trap') {
            newEffect.targetTeamId = oppTeamId;
            nextTurnRoleOverride = oppRole;
            nextTeamIdxOverride = oppIdx;
            nextOpenedByRoleOverride = oppRole;
            nextOpenedByUidOverride = oppRole === 'host' ? room.hostUid || room.hostId : room.guestUid || room.guestId || '';
            nextOpenedByNameOverride = oppName;
            const trapDuration = Math.max(15, Number(room.timerDuration) || Number(aq.timerDuration) || 60);
            nextTimerDuration = trapDuration;
            nextExpiresAt = now + trapDuration * 1000;
            actionMsg = `نصب ${actorName} «الفخ» ومرّر السؤال إلى ${oppName}! إذا أخطأ تُحسب النقاط لصاحب الفخ!`;
          } else if (lifeline.effectType === 'rest') {
            const rawTargetPlayer =
              typeof body.targetPlayerName === 'string'
                ? body.targetPlayerName.trim().slice(0, 48)
                : '';
            newEffect.targetTeamId = oppTeamId;
            newEffect.targetPlayerName = rawTargetPlayer || oppName;
            actionMsg = `فعّل ${actorName} «استريح» ضد ${newEffect.targetPlayerName} لهذا السؤال!`;
          }

          const nextAq = {
            ...aq,
            ...(typeof nextExpiresAt === 'number' ? { expiresAt: nextExpiresAt } : {}),
            ...(typeof nextTimerDuration === 'number' ? { timerDuration: nextTimerDuration } : {}),
            ...(nextOpenedByRoleOverride ? { openedByRole: nextOpenedByRoleOverride } : {}),
            ...(nextOpenedByUidOverride ? { openedByUid: nextOpenedByUidOverride } : {}),
            ...(nextOpenedByNameOverride ? { openedByName: nextOpenedByNameOverride } : {}),
            activeLifelines: [...existingEffects, newEffect],
          };

          return {
            ...room,
            ...(nextTurnRoleOverride ? { activeTurnRole: nextTurnRoleOverride } : {}),
            ...(typeof nextTeamIdxOverride === 'number' ? { activeTeamIndex: nextTeamIdxOverride } : {}),
            activeQuestion: nextAq,
            lifelineUsage: nextUsage,
            lastActionMessage: clampActionMessage(actionMsg),
            lastActionAt: now,
            updatedAt: now,
          } as unknown as Record<string, unknown>;
        },
      });
      return result.data as unknown as OnlineGameRoom;
    });

    res.json({ room: updatedRoom, serverNow: Date.now() });
  } catch (err) {
    handleEngineError(res, err, 'تعذر تفعيل المساعدة.', {
      endpoint: '/api/online-rooms/:code/use-lifeline',
      actorRole: traceActorRole,
    });
  }
}
