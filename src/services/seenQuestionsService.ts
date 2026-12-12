import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  QuestionDedupSettings,
  SeenQuestionRecord,
} from '../types/game';
import {
  buildSeenRecordId,
  DEFAULT_QUESTION_DEDUP_SETTINGS,
  normalizeSeenQuestionId,
} from '../utils/questionDedupLogic';
import {
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  subscribeFirestoreQuotaState,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';

const USER_SEEN_QUESTIONS_COLLECTION = 'userSeenQuestions';
const SETTINGS_COLLECTION = 'settings';
const QUESTION_DEDUP_DOC_ID = 'question_dedup';
const PENDING_SEEN_QUEUE_KEY = 'nizal_pending_seen_queue_v1';
const DEDUP_SETTINGS_STORAGE_KEY = 'nizal_question_dedup_settings_v1';
const SEEN_IDS_CACHE_KEY_PREFIX = 'nizal_seen_ids_cache_v1_';
const DISPLAY_TOKENS_STORAGE_KEY = 'nizal_seen_display_tokens_v1';

const SETTINGS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const SEEN_SERVER_SYNC_TTL_MS = 5 * 60 * 1000; // 5 minutes authoritative sync TTL per UID
const ADMIN_SEEN_CACHE_TTL_MS = 60 * 1000; // 60s admin tab-switch cache
const BATCH_FLUSH_THRESHOLD = 10; // Coalesce up to 10 new seen questions per writeBatch during active play
const BATCH_FLUSH_DEBOUNCE_MS = 45_000; // Coalesce idle pending writes into one batch after 45s
const DISPLAY_TOKEN_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_DISPLAY_TOKENS = 400;

interface PendingSeenQueueItem {
  id: string;
  userId: string;
  questionId: string;
  subcategoryId: string;
  category: string;
  seenAtMs: number;
  mode: 'local' | 'online';
}

interface UserSeenCacheEntry {
  allSeenIds: Set<string>;
  confirmedServerIds: Set<string>;
  lastServerSyncAt: number;
}

interface PersistedUserSeenCachePayload {
  timestamp?: number;
  serverSyncAt?: number;
  ids?: string[];
  confirmedIds?: string[];
}

export interface SeenQuestionsDbAdapter {
  fetchUserSeenDocs: (uid: string) => Promise<SeenQuestionRecord[]>;
  commitNewSeenBatch: (items: PendingSeenQueueItem[]) => Promise<void>;
  docExistsOnServer: (recordId: string) => Promise<boolean>;
  createSingleSeenDoc: (item: PendingSeenQueueItem) => Promise<void>;
}

function buildCreateSeenPayload(item: PendingSeenQueueItem): Record<string, unknown> {
  const cleanQuestionId = normalizeSeenQuestionId(item.questionId);
  const recordId = buildSeenRecordId(item.userId, cleanQuestionId);
  return {
    id: recordId,
    userId: item.userId.slice(0, 128),
    questionId: cleanQuestionId,
    subcategoryId: String(item.subcategoryId || '').slice(0, 128),
    category: String(item.category || 'عام').trim().slice(0, 80) || 'عام',
    firstSeenAtMs: item.seenAtMs,
    lastSeenAtMs: item.seenAtMs,
    seenCount: 1,
    mode: item.mode,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
}

const defaultDbAdapter: SeenQuestionsDbAdapter = {
  async fetchUserSeenDocs(uid: string): Promise<SeenQuestionRecord[]> {
    const q = query(
      collection(db, USER_SEEN_QUESTIONS_COLLECTION),
      where('userId', '==', uid)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapDocToSeenRecord(d.id, d.data()));
  },
  async commitNewSeenBatch(items: PendingSeenQueueItem[]): Promise<void> {
    const batch = writeBatch(db);
    for (const item of items) {
      const cleanQuestionId = normalizeSeenQuestionId(item.questionId);
      const recordId = buildSeenRecordId(item.userId, cleanQuestionId);
      const docRef = doc(db, USER_SEEN_QUESTIONS_COLLECTION, recordId);
      batch.set(docRef, buildCreateSeenPayload(item));
    }
    await batch.commit();
  },
  async docExistsOnServer(recordId: string): Promise<boolean> {
    const docRef = doc(db, USER_SEEN_QUESTIONS_COLLECTION, recordId);
    const snap = await getDoc(docRef);
    return snap.exists();
  },
  async createSingleSeenDoc(item: PendingSeenQueueItem): Promise<void> {
    const cleanQuestionId = normalizeSeenQuestionId(item.questionId);
    const recordId = buildSeenRecordId(item.userId, cleanQuestionId);
    const docRef = doc(db, USER_SEEN_QUESTIONS_COLLECTION, recordId);
    await setDoc(docRef, buildCreateSeenPayload(item));
  },
};

let dbAdapter: SeenQuestionsDbAdapter = defaultDbAdapter;

export function _setSeenQuestionsDbAdapterForTest(
  adapter?: SeenQuestionsDbAdapter | null
): void {
  dbAdapter = adapter || defaultDbAdapter;
}

let cachedDedupSettings: {
  data: QuestionDedupSettings;
  expiresAt: number;
} | null = null;

// In-memory mirror for pending queue so storage unavailability/errors never drop session writes
let memoryPendingQueue: PendingSeenQueueItem[] = [];
let pendingQueueHydrated = false;

// Persistent + in-memory display token dedup (survives page refresh / reconnect mid-question)
const recordedDisplayTokensMap = new Map<string, number>();
let displayTokensHydrated = false;

// Shared per-UID seen state (prevents duplicate reads/writes across components & rerenders)
const userCacheMap = new Map<string, UserSeenCacheEntry>();
const inflightHydrateMap = new Map<string, Promise<Set<string>>>();
const inflightFlushMap = new Map<string, Promise<number>>();
const flushDebounceTimers = new Map<string, ReturnType<typeof setTimeout>>();

type UserSeenSubscriber = (
  seenIds: Set<string>,
  records: SeenQuestionRecord[]
) => void;
const subscribersByUid = new Map<string, Set<UserSeenSubscriber>>();

// Admin cache & in-flight deduplication
let adminSeenCache: { records: SeenQuestionRecord[]; expiresAt: number } | null =
  null;
let inflightAdminFetch: Promise<SeenQuestionRecord[]> | null = null;

function isTransientNetworkError(err: unknown): boolean {
  if (!err) return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  const code =
    typeof err === 'object' && err !== null && 'code' in err
      ? String((err as { code?: unknown }).code || '').toLowerCase()
      : '';
  const msg =
    err instanceof Error
      ? err.message.toLowerCase()
      : typeof err === 'string'
      ? err.toLowerCase()
      : '';
  return (
    code.includes('unavailable') ||
    code.includes('deadline-exceeded') ||
    code.includes('aborted') ||
    code.includes('network') ||
    msg.includes('network') ||
    msg.includes('offline') ||
    msg.includes('failed to fetch') ||
    msg.includes('unavailable') ||
    msg.includes('timeout')
  );
}

function hydrateDisplayTokensOnce(): void {
  if (displayTokensHydrated) return;
  displayTokensHydrated = true;
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(DISPLAY_TOKENS_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Array<[string, number]>;
    if (!Array.isArray(parsed)) return;
    const cutoff = Date.now() - DISPLAY_TOKEN_TTL_MS;
    for (const entry of parsed) {
      if (
        Array.isArray(entry) &&
        typeof entry[0] === 'string' &&
        typeof entry[1] === 'number' &&
        Number.isFinite(entry[1]) &&
        entry[1] > cutoff
      ) {
        recordedDisplayTokensMap.set(entry[0], entry[1]);
      }
    }
  } catch {
    // ignore storage errors
  }
}

function persistDisplayTokens(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const cutoff = Date.now() - DISPLAY_TOKEN_TTL_MS;
    for (const [token, ts] of recordedDisplayTokensMap.entries()) {
      if (ts <= cutoff) {
        recordedDisplayTokensMap.delete(token);
      }
    }
    while (recordedDisplayTokensMap.size > MAX_DISPLAY_TOKENS) {
      const oldestKey = recordedDisplayTokensMap.keys().next().value;
      if (typeof oldestKey === 'string') {
        recordedDisplayTokensMap.delete(oldestKey);
      } else {
        break;
      }
    }
    localStorage.setItem(
      DISPLAY_TOKENS_STORAGE_KEY,
      JSON.stringify(Array.from(recordedDisplayTokensMap.entries()))
    );
  } catch {
    // ignore storage errors
  }
}

function hasRecordedDisplayToken(token: string): boolean {
  hydrateDisplayTokensOnce();
  const ts = recordedDisplayTokensMap.get(token);
  if (typeof ts !== 'number') return false;
  if (Date.now() - ts > DISPLAY_TOKEN_TTL_MS) {
    recordedDisplayTokensMap.delete(token);
    return false;
  }
  return true;
}

function markDisplayTokenRecorded(token: string): void {
  hydrateDisplayTokensOnce();
  recordedDisplayTokensMap.set(token, Date.now());
  persistDisplayTokens();
}

function readPersistedUserCache(uid: string): UserSeenCacheEntry | null {
  try {
    if (typeof localStorage === 'undefined' || !uid) return null;
    const raw = localStorage.getItem(`${SEEN_IDS_CACHE_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PersistedUserSeenCachePayload;
    const allSeenIds = new Set<string>(
      Array.isArray(parsed?.ids) ? parsed.ids.map((id) => String(id)) : []
    );
    const confirmedServerIds = new Set<string>(
      Array.isArray(parsed?.confirmedIds)
        ? parsed.confirmedIds.map((id) => normalizeSeenQuestionId(String(id)))
        : []
    );
    const lastServerSyncAt =
      typeof parsed?.serverSyncAt === 'number' && parsed.serverSyncAt > 0
        ? parsed.serverSyncAt
        : 0;
    return {
      allSeenIds,
      confirmedServerIds,
      lastServerSyncAt,
    };
  } catch {
    return null;
  }
}

function getOrLoadUserCacheEntry(uid: string): UserSeenCacheEntry {
  const existing = userCacheMap.get(uid);
  if (existing) return existing;

  const persisted = readPersistedUserCache(uid);
  const entry: UserSeenCacheEntry = persisted || {
    allSeenIds: new Set<string>(),
    confirmedServerIds: new Set<string>(),
    lastServerSyncAt: 0,
  };

  for (const pendingId of getPendingSeenIdsForUser(uid)) {
    entry.allSeenIds.add(pendingId);
  }

  userCacheMap.set(uid, entry);
  return entry;
}

function writePersistedUserCache(uid: string, entry: UserSeenCacheEntry): void {
  try {
    if (typeof localStorage === 'undefined' || !uid) return;
    localStorage.setItem(
      `${SEEN_IDS_CACHE_KEY_PREFIX}${uid}`,
      JSON.stringify({
        timestamp: Date.now(),
        serverSyncAt: entry.lastServerSyncAt,
        ids: Array.from(entry.allSeenIds),
        confirmedIds: Array.from(entry.confirmedServerIds),
      })
    );
  } catch {
    // ignore storage quota errors
  }
}

function notifyUserSeenSubscribers(
  uid: string,
  records: SeenQuestionRecord[] = []
): void {
  const subs = subscribersByUid.get(uid);
  if (!subs || subs.size === 0) return;
  const entry = getOrLoadUserCacheEntry(uid);
  const snapshotCopy = new Set<string>(entry.allSeenIds);
  subs.forEach((cb) => {
    try {
      cb(snapshotCopy, records);
    } catch {
      // ignore subscriber callback error
    }
  });
}

// Cross-tab synchronization inside the same browser (zero Firestore reads)
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event.key === null) {
      // localStorage.clear()
      userCacheMap.clear();
      pendingQueueHydrated = false;
      memoryPendingQueue = [];
      displayTokensHydrated = false;
      recordedDisplayTokensMap.clear();
      hydrateDisplayTokensOnce();
      for (const uid of Array.from(subscribersByUid.keys())) {
        getOrLoadUserCacheEntry(uid);
        notifyUserSeenSubscribers(uid);
      }
      return;
    }
    if (event.key.startsWith(SEEN_IDS_CACHE_KEY_PREFIX)) {
      const uid = event.key.slice(SEEN_IDS_CACHE_KEY_PREFIX.length);
      if (!uid) return;
      userCacheMap.delete(uid);
      getOrLoadUserCacheEntry(uid);
      notifyUserSeenSubscribers(uid);
    } else if (event.key === PENDING_SEEN_QUEUE_KEY) {
      pendingQueueHydrated = false;
      readPendingQueue();
    } else if (event.key === DISPLAY_TOKENS_STORAGE_KEY) {
      displayTokensHydrated = false;
      recordedDisplayTokensMap.clear();
      hydrateDisplayTokensOnce();
    }
  });
}

export function getCachedSeenIdsForUser(uid: string): Set<string> {
  if (!uid) return new Set<string>();
  const entry = getOrLoadUserCacheEntry(uid);
  const combined = new Set<string>(entry.allSeenIds);
  for (const id of getPendingSeenIdsForUser(uid)) {
    combined.add(id);
  }
  return combined;
}

function formatTimestamp(val: unknown): string {
  if (!val) return '';
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  if (typeof val === 'number') return new Date(val).toISOString();
  return '';
}

function isValidPendingQueueItem(item: unknown): item is PendingSeenQueueItem {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Record<string, unknown>;
  return (
    typeof candidate.id === 'string' &&
    candidate.id.length > 0 &&
    typeof candidate.userId === 'string' &&
    candidate.userId.length > 0 &&
    typeof candidate.questionId === 'string' &&
    candidate.questionId.length > 0
  );
}

function readPendingQueue(): PendingSeenQueueItem[] {
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(PENDING_SEEN_QUEUE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(isValidPendingQueueItem).map((entry) => ({
            id: entry.id,
            userId: entry.userId,
            questionId: entry.questionId,
            subcategoryId: String(entry.subcategoryId || ''),
            category: String(entry.category || 'عام'),
            seenAtMs:
              typeof entry.seenAtMs === 'number' && Number.isFinite(entry.seenAtMs)
                ? entry.seenAtMs
                : Date.now(),
            mode: (entry.mode === 'online' ? 'online' : 'local') as 'local' | 'online',
          }));
          memoryPendingQueue = valid;
          pendingQueueHydrated = true;
          return [...valid];
        }
      } else if (pendingQueueHydrated) {
        return [...memoryPendingQueue];
      }
    }
  } catch {
    // fall back to in-memory mirror if localStorage is unavailable or corrupted
  }
  pendingQueueHydrated = true;
  return [...memoryPendingQueue];
}

function writePendingQueue(items: PendingSeenQueueItem[]): void {
  memoryPendingQueue = [...items];
  pendingQueueHydrated = true;
  try {
    if (typeof localStorage === 'undefined') return;
    if (items.length === 0) {
      localStorage.removeItem(PENDING_SEEN_QUEUE_KEY);
    } else {
      localStorage.setItem(PENDING_SEEN_QUEUE_KEY, JSON.stringify(items));
    }
  } catch {
    // ignore storage quota errors; memoryPendingQueue preserves items for current session
  }
}

function enqueuePendingSeenItem(item: PendingSeenQueueItem): number {
  const existing = readPendingQueue();
  const idx = existing.findIndex((entry) => entry.id === item.id);
  if (idx >= 0) {
    existing[idx] = {
      ...existing[idx],
      seenAtMs: Math.max(existing[idx].seenAtMs, item.seenAtMs),
      mode: item.mode,
    };
  } else {
    existing.push(item);
  }
  writePendingQueue(existing);
  return existing.filter((entry) => entry.userId === item.userId).length;
}

function removePendingSeenItems(recordIds: Iterable<string>): void {
  const removeSet = new Set(recordIds);
  if (removeSet.size === 0) return;
  const existing = readPendingQueue();
  const next = existing.filter((entry) => !removeSet.has(entry.id));
  if (next.length !== existing.length) {
    writePendingQueue(next);
  }
}

function hasPendingSeenItem(recordId: string): boolean {
  const existing = readPendingQueue();
  return existing.some((entry) => entry.id === recordId);
}

export function getPendingSeenIdsForUser(uid: string): string[] {
  if (!uid) return [];
  const queue = readPendingQueue();
  const ids: string[] = [];
  for (const item of queue) {
    if (item.userId === uid) {
      ids.push(item.questionId);
      ids.push(normalizeSeenQuestionId(item.questionId));
    }
  }
  return ids;
}

export function clearPendingSeenQueueForUser(uid: string): void {
  if (!uid) return;
  const timer = flushDebounceTimers.get(uid);
  if (timer) {
    clearTimeout(timer);
    flushDebounceTimers.delete(uid);
  }
  const existing = readPendingQueue();
  const next = existing.filter((item) => item.userId !== uid);
  writePendingQueue(next);
  userCacheMap.delete(uid);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${SEEN_IDS_CACHE_KEY_PREFIX}${uid}`);
    }
  } catch {
    // ignore
  }
  notifyUserSeenSubscribers(uid, []);
}

