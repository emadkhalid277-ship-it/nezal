import type { User } from 'firebase/auth';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  DEFAULT_TITLE_ID,
  computeLevelFromXp,
  getAchievementById,
  getAllAchievements,
  getRewardItemById,
} from '../data/achievementsAndRewards';
import type { UserGameMatch } from '../types/match';
import { getDailyChallengesForDate, getTodayDateKey } from '../data/dailyChallenges';
import type {
  AchievementEvaluation,
  DailyChallengeContext,
  PlayerPublicRewards,
  PlayerRewardsContext,
} from '../types/rewards';
import type { PlayerProfile } from '../types/social';
import {
  PLAYER_PROFILES_COLLECTION,
  SOCIAL_FALLBACK_COLLECTION,
  enableFallbackSocialStore,
  ensureSocialStoreMode,
  isPermissionDeniedError,
  syncPublicPlayerProfile,
} from './presenceService';
import {
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';

const REWARDS_STORAGE_PREFIX = 'nizal_rewards_state_v1_';
const MAX_LIST_SIZE = 100;

export function createEmptyRewardsState(now = Date.now()): PlayerPublicRewards {
  return {
    xp: 0,
    level: 1,
    rewardPoints: 0,
    claimedAchievementIds: [],
    unlockedRewardIds: [DEFAULT_TITLE_ID],
    equippedTitleId: DEFAULT_TITLE_ID,
    equippedFrameId: null,
    pinnedBadgeIds: [],
    dailyChallengeKey: null,
    claimedDailyIds: [],
    updatedAt: now,
  };
}

function sanitizeIdList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const clean = item.trim().slice(0, 60);
    if (!clean || seen.has(clean)) continue;
    seen.add(clean);
    result.push(clean);
    if (result.length >= MAX_LIST_SIZE) break;
  }
  return result;
}

export function normalizeRewardsState(
  raw?: Partial<PlayerPublicRewards> | null
): PlayerPublicRewards {
  if (!raw || typeof raw !== 'object') {
    return createEmptyRewardsState();
  }
  const xp = Math.max(0, Math.min(10000000, Math.floor(Number(raw.xp) || 0)));
  const computedLevel = computeLevelFromXp(xp).level;
  const rewardPoints = Math.max(
    0,
    Math.min(10000000, Math.floor(Number(raw.rewardPoints) || 0))
  );
  const claimedAchievementIds = sanitizeIdList(raw.claimedAchievementIds);
  const unlockedRaw = sanitizeIdList(raw.unlockedRewardIds);
  if (!unlockedRaw.includes(DEFAULT_TITLE_ID)) {
    unlockedRaw.unshift(DEFAULT_TITLE_ID);
  }
  const unlockedRewardIds = unlockedRaw.slice(0, MAX_LIST_SIZE);
  const unlockedSet = new Set(unlockedRewardIds);

  const rawTitle =
    typeof raw.equippedTitleId === 'string'
      ? raw.equippedTitleId.trim().slice(0, 60)
      : null;
  const titleDef = rawTitle ? getRewardItemById(rawTitle) : null;
  const equippedTitleId =
    rawTitle &&
    titleDef?.type === 'title' &&
    (unlockedSet.has(rawTitle) || titleDef.source === 'default')
      ? rawTitle
      : DEFAULT_TITLE_ID;

  const rawFrame =
    typeof raw.equippedFrameId === 'string'
      ? raw.equippedFrameId.trim().slice(0, 60)
      : null;
  const frameDef = rawFrame ? getRewardItemById(rawFrame) : null;
  const equippedFrameId =
    rawFrame &&
    frameDef?.type === 'frame' &&
    (unlockedSet.has(rawFrame) || frameDef.source === 'default')
      ? rawFrame
      : null;

  const pinnedBadgeIds = sanitizeIdList(raw.pinnedBadgeIds)
    .filter((id) => {
      const def = getRewardItemById(id);
      return Boolean(def && (unlockedSet.has(id) || def.source === 'default'));
    })
    .slice(0, 3);

  const dailyChallengeKey =
    typeof raw.dailyChallengeKey === 'string' && raw.dailyChallengeKey.trim()
      ? raw.dailyChallengeKey.trim().slice(0, 20)
      : null;
  const claimedDailyIds = sanitizeIdList(raw.claimedDailyIds).slice(0, 10);

  return {
    xp,
    level: Math.max(1, Math.min(100, computedLevel)),
    rewardPoints,
    claimedAchievementIds,
    unlockedRewardIds,
    equippedTitleId,
    equippedFrameId,
    pinnedBadgeIds,
    dailyChallengeKey,
    claimedDailyIds,
    updatedAt: Number(raw.updatedAt) || Date.now(),
  };
}

