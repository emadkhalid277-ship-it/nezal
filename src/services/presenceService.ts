import { User } from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  setDoc,
  updateDoc,
  collection,
  query,
  where,
  documentId,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import firebaseConfig from '../../firebase-applet-config.json';
import { PlayerProfile, PresenceStatus } from '../types/social';
import {
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  subscribeFirestoreQuotaState,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';

export const PLAYER_PROFILES_COLLECTION = 'playerProfiles';
export const SOCIAL_FALLBACK_COLLECTION = 'gameSessions';

// Fallback crash timeout ONLY when a browser crashes without firing pagehide/signOut
export const PRESENCE_CRASH_STALE_MS = 240_000;
export const PRESENCE_HEARTBEAT_INTERVAL_MS = 150_000;
const EXPLICIT_PRESENCE_DEDUP_MS = 45_000;
const PROFILE_SYNC_DEDUP_MS = 6 * 60 * 60 * 1000;
const SOCIAL_STORE_MODE_KEY = 'nizal_social_store_mode_v1';
const SOCIAL_STORE_MODE_TTL_MS = 12 * 60 * 60 * 1000;
const ACCEPTS_INVITES_KEY_PREFIX = 'nizal_accepts_invites_v1_';
const PUB_PROFILE_SYNC_KEY_PREFIX = 'nizal_pub_profile_sync_v1_';

const TAB_SESSION_ID = `sess_${Date.now().toString(36)}_${Math.random()
  .toString(36)
  .slice(2, 8)}`;

let cachedIdToken: string | null = null;
const cachedAcceptsInvitesByUid = new Map<string, boolean>();
const lastProfileSyncByUid = new Map<string, number>();
let activePresenceState: {
  uid: string;
  status: Exclude<PresenceStatus, 'offline'>;
  roomCode: string | null;
} | null = null;

let lastExplicitPresenceWrite: {
  key: string;
  sentAt: number;
} | null = null;
const lastOfflineBeaconAtByUid = new Map<string, number>();
const OFFLINE_BEACON_DEDUP_MS = 2_500;

function readPersistedSocialStoreMode(): 'unknown' | 'native' | 'fallback' {
  try {
    if (typeof localStorage === 'undefined') return 'unknown';
    const raw = localStorage.getItem(SOCIAL_STORE_MODE_KEY);
    if (!raw) return 'unknown';
    const parsed = JSON.parse(raw) as { mode?: string; expiresAt?: number };
    if (
      (parsed?.mode === 'native' || parsed?.mode === 'fallback') &&
      typeof parsed.expiresAt === 'number' &&
      parsed.expiresAt > Date.now()
    ) {
      return parsed.mode;
    }
  } catch {
    // ignore storage errors
  }
  return 'unknown';
}

function writePersistedSocialStoreMode(mode: 'native' | 'fallback'): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      SOCIAL_STORE_MODE_KEY,
      JSON.stringify({ mode, expiresAt: Date.now() + SOCIAL_STORE_MODE_TTL_MS })
    );
  } catch {
    // ignore storage errors
  }
}

// Mode detection: prefers native hardened collections when rules are deployed,
// seamlessly falls back to gameSessions (soc_* docs) if console rules haven't been updated yet.
let socialStoreMode: 'unknown' | 'native' | 'fallback' = readPersistedSocialStoreMode();
let storeProbePromise: Promise<'native' | 'fallback'> | null = null;

export function isPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const code = (err as { code?: string }).code || '';
  const msg = (err as { message?: string }).message || '';
  return (
    code === 'permission-denied' ||
    code.endsWith('permission-denied') ||
    msg.toLowerCase().includes('permission_denied') ||
    msg.toLowerCase().includes('insufficient permissions')
  );
}

export function isUsingFallbackSocialStore(): boolean {
  return socialStoreMode === 'fallback';
}

export function getCurrentSocialStoreMode(): 'unknown' | 'native' | 'fallback' {
  return socialStoreMode;
}

