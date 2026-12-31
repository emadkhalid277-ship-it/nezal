export type FirestoreDiagnosticSource =
  | 'online_room'
  | 'online_room_stream'
  | 'online_room_fetch'
  | 'online_presence'
  | 'online_api'
  | 'match_sync'
  | 'presence'
  | 'questions_bootstrap'
  | 'seen_questions'
  | 'social'
  | 'auth_profile';

export type FirestoreDiagnosticOpType =
  | 'read'
  | 'write'
  | 'listener_attach'
  | 'listener_snapshot'
  | 'api_call'
  | 'quota_429'
  | 'cache_hit'
  | 'dedup_skip';

export interface FirestoreDiagnosticsCounters {
  read: number;
  write: number;
  listener_attach: number;
  listener_snapshot: number;
  api_call: number;
  quota_429: number;
  cache_hit: number;
  dedup_skip: number;
}

export interface FirestoreDiagnosticsSnapshot {
  totals: FirestoreDiagnosticsCounters;
  bySource: Record<string, FirestoreDiagnosticsCounters>;
  recentEvents: Array<{
    timestamp: number;
    source: string;
    opType: FirestoreDiagnosticOpType;
    count: number;
    detail?: string;
  }>;
  quotaState: FirestoreQuotaState;
}

export interface FirestoreQuotaState {
  paused: boolean;
  cooldownUntil: number;
  lastSource: string | null;
  lastErrorMessage: string | null;
  hitCount: number;
}

export type QuotaScope = 'online' | 'auxiliary';

const ONLINE_QUOTA_SOURCES = new Set<string>([
  'online_room',
  'online_room_stream',
  'online_room_fetch',
  'online_presence',
  'online_api',
  'online_public_rooms',
]);

export function resolveQuotaScope(source: FirestoreDiagnosticSource | string): QuotaScope {
  return ONLINE_QUOTA_SOURCES.has(source) ? 'online' : 'auxiliary';
}

export const FIRESTORE_QUOTA_EXCEEDED_MESSAGE =
  'تم تجاوز حصة قاعدة البيانات (Firestore Quota Exceeded) مؤقتاً. تم إيقاف المزامنة والطلبات المتكررة تلقائياً لحماية الحصة. يرجى الانتظار قليلاً ثم المحاولة مجدداً.';

const ONLINE_QUOTA_COOLDOWN_MS = 60_000;
const AUX_QUOTA_COOLDOWN_MS = 120_000;
const MAX_RECENT_EVENTS = 60;

function createEmptyCounters(): FirestoreDiagnosticsCounters {
  return {
    read: 0,
    write: 0,
    listener_attach: 0,
    listener_snapshot: 0,
    api_call: 0,
    quota_429: 0,
    cache_hit: 0,
    dedup_skip: 0,
  };
}

function createEmptyQuotaState(): FirestoreQuotaState {
  return {
    paused: false,
    cooldownUntil: 0,
    lastSource: null,
    lastErrorMessage: null,
    hitCount: 0,
  };
}

const totals: FirestoreDiagnosticsCounters = createEmptyCounters();
const bySource = new Map<string, FirestoreDiagnosticsCounters>();
const recentEvents: FirestoreDiagnosticsSnapshot['recentEvents'] = [];

let onlineQuotaState: FirestoreQuotaState = createEmptyQuotaState();
let auxQuotaState: FirestoreQuotaState = createEmptyQuotaState();

const quotaListeners = new Set<{
  scope: QuotaScope;
  listener: (state: FirestoreQuotaState) => void;
}>();
let lastSummaryLogAt = 0;

function getRawQuotaStateForScope(scope: QuotaScope): FirestoreQuotaState {
  if (scope === 'online') {
    return { ...onlineQuotaState };
  }
  if (onlineQuotaState.paused && !auxQuotaState.paused) {
    return { ...onlineQuotaState };
  }
  if (onlineQuotaState.paused && auxQuotaState.paused) {
    return {
      paused: true,
      cooldownUntil: Math.max(onlineQuotaState.cooldownUntil, auxQuotaState.cooldownUntil),
      lastSource: onlineQuotaState.lastSource || auxQuotaState.lastSource,
      lastErrorMessage: onlineQuotaState.lastErrorMessage || auxQuotaState.lastErrorMessage,
      hitCount: onlineQuotaState.hitCount + auxQuotaState.hitCount,
    };
  }
  return { ...auxQuotaState };
}

