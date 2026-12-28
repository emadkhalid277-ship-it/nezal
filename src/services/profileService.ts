import { User, updateProfile } from 'firebase/auth';
import { doc, getDoc, onSnapshot, setDoc, updateDoc } from 'firebase/firestore';
import { db, syncUserProfile } from '../lib/firebase';
import { DEFAULT_SUBCATEGORIES } from '../data/categoriesAndSeed';
import { UserGameMatch } from '../types/match';
import { PlayerProfile, PlayerPublicStats } from '../types/social';
import { validatePlayerDisplayName } from '../utils/playerDisplayName';
import { isValidAvatarPresetId, sanitizeAvatarPhotoUrl } from '../utils/playerAvatar';
import { savePlayerName } from './multiplayerService';
import { uploadQuestionImageToCloudinarySigned } from './cloudinaryService';
import {
  PLAYER_PROFILES_COLLECTION,
  SOCIAL_FALLBACK_COLLECTION,
  enableFallbackSocialStore,
  ensureSocialStoreMode,
  isPermissionDeniedError,
  setCachedAcceptsInvitesPreference,
  syncPublicPlayerProfile,
  updateProfileSyncCache,
} from './presenceService';
import {
  FIRESTORE_QUOTA_EXCEEDED_MESSAGE,
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  subscribeFirestoreQuotaState,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';

export const PROFILE_BIO_MAX_LEN = 160;
export const PROFILE_FAVORITE_CATEGORY_MAX_LEN = 80;
const STATS_SYNC_CACHE_PREFIX = 'nizal_profile_stats_sig_v1_';
const USER_PROFILE_SYNC_KEY_PREFIX = 'nizal_user_profile_sync_v1_';

const INVISIBLE_TEXT_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

export function sanitizeProfileBio(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFKC')
    .replace(INVISIBLE_TEXT_RE, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PROFILE_BIO_MAX_LEN);
}

export function sanitizeFavoriteCategory(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .normalize('NFKC')
    .replace(INVISIBLE_TEXT_RE, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PROFILE_FAVORITE_CATEGORY_MAX_LEN);
}

function resolveDefaultSubcategoryName(token: string): string {
  const clean = String(token || '').trim();
  if (!clean) return '';
  const match = DEFAULT_SUBCATEGORIES.find(
    (s) => s.id === clean || s.name === clean
  );
  return match ? match.name : clean;
}

export function computePlayerPublicStats(
  matches: UserGameMatch[],
  options?: {
    displayName?: string | null;
    resolveCategoryName?: (token: string) => string;
  }
): PlayerPublicStats {
  const now = Date.now();
  const totalMatches = matches.length;
  if (totalMatches === 0) {
    return {
      totalMatches: 0,
      completedMatches: 0,
      wins: 0,
      winRate: 0,
      onlineMatches: 0,
      localMatches: 0,
      totalQuestionsPlayed: 0,
      highestScore: 0,
      averageScore: 0,
      totalPointsScored: 0,
      topCategory: '',
      updatedAt: now,
    };
  }

  const normalizedDisplay = (options?.displayName || '').trim().toLowerCase();
  const resolveCat = options?.resolveCategoryName || resolveDefaultSubcategoryName;

  let completedMatches = 0;
  let onlineMatches = 0;
  let localMatches = 0;
  let wins = 0;
  let completedOnlineWithKnownOutcome = 0;
  let totalQuestionsPlayed = 0;
  let highestScore = 0;
  let totalPointsScored = 0;
  let scoreSamplesCount = 0;
  const categoryCounts: Record<string, number> = {};

  for (const match of matches) {
    const isOnline = match.mode === 'online' || Boolean(match.roomCode);
    if (isOnline) {
      onlineMatches++;
    } else {
      localMatches++;
    }

    const isCompleted = match.status === 'completed';
    if (isCompleted) {
      completedMatches++;
    }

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
      scoreSamplesCount++;
    } else if (teams.length > 0) {
      const maxTeamScore = Math.max(
        0,
        ...teams.map((t) => Math.max(0, Math.round(Number(t.score) || 0)))
      );
      if (maxTeamScore > highestScore) highestScore = maxTeamScore;
      totalPointsScored += maxTeamScore;
      scoreSamplesCount++;
    }

    if (isCompleted && teams.length >= 2 && matchedTeam) {
      completedOnlineWithKnownOutcome++;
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

    for (const rawCat of match.selectedSubcategories || []) {
      const resolved = resolveCat(String(rawCat || '')).trim();
      if (resolved) {
        categoryCounts[resolved] = (categoryCounts[resolved] || 0) + 1;
      }
    }
  }

  let topCategory = '';
  let topCategoryCount = 0;
  for (const [name, count] of Object.entries(categoryCounts)) {
    if (count > topCategoryCount) {
      topCategory = name;
      topCategoryCount = count;
    }
  }

  const averageScore =
    scoreSamplesCount > 0 ? Math.round(totalPointsScored / scoreSamplesCount) : 0;
  const winRate =
    completedOnlineWithKnownOutcome > 0
      ? Math.min(100, Math.round((wins / completedOnlineWithKnownOutcome) * 100))
      : 0;

  return {
    totalMatches,
    completedMatches,
    wins,
    winRate,
    onlineMatches,
    localMatches,
    totalQuestionsPlayed,
    highestScore,
    averageScore,
    totalPointsScored,
    topCategory: topCategory.slice(0, 80),
    updatedAt: now,
  };
}

function buildStatsSignature(stats: PlayerPublicStats): string {
  return [
    stats.totalMatches,
    stats.completedMatches,
    stats.wins,
    stats.winRate,
    stats.onlineMatches,
    stats.localMatches,
    stats.totalQuestionsPlayed,
    stats.highestScore,
    stats.averageScore,
    stats.totalPointsScored,
    stats.topCategory || '',
  ].join('|');
}

function readCachedStatsSignature(uid: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(`${STATS_SYNC_CACHE_PREFIX}${uid}`);
  } catch {
    return null;
  }
}

