import { doc, getDoc, serverTimestamp, setDoc } from 'firebase/firestore';
import { auth, db } from '../lib/firebase';
import { ASSISTANT_SEED_HINTS } from '../data/seedHints';
import { INITIAL_SEED_QUESTIONS } from '../data/categoriesAndSeed';
import type { TriviaQuestion } from '../types/game';
import {
  MAX_HINT_LENGTH,
  MAX_HINTS_COUNT,
  type HintDefaultStatus,
  type HintSource,
  type HintStatus,
  type QuestionHintItem,
} from '../types/hints';
import {
  buildBasicStructureHint,
  buildSmartSimpleHint,
  type HintQuestionInput,
} from '../utils/hintGenerator';
import {
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';

const LEGACY_HINTS_STORAGE_KEY = 'nizal_hint_bank_v1';
const HINT_OVERRIDES_STORAGE_KEY = 'nizal_hint_overrides_v2';
const SETTINGS_COLLECTION = 'settings';
const HINTS_DOC_ID = 'hints';
export const HINTS_UPDATED_EVENT = 'nizal-hints-updated';

interface StoredHintState {
  defaultStatus: HintDefaultStatus;
  overrides: QuestionHintItem[];
}

const SEED_HINT_BY_QUESTION_ID = new Map<string, QuestionHintItem>(
  ASSISTANT_SEED_HINTS.map((item) => [item.questionId, item])
);

const generatedHintCache = new Map<string, QuestionHintItem>();
let cachedAllBundledQuestions: HintQuestionInput[] | null = null;
let cachedOverridesState: StoredHintState | null = null;

function sanitizeHintText(raw: unknown): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_HINT_LENGTH);
}

function sanitizeHintStatus(raw: unknown): HintStatus {
  if (raw === 'approved' || raw === 'rejected' || raw === 'pending') return raw;
  return 'pending';
}

function sanitizeDefaultStatus(raw: unknown): HintDefaultStatus {
  return raw === 'approved' ? 'approved' : 'pending';
}

function sanitizeHintSource(raw: unknown): HintSource {
  if (raw === 'assistant_seed' || raw === 'admin' || raw === 'auto') return raw;
  return 'admin';
}

export function normalizeHintItem(raw: unknown): QuestionHintItem | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const questionId = String(obj.questionId || '').trim().slice(0, 128);
  const hintText = sanitizeHintText(obj.hintText);
  if (!questionId || !hintText) return null;
  return {
    id:
      String(obj.id || '').trim().slice(0, 80) ||
      `hint_${questionId.slice(0, 32)}_${Date.now().toString(36)}`,
    questionId,
    questionText: obj.questionText ? String(obj.questionText).slice(0, 220) : undefined,
    category: obj.category ? String(obj.category).slice(0, 80) : undefined,
    correctAnswer: obj.correctAnswer ? String(obj.correctAnswer).slice(0, 120) : undefined,
    hintText,
    status: sanitizeHintStatus(obj.status),
    source: sanitizeHintSource(obj.source),
    updatedAt: Number.isFinite(Number(obj.updatedAt)) ? Number(obj.updatedAt) : Date.now(),
    updatedBy: obj.updatedBy ? String(obj.updatedBy).slice(0, 128) : undefined,
  };
}

