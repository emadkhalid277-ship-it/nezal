import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  serverTimestamp,
  Timestamp,
  arrayUnion,
  arrayRemove,
} from 'firebase/firestore';
import {
  ref,
  uploadBytes,
  uploadBytesResumable,
  getDownloadURL,
  deleteObject,
} from 'firebase/storage';
import {
  auth,
  db,
  storage,
  handleFirestoreError,
  OperationType,
} from '../lib/firebase';
import {
  ApprovalStatus,
  ContactSettings,
  DifficultyLevel,
  MainCategoryIconName,
  MainCategoryMeta,
  MainCategoryName,
  PointValue,
  QuestionMediaType,
  QuestionType,
  SubcategoryItem,
  Top10Entry,
  Top10TiebreakerPrompt,
  TriviaQuestion,
} from '../types/game';
import {
  DEFAULT_SUBCATEGORIES,
  INITIAL_SEED_QUESTIONS,
  MAIN_CATEGORIES,
} from '../data/categoriesAndSeed';
import { normalizeAnswerText } from '../utils/answerVerification';

let expandedQuestionsPromise: Promise<TriviaQuestion[]> | null = null;

export async function loadExpandedQuestionsBank(): Promise<TriviaQuestion[]> {
  if (!expandedQuestionsPromise) {
    expandedQuestionsPromise = import('../data/questions').then(
      (mod) => mod.ALL_EXPANDED_QUESTIONS
    );
  }
  return expandedQuestionsPromise;
}
import {
  ALLOWED_QUESTION_AUDIO_TYPES,
  ALLOWED_QUESTION_IMAGE_TYPES,
  inferQuestionMediaType,
  isValidHttpUrl,
  MAX_QUESTION_AUDIO_SIZE_BYTES,
  MAX_QUESTION_IMAGE_SIZE_BYTES,
  normalizeAudioMaxPlays,
  resolveQuestionImageMeta,
  validateQuestionAudioFile,
  validateQuestionImageFile,
} from '../utils/questionMedia';
import { uploadQuestionImageToCloudinarySigned } from './cloudinaryService';
import {
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';
import { invalidateSharedPublicCatalogBestEffort } from '../utils/publicCatalogInvalidation';
import {
  deletePersistentCatalogBlobFromIdb,
  readPersistentCatalogBlobFromIdb,
  writePersistentCatalogBlobToIdb,
} from './offlineStore';

export {
  ALLOWED_QUESTION_AUDIO_TYPES,
  ALLOWED_QUESTION_IMAGE_TYPES,
  inferQuestionMediaType,
  MAX_QUESTION_AUDIO_SIZE_BYTES,
  MAX_QUESTION_IMAGE_SIZE_BYTES,
  normalizeAudioMaxPlays,
  validateQuestionAudioFile,
  validateQuestionImageFile,
};

const QUESTIONS_COLLECTION = 'questions';
const SUBCATEGORIES_COLLECTION = 'subcategories';
const MAIN_CATEGORIES_COLLECTION = 'mainCategories';
const SETTINGS_COLLECTION = 'settings';
const CONTACT_DOC_ID = 'contact';
export const DELETED_BUILTIN_MANIFEST_DOC_ID = 'deleted_builtin_manifest_v1';
const FIRESTORE_BATCH_LIMIT = 450;

function isDeletedBuiltinManifestDoc(
  id: string,
  data?: Record<string, unknown>
): boolean {
  return (
    id === DELETED_BUILTIN_MANIFEST_DOC_ID ||
    data?.status === 'manifest'
  );
}

// Explicitly removed Movies & TV Shows references so they never appear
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
const REMOVED_SEED_QUESTION_IDS = [
  'seed-mov-100',
  'seed-mov-200',
  'seed-mov-300',
  'seed-mov-400',
  'seed-mov-500',
];

const DEFAULT_MAIN_IDS = new Set(MAIN_CATEGORIES.map((m) => m.id));
const DEFAULT_SUB_IDS = new Set(DEFAULT_SUBCATEGORIES.map((s) => s.id));

export const DEFAULT_CONTACT_SETTINGS: ContactSettings = {
  id: CONTACT_DOC_ID,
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

interface CacheEntry<T> {
  data: T;
  timestamp: number;
}

const CACHE_TTL_MS = 8 * 60 * 1000; // 8 minutes in-memory / session TTL
const PUBLIC_CATALOG_FRESH_MS = 6 * 60 * 60 * 1000; // 6 hours base fresh window for public catalog snapshots
const PUBLIC_CATALOG_STALE_MS = 24 * 60 * 60 * 1000; // 24 hours stale-while-revalidate window
const ADMIN_CATALOG_FRESH_MS = 30 * 60 * 1000; // 30 minutes for admin catalog snapshots
const SETTINGS_FRESH_MS = 6 * 60 * 60 * 1000; // 6 hours for settings

const CLIENT_JITTER_KEY = 'nizal_catalog_jitter_ms_v1';
let memoryClientJitterMs: number | null = null;

function getClientCatalogJitterMs(): number {
  if (memoryClientJitterMs !== null) return memoryClientJitterMs;
  try {
    if (typeof localStorage !== 'undefined') {
      const existing = Number(localStorage.getItem(CLIENT_JITTER_KEY));
      if (Number.isFinite(existing) && existing >= 0 && existing <= 30 * 60 * 1000) {
        memoryClientJitterMs = existing;
        return existing;
      }
      const generated = Math.floor(Math.random() * 30 * 60 * 1000);
      localStorage.setItem(CLIENT_JITTER_KEY, String(generated));
      memoryClientJitterMs = generated;
      return generated;
    }
  } catch {
    // ignore storage issues
  }
  memoryClientJitterMs = 0;
  return 0;
}

const inFlightCatalogRequests = new Map<string, Promise<unknown>>();

function coalesceCatalogRequest<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const existing = inFlightCatalogRequests.get(key) as Promise<T> | undefined;
  if (existing) {
    trackFirestoreOp('questions_bootstrap', 'dedup_skip', 1, `inflight_${key}`);
    return existing;
  }
  const run = loader().finally(() => {
    inFlightCatalogRequests.delete(key);
  });
  inFlightCatalogRequests.set(key, run);
  return run;
}

const SESSION_SKIP_KEYS = new Set(['approved_questions', 'admin_questions']);

class ServiceCache {
  private memoryCache = new Map<string, CacheEntry<unknown>>();

  get<T>(key: string): T | null {
    const memory = this.memoryCache.get(key);
    const now = Date.now();
    if (memory && now - memory.timestamp < CACHE_TTL_MS) {
      return memory.data as T;
    }
    if (SESSION_SKIP_KEYS.has(key)) {
      return null;
    }
    try {
      const raw = sessionStorage.getItem(`nizal_cache_${key}`);
      if (raw) {
        const parsed = JSON.parse(raw) as CacheEntry<T>;
        if (now - parsed.timestamp < CACHE_TTL_MS) {
          this.memoryCache.set(key, parsed);
          return parsed.data;
        }
      }
    } catch {
      // ignore storage access issues
    }
    return null;
  }

  set<T>(key: string, data: T): void {
    const entry: CacheEntry<T> = { data, timestamp: Date.now() };
    this.memoryCache.set(key, entry);
    // Large question banks (3,000+ items) exceed sessionStorage 5MB limit and are persisted in IndexedDB
    if (SESSION_SKIP_KEYS.has(key)) {
      return;
    }
    try {
      sessionStorage.setItem(`nizal_cache_${key}`, JSON.stringify(entry));
    } catch {
      // ignore storage access issues
    }
  }

  invalidate(keyPrefix?: string): void {
    if (!keyPrefix) {
      this.memoryCache.clear();
      try {
        const keys = Object.keys(sessionStorage).filter((k) =>
          k.startsWith('nizal_cache_')
        );
        keys.forEach((k) => sessionStorage.removeItem(k));
      } catch {
        // ignore
      }
      return;
    }

    for (const k of Array.from(this.memoryCache.keys())) {
      if (k.startsWith(keyPrefix)) {
        this.memoryCache.delete(k);
      }
    }
    try {
      const keys = Object.keys(sessionStorage).filter((k) =>
        k.startsWith(`nizal_cache_${keyPrefix}`)
      );
      keys.forEach((k) => sessionStorage.removeItem(k));
    } catch {
      // ignore
    }
  }
}

export const serviceCache = new ServiceCache();

const PERSISTENT_MAIN_CATS_KEY = 'nizal_persistent_main_categories_v1';
const PERSISTENT_ACTIVE_SUBS_KEY = 'nizal_persistent_active_subcategories_v2';
const PERSISTENT_ADMIN_SUBS_KEY = 'nizal_persistent_admin_subcategories_v2';
const LEGACY_POISONED_SUBS_KEYS = [
  'nizal_persistent_active_subcategories_v1',
  'nizal_persistent_admin_subcategories_v1',
];
const PERSISTENT_CONTACT_SETTINGS_KEY = 'nizal_persistent_contact_settings_v1';
const PERSISTENT_DELETED_BUILTIN_KEY = 'nizal_persistent_deleted_builtin_ids_v1';
const QUESTIONS_MUTATED_AT_KEY = 'nizal_questions_mutated_at_v1';

let legacyPoisonedKeysCleaned = false;
function cleanupLegacyPoisonedSubcategoryKeys(): void {
  if (legacyPoisonedKeysCleaned) return;
  legacyPoisonedKeysCleaned = true;
  try {
    if (typeof localStorage === 'undefined') return;
    LEGACY_POISONED_SUBS_KEYS.forEach((legacyKey) => {
      localStorage.removeItem(legacyKey);
    });
  } catch {
    // ignore storage access issues
  }
}

export function markQuestionsCacheInvalidatedByAdmin(): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(QUESTIONS_MUTATED_AT_KEY, String(Date.now()));
    }
  } catch {
    // ignore
  }
}

export function isQuestionsCacheInvalidatedSince(syncedAt: number): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    const raw = localStorage.getItem(QUESTIONS_MUTATED_AT_KEY);
    if (!raw) return false;
    const mutatedAt = Number(raw);
    return Number.isFinite(mutatedAt) && mutatedAt > syncedAt;
  } catch {
    return false;
  }
}

function readPersistentEntryWithSwr<T>(
  key: string,
  freshWindowMs: number,
  staleWindowMs: number
): { data: T; timestamp: number; isFresh: boolean; isStaleValid: boolean } | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { timestamp?: number; data?: T };
    if (!parsed || typeof parsed !== 'object' || !('data' in parsed) || parsed.data === undefined) {
      return null;
    }
    const ts = Number(parsed.timestamp || 0);
    if (!Number.isFinite(ts) || ts <= 0) return null;
    if (isQuestionsCacheInvalidatedSince(ts)) {
      return null;
    }
    const age = Date.now() - ts;
    return {
      data: parsed.data as T,
      timestamp: ts,
      isFresh: age < freshWindowMs,
      isStaleValid: age >= freshWindowMs && age < staleWindowMs,
    };
  } catch {
    return null;
  }
}

function readPersistentCatalogSnapshotWithSwr<T>(
  key: string,
  freshWindowMs: number,
  staleWindowMs: number
): { data: T[]; timestamp: number; isFresh: boolean; isStaleValid: boolean } | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { timestamp?: number; data?: T[] } | T[];
    if (Array.isArray(parsed) || !parsed || !Array.isArray(parsed.data) || parsed.data.length === 0) {
      return null;
    }
    const ts = Number(parsed.timestamp || 0);
    if (!Number.isFinite(ts) || ts <= 0) return null;
    if (isQuestionsCacheInvalidatedSince(ts)) {
      return null;
    }
    const age = Date.now() - ts;
    return {
      data: parsed.data,
      timestamp: ts,
      isFresh: age < freshWindowMs,
      isStaleValid: age >= freshWindowMs && age < staleWindowMs,
    };
  } catch {
    return null;
  }
}

function readPersistentEntry<T>(
  key: string,
  maxAgeMs?: number
): { data: T; timestamp: number } | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { timestamp?: number; data?: T };
    if (!parsed || typeof parsed !== 'object' || !('data' in parsed) || parsed.data === undefined) {
      return null;
    }
    const ts = Number(parsed.timestamp || 0);
    if (maxAgeMs !== undefined && (!Number.isFinite(ts) || Date.now() - ts >= maxAgeMs || isQuestionsCacheInvalidatedSince(ts))) {
      return null;
    }
    return { data: parsed.data as T, timestamp: ts };
  } catch {
    return null;
  }
}

function invalidatePersistentKeys(keys: string[]): void {
  cleanupLegacyPoisonedSubcategoryKeys();
  try {
    if (typeof localStorage !== 'undefined') {
      keys.forEach((k) => localStorage.removeItem(k));
    }
  } catch {
    // ignore
  }
  keys.forEach((k) => {
    void deletePersistentCatalogBlobFromIdb(k);
  });
}

function readPersistentCatalogSnapshot<T>(key: string, maxAgeMs?: number): T[] | null {
  cleanupLegacyPoisonedSubcategoryKeys();
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { timestamp?: number; data?: T[] } | T[];
    if (Array.isArray(parsed)) {
      if (maxAgeMs !== undefined) return null;
      return parsed.length > 0 ? parsed : null;
    }
    if (parsed && Array.isArray(parsed.data) && parsed.data.length > 0) {
      if (maxAgeMs !== undefined) {
        const ts = Number(parsed.timestamp || 0);
        if (!Number.isFinite(ts) || Date.now() - ts >= maxAgeMs || isQuestionsCacheInvalidatedSince(ts)) {
          return null;
        }
      }
      return parsed.data;
    }
  } catch {
    // ignore storage access issues
  }
  return null;
}

async function readPersistentCatalogSnapshotWithSwrAsync<T>(
  key: string,
  freshWindowMs: number,
  staleWindowMs: number
): Promise<{ data: T[]; timestamp: number; isFresh: boolean; isStaleValid: boolean } | null> {
  cleanupLegacyPoisonedSubcategoryKeys();
  const localHit = readPersistentCatalogSnapshotWithSwr<T>(
    key,
    freshWindowMs,
    staleWindowMs
  );
  if (localHit) {
    return localHit;
  }

  const idbBlob = await readPersistentCatalogBlobFromIdb<T>(key);
  if (!idbBlob || !Array.isArray(idbBlob.data) || idbBlob.data.length === 0) {
    return null;
  }
  const ts = Number(idbBlob.timestamp || 0);
  if (!Number.isFinite(ts) || ts <= 0) return null;
  if (isQuestionsCacheInvalidatedSince(ts)) {
    return null;
  }
  const age = Date.now() - ts;
  return {
    data: idbBlob.data,
    timestamp: ts,
    isFresh: age < freshWindowMs,
    isStaleValid: age >= freshWindowMs && age < staleWindowMs,
  };
}

async function readPersistentCatalogSnapshotAsync<T>(
  key: string,
  maxAgeMs?: number
): Promise<T[] | null> {
  cleanupLegacyPoisonedSubcategoryKeys();
  const localHit = readPersistentCatalogSnapshot<T>(key, maxAgeMs);
  if (localHit) {
    return localHit;
  }

  const idbBlob = await readPersistentCatalogBlobFromIdb<T>(key);
  if (!idbBlob || !Array.isArray(idbBlob.data) || idbBlob.data.length === 0) {
    return null;
  }
  if (maxAgeMs !== undefined) {
    const ts = Number(idbBlob.timestamp || 0);
    if (!Number.isFinite(ts) || Date.now() - ts >= maxAgeMs || isQuestionsCacheInvalidatedSince(ts)) {
      return null;
    }
  }
  return idbBlob.data;
}

