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
} from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { computeLevelFromXp } from '../data/achievementsAndRewards';
import { PlayerProfile } from '../types/social';
import { PLAYER_PROFILES_COLLECTION } from './presenceService';
import {
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';

export type LeaderboardCategory = 'xp' | 'wins' | 'highestScore';

export interface CustomLeaderboardEntry {
  id: string;
  displayName: string;
  xp: number;
  wins: number;
  highestScore: number;
  titleLabel?: string;
  createdAt: number;
}

export interface LeaderboardSettings {
  id: 'leaderboard';
  hiddenUids: string[];
  shownUids: string[];
  hiddenNames: string[];
  customEntries: CustomLeaderboardEntry[];
  dedupeByName: boolean;
  updatedBy?: string;
  updatedAt?: string;
}

export const DEFAULT_LEADERBOARD_SETTINGS: LeaderboardSettings = {
  id: 'leaderboard',
  hiddenUids: [],
  shownUids: [],
  hiddenNames: [],
  customEntries: [],
  dedupeByName: true,
};

export type LeaderboardExclusionReason =
  | 'admin'
  | 'manual_hidden'
  | 'hidden_name'
  | 'profile_flag'
  | 'auto_bot'
  | null;

const SETTINGS_COLLECTION = 'settings';
export const LEADERBOARD_SETTINGS_DOC_ID = 'leaderboard';

export const MAX_LEADERBOARD_HIDDEN_UIDS = 200;
export const MAX_LEADERBOARD_SHOWN_UIDS = 200;
export const MAX_LEADERBOARD_HIDDEN_NAMES = 100;
export const MAX_LEADERBOARD_CUSTOM_ENTRIES = 100;

const LEADERBOARD_CACHE_KEY = 'nizal_leaderboard_profiles_v4';
const LEADERBOARD_SETTINGS_CACHE_KEY = 'nizal_leaderboard_settings_v2';
const LEADERBOARD_CACHE_TTL_MS = 2 * 60 * 1000;
export const LEADERBOARD_UPDATED_EVENT = 'nizal-leaderboard-updated';

// Tracks actual Firestore document IDs when `data.uid` differs from `doc.id`
const profileDocIdsByUid = new Map<string, string>();

const EXCLUDED_ARABIC_PHRASES = [
  'المضيف الالي',
  'مضيف الالي',
  'مضيف الي',
  'المضيف الي',
  'المضيفي الالي',
  'المضيفي الي',
  'مضيفي الي',
  'المشاهد الالي',
  'مشاهد الالي',
  'مشاهد الي',
  'المشاهد الي',
  'المشاهدي الالي',
  'المشاهدي الي',
  'مشاهدي الي',
  'الضيف الالي',
  'ضيف الالي',
  'ضيف الي',
  'الضيف الي',
  'اللاعب الالي',
  'لاعب الالي',
  'لاعب الي',
  'اللاعب الي',
  'الحساب الالي',
  'حساب الالي',
  'حساب الي',
  'الحساب الي',
  'المستخدم الالي',
  'مستخدم الالي',
  'مستخدم الي',
  'المستخدم الي',
  'الخصم الالي',
  'خصم الالي',
  'خصم الي',
  'الخصم الي',
  'المتسابق الالي',
  'متسابق الالي',
  'متسابق الي',
  'المتسابق الي',
  'الفريق الالي',
  'فريق الالي',
  'فريق الي',
  'الفريق الي',
  'المضيف التجريبي',
  'مضيف تجريبي',
  'المشاهد التجريبي',
  'مشاهد تجريبي',
  'الضيف التجريبي',
  'ضيف تجريبي',
  'اللاعب التجريبي',
  'لاعب تجريبي',
  'الحساب التجريبي',
  'حساب تجريبي',
  'المستخدم التجريبي',
  'مستخدم تجريبي',
  'الخصم التجريبي',
  'خصم تجريبي',
  'المتسابق التجريبي',
  'متسابق تجريبي',
  'الفريق التجريبي',
  'فريق تجريبي',
  'مضيف اختبار',
  'مشاهد اختبار',
  'حساب اختبار',
  'لاعب اختبار',
  'اختبار تلقائي',
];

const EXCLUDED_RAW_ARABIC_WORD_RE = /(?:^|\s)(?:آلي|آليين|الآلي|الآليين)(?:\s|$)/;
const EXCLUDED_NORM_ARABIC_WORD_RE =
  /(?:^|\s)(?:الالي|الاليين|روبوت|الروبوت|بوت|البوت|تجريبي|التجريبي|اختبار|الاختبار)(?:\s|$)/;

const EXCLUDED_ENGLISH_PHRASES = [
  'auto host',
  'auto guest',
  'auto spectator',
  'auto player',
  'host bot',
  'guest bot',
  'spectator bot',
  'player bot',
  'test host',
  'test guest',
  'test spectator',
  'test player',
  'test user',
  'test account',
  'smoke test',
  'e2e test',
  'qa bot',
  'dummy user',
  'mock user',
];

const EXCLUDED_ENGLISH_WORD_RE =
  /\b(?:bot|bots|robot|robots|automated|playwright|cypress|puppeteer)\b/i;
const EXCLUDED_ENGLISH_LABEL_RE =
  /^(?:bot|test|smoke|e2e|qa|dummy|mock)(?:[_\s-]*\d*|[_-].*)$/i;

const EXCLUDED_UID_PATTERNS = [
  /^(?:bot|test|smoke|e2e|mock|dummy)[_-]/i,
  /^uid_(?:host|guest|spec|spectator|intruder|outsider|t10|unverified|alpha|beta|test|bot|smoke|e2e)/i,
  /_test_uid_/i,
  /^(?:host|guest|spec|spectator)_test_/i,
  /^auto_(?:host|guest|spec|spectator|player)/i,
];

function stripArabicDiacritics(raw: string): string {
  return raw
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeLeaderboardName(raw: string): string {
  return stripArabicDiacritics(raw)
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

function sanitizeStringArray(value: unknown, maxLen: number, maxItemLen = 128): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, maxItemLen);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    out.push(clean);
    if (out.length >= maxLen) break;
  }
  return out;
}