export function loadLocalRewardsState(uid?: string | null): PlayerPublicRewards {
  if (!uid) return createEmptyRewardsState();
  try {
    if (typeof localStorage === 'undefined') return createEmptyRewardsState();
    const raw = localStorage.getItem(`${REWARDS_STORAGE_PREFIX}${uid}`);
    if (!raw) return createEmptyRewardsState();
    return normalizeRewardsState(JSON.parse(raw) as Partial<PlayerPublicRewards>);
  } catch {
    return createEmptyRewardsState();
  }
}

export function saveLocalRewardsState(
  uid: string | null | undefined,
  state: PlayerPublicRewards
): void {
  if (!uid) return;
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      `${REWARDS_STORAGE_PREFIX}${uid}`,
      JSON.stringify(normalizeRewardsState(state))
    );
  } catch {
    // ignore storage errors
  }
}

export function mergeRewardsSources(
  profileRewards?: Partial<PlayerPublicRewards> | null,
  localRewards?: Partial<PlayerPublicRewards> | null
): PlayerPublicRewards {
  const normProfile = profileRewards ? normalizeRewardsState(profileRewards) : null;
  const normLocal = localRewards ? normalizeRewardsState(localRewards) : null;
  if (normProfile && !normLocal) return normProfile;
  if (normLocal && !normProfile) return normLocal;
  if (!normProfile && !normLocal) return createEmptyRewardsState();

  const p = normProfile!;
  const l = normLocal!;
  // Prefer the newer snapshot, while unioning claimed achievements and unlocked items so nothing gets lost offline
  const primary = p.updatedAt >= l.updatedAt ? p : l;
  const mergedClaimed = sanitizeIdList([
    ...p.claimedAchievementIds,
    ...l.claimedAchievementIds,
  ]);
  const mergedUnlocked = sanitizeIdList([
    DEFAULT_TITLE_ID,
    ...p.unlockedRewardIds,
    ...l.unlockedRewardIds,
  ]);

  const todayKey = getTodayDateKey();
  const mergedDailyIds = sanitizeIdList([
    ...(p.dailyChallengeKey === todayKey ? p.claimedDailyIds || [] : []),
    ...(l.dailyChallengeKey === todayKey ? l.claimedDailyIds || [] : []),
  ]).slice(0, 10);
  const useTodayKey =
    mergedDailyIds.length > 0 || p.dailyChallengeKey === todayKey || l.dailyChallengeKey === todayKey;

  return normalizeRewardsState({
    ...primary,
    xp: Math.max(p.xp, l.xp),
    claimedAchievementIds: mergedClaimed,
    unlockedRewardIds: mergedUnlocked,
    pinnedBadgeIds: primary.pinnedBadgeIds ?? p.pinnedBadgeIds ?? l.pinnedBadgeIds ?? [],
    dailyChallengeKey: useTodayKey ? todayKey : primary.dailyChallengeKey ?? null,
    claimedDailyIds: useTodayKey ? mergedDailyIds : primary.claimedDailyIds ?? [],
    updatedAt: Math.max(p.updatedAt, l.updatedAt),
  });
}