function writePersistentCatalogSnapshot<T extends { imageUrl?: string }>(
  key: string,
  items: T[]
): void {
  cleanupLegacyPoisonedSubcategoryKeys();
  const now = Date.now();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify({ timestamp: now, data: items }));
      void deletePersistentCatalogBlobFromIdb(key);
      return;
    }
  } catch {
    // localStorage quota exceeded (e.g. inline subcategory images > 5MB):
    // NEVER strip imageUrl and write crippled data to localStorage.
    // Remove any stale localStorage copy and persist the complete unstripped payload in IndexedDB.
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(key);
      }
    } catch {
      // ignore storage cleanup issues
    }
  }
  void writePersistentCatalogBlobToIdb(key, items, now);
}

function removeIdsFromPersistentSnapshot(key: string, idsToRemove: Set<string>): void {
  if (idsToRemove.size === 0) return;
  try {
    const existing = readPersistentCatalogSnapshot<{ id: string; imageUrl?: string }>(key);
    if (existing) {
      const filtered = existing.filter((item) => !idsToRemove.has(item.id));
      localStorage.setItem(key, JSON.stringify({ timestamp: Date.now(), data: filtered }));
    }
  } catch {
    // ignore
  }
  void (async () => {
    const idbBlob = await readPersistentCatalogBlobFromIdb<{ id: string; imageUrl?: string }>(key);
    if (idbBlob && Array.isArray(idbBlob.data)) {
      const filtered = idbBlob.data.filter((item) => !idsToRemove.has(item.id));
      await writePersistentCatalogBlobToIdb(key, filtered, Date.now());
    }
  })();
}

export function readPersistentMainCategories(): MainCategoryMeta[] | null {
  return readPersistentCatalogSnapshot<MainCategoryMeta>(PERSISTENT_MAIN_CATS_KEY);
}

export function readPersistentActiveSubcategories(): SubcategoryItem[] | null {
  return readPersistentCatalogSnapshot<SubcategoryItem>(PERSISTENT_ACTIVE_SUBS_KEY);
}

export async function readPersistentActiveSubcategoriesAsync(): Promise<SubcategoryItem[] | null> {
  return readPersistentCatalogSnapshotAsync<SubcategoryItem>(PERSISTENT_ACTIVE_SUBS_KEY);
}

export function readPersistentAdminSubcategories(): SubcategoryItem[] | null {
  return readPersistentCatalogSnapshot<SubcategoryItem>(PERSISTENT_ADMIN_SUBS_KEY);
}

export async function readPersistentAdminSubcategoriesAsync(): Promise<SubcategoryItem[] | null> {
  return readPersistentCatalogSnapshotAsync<SubcategoryItem>(PERSISTENT_ADMIN_SUBS_KEY);
}

export function readPersistentContactSettings(): ContactSettings | null {
  return readPersistentEntry<ContactSettings>(PERSISTENT_CONTACT_SETTINGS_KEY)?.data || null;
}

export function hydrateMainCategoriesCache(items: MainCategoryMeta[]): MainCategoryMeta[] {
  serviceCache.set('main_categories', items);
  writePersistentCatalogSnapshot(PERSISTENT_MAIN_CATS_KEY, items);
  return items;
}

export function hydrateActiveSubcategoriesCache(items: SubcategoryItem[]): SubcategoryItem[] {
  serviceCache.set('active_subcategories', items);
  writePersistentCatalogSnapshot(PERSISTENT_ACTIVE_SUBS_KEY, items);
  return items;
}

export function hydrateContactSettingsCache(settings: ContactSettings): ContactSettings {
  serviceCache.set('contact_settings', settings);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        PERSISTENT_CONTACT_SETTINGS_KEY,
        JSON.stringify({ timestamp: Date.now(), data: settings })
      );
    }
  } catch {
    // ignore
  }
  return settings;
}

export function hydrateDeletedBuiltinIdsCache(ids: string[]): string[] {
  serviceCache.set('deleted_builtin_ids', ids);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        PERSISTENT_DELETED_BUILTIN_KEY,
        JSON.stringify({ timestamp: Date.now(), data: ids })
      );
    }
  } catch {
    // ignore
  }
  return ids;
}

export function readPersistentDeletedBuiltinIdsFallback(): Set<string> {
  const cached = serviceCache.get<string[]>('deleted_builtin_ids');
  if (Array.isArray(cached) && cached.length > 0) {
    return new Set(cached);
  }
  const entry = readPersistentEntry<string[]>(PERSISTENT_DELETED_BUILTIN_KEY);
  if (entry?.data && Array.isArray(entry.data)) {
    return new Set(entry.data);
  }
  return new Set<string>();
}

export function hydrateApprovedQuestionsCache(items: TriviaQuestion[]): TriviaQuestion[] {
  serviceCache.set('approved_questions', items);
  return items;
}

export async function readPublicLiteClientCacheStateAsync(): Promise<{
  fresh: boolean;
  staleValid: boolean;
  mainCategories: MainCategoryMeta[] | null;
  subcategories: SubcategoryItem[] | null;
  contactSettings: ContactSettings | null;
  deletedBuiltinIds: string[] | null;
}> {
  const jitter = getClientCatalogJitterMs();
  const freshMs = PUBLIC_CATALOG_FRESH_MS + jitter;
  const [mains, subs] = await Promise.all([
    readPersistentCatalogSnapshotWithSwrAsync<MainCategoryMeta>(
      PERSISTENT_MAIN_CATS_KEY,
      freshMs,
      PUBLIC_CATALOG_STALE_MS
    ),
    readPersistentCatalogSnapshotWithSwrAsync<SubcategoryItem>(
      PERSISTENT_ACTIVE_SUBS_KEY,
      freshMs,
      PUBLIC_CATALOG_STALE_MS
    ),
  ]);
  const contact = readPersistentEntryWithSwr<ContactSettings>(
    PERSISTENT_CONTACT_SETTINGS_KEY,
    SETTINGS_FRESH_MS + jitter,
    PUBLIC_CATALOG_STALE_MS
  );
  const deleted = readPersistentEntryWithSwr<string[]>(
    PERSISTENT_DELETED_BUILTIN_KEY,
    freshMs,
    PUBLIC_CATALOG_STALE_MS
  );

  const allPresent = Boolean(mains && subs && contact && deleted);
  const fresh = Boolean(
    allPresent && mains?.isFresh && subs?.isFresh && contact?.isFresh && deleted?.isFresh
  );
  const staleValid = Boolean(
    allPresent &&
      !fresh &&
      (mains?.isFresh || mains?.isStaleValid) &&
      (subs?.isFresh || subs?.isStaleValid) &&
      (contact?.isFresh || contact?.isStaleValid) &&
      (deleted?.isFresh || deleted?.isStaleValid)
  );

  return {
    fresh,
    staleValid,
    mainCategories: mains?.data || null,
    subcategories: subs?.data || null,
    contactSettings: contact?.data || null,
    deletedBuiltinIds: deleted?.data || null,
  };
}

function sanitizeId(rawId: string): string {
  const cleaned = rawId.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 128);
  return cleaned || `item-${Date.now()}`;
}

function formatOptionalTimestamp(val: unknown): string | undefined {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === 'string' && val.trim()) {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? val : undefined;
  }
  return undefined;
}

function formatTimestamp(val: unknown): string {
  return formatOptionalTimestamp(val) || new Date().toISOString();
}

function resolveMainCategoryIdByName(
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

function mapDocToQuestion(
  id: string,
  data: Record<string, any>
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
  // Strictly forbid Base64 data URLs inside question documents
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
    id: data.id || id,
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
    authorId: String(data.authorId || ''),
    createdAt: formatTimestamp(data.createdAt),
    reviewedAt: formatTimestamp(data.reviewedAt),
  };
}

function mapDocToSubcategory(
  id: string,
  data: Record<string, any>
): SubcategoryItem {
  const mainCatName = String(data.mainCategory || 'عام');
  const mainCatId =
    typeof data.mainCategoryId === 'string' && data.mainCategoryId.trim()
      ? data.mainCategoryId.trim()
      : resolveMainCategoryIdByName(mainCatName);

  return {
    id: data.id || id,
    name: String(data.name || ''),
    mainCategoryId: mainCatId,
    mainCategory: mainCatName,
    description: String(data.description || ''),
    sortOrder: Number(data.sortOrder ?? 1),
    isActive: data.isActive !== false,
    isComingSoon: data.isComingSoon === true,
    isDeleted: data.isDeleted === true,
    imageUrl: typeof data.imageUrl === 'string' ? data.imageUrl : '',
    authorId: String(data.authorId || ''),
    createdAt: formatOptionalTimestamp(data.createdAt),
    updatedAt: formatOptionalTimestamp(data.updatedAt),
  };
}

const LEGACY_SUBCATEGORY_NAME_UPGRADES: Record<string, string> = {
  'ترفيه وأنمي': 'أنمي عام',
  'ون بيس (One Piece)': 'ون بيس',
};

export function normalizeArabicCategoryName(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/(^|\s)و\s+/g, '$1و')
    .replace(/\s+/g, ' ');
}

// Strict 1-to-1 aliases between foundational seed question categories and renamed Firestore subcategories
const PRIMARY_CATEGORY_ALIASES: [string, string][] = [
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
  ['توب 10 كرة قدم', 'توب 10 كرة القدم'],
  ['توب 10 انمي', 'توب 10 الأنمي'],
  ['توب 10 دول وعواصم', 'توب 10 الدول والعواصم'],
  ['توب 10 العاب', 'توب 10 الألعاب'],
  ['توب 10 مشاهير ويوتيوبرز', 'توب 10 المشاهير واليوتيوبرز'],
  ['توب 10 تاريخ', 'توب 10 التاريخ'],
];

const NORMALIZED_ALIAS_PARTNERS = new Map<string, string[]>();
for (const [a, b] of PRIMARY_CATEGORY_ALIASES) {
  const aNorm = normalizeArabicCategoryName(a);
  const bNorm = normalizeArabicCategoryName(b);
  const listA = NORMALIZED_ALIAS_PARTNERS.get(aNorm) || [];
  listA.push(bNorm);
  NORMALIZED_ALIAS_PARTNERS.set(aNorm, listA);

  const listB = NORMALIZED_ALIAS_PARTNERS.get(bNorm) || [];
  listB.push(aNorm);
  NORMALIZED_ALIAS_PARTNERS.set(bNorm, listB);
}

export function getNormalizedCategoryAliasPartners(
  categoryName: string
): string[] {
  const norm = normalizeArabicCategoryName(categoryName || '');
  if (!norm) return [];
  const partners = NORMALIZED_ALIAS_PARTNERS.get(norm);
  if (!partners || partners.length === 0) return [norm];
  return Array.from(new Set([norm, ...partners]));
}

export function matchesSubcategoryQuestion(
  questionCategory: string,
  targetSubcategory: string,
  questionSubcategoryId?: string,
  targetSubcategoryId?: string
): boolean {
  if (
    questionSubcategoryId &&
    targetSubcategoryId &&
    questionSubcategoryId === targetSubcategoryId
  ) {
    return true;
  }
  const qRaw = questionCategory.trim();
  const tRaw = targetSubcategory.trim();
  if (!qRaw || !tRaw) return false;
  if (qRaw === tRaw) return true;

  const qNorm = normalizeArabicCategoryName(qRaw);
  const tNorm = normalizeArabicCategoryName(tRaw);
  if (qNorm === tNorm) return true;

  const partners = NORMALIZED_ALIAS_PARTNERS.get(qNorm);
  if (partners && partners.includes(tNorm)) {
    return true;
  }

  return false;
}

export function computeQuestionCountsBySubcategory(
  questions: TriviaQuestion[],
  subcategories: SubcategoryItem[]
): Map<string, number> {
  const counts = new Map<string, number>();
  if (subcategories.length === 0) return counts;

  const bySubId = new Map<string, string>();
  const byNormName = new Map<string, string[]>();

  for (const sub of subcategories) {
    counts.set(sub.id, 0);
    bySubId.set(sub.id, sub.id);

    const tRaw = (sub.name || '').trim();
    if (tRaw) {
      const tNorm = normalizeArabicCategoryName(tRaw);
      const list = byNormName.get(tNorm) || [];
      list.push(sub.id);
      byNormName.set(tNorm, list);
    }
  }

  for (const q of questions) {
    const matchedSubIds = new Set<string>();

    if (q.subcategoryId && bySubId.has(q.subcategoryId)) {
      matchedSubIds.add(q.subcategoryId);
    }

    const qRaw = (q.category || '').trim();
    if (qRaw) {
      const qNorm = normalizeArabicCategoryName(qRaw);
      const directMatches = byNormName.get(qNorm);
      if (directMatches) {
        for (const subId of directMatches) {
          matchedSubIds.add(subId);
        }
      }

      const aliasPartners = NORMALIZED_ALIAS_PARTNERS.get(qNorm);
      if (aliasPartners) {
        for (const partnerNorm of aliasPartners) {
          const aliasMatches = byNormName.get(partnerNorm);
          if (aliasMatches) {
            for (const subId of aliasMatches) {
              matchedSubIds.add(subId);
            }
          }
        }
      }
    }

    for (const subId of matchedSubIds) {
      counts.set(subId, (counts.get(subId) ?? 0) + 1);
    }
  }

  return counts;
}

// Merge Firestore subcategories with DEFAULT_SUBCATEGORIES while respecting deleted & removed items
export function mergeSubcategories(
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

  // Only seed with static DEFAULT_SUBCATEGORIES if Firestore subcategories collection is completely empty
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

  // Ensure interactive Wala Kalima content types exist ONLY if not explicitly deleted in Firestore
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

// Fetch all Main Categories dynamically from Firestore merged with built-in defaults (cached + SWR + single-flight)
export async function fetchMainCategoriesFromFirestore(
  forceRefresh = false
): Promise<MainCategoryMeta[]> {
  if (!forceRefresh) {
    const cached = serviceCache.get<MainCategoryMeta[]>('main_categories');
    if (cached && Array.isArray(cached) && cached.length > 0) {
      trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'main_categories');
      return cached;
    }
    const swrPersistent = readPersistentCatalogSnapshotWithSwr<MainCategoryMeta>(
      PERSISTENT_MAIN_CATS_KEY,
      PUBLIC_CATALOG_FRESH_MS + getClientCatalogJitterMs(),
      PUBLIC_CATALOG_STALE_MS
    );
    if (swrPersistent && swrPersistent.data.length > 0) {
      serviceCache.set('main_categories', swrPersistent.data);
      if (swrPersistent.isFresh) {
        trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'main_categories_persistent');
        return swrPersistent.data;
      }
      if (swrPersistent.isStaleValid) {
        trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'main_categories_swr');
        if (!isFirestoreQuotaPaused()) {
          void fetchMainCategoriesFromFirestore(true).catch(() => {});
        }
        return swrPersistent.data;
      }
    }
  }
  if (isFirestoreQuotaPaused()) {
    const stale = serviceCache.get<MainCategoryMeta[]>('main_categories');
    if (stale && Array.isArray(stale) && stale.length > 0) return stale;
    return readPersistentMainCategories() || MAIN_CATEGORIES;
  }

  return coalesceCatalogRequest(
    forceRefresh ? 'main_categories:force' : 'main_categories',
    async () => {
      try {
        const snap = await getDocs(collection(db, MAIN_CATEGORIES_COLLECTION));
        trackFirestoreOp('questions_bootstrap', 'read', Math.max(1, snap.size), 'mainCategories');
        const byId = new Map<string, MainCategoryMeta>();

        // Seed map with built-in defaults (excluding Movies & TV Shows)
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
        const firestoreDocIds = new Set(snap.docs.map((d) => d.id));
        const deletedMainIds = new Set<string>(REMOVED_MAIN_CATEGORY_IDS);

        snap.docs.forEach((d) => {
          const data = d.data();
          const docId = d.id;
          const docName = typeof data.name === 'string' ? data.name.trim() : '';

          // Never include removed Movies & TV Shows category
          if (
            REMOVED_MAIN_CATEGORY_IDS.has(docId) ||
            REMOVED_MAIN_CATEGORY_NAMES.has(docName)
          ) {
            deletedMainIds.add(docId);
            byId.delete(docId);
            return;
          }

          if (data.isDeleted === true) {
            deletedMainIds.add(docId);
            byId.delete(docId);
            return;
          }

          const existingDef =
            byId.get(docId) ||
            Array.from(byId.values()).find((m) => m.name === docName && !deletedMainIds.has(m.id));

          const targetId = existingDef ? existingDef.id : docId;
          if (docId === targetId) {
            canonicalLoadedIds.add(targetId);
          } else if (canonicalLoadedIds.has(targetId) || firestoreDocIds.has(targetId)) {
            // Do not let a legacy duplicate document overwrite the canonical Firestore document
            return;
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
            updatedBy: String(data.updatedBy || ''),
            updatedAt: formatOptionalTimestamp(data.updatedAt),
          });
        });

        const result = Array.from(byId.values()).sort((a, b) => a.sortOrder - b.sortOrder);
        serviceCache.set('main_categories', result);
        writePersistentCatalogSnapshot(PERSISTENT_MAIN_CATS_KEY, result);
        return result;
      } catch (error) {
        if (isFirestoreQuotaExceededError(error)) {
          triggerFirestoreQuotaCooldown('questions_bootstrap', error);
          const stale = serviceCache.get<MainCategoryMeta[]>('main_categories');
          if (stale && Array.isArray(stale) && stale.length > 0) return stale;
          return readPersistentMainCategories() || MAIN_CATEGORIES;
        }
        handleFirestoreError(error, OperationType.LIST, MAIN_CATEGORIES_COLLECTION);
      }
    }
  );
}

