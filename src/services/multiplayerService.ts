import { collection, doc, getDoc, getDocs, limit, onSnapshot, query } from 'firebase/firestore';
import { User } from 'firebase/auth';
import { auth, db } from '../lib/firebase';
import {
  ActiveQuestionState,
  OnlineGameRoom,
  PublicRoomListing,
  RoomPlayer,
  RoomSpectator,
  RoomStatus,
  RoomTeam,
  RoomVisibility,
} from '../types/multiplayer';
import {
  FIRESTORE_QUOTA_EXCEEDED_MESSAGE,
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';
import { computeClockOffsetMs } from './walaKalimaService';
import { normalizeQuestionTimerDuration } from '../utils/timerDuration';

let latestRoomClockOffsetMs: number | null = null;
let hasMeasuredRttRoomClockOffset = false;

export function getLatestRoomClockOffsetMs(): number | null {
  return latestRoomClockOffsetMs;
}

export function recordRoomServerClockOffset(
  serverNow: number | undefined,
  t0?: number,
  t1?: number
): number | null {
  const offset = computeClockOffsetMs(serverNow, t0, t1);
  if (offset === null) return latestRoomClockOffsetMs;
  if (typeof t0 === 'number' && typeof t1 === 'number') {
    latestRoomClockOffsetMs = offset;
    hasMeasuredRttRoomClockOffset = true;
  } else if (!hasMeasuredRttRoomClockOffset) {
    latestRoomClockOffsetMs = offset;
  }
  return latestRoomClockOffsetMs;
}

export class RoomApiError extends Error {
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

const ROOMS_COLLECTION = 'gameRooms';
const ROOM_DOC_PREFIX = 'room_';
const PLAYER_STORAGE_KEY = 'nizal_mp_player_v1';
const ACTIVE_ROOM_STORAGE_KEY = 'nizal_active_online_room_v1';

export function getRoomDoc(code: string) {
  const clean = (code || '').trim().toUpperCase();
  return doc(db, ROOMS_COLLECTION, `${ROOM_DOC_PREFIX}${clean}`);
}

export interface PersistentPlayerProfile {
  id: string;
  name: string;
}

export function getOrCreatePlayerProfile(
  user?: User | null,
  defaultName?: string
): PersistentPlayerProfile {
  const effectiveUser = user || auth.currentUser;
  try {
    const saved = localStorage.getItem(PLAYER_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      if (parsed && typeof parsed.id === 'string' && parsed.id) {
        if (effectiveUser?.uid) {
          parsed.id = effectiveUser.uid;
        }
        if (
          effectiveUser?.displayName &&
          (!parsed.name || parsed.name.startsWith('لاعب'))
        ) {
          parsed.name = effectiveUser.displayName;
        }
        if (defaultName && defaultName.trim()) {
          parsed.name = defaultName.trim();
        }
        localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(parsed));
        return parsed;
      }
    }
  } catch {
    // fallback
  }

  const generatedId =
    effectiveUser?.uid ||
    `player_${Math.random().toString(36).substring(2, 9)}_${Date.now().toString(36)}`;
  const initialName =
    defaultName?.trim() ||
    effectiveUser?.displayName ||
    effectiveUser?.email?.split('@')[0] ||
    `لاعب ${Math.floor(100 + Math.random() * 900)}`;

  const profile: PersistentPlayerProfile = {
    id: generatedId,
    name: initialName,
  };

  try {
    localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore
  }

  return profile;
}

export function savePlayerName(name: string) {
  try {
    const profile = getOrCreatePlayerProfile();
    profile.name = name.trim();
    localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(profile));
  } catch {
    // ignore
  }
}

export function saveActiveOnlineRoomCode(code: string, role: 'player' | 'spectator', uid?: string | null) {
  try {
    localStorage.setItem(
      ACTIVE_ROOM_STORAGE_KEY,
      JSON.stringify({
        code: code.trim().toUpperCase(),
        role,
        uid: uid || auth.currentUser?.uid || null,
        savedAt: Date.now(),
      })
    );
  } catch {
    // ignore
  }
}