export function enableFallbackSocialStore(): void {
  socialStoreMode = 'fallback';
  writePersistedSocialStoreMode('fallback');
}

export function resetSocialStoreModeForTest(): void {
  socialStoreMode = 'unknown';
  storeProbePromise = null;
  lastExplicitPresenceWrite = null;
  activePresenceState = null;
  cachedIdToken = null;
  cachedAcceptsInvitesByUid.clear();
  lastProfileSyncByUid.clear();
  lastOfflineBeaconAtByUid.clear();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(SOCIAL_STORE_MODE_KEY);
    }
  } catch {
    // ignore
  }
}

export function setCachedAcceptsInvitesPreference(uid: string, acceptsInvites: boolean): void {
  if (uid) {
    cachedAcceptsInvitesByUid.set(uid, acceptsInvites);
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(
          `${ACCEPTS_INVITES_KEY_PREFIX}${uid}`,
          JSON.stringify({ value: acceptsInvites, expiresAt: Date.now() + PROFILE_SYNC_DEDUP_MS })
        );
      }
    } catch {
      // ignore
    }
  }
}

export function logSocialTrace(
  action: string,
  details: {
    storeMode?: string;
    status?: number | string;
    code?: string;
    reason?: string;
    inviteType?: string;
    hasRoomCode?: boolean;
  }
): void {
  console.warn('[NIZAL Social Trace]', {
    action,
    storeMode: details.storeMode || socialStoreMode,
    ...(details.status !== undefined ? { status: details.status } : {}),
    ...(details.code ? { code: details.code } : {}),
    ...(details.reason ? { reason: details.reason } : {}),
    ...(details.inviteType ? { inviteType: details.inviteType } : {}),
    ...(details.hasRoomCode !== undefined ? { hasRoomCode: details.hasRoomCode } : {}),
  });
}

export async function ensureSocialStoreMode(
  probeUid?: string
): Promise<'native' | 'fallback'> {
  if (socialStoreMode !== 'unknown') return socialStoreMode;
  const persisted = readPersistedSocialStoreMode();
  if (persisted !== 'unknown') {
    socialStoreMode = persisted;
    return persisted;
  }
  if (!probeUid) return 'native';
  if (isFirestoreQuotaPaused()) return 'native';
  if (storeProbePromise) return storeProbePromise;

  storeProbePromise = (async () => {
    try {
      trackFirestoreOp('presence', 'read', 1, 'ensureSocialStoreMode');
      await getDoc(doc(db, PLAYER_PROFILES_COLLECTION, probeUid));
      socialStoreMode = 'native';
      writePersistedSocialStoreMode('native');
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        triggerFirestoreQuotaCooldown('presence', err);
        return 'native';
      }
      if (isPermissionDeniedError(err)) {
        socialStoreMode = 'fallback';
        writePersistedSocialStoreMode('fallback');
      } else {
        socialStoreMode = 'native';
        writePersistedSocialStoreMode('native');
      }
    } finally {
      storeProbePromise = null;
    }
    return socialStoreMode;
  })();

  return storeProbePromise;
}