export function invalidateUserSeenCache(uid: string): void {
  if (!uid) return;
  const entry = userCacheMap.get(uid);
  if (entry) {
    entry.lastServerSyncAt = 0;
  }
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(`${SEEN_IDS_CACHE_KEY_PREFIX}${uid}`);
    if (raw) {
      const parsed = JSON.parse(raw) as PersistedUserSeenCachePayload;
      localStorage.setItem(
        `${SEEN_IDS_CACHE_KEY_PREFIX}${uid}`,
        JSON.stringify({ ...parsed, serverSyncAt: 0 })
      );
    }
  } catch {
    // ignore
  }
}

function mapDocToSeenRecord(id: string, data: Record<string, any>): SeenQuestionRecord {
  return {
    id,
    userId: String(data.userId || ''),
    questionId: String(data.questionId || ''),
    subcategoryId: String(data.subcategoryId || ''),
    category: String(data.category || ''),
    firstSeenAtMs:
      typeof data.firstSeenAtMs === 'number' ? data.firstSeenAtMs : Date.now(),
    lastSeenAtMs:
      typeof data.lastSeenAtMs === 'number' ? data.lastSeenAtMs : Date.now(),
    seenCount: typeof data.seenCount === 'number' ? data.seenCount : 1,
    mode: data.mode === 'online' ? 'online' : 'local',
  };
}