export function getActiveOnlineRoomSession(): {
  code: string;
  role: 'player' | 'spectator';
  uid: string | null;
  savedAt: number;
} | null {
  try {
    const raw = localStorage.getItem(ACTIVE_ROOM_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.code !== 'string' || !parsed.code.trim()) {
      return null;
    }
    return {
      code: parsed.code.trim().toUpperCase(),
      role: parsed.role === 'spectator' ? 'spectator' : 'player',
      uid: typeof parsed.uid === 'string' ? parsed.uid : null,
      savedAt: Number(parsed.savedAt || 0),
    };
  } catch {
    return null;
  }
}

export function clearActiveOnlineRoomCode() {
  try {
    localStorage.removeItem(ACTIVE_ROOM_STORAGE_KEY);
  } catch {
    // ignore
  }
}

export const DEFAULT_ONLINE_TEAMS: RoomTeam[] = [
  {
    id: 'team_1',
    name: 'المضيف',
    color: '#14543D',
    score: 0,
  },
  {
    id: 'team_2',
    name: 'الضيف',
    color: '#F07842',
    score: 0,
  },
];

async function getIdTokenOrThrow(user?: User | null): Promise<string> {
  const effectiveUser = user || auth.currentUser;
  if (!effectiveUser) {
    throw new Error('يجب تسجيل الدخول للمشاركة في اللعب عن بُعد.');
  }
  return effectiveUser.getIdToken();
}

type RoomApiActorRole = 'host' | 'guest' | 'spectator' | 'unknown';

function sanitizeRoomEndpointForLog(rawPath: string): string {
  return String(rawPath || '').split('?')[0];
}

function mapRoomApiErrorMessage(
  status: number,
  code: string,
  serverMsg: string | undefined,
  endpoint?: string
): string {
  const lowerCode = String(code || '').toLowerCase();
  const rawMsg = String(serverMsg || '').trim();
  const lowerMsg = rawMsg.toLowerCase();

  if (status === 429 || lowerCode.includes('quota-exceeded') || lowerCode.includes('resource_exhausted')) {
    return rawMsg && /[\u0600-\u06FF]/.test(rawMsg) ? rawMsg : FIRESTORE_QUOTA_EXCEEDED_MESSAGE;
  }
  if (
    status === 403 ||
    lowerCode.includes('permission_denied') ||
    lowerCode.includes('permission-denied') ||
    lowerMsg.includes('missing or insufficient permissions')
  ) {
    if (rawMsg && /[\u0600-\u06FF]/.test(rawMsg)) {
      return rawMsg;
    }
    if (endpoint === '/api/online-rooms/public') {
      return 'تعذر الوصول إلى قائمة الغرف العامة بسبب قيود الصلاحيات. يرجى تحديث الصفحة أو إعادة تسجيل الدخول.';
    }
    return 'تعذر تنفيذ الإجراء بسبب قيود الصلاحيات. يرجى التأكد من أنك عضو في الغرفة أو إعادة تسجيل الدخول.';
  }
  if (status === 404) {
    return rawMsg && /[\u0600-\u06FF]/.test(rawMsg)
      ? rawMsg
      : 'الغرفة غير موجودة أو انتهت صلاحيتها. تحقق من رمز الغرفة ثم حاول مجدداً.';
  }
  if (status === 0 || lowerCode === 'network/offline' || lowerCode.includes('unavailable')) {
    return 'تعذر الاتصال بالخادم. يرجى التحقق من اتصال الإنترنت ثم المحاولة مجدداً.';
  }
  if (status >= 500) {
    return rawMsg && /[\u0600-\u06FF]/.test(rawMsg)
      ? rawMsg
      : 'واجه الخادم خطأً مؤقتاً أثناء معالجة الطلب. يرجى المحاولة مرة أخرى.';
  }
  if (rawMsg && /[\u0600-\u06FF]/.test(rawMsg)) {
    return rawMsg;
  }
  return `تعذر إتمام الطلب حالياً (رمز الحالة ${status}). يرجى المحاولة مرة أخرى.`;
}