export interface UpsertMainCategoryPayload {
  id?: string;
  name: string;
  description: string;
  tagline?: string;
  imageUrl: string;
  sortOrder: number;
  isActive: boolean;
  isComingSoon?: boolean;
  accentColor?: string;
  bgTint?: string;
  borderTint?: string;
  iconName?: MainCategoryIconName;
}

// Create or update a Main Category in Firestore and keep subcategory references consistent if renamed
export async function saveMainCategoryToFirestore(
  payload: UpsertMainCategoryPayload,
  adminUid: string,
  previousMainCat?: MainCategoryMeta
): Promise<string> {
  const docId = sanitizeId(
    payload.id ||
      previousMainCat?.id ||
      `main-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  );
  const cleanName = payload.name.trim().slice(0, 80);
  const cleanDesc = (payload.description || '').trim().slice(0, 300);
  const cleanTagline = (payload.tagline || cleanDesc).trim().slice(0, 200);
  const cleanImageUrl = (payload.imageUrl || '').trim().slice(0, 500000);
  const cleanSortOrder = Math.max(
    0,
    Math.min(10000, Math.round(Number(payload.sortOrder) || 1))
  );

  const docData = {
    id: docId,
    name: cleanName,
    description: cleanDesc,
    tagline: cleanTagline,
    imageUrl: cleanImageUrl,
    sortOrder: cleanSortOrder,
    isActive: Boolean(payload.isActive),
    isComingSoon:
      payload.isComingSoon !== undefined
        ? Boolean(payload.isComingSoon)
        : Boolean(previousMainCat?.isComingSoon),
    isDeleted: false,
    accentColor: (
      payload.accentColor ||
      previousMainCat?.accentColor ||
      '#14543D'
    ).slice(0, 20),
    bgTint: (payload.bgTint || previousMainCat?.bgTint || '#EAF2EE').slice(
      0,
      20
    ),
    borderTint: (
      payload.borderTint ||
      previousMainCat?.borderTint ||
      '#C5DDD1'
    ).slice(0, 20),
    iconName: (
      payload.iconName ||
      previousMainCat?.iconName ||
      'compass'
    ).slice(0, 30),
    updatedBy: adminUid.slice(0, 128),
    updatedAt: serverTimestamp(),
  };

  try {
    const docRef = doc(db, MAIN_CATEGORIES_COLLECTION, docId);
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, docData);
    } else {
      await setDoc(docRef, docData);
    }

    // If renamed, synchronize all subcategories belonging to this main category
    if (previousMainCat && previousMainCat.name !== cleanName) {
      const allSubs = await fetchAllSubcategoriesForAdmin();
      const matchingSubs = allSubs.filter(
        (s) =>
          s.mainCategoryId === docId ||
          s.mainCategory === previousMainCat.name
      );

      if (matchingSubs.length > 0) {
        const batch = writeBatch(db);
        const subSnap = await getDocs(collection(db, SUBCATEGORIES_COLLECTION));
        const existingSubIds = new Set(subSnap.docs.map((d) => d.id));

        for (const sub of matchingSubs) {
          const subRef = doc(db, SUBCATEGORIES_COLLECTION, sub.id);
          if (existingSubIds.has(sub.id)) {
            batch.update(subRef, {
              mainCategoryId: docId,
              mainCategory: cleanName,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(subRef, {
              id: sub.id,
              name: sub.name.slice(0, 80),
              mainCategoryId: docId,
              mainCategory: cleanName,
              description: (sub.description || '').slice(0, 240),
              sortOrder: Math.max(0, Math.min(10000, Math.round(sub.sortOrder))),
              isActive: sub.isActive,
              isDeleted: false,
              imageUrl: (sub.imageUrl || '').slice(0, 500000),
              authorId: adminUid.slice(0, 128),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        }
        await batch.commit();
      }
    }

    serviceCache.invalidate('main_categories');
    serviceCache.invalidate('active_subcategories');
    serviceCache.invalidate('admin_subcategories');
    invalidatePersistentKeys([
      PERSISTENT_MAIN_CATS_KEY,
      PERSISTENT_ACTIVE_SUBS_KEY,
      PERSISTENT_ADMIN_SUBS_KEY,
    ]);
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();

    return docId;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `${MAIN_CATEGORIES_COLLECTION}/${docId}`
    );
  }
}

// Save or remove image for a single Main Category in Firestore
export async function saveMainCategoryImageToFirestore(
  mainCat: MainCategoryMeta,
  imageUrl: string,
  adminUid: string
): Promise<void> {
  await saveMainCategoryToFirestore(
    {
      id: mainCat.id,
      name: mainCat.name,
      description: mainCat.description,
      tagline: mainCat.tagline,
      imageUrl,
      sortOrder: mainCat.sortOrder,
      isActive: mainCat.isActive,
      isComingSoon: mainCat.isComingSoon,
      accentColor: mainCat.accentColor,
      bgTint: mainCat.bgTint,
      borderTint: mainCat.borderTint,
      iconName: mainCat.iconName,
    },
    adminUid,
    mainCat
  );
}

export interface DeleteMainCategoryOptions {
  mode: 'reassign_subcategories' | 'delete_subcategories';
  targetMainCategory?: MainCategoryMeta;
  deleteRelatedQuestionsConfirmed?: boolean;
}

// Safely delete a Main Category with subcategory reassignment or safe deletion
export async function deleteMainCategoryFromFirestore(
  mainCat: MainCategoryMeta,
  relatedSubcategories: SubcategoryItem[],
  relatedQuestions: TriviaQuestion[],
  options: DeleteMainCategoryOptions,
  adminUid: string
): Promise<void> {
  const docId = sanitizeId(mainCat.id);

  try {
    const subSnap = await getDocs(collection(db, SUBCATEGORIES_COLLECTION));
    const existingSubIds = new Set(subSnap.docs.map((d) => d.id));
    const batch = writeBatch(db);

    if (
      options.mode === 'reassign_subcategories' &&
      options.targetMainCategory
    ) {
      const targetMain = options.targetMainCategory;
      for (const sub of relatedSubcategories) {
        const subRef = doc(db, SUBCATEGORIES_COLLECTION, sub.id);
        if (existingSubIds.has(sub.id)) {
          batch.update(subRef, {
            mainCategoryId: targetMain.id,
            mainCategory: targetMain.name,
            updatedAt: serverTimestamp(),
          });
        } else {
          batch.set(subRef, {
            id: sub.id,
            name: sub.name.slice(0, 80),
            mainCategoryId: targetMain.id,
            mainCategory: targetMain.name,
            description: (sub.description || '').slice(0, 240),
            sortOrder: Math.max(0, Math.min(10000, Math.round(sub.sortOrder))),
            isActive: sub.isActive,
            isDeleted: false,
            imageUrl: (sub.imageUrl || '').slice(0, 500000),
            authorId: adminUid.slice(0, 128),
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        }
      }
    } else if (options.mode === 'delete_subcategories') {
      for (const sub of relatedSubcategories) {
        const subRef = doc(db, SUBCATEGORIES_COLLECTION, sub.id);
        if (DEFAULT_SUB_IDS.has(sub.id)) {
          if (existingSubIds.has(sub.id)) {
            batch.update(subRef, {
              isActive: false,
              isDeleted: true,
              updatedAt: serverTimestamp(),
            });
          } else {
            batch.set(subRef, {
              id: sub.id,
              name: sub.name.slice(0, 80),
              mainCategoryId: sub.mainCategoryId || docId,
              mainCategory: sub.mainCategory.slice(0, 80),
              description: (sub.description || '').slice(0, 240),
              sortOrder: Math.max(0, Math.min(10000, Math.round(sub.sortOrder))),
              isActive: false,
              isDeleted: true,
              imageUrl: '',
              authorId: adminUid.slice(0, 128),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } else if (existingSubIds.has(sub.id)) {
          batch.delete(subRef);
        }
      }

      if (options.deleteRelatedQuestionsConfirmed && relatedQuestions.length > 0) {
        for (const q of relatedQuestions) {
          batch.delete(doc(db, QUESTIONS_COLLECTION, q.id));
        }
      }
    }

    // Delete or tombstone the Main Category document itself
    const mainRef = doc(db, MAIN_CATEGORIES_COLLECTION, docId);
    const mainSnap = await getDoc(mainRef);

    if (DEFAULT_MAIN_IDS.has(docId)) {
      const tombstoneData = {
        id: docId,
        name: mainCat.name.slice(0, 80),
        description: (mainCat.description || '').slice(0, 300),
        tagline: (mainCat.tagline || '').slice(0, 200),
        imageUrl: '',
        sortOrder: Math.max(0, Math.min(10000, Math.round(mainCat.sortOrder))),
        isActive: false,
        isDeleted: true,
        accentColor: (mainCat.accentColor || '#14543D').slice(0, 20),
        bgTint: (mainCat.bgTint || '#EAF2EE').slice(0, 20),
        borderTint: (mainCat.borderTint || '#C5DDD1').slice(0, 20),
        iconName: (mainCat.iconName || 'compass').slice(0, 30),
        updatedBy: adminUid.slice(0, 128),
        updatedAt: serverTimestamp(),
      };
      if (mainSnap.exists()) {
        batch.update(mainRef, tombstoneData);
      } else {
        batch.set(mainRef, tombstoneData);
      }
    } else if (mainSnap.exists()) {
      batch.delete(mainRef);
    }

    await batch.commit();
    removeIdsFromPersistentSnapshot(PERSISTENT_MAIN_CATS_KEY, new Set([docId]));
    if (options.mode === 'delete_subcategories' && relatedSubcategories.length > 0) {
      const removedSubIds = new Set(relatedSubcategories.map((s) => s.id));
      removeIdsFromPersistentSnapshot(PERSISTENT_ACTIVE_SUBS_KEY, removedSubIds);
      removeIdsFromPersistentSnapshot(PERSISTENT_ADMIN_SUBS_KEY, removedSubIds);
    }
    serviceCache.invalidate('main_categories');
    serviceCache.invalidate('active_subcategories');
    serviceCache.invalidate('admin_subcategories');
    invalidatePersistentKeys([
      PERSISTENT_MAIN_CATS_KEY,
      PERSISTENT_ACTIVE_SUBS_KEY,
      PERSISTENT_ADMIN_SUBS_KEY,
    ]);
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `${MAIN_CATEGORIES_COLLECTION}/${docId}`
    );
  }
}

// Safely remove legacy Movies & TV Shows category and its subcategories from Firestore if present
export async function cleanupRemovedMoviesCategoryInFirestore(): Promise<void> {
  try {
    const batch = writeBatch(db);
    let hasOperations = false;

    const mainRef = doc(db, MAIN_CATEGORIES_COLLECTION, 'main-movies-series');
    const mainSnap = await getDoc(mainRef);
    if (mainSnap.exists()) {
      batch.delete(mainRef);
      hasOperations = true;
    }

    for (const subId of Array.from(REMOVED_SUBCATEGORY_IDS)) {
      const subRef = doc(db, SUBCATEGORIES_COLLECTION, subId);
      const subSnap = await getDoc(subRef);
      if (subSnap.exists()) {
        batch.delete(subRef);
        hasOperations = true;
      }
    }

    for (const qId of REMOVED_SEED_QUESTION_IDS) {
      const qRef = doc(db, QUESTIONS_COLLECTION, qId);
      const qSnap = await getDoc(qRef);
      if (qSnap.exists()) {
        batch.delete(qRef);
        hasOperations = true;
      }
    }

    if (hasOperations) {
      await batch.commit();
    }
  } catch (err) {
    console.warn('Cleanup of removed Movies category skipped or completed:', err);
  }
}

// Upload cropped image to Firebase Storage with automatic fallback to optimized data URL
export async function uploadCategoryImageToFirebase(
  categoryType: 'main' | 'sub',
  categoryId: string,
  croppedBlob: Blob,
  fallbackDataUrl: string
): Promise<string> {
  const safeId = sanitizeId(categoryId);
  const storagePath = `category-images/${categoryType}/${safeId}/card-${Date.now()}.webp`;

  try {
    const storageRef = ref(storage, storagePath);
    const uploadPromise = (async () => {
      const snapshot = await uploadBytes(storageRef, croppedBlob, {
        contentType: croppedBlob.type || 'image/webp',
      });
      return await getDownloadURL(snapshot.ref);
    })();

    const timeoutPromise = new Promise<string>((_, reject) =>
      setTimeout(() => reject(new Error('Storage upload timeout')), 4500)
    );

    const downloadUrl = await Promise.race([uploadPromise, timeoutPromise]);
    if (downloadUrl && downloadUrl.startsWith('http')) {
      return downloadUrl;
    }
    return fallbackDataUrl;
  } catch {
    return fallbackDataUrl;
  }
}

// Save or remove image for a single Subcategory in Firestore
export async function saveSubcategoryImageToFirestore(
  sub: SubcategoryItem,
  imageUrl: string,
  adminUid: string
): Promise<void> {
  const docId = sanitizeId(sub.id);
  const cleanUrl = imageUrl.trim().slice(0, 500000);

  try {
    const docRef = doc(db, SUBCATEGORIES_COLLECTION, docId);
    const snap = await getDoc(docRef);

    if (snap.exists()) {
      const existingData = snap.data();
      const updatePayload: Record<string, any> = {
        imageUrl: cleanUrl,
        updatedAt: serverTimestamp(),
      };

      if (!existingData.id) {
        updatePayload.id = docId;
      }
      if (!existingData.authorId) {
        updatePayload.authorId = adminUid.slice(0, 128);
      }
      if (!existingData.createdAt) {
        updatePayload.createdAt = serverTimestamp();
      }
      if (
        typeof existingData.name !== 'string' ||
        existingData.name.trim().length < 2
      ) {
        updatePayload.name = sub.name.trim().slice(0, 80);
      }
      if (
        typeof existingData.mainCategory !== 'string' ||
        existingData.mainCategory.trim().length < 2
      ) {
        updatePayload.mainCategory = sub.mainCategory.trim().slice(0, 80);
      }
      if (!existingData.mainCategoryId) {
        updatePayload.mainCategoryId = sanitizeId(
          sub.mainCategoryId || resolveMainCategoryIdByName(sub.mainCategory)
        );
      }
      if (typeof existingData.description !== 'string') {
        updatePayload.description = (sub.description || '').trim().slice(0, 240);
      }
      if (
        typeof existingData.sortOrder !== 'number' ||
        !Number.isInteger(existingData.sortOrder)
      ) {
        updatePayload.sortOrder = Math.max(
          0,
          Math.min(10000, Math.round(Number(existingData.sortOrder ?? sub.sortOrder) || 1))
        );
      }
      if (typeof existingData.isActive !== 'boolean') {
        updatePayload.isActive = Boolean(sub.isActive);
      }

      await updateDoc(docRef, updatePayload);
    } else {
      await setDoc(docRef, {
        id: docId,
        name: sub.name.trim().slice(0, 80),
        mainCategoryId: sanitizeId(
          sub.mainCategoryId || resolveMainCategoryIdByName(sub.mainCategory)
        ),
        mainCategory: sub.mainCategory.trim().slice(0, 80),
        description: (sub.description || '').trim().slice(0, 240),
        sortOrder: Math.max(
          0,
          Math.min(10000, Math.round(Number(sub.sortOrder) || 1))
        ),
        isActive: Boolean(sub.isActive),
        isComingSoon: Boolean(sub.isComingSoon),
        isDeleted: false,
        imageUrl: cleanUrl,
        authorId: adminUid.slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    serviceCache.invalidate('active_subcategories');
    serviceCache.invalidate('admin_subcategories');
    invalidatePersistentKeys([PERSISTENT_ACTIVE_SUBS_KEY, PERSISTENT_ADMIN_SUBS_KEY]);
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `${SUBCATEGORIES_COLLECTION}/${docId}`
    );
  }
}

// Fetch Contact Us settings from Firestore (cached + SWR + single-flight)
export async function fetchContactSettingsFromFirestore(
  forceRefresh = false
): Promise<ContactSettings> {
  if (!forceRefresh) {
    const cached = serviceCache.get<ContactSettings>('contact_settings');
    if (cached) {
      trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'contact_settings');
      return cached;
    }
    const swrPersistent = readPersistentEntryWithSwr<ContactSettings>(
      PERSISTENT_CONTACT_SETTINGS_KEY,
      SETTINGS_FRESH_MS + getClientCatalogJitterMs(),
      PUBLIC_CATALOG_STALE_MS
    );
    if (swrPersistent?.data) {
      serviceCache.set('contact_settings', swrPersistent.data);
      if (swrPersistent.isFresh) {
        trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'contact_settings_persistent');
        return swrPersistent.data;
      }
      if (swrPersistent.isStaleValid) {
        trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'contact_settings_swr');
        if (!isFirestoreQuotaPaused()) {
          void fetchContactSettingsFromFirestore(true).catch(() => {});
        }
        return swrPersistent.data;
      }
    }
  }
  if (isFirestoreQuotaPaused()) {
    return (
      serviceCache.get<ContactSettings>('contact_settings') ||
      readPersistentContactSettings() ||
      DEFAULT_CONTACT_SETTINGS
    );
  }

  return coalesceCatalogRequest(
    forceRefresh ? 'contact_settings:force' : 'contact_settings',
    async () => {
      try {
        trackFirestoreOp('questions_bootstrap', 'read', 1, 'settings/contact');
        const docRef = doc(db, SETTINGS_COLLECTION, CONTACT_DOC_ID);
        const snap = await getDoc(docRef);
        if (!snap.exists()) {
          hydrateContactSettingsCache(DEFAULT_CONTACT_SETTINGS);
          return DEFAULT_CONTACT_SETTINGS;
        }
        const data = snap.data();
        const result: ContactSettings = {
          id: CONTACT_DOC_ID,
          heading: String(data.heading || DEFAULT_CONTACT_SETTINGS.heading),
          message: String(data.message ?? DEFAULT_CONTACT_SETTINGS.message),
          whatsappUrl: String(data.whatsappUrl || ''),
          whatsappDisplay: String(data.whatsappDisplay || ''),
          emailAddress: String(data.emailAddress || ''),
          twitterUrl: String(data.twitterUrl || ''),
          instagramUrl: String(data.instagramUrl || ''),
          tiktokUrl: String(data.tiktokUrl || ''),
          snapchatUrl: String(data.snapchatUrl || ''),
          updatedBy: String(data.updatedBy || ''),
          updatedAt: formatTimestamp(data.updatedAt),
        };
        hydrateContactSettingsCache(result);
        return result;
      } catch (error) {
        if (isFirestoreQuotaExceededError(error)) {
          triggerFirestoreQuotaCooldown('questions_bootstrap', error);
          return (
            serviceCache.get<ContactSettings>('contact_settings') ||
            readPersistentContactSettings() ||
            DEFAULT_CONTACT_SETTINGS
          );
        }
        handleFirestoreError(
          error,
          OperationType.GET,
          `${SETTINGS_COLLECTION}/${CONTACT_DOC_ID}`
        );
      }
    }
  );
}

// Save Contact Us settings to Firestore
export async function saveContactSettingsToFirestore(
  payload: Omit<ContactSettings, 'id' | 'updatedBy' | 'updatedAt'>,
  adminUid: string
): Promise<void> {
  const docRef = doc(db, SETTINGS_COLLECTION, CONTACT_DOC_ID);
  const docData = {
    id: CONTACT_DOC_ID,
    heading: (payload.heading || DEFAULT_CONTACT_SETTINGS.heading)
      .trim()
      .slice(0, 120),
    message: (payload.message || '').trim().slice(0, 500),
    whatsappUrl: (payload.whatsappUrl || '').trim().slice(0, 300),
    whatsappDisplay: (payload.whatsappDisplay || '').trim().slice(0, 120),
    emailAddress: (payload.emailAddress || '').trim().slice(0, 200),
    twitterUrl: (payload.twitterUrl || '').trim().slice(0, 300),
    instagramUrl: (payload.instagramUrl || '').trim().slice(0, 300),
    tiktokUrl: (payload.tiktokUrl || '').trim().slice(0, 300),
    snapchatUrl: (payload.snapchatUrl || '').trim().slice(0, 300),
    updatedBy: adminUid.slice(0, 128),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, docData);
    } else {
      await setDoc(docRef, docData);
    }
    serviceCache.invalidate('contact_settings');
    invalidatePersistentKeys([PERSISTENT_CONTACT_SETTINGS_KEY]);
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `${SETTINGS_COLLECTION}/${CONTACT_DOC_ID}`
    );
  }
}

export async function fetchActiveSubcategories(
  mainCategories: MainCategoryMeta[] = MAIN_CATEGORIES,
  forceRefresh = false
): Promise<SubcategoryItem[]> {
  if (!forceRefresh) {
    const cached = serviceCache.get<SubcategoryItem[]>('active_subcategories');
    if (cached && Array.isArray(cached) && cached.length > 0) {
      trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'active_subcategories');
      return cached;
    }
    const swrPersistent = await readPersistentCatalogSnapshotWithSwrAsync<SubcategoryItem>(
      PERSISTENT_ACTIVE_SUBS_KEY,
      PUBLIC_CATALOG_FRESH_MS + getClientCatalogJitterMs(),
      PUBLIC_CATALOG_STALE_MS
    );
    if (swrPersistent && swrPersistent.data.length > 0) {
      serviceCache.set('active_subcategories', swrPersistent.data);
      if (swrPersistent.isFresh) {
        trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'active_subcategories_persistent');
        return swrPersistent.data;
      }
      if (swrPersistent.isStaleValid) {
        trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'active_subcategories_swr');
        if (!isFirestoreQuotaPaused()) {
          void fetchActiveSubcategories(mainCategories, true).catch(() => {});
        }
        return swrPersistent.data;
      }
    }
  }
  if (isFirestoreQuotaPaused()) {
    const stale = serviceCache.get<SubcategoryItem[]>('active_subcategories');
    if (stale && Array.isArray(stale) && stale.length > 0) return stale;
    return (await readPersistentActiveSubcategoriesAsync()) || DEFAULT_SUBCATEGORIES;
  }

  return coalesceCatalogRequest(
    forceRefresh ? 'active_subcategories:force' : 'active_subcategories',
    async () => {
      try {
        const snap = await getDocs(collection(db, SUBCATEGORIES_COLLECTION));
        trackFirestoreOp('questions_bootstrap', 'read', Math.max(1, snap.size), 'subcategories_active');
        const fromDb = snap.docs.map((d) => mapDocToSubcategory(d.id, d.data()));
        const result = mergeSubcategories(fromDb, mainCategories).filter(
          (s) => s.isActive && !s.isDeleted
        );
        serviceCache.set('active_subcategories', result);
        writePersistentCatalogSnapshot(PERSISTENT_ACTIVE_SUBS_KEY, result);
        return result;
      } catch (error) {
        if (isFirestoreQuotaExceededError(error)) {
          triggerFirestoreQuotaCooldown('questions_bootstrap', error);
          const stale = serviceCache.get<SubcategoryItem[]>('active_subcategories');
          if (stale && Array.isArray(stale) && stale.length > 0) return stale;
          return (await readPersistentActiveSubcategoriesAsync()) || DEFAULT_SUBCATEGORIES;
        }
        handleFirestoreError(error, OperationType.LIST, SUBCATEGORIES_COLLECTION);
      }
    }
  );
}

export async function fetchAllSubcategoriesForAdmin(
  mainCategories: MainCategoryMeta[] = MAIN_CATEGORIES,
  forceRefresh = false
): Promise<SubcategoryItem[]> {
  if (!forceRefresh) {
    const cached = serviceCache.get<SubcategoryItem[]>('admin_subcategories');
    if (cached && Array.isArray(cached) && cached.length > 0) {
      trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'admin_subcategories');
      return cached;
    }
    const freshPersistent = await readPersistentCatalogSnapshotAsync<SubcategoryItem>(
      PERSISTENT_ADMIN_SUBS_KEY,
      ADMIN_CATALOG_FRESH_MS
    );
    if (freshPersistent && freshPersistent.length > 0) {
      serviceCache.set('admin_subcategories', freshPersistent);
      trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'admin_subcategories_persistent');
      return freshPersistent;
    }
  }
  if (isFirestoreQuotaPaused()) {
    const stale = serviceCache.get<SubcategoryItem[]>('admin_subcategories');
    if (stale && Array.isArray(stale) && stale.length > 0) return stale;
    return (
      (await readPersistentAdminSubcategoriesAsync()) ||
      (await readPersistentActiveSubcategoriesAsync()) ||
      DEFAULT_SUBCATEGORIES
    );
  }

  return coalesceCatalogRequest(
    forceRefresh ? 'admin_subcategories:force' : 'admin_subcategories',
    async () => {
      try {
        const snap = await getDocs(collection(db, SUBCATEGORIES_COLLECTION));
        trackFirestoreOp('questions_bootstrap', 'read', Math.max(1, snap.size), 'subcategories_admin');
        const fromDb = snap.docs.map((d) => mapDocToSubcategory(d.id, d.data()));
        const result = mergeSubcategories(fromDb, mainCategories);
        serviceCache.set('admin_subcategories', result);
        writePersistentCatalogSnapshot(PERSISTENT_ADMIN_SUBS_KEY, result);
        writePersistentCatalogSnapshot(
          PERSISTENT_ACTIVE_SUBS_KEY,
          result.filter((s) => s.isActive && !s.isDeleted)
        );
        return result;
      } catch (error) {
        if (isFirestoreQuotaExceededError(error)) {
          triggerFirestoreQuotaCooldown('questions_bootstrap', error);
          const stale = serviceCache.get<SubcategoryItem[]>('admin_subcategories');
          if (stale && Array.isArray(stale) && stale.length > 0) return stale;
          return (
            (await readPersistentAdminSubcategoriesAsync()) ||
            (await readPersistentActiveSubcategoriesAsync()) ||
            DEFAULT_SUBCATEGORIES
          );
        }
        handleFirestoreError(error, OperationType.LIST, SUBCATEGORIES_COLLECTION);
      }
    }
  );
}

export interface UpsertSubcategoryPayload {
  id?: string;
  name: string;
  mainCategoryId?: string;
  mainCategory: MainCategoryName;
  description: string;
  sortOrder: number;
  isActive: boolean;
  isComingSoon?: boolean;
  imageUrl?: string;
}

export async function saveSubcategoryToFirestore(
  payload: UpsertSubcategoryPayload,
  authorId: string,
  oldSubcategoryName?: string
): Promise<string> {
  const docId = sanitizeId(
    payload.id || `sub-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  );
  const cleanName = payload.name.trim().slice(0, 80);
  const cleanMainCat = payload.mainCategory.trim().slice(0, 80);
  const cleanMainCatId = sanitizeId(
    payload.mainCategoryId || resolveMainCategoryIdByName(cleanMainCat)
  );

  try {
    const docRef = doc(db, SUBCATEGORIES_COLLECTION, docId);
    const snap = await getDoc(docRef);

    if (snap.exists()) {
      const existingData = snap.data();
      const resolvedImageUrl =
        payload.imageUrl !== undefined
          ? payload.imageUrl.trim().slice(0, 500000)
          : String(existingData.imageUrl || '');
      const safeSortOrder = Math.max(
        0,
        Math.min(10000, Math.round(Number(payload.sortOrder) || 1))
      );

      const updatePayload: Record<string, any> = {
        name: cleanName,
        mainCategoryId: cleanMainCatId,
        mainCategory: cleanMainCat,
        description: (payload.description || '').trim().slice(0, 240),
        sortOrder: safeSortOrder,
        isActive: Boolean(payload.isActive),
        isComingSoon:
          payload.isComingSoon !== undefined
            ? Boolean(payload.isComingSoon)
            : existingData.isComingSoon === true,
        isDeleted: false,
        imageUrl: resolvedImageUrl,
        updatedAt: serverTimestamp(),
      };

      if (!existingData.id) {
        updatePayload.id = docId;
      }
      if (!existingData.authorId) {
        updatePayload.authorId = authorId.slice(0, 128);
      }
      if (!existingData.createdAt) {
        updatePayload.createdAt = serverTimestamp();
      }

      await updateDoc(docRef, updatePayload);
    } else {
      const safeSortOrder = Math.max(
        0,
        Math.min(10000, Math.round(Number(payload.sortOrder) || 1))
      );
      await setDoc(docRef, {
        id: docId,
        name: cleanName,
        mainCategoryId: cleanMainCatId,
        mainCategory: cleanMainCat,
        description: (payload.description || '').trim().slice(0, 240),
        sortOrder: safeSortOrder,
        isActive: Boolean(payload.isActive),
        isComingSoon: Boolean(payload.isComingSoon),
        isDeleted: false,
        imageUrl: (payload.imageUrl || '').trim().slice(0, 500000),
        authorId: authorId.slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    }

    // If renamed, also update questions belonging to the old subcategory name
    if (
      oldSubcategoryName &&
      oldSubcategoryName.trim() &&
      oldSubcategoryName.trim() !== cleanName
    ) {
      const qSnap = await getDocs(
        query(
          collection(db, QUESTIONS_COLLECTION),
          where('category', '==', oldSubcategoryName.trim())
        )
      );
      if (!qSnap.empty) {
        const batch = writeBatch(db);
        qSnap.docs.forEach((qDoc) => {
          batch.update(doc(db, QUESTIONS_COLLECTION, qDoc.id), {
            subcategoryId: docId,
            category: cleanName,
            reviewedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
    }

    serviceCache.invalidate('active_subcategories');
    serviceCache.invalidate('admin_subcategories');
    invalidatePersistentKeys([PERSISTENT_ACTIVE_SUBS_KEY, PERSISTENT_ADMIN_SUBS_KEY]);
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();

    return docId;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `${SUBCATEGORIES_COLLECTION}/${docId}`
    );
  }
}

export interface DeleteSubcategoryOptions {
  mode: 'keep_questions' | 'reassign_questions' | 'delete_questions';
  targetSubcategory?: SubcategoryItem;
  deleteQuestionsConfirmed?: boolean;
}

export async function deleteSubcategorySafeFromFirestore(
  sub: SubcategoryItem,
  relatedQuestions: TriviaQuestion[],
  options: DeleteSubcategoryOptions,
  adminUid: string
): Promise<void> {
  const docId = sanitizeId(sub.id);

  try {
    const batch = writeBatch(db);

    if (
      options.mode === 'reassign_questions' &&
      options.targetSubcategory &&
      relatedQuestions.length > 0
    ) {
      for (const q of relatedQuestions) {
        batch.update(doc(db, QUESTIONS_COLLECTION, q.id), {
          subcategoryId: options.targetSubcategory.id,
          category: options.targetSubcategory.name.slice(0, 80),
          reviewedAt: serverTimestamp(),
        });
      }
    } else if (
      options.mode === 'delete_questions' &&
      options.deleteQuestionsConfirmed &&
      relatedQuestions.length > 0
    ) {
      for (const q of relatedQuestions) {
        batch.delete(doc(db, QUESTIONS_COLLECTION, q.id));
      }
    }

    const subRef = doc(db, SUBCATEGORIES_COLLECTION, docId);
    const subSnap = await getDoc(subRef);

    if (DEFAULT_SUB_IDS.has(docId)) {
      const tombstone = {
        id: docId,
        name: sub.name.slice(0, 80),
        mainCategoryId:
          sub.mainCategoryId || resolveMainCategoryIdByName(sub.mainCategory),
        mainCategory: sub.mainCategory.slice(0, 80),
        description: (sub.description || '').slice(0, 240),
        sortOrder: Math.max(0, Math.min(10000, Math.round(sub.sortOrder))),
        isActive: false,
        isDeleted: true,
        imageUrl: '',
        authorId: adminUid.slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (subSnap.exists()) {
        batch.update(subRef, {
          isActive: false,
          isDeleted: true,
          imageUrl: '',
          updatedAt: serverTimestamp(),
        });
      } else {
        batch.set(subRef, tombstone);
      }
    } else if (subSnap.exists()) {
      batch.delete(subRef);
    }

    await batch.commit();
    const removedSet = new Set([docId, sub.id]);
    removeIdsFromPersistentSnapshot(PERSISTENT_ACTIVE_SUBS_KEY, removedSet);
    removeIdsFromPersistentSnapshot(PERSISTENT_ADMIN_SUBS_KEY, removedSet);
    serviceCache.invalidate('active_subcategories');
    serviceCache.invalidate('admin_subcategories');
    invalidatePersistentKeys([PERSISTENT_ACTIVE_SUBS_KEY, PERSISTENT_ADMIN_SUBS_KEY]);
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `${SUBCATEGORIES_COLLECTION}/${docId}`
    );
  }
}

export async function fetchApprovedQuestions(
  forceRefresh = false
): Promise<TriviaQuestion[]> {
  if (!forceRefresh) {
    const cached = serviceCache.get<TriviaQuestion[]>('approved_questions');
    if (cached && Array.isArray(cached) && cached.length > 0) {
      trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'approved_questions');
      return cached;
    }
  }
  if (isFirestoreQuotaPaused()) {
    const stale = serviceCache.get<TriviaQuestion[]>('approved_questions');
    if (stale && Array.isArray(stale) && stale.length > 0) return stale;
    throw new Error('Firestore quota paused');
  }

  return coalesceCatalogRequest(
    forceRefresh ? 'approved_questions:force' : 'approved_questions',
    async () => {
      try {
        const q = query(
          collection(db, QUESTIONS_COLLECTION),
          where('status', 'in', ['approved', 'pending'])
        );
        const snap = await getDocs(q);
        trackFirestoreOp('questions_bootstrap', 'read', Math.max(1, snap.size), 'questions_approved');
        const result = snap.docs
          .filter((d) => !isDeletedBuiltinManifestDoc(d.id, d.data()))
          .map((d) => mapDocToQuestion(d.id, d.data()))
          .filter(
            (item) =>
              !isDeletedBuiltinManifestDoc(item.id) &&
              item.status !== 'rejected' &&
              !REMOVED_SUBCATEGORY_NAMES.has(item.category)
          );
        serviceCache.set('approved_questions', result);
        return result;
      } catch (error) {
        if (isFirestoreQuotaExceededError(error)) {
          triggerFirestoreQuotaCooldown('questions_bootstrap', error);
        }
        handleFirestoreError(error, OperationType.LIST, QUESTIONS_COLLECTION);
      }
    }
  );
}

export async function fetchAllQuestionsForAdmin(
  forceRefresh = false
): Promise<TriviaQuestion[]> {
  if (!forceRefresh) {
    const cached = serviceCache.get<TriviaQuestion[]>('admin_questions');
    if (cached && Array.isArray(cached) && cached.length > 0) {
      trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'admin_questions');
      return cached;
    }
  }
  if (isFirestoreQuotaPaused()) {
    const stale = serviceCache.get<TriviaQuestion[]>('admin_questions');
    if (stale && Array.isArray(stale) && stale.length > 0) return stale;
    throw new Error('Firestore quota paused');
  }

  return coalesceCatalogRequest(
    forceRefresh ? 'admin_questions:force' : 'admin_questions',
    async () => {
      try {
        const snap = await getDocs(collection(db, QUESTIONS_COLLECTION));
        trackFirestoreOp('questions_bootstrap', 'read', Math.max(1, snap.size), 'questions_admin');
        const result = snap.docs
          .filter((d) => !isDeletedBuiltinManifestDoc(d.id, d.data()))
          .map((d) => mapDocToQuestion(d.id, d.data()))
          .filter((item) => !REMOVED_SUBCATEGORY_NAMES.has(item.category));
        serviceCache.set('admin_questions', result);
        return result;
      } catch (error) {
        if (isFirestoreQuotaExceededError(error)) {
          triggerFirestoreQuotaCooldown('questions_bootstrap', error);
        }
        handleFirestoreError(error, OperationType.LIST, QUESTIONS_COLLECTION);
      }
    }
  );
}

export async function fetchDeletedBuiltinQuestionIds(
  forceRefresh = false
): Promise<Set<string>> {
  if (!forceRefresh) {
    const cached = serviceCache.get<string[]>('deleted_builtin_ids');
    if (Array.isArray(cached)) {
      trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'deleted_builtin_ids');
      return new Set(cached);
    }
    const swrPersistent = readPersistentEntryWithSwr<string[]>(
      PERSISTENT_DELETED_BUILTIN_KEY,
      PUBLIC_CATALOG_FRESH_MS + getClientCatalogJitterMs(),
      PUBLIC_CATALOG_STALE_MS
    );
    if (swrPersistent && Array.isArray(swrPersistent.data)) {
      serviceCache.set('deleted_builtin_ids', swrPersistent.data);
      if (swrPersistent.isFresh) {
        trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'deleted_builtin_ids_persistent');
        return new Set(swrPersistent.data);
      }
      if (swrPersistent.isStaleValid) {
        trackFirestoreOp('questions_bootstrap', 'cache_hit', 1, 'deleted_builtin_ids_swr');
        if (!isFirestoreQuotaPaused()) {
          void fetchDeletedBuiltinQuestionIds(true).catch(() => {});
        }
        return new Set(swrPersistent.data);
      }
    }
  }
  if (isFirestoreQuotaPaused()) {
    const stale =
      serviceCache.get<string[]>('deleted_builtin_ids') ||
      readPersistentEntry<string[]>(PERSISTENT_DELETED_BUILTIN_KEY)?.data;
    return new Set(Array.isArray(stale) ? stale : []);
  }

  return coalesceCatalogRequest(
    forceRefresh ? 'deleted_builtin_ids:force' : 'deleted_builtin_ids',
    async () => {
      try {
        trackFirestoreOp('questions_bootstrap', 'read', 1, 'deleted_builtin_manifest');
        const manifestSnap = await getDoc(
          doc(db, QUESTIONS_COLLECTION, DELETED_BUILTIN_MANIFEST_DOC_ID)
        );
        if (!manifestSnap.exists()) {
          hydrateDeletedBuiltinIdsCache([]);
          return new Set();
        }
        const data = manifestSnap.data();
        const ids = Array.isArray(data?.deletedIds)
          ? data.deletedIds.map((id: unknown) => String(id).trim()).filter(Boolean)
          : [];
        hydrateDeletedBuiltinIdsCache(ids);
        return new Set(ids);
      } catch (error) {
        if (isFirestoreQuotaExceededError(error)) {
          triggerFirestoreQuotaCooldown('questions_bootstrap', error);
          const stale = readPersistentEntry<string[]>(PERSISTENT_DELETED_BUILTIN_KEY)?.data;
          if (Array.isArray(stale)) return new Set(stale);
        }
        console.warn('Could not read deleted built-in questions manifest:', error);
        return new Set();
      }
    }
  );
}

export function enrichQuestionsWithBuiltinAcceptedAnswers(
  questions: TriviaQuestion[],
  builtinQuestions: TriviaQuestion[]
): TriviaQuestion[] {
  if (!Array.isArray(questions) || questions.length === 0) return questions;

  const builtinAltById = new Map<string, { correctAnswer: string; acceptedAnswers: string[] }>();
  for (const seed of INITIAL_SEED_QUESTIONS) {
    if (Array.isArray(seed.acceptedAnswers) && seed.acceptedAnswers.length > 0) {
      const entry = { correctAnswer: seed.correctAnswer, acceptedAnswers: seed.acceptedAnswers };
      builtinAltById.set(seed.id, entry);
      builtinAltById.set(sanitizeId(seed.id), entry);
    }
  }
  for (const bq of builtinQuestions || []) {
    if (Array.isArray(bq.acceptedAnswers) && bq.acceptedAnswers.length > 0) {
      const entry = { correctAnswer: bq.correctAnswer, acceptedAnswers: bq.acceptedAnswers };
      builtinAltById.set(bq.id, entry);
      builtinAltById.set(sanitizeId(bq.id), entry);
    }
  }
  if (builtinAltById.size === 0) return questions;

  let modified = false;
  const enriched = questions.map((q) => {
    if (Array.isArray(q.acceptedAnswers) && q.acceptedAnswers.length > 0) {
      return q;
    }
    const match = builtinAltById.get(q.id) || builtinAltById.get(sanitizeId(q.id));
    if (
      match &&
      normalizeAnswerText(q.correctAnswer) === normalizeAnswerText(match.correctAnswer)
    ) {
      modified = true;
      return { ...q, acceptedAnswers: match.acceptedAnswers };
    }
    return q;
  });

  return modified ? enriched : questions;
}

export function mergeActiveQuestionsWithManifest(params: {
  firestoreQuestions: TriviaQuestion[];
  builtinQuestions: TriviaQuestion[];
  deletedBuiltinIds: Set<string>;
}): TriviaQuestion[] {
  const { firestoreQuestions, builtinQuestions, deletedBuiltinIds } = params;
  const firestoreMap = new Map<string, TriviaQuestion>();
  firestoreQuestions.forEach((q) => {
    if (q.id !== DELETED_BUILTIN_MANIFEST_DOC_ID) {
      firestoreMap.set(q.id, q);
    }
  });

  const builtinIds = new Set<string>();
  const mergedList: TriviaQuestion[] = [];

  for (const builtin of builtinQuestions) {
    const cleanBuiltinId = sanitizeId(builtin.id);
    builtinIds.add(builtin.id);
    builtinIds.add(cleanBuiltinId);
    if (
      deletedBuiltinIds.has(builtin.id) ||
      deletedBuiltinIds.has(cleanBuiltinId)
    ) {
      continue;
    }
    const matchedFs = firestoreMap.get(builtin.id) || firestoreMap.get(cleanBuiltinId);
    if (matchedFs) {
      const shouldAttachBuiltinAccepted =
        (!matchedFs.acceptedAnswers || matchedFs.acceptedAnswers.length === 0) &&
        Array.isArray(builtin.acceptedAnswers) &&
        builtin.acceptedAnswers.length > 0 &&
        normalizeAnswerText(matchedFs.correctAnswer) === normalizeAnswerText(builtin.correctAnswer);
      const shouldAttachBuiltinTop10 =
        matchedFs.questionType === 'top10' &&
        (!Array.isArray(matchedFs.top10Entries) || matchedFs.top10Entries.length !== 10) &&
        Array.isArray(builtin.top10Entries) &&
        builtin.top10Entries.length === 10;
      const shouldAttachBuiltinImage =
        !matchedFs.imageUrl && Boolean(builtin.imageUrl);
      const shouldAttachBuiltinAnswerImage =
        !matchedFs.answerImageUrl && Boolean(builtin.answerImageUrl);
      mergedList.push({
        ...matchedFs,
        ...(shouldAttachBuiltinAccepted ? { acceptedAnswers: builtin.acceptedAnswers } : {}),
        ...(shouldAttachBuiltinImage
          ? {
              imageUrl: builtin.imageUrl,
              mediaType: matchedFs.mediaType || builtin.mediaType || 'image',
            }
          : {}),
        ...(shouldAttachBuiltinAnswerImage
          ? { answerImageUrl: builtin.answerImageUrl }
          : {}),
        ...(shouldAttachBuiltinTop10
          ? {
              top10Entries: builtin.top10Entries,
              top10Criteria: matchedFs.top10Criteria || builtin.top10Criteria,
              top10RelevantDate: matchedFs.top10RelevantDate || builtin.top10RelevantDate,
              top10Tiebreakers: matchedFs.top10Tiebreakers || builtin.top10Tiebreakers,
            }
          : {}),
      });
    } else {
      mergedList.push(builtin);
    }
  }

  const seedById = new Map<string, { correctAnswer: string; acceptedAnswers: string[] }>();
  for (const seed of INITIAL_SEED_QUESTIONS) {
    if (Array.isArray(seed.acceptedAnswers) && seed.acceptedAnswers.length > 0) {
      const entry = { correctAnswer: seed.correctAnswer, acceptedAnswers: seed.acceptedAnswers };
      seedById.set(seed.id, entry);
      seedById.set(sanitizeId(seed.id), entry);
    }
  }

  firestoreQuestions.forEach((fq) => {
    if (fq.id === DELETED_BUILTIN_MANIFEST_DOC_ID) return;
    const cleanFqId = sanitizeId(fq.id);
    if (
      !builtinIds.has(fq.id) &&
      !builtinIds.has(cleanFqId) &&
      !deletedBuiltinIds.has(fq.id) &&
      !deletedBuiltinIds.has(cleanFqId)
    ) {
      const matchedSeed =
        (!fq.acceptedAnswers || fq.acceptedAnswers.length === 0)
          ? seedById.get(fq.id) || seedById.get(cleanFqId)
          : undefined;
      const shouldAttachSeedAccepted =
        matchedSeed &&
        normalizeAnswerText(fq.correctAnswer) === normalizeAnswerText(matchedSeed.correctAnswer);
      mergedList.push(
        shouldAttachSeedAccepted
          ? { ...fq, acceptedAnswers: matchedSeed.acceptedAnswers }
          : fq
      );
    }
  });

  return mergedList;
}

async function getAllBuiltinQuestionIdsSet(): Promise<Set<string>> {
  const expanded = await loadExpandedQuestionsBank();
  const ids = new Set<string>(expanded.map((q) => sanitizeId(q.id)));
  INITIAL_SEED_QUESTIONS.forEach((q) => ids.add(sanitizeId(q.id)));
  return ids;
}

async function removeQuestionIdFromDeletedManifestBestEffort(
  questionId: string
): Promise<void> {
  try {
    const manifestRef = doc(
      db,
      QUESTIONS_COLLECTION,
      DELETED_BUILTIN_MANIFEST_DOC_ID
    );
    const snap = await getDoc(manifestRef);
    if (snap.exists()) {
      await updateDoc(manifestRef, {
        deletedIds: arrayRemove(questionId),
        updatedAt: serverTimestamp(),
      });
      serviceCache.invalidate('deleted_builtin_ids');
      invalidatePersistentKeys([PERSISTENT_DELETED_BUILTIN_KEY]);
    }
  } catch {
    // Non-fatal if caller does not manage manifest
  }
}

// Optimized targeted query: fetch questions only for the selected subcategories used on the game board
export async function fetchQuestionsForSubcategories(
  subcategories: { id: string; name: string }[]
): Promise<TriviaQuestion[]> {
  if (!subcategories || subcategories.length === 0) return [];

  // Check if we already have the full approved questions in cache
  const cachedFull = serviceCache.get<TriviaQuestion[]>('approved_questions');
  if (cachedFull && cachedFull.length > 0) {
    return cachedFull.filter((q) =>
      subcategories.some((sub) =>
        matchesSubcategoryQuestion(q.category, sub.name, q.subcategoryId, sub.id)
      )
    );
  }

  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('questions_bootstrap', 'dedup_skip', 1, 'quota_paused_targeted_questions');
    return [];
  }

  // Otherwise, query Firestore specifically for these subcategory IDs / names in batches of 10
  try {
    const results: TriviaQuestion[] = [];
    const names = Array.from(new Set(subcategories.map((s) => s.name)));
    const chunkSize = 10;
    for (let i = 0; i < names.length; i += chunkSize) {
      if (isFirestoreQuotaPaused()) break;
      const chunk = names.slice(i, i + chunkSize);
      const q = query(
        collection(db, QUESTIONS_COLLECTION),
        where('category', 'in', chunk)
      );
      const snap = await getDocs(q);
      trackFirestoreOp('questions_bootstrap', 'read', Math.max(1, snap.size), 'questions_targeted_chunk');
      snap.docs.forEach((d) => {
        if (isDeletedBuiltinManifestDoc(d.id, d.data())) return;
        const item = mapDocToQuestion(d.id, d.data());
        if (item.status !== 'rejected') {
          results.push(item);
        }
      });
    }
    return results;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('questions_bootstrap', err);
    }
    console.warn('Targeted questions query error:', err);
    return [];
  }
}