function scheduleDebouncedFlush(uid: string): void {
  if (flushDebounceTimers.has(uid)) {
    clearTimeout(flushDebounceTimers.get(uid)!);
  }
  const timer = setTimeout(() => {
    flushDebounceTimers.delete(uid);
    void flushPendingSeenQuestions(uid);
  }, BATCH_FLUSH_DEBOUNCE_MS);
  flushDebounceTimers.set(uid, timer);
}

/**
 * Hydrate a signed-in user's seen question IDs from Firestore when the local cache
 * is cold or expired, deduplicating simultaneous in-flight requests across components.
 */
export async function hydrateUserSeenQuestions(
  uid: string,
  options?: { forceRefresh?: boolean }
): Promise<Set<string>> {
  const cleanUid = String(uid || '').trim().slice(0, 128);
  if (!cleanUid) return new Set<string>();

  const forceRefresh = Boolean(options?.forceRefresh);
  const entry = getOrLoadUserCacheEntry(cleanUid);
  const isCacheFresh =
    !forceRefresh &&
    entry.lastServerSyncAt > 0 &&
    Date.now() - entry.lastServerSyncAt < SEEN_SERVER_SYNC_TTL_MS;

  if (isCacheFresh) {
    trackFirestoreOp('seen_questions', 'cache_hit', 1, 'user_seen_cache');
    return new Set<string>(getCachedSeenIdsForUser(cleanUid));
  }

  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('seen_questions', 'dedup_skip', 1, 'quota_paused_hydrate');
    return new Set<string>(getCachedSeenIdsForUser(cleanUid));
  }

  const existingInflight = inflightHydrateMap.get(cleanUid);
  if (existingInflight) {
    return existingInflight;
  }

  const promise = (async () => {
    try {
      const records = await dbAdapter.fetchUserSeenDocs(cleanUid);
      trackFirestoreOp(
        'seen_questions',
        'read',
        Math.max(1, records.length),
        cleanUid
      );

      const previousEntry = userCacheMap.get(cleanUid) || readPersistedUserCache(cleanUid);
      const confirmedServerIds = new Set<string>();
      const authoritativeIds = new Set<string>();
      const alreadyOnServerQueueIds: string[] = [];

      for (const rec of records) {
        const cleanQ = normalizeSeenQuestionId(rec.questionId);
        confirmedServerIds.add(cleanQ);
        authoritativeIds.add(rec.questionId);
        authoritativeIds.add(cleanQ);
      }

      // If an admin reset removed previously confirmed server IDs, clear their display tokens too
      if (previousEntry && previousEntry.confirmedServerIds.size > 0) {
        hydrateDisplayTokensOnce();
        let tokensChanged = false;
        for (const prevQ of previousEntry.confirmedServerIds) {
          if (!confirmedServerIds.has(prevQ)) {
            const prefix = `${buildSeenRecordId(cleanUid, prevQ)}::`;
            for (const token of Array.from(recordedDisplayTokensMap.keys())) {
              if (token.startsWith(prefix)) {
                recordedDisplayTokensMap.delete(token);
                tokensChanged = true;
              }
            }
          }
        }
        if (tokensChanged) {
          persistDisplayTokens();
        }
      }

      // Preserve un-flushed local pending items not yet on the server; drop any already synced by another device
      const queue = readPendingQueue();
      for (const item of queue) {
        if (item.userId !== cleanUid) continue;
        const cleanQ = normalizeSeenQuestionId(item.questionId);
        if (confirmedServerIds.has(cleanQ)) {
          alreadyOnServerQueueIds.push(item.id);
        } else {
          authoritativeIds.add(item.questionId);
          authoritativeIds.add(cleanQ);
        }
      }

      if (alreadyOnServerQueueIds.length > 0) {
        removePendingSeenItems(alreadyOnServerQueueIds);
      }

      const nextEntry: UserSeenCacheEntry = {
        allSeenIds: authoritativeIds,
        confirmedServerIds,
        lastServerSyncAt: Date.now(),
      };
      userCacheMap.set(cleanUid, nextEntry);
      writePersistedUserCache(cleanUid, nextEntry);
      notifyUserSeenSubscribers(cleanUid, records);

      return new Set<string>(authoritativeIds);
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        triggerFirestoreQuotaCooldown('seen_questions', err);
      }
      console.warn('Could not hydrate user seen questions:', err);
      throw err;
    } finally {
      inflightHydrateMap.delete(cleanUid);
    }
  })();

  inflightHydrateMap.set(cleanUid, promise);
  return promise;
}