export function getProfileDocRef(uid: string) {
  return socialStoreMode === 'fallback'
    ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${uid}`)
    : doc(db, PLAYER_PROFILES_COLLECTION, uid);
}

export function getPresenceSessionId(): string {
  return TAB_SESSION_ID;
}

export async function refreshCachedAuthToken(user: User | null): Promise<void> {
  if (!user) {
    cachedIdToken = null;
    return;
  }
  try {
    cachedIdToken = await user.getIdToken();
  } catch {
    // ignore token fetch failure
  }
}

export function resolveEffectivePresence(
  profile?: Partial<PlayerProfile> | null
): PresenceStatus {
  if (!profile) return 'offline';
  if (!profile.isExplicitlyOnline || profile.presenceStatus === 'offline') {
    return 'offline';
  }
  if (
    typeof profile.lastHeartbeat === 'number' &&
    profile.lastHeartbeat > 0 &&
    Date.now() - profile.lastHeartbeat > PRESENCE_CRASH_STALE_MS
  ) {
    return 'offline';
  }
  return profile.presenceStatus || 'online';
}

export function formatPresenceLabel(status: PresenceStatus): string {
  switch (status) {
    case 'online':
      return 'متصل الآن';
    case 'in_lobby':
      return 'داخل غرفة انتظار';
    case 'in_match':
      return 'داخل مباراة';
    case 'offline':
    default:
      return 'غير متصل';
  }
}

function readPersistentPubProfileSync(uid: string): { sig: string; syncedAt: number } | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${PUB_PROFILE_SYNC_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { sig?: string; syncedAt?: number };
    if (parsed && typeof parsed.syncedAt === 'number') {
      return { sig: String(parsed.sig || ''), syncedAt: parsed.syncedAt };
    }
  } catch {
    // ignore
  }
  return null;
}

function writePersistentPubProfileSync(uid: string, sig: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      `${PUB_PROFILE_SYNC_KEY_PREFIX}${uid}`,
      JSON.stringify({ sig, syncedAt: Date.now() })
    );
  } catch {
    // ignore
  }
}

export function updateProfileSyncCache(
  uid: string,
  displayName: string,
  photoURL = ''
): void {
  if (!uid) return;
  const sig = `${displayName.trim()}|${photoURL.trim()}`;
  lastProfileSyncByUid.set(uid, Date.now());
  writePersistentPubProfileSync(uid, sig);
}

function readCachedAcceptsInvites(uid: string): boolean | null {
  if (cachedAcceptsInvitesByUid.has(uid)) {
    return cachedAcceptsInvitesByUid.get(uid)!;
  }
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${ACCEPTS_INVITES_KEY_PREFIX}${uid}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { value?: boolean; expiresAt?: number };
    if (
      typeof parsed?.value === 'boolean' &&
      typeof parsed?.expiresAt === 'number' &&
      parsed.expiresAt > Date.now()
    ) {
      cachedAcceptsInvitesByUid.set(uid, parsed.value);
      return parsed.value;
    }
  } catch {
    // ignore
  }
  return null;
}

export async function syncPublicPlayerProfile(
  user: User,
  overrides?: {
    displayName?: string;
    presenceStatus?: PresenceStatus;
    isExplicitlyOnline?: boolean;
    currentRoomCode?: string | null;
    hideFromLeaderboard?: boolean;
  }
): Promise<void> {
  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('presence', 'dedup_skip', 1, 'quota_paused_sync_profile');
    return;
  }
  const now = Date.now();
  const hasExplicitOverrides = Boolean(
    overrides &&
      (overrides.presenceStatus !== undefined ||
        overrides.isExplicitlyOnline !== undefined ||
        overrides.currentRoomCode !== undefined)
  );
  const resolvedName = (
    overrides?.displayName ||
    user.displayName ||
    user.email?.split('@')[0] ||
    'لاعب نِزال'
  ).trim();
  const profileSig = `${resolvedName}|${user.photoURL || ''}${
    overrides?.hideFromLeaderboard === true ? '|h' : ''
  }`;

  if (!hasExplicitOverrides) {
    const prevSyncAt = lastProfileSyncByUid.get(user.uid) || 0;
    const persistedSync = readPersistentPubProfileSync(user.uid);
    const sigMatches = persistedSync && persistedSync.sig === profileSig;
    const forceAdminHideWrite =
      overrides?.hideFromLeaderboard === true && !sigMatches;
    if (
      !forceAdminHideWrite &&
      (now - prevSyncAt < PROFILE_SYNC_DEDUP_MS ||
        (sigMatches && now - persistedSync.syncedAt < PROFILE_SYNC_DEDUP_MS))
    ) {
      trackFirestoreOp('presence', 'dedup_skip', 1, 'recent_sync_profile');
      return;
    }
  }

  const nextStatusPreview: PresenceStatus = overrides?.presenceStatus || 'online';
  const nextExplicitPreview =
    typeof overrides?.isExplicitlyOnline === 'boolean'
      ? overrides.isExplicitlyOnline
      : nextStatusPreview !== 'offline';
  const resolvedRoomPreview =
    overrides?.currentRoomCode !== undefined ? overrides.currentRoomCode : null;
  const optimisticExplicitKey = `${user.uid}|${nextStatusPreview}|${
    nextExplicitPreview ? resolvedRoomPreview || '' : ''
  }`;
  const prevExplicit = lastExplicitPresenceWrite;
  lastExplicitPresenceWrite = { key: optimisticExplicitKey, sentAt: now };

  const mode = await ensureSocialStoreMode(user.uid);

  if (!cachedIdToken) {
    await refreshCachedAuthToken(user);
  }

  const readRef =
    mode === 'fallback'
      ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${user.uid}`)
      : doc(db, PLAYER_PROFILES_COLLECTION, user.uid);

  const cachedAccepts = readCachedAcceptsInvites(user.uid);
  let acceptsInvites = cachedAccepts ?? true;
  if (cachedAccepts === null) {
    try {
      trackFirestoreOp('presence', 'read', 1, 'syncPublicPlayerProfile');
      const snap = await getDoc(readRef);
      if (snap.exists()) {
        const existing = snap.data() as PlayerProfile;
        if (typeof existing.acceptsInvites === 'boolean') {
          acceptsInvites = existing.acceptsInvites;
        }
      }
      setCachedAcceptsInvitesPreference(user.uid, acceptsInvites);
    } catch (err) {
      if (isFirestoreQuotaExceededError(err)) {
        if (lastExplicitPresenceWrite?.key === optimisticExplicitKey && lastExplicitPresenceWrite.sentAt === now) {
          lastExplicitPresenceWrite = prevExplicit;
        }
        triggerFirestoreQuotaCooldown('presence', err);
        return;
      }
      // proceed with default
    }
  }

  if (!hasExplicitOverrides) {
    writePersistentPubProfileSync(user.uid, profileSig);
  }

  const nextStatus: PresenceStatus = overrides?.presenceStatus || 'online';
  const nextExplicit =
    typeof overrides?.isExplicitlyOnline === 'boolean'
      ? overrides.isExplicitlyOnline
      : nextStatus !== 'offline';
  const resolvedRoomCode =
    overrides?.currentRoomCode !== undefined ? overrides.currentRoomCode : null;

  const payload: PlayerProfile = {
    uid: user.uid,
    displayName: resolvedName,
    displayNameLower: resolvedName.toLowerCase(),
    photoURL: user.photoURL || '',
    acceptsInvites,
    presenceStatus: nextStatus,
    isExplicitlyOnline: nextExplicit,
    currentRoomCode: resolvedRoomCode,
    sessionId: TAB_SESSION_ID,
    lastHeartbeat: now,
    updatedAt: now,
    ...(typeof overrides?.hideFromLeaderboard === 'boolean'
      ? { hideFromLeaderboard: overrides.hideFromLeaderboard }
      : {}),
  };

  if (nextExplicit && nextStatus !== 'offline') {
    activePresenceState = {
      uid: user.uid,
      status: nextStatus,
      roomCode: resolvedRoomCode,
    };
  }

  const explicitKey = `${user.uid}|${nextStatus}|${nextExplicit ? resolvedRoomCode || '' : ''}`;

  if (mode === 'fallback') {
    trackFirestoreOp('presence', 'write', 1, 'syncPublicPlayerProfile_fallback');
    await setDoc(
      doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${user.uid}`),
      { ...payload, socialDocType: 'playerProfile', _deleted: false },
      { merge: true }
    );
    lastProfileSyncByUid.set(user.uid, now);
    lastExplicitPresenceWrite = { key: explicitKey, sentAt: now };
    return;
  }

  try {
    trackFirestoreOp('presence', 'write', 1, 'syncPublicPlayerProfile');
    await setDoc(doc(db, PLAYER_PROFILES_COLLECTION, user.uid), payload, {
      merge: true,
    });
    lastProfileSyncByUid.set(user.uid, now);
    lastExplicitPresenceWrite = { key: explicitKey, sentAt: now };
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
      return;
    }
    if (isPermissionDeniedError(err)) {
      enableFallbackSocialStore();
      trackFirestoreOp('presence', 'write', 1, 'syncPublicPlayerProfile_fallback');
      await setDoc(
        doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${user.uid}`),
        { ...payload, socialDocType: 'playerProfile', _deleted: false },
        { merge: true }
      );
      lastProfileSyncByUid.set(user.uid, now);
      lastExplicitPresenceWrite = { key: explicitKey, sentAt: now };
    } else {
      throw err;
    }
  }
}

