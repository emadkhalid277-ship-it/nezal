import { ComponentType, lazy } from 'react';

const RELOAD_GUARD_KEY = 'nizal_chunk_reload_at_v1';
const RELOAD_COOLDOWN_MS = 15_000;

export function isDynamicImportFetchError(error: unknown): boolean {
  const msg = error instanceof Error ? error.message : String(error || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('failed to fetch dynamically imported module') ||
    lower.includes('importing a module script failed') ||
    lower.includes('error loading dynamically imported module') ||
    lower.includes('loading chunk') ||
    lower.includes('loading css chunk') ||
    lower.includes('unable to preload css')
  );
}

export function attemptControlledChunkReload(): boolean {
  if (typeof window === 'undefined') return false;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;
  try {
    const lastReload = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) || '0');
    const now = Date.now();
    if (
      Number.isFinite(lastReload) &&
      lastReload > 0 &&
      now - lastReload < RELOAD_COOLDOWN_MS
    ) {
      return false;
    }
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(now));
    window.location.reload();
    return true;
  } catch {
    return false;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>,
  maxRetries = 3
) {
  return lazy(async () => {
    let lastError: unknown;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        return await importer();
      } catch (err) {
        lastError = err;
        if (!isDynamicImportFetchError(err) || attempt === maxRetries) {
          break;
        }
        await sleep(250 * Math.pow(2, attempt));
      }
    }

    if (isDynamicImportFetchError(lastError) && attemptControlledChunkReload()) {
      await sleep(2500);
    }

    throw lastError;
  });
}