/**
 * Record a question as actually displayed to a specific signed-in user (UID-bound).
 * Prevents duplicate writes for already-recorded question IDs & reconnect/rerender replays,
 * updates local seen state synchronously, and coalesces Firestore writes into writeBatches.
 */
export async function recordQuestionSeenForUser(params: {
  uid: string;
  questionId: string;
  category: string;
  subcategoryId?: string;
  mode: 'local' | 'online';
  displayKey?: string;
  flushImmediately?: boolean;
}): Promise<boolean> {
  const {
    uid,
    questionId,
    category,
    subcategoryId = '',
    mode,
    displayKey,
    flushImmediately = false,
  } = params;
  if (!uid || !questionId) return false;

  const cleanUid = uid.trim().slice(0, 128);
  const cleanQId = normalizeSeenQuestionId(questionId);
  const recordId = buildSeenRecordId(cleanUid, cleanQId);

  // 1. Deduplicate identical display event across rerenders, reconnects, and browser refreshes
  if (displayKey) {
    const sessionToken = `${recordId}::${displayKey}`;
    if (hasRecordedDisplayToken(sessionToken)) {
      trackFirestoreOp('seen_questions', 'dedup_skip', 1, 'duplicate_display_token');
      return false;
    }
    markDisplayTokenRecorded(sessionToken);
  }

  const entry = getOrLoadUserCacheEntry(cleanUid);

  // 2. Prevent duplicate Firestore writes when this question ID is already confirmed in Firestore
  if (entry.confirmedServerIds.has(cleanQId)) {
    const addedLocally =
      !entry.allSeenIds.has(questionId) || !entry.allSeenIds.has(cleanQId);
    if (addedLocally) {
      entry.allSeenIds.add(questionId);
      entry.allSeenIds.add(cleanQId);
      writePersistedUserCache(cleanUid, entry);
      notifyUserSeenSubscribers(cleanUid);
    }
    trackFirestoreOp('seen_questions', 'dedup_skip', 1, 'already_recorded_server');
    return false;
  }

  // 3. Prevent duplicate queue/write entries when already buffered in the pending batch queue
  if (hasPendingSeenItem(recordId)) {
    const addedLocally =
      !entry.allSeenIds.has(questionId) || !entry.allSeenIds.has(cleanQId);
    if (addedLocally) {
      entry.allSeenIds.add(questionId);
      entry.allSeenIds.add(cleanQId);
      writePersistedUserCache(cleanUid, entry);
      notifyUserSeenSubscribers(cleanUid);
    }
    trackFirestoreOp('seen_questions', 'dedup_skip', 1, 'already_queued');
    return false;
  }

  // 4. Update immediate in-memory + localStorage cache & notify subscribers synchronously
  entry.allSeenIds.add(questionId);
  entry.allSeenIds.add(cleanQId);
  writePersistedUserCache(cleanUid, entry);
  notifyUserSeenSubscribers(cleanUid);

  const item: PendingSeenQueueItem = {
    id: recordId,
    userId: cleanUid,
    questionId: cleanQId,
    subcategoryId: String(subcategoryId || '').slice(0, 128),
    category: String(category || 'عام').trim().slice(0, 80) || 'عام',
    seenAtMs: Date.now(),
    mode,
  };

  // Persist optimistically in localStorage before batched commit
  const pendingCountForUser = enqueuePendingSeenItem(item);

  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('seen_questions', 'dedup_skip', 1, 'quota_paused_record');
    return true;
  }

  if (flushImmediately) {
    await flushPendingSeenQuestions(cleanUid);
    return true;
  }

  if (pendingCountForUser >= BATCH_FLUSH_THRESHOLD) {
    const existingTimer = flushDebounceTimers.get(cleanUid);
    if (existingTimer) {
      clearTimeout(existingTimer);
      flushDebounceTimers.delete(cleanUid);
    }
    void flushPendingSeenQuestions(cleanUid);
  } else {
    scheduleDebouncedFlush(cleanUid);
  }

  return true;
}