export async function setExplicitPresence(
  user: User,
  status: PresenceStatus,
  currentRoomCode: string | null = null
): Promise<void> {
  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('presence', 'dedup_skip', 1, 'quota_paused_explicit');
    return;
  }

  const now = Date.now();
  const isOnline = status !== 'offline';
  const resolvedRoom = isOnline ? currentRoomCode : null;
  const dedupKey = `${user.uid}|${status}|${resolvedRoom || ''}`;
  if (
    lastExplicitPresenceWrite &&
    lastExplicitPresenceWrite.key === dedupKey &&
    now - lastExplicitPresenceWrite.sentAt < EXPLICIT_PRESENCE_DEDUP_MS
  ) {
    trackFirestoreOp('presence', 'dedup_skip', 1, `explicit:${status}`);
    return;
  }
  const previousExplicitWrite = lastExplicitPresenceWrite;
  lastExplicitPresenceWrite = { key: dedupKey, sentAt: now };

  const mode = await ensureSocialStoreMode(user.uid);
  if (isOnline) {
    activePresenceState = {
      uid: user.uid,
      status: status as Exclude<PresenceStatus, 'offline'>,
      roomCode: currentRoomCode,
    };
  } else {
    activePresenceState = null;
  }

  const ref =
    mode === 'fallback'
      ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${user.uid}`)
      : doc(db, PLAYER_PROFILES_COLLECTION, user.uid);

  try {
    trackFirestoreOp('presence', 'write', 1, `explicit:${status}`);
    await updateDoc(ref, {
      presenceStatus: status,
      isExplicitlyOnline: isOnline,
      currentRoomCode: resolvedRoom,
      sessionId: TAB_SESSION_ID,
      lastHeartbeat: now,
      updatedAt: now,
    });
    lastExplicitPresenceWrite = { key: dedupKey, sentAt: now };
  } catch (err) {
    if (lastExplicitPresenceWrite?.key === dedupKey && lastExplicitPresenceWrite.sentAt === now) {
      lastExplicitPresenceWrite = previousExplicitWrite;
    }
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
      return;
    }
    await syncPublicPlayerProfile(user, {
      presenceStatus: status,
      isExplicitlyOnline: isOnline,
      currentRoomCode: resolvedRoom,
    });
    lastExplicitPresenceWrite = { key: dedupKey, sentAt: Date.now() };
  }
}

export async function sendPresenceHeartbeat(user: User): Promise<void> {
  if (!user) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('presence', 'dedup_skip', 1, 'quota_paused_heartbeat');
    return;
  }

  const mode = await ensureSocialStoreMode(user.uid);
  await refreshCachedAuthToken(user);
  const status = activePresenceState?.status || 'online';
  const roomCode = activePresenceState?.roomCode ?? null;
  const ref =
    mode === 'fallback'
      ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${user.uid}`)
      : doc(db, PLAYER_PROFILES_COLLECTION, user.uid);
  const now = Date.now();

  try {
    trackFirestoreOp('presence', 'write', 1, 'heartbeat');
    await updateDoc(ref, {
      presenceStatus: status,
      isExplicitlyOnline: true,
      currentRoomCode: roomCode,
      sessionId: TAB_SESSION_ID,
      lastHeartbeat: now,
      updatedAt: now,
    });
    lastExplicitPresenceWrite = { key: `${user.uid}|${status}|${roomCode || ''}`, sentAt: now };
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
      return;
    }
    await syncPublicPlayerProfile(user, {
      presenceStatus: status,
      isExplicitlyOnline: true,
      currentRoomCode: roomCode,
    });
  }
}