function loadOverridesState(): StoredHintState {
  if (cachedOverridesState) return cachedOverridesState;
  if (typeof window === 'undefined') {
    return { defaultStatus: 'pending', overrides: [] };
  }
  try {
    const rawV2 = window.localStorage.getItem(HINT_OVERRIDES_STORAGE_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as { defaultStatus?: unknown; overrides?: unknown[] };
      const overrides = Array.isArray(parsed?.overrides)
        ? parsed.overrides.map(normalizeHintItem).filter((x): x is QuestionHintItem => Boolean(x))
        : [];
      const state: StoredHintState = {
        defaultStatus: sanitizeDefaultStatus(parsed?.defaultStatus),
        overrides,
      };
      cachedOverridesState = state;
      return state;
    }

    // One-time migration from legacy v1 storage (keep only admin-modified/reviewed hints)
    const rawV1 = window.localStorage.getItem(LEGACY_HINTS_STORAGE_KEY);
    if (rawV1) {
      const parsedV1 = JSON.parse(rawV1);
      const listV1 = Array.isArray(parsedV1)
        ? parsedV1.map(normalizeHintItem).filter((x): x is QuestionHintItem => Boolean(x))
        : [];
      const migratedOverrides = listV1.filter((item) => {
        const seed = SEED_HINT_BY_QUESTION_ID.get(item.questionId);
        if (!seed) return true;
        return (
          item.status !== seed.status ||
          item.hintText !== seed.hintText ||
          item.source === 'admin'
        );
      });
      const state: StoredHintState = {
        defaultStatus: 'pending',
        overrides: migratedOverrides,
      };
      cachedOverridesState = state;
      window.localStorage.setItem(HINT_OVERRIDES_STORAGE_KEY, JSON.stringify(state));
      return state;
    }
  } catch {
    // ignore storage errors
  }
  const empty: StoredHintState = { defaultStatus: 'pending', overrides: [] };
  cachedOverridesState = empty;
  return empty;
}