/**
 * Flush locally buffered seen-question writes to Firestore using coalesced writeBatches
 * (zero tx.get reads in the normal path, with safe per-item collision fallback).
 */
export async function flushPendingSeenQuestions(uid: string): Promise<number> {
  const cleanUid = String(uid || '').trim().slice(0, 128);
  if (!cleanUid || isFirestoreQuotaPaused()) return 0;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return 0;

  const existingTimer = flushDebounceTimers.get(cleanUid);
  if (existingTimer) {
    clearTimeout(existingTimer);
    flushDebounceTimers.delete(cleanUid);
  }

  const inflight = inflightFlushMap.get(cleanUid);
  if (inflight) {
    return inflight;
  }

  const flushPromise = (async (): Promise<number> => {
    const rawQueue = readPendingQueue().filter((item) => item.userId === cleanUid);
    if (rawQueue.length === 0) return 0;

    const initialEntry = getOrLoadUserCacheEntry(cleanUid);

    // Coalesce & drop any items already confirmed on server
    const toWrite: PendingSeenQueueItem[] = [];
    const alreadyConfirmedIds: string[] = [];
    const seenBatchRecordIds = new Set<string>();

    for (const item of rawQueue) {
      const cleanQ = normalizeSeenQuestionId(item.questionId);
      if (initialEntry.confirmedServerIds.has(cleanQ) || seenBatchRecordIds.has(item.id)) {
        alreadyConfirmedIds.push(item.id);
      } else {
        seenBatchRecordIds.add(item.id);
        toWrite.push(item);
      }
    }

    if (alreadyConfirmedIds.length > 0) {
      removePendingSeenItems(alreadyConfirmedIds);
    }
    if (toWrite.length === 0) return 0;

    let flushed = 0;
    const CHUNK_SIZE = 450;

    for (let i = 0; i < toWrite.length; i += CHUNK_SIZE) {
      if (isFirestoreQuotaPaused()) break;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) break;

      const chunk = toWrite.slice(i, i + CHUNK_SIZE);
      try {
        await dbAdapter.commitNewSeenBatch(chunk);
        trackFirestoreOp(
          'seen_questions',
          'write',
          chunk.length,
          `batch_commit:${chunk.length}`
        );

        // Re-read latest cache entry after await to avoid overwriting concurrent hydration updates
        const latestEntry = getOrLoadUserCacheEntry(cleanUid);
        const committedIds: string[] = [];
        for (const item of chunk) {
          const cleanQ = normalizeSeenQuestionId(item.questionId);
          latestEntry.confirmedServerIds.add(cleanQ);
          latestEntry.allSeenIds.add(item.questionId);
          latestEntry.allSeenIds.add(cleanQ);
          committedIds.push(item.id);
        }
        removePendingSeenItems(committedIds);
        writePersistedUserCache(cleanUid, latestEntry);
        flushed += chunk.length;
      } catch (err) {
        if (isFirestoreQuotaExceededError(err)) {
          triggerFirestoreQuotaCooldown('seen_questions', err);
          break;
        }

        // Transient/offline network errors retain entire chunk in pendingQueue without burning per-item reads
        if (isTransientNetworkError(err)) {
          console.warn(
            'Seen question batch flush deferred due to network unavailability:',
            err
          );
          break;
        }

        // Safe per-item fallback when a batch collides with a concurrent doc created on another device
        let hitTransientItemErr = false;
        for (const item of chunk) {
          if (isFirestoreQuotaPaused()) break;
          if (typeof navigator !== 'undefined' && navigator.onLine === false) break;

          const cleanQ = normalizeSeenQuestionId(item.questionId);
          const recordId = buildSeenRecordId(item.userId, cleanQ);
          try {
            trackFirestoreOp('seen_questions', 'read', 1, `collision_check:${recordId}`);
            const exists = await dbAdapter.docExistsOnServer(recordId);
            const latestEntry = getOrLoadUserCacheEntry(cleanUid);
            if (exists) {
              // Already recorded on Firestore by another device -> confirm locally, skip duplicate write
              latestEntry.confirmedServerIds.add(cleanQ);
              latestEntry.allSeenIds.add(item.questionId);
              latestEntry.allSeenIds.add(cleanQ);
              removePendingSeenItems([item.id]);
              writePersistedUserCache(cleanUid, latestEntry);
              trackFirestoreOp('seen_questions', 'dedup_skip', 1, `collision_exists:${recordId}`);
            } else {
              await dbAdapter.createSingleSeenDoc(item);
              trackFirestoreOp('seen_questions', 'write', 1, `fallback_create:${recordId}`);
              const refreshedEntry = getOrLoadUserCacheEntry(cleanUid);
              refreshedEntry.confirmedServerIds.add(cleanQ);
              refreshedEntry.allSeenIds.add(item.questionId);
              refreshedEntry.allSeenIds.add(cleanQ);
              removePendingSeenItems([item.id]);
              writePersistedUserCache(cleanUid, refreshedEntry);
              flushed += 1;
            }
          } catch (itemErr) {
            if (isFirestoreQuotaExceededError(itemErr)) {
              triggerFirestoreQuotaCooldown('seen_questions', itemErr);
              hitTransientItemErr = true;
              break;
            }
            if (isTransientNetworkError(itemErr)) {
              hitTransientItemErr = true;
              break;
            }
            console.warn(
              'Seen question write queued for retry when connection stabilizes:',
              itemErr
            );
          }
        }
        if (hitTransientItemErr) {
          break;
        }
      }
    }

    if (flushed > 0) {
      notifyUserSeenSubscribers(cleanUid);
    }

    return flushed;
  })();

  inflightFlushMap.set(cleanUid, flushPromise);
  try {
    return await flushPromise;
  } finally {
    inflightFlushMap.delete(cleanUid);
  }
}