export function buildRewardsContext(params: {
  matches: UserGameMatch[];
  profile?: Partial<PlayerProfile> | null;
  friendsCount?: number;
  displayName?: string | null;
}): PlayerRewardsContext {
  const { matches, profile, friendsCount = 0, displayName } = params;
  const normalizedDisplay = (displayName || profile?.displayName || '')
    .trim()
    .toLowerCase();

  let completedMatches = 0;
  let localMatches = 0;
  let onlineMatches = 0;
  let wins = 0;
  let completedOnlineWithOutcome = 0;
  let totalQuestionsPlayed = 0;
  let highestScore = 0;
  let totalPointsScored = 0;
  const distinctSubcategories = new Set<string>();

  for (const match of matches) {
    const isOnline = match.mode === 'online' || Boolean(match.roomCode);
    if (isOnline) onlineMatches++;
    else localMatches++;

    const isCompleted = match.status === 'completed';
    if (isCompleted) completedMatches++;

    const tilesPlayed =
      Array.isArray(match.usedTileKeys) && match.usedTileKeys.length > 0
        ? match.usedTileKeys.length
        : Math.max(0, Math.round(Number(match.totalQuestionsPlayed) || 0));
    totalQuestionsPlayed += tilesPlayed;

    const teams = Array.isArray(match.teams) ? match.teams : [];
    const userNameLower = (match.userName || '').trim().toLowerCase();
    const matchedTeam =
      (match.myTeamId && teams.find((t) => t.id === match.myTeamId)) ||
      (normalizedDisplay
        ? teams.find((t) =>
            (t.players || []).some(
              (p) => String(p || '').trim().toLowerCase() === normalizedDisplay
            )
          )
        : undefined) ||
      (userNameLower
        ? teams.find((t) =>
            (t.players || []).some(
              (p) => String(p || '').trim().toLowerCase() === userNameLower
            )
          )
        : undefined);

    if (matchedTeam) {
      const score = Math.max(0, Math.round(Number(matchedTeam.score) || 0));
      if (score > highestScore) highestScore = score;
      totalPointsScored += score;
    } else if (teams.length > 0) {
      const maxTeamScore = Math.max(
        0,
        ...teams.map((t) => Math.max(0, Math.round(Number(t.score) || 0)))
      );
      if (maxTeamScore > highestScore) highestScore = maxTeamScore;
      totalPointsScored += maxTeamScore;
    }

    if (isCompleted && teams.length >= 2 && matchedTeam) {
      completedOnlineWithOutcome++;
      const sorted = [...teams].sort(
        (a, b) => (Number(b.score) || 0) - (Number(a.score) || 0)
      );
      const topScore = Number(sorted[0]?.score) || 0;
      const secondScore = Number(sorted[1]?.score) || 0;
      if (
        sorted[0]?.id === matchedTeam.id &&
        topScore > secondScore &&
        topScore > 0
      ) {
        wins++;
      }
    }

    for (const cat of match.selectedSubcategories || []) {
      const clean = String(cat || '').trim().toLowerCase();
      if (clean) distinctSubcategories.add(clean);
    }
  }

  // Fallback to synced profile stats if matches list is empty (e.g., results toast right after local finish)
  const fallbackStats = matches.length === 0 ? profile?.stats : undefined;
  if (fallbackStats) {
    onlineMatches = Math.max(onlineMatches, fallbackStats.onlineMatches || 0);
    localMatches = Math.max(localMatches, fallbackStats.localMatches || 0);
    completedMatches = Math.max(completedMatches, fallbackStats.completedMatches || 0);
    wins = Math.max(wins, fallbackStats.wins || 0);
    totalQuestionsPlayed = Math.max(
      totalQuestionsPlayed,
      fallbackStats.totalQuestionsPlayed || 0
    );
    highestScore = Math.max(highestScore, fallbackStats.highestScore || 0);
    totalPointsScored = Math.max(
      totalPointsScored,
      fallbackStats.totalPointsScored || 0
    );
    if (fallbackStats.completedMatches > 0) {
      completedOnlineWithOutcome = Math.max(
        completedOnlineWithOutcome,
        fallbackStats.completedMatches || 0
      );
    }
  }

  const totalMatches = Math.max(matches.length, fallbackStats?.totalMatches || 0);
  const winRate =
    completedOnlineWithOutcome > 0
      ? Math.min(100, Math.round((wins / completedOnlineWithOutcome) * 100))
      : fallbackStats?.winRate || 0;

  return {
    totalMatches,
    completedMatches,
    localMatches,
    onlineMatches,
    wins,
    winRate,
    completedOnlineWithOutcome,
    totalQuestionsPlayed,
    highestScore,
    totalPointsScored,
    distinctSubcategoriesCount: distinctSubcategories.size,
    friendsCount: Math.max(0, Math.floor(friendsCount)),
    hasProfileBio: Boolean((profile?.bio || '').trim()),
    hasFavoriteCategory: Boolean((profile?.favoriteCategory || '').trim()),
  };
}

export function evaluateAchievements(
  context: PlayerRewardsContext,
  state: PlayerPublicRewards
): AchievementEvaluation[] {
  const claimedSet = new Set(state.claimedAchievementIds);
  return getAllAchievements().map((definition) => {
    const rawCurrent = Math.max(0, Math.floor(definition.getCurrentValue(context)));
    const current = Math.min(rawCurrent, definition.target);
    const progressPct =
      definition.target > 0
        ? Math.min(100, Math.round((current / definition.target) * 100))
        : 100;
    const unlocked = rawCurrent >= definition.target;
    const claimed = claimedSet.has(definition.id);
    const claimable = unlocked && !claimed;

    return {
      definition,
      current,
      target: definition.target,
      progressPct,
      unlocked,
      claimed,
      claimable,
    };
  });
}

