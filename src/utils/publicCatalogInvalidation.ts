import { auth } from '../lib/firebase';

const PUBLIC_CATALOG_ETAG_STORAGE_KEY = 'nizal_public_catalog_etag_v1';
const PUBLIC_CATALOG_CHECKED_AT_KEY = 'nizal_public_catalog_checked_at_v1';

let inFlightInvalidatePromise: Promise<void> | null = null;

/**
 * Best-effort invalidation of the shared server public catalog cache after an Admin mutation.
 * Never throws so Firestore write success UX is unaffected even when offline or Vite-only.
 */
export async function invalidateSharedPublicCatalogBestEffort(): Promise<void> {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(PUBLIC_CATALOG_ETAG_STORAGE_KEY);
      localStorage.removeItem(PUBLIC_CATALOG_CHECKED_AT_KEY);
    }
  } catch {
    // ignore storage access issues
  }

  if (typeof window === 'undefined' || typeof fetch !== 'function') return;
  if (inFlightInvalidatePromise) return inFlightInvalidatePromise;

  inFlightInvalidatePromise = (async () => {
    try {
      const user = auth.currentUser;
      if (!user) return;
      const idToken = await user.getIdToken();
      if (!idToken) return;
      await fetch('/api/public-catalog/invalidate', {
        method: 'POST',
        headers: {
          'X-Firebase-Auth': `Bearer ${idToken}`,
        },
      });
    } catch {
      // Non-fatal: server cache expires on TTL fallback if endpoint is unreachable
    } finally {
      inFlightInvalidatePromise = null;
    }
  })();

  return inFlightInvalidatePromise;
}