/**
 * Subscribe a signed-in user's seen questions to the shared TTL-cached hydration + local pub/sub hub.
 * Emits cached/buffered IDs immediately, avoids re-reading Firestore across page switches/refreshes within TTL,
 * and avoids listener echo reads on every question open.
 */
export function subscribeToUserSeenQuestions(
  uid: string,
  onUpdate: (seenIds: Set<string>, records: SeenQuestionRecord[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const cleanUid = String(uid || '').trim().slice(0, 128);
  if (!cleanUid) {
    onUpdate(new Set(), []);
    return () => {};
  }

  let active = true;
  const wrappedOnUpdate: UserSeenSubscriber = (seenIds, records) => {
    if (!active) return;
    onUpdate(seenIds, records);
  };

  if (!subscribersByUid.has(cleanUid)) {
    subscribersByUid.set(cleanUid, new Set());
  }
  subscribersByUid.get(cleanUid)!.add(wrappedOnUpdate);

  // Immediately emit any locally cached/buffered items
  const initialSet = getCachedSeenIdsForUser(cleanUid);
  if (initialSet.size > 0) {
    wrappedOnUpdate(initialSet, []);
  }

  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('seen_questions', 'dedup_skip', 1, 'quota_paused_listener');
  } else {
    void hydrateUserSeenQuestions(cleanUid).catch((err) => {
      if (active && onError) onError(err);
    });
  }

  const unsubQuota = subscribeFirestoreQuotaState((state) => {
    if (!active || state.paused) return;
    const entry = getOrLoadUserCacheEntry(cleanUid);
    if (
      entry.lastServerSyncAt === 0 ||
      Date.now() - entry.lastServerSyncAt >= SEEN_SERVER_SYNC_TTL_MS
    ) {
      void hydrateUserSeenQuestions(cleanUid).catch(() => {});
    }
  });

  const handleVisibilityRefresh = () => {
    if (!active || document.visibilityState !== 'visible') return;
    if (isFirestoreQuotaPaused()) return;
    void hydrateUserSeenQuestions(cleanUid).catch(() => {});
  };
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', handleVisibilityRefresh);
  }

  return () => {
    active = false;
    unsubQuota();
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityRefresh);
    }
    const set = subscribersByUid.get(cleanUid);
    if (set) {
      set.delete(wrappedOnUpdate);
      if (set.size === 0) {
        subscribersByUid.delete(cleanUid);
      }
    }
  };
}

function readPersistentDedupSettings(ignoreExpiry = false): QuestionDedupSettings | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(DEDUP_SETTINGS_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { data?: QuestionDedupSettings; expiresAt?: number };
    if (
      parsed?.data &&
      (ignoreExpiry || (typeof parsed.expiresAt === 'number' && parsed.expiresAt > Date.now()))
    ) {
      return parsed.data;
    }
  } catch {
    // ignore
  }
  return null;
}

function writePersistentDedupSettings(settings: QuestionDedupSettings): void {
  const expiresAt = Date.now() + SETTINGS_CACHE_TTL_MS;
  cachedDedupSettings = { data: settings, expiresAt };
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(
        DEDUP_SETTINGS_STORAGE_KEY,
        JSON.stringify({ data: settings, expiresAt })
      );
    }
  } catch {
    // ignore
  }
}

/**
 * Fetch global Question Deduplication settings (/settings/question_dedup).
 */