export async function uploadQuestionImageToStorage(
  file: File,
  subcategoryIdOrCategory: string,
  questionIdHint?: string
): Promise<{ imageUrl: string; imageStoragePath: string }> {
  const validationError = validateQuestionImageFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  // 1. Read and verify selected file bytes before uploading
  try {
    const buffer = await file.arrayBuffer();
    if (!buffer || buffer.byteLength <= 0) {
      throw new Error('تعذر قراءة ملف الصورة المختار أو أن الملف فارغ.');
    }
  } catch (readErr: any) {
    throw new Error(
      readErr instanceof Error && readErr.message
        ? readErr.message
        : 'تعذر قراءة ملف الصورة المختار من الجهاز.'
    );
  }

  const { ext, contentType } = resolveQuestionImageMeta(file);
  const safeFolder = sanitizeId(subcategoryIdOrCategory || 'general');
  const safeQuestionPrefix = sanitizeId(questionIdHint || 'q');
  const uniqueToken = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const storagePath = `question-images/${safeFolder}/${safeQuestionPrefix}-${uniqueToken}.${ext}`;

  const storageRef = ref(storage, storagePath);
  const uploadTask = uploadBytesResumable(storageRef, file, {
    contentType,
  });

  let timeoutHandle: ReturnType<typeof setTimeout> | null = null;
  let timedOut = false;

  try {
    const snapshot = await new Promise<typeof uploadTask.snapshot>(
      (resolve, reject) => {
        timeoutHandle = setTimeout(() => {
          timedOut = true;
          try {
            uploadTask.cancel();
          } catch {
            // ignore cancel error
          }
          reject(
            new Error(
              'انتهت مهلة رفع الصورة إلى Firebase Storage. تأكد من تفعيل خدمة Firebase Storage في المشروع ومن استقرار الاتصال بالإنترنت.'
            )
          );
        }, 15000);

        uploadTask.on(
          'state_changed',
          undefined,
          (error) => {
            if (timeoutHandle) clearTimeout(timeoutHandle);
            reject(error);
          },
          () => {
            if (timeoutHandle) clearTimeout(timeoutHandle);
            resolve(uploadTask.snapshot);
          }
        );
      }
    );

    // 3. Extract verified HTTPS Download URL only after upload completes
    const downloadUrl = await getDownloadURL(snapshot.ref);
    if (!isValidHttpUrl(downloadUrl)) {
      throw new Error(
        'لم يتم استلام رابط تنزيل صالح (HTTPS) للصورة من Firebase Storage.'
      );
    }

    return {
      imageUrl: downloadUrl.trim(),
      imageStoragePath: storagePath,
    };
  } catch (err: any) {
    if (timeoutHandle) clearTimeout(timeoutHandle);
    const code = String(err?.code || 'unknown');
    const status = err?.status_ ?? err?.customData?.status ?? null;
    const rawMsg = String(err?.message || '');
    const serverResp = String(err?.serverResponse || err?.customData?.serverResponse || '');
    const combinedDetails = `${code} ${status ?? ''} ${rawMsg} ${serverResp}`.toLowerCase();
    const bucket = storage.app.options.storageBucket || 'unknown';
    const projectId = storage.app.options.projectId || 'unknown';

    console.error('[NIZAL Firebase Storage Upload Error]', {
      code,
      status,
      message: rawMsg,
      customData: err?.customData,
      serverResponse: serverResp,
      bucket,
      projectId,
      storagePath,
      contentType,
      fileName: file.name,
      fileSize: file.size,
      authUser: auth.currentUser
        ? {
            uid: auth.currentUser.uid,
            email: auth.currentUser.email,
            emailVerified: auth.currentUser.emailVerified,
          }
        : null,
    });

    if (timedOut) {
      throw new Error(`[storage/timeout] ${rawMsg}`);
    }
    if (code === 'storage/unauthorized' || code === 'storage/unauthenticated') {
      throw new Error(
        `[${code}] غير مصرح برفع الصورة إلى Firebase Storage. تأكد من تسجيل الدخول بحساب المشرف المفعّل ونشر قواعد الأمان (storage.rules).`
      );
    }
    if (
      code === 'storage/bucket-not-found' ||
      code === 'storage/project-not-found' ||
      status === 404 ||
      combinedDetails.includes('bucket does not exist') ||
      combinedDetails.includes('"code": 404') ||
      combinedDetails.includes('not found')
    ) {
      throw new Error(
        `[${code}${status ? ` | HTTP ${status}` : ''}] تعذر الرفع لأن حاوية التخزين (${bucket}) غير موجودة أو خدمة Firebase Storage غير مفعّلة في المشروع (${projectId}).`
      );
    }
    if (code === 'storage/retry-limit-exceeded') {
      throw new Error(
        `[storage/retry-limit-exceeded] تعذر إكمال رفع الصورة بسبب انقطاع أو بطء الاتصال بخادم Firebase Storage.`
      );
    }
    throw new Error(
      rawMsg
        ? `[${code}] فشل رفع الصورة إلى Firebase Storage: ${rawMsg}`
        : `[${code}] تعذر رفع الصورة إلى Firebase Storage. بيانات السؤال النصية محفوظة في النموذج ويمكنك إعادة المحاولة.`
    );
  }
}