function notifyQuotaListeners(changedScopes?: Set<QuotaScope>): void {
  const onlineSnapshot = getFirestoreQuotaState('online');
  const auxSnapshot = getFirestoreQuotaState('auxiliary');
  quotaListeners.forEach(({ scope, listener }) => {
    if (changedScopes && !changedScopes.has(scope)) return;
    try {
      listener(scope === 'online' ? onlineSnapshot : auxSnapshot);
    } catch {
      // ignore listener errors
    }
  });
}

function maybeRefreshExpiredCooldown(): void {
  const now = Date.now();
  const changed = new Set<QuotaScope>();

  if (onlineQuotaState.paused && onlineQuotaState.cooldownUntil > 0 && now >= onlineQuotaState.cooldownUntil) {
    onlineQuotaState = {
      ...onlineQuotaState,
      paused: false,
      cooldownUntil: 0,
    };
    changed.add('online');
    changed.add('auxiliary');
  }
  if (auxQuotaState.paused && auxQuotaState.cooldownUntil > 0 && now >= auxQuotaState.cooldownUntil) {
    auxQuotaState = {
      ...auxQuotaState,
      paused: false,
      cooldownUntil: 0,
    };
    changed.add('auxiliary');
  }

  if (changed.size > 0) {
    notifyQuotaListeners(changed);
  }
}

export function isFirestoreQuotaExceededError(err: unknown): boolean {
  if (!err) return false;
  if (typeof err === 'string') {
    const lower = err.toLowerCase();
    return (
      lower.includes('resource-exhausted') ||
      lower.includes('resource_exhausted') ||
      lower.includes('quota exceeded') ||
      lower.includes('firestore/quota-exceeded') ||
      lower.includes('http 429')
    );
  }
  if (typeof err === 'object') {
    const anyErr = err as {
      status?: unknown;
      code?: unknown;
      message?: unknown;
      name?: unknown;
    };
    if (anyErr.status === 429) return true;
    const code = String(anyErr.code || '').toLowerCase();
    const message = String(anyErr.message || '').toLowerCase();
    return (
      code.includes('resource-exhausted') ||
      code.includes('resource_exhausted') ||
      code.includes('quota-exceeded') ||
      message.includes('quota exceeded') ||
      message.includes('resource-exhausted') ||
      message.includes('resource_exhausted') ||
      message.includes('http 429')
    );
  }
  return false;
}

export function trackFirestoreOp(
  source: FirestoreDiagnosticSource | string,
  opType: FirestoreDiagnosticOpType,
  count = 1,
  detail?: string
): void {
  const safeCount = Math.max(0, Math.floor(count));
  if (safeCount === 0) return;

  totals[opType] += safeCount;
  let sourceCounters = bySource.get(source);
  if (!sourceCounters) {
    sourceCounters = createEmptyCounters();
    bySource.set(source, sourceCounters);
  }
  sourceCounters[opType] += safeCount;

  recentEvents.push({
    timestamp: Date.now(),
    source,
    opType,
    count: safeCount,
    ...(detail ? { detail } : {}),
  });
  if (recentEvents.length > MAX_RECENT_EVENTS) {
    recentEvents.splice(0, recentEvents.length - MAX_RECENT_EVENTS);
  }

  const now = Date.now();
  if (opType === 'quota_429' || now - lastSummaryLogAt >= 30_000) {
    lastSummaryLogAt = now;
    const logPayload = {
      source,
      opType,
      count: safeCount,
      detail,
      totals: { ...totals },
    };
    if (opType === 'quota_429') {
      console.warn('[NIZAL Firestore Diagnostics][429]', logPayload);
    } else {
      console.info('[NIZAL Firestore Diagnostics]', logPayload);
    }
  }
}