export async function fetchQuestionDedupSettingsFromFirestore(
  forceRefresh = false
): Promise<QuestionDedupSettings> {
  if (
    !forceRefresh &&
    cachedDedupSettings &&
    cachedDedupSettings.expiresAt > Date.now()
  ) {
    trackFirestoreOp('seen_questions', 'cache_hit', 1, 'question_dedup_settings_mem');
    return cachedDedupSettings.data;
  }
  if (!forceRefresh) {
    const persistent = readPersistentDedupSettings(false);
    if (persistent) {
      cachedDedupSettings = { data: persistent, expiresAt: Date.now() + SETTINGS_CACHE_TTL_MS };
      trackFirestoreOp('seen_questions', 'cache_hit', 1, 'question_dedup_settings_local');
      return persistent;
    }
  }
  if (isFirestoreQuotaPaused()) {
    return (
      cachedDedupSettings?.data ||
      readPersistentDedupSettings(true) ||
      DEFAULT_QUESTION_DEDUP_SETTINGS
    );
  }

  try {
    trackFirestoreOp('seen_questions', 'read', 1, 'question_dedup_settings');
    const docRef = doc(db, SETTINGS_COLLECTION, QUESTION_DEDUP_DOC_ID);
    const snap = await getDoc(docRef);
    if (!snap.exists()) {
      writePersistentDedupSettings(DEFAULT_QUESTION_DEDUP_SETTINGS);
      return DEFAULT_QUESTION_DEDUP_SETTINGS;
    }

    const data = snap.data() || {};
    const result: QuestionDedupSettings = {
      id: QUESTION_DEDUP_DOC_ID,
      allowRepeatAfterExhaustion:
        typeof data.allowRepeatAfterExhaustion === 'boolean'
          ? data.allowRepeatAfterExhaustion
          : true,
      trackSpectators: Boolean(data.trackSpectators),
      updatedBy: String(data.updatedBy || ''),
      updatedAt: formatTimestamp(data.updatedAt),
    };

    writePersistentDedupSettings(result);
    return result;
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      triggerFirestoreQuotaCooldown('seen_questions', error);
    }
    console.warn('Question dedup settings read fallback to defaults:', error);
    return readPersistentDedupSettings(true) || DEFAULT_QUESTION_DEDUP_SETTINGS;
  }
}

/**
 * Save Question Deduplication settings to Firestore (Admin only).
 */
export async function saveQuestionDedupSettingsToFirestore(
  payload: Omit<QuestionDedupSettings, 'id' | 'updatedBy' | 'updatedAt'>,
  adminUid: string
): Promise<QuestionDedupSettings> {
  const docRef = doc(db, SETTINGS_COLLECTION, QUESTION_DEDUP_DOC_ID);
  const cleanPayload = {
    id: QUESTION_DEDUP_DOC_ID,
    allowRepeatAfterExhaustion: Boolean(payload.allowRepeatAfterExhaustion),
    trackSpectators: Boolean(payload.trackSpectators),
    updatedBy: adminUid.slice(0, 128),
    updatedAt: serverTimestamp(),
  };

  try {
    const snap = await getDoc(docRef);
    if (snap.exists()) {
      await updateDoc(docRef, cleanPayload);
    } else {
      await setDoc(docRef, cleanPayload);
    }

    const saved: QuestionDedupSettings = {
      id: QUESTION_DEDUP_DOC_ID,
      allowRepeatAfterExhaustion: cleanPayload.allowRepeatAfterExhaustion,
      trackSpectators: cleanPayload.trackSpectators,
      updatedBy: cleanPayload.updatedBy,
    };
    writePersistentDedupSettings(saved);
    return saved;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `${SETTINGS_COLLECTION}/${QUESTION_DEDUP_DOC_ID}`
    );
  }
}

/**
 * Admin-only: Fetch all user seen question records with 60s cache + in-flight dedup.
 */
export async function fetchAllSeenQuestionsForAdmin(
  forceRefresh = false
): Promise<SeenQuestionRecord[]> {
  if (!forceRefresh && adminSeenCache && adminSeenCache.expiresAt > Date.now()) {
    trackFirestoreOp('seen_questions', 'cache_hit', 1, 'admin_seen_records');
    return adminSeenCache.records;
  }
  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('seen_questions', 'dedup_skip', 1, 'quota_paused_admin_seen');
    return adminSeenCache?.records || [];
  }
  if (inflightAdminFetch) {
    return inflightAdminFetch;
  }

  inflightAdminFetch = (async () => {
    try {
      const snap = await getDocs(collection(db, USER_SEEN_QUESTIONS_COLLECTION));
      const records = snap.docs.map((d) => mapDocToSeenRecord(d.id, d.data()));
      trackFirestoreOp(
        'seen_questions',
        'read',
        Math.max(1, records.length),
        'admin_seen_records'
      );
      adminSeenCache = {
        records,
        expiresAt: Date.now() + ADMIN_SEEN_CACHE_TTL_MS,
      };
      return records;
    } catch (error) {
      if (isFirestoreQuotaExceededError(error)) {
        triggerFirestoreQuotaCooldown('seen_questions', error);
      }
      handleFirestoreError(
        error,
        OperationType.LIST,
        USER_SEEN_QUESTIONS_COLLECTION
      );
    } finally {
      inflightAdminFetch = null;
    }
  })();

  return inflightAdminFetch;
}

/**
 * Admin-only: Reset/clear a specific player's seen question history.
 * Strictly requires admin privileges in Firestore security rules.
 */
export async function resetUserSeenQuestionsByAdmin(
  targetUid: string
): Promise<number> {
  if (!targetUid) return 0;
  try {
    const q = query(
      collection(db, USER_SEEN_QUESTIONS_COLLECTION),
      where('userId', '==', targetUid)
    );
    const snap = await getDocs(q);
    trackFirestoreOp(
      'seen_questions',
      'read',
      Math.max(1, snap.size),
      `admin_reset:${targetUid}`
    );

    if (!snap.empty) {
      const docs = snap.docs;
      const CHUNK_SIZE = 450;
      for (let i = 0; i < docs.length; i += CHUNK_SIZE) {
        const batch = writeBatch(db);
        const chunk = docs.slice(i, i + CHUNK_SIZE);
        chunk.forEach((docSnap) => {
          batch.delete(docSnap.ref);
        });
        await batch.commit();
        trackFirestoreOp(
          'seen_questions',
          'write',
          chunk.length,
          `admin_reset_delete:${targetUid}`
        );
      }
    }

    adminSeenCache = null;
    clearPendingSeenQueueForUser(targetUid);
    // Clear recorded display tokens for this target UID so new displays track cleanly
    let removedTokens = false;
    for (const token of Array.from(recordedDisplayTokensMap.keys())) {
      if (token.startsWith(`${targetUid}__`)) {
        recordedDisplayTokensMap.delete(token);
        removedTokens = true;
      }
    }
    if (removedTokens) {
      persistDisplayTokens();
    }

    return snap.size;
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      triggerFirestoreQuotaCooldown('seen_questions', error);
    }
    handleFirestoreError(
      error,
      OperationType.DELETE,
      USER_SEEN_QUESTIONS_COLLECTION
    );
  }
}