export async function uploadQuestionImageToCloudinary(
  file: File,
  subcategoryIdOrCategory: string,
  questionIdHint?: string
): Promise<{ imageUrl: string; imageStoragePath: string }> {
  return uploadQuestionImageToCloudinarySigned(file, {
    scope: 'admin_question',
    folderHint: subcategoryIdOrCategory || 'general',
    questionIdHint: questionIdHint || 'q',
  });
}

export async function uploadQuestionAudioToStorage(
  file: File,
  subcategoryIdOrCategory: string,
  questionIdHint?: string
): Promise<{ audioUrl: string; audioStoragePath: string }> {
  const validationError = validateQuestionAudioFile(file);
  if (validationError) {
    throw new Error(validationError);
  }

  const lowerName = file.name.toLowerCase();
  const mime = (file.type || '').toLowerCase();
  let ext = 'mp3';
  let fallbackContentType = 'audio/mpeg';

  if (mime.includes('wav') || lowerName.endsWith('.wav')) {
    ext = 'wav';
    fallbackContentType = 'audio/wav';
  } else if (mime.includes('ogg') || lowerName.endsWith('.ogg')) {
    ext = 'ogg';
    fallbackContentType = 'audio/ogg';
  } else if (mime.includes('m4a') || mime === 'audio/mp4' || lowerName.endsWith('.m4a')) {
    ext = 'm4a';
    fallbackContentType = 'audio/mp4';
  } else if (mime.includes('aac') || lowerName.endsWith('.aac')) {
    ext = 'aac';
    fallbackContentType = 'audio/aac';
  } else if (mime.includes('webm') || lowerName.endsWith('.webm')) {
    ext = 'webm';
    fallbackContentType = 'audio/webm';
  }

  const safeFolder = sanitizeId(subcategoryIdOrCategory || 'general');
  const safeQuestionPrefix = sanitizeId(questionIdHint || 'q');
  const uniqueToken = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const storagePath = `question-audio/${safeFolder}/${safeQuestionPrefix}-${uniqueToken}.${ext}`;

  try {
    const storageRef = ref(storage, storagePath);
    const uploadPromise = (async () => {
      const snapshot = await uploadBytes(storageRef, file, {
        contentType: file.type || fallbackContentType,
      });
      return await getDownloadURL(snapshot.ref);
    })();

    const timeoutPromise = new Promise<string>((_, reject) =>
      setTimeout(
        () =>
          reject(
            new Error(
              'انتهت مهلة رفع المقطع الصوتي إلى Firebase Storage. تأكد من تفعيل خدمة Storage ومن سرعة اتصال الإنترنت.'
            )
          ),
        20000
      )
    );

    const downloadUrl = await Promise.race([uploadPromise, timeoutPromise]);
    if (!downloadUrl || !downloadUrl.startsWith('http')) {
      throw new Error('لم يتم استلام رابط صالح للمقطع الصوتي من Firebase Storage.');
    }

    return {
      audioUrl: downloadUrl,
      audioStoragePath: storagePath,
    };
  } catch (err: any) {
    const code = err?.code || '';
    if (code === 'storage/unauthorized') {
      throw new Error(
        'غير مصرح برفع المقطع الصوتي إلى Firebase Storage (تأكد من تسجيل الدخول بحساب المشرف وضبط قواعد Storage).'
      );
    }
    throw new Error(
      err instanceof Error
        ? err.message
        : 'تعذر رفع المقطع الصوتي إلى Firebase Storage. بيانات السؤال النصية محفوظة في النموذج ويمكنك إعادة المحاولة.'
    );
  }
}

