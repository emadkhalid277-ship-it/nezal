import {
  collection,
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
import {
  ACHIEVEMENT_METRIC_META,
  FRAME_STYLE_PRESETS,
  computeLevelFromXp,
  registerCustomRewardsCatalog,
} from '../data/achievementsAndRewards';
import {
  AchievementCategory,
  AchievementIconKey,
  AchievementMetricKey,
  AchievementRarity,
  CustomAchievementItem,
  CustomRewardItem,
  FrameStylePresetKey,
  PlayerPublicRewards,
  RewardSource,
  RewardType,
} from '../types/rewards';
import { PlayerProfile } from '../types/social';
import { normalizeRewardsState } from './rewardsService';
import { PLAYER_PROFILES_COLLECTION } from './presenceService';
import {
  FIRESTORE_QUOTA_EXCEEDED_MESSAGE,
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';

const SETTINGS_COLLECTION = 'settings';
export const REWARDS_SETTINGS_DOC_ID = 'rewards';
const REWARDS_SETTINGS_STORAGE_KEY = 'nizal_rewards_settings_v1';
const REWARDS_SETTINGS_TTL_MS = 15 * 60 * 1000;
export const MAX_CUSTOM_REWARD_ITEMS = 40;
export const MAX_CUSTOM_CHALLENGES = 40;

const VALID_RARITIES = new Set<AchievementRarity>([
  'common',
  'rare',
  'epic',
  'legendary',
]);
const VALID_REWARD_TYPES = new Set<RewardType>(['frame', 'title', 'badge']);
const VALID_REWARD_SOURCES = new Set<RewardSource>([
  'default',
  'shop',
  'achievement',
]);
const VALID_CATEGORIES = new Set<AchievementCategory>([
  'matches',
  'wins',
  'score',
  'questions',
  'social',
  'modes',
]);
const VALID_ICONS = new Set<AchievementIconKey>([
  'gamepad',
  'flame',
  'trophy',
  'crown',
  'target',
  'zap',
  'award',
  'book',
  'compass',
  'users',
  'sparkles',
  'shield',
  'swords',
  'star',
]);

export interface RewardsSettings {
  id: 'rewards';
  enabled: boolean;
  shopEnabled: boolean;
  xpMultiplier: number;
  pointsMultiplier: number;
  announcementText: string;
  customItems: CustomRewardItem[];
  customChallenges: CustomAchievementItem[];
  updatedBy?: string;
  updatedAt?: string;
}

export const DEFAULT_REWARDS_SETTINGS: RewardsSettings = {
  id: 'rewards',
  enabled: true,
  shopEnabled: true,
  xpMultiplier: 1,
  pointsMultiplier: 1,
  announcementText: '',
  customItems: [],
  customChallenges: [],
};

function clampMultiplier(val: unknown): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return 1;
  return Math.max(0.5, Math.min(5, Math.round(num * 10) / 10));
}

function sanitizeId(raw: unknown, prefix: string): string {
  const str = typeof raw === 'string' ? raw.trim() : '';
  const cleaned = str.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
  return cleaned || `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
}

export function sanitizeCustomRewardItems(raw: unknown): CustomRewardItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CustomRewardItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = sanitizeId(obj.id, 'custom_item');
    if (seen.has(id)) continue;
    const type: RewardType = VALID_REWARD_TYPES.has(obj.type as RewardType)
      ? (obj.type as RewardType)
      : 'frame';
    const label = typeof obj.label === 'string' ? obj.label.trim().slice(0, 60) : '';
    if (!label) continue;
    const description =
      typeof obj.description === 'string' ? obj.description.trim().slice(0, 200) : '';
    const rarity: AchievementRarity = VALID_RARITIES.has(obj.rarity as AchievementRarity)
      ? (obj.rarity as AchievementRarity)
      : 'rare';
    const source: RewardSource = VALID_REWARD_SOURCES.has(obj.source as RewardSource)
      ? (obj.source as RewardSource)
      : 'shop';
    const rawStyle = obj.frameStyleKey as FrameStylePresetKey;
    const framePreset =
      rawStyle && FRAME_STYLE_PRESETS[rawStyle]
        ? FRAME_STYLE_PRESETS[rawStyle]
        : FRAME_STYLE_PRESETS.emerald;
    const iconKey: AchievementIconKey = VALID_ICONS.has(obj.iconKey as AchievementIconKey)
      ? (obj.iconKey as AchievementIconKey)
      : type === 'badge'
      ? 'trophy'
      : 'award';
    const clean: CustomRewardItem = {
      id,
      type,
      label,
      description,
      rarity,
      source,
      swatchHex:
        type === 'frame'
          ? framePreset.swatchHex
          : typeof obj.swatchHex === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(obj.swatchHex.trim())
          ? obj.swatchHex.trim()
          : '#14543D',
      isActive: typeof obj.isActive === 'boolean' ? obj.isActive : true,
      createdAt: Number.isFinite(Number(obj.createdAt))
        ? Math.floor(Number(obj.createdAt))
        : Math.floor(Date.now()),
    };
    if (source === 'shop') {
      clean.costPoints = Math.max(0, Math.min(100000, Math.round(Number(obj.costPoints) || 0)));
    }
    if (type === 'frame') {
      clean.frameStyleKey = framePreset.key;
    } else {
      clean.iconKey = iconKey;
    }
    seen.add(id);
    out.push(clean);
    if (out.length >= MAX_CUSTOM_REWARD_ITEMS) break;
  }
  return out;
}

export function sanitizeCustomAchievementItems(
  raw: unknown
): CustomAchievementItem[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: CustomAchievementItem[] = [];
  for (const entry of raw) {
    if (!entry || typeof entry !== 'object') continue;
    const obj = entry as Record<string, unknown>;
    const id = sanitizeId(obj.id, 'custom_chal');
    if (seen.has(id)) continue;
    const title = typeof obj.title === 'string' ? obj.title.trim().slice(0, 70) : '';
    if (!title) continue;
    const description =
      typeof obj.description === 'string' ? obj.description.trim().slice(0, 220) : '';
    const metricRaw = obj.metricKey as AchievementMetricKey;
    const metricKey: AchievementMetricKey =
      metricRaw && ACHIEVEMENT_METRIC_META[metricRaw] ? metricRaw : 'totalMatches';
    const metricMeta = ACHIEVEMENT_METRIC_META[metricKey];
    const category: AchievementCategory = VALID_CATEGORIES.has(
      obj.category as AchievementCategory
    )
      ? (obj.category as AchievementCategory)
      : metricMeta.suggestedCategory;
    const rarity: AchievementRarity = VALID_RARITIES.has(obj.rarity as AchievementRarity)
      ? (obj.rarity as AchievementRarity)
      : 'rare';
    const iconKey: AchievementIconKey = VALID_ICONS.has(obj.iconKey as AchievementIconKey)
      ? (obj.iconKey as AchievementIconKey)
      : 'trophy';
    const unitLabel =
      typeof obj.unitLabel === 'string' && obj.unitLabel.trim()
        ? obj.unitLabel.trim().slice(0, 30)
        : metricMeta.defaultUnit;

    const clean: CustomAchievementItem = {
      id,
      title,
      description,
      category,
      rarity,
      iconKey,
      metricKey,
      target: Math.max(1, Math.min(10000000, Math.round(Number(obj.target) || 1))),
      unitLabel,
      xpReward: Math.max(1, Math.min(100000, Math.round(Number(obj.xpReward) || 50))),
      pointsReward: Math.max(
        1,
        Math.min(100000, Math.round(Number(obj.pointsReward) || 25))
      ),
      isActive: typeof obj.isActive === 'boolean' ? obj.isActive : true,
      createdAt: Number.isFinite(Number(obj.createdAt))
        ? Math.floor(Number(obj.createdAt))
        : Math.floor(Date.now()),
    };
    if (typeof obj.unlocksRewardId === 'string' && obj.unlocksRewardId.trim()) {
      clean.unlocksRewardId = obj.unlocksRewardId.trim().slice(0, 60);
    }
    seen.add(id);
    out.push(clean);
    if (out.length >= MAX_CUSTOM_CHALLENGES) break;
  }
  return out;
}

export function normalizeRewardsSettings(
  raw?: Partial<RewardsSettings> | null
): RewardsSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_REWARDS_SETTINGS };
  return {
    id: 'rewards',
    enabled: typeof raw.enabled === 'boolean' ? raw.enabled : true,
    shopEnabled: typeof raw.shopEnabled === 'boolean' ? raw.shopEnabled : true,
    xpMultiplier: clampMultiplier(raw.xpMultiplier),
    pointsMultiplier: clampMultiplier(raw.pointsMultiplier),
    announcementText:
      typeof raw.announcementText === 'string'
        ? raw.announcementText.trim().slice(0, 240)
        : '',
    customItems: sanitizeCustomRewardItems(raw.customItems),
    customChallenges: sanitizeCustomAchievementItems(raw.customChallenges),
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
    updatedAt:
      typeof raw.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

function hydrateCatalog(settings: RewardsSettings): void {
  registerCustomRewardsCatalog(settings.customItems, settings.customChallenges);
}

export function loadCachedRewardsSettings(): RewardsSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_REWARDS_SETTINGS };
  try {
    const raw = window.localStorage.getItem(REWARDS_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_REWARDS_SETTINGS };
    const parsed = JSON.parse(raw) as {
      timestamp?: number;
      settings?: Partial<RewardsSettings>;
    };
    const normalized = normalizeRewardsSettings(
      parsed?.settings ?? (parsed as Partial<RewardsSettings>)
    );
    hydrateCatalog(normalized);
    return normalized;
  } catch {
    return { ...DEFAULT_REWARDS_SETTINGS };
  }
}

// Hydrate custom frames/rewards/challenges synchronously from cache on module load
if (typeof window !== 'undefined') {
  loadCachedRewardsSettings();
}

function writeCachedRewardsSettings(settings: RewardsSettings): void {
  hydrateCatalog(settings);
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      REWARDS_SETTINGS_STORAGE_KEY,
      JSON.stringify({ timestamp: Date.now(), settings })
    );
  } catch {
    // ignore storage errors
  }
}

export async function fetchRewardsSettingsFromFirestore(options?: {
  force?: boolean;
}): Promise<RewardsSettings> {
  if (!options?.force && typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(REWARDS_SETTINGS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          timestamp?: number;
          settings?: Partial<RewardsSettings>;
        };
        if (
          parsed?.settings &&
          typeof parsed.timestamp === 'number' &&
          Date.now() - parsed.timestamp < REWARDS_SETTINGS_TTL_MS
        ) {
          const cached = normalizeRewardsSettings(parsed.settings);
          hydrateCatalog(cached);
          return cached;
        }
      }
    } catch {
      // fall through to fetch
    }
  }

  if (isFirestoreQuotaPaused()) {
    return loadCachedRewardsSettings();
  }

  try {
    trackFirestoreOp('settings', 'read', 1, 'fetchRewardsSettings');
    const snap = await getDoc(doc(db, SETTINGS_COLLECTION, REWARDS_SETTINGS_DOC_ID));
    if (!snap.exists()) {
      const def = { ...DEFAULT_REWARDS_SETTINGS };
      hydrateCatalog(def);
      return def;
    }
    const data = snap.data() as Record<string, unknown>;
    const normalized = normalizeRewardsSettings({
      enabled: data.enabled as boolean,
      shopEnabled: data.shopEnabled as boolean,
      xpMultiplier: data.xpMultiplier as number,
      pointsMultiplier: data.pointsMultiplier as number,
      announcementText: data.announcementText as string,
      customItems: data.customItems as CustomRewardItem[],
      customChallenges: data.customChallenges as CustomAchievementItem[],
      updatedBy: data.updatedBy as string,
      updatedAt:
        data.updatedAt && typeof (data.updatedAt as { toDate?: () => Date }).toDate === 'function'
          ? (data.updatedAt as { toDate: () => Date }).toDate().toISOString()
          : undefined,
    });
    writeCachedRewardsSettings(normalized);
    return normalized;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('settings', err);
    }
    return loadCachedRewardsSettings();
  }
}

const REWARDS_PERMISSION_ERROR_MESSAGE =
  'تعذر تنفيذ العملية بسبب قيود الصلاحيات. تأكد من تسجيل الدخول بحساب المشرف المؤكّد ثم أعد المحاولة.';

function isPermissionDeniedError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = String((err as { message?: unknown })?.message || '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    code.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions')
  );
}

export async function saveRewardsSettingsToFirestore(
  adminUid: string,
  settings: Omit<RewardsSettings, 'id' | 'updatedBy' | 'updatedAt' | 'customItems' | 'customChallenges'> & {
    customItems?: CustomRewardItem[];
    customChallenges?: CustomAchievementItem[];
  }
): Promise<RewardsSettings> {
  const effectiveUid = adminUid || auth.currentUser?.uid || '';
  if (!effectiveUid) {
    throw new Error('صلاحية المشرف مطلوبة لحفظ إعدادات المكافآت.');
  }
  if (isFirestoreQuotaPaused()) {
    throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
  }

  const cached = loadCachedRewardsSettings();
  const normalized = normalizeRewardsSettings({
    ...settings,
    customItems: settings.customItems ?? cached.customItems,
    customChallenges: settings.customChallenges ?? cached.customChallenges,
  });
  const ref = doc(db, SETTINGS_COLLECTION, REWARDS_SETTINGS_DOC_ID);
  const payload = {
    id: 'rewards' as const,
    enabled: normalized.enabled,
    shopEnabled: normalized.shopEnabled,
    xpMultiplier: normalized.xpMultiplier,
    pointsMultiplier: normalized.pointsMultiplier,
    announcementText: normalized.announcementText,
    customItems: normalized.customItems,
    customChallenges: normalized.customChallenges,
    updatedBy: effectiveUid.slice(0, 128),
    updatedAt: serverTimestamp(),
  };

  const runSave = async () => {
    trackFirestoreOp('settings', 'write', 1, 'saveRewardsSettings');
    await setDoc(ref, payload);
  };

  try {
    await runSave();
    const saved: RewardsSettings = {
      ...normalized,
      updatedBy: effectiveUid,
      updatedAt: new Date().toISOString(),
    };
    writeCachedRewardsSettings(saved);
    return saved;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('settings', err);
      throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
    }
    if (isPermissionDeniedError(err) && auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
        await runSave();
        const saved: RewardsSettings = {
          ...normalized,
          updatedBy: effectiveUid,
          updatedAt: new Date().toISOString(),
        };
        writeCachedRewardsSettings(saved);
        return saved;
      } catch (retryErr) {
        if (isPermissionDeniedError(retryErr)) {
          throw new Error(REWARDS_PERMISSION_ERROR_MESSAGE);
        }
        throw retryErr;
      }
    }
    if (isPermissionDeniedError(err)) {
      throw new Error(REWARDS_PERMISSION_ERROR_MESSAGE);
    }
    throw err;
  }
}

export async function fetchAllPlayerProfilesForRewardsAdmin(): Promise<PlayerProfile[]> {
  if (isFirestoreQuotaPaused()) return [];
  const currentUser = auth.currentUser;
  if (!currentUser) return [];

  const runQuery = async (): Promise<PlayerProfile[]> => {
    trackFirestoreOp('presence', 'read', 50, 'fetchPlayerProfilesForRewardsAdmin');
    const q = query(collection(db, PLAYER_PROFILES_COLLECTION), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => {
        const data = d.data() as PlayerProfile;
        return { ...data, uid: data.uid || d.id };
      })
      .sort((a, b) => (b.rewards?.xp || 0) - (a.rewards?.xp || 0));
  };

  try {
    return await runQuery();
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
      return [];
    }
    if (isPermissionDeniedError(err)) {
      try {
        await currentUser.getIdToken(true);
        return await runQuery();
      } catch (retryErr) {
        if (isFirestoreQuotaExceededError(retryErr)) {
          triggerFirestoreQuotaCooldown('presence', retryErr);
          return [];
        }
        if (isPermissionDeniedError(retryErr)) {
          throw new Error(REWARDS_PERMISSION_ERROR_MESSAGE);
        }
        throw retryErr;
      }
    }
    throw err;
  }
}

export async function adminGrantPlayerBonusRewards(
  targetUid: string,
  currentRewards: Partial<PlayerPublicRewards> | null | undefined,
  delta: {
    xpDelta: number;
    pointsDelta: number;
  }
): Promise<PlayerPublicRewards> {
  if (!targetUid) throw new Error('معرّف اللاعب غير صالح.');
  if (isFirestoreQuotaPaused()) {
    throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
  }
  const base = normalizeRewardsState(currentRewards);
  const nextXp = Math.max(0, Math.min(10000000, base.xp + Math.round(delta.xpDelta || 0)));
  const nextPoints = Math.max(
    0,
    Math.min(10000000, base.rewardPoints + Math.round(delta.pointsDelta || 0))
  );
  const now = Math.floor(Date.now());
  const nextRewards: PlayerPublicRewards = normalizeRewardsState({
    ...base,
    xp: nextXp,
    level: computeLevelFromXp(nextXp).level,
    rewardPoints: nextPoints,
    updatedAt: now,
  });

  const runUpdate = async () => {
    trackFirestoreOp('presence', 'write', 1, 'adminGrantPlayerBonusRewards');
    await updateDoc(doc(db, PLAYER_PROFILES_COLLECTION, targetUid), {
      rewards: nextRewards,
      updatedAt: now,
    });
  };

  try {
    await runUpdate();
    return nextRewards;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
      throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
    }
    if (isPermissionDeniedError(err) && auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
        await runUpdate();
        return nextRewards;
      } catch (retryErr) {
        if (isPermissionDeniedError(retryErr)) {
          throw new Error(REWARDS_PERMISSION_ERROR_MESSAGE);
        }
        throw retryErr;
      }
    }
    if (isPermissionDeniedError(err)) {
      throw new Error(REWARDS_PERMISSION_ERROR_MESSAGE);
    }
    throw err;
  }
}