export interface SinglePlayerSeenSummaryForAdmin {
  uid: string;
  uniqueSeenCount: number;
  totalAppearances: number;
  categoriesCount: number;
  lastSeenAtMs: number;
  topCategories: { category: string; count: number }[];
  fromWarmCache: boolean;
}

const SINGLE_PLAYER_SEEN_CACHE_TTL_MS = 2 * 60 * 1000;
const singlePlayerSeenAdminCache = new Map<
  string,
  { summary: SinglePlayerSeenSummaryForAdmin; expiresAt: number }
>();

function summarizeSeenRecordsForUid(
  uid: string,
  records: SeenQuestionRecord[],
  fromWarmCache: boolean
): SinglePlayerSeenSummaryForAdmin {
  const uniqueIds = new Set<string>();
  const catCounts = new Map<string, number>();
  let totalAppearances = 0;
  let lastSeenAtMs = 0;

  for (const r of records) {
    if (r.userId !== uid) continue;
    const normId = normalizeSeenQuestionId(r.questionId);
    uniqueIds.add(normId || r.questionId);
    const appearances = Math.max(1, Number(r.seenCount) || 1);
    totalAppearances += appearances;
    const cat = String(r.category || '').trim() || 'عام';
    catCounts.set(cat, (catCounts.get(cat) || 0) + 1);
    if (r.lastSeenAtMs > lastSeenAtMs) {
      lastSeenAtMs = r.lastSeenAtMs;
    }
  }

  const topCategories = Array.from(catCounts.entries())
    .map(([category, count]) => ({ category, count }))
    .sort((a, b) => b.count - a.count || a.category.localeCompare(b.category, 'ar'))
    .slice(0, 6);

  return {
    uid,
    uniqueSeenCount: uniqueIds.size,
    totalAppearances,
    categoriesCount: catCounts.size,
    lastSeenAtMs,
    topCategories,
    fromWarmCache,
  };
}

/**
 * Admin-only: Read-only per-player seen summary. Reuses warm adminSeenCache if available
 * (0 Firestore reads), otherwise runs a targeted single-user query with a 2-minute cache.
 */
export async function fetchSinglePlayerSeenSummaryForAdmin(
  targetUid: string,
  forceRefresh = false
): Promise<SinglePlayerSeenSummaryForAdmin> {
  const cleanUid = String(targetUid || '').trim();
  if (!cleanUid) {
    return {
      uid: '',
      uniqueSeenCount: 0,
      totalAppearances: 0,
      categoriesCount: 0,
      lastSeenAtMs: 0,
      topCategories: [],
      fromWarmCache: true,
    };
  }

  if (!forceRefresh && adminSeenCache && adminSeenCache.expiresAt > Date.now()) {
    trackFirestoreOp('seen_questions', 'cache_hit', 1, `admin_single_seen_warm:${cleanUid}`);
    return summarizeSeenRecordsForUid(cleanUid, adminSeenCache.records, true);
  }

  const cached = singlePlayerSeenAdminCache.get(cleanUid);
  if (!forceRefresh && cached && cached.expiresAt > Date.now()) {
    trackFirestoreOp('seen_questions', 'cache_hit', 1, `admin_single_seen_cache:${cleanUid}`);
    return cached.summary;
  }

  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('seen_questions', 'dedup_skip', 1, 'quota_paused_admin_single_seen');
    if (cached) return cached.summary;
    return {
      uid: cleanUid,
      uniqueSeenCount: 0,
      totalAppearances: 0,
      categoriesCount: 0,
      lastSeenAtMs: 0,
      topCategories: [],
      fromWarmCache: false,
    };
  }

  try {
    const records = await dbAdapter.fetchUserSeenDocs(cleanUid);
    trackFirestoreOp(
      'seen_questions',
      'read',
      Math.max(1, records.length),
      `admin_single_seen:${cleanUid}`
    );
    const summary = summarizeSeenRecordsForUid(cleanUid, records, false);
    singlePlayerSeenAdminCache.set(cleanUid, {
      summary,
      expiresAt: Date.now() + SINGLE_PLAYER_SEEN_CACHE_TTL_MS,
    });
    return summary;
  } catch (error) {
    if (isFirestoreQuotaExceededError(error)) {
      triggerFirestoreQuotaCooldown('seen_questions', error);
    }
    handleFirestoreError(
      error,
      OperationType.LIST,
      USER_SEEN_QUESTIONS_COLLECTION
    );
  }
}

export function resetSeenQuestionsServiceForTest(): void {
  for (const timer of flushDebounceTimers.values()) {
    clearTimeout(timer);
  }
  flushDebounceTimers.clear();
  userCacheMap.clear();
  memoryPendingQueue = [];
  pendingQueueHydrated = false;
  inflightHydrateMap.clear();
  inflightFlushMap.clear();
  subscribersByUid.clear();
  recordedDisplayTokensMap.clear();
  displayTokensHydrated = false;
  cachedDedupSettings = null;
  adminSeenCache = null;
  singlePlayerSeenAdminCache.clear();
  inflightAdminFetch = null;
  dbAdapter = defaultDbAdapter;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PENDING_SEEN_QUEUE_KEY);
      localStorage.removeItem(DISPLAY_TOKENS_STORAGE_KEY);
      localStorage.removeItem(DEDUP_SETTINGS_STORAGE_KEY);
      const keysToRemove: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && key.startsWith(SEEN_IDS_CACHE_KEY_PREFIX)) {
          keysToRemove.push(key);
        }
      }
      keysToRemove.forEach((k) => localStorage.removeItem(k));
    }
  } catch {
    // ignore
  }
}