export function applyClaimAchievements(
  currentState: PlayerPublicRewards,
  achievementIds: string[],
  context: PlayerRewardsContext,
  now = Date.now(),
  multipliers?: { xpMultiplier?: number; pointsMultiplier?: number }
): {
  nextState: PlayerPublicRewards;
  claimedIds: string[];
  gainedXp: number;
  gainedPoints: number;
  unlockedRewards: string[];
} {
  const normalized = normalizeRewardsState(currentState);
  const claimedSet = new Set(normalized.claimedAchievementIds);
  const unlockedSet = new Set(normalized.unlockedRewardIds);
  const xpMult = Math.max(0.5, Math.min(5, Number(multipliers?.xpMultiplier) || 1));
  const ptsMult = Math.max(0.5, Math.min(5, Number(multipliers?.pointsMultiplier) || 1));

  let gainedXp = 0;
  let gainedPoints = 0;
  const claimedIds: string[] = [];
  const unlockedRewards: string[] = [];

  for (const rawId of achievementIds) {
    const id = String(rawId || '').trim();
    if (!id || claimedSet.has(id)) continue;
    const def = getAchievementById(id);
    if (!def || def.isActive === false) continue;
    if (def.getCurrentValue(context) < def.target) continue;
    if (claimedSet.size >= MAX_LIST_SIZE) break;

    claimedSet.add(id);
    claimedIds.push(id);
    gainedXp += Math.max(1, Math.round(def.xpReward * xpMult));
    gainedPoints += Math.max(1, Math.round(def.pointsReward * ptsMult));

    if (def.unlocksRewardId && !unlockedSet.has(def.unlocksRewardId) && unlockedSet.size < MAX_LIST_SIZE) {
      unlockedSet.add(def.unlocksRewardId);
      unlockedRewards.push(def.unlocksRewardId);
    }
  }

  if (claimedIds.length === 0) {
    return {
      nextState: normalized,
      claimedIds: [],
      gainedXp: 0,
      gainedPoints: 0,
      unlockedRewards: [],
    };
  }

  const nextXp = normalized.xp + gainedXp;
  const nextState = normalizeRewardsState({
    ...normalized,
    xp: nextXp,
    level: computeLevelFromXp(nextXp).level,
    rewardPoints: normalized.rewardPoints + gainedPoints,
    claimedAchievementIds: Array.from(claimedSet),
    unlockedRewardIds: Array.from(unlockedSet),
    updatedAt: now,
  });

  return {
    nextState,
    claimedIds,
    gainedXp,
    gainedPoints,
    unlockedRewards,
  };
}

export function applyPurchaseRewardItem(
  currentState: PlayerPublicRewards,
  rewardId: string,
  now = Date.now()
): {
  ok: boolean;
  error?: string;
  nextState: PlayerPublicRewards;
} {
  const normalized = normalizeRewardsState(currentState);
  const item = getRewardItemById(rewardId);
  if (!item || item.isActive === false) {
    return { ok: false, error: 'هذه المكافأة غير موجودة أو غير متاحة حالياً.', nextState: normalized };
  }
  if (normalized.unlockedRewardIds.includes(item.id)) {
    return { ok: false, error: 'هذه المكافأة مفتوحة لديك بالفعل.', nextState: normalized };
  }
  if (item.source !== 'shop' || typeof item.costPoints !== 'number') {
    return {
      ok: false,
      error: 'هذه المكافأة تُفتح عبر إكمال الإنجاز المرتبط بها.',
      nextState: normalized,
    };
  }
  if (normalized.rewardPoints < item.costPoints) {
    return {
      ok: false,
      error: `رصيدك غير كافٍ. تحتاج إلى ${item.costPoints} نقطة نِزال.`,
      nextState: normalized,
    };
  }
  if (normalized.unlockedRewardIds.length >= MAX_LIST_SIZE) {
    return {
      ok: false,
      error: 'بلغت الحد الأقصى للمكافآت المفتوحة.',
      nextState: normalized,
    };
  }

  const nextState = normalizeRewardsState({
    ...normalized,
    rewardPoints: normalized.rewardPoints - item.costPoints,
    unlockedRewardIds: [...normalized.unlockedRewardIds, item.id],
    equippedTitleId:
      item.type === 'title' ? item.id : normalized.equippedTitleId,
    equippedFrameId:
      item.type === 'frame' ? item.id : normalized.equippedFrameId,
    updatedAt: now,
  });

  return { ok: true, nextState };
}