export async function deleteQuestionImageFromStorage(
  storagePath?: string
): Promise<void> {
  if (!storagePath || !storagePath.trim()) return;
  if (storagePath.trim().startsWith('cloudinary:')) return;
  try {
    const storageRef = ref(storage, storagePath.trim());
    await deleteObject(storageRef);
  } catch (err: any) {
    // Ignore object-not-found or already deleted files so question operations never break
    if (err?.code !== 'storage/object-not-found') {
      console.warn('Could not delete old question image from Storage:', err);
    }
  }
}

export interface CreateQuestionPayload {
  id?: string;
  subcategoryId?: string;
  category: string; // Subcategory name
  questionText: string;
  questionType: QuestionType;
  mediaType?: QuestionMediaType;
  difficulty: DifficultyLevel;
  points: PointValue;
  options: string[];
  correctAnswer: string;
  acceptedAnswers?: string[];
  top10Entries?: Top10Entry[];
  top10Criteria?: string;
  top10RelevantDate?: string;
  top10Tiebreakers?: Top10TiebreakerPrompt[];
  explanation: string;
  source: string;
  status: ApprovalStatus;
  imageUrl?: string;
  imageStoragePath?: string;
  imageDescription?: string;
  answerImageUrl?: string;
  answerImageStoragePath?: string;
  audioUrl?: string;
  audioStoragePath?: string;
  audioMaxPlays?: number | null;
}

function sanitizeTop10PayloadFields(
  payload: Pick<
    CreateQuestionPayload,
    'questionType' | 'top10Entries' | 'top10Criteria' | 'top10RelevantDate' | 'top10Tiebreakers' | 'correctAnswer'
  >
): {
  resolvedQuestionType: 'direct' | 'top10';
  resolvedCorrectAnswer: string;
  extraFields: Record<string, unknown>;
} {
  if (payload.questionType !== 'top10') {
    return {
      resolvedQuestionType: 'direct',
      resolvedCorrectAnswer: payload.correctAnswer.trim().slice(0, 300),
      extraFields: {},
    };
  }

  const cleanEntries = Array.isArray(payload.top10Entries)
    ? payload.top10Entries
        .filter((e) => e && Number.isInteger(Number(e.rank)) && String(e.answer || '').trim().length > 0)
        .map((e) => ({
          rank: Number(e.rank),
          answer: String(e.answer).trim().slice(0, 120),
          ...(Array.isArray(e.acceptedAnswers) && e.acceptedAnswers.length > 0
            ? {
                acceptedAnswers: e.acceptedAnswers
                  .map((a) => String(a).trim().slice(0, 120))
                  .filter(Boolean)
                  .slice(0, 12),
              }
            : {}),
        }))
        .sort((a, b) => a.rank - b.rank)
    : [];

  if (cleanEntries.length !== 10 || cleanEntries.some((e, i) => e.rank !== i + 1)) {
    throw new Error('يجب أن يحتوي سؤال Top 10 على 10 إجابات مرتبة من المركز 1 إلى المركز 10.');
  }

  const summaryAnswer =
    payload.correctAnswer.trim().slice(0, 300) ||
    cleanEntries.map((e) => e.answer).join('، ').slice(0, 300);

  const cleanTiebreakers = Array.isArray(payload.top10Tiebreakers)
    ? payload.top10Tiebreakers
        .filter((t) => t && String(t.prompt || '').trim() && String(t.correctAnswer || '').trim())
        .slice(0, 8)
        .map((t, idx) => ({
          id: String(t.id || `tb-${idx + 1}`).trim().slice(0, 64),
          prompt: String(t.prompt).trim().slice(0, 300),
          correctAnswer: String(t.correctAnswer).trim().slice(0, 160),
          ...(Array.isArray(t.acceptedAnswers) && t.acceptedAnswers.length > 0
            ? {
                acceptedAnswers: t.acceptedAnswers
                  .map((a) => String(a).trim().slice(0, 120))
                  .filter(Boolean)
                  .slice(0, 12),
              }
            : {}),
        }))
    : [];

  const extraFields: Record<string, unknown> = {
    top10Entries: cleanEntries,
    ...(payload.top10Criteria && payload.top10Criteria.trim()
      ? { top10Criteria: payload.top10Criteria.trim().slice(0, 300) }
      : {}),
    ...(payload.top10RelevantDate && payload.top10RelevantDate.trim()
      ? { top10RelevantDate: payload.top10RelevantDate.trim().slice(0, 80) }
      : {}),
    ...(cleanTiebreakers.length > 0 ? { top10Tiebreakers: cleanTiebreakers } : {}),
  };

  return {
    resolvedQuestionType: 'top10',
    resolvedCorrectAnswer: summaryAnswer,
    extraFields,
  };
}