function writeCachedStatsSignature(uid: string, sig: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(`${STATS_SYNC_CACHE_PREFIX}${uid}`, sig);
  } catch {
    // ignore storage quota errors
  }
}

export async function syncMyProfileStats(
  user: User,
  matches: UserGameMatch[],
  options?: {
    force?: boolean;
    resolveCategoryName?: (token: string) => string;
  }
): Promise<PlayerPublicStats> {
  const stats = computePlayerPublicStats(matches, {
    displayName: user.displayName,
    resolveCategoryName: options?.resolveCategoryName,
  });

  if (!user?.uid || isFirestoreQuotaPaused()) {
    return stats;
  }

  const sig = buildStatsSignature(stats);
  if (!options?.force && readCachedStatsSignature(user.uid) === sig) {
    trackFirestoreOp('presence', 'dedup_skip', 1, 'syncMyProfileStats');
    return stats;
  }

  const mode = await ensureSocialStoreMode(user.uid);
  const now = Date.now();
  const docRef =
    mode === 'fallback'
      ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${user.uid}`)
      : doc(db, PLAYER_PROFILES_COLLECTION, user.uid);

  const updateStatsDoc = async (targetRef: ReturnType<typeof doc>) => {
    trackFirestoreOp('presence', 'write', 1, 'syncMyProfileStats');
    await updateDoc(targetRef, {
      stats,
      updatedAt: now,
    });
  };

  try {
    await updateStatsDoc(docRef);
    writeCachedStatsSignature(user.uid, sig);
    return stats;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
      return stats;
    }

    if (mode === 'native' && isPermissionDeniedError(err)) {
      enableFallbackSocialStore();
      const fbRef = doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${user.uid}`);
      await syncPublicPlayerProfile(user).catch(() => {});
      await updateStatsDoc(fbRef).catch(() => {});
      writeCachedStatsSignature(user.uid, sig);
      return stats;
    }

    // If doc doesn't exist yet, create base profile then patch stats
    try {
      await syncPublicPlayerProfile(user);
      const retryMode = await ensureSocialStoreMode(user.uid);
      const retryRef =
        retryMode === 'fallback'
          ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${user.uid}`)
          : doc(db, PLAYER_PROFILES_COLLECTION, user.uid);
      await updateStatsDoc(retryRef);
      writeCachedStatsSignature(user.uid, sig);
    } catch (retryErr) {
      if (isFirestoreQuotaExceededError(retryErr)) {
        triggerFirestoreQuotaCooldown('presence', retryErr);
      } else {
        console.warn('Could not sync public profile stats:', retryErr);
      }
    }
    return stats;
  }
}

export async function fetchPlayerProfileByUid(
  uid: string,
  viewerUid?: string
): Promise<PlayerProfile | null> {
  const cleanUid = (uid || '').trim();
  if (!cleanUid) return null;
  if (isFirestoreQuotaPaused()) {
    throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
  }

  const mode = await ensureSocialStoreMode(viewerUid || cleanUid);

  const readFrom = async (targetMode: 'native' | 'fallback'): Promise<PlayerProfile | null> => {
    const ref =
      targetMode === 'fallback'
        ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${cleanUid}`)
        : doc(db, PLAYER_PROFILES_COLLECTION, cleanUid);
    trackFirestoreOp('presence', 'read', 1, `fetchPlayerProfile_${targetMode}`);
    const snap = await getDoc(ref);
    if (!snap.exists()) return null;
    const data = snap.data() as PlayerProfile & { _deleted?: boolean };
    if (data._deleted) return null;
    return {
      ...data,
      uid: data.uid || cleanUid,
    };
  };

  try {
    const profile = await readFrom(mode);
    if (profile) return profile;
    if (mode === 'native') {
      return await readFrom('fallback').catch(() => null);
    }
    return null;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
      throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
    }
    if (mode === 'native' && isPermissionDeniedError(err)) {
      enableFallbackSocialStore();
      return await readFrom('fallback').catch(() => null);
    }
    throw err;
  }
}