export function applyEquipReward(
  currentState: PlayerPublicRewards,
  type: 'title' | 'frame',
  rewardId: string | null,
  now = Date.now()
): {
  ok: boolean;
  error?: string;
  nextState: PlayerPublicRewards;
} {
  const normalized = normalizeRewardsState(currentState);
  if (rewardId === null) {
    return {
      ok: true,
      nextState: normalizeRewardsState({
        ...normalized,
        equippedTitleId: type === 'title' ? DEFAULT_TITLE_ID : normalized.equippedTitleId,
        equippedFrameId: type === 'frame' ? null : normalized.equippedFrameId,
        updatedAt: now,
      }),
    };
  }

  const item = getRewardItemById(rewardId);
  if (!item || item.type !== type) {
    return { ok: false, error: 'العنصر المحدد غير صالح.', nextState: normalized };
  }
  const isDefault = item.source === 'default';
  if (!isDefault && !normalized.unlockedRewardIds.includes(item.id)) {
    return {
      ok: false,
      error: 'يجب فتح هذه المكافأة أولاً قبل تفعيلها.',
      nextState: normalized,
    };
  }

  const nextUnlocked = normalized.unlockedRewardIds.includes(item.id)
    ? normalized.unlockedRewardIds
    : [...normalized.unlockedRewardIds, item.id].slice(0, MAX_LIST_SIZE);

  return {
    ok: true,
    nextState: normalizeRewardsState({
      ...normalized,
      unlockedRewardIds: nextUnlocked,
      equippedTitleId: type === 'title' ? item.id : normalized.equippedTitleId,
      equippedFrameId: type === 'frame' ? item.id : normalized.equippedFrameId,
      updatedAt: now,
    }),
  };
}

export const MAX_PINNED_BADGES = 3;

export function applyTogglePinnedBadge(
  currentState: PlayerPublicRewards,
  rewardId: string,
  now = Date.now()
): {
  ok: boolean;
  error?: string;
  pinned: boolean;
  nextState: PlayerPublicRewards;
} {
  const normalized = normalizeRewardsState(currentState);
  const item = getRewardItemById(rewardId);
  if (!item) {
    return {
      ok: false,
      error: 'هذا العنصر غير موجود.',
      pinned: false,
      nextState: normalized,
    };
  }
  const owned =
    normalized.unlockedRewardIds.includes(item.id) || item.source === 'default';
  if (!owned) {
    return {
      ok: false,
      error: 'يجب فتح هذا العنصر أولاً قبل تثبيته.',
      pinned: false,
      nextState: normalized,
    };
  }
  const currentPinned = [...(normalized.pinnedBadgeIds || [])];
  const existingIdx = currentPinned.indexOf(item.id);
  if (existingIdx >= 0) {
    currentPinned.splice(existingIdx, 1);
    return {
      ok: true,
      pinned: false,
      nextState: normalizeRewardsState({
        ...normalized,
        pinnedBadgeIds: currentPinned,
        updatedAt: now,
      }),
    };
  }
  if (currentPinned.length >= MAX_PINNED_BADGES) {
    return {
      ok: false,
      error: `يمكنك تثبيت ${MAX_PINNED_BADGES} عناصر كحد أقصى في واجهة ملفك الشخصي.`,
      pinned: false,
      nextState: normalized,
    };
  }
  currentPinned.push(item.id);
  return {
    ok: true,
    pinned: true,
    nextState: normalizeRewardsState({
      ...normalized,
      pinnedBadgeIds: currentPinned,
      updatedAt: now,
    }),
  };
}