export function sanitizeMediaFieldsForWrite(
  payload: Omit<CreateQuestionPayload, 'id'>
): {
  mediaType: QuestionMediaType;
  imageUrl: string;
  imageStoragePath: string;
  imageDescription: string;
  answerImageUrl: string;
  answerImageStoragePath: string;
  audioUrl: string;
  audioStoragePath: string;
  audioMaxPlays: number | null;
} {
  const rawImageUrl = (payload.imageUrl || '').trim();
  if (rawImageUrl.startsWith('data:') || rawImageUrl.startsWith('blob:')) {
    throw new Error('لا يُسمح بتخزين الصور المؤقتة أو بصيغة Base64 داخل مستندات Firestore.');
  }
  const rawAnswerImageUrl = (payload.answerImageUrl || '').trim();
  if (
    rawAnswerImageUrl.startsWith('data:') ||
    rawAnswerImageUrl.startsWith('blob:')
  ) {
    throw new Error('لا يُسمح بتخزين صور الإجابة المؤقتة أو بصيغة Base64 داخل مستندات Firestore.');
  }
  const rawAudioUrl = (payload.audioUrl || '').trim();
  if (rawAudioUrl.startsWith('data:') || rawAudioUrl.startsWith('blob:')) {
    throw new Error('لا يُسمح بتخزين الملفات الصوتية المؤقتة أو بصيغة Base64 داخل مستندات Firestore.');
  }

  const validImageUrl = isValidHttpUrl(rawImageUrl)
    ? rawImageUrl.slice(0, 2000)
    : '';
  const validAnswerImageUrl = isValidHttpUrl(rawAnswerImageUrl)
    ? rawAnswerImageUrl.slice(0, 2000)
    : '';
  const validAnswerImageStoragePath = validAnswerImageUrl
    ? (payload.answerImageStoragePath || '').trim().slice(0, 500)
    : '';
  const validAudioUrl = isValidHttpUrl(rawAudioUrl)
    ? rawAudioUrl.slice(0, 2000)
    : '';

  // Never silently downgrade an image/audio question to text with an empty URL
  if (payload.mediaType === 'image' && !validImageUrl) {
    throw new Error(
      'فشل التحقق من رابط الصورة: لا يمكن حفظ سؤال مصوّر بقيمة imageUrl فارغة أو غير صالحة.'
    );
  }
  if (payload.mediaType === 'audio' && !validAudioUrl) {
    throw new Error(
      'فشل التحقق من الرابط الصوتي: لا يمكن حفظ سؤال صوتي بقيمة audioUrl فارغة أو غير صالحة.'
    );
  }

  const resolvedMediaType = inferQuestionMediaType({
    mediaType: payload.mediaType,
    imageUrl: validImageUrl,
    audioUrl: validAudioUrl,
  });

  if (resolvedMediaType === 'audio') {
    return {
      mediaType: 'audio',
      imageUrl: '',
      imageStoragePath: '',
      imageDescription: '',
      answerImageUrl: validAnswerImageUrl,
      answerImageStoragePath: validAnswerImageStoragePath,
      audioUrl: validAudioUrl,
      audioStoragePath: validAudioUrl
        ? (payload.audioStoragePath || '').trim().slice(0, 500)
        : '',
      audioMaxPlays: normalizeAudioMaxPlays(payload.audioMaxPlays),
    };
  }

  if (resolvedMediaType === 'image') {
    return {
      mediaType: 'image',
      imageUrl: validImageUrl,
      imageStoragePath: validImageUrl
        ? (payload.imageStoragePath || '').trim().slice(0, 500)
        : '',
      imageDescription: '',
      answerImageUrl: validAnswerImageUrl,
      answerImageStoragePath: validAnswerImageStoragePath,
      audioUrl: '',
      audioStoragePath: '',
      audioMaxPlays: null,
    };
  }

  return {
    mediaType: 'text',
    imageUrl: '',
    imageStoragePath: '',
    imageDescription: '',
    answerImageUrl: validAnswerImageUrl,
    answerImageStoragePath: validAnswerImageStoragePath,
    audioUrl: '',
    audioStoragePath: '',
    audioMaxPlays: null,
  };
}

