import { SubcategoryItem } from '../types/game';

export type NewCategoryBadgeStatus = 'new' | 'updated';

export interface NewCategoryShowcaseItem {
  subcategory: SubcategoryItem;
  status: NewCategoryBadgeStatus;
  timestampMs: number;
}

const SEEN_SIGNATURE_STORAGE_KEY = 'nizal_new_categories_seen_sig_v1';
const UPDATED_VS_NEW_THRESHOLD_MS = 48 * 60 * 60 * 1000; // 48 hours grace after creation for initial image/text setup

function parseTimestampMs(raw?: string): number {
  if (!raw || typeof raw !== 'string') return 0;
  const parsed = Date.parse(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

/**
 * Automatically selects the latest newly created and recently updated active subcategories
 * from the live catalog so the "فئات جديدة" modal stays up to date with zero manual curation.
 */
export function buildNewAndUpdatedCategoriesFeed(
  subcategories: SubcategoryItem[],
  maxItems = 9
): NewCategoryShowcaseItem[] {
  const candidates: NewCategoryShowcaseItem[] = [];

  for (const sub of subcategories || []) {
    if (!sub || !sub.id || !sub.name) continue;
    if (!sub.isActive || sub.isDeleted || sub.isComingSoon) continue;

    const createdMs = parseTimestampMs(sub.createdAt);
    const updatedMs = parseTimestampMs(sub.updatedAt);
    const effectiveMs = Math.max(createdMs, updatedMs);
    if (effectiveMs <= 0) continue;

    const isNew =
      createdMs > 0 &&
      (updatedMs <= 0 || updatedMs - createdMs <= UPDATED_VS_NEW_THRESHOLD_MS);

    candidates.push({
      subcategory: sub,
      status: isNew ? 'new' : 'updated',
      timestampMs: effectiveMs,
    });
  }

  candidates.sort((a, b) => {
    if (b.timestampMs !== a.timestampMs) return b.timestampMs - a.timestampMs;
    if (a.status !== b.status) return a.status === 'new' ? -1 : 1;
    return a.subcategory.name.localeCompare(b.subcategory.name, 'ar');
  });

  // Deduplicate by subcategory ID just in case
  const seen = new Set<string>();
  const unique: NewCategoryShowcaseItem[] = [];
  for (const item of candidates) {
    if (seen.has(item.subcategory.id)) continue;
    seen.add(item.subcategory.id);
    unique.push(item);
    if (unique.length >= maxItems) break;
  }

  return unique;
}

export function computeNewCategoriesFeedSignature(
  items: NewCategoryShowcaseItem[]
): string {
  if (!items || items.length === 0) return '';
  return items
    .map(
      (item) =>
        `${item.subcategory.id}:${item.status}:${Math.floor(item.timestampMs / 60_000)}`
    )
    .join('|');
}

export function readSeenNewCategoriesSignature(): string {
  try {
    return localStorage.getItem(SEEN_SIGNATURE_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function markNewCategoriesSignatureSeen(signature: string): void {
  if (!signature) return;
  try {
    localStorage.setItem(SEEN_SIGNATURE_STORAGE_KEY, signature);
  } catch {
    // ignore storage quota errors
  }
}