async function callRoomApi<T>(
  path: string,
  body: Record<string, unknown> = {},
  user?: User | null,
  meta?: { actorRole?: RoomApiActorRole; bypassQuotaCooldown?: boolean; method?: 'GET' | 'POST' }
): Promise<T> {
  const endpoint = sanitizeRoomEndpointForLog(path);
  const actorRole: RoomApiActorRole = meta?.actorRole || 'unknown';
  const method = meta?.method || 'POST';

  if (!meta?.bypassQuotaCooldown && isFirestoreQuotaPaused('online')) {
    trackFirestoreOp('online_api', 'dedup_skip', 1, `quota_paused:${path}`);
    console.warn('[NIZAL RoomApi Trace]', {
      endpoint,
      actorRole,
      status: 429,
      code: 'firestore/quota-exceeded',
      reason: 'client_quota_cooldown',
    });
    throw new RoomApiError(
      429,
      'firestore/quota-exceeded',
      FIRESTORE_QUOTA_EXCEEDED_MESSAGE
    );
  }

  const effectiveUser = user || auth.currentUser;
  const doFetchWithToken = async (token: string): Promise<Response> => {
    try {
      const headers: Record<string, string> = {
        'X-Firebase-Auth': `Bearer ${token}`,
      };
      if (method === 'POST') {
        headers['Content-Type'] = 'application/json';
      }
      if (meta?.bypassQuotaCooldown) {
        headers['X-Nizal-Retry'] = '1';
      }
      return await fetch(path, {
        method,
        headers,
        ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      console.warn('[NIZAL RoomApi Trace]', {
        endpoint,
        actorRole,
        status: 0,
        code: 'network/offline',
        reason: 'fetch_network_failure',
      });
      throw new RoomApiError(
        0,
        'network/offline',
        'تعذر الاتصال بالخادم. يرجى التحقق من اتصال الإنترنت ثم المحاولة مجدداً.'
      );
    }
  };

  let idToken = await getIdTokenOrThrow(effectiveUser);
  trackFirestoreOp('online_api', 'api_call', 1, path);

  let reqStartedAt = Date.now();
  let res = await doFetchWithToken(idToken);
  if (res.status === 401 && effectiveUser) {
    try {
      idToken = await effectiveUser.getIdToken(true);
      reqStartedAt = Date.now();
      res = await doFetchWithToken(idToken);
    } catch {
      // Keep original response if forced refresh fails
    }
  }
  const reqFinishedAt = Date.now();

  const payload = (await res.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    retryAfterMs?: number;
    serverNow?: number;
    room?: OnlineGameRoom;
  } & Record<string, unknown>;

  recordRoomServerClockOffset(payload?.serverNow, reqStartedAt, reqFinishedAt);

  if (!res.ok) {
    const resolvedCode = payload?.code || `HTTP_${res.status}`;
    const lowerResolvedCode = String(resolvedCode).toLowerCase();
    const isAppRateLimit =
      lowerResolvedCode.includes('rate-limit') ||
      lowerResolvedCode.includes('too-many-requests');
    const isQuota =
      !isAppRateLimit &&
      (res.status === 429 ||
        isFirestoreQuotaExceededError(payload?.code) ||
        isFirestoreQuotaExceededError(payload?.error));
    if (isQuota) {
      triggerFirestoreQuotaCooldown('online_api', payload?.error, payload?.retryAfterMs);
      console.warn('[NIZAL RoomApi Trace]', {
        endpoint,
        actorRole,
        status: 429,
        code: 'firestore/quota-exceeded',
        reason: 'server_or_firestore_quota',
      });
      throw new RoomApiError(
        429,
        'firestore/quota-exceeded',
        mapRoomApiErrorMessage(429, 'firestore/quota-exceeded', payload?.error),
        payload?.retryAfterMs
      );
    }
    const friendlyMessage = isAppRateLimit
      ? (payload?.error || 'الرجاء التمهل قليلاً قبل المحاولة مجدداً.')
      : mapRoomApiErrorMessage(res.status, resolvedCode, payload?.error, endpoint);
    console.warn('[NIZAL RoomApi Trace]', {
      endpoint,
      actorRole,
      status: res.status,
      code: resolvedCode,
      reason:
        isAppRateLimit
          ? 'rate_limited'
          : res.status === 403
          ? 'permission_denied'
          : res.status === 404
          ? 'room_not_found'
          : res.status === 409
          ? 'room_state_conflict'
          : res.status >= 500
          ? 'server_error'
          : 'invalid_room_action',
    });
    throw new RoomApiError(res.status, resolvedCode, friendlyMessage, payload?.retryAfterMs);
  }
  return payload as unknown as T;
}

export interface CreateRoomParams {
  hostName: string;
  user?: User | null;
  teamCount?: number;
  timerDuration?: number;
  customTeams?: { name: string; color: string }[];
  visibility?: RoomVisibility;
}

export async function createOnlineRoom(params: CreateRoomParams): Promise<OnlineGameRoom> {
  getOrCreatePlayerProfile(params.user, params.hostName);
  const visibility: RoomVisibility = params.visibility === 'public' ? 'public' : 'private';
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    '/api/online-rooms',
    {
      hostName: params.hostName,
      timerDuration: normalizeQuestionTimerDuration(params.timerDuration, 60),
      customTeams: params.customTeams,
      visibility,
    },
    params.user
  );
  saveActiveOnlineRoomCode(res.room.code, 'player', params.user?.uid);
  return res.room;
}

const PUBLIC_ROOMS_COLLECTION = 'publicRooms';
const PUBLIC_ROOM_CLIENT_MAX_AGE_MS = 2 * 60 * 60 * 1000;

function sanitizeClientPublicRoomListing(
  raw: Record<string, unknown>,
  docId: string
): PublicRoomListing | null {
  const code = String(raw.code || docId || '').trim().toUpperCase();
  if (!code || code.length < 4 || code.length > 16) return null;
  if (raw.visibility !== 'public') return null;
  const status = String(raw.status || '') as RoomStatus;
  if (status === 'finished' || status === 'completed') return null;

  const updatedAt = Number(raw.updatedAt || raw.createdAt || 0);
  if (!Number.isFinite(updatedAt) || Date.now() - updatedAt > PUBLIC_ROOM_CLIENT_MAX_AGE_MS) {
    return null;
  }

  const playersCount = Math.max(1, Math.min(2, Math.round(Number(raw.playersCount || 1))));
  const maxPlayers = 2;
  const isPlaying = status === 'playing' || status === 'in_game';
  const hasOpenPlayerSlot =
    Boolean(raw.hasOpenPlayerSlot) && playersCount < maxPlayers && !isPlaying;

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

export async function fetchPublicOnlineRooms(
  user?: User | null,
  options?: { bypassQuotaCooldown?: boolean }
): Promise<PublicRoomListing[]> {
  try {
    const res = await callRoomApi<{ rooms?: PublicRoomListing[] }>(
      '/api/online-rooms/public',
      {},
      user,
      {
        method: 'GET',
        actorRole: 'unknown',
        bypassQuotaCooldown: Boolean(options?.bypassQuotaCooldown),
      }
    );
    return Array.isArray(res.rooms) ? res.rooms : [];
  } catch (apiErr) {
    if (
      apiErr instanceof RoomApiError &&
      (apiErr.status === 401 || apiErr.status === 403 || apiErr.status === 429)
    ) {
      throw apiErr;
    }

    const effectiveUser = user || auth.currentUser;
    if (
      !effectiveUser ||
      (!options?.bypassQuotaCooldown && isFirestoreQuotaPaused('online'))
    ) {
      throw apiErr;
    }

    const queryClientPublicRooms = async (): Promise<PublicRoomListing[]> => {
      trackFirestoreOp('online_public_rooms', 'read', 1, 'publicRooms_client_fallback');
      const snap = await getDocs(
        query(collection(db, PUBLIC_ROOMS_COLLECTION), limit(50))
      );
      return snap.docs
        .map((d) =>
          sanitizeClientPublicRoomListing((d.data() || {}) as Record<string, unknown>, d.id)
        )
        .filter((item): item is PublicRoomListing => item !== null)
        .sort((a, b) => {
          if (a.hasOpenPlayerSlot !== b.hasOpenPlayerSlot) {
            return a.hasOpenPlayerSlot ? -1 : 1;
          }
          return b.createdAt - a.createdAt;
        })
        .slice(0, 30);
    };

    // Fallback to direct authenticated Firestore query on publicRooms (allow list: if isSignedIn())
    try {
      return await queryClientPublicRooms();
    } catch (fsErr) {
      if (isFirestoreQuotaExceededError(fsErr)) {
        triggerFirestoreQuotaCooldown('online_public_rooms', fsErr);
        throw new RoomApiError(
          429,
          'firestore/quota-exceeded',
          FIRESTORE_QUOTA_EXCEEDED_MESSAGE
        );
      }

      const fsCode = String((fsErr as { code?: unknown })?.code || '').toLowerCase();
      const fsMsg = String((fsErr as { message?: unknown })?.message || '').toLowerCase();
      const isFsPermissionError =
        fsCode.includes('permission-denied') ||
        fsCode.includes('permission_denied') ||
        fsMsg.includes('missing or insufficient permissions');

      if (isFsPermissionError) {
        try {
          await effectiveUser.getIdToken(true);
          return await queryClientPublicRooms();
        } catch (retryErr) {
          if (isFirestoreQuotaExceededError(retryErr)) {
            triggerFirestoreQuotaCooldown('online_public_rooms', retryErr);
            throw new RoomApiError(
              429,
              'firestore/quota-exceeded',
              FIRESTORE_QUOTA_EXCEEDED_MESSAGE
            );
          }
          console.warn('[NIZAL PublicRooms Fallback Error]', {
            apiStatus: apiErr instanceof RoomApiError ? apiErr.status : undefined,
            fsCode: (retryErr as { code?: unknown })?.code,
            fsMessage: (retryErr as { message?: unknown })?.message,
          });
          throw apiErr;
        }
      }

      console.warn('[NIZAL PublicRooms Fallback Error]', {
        apiStatus: apiErr instanceof RoomApiError ? apiErr.status : undefined,
        fsCode: (fsErr as { code?: unknown })?.code,
        fsMessage: (fsErr as { message?: unknown })?.message,
      });
      throw apiErr;
    }
  }
}

function isClientPermissionDeniedError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = String((err as { message?: unknown })?.message || '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    code.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions')
  );
}