export async function createQuestionInFirestore(
  payload: CreateQuestionPayload,
  authorId: string
): Promise<string> {
  const docId = sanitizeId(
    payload.id || `q-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
  );
  const cleanQuestionText = payload.questionText.trim().slice(0, 600);
  const cleanCorrectAnswer = payload.correctAnswer.trim().slice(0, 300);
  const needsReview = requiresMcqOptionsToMakeSense(
    cleanQuestionText,
    cleanCorrectAnswer
  );
  const resolvedStatus: ApprovalStatus =
    payload.status === 'approved' && needsReview ? 'pending' : payload.status;

  const mediaFields = sanitizeMediaFieldsForWrite(payload);
  const top10Sanitized = sanitizeTop10PayloadFields(payload);

  const docData: Record<string, any> = {
    id: docId,
    category: payload.category.trim().slice(0, 80),
    questionText: cleanQuestionText,
    questionType: top10Sanitized.resolvedQuestionType,
    mediaType: mediaFields.mediaType,
    difficulty: payload.difficulty,
    points: Number(payload.points),
    options: [],
    correctAnswer: top10Sanitized.resolvedCorrectAnswer,
    ...(Array.isArray(payload.acceptedAnswers) && payload.acceptedAnswers.length > 0
      ? {
          acceptedAnswers: payload.acceptedAnswers
            .map((a) => String(a).trim().slice(0, 120))
            .filter(Boolean)
            .slice(0, 16),
        }
      : {}),
    ...top10Sanitized.extraFields,
    explanation: (payload.explanation || '').trim().slice(0, 800),
    source: (payload.source || '').trim().slice(0, 300),
    status: resolvedStatus,
    imageUrl: mediaFields.imageUrl,
    imageStoragePath: mediaFields.imageStoragePath,
    imageDescription: '',
    answerImageUrl: mediaFields.answerImageUrl,
    answerImageStoragePath: mediaFields.answerImageStoragePath,
    audioUrl: mediaFields.audioUrl,
    audioStoragePath: mediaFields.audioStoragePath,
    audioMaxPlays: mediaFields.audioMaxPlays,
    authorId: authorId.slice(0, 128),
    createdAt: serverTimestamp(),
    reviewedAt: serverTimestamp(),
  };

  if (payload.subcategoryId) {
    docData.subcategoryId = sanitizeId(payload.subcategoryId);
  }

  try {
    await setDoc(doc(db, QUESTIONS_COLLECTION, docId), docData);
    await removeQuestionIdFromDeletedManifestBestEffort(docId);
    serviceCache.invalidate('approved_questions');
    serviceCache.invalidate('admin_questions');
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();
    return docId;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `${QUESTIONS_COLLECTION}/${docId}`
    );
  }
}

export async function updateQuestionInFirestore(
  questionId: string,
  payload: Omit<CreateQuestionPayload, 'id'>,
  authorId: string = 'system'
): Promise<void> {
  const cleanQuestionText = payload.questionText.trim().slice(0, 600);
  const cleanCorrectAnswer = payload.correctAnswer.trim().slice(0, 300);
  const needsReview = requiresMcqOptionsToMakeSense(
    cleanQuestionText,
    cleanCorrectAnswer
  );
  const resolvedStatus: ApprovalStatus =
    payload.status === 'approved' && needsReview ? 'pending' : payload.status;

  const mediaFields = sanitizeMediaFieldsForWrite(payload);
  const top10Sanitized = sanitizeTop10PayloadFields(payload);

  const updateData: Record<string, any> = {
    category: payload.category.trim().slice(0, 80),
    questionText: cleanQuestionText,
    questionType: top10Sanitized.resolvedQuestionType,
    mediaType: mediaFields.mediaType,
    difficulty: payload.difficulty,
    points: Number(payload.points),
    options: [],
    correctAnswer: top10Sanitized.resolvedCorrectAnswer,
    ...(Array.isArray(payload.acceptedAnswers) && payload.acceptedAnswers.length > 0
      ? {
          acceptedAnswers: payload.acceptedAnswers
            .map((a) => String(a).trim().slice(0, 120))
            .filter(Boolean)
            .slice(0, 16),
        }
      : {}),
    ...top10Sanitized.extraFields,
    explanation: (payload.explanation || '').trim().slice(0, 800),
    source: (payload.source || '').trim().slice(0, 300),
    status: resolvedStatus,
    imageUrl: mediaFields.imageUrl,
    imageStoragePath: mediaFields.imageStoragePath,
    imageDescription: '',
    answerImageUrl: mediaFields.answerImageUrl,
    answerImageStoragePath: mediaFields.answerImageStoragePath,
    audioUrl: mediaFields.audioUrl,
    audioStoragePath: mediaFields.audioStoragePath,
    audioMaxPlays: mediaFields.audioMaxPlays,
    reviewedAt: serverTimestamp(),
  };

  if (payload.subcategoryId) {
    updateData.subcategoryId = sanitizeId(payload.subcategoryId);
  }

  const cleanDocId = sanitizeId(questionId);
  const docRef = doc(db, QUESTIONS_COLLECTION, cleanDocId);

  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, updateData);
    } else {
      // Document is being persisted from the question bank for the first time
      await setDoc(docRef, {
        id: cleanDocId,
        authorId: authorId.slice(0, 128),
        createdAt: serverTimestamp(),
        ...updateData,
      });
    }
    serviceCache.invalidate('approved_questions');
    serviceCache.invalidate('admin_questions');
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `${QUESTIONS_COLLECTION}/${cleanDocId}`
    );
  }
}

type BuiltinQuestionLike = Omit<
  TriviaQuestion,
  'status' | 'authorId' | 'createdAt' | 'reviewedAt'
> &
  Partial<Pick<TriviaQuestion, 'status' | 'authorId' | 'createdAt' | 'reviewedAt'>>;

function buildBuiltinQuestionFirestorePayload(
  fallback: BuiltinQuestionLike,
  cleanDocId: string,
  status: ApprovalStatus
): Record<string, unknown> {
  const isTop10 =
    fallback.questionType === 'top10' &&
    Array.isArray(fallback.top10Entries) &&
    fallback.top10Entries.length === 10;

  const payload: Record<string, unknown> = {
    id: cleanDocId,
    category: (fallback.category || 'معلومات عامة').trim().slice(0, 80) || 'معلومات عامة',
    questionText: (fallback.questionText || '').trim().slice(0, 600),
    questionType: isTop10 ? 'top10' : 'direct',
    difficulty: fallback.difficulty,
    points: fallback.points,
    options: [],
    correctAnswer: (fallback.correctAnswer || '').trim().slice(0, 300),
    ...(isTop10 && fallback.top10Entries
      ? {
          top10Entries: fallback.top10Entries,
          ...(fallback.top10Criteria ? { top10Criteria: fallback.top10Criteria.slice(0, 300) } : {}),
          ...(fallback.top10RelevantDate ? { top10RelevantDate: fallback.top10RelevantDate.slice(0, 80) } : {}),
          ...(Array.isArray(fallback.top10Tiebreakers) && fallback.top10Tiebreakers.length > 0
            ? { top10Tiebreakers: fallback.top10Tiebreakers.slice(0, 8) }
            : {}),
        }
      : {}),
    explanation: (fallback.explanation || '').trim().slice(0, 800),
    source: (fallback.source || 'بنك أسئلة نِزال المعتمد').trim().slice(0, 300),
    status,
    imageUrl: fallback.imageUrl || '',
    imageDescription: '',
    answerImageUrl: fallback.answerImageUrl || '',
    authorId: fallback.authorId || 'system',
    createdAt: serverTimestamp(),
    reviewedAt: serverTimestamp(),
  };

  if (fallback.subcategoryId && fallback.subcategoryId.trim()) {
    payload.subcategoryId = sanitizeId(fallback.subcategoryId);
  }
  if (fallback.audioUrl) {
    payload.audioUrl = fallback.audioUrl;
  }
  if (fallback.mediaType) {
    payload.mediaType = fallback.mediaType;
  }

  return payload;
}

export async function updateQuestionStatusInFirestore(
  questionId: string,
  status: ApprovalStatus
): Promise<void> {
  const cleanDocId = sanitizeId(questionId);
  const docRef = doc(db, QUESTIONS_COLLECTION, cleanDocId);
  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, {
        status,
        reviewedAt: serverTimestamp(),
      });
    } else {
      // Document from expanded/seed question bank being approved/reviewed for the first time
      const expandedQuestions = await loadExpandedQuestionsBank();
      const seedMatch = INITIAL_SEED_QUESTIONS.find(
        (q) => q.id === questionId || sanitizeId(q.id) === cleanDocId
      );
      const fallback: BuiltinQuestionLike | undefined =
        expandedQuestions.find((q) => q.id === questionId || sanitizeId(q.id) === cleanDocId) ||
        (seedMatch ? { ...seedMatch, status: 'approved', authorId: 'system' } : undefined);
      if (fallback) {
        await setDoc(
          docRef,
          buildBuiltinQuestionFirestorePayload(fallback, cleanDocId, status),
          { merge: true }
        );
      }
    }
    serviceCache.invalidate('approved_questions');
    serviceCache.invalidate('admin_questions');
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `${QUESTIONS_COLLECTION}/${cleanDocId}`
    );
  }
}

export async function deleteQuestionFromFirestore(
  questionId: string,
  _imageStoragePath?: string
): Promise<void> {
  const cleanId = sanitizeId(questionId);
  if (!cleanId || cleanId === DELETED_BUILTIN_MANIFEST_DOC_ID) return;

  try {
    await deleteDoc(doc(db, QUESTIONS_COLLECTION, cleanId));
    const builtinIds = await getAllBuiltinQuestionIdsSet();
    if (builtinIds.has(cleanId)) {
      const manifestRef = doc(
        db,
        QUESTIONS_COLLECTION,
        DELETED_BUILTIN_MANIFEST_DOC_ID
      );
      const manifestSnap = await getDoc(manifestRef);
      if (manifestSnap.exists()) {
        await updateDoc(manifestRef, {
          id: DELETED_BUILTIN_MANIFEST_DOC_ID,
          status: 'manifest',
          deletedIds: arrayUnion(cleanId),
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(manifestRef, {
          id: DELETED_BUILTIN_MANIFEST_DOC_ID,
          status: 'manifest',
          deletedIds: [cleanId],
          updatedAt: serverTimestamp(),
        });
      }
    }
    serviceCache.invalidate('approved_questions');
    serviceCache.invalidate('admin_questions');
    serviceCache.invalidate('deleted_builtin_ids');
    invalidatePersistentKeys([PERSISTENT_DELETED_BUILTIN_KEY]);
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.DELETE,
      `${QUESTIONS_COLLECTION}/${cleanId}`
    );
  }
}

export async function bulkUpdateStatusInFirestore(
  questionIds: string[],
  status: ApprovalStatus
): Promise<{
  processedCount: number;
  writtenCount: number;
  skippedAlreadyTargetCount: number;
}> {
  const uniqueIds = Array.from(
    new Set(questionIds.map((id) => sanitizeId(id)).filter(Boolean))
  ).filter((id) => id !== DELETED_BUILTIN_MANIFEST_DOC_ID);
  if (uniqueIds.length === 0) {
    return { processedCount: 0, writtenCount: 0, skippedAlreadyTargetCount: 0 };
  }

  if (isFirestoreQuotaPaused()) {
    throw new Error(
      'تم إيقاف عمليات الكتابة مؤقتاً بسبب تجاوز حصة Firestore اليومية. حاول مرة أخرى بعد قليل.'
    );
  }

  try {
    const [existingDocs, expandedQuestions] = await Promise.all([
      fetchAllQuestionsForAdmin(false),
      loadExpandedQuestionsBank(),
    ]);

    const existingStatusById = new Map<string, ApprovalStatus>();
    for (const q of existingDocs) {
      existingStatusById.set(q.id, q.status);
      existingStatusById.set(sanitizeId(q.id), q.status);
    }

    const builtinById = new Map<string, BuiltinQuestionLike>();
    for (const q of INITIAL_SEED_QUESTIONS) {
      const normalizedSeed: BuiltinQuestionLike = {
        ...q,
        status: 'approved',
        authorId: 'system',
      };
      builtinById.set(q.id, normalizedSeed);
      builtinById.set(sanitizeId(q.id), normalizedSeed);
    }
    for (const q of expandedQuestions) {
      builtinById.set(q.id, q);
      builtinById.set(sanitizeId(q.id), q);
    }

    type BulkWriteOp =
      | { kind: 'update'; id: string }
      | { kind: 'set'; id: string; fallback: BuiltinQuestionLike };

    const ops: BulkWriteOp[] = [];
    for (const id of uniqueIds) {
      const existingStatus = existingStatusById.get(id);
      if (existingStatus !== undefined) {
        if (existingStatus !== status) {
          ops.push({ kind: 'update', id });
        }
        continue;
      }

      const fallback = builtinById.get(id);
      if (fallback && fallback.status !== status) {
        ops.push({ kind: 'set', id, fallback });
      }
    }

    for (let i = 0; i < ops.length; i += FIRESTORE_BATCH_LIMIT) {
      const chunk = ops.slice(i, i + FIRESTORE_BATCH_LIMIT);
      const batch = writeBatch(db);
      chunk.forEach((op) => {
        const docRef = doc(db, QUESTIONS_COLLECTION, op.id);
        if (op.kind === 'update') {
          batch.update(docRef, {
            status,
            reviewedAt: serverTimestamp(),
          });
        } else {
          batch.set(
            docRef,
            buildBuiltinQuestionFirestorePayload(op.fallback, op.id, status),
            { merge: true }
          );
        }
      });
      await batch.commit();
    }

    serviceCache.invalidate('approved_questions');
    serviceCache.invalidate('admin_questions');
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();

    return {
      processedCount: uniqueIds.length,
      writtenCount: ops.length,
      skippedAlreadyTargetCount: uniqueIds.length - ops.length,
    };
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      triggerFirestoreQuotaCooldown('questions_bulk_status', error);
    }
    handleFirestoreError(error, OperationType.WRITE, QUESTIONS_COLLECTION);
  }
}

export async function bulkDeleteFromFirestore(
  questionIds: string[]
): Promise<{
  deletedCount: number;
  batchCount: number;
  suppressedBuiltinCount: number;
}> {
  const uniqueIds = Array.from(
    new Set(questionIds.map((id) => sanitizeId(id)).filter(Boolean))
  ).filter((id) => id !== DELETED_BUILTIN_MANIFEST_DOC_ID);

  if (uniqueIds.length === 0) {
    return { deletedCount: 0, batchCount: 0, suppressedBuiltinCount: 0 };
  }

  if (isFirestoreQuotaPaused()) {
    throw new Error(
      'تم إيقاف عمليات الحذف مؤقتاً بسبب تجاوز حصة Firestore اليومية. حاول مرة أخرى بعد قليل.'
    );
  }

  let batchCount = 0;
  try {
    let firestoreDeleteIds = uniqueIds;
    try {
      const existingDocs = await fetchAllQuestionsForAdmin(false);
      const existingIdSet = new Set<string>();
      existingDocs.forEach((q) => {
        existingIdSet.add(q.id);
        existingIdSet.add(sanitizeId(q.id));
      });
      firestoreDeleteIds = uniqueIds.filter((id) => existingIdSet.has(id));
    } catch {
      firestoreDeleteIds = uniqueIds;
    }

    for (let i = 0; i < firestoreDeleteIds.length; i += FIRESTORE_BATCH_LIMIT) {
      const chunk = firestoreDeleteIds.slice(i, i + FIRESTORE_BATCH_LIMIT);
      const batch = writeBatch(db);
      chunk.forEach((id) => {
        batch.delete(doc(db, QUESTIONS_COLLECTION, id));
      });
      await batch.commit();
      batchCount++;
    }

    const builtinIds = await getAllBuiltinQuestionIdsSet();
    const builtinToSuppress = uniqueIds.filter((id) => builtinIds.has(id));
    if (builtinToSuppress.length > 0) {
      const manifestRef = doc(
        db,
        QUESTIONS_COLLECTION,
        DELETED_BUILTIN_MANIFEST_DOC_ID
      );
      const manifestSnap = await getDoc(manifestRef);
      const existingDeleted: string[] =
        manifestSnap.exists() && Array.isArray(manifestSnap.data()?.deletedIds)
          ? manifestSnap.data().deletedIds.map((id: unknown) => String(id))
          : [];
      const mergedDeletedIds = Array.from(
        new Set([...existingDeleted, ...builtinToSuppress])
      );
      if (manifestSnap.exists()) {
        await updateDoc(manifestRef, {
          id: DELETED_BUILTIN_MANIFEST_DOC_ID,
          status: 'manifest',
          deletedIds: mergedDeletedIds,
          updatedAt: serverTimestamp(),
        });
      } else {
        await setDoc(manifestRef, {
          id: DELETED_BUILTIN_MANIFEST_DOC_ID,
          status: 'manifest',
          deletedIds: mergedDeletedIds,
          updatedAt: serverTimestamp(),
        });
      }
    }

    serviceCache.invalidate('approved_questions');
    serviceCache.invalidate('admin_questions');
    serviceCache.invalidate('deleted_builtin_ids');
    invalidatePersistentKeys([PERSISTENT_DELETED_BUILTIN_KEY]);
    markQuestionsCacheInvalidatedByAdmin();
    void invalidateSharedPublicCatalogBestEffort();

    return {
      deletedCount: uniqueIds.length,
      batchCount,
      suppressedBuiltinCount: builtinToSuppress.length,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, QUESTIONS_COLLECTION);
  }
}

export async function seedInitialQuestionsToFirestore(
  authorId: string,
  existingIds: Set<string>
): Promise<number> {
  if (isFirestoreQuotaPaused()) {
    return 0;
  }

  const batch = writeBatch(db);
  let metadataBatchOps = 0;
  let addedCount = 0;

  // Ensure default main categories exist in Firestore without overwriting existing ones
  const mainSnap = await getDocs(collection(db, MAIN_CATEGORIES_COLLECTION));
  const existingMainIds = new Set(mainSnap.docs.map((d) => d.id));
  for (const mc of MAIN_CATEGORIES) {
    if (!existingMainIds.has(mc.id)) {
      batch.set(doc(db, MAIN_CATEGORIES_COLLECTION, mc.id), {
        id: mc.id,
        name: mc.name,
        description: mc.description,
        tagline: mc.tagline,
        imageUrl: mc.imageUrl || '',
        sortOrder: mc.sortOrder,
        isActive: true,
        isDeleted: false,
        accentColor: mc.accentColor,
        bgTint: mc.bgTint,
        borderTint: mc.borderTint,
        iconName: mc.iconName,
        updatedBy: authorId.slice(0, 128),
        updatedAt: serverTimestamp(),
      });
      metadataBatchOps++;
    }
  }

  // Ensure default subcategories exist in Firestore without overwriting existing ones
  const subSnap = await getDocs(collection(db, SUBCATEGORIES_COLLECTION));
  const existingSubIds = new Set(subSnap.docs.map((d) => d.id));
  for (const sub of DEFAULT_SUBCATEGORIES) {
    if (!existingSubIds.has(sub.id)) {
      batch.set(doc(db, SUBCATEGORIES_COLLECTION, sub.id), {
        id: sub.id,
        name: sub.name,
        mainCategoryId: sub.mainCategoryId,
        mainCategory: sub.mainCategory,
        description: sub.description,
        sortOrder: sub.sortOrder,
        isActive: true,
        isDeleted: false,
        imageUrl: '',
        authorId: authorId.slice(0, 128),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      metadataBatchOps++;
    }
  }

  if (metadataBatchOps > 0) {
    try {
      await batch.commit();
      trackFirestoreOp('questions_bootstrap', 'write', metadataBatchOps, 'seed_metadata_categories');
    } catch (metaErr) {
      if (isFirestoreQuotaExceededError(metaErr)) {
        triggerFirestoreQuotaCooldown('questions_bootstrap', metaErr);
      }
      throw metaErr;
    }
  }

  // Combine full expanded question bank with legacy seed questions (deduplicated by ID)
  const legacyItems: TriviaQuestion[] = INITIAL_SEED_QUESTIONS.map((seed) => ({
    id: seed.id,
    category: seed.category,
    questionText: seed.questionText,
    questionType: seed.questionType,
    difficulty: seed.difficulty,
    points: seed.points,
    options: seed.options || [],
    correctAnswer: seed.correctAnswer,
    ...(Array.isArray(seed.acceptedAnswers) && seed.acceptedAnswers.length > 0
      ? { acceptedAnswers: seed.acceptedAnswers }
      : {}),
    explanation: seed.explanation,
    source: seed.source,
    status: 'approved',
    authorId: 'system',
    createdAt: new Date().toISOString(),
    reviewedAt: new Date().toISOString(),
  }));

  const expandedQuestions = await loadExpandedQuestionsBank();
  const combinedItems: TriviaQuestion[] = [
    ...expandedQuestions,
    ...legacyItems,
  ];

  const seenIds = new Set<string>();
  const uniqueItems: TriviaQuestion[] = [];
  for (const item of combinedItems) {
    const cleanId = sanitizeId(item.id);
    if (!seenIds.has(cleanId) && !existingIds.has(cleanId)) {
      seenIds.add(cleanId);
      uniqueItems.push(item);
    }
  }

  // Commit in safe chunks of 100 documents per batch to avoid limits and timeouts
  const BATCH_CHUNK_SIZE = 100;
  for (let i = 0; i < uniqueItems.length; i += BATCH_CHUNK_SIZE) {
    if (isFirestoreQuotaPaused()) {
      break;
    }

    const chunk = uniqueItems.slice(i, i + BATCH_CHUNK_SIZE);
    const chunkBatch = writeBatch(db);

    for (const item of chunk) {
      const cleanId = sanitizeId(item.id);
      const docRef = doc(db, QUESTIONS_COLLECTION, cleanId);
      const cleanSubcategoryId = item.subcategoryId
        ? sanitizeId(item.subcategoryId)
        : undefined;

      const isTop10Seed =
        item.questionType === 'top10' &&
        Array.isArray(item.top10Entries) &&
        item.top10Entries.length === 10;

      chunkBatch.set(docRef, {
        id: cleanId,
        ...(cleanSubcategoryId ? { subcategoryId: cleanSubcategoryId } : {}),
        category: item.category.trim().slice(0, 80),
        questionText: item.questionText.trim().slice(0, 600),
        questionType: isTop10Seed ? 'top10' : 'direct',
        difficulty: item.difficulty,
        points: item.points,
        options: [],
        correctAnswer: item.correctAnswer.trim().slice(0, 300),
        ...(isTop10Seed && item.top10Entries
          ? {
              top10Entries: item.top10Entries,
              ...(item.top10Criteria ? { top10Criteria: item.top10Criteria.slice(0, 300) } : {}),
              ...(item.top10RelevantDate ? { top10RelevantDate: item.top10RelevantDate.slice(0, 80) } : {}),
              ...(Array.isArray(item.top10Tiebreakers) && item.top10Tiebreakers.length > 0
                ? { top10Tiebreakers: item.top10Tiebreakers.slice(0, 8) }
                : {}),
            }
          : {}),
        explanation: (item.explanation || '').trim().slice(0, 800),
        source: (item.source || 'بنك أسئلة نِزال المعتمد').trim().slice(0, 300),
        status: item.status || 'pending',
        imageUrl: item.imageUrl || '',
        imageDescription: '',
        answerImageUrl: item.answerImageUrl || '',
        authorId: authorId.slice(0, 128),
        createdAt: serverTimestamp(),
        reviewedAt: serverTimestamp(),
      });
      addedCount++;
    }

    try {
      await chunkBatch.commit();
      trackFirestoreOp('questions_bootstrap', 'write', chunk.length, 'seed_questions_batch');
    } catch (batchErr) {
      if (isFirestoreQuotaExceededError(batchErr)) {
        triggerFirestoreQuotaCooldown('questions_bootstrap', batchErr);
      }
      console.error(`Batch commit failed at offset ${i}:`, batchErr);
      // Stop gracefully to keep successfully saved batches intact
      throw batchErr;
    }

    if (i + BATCH_CHUNK_SIZE < uniqueItems.length) {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }

  // Explicit admin seed restores built-in questions; clear any previous suppression manifest
  try {
    const manifestRef = doc(
      db,
      QUESTIONS_COLLECTION,
      DELETED_BUILTIN_MANIFEST_DOC_ID
    );
    const manifestSnap = await getDoc(manifestRef);
    if (manifestSnap.exists()) {
      await setDoc(manifestRef, {
        id: DELETED_BUILTIN_MANIFEST_DOC_ID,
        status: 'manifest',
        deletedIds: [],
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    console.warn('Could not reset deleted built-in manifest during seed:', err);
  }

  serviceCache.invalidate('approved_questions');
  serviceCache.invalidate('admin_questions');
  serviceCache.invalidate('deleted_builtin_ids');
  invalidatePersistentKeys([
    PERSISTENT_MAIN_CATS_KEY,
    PERSISTENT_ACTIVE_SUBS_KEY,
    PERSISTENT_ADMIN_SUBS_KEY,
    PERSISTENT_DELETED_BUILTIN_KEY,
  ]);
  markQuestionsCacheInvalidatedByAdmin();
  void invalidateSharedPublicCatalogBestEffort();

  return addedCount;
}

// Safely convert all existing MCQ questions in Firestore to Direct questions without deleting any data.
// If any question depends on options in its wording or lacks a clear answer, mark it as 'pending' for review.
export async function convertExistingQuestionsToDirectInFirestore(): Promise<{
  convertedCount: number;
  markedPendingCount: number;
}> {
  try {
    const snap = await getDocs(collection(db, QUESTIONS_COLLECTION));
    if (snap.empty) {
      return { convertedCount: 0, markedPendingCount: 0 };
    }

    const batch = writeBatch(db);
    let convertedCount = 0;
    let markedPendingCount = 0;
    let hasWrites = false;

    snap.docs.forEach((qDoc) => {
      const data = qDoc.data();
      if (isDeletedBuiltinManifestDoc(qDoc.id, data)) return;
      const qText = String(data.questionText || '').trim();
      const cAns = String(data.correctAnswer || '').trim();
      const currentType = String(data.questionType || '');
      if (currentType === 'top10') return;
      const currentOptions = Array.isArray(data.options) ? data.options : [];
      const currentStatus = (data.status || 'approved') as ApprovalStatus;
      const needsReview = requiresMcqOptionsToMakeSense(qText, cAns);

      const needsTypeOrOptionsUpdate =
        currentType === 'mcq' || currentType !== 'direct' || currentOptions.length > 0;
      const needsPendingStatusUpdate =
        currentStatus === 'approved' && needsReview;

      if (needsTypeOrOptionsUpdate || needsPendingStatusUpdate) {
        const nextStatus: ApprovalStatus = needsPendingStatusUpdate
          ? 'pending'
          : currentStatus;

        batch.update(doc(db, QUESTIONS_COLLECTION, qDoc.id), {
          questionType: 'direct',
          options: [],
          status: nextStatus,
          reviewedAt: serverTimestamp(),
        });
        hasWrites = true;

        if (needsPendingStatusUpdate) {
          markedPendingCount++;
        } else {
          convertedCount++;
        }
      }
    });

    if (hasWrites) {
      await batch.commit();
    }

    return { convertedCount, markedPendingCount };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, QUESTIONS_COLLECTION);
  }
}

export async function recordGameSessionInFirestore(session: {
  sessionId?: string;
  teams: { id: string; name: string; color: string; score: number }[];
  selectedSubcategories: string[];
  totalQuestionsPlayed: number;
  winnerTeamName: string;
  winnerScore: number;
  userId?: string | null;
}): Promise<string> {
  const sessionId =
    session.sessionId ||
    `session-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  try {
    const docRef = doc(db, 'gameSessions', sessionId);
    await setDoc(docRef, {
      sessionId,
      teams: session.teams.map((t) => ({
        id: t.id,
        name: t.name,
        color: t.color,
        score: t.score,
      })),
      selectedSubcategories: session.selectedSubcategories,
      totalQuestionsPlayed: session.totalQuestionsPlayed,
      winnerTeamName: session.winnerTeamName,
      winnerScore: session.winnerScore,
      userId: session.userId || null,
      createdAt: serverTimestamp(),
      completedAt: serverTimestamp(),
    });
    return sessionId;
  } catch (error) {
    console.warn('Could not record game session to Firestore:', error);
    return sessionId;
  }
}