export function subscribeToPlayerProfile(
  uid: string,
  onUpdate: (profile: PlayerProfile | null) => void,
  viewerUid?: string
): () => void {
  const cleanUid = (uid || '').trim();
  if (!cleanUid) {
    onUpdate(null);
    return () => {};
  }
  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('presence', 'dedup_skip', 1, 'quota_paused_sub_player_profile');
    return () => {};
  }

  let disposed = false;
  let unsub: (() => void) | null = null;

  const attach = (mode: 'native' | 'fallback') => {
    unsub?.();
    if (disposed || isFirestoreQuotaPaused()) return;

    const docRef =
      mode === 'fallback'
        ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${cleanUid}`)
        : doc(db, PLAYER_PROFILES_COLLECTION, cleanUid);

    trackFirestoreOp('presence', 'listener_attach', 1, 'playerProfileSingle');
    unsub = onSnapshot(
      docRef,
      (snap) => {
        trackFirestoreOp('presence', 'listener_snapshot', snap.exists() ? 1 : 0, 'playerProfileSingle');
        if (snap.exists()) {
          const data = snap.data() as PlayerProfile & { _deleted?: boolean };
          if (!data._deleted) {
            onUpdate({ ...data, uid: data.uid || cleanUid });
            return;
          }
        }
        onUpdate(null);
      },
      (err) => {
        if (isFirestoreQuotaExceededError(err)) {
          triggerFirestoreQuotaCooldown('presence', err);
          return;
        }
        if (mode === 'native' && isPermissionDeniedError(err)) {
          enableFallbackSocialStore();
          attach('fallback');
        } else {
          console.warn('Error subscribing to player profile:', err);
        }
      }
    );
  };

  const unsubQuota = subscribeFirestoreQuotaState((state) => {
    if (state.paused) {
      unsub?.();
      unsub = null;
    }
  });

  ensureSocialStoreMode(viewerUid || cleanUid).then((mode) => attach(mode));

  return () => {
    disposed = true;
    unsubQuota();
    unsub?.();
  };
}

export interface UpdatePlayerProfileInput {
  displayName: string;
  bio?: string;
  favoriteCategory?: string;
  avatarPreset?: string;
  photoURL?: string;
  acceptsInvites?: boolean;
}

export async function updateOwnPlayerProfile(
  user: User,
  updates: UpdatePlayerProfileInput
): Promise<PlayerProfile> {
  if (!user?.uid) {
    throw new Error('يجب تسجيل الدخول لتعديل الملف الشخصي.');
  }
  if (isFirestoreQuotaPaused()) {
    throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
  }

  const nameValidation = validatePlayerDisplayName(updates.displayName);
  if (!nameValidation.valid) {
    throw new Error(nameValidation.error || 'اسم العرض غير صالح.');
  }
  const cleanName = nameValidation.normalized;
  const cleanBio = sanitizeProfileBio(updates.bio);
  const cleanFavCategory = sanitizeFavoriteCategory(updates.favoriteCategory);
  const cleanPreset =
    updates.avatarPreset && isValidAvatarPresetId(updates.avatarPreset)
      ? updates.avatarPreset.trim()
      : '';
  const photoCheck = sanitizeAvatarPhotoUrl(updates.photoURL);
  if (!photoCheck.valid) {
    throw new Error(photoCheck.error || 'رابط الصورة غير صالح.');
  }
  const cleanPhotoURL = photoCheck.url;
  const acceptsInvites =
    typeof updates.acceptsInvites === 'boolean' ? updates.acceptsInvites : true;

  // 1. Update Firebase Auth displayName & photoURL (best effort, supports immediate UI sync)
  try {
    await updateProfile(user, {
      displayName: cleanName,
      photoURL: cleanPhotoURL || '',
    });
  } catch (authErr) {
    console.warn('Firebase Auth updateProfile warning:', authErr);
  }

  // 2. Sync private `users/{uid}` document
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${USER_PROFILE_SYNC_KEY_PREFIX}${user.uid}`);
    }
  } catch {
    // ignore storage errors
  }

  try {
    const userRef = doc(db, 'users', user.uid);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      trackFirestoreOp('auth_profile', 'write', 1, 'updateOwnUserProfile');
      await updateDoc(userRef, {
        displayName: cleanName,
        photoURL: cleanPhotoURL,
      });
    } else {
      await syncUserProfile(user, true);
    }
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('auth_profile', err);
    } else {
      console.warn('Could not update users document:', err);
    }
  }

  // 3. Ensure `playerProfiles/{uid}` exists, then update public profile fields
  const mode = await ensureSocialStoreMode(user.uid);
  const now = Date.now();
  const publicPatch = {
    displayName: cleanName,
    displayNameLower: cleanName.toLowerCase(),
    photoURL: cleanPhotoURL,
    avatarPreset: cleanPreset,
    bio: cleanBio,
    favoriteCategory: cleanFavCategory,
    acceptsInvites,
    updatedAt: now,
  };

  const writePublicPatch = async (targetMode: 'native' | 'fallback'): Promise<PlayerProfile> => {
    const ref =
      targetMode === 'fallback'
        ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${user.uid}`)
        : doc(db, PLAYER_PROFILES_COLLECTION, user.uid);

    trackFirestoreOp('presence', 'read', 1, 'updateOwnPlayerProfile_check');
    const existingSnap = await getDoc(ref).catch(() => null);
    const existingData =
      existingSnap && existingSnap.exists()
        ? (existingSnap.data() as Partial<PlayerProfile>)
        : null;

    const fullDoc: PlayerProfile = {
      uid: user.uid,
      displayName: cleanName,
      displayNameLower: cleanName.toLowerCase(),
      photoURL: cleanPhotoURL,
      avatarPreset: cleanPreset,
      bio: cleanBio,
      favoriteCategory: cleanFavCategory,
      acceptsInvites,
      presenceStatus: existingData?.presenceStatus || 'online',
      isExplicitlyOnline:
        typeof existingData?.isExplicitlyOnline === 'boolean'
          ? existingData.isExplicitlyOnline
          : true,
      currentRoomCode: existingData?.currentRoomCode ?? null,
      sessionId: existingData?.sessionId ?? null,
      lastHeartbeat:
        typeof existingData?.lastHeartbeat === 'number'
          ? existingData.lastHeartbeat
          : now,
      ...(existingData?.stats ? { stats: existingData.stats } : {}),
      ...(existingData?.rewards ? { rewards: existingData.rewards } : {}),
      updatedAt: now,
    };

    trackFirestoreOp('presence', 'write', 1, `updateOwnPlayerProfile_${targetMode}`);
    if (existingData) {
      await updateDoc(ref, publicPatch);
    } else if (targetMode === 'fallback') {
      await setDoc(
        ref,
        { ...fullDoc, socialDocType: 'playerProfile', _deleted: false },
        { merge: true }
      );
    } else {
      await setDoc(ref, fullDoc, { merge: true });
    }
    return fullDoc;
  };

  let savedProfile: PlayerProfile;
  try {
    savedProfile = await writePublicPatch(mode);
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
      throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
    }
    if (mode === 'native' && isPermissionDeniedError(err)) {
      enableFallbackSocialStore();
      savedProfile = await writePublicPatch('fallback');
    } else {
      throw err;
    }
  }

  savePlayerName(cleanName);
  setCachedAcceptsInvitesPreference(user.uid, acceptsInvites);
  updateProfileSyncCache(user.uid, cleanName, cleanPhotoURL);

  return savedProfile;
}

export async function uploadPlayerAvatarImage(
  file: File
): Promise<{ imageUrl: string; imageStoragePath: string }> {
  return uploadQuestionImageToCloudinarySigned(file, {
    scope: 'user_avatar',
    folderHint: 'avatars',
  });
}

export async function checkAvatarUploadAvailable(): Promise<boolean> {
  try {
    const res = await fetch('/api/cloudinary/health');
    if (!res.ok) return false;
    const data = (await res.json()) as { configured?: boolean };
    return Boolean(data?.configured);
  } catch {
    return false;
  }
}