export function triggerFirestoreQuotaCooldown(
  source: FirestoreDiagnosticSource | string,
  err?: unknown,
  retryAfterMs?: number
): FirestoreQuotaState {
  const scope = resolveQuotaScope(source);
  const defaultDuration = scope === 'online' ? ONLINE_QUOTA_COOLDOWN_MS : AUX_QUOTA_COOLDOWN_MS;
  const durationMs =
    typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 3_000
      ? Math.min(retryAfterMs, 10 * 60_000)
      : defaultDuration;
  const now = Date.now();
  const rawErrMsg =
    typeof err === 'string'
      ? err
      : err instanceof Error && err.message
      ? err.message
      : '';
  const hasArabicFriendlyMsg = Boolean(rawErrMsg && /[\u0600-\u06FF]/.test(rawErrMsg));
  const friendlyMsg = hasArabicFriendlyMsg ? rawErrMsg : FIRESTORE_QUOTA_EXCEEDED_MESSAGE;

  trackFirestoreOp(source, 'quota_429', 1, (rawErrMsg || friendlyMsg).slice(0, 160));

  const changed = new Set<QuotaScope>(['auxiliary']);
  if (scope === 'online') {
    onlineQuotaState = {
      paused: true,
      cooldownUntil: Math.max(onlineQuotaState.cooldownUntil, now + durationMs),
      lastSource: source,
      lastErrorMessage: friendlyMsg,
      hitCount: onlineQuotaState.hitCount + 1,
    };
    // Also back off background operations when online rooms hit quota limits
    auxQuotaState = {
      paused: true,
      cooldownUntil: Math.max(auxQuotaState.cooldownUntil, now + Math.max(durationMs, AUX_QUOTA_COOLDOWN_MS)),
      lastSource: source,
      lastErrorMessage: friendlyMsg,
      hitCount: auxQuotaState.hitCount + 1,
    };
    changed.add('online');
  } else {
    auxQuotaState = {
      paused: true,
      cooldownUntil: Math.max(auxQuotaState.cooldownUntil, now + durationMs),
      lastSource: source,
      lastErrorMessage: friendlyMsg,
      hitCount: auxQuotaState.hitCount + 1,
    };
  }

  notifyQuotaListeners(changed);
  return getFirestoreQuotaState(scope);
}

export function isFirestoreQuotaPaused(scope: QuotaScope = 'auxiliary'): boolean {
  maybeRefreshExpiredCooldown();
  if (scope === 'online') {
    return onlineQuotaState.paused;
  }
  return onlineQuotaState.paused || auxQuotaState.paused;
}

export function getFirestoreQuotaState(scope: QuotaScope = 'online'): FirestoreQuotaState {
  maybeRefreshExpiredCooldown();
  return getRawQuotaStateForScope(scope);
}

export function resetFirestoreQuotaCooldown(): FirestoreQuotaState {
  onlineQuotaState = {
    ...onlineQuotaState,
    paused: false,
    cooldownUntil: 0,
  };
  auxQuotaState = {
    ...auxQuotaState,
    paused: false,
    cooldownUntil: 0,
  };
  notifyQuotaListeners(new Set<QuotaScope>(['online', 'auxiliary']));
  return getFirestoreQuotaState('online');
}

export function subscribeFirestoreQuotaState(
  listener: (state: FirestoreQuotaState) => void,
  scope: QuotaScope = 'auxiliary'
): () => void {
  const entry = { scope, listener };
  quotaListeners.add(entry);
  listener(getFirestoreQuotaState(scope));
  return () => {
    quotaListeners.delete(entry);
  };
}

export function getFirestoreDiagnosticsSnapshot(): FirestoreDiagnosticsSnapshot {
  const sourceObj: Record<string, FirestoreDiagnosticsCounters> = {};
  bySource.forEach((val, key) => {
    sourceObj[key] = { ...val };
  });
  return {
    totals: { ...totals },
    bySource: sourceObj,
    recentEvents: [...recentEvents],
    quotaState: getFirestoreQuotaState('online'),
  };
}

export function resetFirestoreDiagnosticsForTest(): void {
  (Object.keys(totals) as Array<keyof FirestoreDiagnosticsCounters>).forEach((k) => {
    totals[k] = 0;
  });
  bySource.clear();
  recentEvents.length = 0;
  lastSummaryLogAt = 0;
  onlineQuotaState = createEmptyQuotaState();
  auxQuotaState = createEmptyQuotaState();
  notifyQuotaListeners(new Set<QuotaScope>(['online', 'auxiliary']));
}

if (typeof window !== 'undefined') {
  (window as Window & { __NIZAL_FIRESTORE_DIAGNOSTICS__?: typeof getFirestoreDiagnosticsSnapshot }).__NIZAL_FIRESTORE_DIAGNOSTICS__ =
    getFirestoreDiagnosticsSnapshot;
}