export async function fetchOnlineRoom(
  code: string,
  options?: { bypassQuotaCooldown?: boolean }
): Promise<OnlineGameRoom | null> {
  if (!options?.bypassQuotaCooldown && isFirestoreQuotaPaused('online')) {
    trackFirestoreOp('online_room_fetch', 'dedup_skip', 1, 'quota_paused');
    throw new RoomApiError(
      429,
      'firestore/quota-exceeded',
      FIRESTORE_QUOTA_EXCEEDED_MESSAGE
    );
  }

  const cleanCode = code.trim().toUpperCase();
  try {
    trackFirestoreOp('online_room_fetch', 'read', 1, `room_${cleanCode}`);
    const snap = await getDoc(getRoomDoc(cleanCode));
    if (!snap.exists()) {
      return null;
    }
    return snap.data() as OnlineGameRoom;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('online_room_fetch', err);
      throw err;
    }
    if (isClientPermissionDeniedError(err) && auth.currentUser) {
      try {
        await auth.currentUser.getIdToken(true);
        const retrySnap = await getDoc(getRoomDoc(cleanCode));
        if (!retrySnap.exists()) {
          return null;
        }
        return retrySnap.data() as OnlineGameRoom;
      } catch (retryErr) {
        if (isFirestoreQuotaExceededError(retryErr)) {
          triggerFirestoreQuotaCooldown('online_room_fetch', retryErr);
        }
        throw retryErr;
      }
    }
    throw err;
  }
}

