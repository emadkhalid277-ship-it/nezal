export interface JitteredBackoffOptions {
  baseMs?: number;
  maxMs?: number;
  jitterRatio?: number;
}

const RETRYABLE_HTTP_STATUSES = new Set<number>([0, 408, 500, 502, 503, 504]);

export function computeJitteredBackoffMs(
  attemptIndex: number,
  options?: JitteredBackoffOptions
): number {
  const baseMs = Math.max(10, options?.baseMs ?? 60);
  const maxMs = Math.max(baseMs, options?.maxMs ?? 1_500);
  const jitterRatio = Math.max(0, Math.min(1, options?.jitterRatio ?? 0.5));
  const exp = Math.min(maxMs, baseMs * Math.pow(2, Math.max(0, attemptIndex)));
  const minDelay = Math.max(5, Math.floor(exp * (1 - jitterRatio)));
  const span = Math.max(1, exp - minDelay);
  return minDelay + Math.floor(Math.random() * span);
}

export function isRetryableTransientStatus(status: number): boolean {
  // Strictly NEVER retry 429 (quota), 403/401 (auth/permission), 400, 404, 409/412
  return RETRYABLE_HTTP_STATUSES.has(status);
}

export async function withJitteredRetry<T>(
  operation: () => Promise<T>,
  options: {
    maxAttempts?: number;
    baseMs?: number;
    maxMs?: number;
    shouldRetry: (err: unknown) => boolean;
    sleepFn?: (ms: number) => Promise<void>;
  }
): Promise<T> {
  const maxAttempts = Math.max(1, Math.min(4, options.maxAttempts ?? 2));
  const sleep =
    options.sleepFn ||
    ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  let lastErr: unknown;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      return await operation();
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts - 1 || !options.shouldRetry(err)) {
        throw err;
      }
      const delayMs = computeJitteredBackoffMs(attempt, {
        baseMs: options.baseMs ?? 65,
        maxMs: options.maxMs ?? 800,
      });
      await sleep(delayMs);
    }
  }
  throw lastErr;
}