export async function markPresenceOfflineNow(uid: string): Promise<void> {
  activePresenceState = null;
  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('presence', 'dedup_skip', 1, 'quota_paused_mark_offline');
    return;
  }
  const mode = await ensureSocialStoreMode(uid);
  const now = Date.now();
  const ref =
    mode === 'fallback'
      ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${uid}`)
      : doc(db, PLAYER_PROFILES_COLLECTION, uid);
  try {
    await updateDoc(ref, {
      presenceStatus: 'offline',
      isExplicitlyOnline: false,
      currentRoomCode: null,
      updatedAt: now,
    });
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('presence', err);
    }
    // ignore if user already signed out or doc missing
  }
}

// Synchronous keepalive REST patch so tab/window close immediately transitions user offline
export function sendOfflineKeepaliveBeacon(uid: string): void {
  if (!uid || !cachedIdToken || !firebaseConfig.projectId || isFirestoreQuotaPaused()) return;
  const now = Date.now();
  const prevSentAt = lastOfflineBeaconAtByUid.get(uid) || 0;
  if (now - prevSentAt < OFFLINE_BEACON_DEDUP_MS) {
    trackFirestoreOp('presence', 'dedup_skip', 1, 'offline_beacon_dedup');
    return;
  }
  lastOfflineBeaconAtByUid.set(uid, now);
  activePresenceState = null;

  const dbId =
    firebaseConfig.firestoreDatabaseId &&
    firebaseConfig.firestoreDatabaseId.trim() !== ''
      ? firebaseConfig.firestoreDatabaseId
      : '(default)';
  const col =
    socialStoreMode === 'fallback'
      ? SOCIAL_FALLBACK_COLLECTION
      : PLAYER_PROFILES_COLLECTION;
  const docId =
    socialStoreMode === 'fallback' ? `soc_prof_${uid}` : uid;

  const endpoint = `https://firestore.googleapis.com/v1/projects/${firebaseConfig.projectId}/databases/${encodeURIComponent(
    dbId
  )}/documents/${col}/${encodeURIComponent(
    docId
  )}?updateMask.fieldPaths=presenceStatus&updateMask.fieldPaths=isExplicitlyOnline&updateMask.fieldPaths=currentRoomCode&updateMask.fieldPaths=updatedAt`;

  const body = JSON.stringify({
    fields: {
      presenceStatus: { stringValue: 'offline' },
      isExplicitlyOnline: { booleanValue: false },
      currentRoomCode: { nullValue: null },
      updatedAt: { integerValue: String(now) },
    },
  });

  try {
    trackFirestoreOp('presence', 'write', 1, 'offline_beacon');
    void fetch(endpoint, {
      method: 'PATCH',
      keepalive: true,
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cachedIdToken}`,
      },
      body,
    });
  } catch {
    // ignore keepalive failure on unload
  }
}