export function subscribeToOnlineRoom(
  code: string,
  onUpdate: (room: OnlineGameRoom | null) => void,
  onError?: (err: Error) => void
): () => void {
  const cleanCode = code.trim().toUpperCase();
  const roomRef = getRoomDoc(cleanCode);
  let activeUnsub: (() => void) | null = null;
  let disposed = false;
  let refreshedOnce = false;

  const attach = () => {
    if (disposed) return;
    trackFirestoreOp('online_room_stream', 'listener_attach', 1, cleanCode);
    activeUnsub = onSnapshot(
      roomRef,
      (snap) => {
        trackFirestoreOp('online_room_stream', 'listener_snapshot', 1, cleanCode);
        if (!snap.exists()) {
          onUpdate(null);
        } else {
          onUpdate(snap.data() as OnlineGameRoom);
        }
      },
      (err) => {
        if (isFirestoreQuotaExceededError(err)) {
          console.error('Room realtime subscription error:', err);
          triggerFirestoreQuotaCooldown('online_room_stream', err);
          if (onError) onError(err);
          return;
        }
        if (isClientPermissionDeniedError(err) && !refreshedOnce && auth.currentUser) {
          refreshedOnce = true;
          auth.currentUser
            .getIdToken(true)
            .then(() => {
              if (disposed) return;
              if (activeUnsub) {
                activeUnsub();
                activeUnsub = null;
              }
              attach();
            })
            .catch(() => {
              if (!disposed && onError) onError(err);
            });
          return;
        }
        console.error('Room realtime subscription error:', err);
        if (onError) onError(err);
      }
    );
  };

  attach();
  return () => {
    disposed = true;
    if (activeUnsub) {
      activeUnsub();
      activeUnsub = null;
    }
  };
}