export function applyClaimDailyChallenge(
  currentState: PlayerPublicRewards,
  challengeId: string,
  context: DailyChallengeContext,
  options?: {
    dateKey?: string;
    now?: number;
    xpMultiplier?: number;
    pointsMultiplier?: number;
  }
): {
  ok: boolean;
  error?: string;
  nextState: PlayerPublicRewards;
  gainedXp: number;
  gainedPoints: number;
} {
  const dateKey = options?.dateKey || getTodayDateKey();
  const now = options?.now ?? Date.now();
  const normalized = normalizeRewardsState(currentState);
  const xpMult = Math.max(0.5, Math.min(5, Number(options?.xpMultiplier) || 1));
  const ptsMult = Math.max(0.5, Math.min(5, Number(options?.pointsMultiplier) || 1));

  const todayChallenges = getDailyChallengesForDate(dateKey);
  const def = todayChallenges.find((c) => c.id === challengeId);
  if (!def) {
    return {
      ok: false,
      error: 'هذا التحدي اليومي غير متاح اليوم.',
      nextState: normalized,
      gainedXp: 0,
      gainedPoints: 0,
    };
  }
  const claimedToday =
    normalized.dailyChallengeKey === dateKey ? normalized.claimedDailyIds || [] : [];
  if (claimedToday.includes(def.id)) {
    return {
      ok: false,
      error: 'تم استلام مكافأة هذا التحدي اليوم بالفعل.',
      nextState: normalized,
      gainedXp: 0,
      gainedPoints: 0,
    };
  }
  if (def.getCurrentValue(context) < def.target) {
    return {
      ok: false,
      error: 'أكمل هدف التحدي أولاً قبل استلام المكافأة.',
      nextState: normalized,
      gainedXp: 0,
      gainedPoints: 0,
    };
  }
  const gainedXp = Math.max(1, Math.round(def.xpReward * xpMult));
  const gainedPoints = Math.max(1, Math.round(def.pointsReward * ptsMult));
  const nextXp = normalized.xp + gainedXp;

  const nextState = normalizeRewardsState({
    ...normalized,
    xp: nextXp,
    level: computeLevelFromXp(nextXp).level,
    rewardPoints: normalized.rewardPoints + gainedPoints,
    dailyChallengeKey: dateKey,
    claimedDailyIds: [...claimedToday, def.id].slice(0, 10),
    updatedAt: now,
  });

  return {
    ok: true,
    nextState,
    gainedXp,
    gainedPoints,
  };
}

export async function syncRewardsToProfile(
  user: User,
  state: PlayerPublicRewards
): Promise<PlayerPublicRewards> {
  const clean = normalizeRewardsState(state);
  saveLocalRewardsState(user.uid, clean);

  if (!user?.uid || isFirestoreQuotaPaused()) {
    return clean;
  }

  const mode = await ensureSocialStoreMode(user.uid);
  const now = Date.now();
  const payload: PlayerPublicRewards = { ...clean, updatedAt: now };

  const writeRewardsDoc = async (targetMode: 'native' | 'fallback') => {
    const ref =
      targetMode === 'fallback'
        ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${user.uid}`)
        : doc(db, PLAYER_PROFILES_COLLECTION, user.uid);
    trackFirestoreOp('presence', 'write', 1, `syncRewards_${targetMode}`);
    await updateDoc(ref, {
      rewards: payload,
      updatedAt: now,
    });
  };

  try {
    await writeRewardsDoc(mode);
    return payload;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
      return payload;
    }
    if (mode === 'native' && isPermissionDeniedError(err)) {
      enableFallbackSocialStore();
      await syncPublicPlayerProfile(user).catch(() => {});
      await writeRewardsDoc('fallback').catch(() => {});
      return payload;
    }
    try {
      await syncPublicPlayerProfile(user);
      const retryMode = await ensureSocialStoreMode(user.uid);
      await writeRewardsDoc(retryMode);
    } catch (retryErr) {
      if (isFirestoreQuotaExceededError(retryErr)) {
        triggerFirestoreQuotaCooldown('presence', retryErr);
      } else {
        console.warn('Could not sync rewards to profile:', retryErr);
      }
    }
    return payload;
  }
}

export function buildRewardsPatchForProfile(
  existingProfile: PlayerProfile | null,
  user: User,
  rewards: PlayerPublicRewards
): PlayerProfile {
  const base: PlayerProfile = existingProfile || {
    uid: user.uid,
    displayName: user.displayName || user.email?.split('@')[0] || 'لاعب نِزال',
    displayNameLower: (
      user.displayName ||
      user.email?.split('@')[0] ||
      'لاعب نِزال'
    ).toLowerCase(),
    photoURL: user.photoURL || '',
    acceptsInvites: true,
    presenceStatus: 'online',
    isExplicitlyOnline: true,
    lastHeartbeat: Date.now(),
  };
  return {
    ...base,
    rewards,
    updatedAt: rewards.updatedAt,
  };
}
