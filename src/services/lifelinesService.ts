import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import {
  ActiveLifelineEffect,
  DEFAULT_SIX_LIFELINES,
  LIFELINE_EFFECT_META,
  LifelineDefinition,
  LifelineEffectType,
  LifelineIconKey,
  LifelineModeScope,
  LifelineUsageMap,
  LifelinesSettings,
  MAX_LIFELINES_PER_TEAM,
  NEW_TACTICAL_LIFELINES,
} from '../types/lifelines';
import { buildSimpleAnswerHint } from './hintsService';
import {
  FIRESTORE_QUOTA_EXCEEDED_MESSAGE,
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';

const SETTINGS_COLLECTION = 'settings';
export const LIFELINES_SETTINGS_DOC_ID = 'lifelines';
const LIFELINES_STORAGE_KEY = 'nizal_lifelines_settings_v1';
const LIFELINES_CACHE_TTL_MS = 10 * 60 * 1000;
export const MAX_LIFELINES_COUNT = 20;
export const LIFELINES_UPDATED_EVENT = 'nizal-lifelines-updated';

const VALID_EFFECT_TYPES = new Set<LifelineEffectType>([
  'double_points',
  'extra_time',
  'hint',
  'freeze_timer',
  'switch_question',
  'call_friend',
  'shield',
  'block',
  'trap',
  'rest',
  'custom',
]);

const VALID_MODE_SCOPES = new Set<LifelineModeScope>([
  'all',
  'local_only',
  'online_only',
]);

const VALID_ICON_KEYS = new Set<LifelineIconKey>([
  'zap',
  'clock',
  'lightbulb',
  'snowflake',
  'refresh',
  'phone',
  'shield',
  'ban',
  'bomb',
  'hand',
  'sparkles',
  'star',
  'flame',
  'crown',
  'award',
]);

export const DEFAULT_LIFELINES_SETTINGS: LifelinesSettings = {
  id: 'lifelines',
  enabled: true,
  maxPerQuestion: 2,
  items: DEFAULT_SIX_LIFELINES,
};

function clampNumber(val: unknown, min: number, max: number, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function sanitizeId(raw: unknown): string {
  const clean = typeof raw === 'string' ? raw.trim().replace(/[^a-zA-Z0-9_-]/g, '') : '';
  if (clean) return clean.slice(0, 64);
  return `life_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

export function sanitizeLifelineItem(
  raw: unknown,
  fallbackOrder = 0
): LifelineDefinition | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 48) : '';
  if (!name) return null;

  const effectType: LifelineEffectType = VALID_EFFECT_TYPES.has(
    obj.effectType as LifelineEffectType
  )
    ? (obj.effectType as LifelineEffectType)
    : 'custom';
  const meta = LIFELINE_EFFECT_META[effectType];

  const rawValue = clampNumber(
    obj.effectValue,
    meta.minValue,
    meta.maxValue,
    meta.defaultValue
  );
  const effectValue =
    effectType === 'double_points'
      ? Math.round(rawValue * 10) / 10
      : Math.round(rawValue);

  const colorRaw = typeof obj.colorHex === 'string' ? obj.colorHex.trim() : '';
  const colorHex = /^#[0-9a-fA-F]{3,8}$/.test(colorRaw) ? colorRaw : meta.defaultColor;

  const iconKey: LifelineIconKey = VALID_ICON_KEYS.has(obj.iconKey as LifelineIconKey)
    ? (obj.iconKey as LifelineIconKey)
    : meta.defaultIcon;

  const modeScope: LifelineModeScope = VALID_MODE_SCOPES.has(
    obj.modeScope as LifelineModeScope
  )
    ? (obj.modeScope as LifelineModeScope)
    : 'all';

  return {
    id: sanitizeId(obj.id),
    name,
    description:
      typeof obj.description === 'string' ? obj.description.trim().slice(0, 180) : '',
    effectType,
    effectValue,
    usesPerTeam: 1,
    iconKey,
    colorHex,
    modeScope,
    isActive: typeof obj.isActive === 'boolean' ? obj.isActive : true,
    ...(obj.isNew === true ? { isNew: true } : {}),
    sortOrder: Math.round(clampNumber(obj.sortOrder, 0, 999, fallbackOrder)),
  };
}

export function mergeMissingNewTacticalLifelines(
  items: LifelineDefinition[]
): LifelineDefinition[] {
  const existingIds = new Set(items.map((item) => item.id));
  const existingTypes = new Set(items.map((item) => item.effectType));
  const additions: LifelineDefinition[] = [];
  for (const def of NEW_TACTICAL_LIFELINES) {
    if (existingIds.has(def.id) || existingTypes.has(def.effectType)) continue;
    additions.push({ ...def, sortOrder: items.length + additions.length });
  }
  if (additions.length === 0) return items;
  return [...items, ...additions].slice(0, MAX_LIFELINES_COUNT);
}

export function normalizeLifelinesSettings(
  raw?: Partial<LifelinesSettings> | null
): LifelinesSettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_LIFELINES_SETTINGS, items: [] };
  }
  const seen = new Set<string>();
  const items: LifelineDefinition[] = [];
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  for (let i = 0; i < rawItems.length; i++) {
    const clean = sanitizeLifelineItem(rawItems[i], i);
    if (!clean || seen.has(clean.id)) continue;
    seen.add(clean.id);
    items.push(clean);
    if (items.length >= MAX_LIFELINES_COUNT) break;
  }
  items.sort((a, b) => a.sortOrder - b.sortOrder);
  const enabled = typeof raw.enabled === 'boolean' ? raw.enabled : true;
  const mergedItems = enabled && items.length > 0 ? mergeMissingNewTacticalLifelines(items) : items;

  return {
    id: 'lifelines',
    enabled,
    maxPerQuestion: Math.round(clampNumber(raw.maxPerQuestion, 1, 5, 2)),
    items: mergedItems,
    updatedBy: typeof raw.updatedBy === 'string' ? raw.updatedBy : undefined,
    updatedAt:
      typeof raw.updatedAt === 'string'
        ? raw.updatedAt
        : (raw.updatedAt as { toDate?: () => Date } | undefined)?.toDate?.()?.toISOString?.(),
  };
}

export function loadCachedLifelinesSettings(): LifelinesSettings {
  if (typeof window === 'undefined') {
    return { ...DEFAULT_LIFELINES_SETTINGS, items: DEFAULT_SIX_LIFELINES };
  }
  try {
    const raw = window.localStorage.getItem(LIFELINES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_LIFELINES_SETTINGS, items: DEFAULT_SIX_LIFELINES };
    const parsed = JSON.parse(raw) as {
      timestamp?: number;
      settings?: Partial<LifelinesSettings>;
    };
    const normalized = normalizeLifelinesSettings(
      parsed?.settings ?? (parsed as Partial<LifelinesSettings>)
    );
    if (normalized.enabled !== false && normalized.items.length === 0) {
      return { ...normalized, items: DEFAULT_SIX_LIFELINES };
    }
    return normalized;
  } catch {
    return { ...DEFAULT_LIFELINES_SETTINGS, items: DEFAULT_SIX_LIFELINES };
  }
}

function writeCachedLifelinesSettings(settings: LifelinesSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      LIFELINES_STORAGE_KEY,
      JSON.stringify({ timestamp: Date.now(), settings })
    );
    window.dispatchEvent(new CustomEvent(LIFELINES_UPDATED_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function getActiveLifelinesForMode(
  settings: LifelinesSettings | null | undefined,
  mode: 'local' | 'online'
): LifelineDefinition[] {
  if (settings && settings.enabled === false) return [];
  const sourceItems =
    Array.isArray(settings?.items) && settings.items.length > 0
      ? mergeMissingNewTacticalLifelines(settings.items)
      : DEFAULT_SIX_LIFELINES;
  return sourceItems
    .filter((item) => {
      if (!item.isActive) return false;
      if (item.modeScope === 'all') return true;
      return mode === 'local'
        ? item.modeScope === 'local_only'
        : item.modeScope === 'online_only';
    })
    .sort((a, b) => a.sortOrder - b.sortOrder);
}

export function getRemainingLifelineUses(
  usageMap: LifelineUsageMap | null | undefined,
  teamId: string,
  lifeline: LifelineDefinition
): number {
  const used = Math.max(0, Math.round(Number(usageMap?.[teamId]?.[lifeline.id]) || 0));
  return used >= 1 ? 0 : 1;
}

export function getTeamSelectedLifelines(
  available: LifelineDefinition[],
  selectedIds?: string[] | null,
  maxPicks = MAX_LIFELINES_PER_TEAM
): LifelineDefinition[] {
  if (!Array.isArray(available) || available.length === 0) return [];
  if (Array.isArray(selectedIds) && selectedIds.length > 0) {
    const byId = new Map(available.map((item) => [item.id, item]));
    const picked: LifelineDefinition[] = [];
    const seen = new Set<string>();
    for (const id of selectedIds) {
      if (seen.has(id)) continue;
      const found = byId.get(id);
      if (!found) continue;
      seen.add(id);
      picked.push(found);
      if (picked.length >= maxPicks) break;
    }
    if (picked.length > 0) return picked;
  }
  return available.slice(0, maxPicks);
}

export function incrementLifelineUsage(
  usageMap: LifelineUsageMap | null | undefined,
  teamId: string,
  lifelineId: string
): LifelineUsageMap {
  const prevTeam = usageMap?.[teamId] || {};
  return {
    ...(usageMap || {}),
    [teamId]: {
      ...prevTeam,
      [lifelineId]: Math.max(0, Math.round(Number(prevTeam[lifelineId]) || 0)) + 1,
    },
  };
}

/**
 * Computes effective points for a question after applying any active `double_points`
 * lifeline effects. Caps at 2000 to stay within Firestore online room score rules.
 */
export function getEffectiveQuestionPoints(
  basePoints: number,
  activeEffects?: ActiveLifelineEffect[] | null,
  capAt = 2000
): { effectivePoints: number; multiplier: number } {
  const safeBase = Math.max(0, Math.round(Number(basePoints) || 0));
  let multiplier = 1;
  if (Array.isArray(activeEffects)) {
    for (const eff of activeEffects) {
      if (eff?.effectType === 'double_points') {
        const val = clampNumber(eff.effectValue, 1.5, 4, 2);
        multiplier = Math.max(multiplier, val);
      }
    }
  }
  const computed = Math.round(safeBase * multiplier);
  const effectivePoints = Math.min(capAt, computed);
  return { effectivePoints, multiplier };
}

/**
 * Builds a short, simple, non-spoiler Arabic hint for the answer.
 * Prefers an admin-approved Hint Bank entry when questionId is provided.
 */
export function buildAnswerHint(
  correctAnswer: string,
  questionId?: string,
  question?: {
    id: string;
    category?: string;
    questionText?: string;
    questionType?: string;
    correctAnswer?: string;
    acceptedAnswers?: string[];
    explanation?: string;
    top10Criteria?: string;
    top10Entries?: Array<{
      answer?: string;
      acceptedAnswers?: string[];
      name?: string;
      title?: string;
      label?: string;
      aliases?: string[];
    }>;
  }
): string {
  return buildSimpleAnswerHint(correctAnswer, questionId, question);
}

export async function fetchLifelinesSettingsFromFirestore(options?: {
  force?: boolean;
}): Promise<LifelinesSettings> {
  if (!options?.force && typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(LIFELINES_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          timestamp?: number;
          settings?: Partial<LifelinesSettings>;
        };
        const cachedItemsCount = Array.isArray(parsed?.settings?.items)
          ? parsed.settings.items.length
          : 0;
        const ttlMs = cachedItemsCount === 0 ? 30 * 1000 : LIFELINES_CACHE_TTL_MS;
        if (
          parsed?.settings &&
          typeof parsed.timestamp === 'number' &&
          Date.now() - parsed.timestamp < ttlMs
        ) {
          return normalizeLifelinesSettings(parsed.settings);
        }
      }
    } catch {
      // fall through
    }
  }

  if (isFirestoreQuotaPaused()) {
    return loadCachedLifelinesSettings();
  }

  try {
    trackFirestoreOp('settings', 'read', 1, 'fetchLifelinesSettings');
    const snap = await getDoc(doc(db, SETTINGS_COLLECTION, LIFELINES_SETTINGS_DOC_ID));
    if (!snap.exists()) {
      const def: LifelinesSettings = {
        ...DEFAULT_LIFELINES_SETTINGS,
        items: DEFAULT_SIX_LIFELINES,
      };
      writeCachedLifelinesSettings(def);
      return def;
    }
    const normalized = normalizeLifelinesSettings(
      snap.data() as Partial<LifelinesSettings>
    );
    const resolved: LifelinesSettings =
      normalized.enabled !== false && normalized.items.length === 0
        ? { ...normalized, items: DEFAULT_SIX_LIFELINES }
        : normalized;
    writeCachedLifelinesSettings(resolved);
    return resolved;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('settings', err);
    }
    return loadCachedLifelinesSettings();
  }
}

function isPermissionDeniedError(err: unknown): boolean {
  const code = String((err as { code?: unknown })?.code || '').toLowerCase();
  const msg = String((err as { message?: unknown })?.message || '').toLowerCase();
  return (
    code.includes('permission-denied') ||
    code.includes('permission_denied') ||
    msg.includes('missing or insufficient permissions')
  );
}

export async function saveLifelinesSettingsToFirestore(
  adminUid: string,
  next: Omit<LifelinesSettings, 'id' | 'updatedBy' | 'updatedAt'>
): Promise<LifelinesSettings> {
  const effectiveUid = auth.currentUser?.uid || adminUid || '';
  if (!effectiveUid) {
    throw new Error('يجب تسجيل الدخول بحساب المشرف لحفظ إعدادات المساعدات.');
  }
  if (isFirestoreQuotaPaused()) {
    throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
  }
  const normalized = normalizeLifelinesSettings({ ...next, id: 'lifelines' });

  const runSave = async (uid: string) => {
    const cleanPayload = {
      id: 'lifelines' as const,
      enabled: Boolean(normalized.enabled),
      maxPerQuestion: Math.max(1, Math.min(5, Math.trunc(Number(normalized.maxPerQuestion) || 2))),
      items: JSON.parse(JSON.stringify(normalized.items)) as LifelinesSettings['items'],
      updatedBy: uid.slice(0, 128),
      updatedAt: serverTimestamp(),
    };
    trackFirestoreOp('settings', 'write', 1, 'saveLifelinesSettings');
    await setDoc(doc(db, SETTINGS_COLLECTION, LIFELINES_SETTINGS_DOC_ID), cleanPayload);
  };

  try {
    await runSave(effectiveUid);
    const saved: LifelinesSettings = {
      ...normalized,
      updatedBy: effectiveUid,
      updatedAt: new Date().toISOString(),
    };
    writeCachedLifelinesSettings(saved);
    return saved;
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('settings', err);
      throw new Error(FIRESTORE_QUOTA_EXCEEDED_MESSAGE);
    }
    if (isPermissionDeniedError(err) && auth.currentUser) {
      try {
        await auth.currentUser.getIdTokenResult(true);
        const retryUid = auth.currentUser.uid;
        await runSave(retryUid);
        const saved: LifelinesSettings = {
          ...normalized,
          updatedBy: retryUid,
          updatedAt: new Date().toISOString(),
        };
        writeCachedLifelinesSettings(saved);
        return saved;
      } catch (retryErr) {
        const tokenRes = await auth.currentUser.getIdTokenResult(false).catch(() => null);
        console.error('saveLifelinesSettingsToFirestore retry failed:', retryErr, {
          uid: auth.currentUser?.uid,
          email: auth.currentUser?.email,
          emailVerified: auth.currentUser?.emailVerified,
          tokenEmail: tokenRes?.claims?.email,
          tokenEmailVerified: tokenRes?.claims?.email_verified,
          code: (retryErr as { code?: unknown })?.code,
          itemsCount: normalized.items.length,
          maxPerQuestion: normalized.maxPerQuestion,
        });
        const emailHint =
          tokenRes?.claims?.email_verified === false || !auth.currentUser?.emailVerified
            ? ' يبدو أن بريد الحساب غير موثّق.'
            : '';
        throw new Error(
          `تعذر حفظ إعدادات المساعدات بسبب قيود الصلاحيات في قاعدة البيانات.${emailHint} تأكد من نشر أحدث قواعد Firestore لمشروعك أو إعادة تسجيل الدخول بحساب المشرف.`
        );
      }
    }
    if (isPermissionDeniedError(err)) {
      console.error('saveLifelinesSettingsToFirestore permission denied:', err, {
        hasCurrentUser: Boolean(auth.currentUser),
        effectiveUid,
      });
      throw new Error(
        'تعذر حفظ إعدادات المساعدات بسبب قيود الصلاحيات. تأكد من تسجيل الدخول بحساب المشرف ونشر أحدث قواعد Firestore.'
      );
    }
    throw new Error('تعذر حفظ إعدادات المساعدات. تأكد من الاتصال بالإنترنت ثم أعد المحاولة.');
  }
}