export async function joinOnlineRoom(params: {
  code: string;
  playerName: string;
  user?: User | null;
  source?: 'manual' | 'public_browser' | 'invite';
}): Promise<{ room: OnlineGameRoom; player: RoomPlayer }> {
  const cleanCode = params.code.trim().toUpperCase();
  const profile = getOrCreatePlayerProfile(params.user, params.playerName);
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/join`,
    {
      playerName: params.playerName,
      role: 'player',
      ...(params.source ? { source: params.source } : {}),
    },
    params.user
  );
  saveActiveOnlineRoomCode(res.room.code, 'player', params.user?.uid);
  const player =
    res.room.players?.[profile.id] ||
    res.room.players?.[params.user?.uid || ''] ||
    Object.values(res.room.players || {}).find((p) => p.userId === (params.user?.uid || profile.id)) || {
      id: profile.id,
      name: params.playerName,
      teamId: 'team_2',
      isHost: false,
      joinedAt: Date.now(),
      lastSeen: Date.now(),
      connectionStatus: 'online' as const,
      userId: params.user?.uid || null,
    };
  return { room: res.room, player };
}

export async function joinOnlineRoomAsSpectator(params: {
  code: string;
  spectatorName: string;
  user?: User | null;
  source?: 'manual' | 'public_browser' | 'invite';
}): Promise<{ room: OnlineGameRoom; spectator: RoomSpectator }> {
  const cleanCode = params.code.trim().toUpperCase();
  const profile = getOrCreatePlayerProfile(params.user, params.spectatorName);
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/join`,
    {
      playerName: params.spectatorName,
      role: 'spectator',
      ...(params.source ? { source: params.source } : {}),
    },
    params.user
  );
  saveActiveOnlineRoomCode(res.room.code, 'spectator', params.user?.uid);
  const spectator =
    res.room.spectators?.[profile.id] ||
    res.room.spectators?.[params.user?.uid || ''] || {
      id: profile.id,
      name: params.spectatorName,
      userId: params.user?.uid || null,
      joinedAt: Date.now(),
      lastSeen: Date.now(),
      connectionStatus: 'online' as const,
    };
  return { room: res.room, spectator };
}

export async function updateOnlinePlayerPresence(
  code: string,
  _playerId: string,
  status: 'online' | 'connecting' | 'offline'
): Promise<void> {
  if (isFirestoreQuotaPaused('online')) {
    trackFirestoreOp('online_presence', 'dedup_skip', 1, 'quota_paused');
    return;
  }
  const cleanCode = code.trim().toUpperCase();
  try {
    await callRoomApi(`/api/online-rooms/${encodeURIComponent(cleanCode)}/presence`, { status });
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('online_presence', err);
      return;
    }
    // silence non-quota transient heartbeat errors
  }
}