// Subscribe in real-time to a list of player UIDs (chunks of 30 due to Firestore `in` limit)
export function subscribeToPlayerProfiles(
  uids: string[],
  onUpdate: (profilesMap: Record<string, PlayerProfile>) => void
): () => void {
  const uniqueUids = Array.from(new Set(uids.filter(Boolean)));
  if (uniqueUids.length === 0) {
    onUpdate({});
    return () => {};
  }
  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('presence', 'dedup_skip', 1, 'quota_paused_sub_profiles');
    return () => {};
  }

  let disposed = false;
  const profilesMap: Record<string, PlayerProfile> = {};
  let unsubscribers: (() => void)[] = [];

  const attach = (mode: 'native' | 'fallback') => {
    unsubscribers.forEach((u) => u());
    unsubscribers = [];
    if (disposed || isFirestoreQuotaPaused()) return;

    if (mode === 'fallback') {
      uniqueUids.forEach((targetUid) => {
        const docRef = doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${targetUid}`);
        trackFirestoreOp('presence', 'listener_attach', 1, 'playerProfiles_fallback_doc');
        const unsub = onSnapshot(
          docRef,
          (snap) => {
            trackFirestoreOp('presence', 'listener_snapshot', snap.exists() ? 1 : 0, 'playerProfiles_fallback');
            if (!snap.exists()) {
              delete profilesMap[targetUid];
            } else {
              const data = snap.data() as PlayerProfile & { _deleted?: boolean };
              if (data._deleted) {
                delete profilesMap[targetUid];
              } else {
                const resolvedUid = data.uid || targetUid;
                profilesMap[resolvedUid] = { ...data, uid: resolvedUid };
              }
            }
            onUpdate({ ...profilesMap });
          },
          (err) => {
            if (isFirestoreQuotaExceededError(err)) {
              triggerFirestoreQuotaCooldown('presence', err);
            } else {
              console.warn('Error subscribing to fallback friend profile:', err);
            }
          }
        );
        unsubscribers.push(unsub);
      });
      return;
    }

    for (let i = 0; i < uniqueUids.length; i += 30) {
      const chunk = uniqueUids.slice(i, i + 30);
      const q = query(
        collection(db, PLAYER_PROFILES_COLLECTION),
        where(documentId(), 'in', chunk)
      );
      trackFirestoreOp('presence', 'listener_attach', 1, `playerProfiles:${chunk.length}`);
      const unsub = onSnapshot(
        q,
        (snap) => {
          trackFirestoreOp('presence', 'listener_snapshot', Math.max(1, snap.size), 'playerProfiles');
          snap.docs.forEach((d) => {
            const data = d.data() as PlayerProfile & { _deleted?: boolean };
            if (data._deleted) return;
            const resolvedUid = data.uid || d.id.replace(/^soc_prof_/, '');
            profilesMap[resolvedUid] = { ...data, uid: resolvedUid };
          });
          onUpdate({ ...profilesMap });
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
            console.warn('Error subscribing to friend profiles:', err);
          }
        }
      );
      unsubscribers.push(unsub);
    }
  };

  const unsubQuota = subscribeFirestoreQuotaState((state) => {
    if (state.paused) {
      unsubscribers.forEach((u) => u());
      unsubscribers = [];
    }
  });

  ensureSocialStoreMode(uniqueUids[0]).then((mode) => attach(mode));

  return () => {
    disposed = true;
    unsubQuota();
    unsubscribers.forEach((u) => u());
  };
}

export function subscribeToMyPlayerProfile(
  uid: string,
  onUpdate: (profile: PlayerProfile | null) => void
): () => void {
  if (!uid) {
    onUpdate(null);
    return () => {};
  }
  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('presence', 'dedup_skip', 1, 'quota_paused_sub_my_profile');
    return () => {};
  }

  let disposed = false;
  let unsub: (() => void) | null = null;

  const attach = (mode: 'native' | 'fallback') => {
    unsub?.();
    if (disposed || isFirestoreQuotaPaused()) return;

    const docRef =
      mode === 'fallback'
        ? doc(db, SOCIAL_FALLBACK_COLLECTION, `soc_prof_${uid}`)
        : doc(db, PLAYER_PROFILES_COLLECTION, uid);

    trackFirestoreOp('presence', 'listener_attach', 1, 'myPlayerProfile');
    unsub = onSnapshot(
      docRef,
      (snap) => {
        trackFirestoreOp('presence', 'listener_snapshot', snap.exists() ? 1 : 0, 'myPlayerProfile');
        if (snap.exists()) {
          const data = snap.data() as PlayerProfile & { _deleted?: boolean };
          if (!data._deleted) {
            onUpdate({ ...data, uid: data.uid || uid });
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
          console.warn('Error subscribing to own player profile:', err);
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

  ensureSocialStoreMode(uid).then((mode) => attach(mode));

  return () => {
    disposed = true;
    unsubQuota();
    unsub?.();
  };
}
