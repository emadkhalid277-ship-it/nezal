export const QUESTION_TIMER_PRESETS = [20, 30, 45, 60, 90] as const;

export const MIN_QUESTION_TIMER_SECONDS = 15;
export const MAX_QUESTION_TIMER_SECONDS = 180;
export const DEFAULT_QUESTION_TIMER_SECONDS = 60;

export function normalizeQuestionTimerDuration(
  rawValue: unknown,
  fallback: number = DEFAULT_QUESTION_TIMER_SECONDS
): number {
  const safeFallback =
    typeof fallback === 'number' &&
    Number.isFinite(fallback) &&
    fallback >= MIN_QUESTION_TIMER_SECONDS &&
    fallback <= MAX_QUESTION_TIMER_SECONDS
      ? Math.round(fallback)
      : DEFAULT_QUESTION_TIMER_SECONDS;

  if (rawValue === null || rawValue === undefined || rawValue === '') {
    return safeFallback;
  }

  const parsed = Number(rawValue);
  if (!Number.isFinite(parsed)) {
    return safeFallback;
  }

  const rounded = Math.round(parsed);
  if (
    rounded < MIN_QUESTION_TIMER_SECONDS ||
    rounded > MAX_QUESTION_TIMER_SECONDS
  ) {
    return safeFallback;
  }

  return rounded;
}

export function computeSyncedRemainingSeconds(params: {
  durationSeconds: number;
  openedAt?: number | null;
  expiresAt?: number | null;
  clockOffsetMs?: number;
  audioWaitMs?: number;
  nowMs?: number;
}): number {
  const duration = normalizeQuestionTimerDuration(params.durationSeconds, 60);
  const nowMs = typeof params.nowMs === 'number' ? params.nowMs : Date.now();
  const offsetMs =
    typeof params.clockOffsetMs === 'number' && Number.isFinite(params.clockOffsetMs)
      ? params.clockOffsetMs
      : 0;
  const serverAlignedNow = nowMs + offsetMs;
  const audioWait =
    typeof params.audioWaitMs === 'number' && params.audioWaitMs > 0
      ? params.audioWaitMs
      : 0;

  const baseExpiresAt =
    typeof params.expiresAt === 'number' && Number.isFinite(params.expiresAt) && params.expiresAt > 0
      ? params.expiresAt
      : typeof params.openedAt === 'number' && Number.isFinite(params.openedAt) && params.openedAt > 0
      ? params.openedAt + duration * 1000
      : serverAlignedNow + duration * 1000;

  const effectiveExpiresAt = baseExpiresAt + audioWait;
  const remainingMs = Math.max(0, effectiveExpiresAt - serverAlignedNow);
  return Math.max(0, Math.min(duration, Math.ceil(remainingMs / 1000)));
}