export async function leaveOnlineRoom(code: string, _playerId?: string): Promise<void> {
  const cleanCode = code.trim().toUpperCase();
  clearActiveOnlineRoomCode();
  try {
    await callRoomApi(`/api/online-rooms/${encodeURIComponent(cleanCode)}/leave`, {});
  } catch (err) {
    console.error('Error leaving room:', err);
  }
}

export async function claimOnlineHost(code: string): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/claim-host`,
    {}
  );
  return res.room;
}

export async function toggleOnlineSubcategoryPick(
  code: string,
  subcategoryId: string,
  user?: User | null,
  actorRole: RoomApiActorRole = 'unknown'
): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/categories/toggle`,
    { subcategoryId },
    user,
    { actorRole }
  );
  return res.room;
}

export async function confirmOnlineCategories(
  code: string,
  confirmed: boolean,
  user?: User | null,
  actorRole: RoomApiActorRole = 'unknown'
): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/categories/confirm`,
    { confirmed },
    user,
    { actorRole }
  );
  return res.room;
}

export async function hostStartGame(code: string): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/start`,
    {}
  );
  return res.room;
}

export async function selectOnlineQuestion(params: {
  code: string;
  tileKey: string;
  questionId: string;
  subcategoryName?: string;
}): Promise<OnlineGameRoom> {
  const cleanCode = params.code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/select-question`,
    {
      tileKey: params.tileKey,
      questionId: params.questionId,
      subcategoryName: params.subcategoryName || '',
    }
  );
  return res.room;
}

export async function submitOnlineAnswer(params: {
  code: string;
  answer: string;
}): Promise<OnlineGameRoom> {
  const cleanCode = params.code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/submit-answer`,
    { answer: params.answer }
  );
  return res.room;
}

export async function timeoutOrSkipOnlineQuestion(
  code: string,
  reason?: 'timeout' | 'skip'
): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/timeout-question`,
    reason ? { reason } : {}
  );
  return res.room;
}

export async function endTop10OnlineQuestion(code: string): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/end-top10`,
    {}
  );
  return res.room;
}

export async function dismissResolvedOnlineQuestion(code: string): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/dismiss-result`,
    {}
  );
  return res.room;
}

export async function syncOnlineWalaKalimaState(
  code: string,
  activeQuestion: ActiveQuestionState | null
): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/wala-kalima-sync`,
    { activeQuestion }
  );
  return res.room;
}

export async function commitOnlineWalaKalimaResult(params: {
  code: string;
  tileKey: string;
  sessionId: string;
  earnedPoints: number;
}): Promise<OnlineGameRoom> {
  const cleanCode = params.code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/wala-kalima-commit`,
    {
      tileKey: params.tileKey,
      sessionId: params.sessionId,
      earnedPoints: params.earnedPoints,
    }
  );
  return res.room;
}

export async function hostFinishGame(code: string): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/finish`,
    {}
  );
  return res.room;
}

export async function hostRestartGame(code: string): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/restart`,
    {}
  );
  return res.room;
}

export async function sendRoomReaction(
  code: string,
  reactionId: string,
  user?: User | null,
  actorRole: RoomApiActorRole = 'unknown'
): Promise<OnlineGameRoom> {
  const cleanCode = code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/react`,
    { reactionId },
    user,
    { actorRole }
  );
  return res.room;
}

export async function selectOnlineTeamLifelines(params: {
  code: string;
  lifelineIds: string[];
}): Promise<OnlineGameRoom> {
  const cleanCode = params.code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/select-lifelines`,
    { lifelineIds: params.lifelineIds }
  );
  return res.room;
}

export async function useOnlineLifeline(params: {
  code: string;
  lifelineId: string;
}): Promise<OnlineGameRoom> {
  const cleanCode = params.code.trim().toUpperCase();
  const res = await callRoomApi<{ room: OnlineGameRoom }>(
    `/api/online-rooms/${encodeURIComponent(cleanCode)}/use-lifeline`,
    { lifelineId: params.lifelineId }
  );
  return res.room;
}