function writeOverridesStateLocal(state: StoredHintState): void {
  cachedOverridesState = state;
  if (typeof window === 'undefined') return;
  try {
    const compactOverrides = state.overrides.map((h) => ({
      id: h.id,
      questionId: h.questionId,
      hintText: h.hintText,
      status: h.status,
      source: h.source,
      updatedAt: h.updatedAt,
      updatedBy: h.updatedBy,
    }));
    window.localStorage.setItem(
      HINT_OVERRIDES_STORAGE_KEY,
      JSON.stringify({
        defaultStatus: state.defaultStatus,
        overrides: compactOverrides,
      })
    );
    window.dispatchEvent(new CustomEvent(HINTS_UPDATED_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

export function getHintDefaultStatus(): HintDefaultStatus {
  return loadOverridesState().defaultStatus;
}

/**
 * Lazily loads all bundled questions (ALL_EXPANDED_QUESTIONS + INITIAL_SEED_QUESTIONS)
 * so the Hint Bank covers every single question in the game without inflating initial JS bundle.
 */
export async function loadAllBundledQuestionsForHints(): Promise<HintQuestionInput[]> {
  if (cachedAllBundledQuestions) return cachedAllBundledQuestions;
  const byId = new Map<string, HintQuestionInput>();
  try {
    const mod = await import('../data/questions/index');
    for (const q of mod.ALL_EXPANDED_QUESTIONS) {
      if (q?.id && !byId.has(q.id)) {
        byId.set(q.id, q);
      }
    }
  } catch {
    // fallback cleanly to seed questions if dynamic chunk fails
  }
  for (const s of INITIAL_SEED_QUESTIONS) {
    if (s?.id && !byId.has(s.id)) {
      byId.set(s.id, s);
    }
  }
  cachedAllBundledQuestions = Array.from(byId.values());
  return cachedAllBundledQuestions;
}

function buildDefaultHintItemForQuestion(
  q: HintQuestionInput,
  defaultStatus: HintDefaultStatus
): QuestionHintItem {
  const seed = SEED_HINT_BY_QUESTION_ID.get(q.id);
  if (seed) {
    return {
      ...seed,
      questionText: seed.questionText || q.questionText,
      category: seed.category || q.category,
      correctAnswer: seed.correctAnswer || q.correctAnswer,
      status: defaultStatus,
    };
  }
  let cached = generatedHintCache.get(q.id);
  if (!cached) {
    const hintText = buildSmartSimpleHint(q);
    cached = {
      id: `hint_auto_${q.id.slice(0, 64)}`,
      questionId: q.id,
      questionText: q.questionText ? String(q.questionText).slice(0, 220) : undefined,
      category: q.category ? String(q.category).slice(0, 80) : undefined,
      correctAnswer: q.correctAnswer ? String(q.correctAnswer).slice(0, 120) : undefined,
      hintText: hintText || buildBasicStructureHint(q.correctAnswer || ''),
      status: defaultStatus,
      source: 'auto',
      updatedAt: 1766400000000,
    };
    generatedHintCache.set(q.id, cached);
  }
  if (cached.status === defaultStatus) return cached;
  return { ...cached, status: defaultStatus };
}

/**
 * Merges bundled default hints (for ALL questions in the game) + any extra runtime/Firestore questions
 * + admin overrides (`localStorage` / Firestore `settings/hints`).
 */
export function buildFullHintBank(
  extraQuestions: HintQuestionInput[] = [],
  bundledQuestions?: HintQuestionInput[]
): QuestionHintItem[] {
  const state = loadOverridesState();
  const { defaultStatus, overrides } = state;
  const overrideByQId = new Map<string, QuestionHintItem>();
  for (const ov of overrides) {
    overrideByQId.set(ov.questionId, ov);
  }

  const byQuestionId = new Map<string, QuestionHintItem>();

  // 1) All bundled questions (from cache if loaded)
  const sourceBundled = bundledQuestions ?? cachedAllBundledQuestions ?? [];
  for (const q of sourceBundled) {
    if (!q?.id) continue;
    byQuestionId.set(q.id, buildDefaultHintItemForQuestion(q, defaultStatus));
  }

  // 2) Curated seed hints (always available even before dynamic chunk loads)
  for (const seed of ASSISTANT_SEED_HINTS) {
    if (!byQuestionId.has(seed.questionId)) {
      byQuestionId.set(seed.questionId, { ...seed, status: defaultStatus });
    }
  }

  // 3) Any extra runtime/Firestore questions passed from AdminDashboardPage
  for (const q of extraQuestions) {
    if (!q?.id) continue;
    if (!byQuestionId.has(q.id)) {
      byQuestionId.set(q.id, buildDefaultHintItemForQuestion(q, defaultStatus));
    }
  }

  // 4) Apply admin overrides (preserve question metadata from base entry if compact)
  for (const ov of overrideByQId.values()) {
    const base = byQuestionId.get(ov.questionId);
    byQuestionId.set(
      ov.questionId,
      base
        ? {
            ...base,
            ...ov,
            questionText: ov.questionText || base.questionText,
            category: ov.category || base.category,
            correctAnswer: ov.correctAnswer || base.correctAnswer,
          }
        : ov
    );
  }

  const result = Array.from(byQuestionId.values());
  // Surface admin-touched & curated seed hints first, then auto-prepared hints
  result.sort((a, b) => {
    const rank = (x: QuestionHintItem) =>
      x.source === 'admin' ? 0 : x.source === 'assistant_seed' ? 1 : 2;
    const ra = rank(a);
    const rb = rank(b);
    if (ra !== rb) return ra - rb;
    return b.updatedAt - a.updatedAt;
  });
  return result;
}

export function loadHintBank(extraQuestions: HintQuestionInput[] = []): QuestionHintItem[] {
  if (typeof window === 'undefined') {
    return buildFullHintBank(extraQuestions, INITIAL_SEED_QUESTIONS);
  }
  return buildFullHintBank(extraQuestions);
}

export async function syncHintBankToFirestoreBestEffort(
  stateOverride?: StoredHintState,
  adminUid?: string
): Promise<{ synced: boolean; error?: string }> {
  const uid = auth.currentUser?.uid || adminUid || '';
  if (!uid || isFirestoreQuotaPaused()) {
    return { synced: false };
  }
  const state = stateOverride ?? loadOverridesState();
  const capped = state.overrides
    .slice()
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, MAX_HINTS_COUNT);
  const truncated = state.overrides.length > MAX_HINTS_COUNT;

  try {
    const compact = capped.map((h) => ({
      id: h.id,
      questionId: h.questionId,
      hintText: h.hintText,
      status: h.status,
      source: h.source,
      updatedAt: h.updatedAt,
    }));
    trackFirestoreOp('settings', 'write', 1, 'saveHintBank');
    await setDoc(doc(db, SETTINGS_COLLECTION, HINTS_DOC_ID), {
      id: HINTS_DOC_ID,
      defaultStatus: state.defaultStatus,
      items: compact,
      updatedBy: uid.slice(0, 128),
      updatedAt: serverTimestamp(),
    });
    return {
      synced: true,
      error: truncated
        ? `تمت مزامنة أحدث ${MAX_HINTS_COUNT} تعديل مع السحابة، وحُفظت جميع التعديلات محلياً.`
        : undefined,
    };
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('settings', err);
      return { synced: false, error: 'تم الحفظ محلياً (تم بلوغ حد Firestore اليومي).' };
    }
    return { synced: false, error: 'تم الحفظ محلياً. لم تكتمل المزامنة مع السحابة حالياً.' };
  }
}

export async function fetchHintBankFromFirestore(
  extraQuestions: HintQuestionInput[] = []
): Promise<{ items: QuestionHintItem[]; defaultStatus: HintDefaultStatus }> {
  const bundled = await loadAllBundledQuestionsForHints();
  const localState = loadOverridesState();
  if (isFirestoreQuotaPaused()) {
    return {
      items: buildFullHintBank(extraQuestions, bundled),
      defaultStatus: localState.defaultStatus,
    };
  }
  try {
    trackFirestoreOp('settings', 'read', 1, 'fetchHintBank');
    const snap = await getDoc(doc(db, SETTINGS_COLLECTION, HINTS_DOC_ID));
    if (!snap.exists()) {
      return {
        items: buildFullHintBank(extraQuestions, bundled),
        defaultStatus: localState.defaultStatus,
      };
    }
    const data = snap.data() as { defaultStatus?: unknown; items?: unknown[] };
    const remoteDefaultStatus = sanitizeDefaultStatus(data?.defaultStatus);
    const remoteItems = Array.isArray(data?.items)
      ? data.items.map(normalizeHintItem).filter((x): x is QuestionHintItem => Boolean(x))
      : [];

    const nextState: StoredHintState = {
      defaultStatus: remoteDefaultStatus,
      overrides: remoteItems,
    };
    writeOverridesStateLocal(nextState);
    return {
      items: buildFullHintBank(extraQuestions, bundled),
      defaultStatus: remoteDefaultStatus,
    };
  } catch (err) {
    if (isFirestoreQuotaExceededError(err)) {
      triggerFirestoreQuotaCooldown('settings', err);
    }
    return {
      items: buildFullHintBank(extraQuestions, bundled),
      defaultStatus: localState.defaultStatus,
    };
  }
}

export function getApprovedHintForQuestion(
  questionId: string,
  question?: HintQuestionInput
): string | null {
  if (!questionId) return null;
  const state = loadOverridesState();
  const ov = state.overrides.find((item) => item.questionId === questionId);
  if (ov) {
    return ov.status === 'approved' && ov.hintText ? ov.hintText : null;
  }
  if (state.defaultStatus !== 'approved') {
    return null;
  }
  const seed = SEED_HINT_BY_QUESTION_ID.get(questionId);
  if (seed?.hintText) return seed.hintText;
  if (question) {
    return buildSmartSimpleHint(question);
  }
  const cached = generatedHintCache.get(questionId);
  return cached?.hintText || null;
}

/**
 * Produces a short, simple, non-spoiler hint for a question.
 * Uses an admin-approved Hint Bank entry (or prepared smart hint when all hints are approved),
 * otherwise falls back to first-letter + word-count guidance.
 */
export function buildSimpleAnswerHint(
  correctAnswer: string,
  questionId?: string,
  question?: HintQuestionInput
): string {
  if (questionId) {
    const approved = getApprovedHintForQuestion(questionId, question);
    if (approved) return approved;
  }
  return buildBasicStructureHint(correctAnswer);
}

export function buildSuggestedSimpleHint(question: TriviaQuestion): string {
  return buildSmartSimpleHint(question);
}

export async function upsertHintItem(
  input: Omit<QuestionHintItem, 'id' | 'updatedAt'> & { id?: string },
  adminUid?: string,
  extraQuestions: HintQuestionInput[] = []
): Promise<{ items: QuestionHintItem[]; synced: boolean; notice?: string; defaultStatus: HintDefaultStatus }> {
  const state = loadOverridesState();
  const hintText = sanitizeHintText(input.hintText);
  if (!hintText || !input.questionId) {
    return {
      items: buildFullHintBank(extraQuestions),
      synced: false,
      notice: 'يرجى اختيار سؤال وكتابة نص التلميح.',
      defaultStatus: state.defaultStatus,
    };
  }
  const existingIdx = state.overrides.findIndex((i) => i.questionId === input.questionId);
  const nextItem: QuestionHintItem = {
    id:
      input.id ||
      (existingIdx >= 0
        ? state.overrides[existingIdx].id
        : `hint_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`),
    questionId: input.questionId,
    questionText: input.questionText,
    category: input.category,
    correctAnswer: input.correctAnswer,
    hintText,
    status: input.status,
    source: input.source,
    updatedAt: Date.now(),
    updatedBy: adminUid || auth.currentUser?.uid,
  };
  const nextOverrides =
    existingIdx >= 0
      ? state.overrides.map((it, idx) => (idx === existingIdx ? nextItem : it))
      : [nextItem, ...state.overrides];
  const nextState: StoredHintState = {
    defaultStatus: state.defaultStatus,
    overrides: nextOverrides,
  };
  writeOverridesStateLocal(nextState);
  const syncRes = await syncHintBankToFirestoreBestEffort(nextState, adminUid);
  return {
    items: buildFullHintBank(extraQuestions),
    synced: syncRes.synced,
    notice: syncRes.error,
    defaultStatus: nextState.defaultStatus,
  };
}

export async function updateHintStatus(
  item: QuestionHintItem,
  status: HintStatus,
  adminUid?: string,
  extraQuestions: HintQuestionInput[] = []
): Promise<{ items: QuestionHintItem[]; synced: boolean; notice?: string; defaultStatus: HintDefaultStatus }> {
  const state = loadOverridesState();
  const existingIdx = state.overrides.findIndex((it) => it.questionId === item.questionId);
  const nextItem: QuestionHintItem = {
    id: existingIdx >= 0 ? state.overrides[existingIdx].id : item.id,
    questionId: item.questionId,
    hintText: existingIdx >= 0 ? state.overrides[existingIdx].hintText : item.hintText,
    status,
    source: existingIdx >= 0 ? state.overrides[existingIdx].source : item.source,
    updatedAt: Date.now(),
    updatedBy: adminUid || auth.currentUser?.uid,
  };

  // If setting back to the defaultStatus on an unedited non-admin hint, remove redundant override
  const isUnedited =
    nextItem.source !== 'admin' &&
    ((SEED_HINT_BY_QUESTION_ID.get(item.questionId)?.hintText === nextItem.hintText) ||
      (generatedHintCache.get(item.questionId)?.hintText === nextItem.hintText));

  let nextOverrides: QuestionHintItem[];
  if (isUnedited && status === state.defaultStatus) {
    nextOverrides = state.overrides.filter((it) => it.questionId !== item.questionId);
  } else if (existingIdx >= 0) {
    nextOverrides = state.overrides.map((it, idx) => (idx === existingIdx ? nextItem : it));
  } else {
    nextOverrides = [nextItem, ...state.overrides];
  }

  const nextState: StoredHintState = {
    defaultStatus: state.defaultStatus,
    overrides: nextOverrides,
  };
  writeOverridesStateLocal(nextState);
  const syncRes = await syncHintBankToFirestoreBestEffort(nextState, adminUid);
  return {
    items: buildFullHintBank(extraQuestions),
    synced: syncRes.synced,
    notice: syncRes.error,
    defaultStatus: nextState.defaultStatus,
  };
}

export async function approveHintsBatch(
  targets: QuestionHintItem[],
  adminUid?: string,
  extraQuestions: HintQuestionInput[] = []
): Promise<{ count: number; items: QuestionHintItem[]; synced: boolean; notice?: string; defaultStatus: HintDefaultStatus }> {
  const pendingTargets = targets.filter((t) => t.status !== 'approved');
  if (pendingTargets.length === 0) {
    const state = loadOverridesState();
    return {
      count: 0,
      items: buildFullHintBank(extraQuestions),
      synced: false,
      defaultStatus: state.defaultStatus,
    };
  }
  const state = loadOverridesState();
  const byQId = new Map(state.overrides.map((o) => [o.questionId, o]));
  const now = Date.now();
  const uid = adminUid || auth.currentUser?.uid;
  for (let i = 0; i < pendingTargets.length; i++) {
    const t = pendingTargets[i];
    const prev = byQId.get(t.questionId);
    const isUnedited =
      (prev ? prev.source : t.source) !== 'admin' &&
      ((SEED_HINT_BY_QUESTION_ID.get(t.questionId)?.hintText === t.hintText) ||
        (generatedHintCache.get(t.questionId)?.hintText === t.hintText));
    if (isUnedited && state.defaultStatus === 'approved') {
      byQId.delete(t.questionId);
    } else {
      byQId.set(t.questionId, {
        id: prev?.id || t.id,
        questionId: t.questionId,
        hintText: prev?.hintText || t.hintText,
        status: 'approved',
        source: prev?.source || t.source,
        updatedAt: now + i,
        updatedBy: uid,
      });
    }
  }
  const nextState: StoredHintState = {
    defaultStatus: state.defaultStatus,
    overrides: Array.from(byQId.values()),
  };
  writeOverridesStateLocal(nextState);
  const syncRes = await syncHintBankToFirestoreBestEffort(nextState, adminUid);
  return {
    count: pendingTargets.length,
    items: buildFullHintBank(extraQuestions),
    synced: syncRes.synced,
    notice: syncRes.error,
    defaultStatus: nextState.defaultStatus,
  };
}

/**
 * Switches all un-overridden prepared hints (4,421+) to `approved` or `pending`
 * in a single compact Firestore write (~100 bytes), preserving custom edits and explicit rejections.
 */
export async function setDefaultHintBankStatus(
  nextDefaultStatus: HintDefaultStatus,
  adminUid?: string,
  extraQuestions: HintQuestionInput[] = []
): Promise<{ items: QuestionHintItem[]; synced: boolean; notice?: string; defaultStatus: HintDefaultStatus }> {
  const state = loadOverridesState();
  const uid = adminUid || auth.currentUser?.uid;
  const cleanedOverrides = state.overrides
    .filter((ov) => {
      // Keep custom admin edits and explicit rejections intact
      if (ov.status === 'rejected') return true;
      if (ov.source === 'admin') return true;
      // Drop redundant overrides that now match defaultStatus
      return ov.status !== nextDefaultStatus;
    })
    .map((ov) =>
      ov.source === 'admin' && ov.status === 'pending' && nextDefaultStatus === 'approved'
        ? { ...ov, status: 'approved' as HintStatus, updatedAt: Date.now(), updatedBy: uid }
        : ov
    );
  const nextState: StoredHintState = {
    defaultStatus: nextDefaultStatus,
    overrides: cleanedOverrides,
  };
  writeOverridesStateLocal(nextState);
  const syncRes = await syncHintBankToFirestoreBestEffort(nextState, adminUid);
  return {
    items: buildFullHintBank(extraQuestions),
    synced: syncRes.synced,
    notice: syncRes.error,
    defaultStatus: nextState.defaultStatus,
  };
}

export async function deleteHintItem(
  questionId: string,
  adminUid?: string,
  extraQuestions: HintQuestionInput[] = []
): Promise<{ items: QuestionHintItem[]; synced: boolean; notice?: string; defaultStatus: HintDefaultStatus }> {
  const state = loadOverridesState();
  const nextState: StoredHintState = {
    defaultStatus: state.defaultStatus,
    overrides: state.overrides.filter((it) => it.questionId !== questionId),
  };
  writeOverridesStateLocal(nextState);
  const syncRes = await syncHintBankToFirestoreBestEffort(nextState, adminUid);
  return {
    items: buildFullHintBank(extraQuestions),
    synced: syncRes.synced,
    notice: syncRes.error,
    defaultStatus: nextState.defaultStatus,
  };
}

export async function generateMorePendingHints(
  questions: TriviaQuestion[],
  _count = 15,
  _adminUid?: string
): Promise<{ added: number; items: QuestionHintItem[]; synced: boolean; notice?: string }> {
  const bundled = await loadAllBundledQuestionsForHints();
  const items = buildFullHintBank(questions, bundled);
  return {
    added: 0,
    items,
    synced: true,
    notice: 'تم تجهيز التلميحات تلقائياً لجميع أسئلة اللعبة (بما في ذلك الأسئلة المضافة من لوحة الإدارة).',
  };
}