function toSafeInt(value: unknown, min = 0, max = 10_000_000): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return min;
  return Math.max(min, Math.min(max, Math.round(num)));
}

export function sanitizeCustomLeaderboardEntry(
  raw: unknown
): CustomLeaderboardEntry | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const displayName = stripArabicDiacritics(String(obj.displayName || '')).slice(0, 80);
  if (!displayName) return null;
  const rawId = typeof obj.id === 'string' ? obj.id.trim() : '';
  const id = rawId.startsWith('custom_lb_')
    ? rawId.slice(0, 80)
    : `custom_lb_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
  const titleLabel =
    typeof obj.titleLabel === 'string'
      ? obj.titleLabel.trim().slice(0, 60) || undefined
      : undefined;
  return {
    id,
    displayName,
    xp: toSafeInt(obj.xp, 0, 10_000_000),
    wins: toSafeInt(obj.wins, 0, 100_000),
    highestScore: toSafeInt(obj.highestScore, 0, 1_000_000),
    ...(titleLabel ? { titleLabel } : {}),
    createdAt: typeof obj.createdAt === 'number' && obj.createdAt > 0 ? obj.createdAt : Date.now(),
  };
}

export function sanitizeLeaderboardSettings(raw: unknown): LeaderboardSettings {
  if (!raw || typeof raw !== 'object') {
    return {
      ...DEFAULT_LEADERBOARD_SETTINGS,
      hiddenUids: [],
      shownUids: [],
      hiddenNames: [],
      customEntries: [],
    };
  }
  const obj = raw as Record<string, unknown>;
  const rawEntries = Array.isArray(obj.customEntries) ? obj.customEntries : [];
  const seenIds = new Set<string>();
  const customEntries: CustomLeaderboardEntry[] = [];
  for (const item of rawEntries) {
    const clean = sanitizeCustomLeaderboardEntry(item);
    if (!clean || seenIds.has(clean.id)) continue;
    seenIds.add(clean.id);
    customEntries.push(clean);
    if (customEntries.length >= MAX_LEADERBOARD_CUSTOM_ENTRIES) break;
  }

  return {
    id: 'leaderboard',
    hiddenUids: sanitizeStringArray(obj.hiddenUids, MAX_LEADERBOARD_HIDDEN_UIDS, 128),
    shownUids: sanitizeStringArray(obj.shownUids, MAX_LEADERBOARD_SHOWN_UIDS, 128),
    hiddenNames: sanitizeStringArray(obj.hiddenNames, MAX_LEADERBOARD_HIDDEN_NAMES, 80),
    customEntries,
    dedupeByName: obj.dedupeByName !== false,
    updatedBy: typeof obj.updatedBy === 'string' ? obj.updatedBy : undefined,
    updatedAt:
      typeof obj.updatedAt === 'string'
        ? obj.updatedAt
        : (obj.updatedAt as { toDate?: () => Date } | undefined)?.toDate?.()?.toISOString?.(),
  };
}

export function customEntryToPlayerProfile(entry: CustomLeaderboardEntry): PlayerProfile {
  const lvl = computeLevelFromXp(entry.xp);
  return {
    uid: entry.id,
    displayName: entry.displayName,
    displayNameLower: normalizeLeaderboardName(entry.displayName),
    acceptsInvites: false,
    presenceStatus: 'offline',
    isExplicitlyOnline: false,
    lastHeartbeat: entry.createdAt,
    isCustomLeaderboardEntry: true,
    ...(entry.titleLabel ? { customTitleLabel: entry.titleLabel } : {}),
    stats: {
      totalMatches: entry.wins,
      completedMatches: entry.wins,
      wins: entry.wins,
      winRate: entry.wins > 0 ? 100 : 0,
      onlineMatches: entry.wins,
      localMatches: 0,
      totalQuestionsPlayed: 0,
      highestScore: entry.highestScore,
      averageScore: entry.highestScore,
      totalPointsScored: entry.highestScore,
      updatedAt: entry.createdAt,
    },
    rewards: {
      xp: entry.xp,
      level: lvl.level,
      rewardPoints: 0,
      claimedAchievementIds: [],
      unlockedRewardIds: [],
      equippedTitleId: null,
      equippedFrameId: null,
      updatedAt: entry.createdAt,
    },
  };
}

export interface LeaderboardFilterOptions {
  excludeUids?: Set<string>;
  settings?: Partial<LeaderboardSettings> | null;
}

export function getLeaderboardExclusionReason(
  profile: PlayerProfile,
  options?: LeaderboardFilterOptions
): LeaderboardExclusionReason {
  if (!profile || !profile.uid) return 'auto_bot';

  // Manually added leaderboard entries by the admin always remain visible
  if (profile.isCustomLeaderboardEntry || profile.uid.startsWith('custom_lb_')) {
    return null;
  }

  if (options?.excludeUids?.has(profile.uid)) return 'admin';

  const hiddenUidSet = new Set(options?.settings?.hiddenUids || []);
  const shownUidSet = new Set(options?.settings?.shownUids || []);
  const mappedDocId = profileDocIdsByUid.get(profile.uid);

  if (hiddenUidSet.has(profile.uid) || (mappedDocId && hiddenUidSet.has(mappedDocId))) {
    return 'manual_hidden';
  }

  const maybeExtended = profile as PlayerProfile & {
    role?: unknown;
    email?: unknown;
  };
  if (typeof maybeExtended.role === 'string' && maybeExtended.role.toLowerCase() === 'admin') {
    return 'admin';
  }
  if (
    typeof maybeExtended.email === 'string' &&
    maybeExtended.email.trim().toLowerCase() === 'emadkhalid277@gmail.com'
  ) {
    return 'admin';
  }

  // Manual admin override to show this player (bypasses auto-bot / hiddenName / profile flag)
  if (shownUidSet.has(profile.uid)) {
    return null;
  }

  if (profile.hideFromLeaderboard === true) return 'profile_flag';

  const rawName = stripArabicDiacritics(profile.displayName || '');
  const normArabic = rawName ? normalizeLeaderboardName(rawName) : '';

  const hiddenNames = options?.settings?.hiddenNames || [];
  if (normArabic && hiddenNames.length > 0) {
    const matchedHiddenName = hiddenNames.some((blocked) => {
      const normBlocked = normalizeLeaderboardName(blocked);
      if (!normBlocked) return false;
      return normArabic === normBlocked || normArabic.includes(normBlocked);
    });
    if (matchedHiddenName) return 'hidden_name';
  }

  const uid = profile.uid.trim();
  if (EXCLUDED_UID_PATTERNS.some((re) => re.test(uid))) {
    return 'auto_bot';
  }

  if (!rawName) return null;
  const lowerName = rawName.toLowerCase();

  if (EXCLUDED_RAW_ARABIC_WORD_RE.test(rawName)) return 'auto_bot';
  if (EXCLUDED_NORM_ARABIC_WORD_RE.test(normArabic)) return 'auto_bot';
  if (EXCLUDED_ARABIC_PHRASES.some((phrase) => normArabic.includes(phrase))) {
    return 'auto_bot';
  }

  if (EXCLUDED_ENGLISH_PHRASES.some((phrase) => lowerName.includes(phrase))) {
    return 'auto_bot';
  }
  if (EXCLUDED_ENGLISH_WORD_RE.test(lowerName)) return 'auto_bot';
  if (EXCLUDED_ENGLISH_LABEL_RE.test(lowerName)) return 'auto_bot';

  return null;
}

export function isExcludedFromLeaderboard(
  profile: PlayerProfile,
  options?: LeaderboardFilterOptions
): boolean {
  return getLeaderboardExclusionReason(profile, options) !== null;
}

interface CachedValue<T> {
  timestamp: number;
  data: T;
}

function readCached<T>(key: string): T | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedValue<T>;
    if (
      parsed &&
      'data' in parsed &&
      typeof parsed.timestamp === 'number' &&
      Date.now() - parsed.timestamp < LEADERBOARD_CACHE_TTL_MS
    ) {
      return parsed.data;
    }
    return null;
  } catch {
    return null;
  }
}

function writeCached<T>(key: string, data: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      key,
      JSON.stringify({ timestamp: Date.now(), data })
    );
  } catch {
    // ignore storage quota errors
  }
}

export function invalidateLeaderboardCaches(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(LEADERBOARD_CACHE_KEY);
    window.localStorage.removeItem(LEADERBOARD_SETTINGS_CACHE_KEY);
    window.dispatchEvent(new CustomEvent(LEADERBOARD_UPDATED_EVENT));
  } catch {
    // ignore
  }
}

function isPermissionDeniedError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = String((err as { message?: unknown })?.message || '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    code.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions')
  );
}

export async function fetchLeaderboardSettings(options?: {
  force?: boolean;
}): Promise<LeaderboardSettings> {
  if (!options?.force) {
    const cached = readCached<LeaderboardSettings>(LEADERBOARD_SETTINGS_CACHE_KEY);
    if (cached) return sanitizeLeaderboardSettings(cached);
  }

  if (isFirestoreQuotaPaused()) {
    const cached = readCached<LeaderboardSettings>(LEADERBOARD_SETTINGS_CACHE_KEY);
    return sanitizeLeaderboardSettings(cached || DEFAULT_LEADERBOARD_SETTINGS);
  }

  try {
    trackFirestoreOp('settings', 'read', 1, 'fetchLeaderboardSettings');
    const snap = await getDoc(doc(db, SETTINGS_COLLECTION, LEADERBOARD_SETTINGS_DOC_ID));
    const parsed = snap.exists()
      ? sanitizeLeaderboardSettings(snap.data())
      : sanitizeLeaderboardSettings(DEFAULT_LEADERBOARD_SETTINGS);
    writeCached(LEADERBOARD_SETTINGS_CACHE_KEY, parsed);
    return parsed;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('settings', err);
    } else if (isPermissionDeniedError(err) && auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
        const snap = await getDoc(doc(db, SETTINGS_COLLECTION, LEADERBOARD_SETTINGS_DOC_ID));
        const parsed = snap.exists()
          ? sanitizeLeaderboardSettings(snap.data())
          : sanitizeLeaderboardSettings(DEFAULT_LEADERBOARD_SETTINGS);
        writeCached(LEADERBOARD_SETTINGS_CACHE_KEY, parsed);
        return parsed;
      } catch (retryErr) {
        console.warn('fetchLeaderboardSettings retry failed:', retryErr);
      }
    } else {
      console.warn('fetchLeaderboardSettings failed:', err);
    }
    const cached = readCached<LeaderboardSettings>(LEADERBOARD_SETTINGS_CACHE_KEY);
    return sanitizeLeaderboardSettings(cached || DEFAULT_LEADERBOARD_SETTINGS);
  }
}

export async function saveLeaderboardSettings(
  adminUid: string,
  next: Omit<LeaderboardSettings, 'id' | 'updatedBy' | 'updatedAt'>
): Promise<LeaderboardSettings> {
  if (!adminUid) {
    throw new Error('يجب تسجيل الدخول بحساب المشرف لحفظ إعدادات لوحة المتصدرين.');
  }
  const clean = sanitizeLeaderboardSettings({
    ...next,
    id: 'leaderboard',
  });
  const payload = {
    id: 'leaderboard' as const,
    hiddenUids: clean.hiddenUids,
    shownUids: clean.shownUids,
    hiddenNames: clean.hiddenNames,
    customEntries: clean.customEntries,
    dedupeByName: clean.dedupeByName,
    updatedBy: adminUid.slice(0, 128),
    updatedAt: serverTimestamp(),
  };

  try {
    trackFirestoreOp('settings', 'write', 1, 'saveLeaderboardSettings');
    await setDoc(doc(db, SETTINGS_COLLECTION, LEADERBOARD_SETTINGS_DOC_ID), payload);
    const saved: LeaderboardSettings = {
      ...clean,
      updatedBy: adminUid,
      updatedAt: new Date().toISOString(),
    };
    invalidateLeaderboardCaches();
    writeCached(LEADERBOARD_SETTINGS_CACHE_KEY, saved);
    return saved;
  } catch (err) {
    if (isPermissionDeniedError(err)) {
      const currentUser = auth.currentUser;
      if (currentUser) {
        try {
          await currentUser.getIdToken(true);
          await setDoc(doc(db, SETTINGS_COLLECTION, LEADERBOARD_SETTINGS_DOC_ID), payload);
          const saved: LeaderboardSettings = {
            ...clean,
            updatedBy: adminUid,
            updatedAt: new Date().toISOString(),
          };
          invalidateLeaderboardCaches();
          writeCached(LEADERBOARD_SETTINGS_CACHE_KEY, saved);
          return saved;
        } catch {
          throw new Error(
            'تعذر حفظ إعدادات لوحة المتصدرين بسبب قيود الصلاحيات. تأكد من تسجيل الدخول بحساب المشرف.'
          );
        }
      }
      throw new Error('تعذر حفظ إعدادات لوحة المتصدرين بسبب قيود الصلاحيات.');
    }
    throw new Error('تعذر حفظ إعدادات لوحة المتصدرين. تأكد من اتصالك بالإنترنت ثم حاول مجدداً.');
  }
}

export async function fetchLeaderboardProfiles(options?: {
  force?: boolean;
  excludeUids?: Set<string>;
  includeAllRaw?: boolean;
}): Promise<PlayerProfile[]> {
  const filterOpts: LeaderboardFilterOptions | undefined = options?.excludeUids
    ? { excludeUids: options.excludeUids }
    : undefined;

  if (!options?.force) {
    const cached = readCached<PlayerProfile[]>(LEADERBOARD_CACHE_KEY);
    if (cached && cached.length > 0) {
      return options?.includeAllRaw
        ? cached
        : cached.filter((p) => !isExcludedFromLeaderboard(p, filterOpts));
    }
  }

  if (isFirestoreQuotaPaused()) {
    const cached = readCached<PlayerProfile[]>(LEADERBOARD_CACHE_KEY) || [];
    return options?.includeAllRaw
      ? cached
      : cached.filter((p) => !isExcludedFromLeaderboard(p, filterOpts));
  }

  const currentUser = auth.currentUser;
  if (!currentUser) {
    const cached = readCached<PlayerProfile[]>(LEADERBOARD_CACHE_KEY) || [];
    return options?.includeAllRaw
      ? cached
      : cached.filter((p) => !isExcludedFromLeaderboard(p, filterOpts));
  }

  const runFetch = async (): Promise<PlayerProfile[]> => {
    trackFirestoreOp('presence', 'read', 50, 'fetchLeaderboardProfiles');
    const q = query(collection(db, PLAYER_PROFILES_COLLECTION), limit(200));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as PlayerProfile;
      const uid = data.uid || d.id;
      profileDocIdsByUid.set(uid, d.id);
      return { ...data, uid };
    });
  };

  try {
    const profiles = await runFetch();
    writeCached(LEADERBOARD_CACHE_KEY, profiles);
    return options?.includeAllRaw
      ? profiles
      : profiles.filter((p) => !isExcludedFromLeaderboard(p, filterOpts));
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
      const cached = readCached<PlayerProfile[]>(LEADERBOARD_CACHE_KEY) || [];
      return options?.includeAllRaw
        ? cached
        : cached.filter((p) => !isExcludedFromLeaderboard(p, filterOpts));
    }
    if (isPermissionDeniedError(err)) {
      try {
        await currentUser.getIdToken(true);
        const profiles = await runFetch();
        writeCached(LEADERBOARD_CACHE_KEY, profiles);
        return options?.includeAllRaw
          ? profiles
          : profiles.filter((p) => !isExcludedFromLeaderboard(p, filterOpts));
      } catch {
        throw new Error(
          'تعذر تحميل لوحة المتصدرين حالياً بسبب قيود الصلاحيات. يرجى تحديث الصفحة أو إعادة تسجيل الدخول.'
        );
      }
    }
    throw new Error('تعذر تحميل لوحة المتصدرين. تأكد من اتصالك بالإنترنت ثم حاول مجدداً.');
  }
}

export async function fetchAllPlayerProfilesForLeaderboardAdmin(): Promise<PlayerProfile[]> {
  return fetchLeaderboardProfiles({ force: true, includeAllRaw: true });
}

export async function setPlayerProfileHideFlagForAdmin(
  uid: string,
  hide: boolean
): Promise<void> {
  if (!uid) return;
  const targetDocId = profileDocIdsByUid.get(uid) || uid;
  try {
    trackFirestoreOp('presence', 'write', 1, 'setPlayerProfileHideFlagForAdmin');
    await updateDoc(doc(db, PLAYER_PROFILES_COLLECTION, targetDocId), {
      hideFromLeaderboard: hide,
      updatedAt: Date.now(),
    });
    invalidateLeaderboardCaches();
  } catch (err) {
    // Non-fatal: settings/leaderboard remains the primary authoritative control
    console.warn('setPlayerProfileHideFlagForAdmin skipped:', err);
  }
}

export async function deletePlayerProfileForAdmin(uid: string): Promise<void> {
  if (!uid) return;
  const targetDocId = profileDocIdsByUid.get(uid) || uid;
  const performDelete = async () => {
    trackFirestoreOp('presence', 'write', 1, 'deletePlayerProfileForAdmin');
    await deleteDoc(doc(db, PLAYER_PROFILES_COLLECTION, targetDocId));
    if (targetDocId !== uid) {
      await deleteDoc(doc(db, PLAYER_PROFILES_COLLECTION, uid));
    }
    profileDocIdsByUid.delete(uid);
    invalidateLeaderboardCaches();
  };

  try {
    await performDelete();
  } catch (err) {
    if (isPermissionDeniedError(err) && auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
        await performDelete();
        return;
      } catch {
        throw new Error('تعذر حذف ملف اللاعب بسبب قيود الصلاحيات. تأكد من صلاحية حساب المشرف.');
      }
    }
    if (isPermissionDeniedError(err)) {
      throw new Error('تعذر حذف ملف اللاعب بسبب قيود الصلاحيات. تأكد من صلاحية حساب المشرف.');
    }
    throw new Error('تعذر حذف ملف اللاعب حالياً. حاول مرة أخرى.');
  }
}

/**
 * Computes leaderboard XP from BOTH claimed rewards XP AND gameplay stats
 * across online and local/offline matches. Custom manual admin entries keep
 * their exact configured XP without double-adding synthetic stats.
 */
export function computeLeaderboardXp(profile: PlayerProfile): number {
  const baseXp = Math.max(0, Math.round(Number(profile.rewards?.xp) || 0));
  if (profile.isCustomLeaderboardEntry || profile.uid?.startsWith('custom_lb_')) {
    return baseXp;
  }
  const stats = profile.stats;
  if (!stats) return baseXp;
  const completedMatches = Math.max(0, Math.round(Number(stats.completedMatches) || 0));
  const wins = Math.max(0, Math.round(Number(stats.wins) || 0));
  const totalPointsScored = Math.max(0, Math.round(Number(stats.totalPointsScored) || 0));
  const playXp = completedMatches * 30 + wins * 20 + Math.floor(totalPointsScored / 100);
  return baseXp + playXp;
}

function compareProfiles(
  a: PlayerProfile,
  b: PlayerProfile,
  category: LeaderboardCategory
): number {
  if (category === 'xp') {
    const xpDiff = computeLeaderboardXp(b) - computeLeaderboardXp(a);
    if (xpDiff !== 0) return xpDiff;
    const winDiff = (b.stats?.wins || 0) - (a.stats?.wins || 0);
    if (winDiff !== 0) return winDiff;
    return (b.lastHeartbeat || 0) - (a.lastHeartbeat || 0);
  }
  if (category === 'wins') {
    const winDiff = (b.stats?.wins || 0) - (a.stats?.wins || 0);
    if (winDiff !== 0) return winDiff;
    const wrDiff = (b.stats?.winRate || 0) - (a.stats?.winRate || 0);
    if (wrDiff !== 0) return wrDiff;
    const xpDiff = computeLeaderboardXp(b) - computeLeaderboardXp(a);
    if (xpDiff !== 0) return xpDiff;
    return (b.lastHeartbeat || 0) - (a.lastHeartbeat || 0);
  }
  const scoreDiff = (b.stats?.highestScore || 0) - (a.stats?.highestScore || 0);
  if (scoreDiff !== 0) return scoreDiff;
  const totalDiff = (b.stats?.totalPointsScored || 0) - (a.stats?.totalPointsScored || 0);
  if (totalDiff !== 0) return totalDiff;
  return (b.lastHeartbeat || 0) - (a.lastHeartbeat || 0);
}

export function deduplicateLeaderboardProfiles(
  sortedProfiles: PlayerProfile[],
  dedupeByName = true
): { profiles: PlayerProfile[]; duplicateUids: Set<string> } {
  if (!dedupeByName) {
    return { profiles: sortedProfiles, duplicateUids: new Set() };
  }
  const seenNames = new Set<string>();
  const unique: PlayerProfile[] = [];
  const duplicateUids = new Set<string>();

  for (const profile of sortedProfiles) {
    const key = normalizeLeaderboardName(profile.displayName || '');
    if (!key) {
      unique.push(profile);
      continue;
    }
    if (seenNames.has(key)) {
      duplicateUids.add(profile.uid);
      continue;
    }
    seenNames.add(key);
    unique.push(profile);
  }

  return { profiles: unique, duplicateUids };
}

export function sortProfilesForLeaderboard(
  profiles: PlayerProfile[],
  category: LeaderboardCategory,
  options?: LeaderboardFilterOptions
): PlayerProfile[] {
  const sorted = profiles
    .filter((p) => !isExcludedFromLeaderboard(p, options))
    .sort((a, b) => compareProfiles(a, b, category));
  const dedupe = options?.settings?.dedupeByName !== false;
  return deduplicateLeaderboardProfiles(sorted, dedupe).profiles;
}

export function buildLeaderboardRanking(
  realProfiles: PlayerProfile[],
  settings: Partial<LeaderboardSettings> | null | undefined,
  category: LeaderboardCategory,
  excludeUids?: Set<string>
): { ranked: PlayerProfile[]; duplicateUids: Set<string> } {
  const merged = new Map<string, PlayerProfile>();
  for (const p of realProfiles) {
    if (p?.uid) merged.set(p.uid, p);
  }
  for (const entry of settings?.customEntries || []) {
    const asProfile = customEntryToPlayerProfile(entry);
    merged.set(asProfile.uid, asProfile);
  }

  const filterOpts: LeaderboardFilterOptions = { excludeUids, settings };
  const sorted = Array.from(merged.values())
    .filter((p) => !isExcludedFromLeaderboard(p, filterOpts))
    .sort((a, b) => compareProfiles(a, b, category));

  const dedupe = settings?.dedupeByName !== false;
  const { profiles, duplicateUids } = deduplicateLeaderboardProfiles(sorted, dedupe);
  return { ranked: profiles, duplicateUids };
}
