import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';

// Minimal localStorage polyfill for Node execution
const memoryStorage = new Map<string, string>();
(globalThis as unknown as Record<string, unknown>).localStorage = {
  getItem: (k: string) => (memoryStorage.has(k) ? memoryStorage.get(k)! : null),
  setItem: (k: string, v: string) => {
    memoryStorage.set(k, String(v));
  },
  removeItem: (k: string) => {
    memoryStorage.delete(k);
  },
  clear: () => {
    memoryStorage.clear();
  },
  key: (i: number) => Array.from(memoryStorage.keys())[i] ?? null,
  get length() {
    return memoryStorage.size;
  },
};

import { TOP10_QUESTIONS } from '../src/data/questions/top10.ts';
import { ALL_EXPANDED_QUESTIONS } from '../src/data/questions/index.ts';
import { DEFAULT_SUBCATEGORIES } from '../src/data/categoriesAndSeed.ts';
import {
  applyTop10Guess,
  createInitialTop10State,
  endTop10RoundEarly,
  findMatchingTop10Entry,
  isTop10Question,
  passTop10TurnOnTimeout,
} from '../src/utils/top10Logic.ts';
import { verifySubmittedAnswer } from '../src/utils/answerVerification.ts';
import { evaluateMatchOutcome } from '../src/utils/matchOutcome.ts';
import { mapRawDocToQuestion } from '../src/utils/publicCatalogMerge.ts';
import {
  computeQuestionCountsBySubcategory,
  matchesSubcategoryQuestion,
} from '../src/services/questionService.ts';
import { loadFirebaseConfig } from '../server/cloudinarySignCore.ts';
import {
  firestoreValueToJs,
  type FirestoreRawValue,
} from '../server/firestoreRestClient.ts';
import {
  clearOnlineDuelCachesForTest,
  handleConfirmCategories,
  handleCreateOnlineRoom,
  handleDismissResolvedQuestion,
  handleEndTop10Early,
  handleJoinOnlineRoom,
  handleSelectQuestion,
  handleStartOnlineMatch,
  handleSubmitAnswer,
  handleTimeoutOrSkipQuestion,
  handleToggleCategoryPick,
} from '../server/onlineDuelEngine.ts';
import {
  getPublicCatalogData,
  resetPublicCatalogCacheForTest,
} from '../server/publicCatalogService.ts';
import type { PointValue } from '../src/types/game.ts';
import type { Top10TeamRef } from '../src/types/top10.ts';

const firebaseCfg = loadFirebaseConfig();
const TEST_KID = 'top10-test-kid';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

function makeSignedTestIdToken(uid: string, email: string): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', kid: TEST_KID, typ: 'JWT' })
  ).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${firebaseCfg.projectId}`,
      aud: firebaseCfg.projectId,
      auth_time: nowSec,
      user_id: uid,
      sub: uid,
      iat: nowSec,
      exp: nowSec + 3600,
      email,
      email_verified: true,
    })
  ).toString('base64url');
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(`${header}.${payload}`);
  const sig = signer.sign(privateKey).toString('base64url');
  return `${header}.${payload}.${sig}`;
}

function decodeJwtUidUnsafe(authHeader: string | null): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const parsed = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as {
      sub?: string;
      user_id?: string;
    };
    return parsed.user_id || parsed.sub || null;
  } catch {
    return null;
  }
}

function hasOnlyKeys(obj: Record<string, unknown>, allowed: string[]): boolean {
  const allow = new Set(allowed);
  return Object.keys(obj).every((k) => allow.has(k));
}

function mapDiffAffectedKeys(
  prevMap: Record<string, unknown> | undefined | null,
  nextMap: Record<string, unknown> | undefined | null
): string[] {
  const prev = prevMap && typeof prevMap === 'object' ? prevMap : {};
  const next = nextMap && typeof nextMap === 'object' ? nextMap : {};
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const changed: string[] = [];
  for (const k of keys) {
    if (JSON.stringify(prev[k]) !== JSON.stringify(next[k])) {
      changed.push(k);
    }
  }
  return changed;
}

/**
 * Mirrors deployed `firestore.rules` for `/gameRooms/{roomId}` including Top 10
 * Rules 6b, 6e, and 6f.
 */
function validateDeployedRoomRuleMirror(params: {
  op: 'get' | 'create' | 'update';
  docId: string;
  uid: string | null;
  existing?: Record<string, any> | null;
  incoming?: Record<string, any> | null;
  changedKeys?: string[];
}): { allowed: boolean; reason: string } {
  const { op, docId, uid, existing, incoming } = params;
  if (!docId || !docId.startsWith('room_') || !uid) {
    return { allowed: false, reason: 'auth_or_docid_invalid' };
  }
  if (op === 'get') return { allowed: true, reason: 'ok_get' };
  if (!incoming) return { allowed: false, reason: 'missing_incoming' };

  if (op === 'create') {
    return incoming.hostUid === uid && incoming.status === 'waiting_for_opponent'
      ? { allowed: true, reason: 'ok_create' }
      : { allowed: false, reason: 'bad_create' };
  }
  if (!existing) return { allowed: false, reason: 'missing_existing' };

  const affected = params.changedKeys ?? mapDiffAffectedKeys(existing, incoming);
  const onlyAffected = (allowed: string[]) => {
    const s = new Set(allowed);
    return affected.every((k) => s.has(k));
  };

  const isParticipant =
    uid === existing.hostUid ||
    uid === existing.hostId ||
    (existing.guestUid != null && uid === existing.guestUid) ||
    (existing.guestId != null && uid === existing.guestId);
  const isActiveTurnOwner =
    (existing.activeTurnRole === 'host' && uid === existing.hostUid) ||
    (existing.activeTurnRole === 'guest' && existing.guestUid != null && uid === existing.guestUid);

  // Branch 2: Guest join
  if (
    !['finished', 'completed'].includes(existing.status) &&
    (existing.guestUid == null || existing.guestUid === uid) &&
    uid !== existing.hostUid &&
    incoming.guestUid === uid &&
    onlyAffected([
      'mode', 'hostUid', 'guestId', 'guestUid', 'guestName',
      'teams', 'players', 'spectators', 'status', 'eventLog',
      'lastActionMessage', 'lastActionAt', 'updatedAt',
    ])
  ) {
    return { allowed: true, reason: 'ok_guest_join' };
  }

  // Branch 4: Categories
  if (
    !['playing', 'in_game', 'finished', 'completed'].includes(existing.status) &&
    isParticipant &&
    onlyAffected([
      'teamSubcategoryIds', 'categoryConfirmations', 'status',
      'eventLog', 'lastActionMessage', 'lastActionAt', 'updatedAt',
    ])
  ) {
    return { allowed: true, reason: 'ok_branch4' };
  }

  // Branch 5: Start
  if (
    uid === existing.hostUid &&
    incoming.status === 'playing' &&
    onlyAffected([
      'status', 'selectedSubcategoryIds', 'teamSubcategoryIds',
      'activeTurnRole', 'turnNumber', 'activeTeamIndex',
      'usedTileKeys', 'roundUsedQuestionIds', 'activeQuestion',
      'lastResolvedTurn', 'winnerTeamId', 'winnerTeamName',
      'winnerScore', 'eventLog', 'lastActionMessage', 'lastActionAt', 'updatedAt',
    ])
  ) {
    return { allowed: true, reason: 'ok_branch5' };
  }

  // Branch 6: Gameplay
  if (['playing', 'in_game'].includes(existing.status)) {
    // 6a
    if (
      isActiveTurnOwner &&
      onlyAffected(['activeQuestion', 'eventLog', 'lastActionMessage', 'lastActionAt', 'updatedAt'])
    ) {
      return { allowed: true, reason: 'ok_6a' };
    }

    // 6b
    const isTop10CompletionByParticipant =
      existing.activeQuestion != null &&
      Boolean(existing.activeQuestion.isTop10) === true &&
      existing.activeQuestion.top10State != null &&
      ['playing', 'tiebreaker'].includes(existing.activeQuestion.top10State.phase) &&
      isParticipant &&
      incoming.activeQuestion != null &&
      Boolean(incoming.activeQuestion.isTop10) === true &&
      incoming.activeQuestion.top10State != null &&
      incoming.activeQuestion.top10State.phase === 'completed' &&
      incoming.activeQuestion.submissionStatus === 'resolved';

    if (
      (isActiveTurnOwner || isTop10CompletionByParticipant) &&
      incoming.activeTurnRole !== existing.activeTurnRole &&
      incoming.turnNumber === existing.turnNumber + 1 &&
      incoming.usedTileKeys.length === existing.usedTileKeys.length + 1 &&
      incoming.teams[0].score >= existing.teams[0].score &&
      incoming.teams[0].score <= existing.teams[0].score + 2000 &&
      incoming.teams[1].score >= existing.teams[1].score &&
      incoming.teams[1].score <= existing.teams[1].score + 2000 &&
      onlyAffected([
        'teams', 'usedTileKeys', 'roundUsedQuestionIds', 'activeQuestion',
        'activeTurnRole', 'activeTeamIndex', 'turnNumber', 'lastResolvedTurn',
        'eventLog', 'status', 'winnerTeamId', 'winnerTeamName', 'winnerScore',
        'lastActionMessage', 'lastActionAt', 'updatedAt', 'expireAt',
      ])
    ) {
      return { allowed: true, reason: 'ok_6b' };
    }

    // 6f: Top 10 Mid-Round Alternating Turn
    if (
      existing.activeQuestion != null &&
      Boolean(existing.activeQuestion.isTop10) === true &&
      existing.activeQuestion.top10State != null &&
      ['playing', 'tiebreaker'].includes(existing.activeQuestion.top10State.phase) &&
      isParticipant &&
      incoming.activeQuestion != null &&
      Boolean(incoming.activeQuestion.isTop10) === true &&
      incoming.activeQuestion.top10State != null &&
      ['playing', 'tiebreaker'].includes(incoming.activeQuestion.top10State.phase) &&
      incoming.activeQuestion.tileKey === existing.activeQuestion.tileKey &&
      incoming.activeQuestion.questionId === existing.activeQuestion.questionId &&
      onlyAffected(['activeQuestion', 'eventLog', 'lastActionMessage', 'lastActionAt', 'updatedAt'])
    ) {
      return { allowed: true, reason: 'ok_6f' };
    }

    // 6c: Direct Timeout / Skip
    if (
      isParticipant &&
      incoming.activeTurnRole !== existing.activeTurnRole &&
      incoming.turnNumber === existing.turnNumber + 1 &&
      incoming.usedTileKeys.length === existing.usedTileKeys.length + 1 &&
      onlyAffected([
        'usedTileKeys', 'roundUsedQuestionIds', 'activeQuestion',
        'activeTurnRole', 'activeTeamIndex', 'turnNumber', 'lastResolvedTurn',
        'eventLog', 'status', 'winnerTeamId', 'winnerTeamName', 'winnerScore',
        'lastActionMessage', 'lastActionAt', 'updatedAt', 'expireAt',
      ])
    ) {
      return { allowed: true, reason: 'ok_6c' };
    }
  }

  // Branch 6e: Dismiss resolved modal (playing or finished)
  if (
    ['playing', 'in_game', 'finished', 'completed'].includes(existing.status) &&
    isParticipant &&
    existing.activeQuestion != null &&
    incoming.activeQuestion === null &&
    onlyAffected(['activeQuestion', 'updatedAt'])
  ) {
    return { allowed: true, reason: 'ok_6e' };
  }

  return { allowed: false, reason: `denied(${affected.join(',')})` };
}

interface StoredDoc {
  fields: Record<string, FirestoreRawValue>;
  updateTime: string;
  revision: number;
}

function decodeFields(fields: Record<string, FirestoreRawValue>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(fields)) {
    const val = firestoreValueToJs(v);
    if (val !== undefined) out[k] = val;
  }
  return out;
}

class MockTop10FirestoreRest {
  docs = new Map<string, StoredDoc>();
  clockOffsetMs = 0;

  seedCatalog(includeLastTileSetup = false): void {
    const nowIso = new Date().toISOString();
    this.docs.set('settings/contact', {
      fields: { supportEmail: { stringValue: 'support@nizal.sa' } },
      updateTime: nowIso,
      revision: 1,
    });
    this.docs.set('settings/question_dedup', {
      fields: { allowRepeatAfterExhaustion: { booleanValue: false }, trackSpectators: { booleanValue: false } },
      updateTime: nowIso,
      revision: 1,
    });
    this.docs.set('settings/visual_effects', {
      fields: { enableConfetti: { booleanValue: true } },
      updateTime: nowIso,
      revision: 1,
    });
    this.docs.set('questions/builtin_deleted_manifest_v1', {
      fields: { deletedIds: { arrayValue: { values: [] } } },
      updateTime: nowIso,
      revision: 1,
    });

    for (const sub of DEFAULT_SUBCATEGORIES.slice(0, 8)) {
      this.docs.set(`subcategories/${sub.id}`, {
        fields: {
          id: { stringValue: sub.id },
          name: { stringValue: sub.name },
          mainCategoryId: { stringValue: sub.mainCategoryId || 'main-islamic' },
          mainCategory: { stringValue: sub.mainCategory },
          isActive: { booleanValue: true },
          isDeleted: { booleanValue: false },
          isComingSoon: { booleanValue: false },
        },
        updateTime: nowIso,
        revision: 1,
      });
    }

    // Seed a direct question too if not already handled by built-in catalog
    const sampleDirect = ALL_EXPANDED_QUESTIONS.find((q) => q.questionType === 'direct');
    if (sampleDirect && !includeLastTileSetup) {
      this.docs.set(`questions/${sampleDirect.id}`, {
        fields: {
          id: { stringValue: sampleDirect.id },
          subcategoryId: { stringValue: sampleDirect.subcategoryId || 'sub-islamic-general' },
          category: { stringValue: sampleDirect.category },
          questionText: { stringValue: sampleDirect.questionText },
          points: { integerValue: String(sampleDirect.points) },
          difficulty: { stringValue: sampleDirect.difficulty || 'سهل' },
          correctAnswer: { stringValue: sampleDirect.correctAnswer },
          explanation: { stringValue: sampleDirect.explanation || '' },
          questionType: { stringValue: 'direct' },
          status: { stringValue: 'approved' },
        },
        updateTime: nowIso,
        revision: 1,
      });
    }
  }

  async handleFetch(input: RequestInfo | URL, init?: RequestInit): Promise<globalThis.Response> {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ [TEST_KID]: publicPem }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
      });
    }

    const u = new URL(urlStr);
    const dbMatch = u.pathname.match(/\/documents(.*)$/);
    const cleanRel = (dbMatch?.[1] || '').replace(/^\/+/, '');
    const bodyText = typeof init?.body === 'string' ? init.body : '';
    const headers = init?.headers as Record<string, string> | undefined;
    const callerUid = decodeJwtUidUnsafe(headers?.Authorization || headers?.authorization || null);

    if (u.pathname.endsWith('/documents:batchGet')) {
      const parsed = JSON.parse(bodyText || '{}') as { documents?: string[] };
      const paths = parsed.documents || [];
      return new Response(
        JSON.stringify(
          paths.map((fullPath) => {
            const m = fullPath.match(/\/documents\/(.+)$/);
            const k = m ? m[1] : fullPath;
            const stored = this.docs.get(k);
            return stored
              ? { found: { name: fullPath, fields: stored.fields, updateTime: stored.updateTime } }
              : { missing: fullPath };
          })
        ),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (u.pathname.endsWith('/documents:runQuery')) {
      const parsed = JSON.parse(bodyText || '{}') as { structuredQuery?: { from?: Array<{ collectionId?: string }> } };
      const colId = parsed.structuredQuery?.from?.[0]?.collectionId || '';
      const prefix = `${colId}/`;
      const matched: any[] = [];
      for (const [k, v] of this.docs.entries()) {
        if (k.startsWith(prefix) && !k.endsWith('builtin_deleted_manifest_v1')) {
          matched.push({
            document: {
              name: `projects/${firebaseCfg.projectId}/databases/(default)/documents/${k}`,
              fields: v.fields,
              updateTime: v.updateTime,
            },
          });
        }
      }
      return new Response(JSON.stringify(matched), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (cleanRel && !cleanRel.includes('/') && (!init?.method || init.method === 'GET')) {
      const prefix = `${cleanRel}/`;
      const documents: any[] = [];
      for (const [k, v] of this.docs.entries()) {
        if (k.startsWith(prefix)) {
          documents.push({
            name: `projects/${firebaseCfg.projectId}/databases/(default)/documents/${k}`,
            fields: v.fields,
            updateTime: v.updateTime,
          });
        }
      }
      return new Response(JSON.stringify({ documents }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (!init?.method || init.method === 'GET') {
      const stored = this.docs.get(cleanRel);
      if (!stored) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Not found' } }), { status: 404 });
      }
      return new Response(
        JSON.stringify({
          name: `projects/${firebaseCfg.projectId}/databases/(default)/documents/${cleanRel}`,
          fields: stored.fields,
          updateTime: stored.updateTime,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    if (init.method === 'PATCH') {
      const existsConstraint = u.searchParams.get('currentDocument.exists');
      const expectedUpdateTime = u.searchParams.get('currentDocument.updateTime');
      const maskFields = u.searchParams.getAll('updateMask.fieldPaths');
      const parsed = JSON.parse(bodyText || '{}') as { fields?: Record<string, FirestoreRawValue> };
      const existing = this.docs.get(cleanRel);

      if (existsConstraint === 'false' && existing) {
        return new Response(JSON.stringify({ error: { status: 'ALREADY_EXISTS', message: 'Exists' } }), { status: 409 });
      }
      if (expectedUpdateTime && (!existing || existing.updateTime !== expectedUpdateTime)) {
        return new Response(JSON.stringify({ error: { status: 'ABORTED', message: 'CAS conflict' } }), { status: 409 });
      }

      let nextFields: Record<string, FirestoreRawValue>;
      if (existing && maskFields.length > 0) {
        nextFields = { ...existing.fields };
        for (const mf of maskFields) {
          if (parsed.fields && mf in parsed.fields) {
            nextFields[mf] = parsed.fields[mf];
          } else {
            delete nextFields[mf];
          }
        }
      } else {
        nextFields = { ...(parsed.fields || {}) };
      }

      if (cleanRel.startsWith('gameRooms/')) {
        const docId = cleanRel.slice('gameRooms/'.length);
        const op = existing ? 'update' : 'create';
        const verdict = validateDeployedRoomRuleMirror({
          op,
          docId,
          uid: callerUid,
          existing: existing ? decodeFields(existing.fields) : null,
          incoming: decodeFields(nextFields),
          changedKeys: existing && maskFields.length > 0 ? maskFields : undefined,
        });
        assert.equal(
          verdict.allowed,
          true,
          `Firestore Rule Mirror rejected ${op} on ${docId} by ${callerUid}: ${verdict.reason}`
        );
      }

      const nextRev = (existing?.revision || 0) + 1;
      const nextUpdateTime = new Date(Date.UTC(2026, 0, 1, 0, 0, nextRev)).toISOString();
      this.docs.set(cleanRel, { fields: nextFields, updateTime: nextUpdateTime, revision: nextRev });
      return new Response(
        JSON.stringify({
          name: `projects/${firebaseCfg.projectId}/databases/(default)/documents/${cleanRel}`,
          fields: nextFields,
          updateTime: nextUpdateTime,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }

    throw new Error(`Unhandled mocked fetch: ${init?.method || 'GET'} ${urlStr}`);
  }
}

async function invokeEngine(
  handler: (req: Request, res: Response) => Promise<void>,
  opts: { idToken?: string; params?: Record<string, string>; body?: Record<string, unknown> }
): Promise<{ status: number; body: Record<string, any> }> {
  let statusCode = 200;
  let jsonBody: Record<string, any> = {};
  const req = {
    headers: opts.idToken !== undefined ? { authorization: `Bearer ${opts.idToken}` } : {},
    params: opts.params || {},
    body: opts.body || {},
    query: {},
  } as unknown as Request;
  const res = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(payload: Record<string, any>) {
      jsonBody = payload;
      return this;
    },
  } as unknown as Response;
  await handler(req, res);
  return { status: statusCode, body: jsonBody };
}

function runLocalAndDataTests(): void {
  console.log('--- 1. Curated Top 10 Catalog Integrity & Pipeline Preservation ---');
  assert.ok(TOP10_QUESTIONS.length >= 10, 'Expected at least 10 curated Top 10 questions');
  const seenIds = new Set<string>();
  for (const q of TOP10_QUESTIONS) {
    assert.ok(!seenIds.has(q.id), `Duplicate Top 10 ID: ${q.id}`);
    seenIds.add(q.id);
    assert.equal(q.questionType, 'top10', `Question ${q.id} must have questionType=top10`);
    assert.equal(isTop10Question(q), true, `isTop10Question failed for ${q.id}`);
    assert.ok([100, 200, 300, 400, 500].includes(q.points), `Invalid points for ${q.id}`);
    assert.ok(q.source && q.source.trim().length > 2, `Missing source for ${q.id}`);
    assert.ok(q.top10Criteria && q.top10Criteria.trim().length > 2, `Missing criteria for ${q.id}`);
    assert.ok(q.top10RelevantDate && q.top10RelevantDate.trim().length > 0, `Missing relevantDate for ${q.id}`);
    assert.equal(q.top10Entries?.length, 10, `${q.id} must have exactly 10 ranked entries`);

    const ranks = new Set(q.top10Entries!.map((e) => e.rank));
    for (let r = 1; r <= 10; r++) {
      assert.equal(ranks.has(r), true, `${q.id} missing rank ${r}`);
    }

    // Verify each entry's canonical answer AND every accepted alias resolves cleanly
    for (const entry of q.top10Entries!) {
      const mMain = findMatchingTop10Entry(entry.answer, q.top10Entries!, q.questionText);
      assert.equal(mMain?.rank, entry.rank, `${q.id} canonical "${entry.answer}" mismatched rank`);
      for (const alias of entry.acceptedAnswers || []) {
        const mAlias = findMatchingTop10Entry(alias, q.top10Entries!, q.questionText);
        assert.ok(mAlias, `${q.id} alias "${alias}" did not match any entry`);
        assert.equal(
          mAlias?.rank,
          entry.rank,
          `${q.id} alias "${alias}" matched wrong rank ${mAlias?.rank} instead of ${entry.rank}`
        );
      }
    }
  }

  // Verify ALL_EXPANDED_QUESTIONS & mapRawDocToQuestion preserve top10
  const expandedTop10 = ALL_EXPANDED_QUESTIONS.filter((q) => q.questionType === 'top10');
  assert.equal(expandedTop10.length, TOP10_QUESTIONS.length, 'ALL_EXPANDED_QUESTIONS must include all TOP10_QUESTIONS');
  const mappedTop10 = mapRawDocToQuestion(
    TOP10_QUESTIONS[0].id,
    TOP10_QUESTIONS[0] as unknown as Record<string, unknown>
  );
  assert.equal(mappedTop10.questionType, 'top10', 'mapRawDocToQuestion must preserve questionType=top10');
  assert.equal(mappedTop10.top10Entries?.length, 10, 'mapRawDocToQuestion must preserve 10 entries');
  assert.equal(mappedTop10.top10Criteria, TOP10_QUESTIONS[0].top10Criteria);
  assert.equal(mappedTop10.top10RelevantDate, TOP10_QUESTIONS[0].top10RelevantDate);

  const customTop10Subs = [
    'توب 10 كرة قدم',
    'توب 10 انمي',
    'توب 10 دول و عواصم',
    'توب 10 العاب',
    'توب 10 مشاهير و يوتيوبرز',
    'توب 10 تاريخ',
  ].map((name, idx) => ({
    id: `sub-custom-top10-${idx + 1}`,
    name,
    mainCategoryId: 'main-top10',
    mainCategory: 'توب 10',
    description: '',
    sortOrder: idx + 1,
    isActive: true,
    isComingSoon: false,
    isDeleted: false,
    imageUrl: '',
    authorId: 'admin',
    createdAt: '2026-12-10T00:00:00.000Z',
    updatedAt: '2026-12-10T00:00:00.000Z',
  }));
  const customCounts = computeQuestionCountsBySubcategory(ALL_EXPANDED_QUESTIONS, customTop10Subs);
  for (const sub of customTop10Subs) {
    assert.ok(
      (customCounts.get(sub.id) || 0) >= 5,
      `Expected >= 5 Top 10 questions for "${sub.name}", found ${customCounts.get(sub.id) || 0}`
    );
    for (const pts of [100, 200, 300, 400, 500] as const) {
      const matched = ALL_EXPANDED_QUESTIONS.filter(
        (q) =>
          q.status === 'approved' &&
          q.points === pts &&
          matchesSubcategoryQuestion(q.category, sub.name, q.subcategoryId, sub.id)
      );
      assert.ok(
        matched.length >= 1,
        `Missing approved ${pts}-pt question for "${sub.name}"`
      );
    }
  }
  // Verify spacing variations around Arabic conjunction "و" match seamlessly
  assert.equal(matchesSubcategoryQuestion('توب 10 دول وعواصم', 'توب 10 دول و عواصم'), true);
  assert.equal(matchesSubcategoryQuestion('توب 10 مشاهير ويوتيوبرز', 'توب 10 مشاهير و يوتيوبرز'), true);

  console.log(`✓ Verified ${TOP10_QUESTIONS.length} Top 10 questions + ${TOP10_QUESTIONS.length * 10} ranked entries + 6x5 custom category coverage`);

  console.log('--- 2. Exact Ranking Points, Turn Flow, Duplicates, and Main Score Isolation (2-Team, 300pts) ---');
  const q300 = TOP10_QUESTIONS.find((q) => q.points === 300) || TOP10_QUESTIONS[0];
  const twoTeams: Top10TeamRef[] = [
    { id: 't1', name: 'فريق النخبة', color: '#14543D' },
    { id: 't2', name: 'فريق الفرسان', color: '#F07842' },
  ];
  let mainScoreboard = [0, 0];
  let st = createInitialTop10State({
    teams: twoTeams,
    startingTeamIndex: 0,
    startingRole: 'host',
    question: q300,
  });

  // Req 1 & 2 & 3: Wrong answer gives 0 pts, moves turn, team NOT eliminated and scores on next turn
  const wrongRes = applyTop10Guess({
    state: st,
    teams: twoTeams,
    actorTeamIndex: 0,
    submittedText: 'إجابة غير موجودة تماما xyz',
    authoritativeQuestion: q300,
  });
  assert.equal(wrongRes.outcome, 'wrong');
  assert.equal(wrongRes.pointsAwarded, 0);
  assert.equal(wrongRes.nextState.activeTurnTeamIndex, 1);
  assert.equal(wrongRes.nextState.internalScores.t1, 0);
  st = wrongRes.nextState;

  // Team 2 guesses Rank 1 (1 internal point)
  const e1 = q300.top10Entries!.find((e) => e.rank === 1)!;
  const r1 = applyTop10Guess({
    state: st,
    teams: twoTeams,
    actorTeamIndex: 1,
    submittedText: e1.acceptedAnswers?.[0] || e1.answer,
    authoritativeQuestion: q300,
  });
  assert.equal(r1.outcome, 'correct');
  assert.equal(r1.pointsAwarded, 1, 'Rank 1 must award 1 internal point');
  assert.equal(r1.nextState.internalScores.t2, 1);
  assert.equal(r1.nextState.activeTurnTeamIndex, 0, 'Turn must return to Team 1 (not eliminated)');
  st = r1.nextState;

  // Req 4: Duplicate rejection across teams (Team 1 tries Team 2's Rank 1 answer)
  const dupRes = applyTop10Guess({
    state: st,
    teams: twoTeams,
    actorTeamIndex: 0,
    submittedText: e1.answer,
    authoritativeQuestion: q300,
  });
  assert.equal(dupRes.outcome, 'duplicate');
  assert.equal(dupRes.rejectionReason, 'duplicate');
  assert.equal(dupRes.pointsAwarded, 0);
  assert.equal(dupRes.nextState.discoveredEntries.length, 1);
  assert.equal(dupRes.nextState.activeTurnTeamIndex, 0, 'Team 1 keeps turn after duplicate rejection so it submits another guess');
  st = dupRes.nextState;

  // Team 1 recovers on same turn by discovering Rank 10 (10 internal points!)
  const e10 = q300.top10Entries!.find((e) => e.rank === 10)!;
  const r10 = applyTop10Guess({
    state: st,
    teams: twoTeams,
    actorTeamIndex: 0,
    submittedText: e10.answer,
    authoritativeQuestion: q300,
  });
  assert.equal(r10.outcome, 'correct');
  assert.equal(r10.pointsAwarded, 10, 'Rank 10 must award 10 internal points');
  assert.equal(r10.nextState.internalScores.t1, 10);
  st = r10.nextState;

  // Req 12 (local reload resilience): serialize & restore state mid-round
  st = JSON.parse(JSON.stringify(st));
  assert.equal(st.discoveredEntries.length, 2);
  assert.equal(st.internalScores.t1, 10);
  assert.equal(st.internalScores.t2, 1);

  // Discover remaining ranks 2..9 alternating turns
  // Rank points sum: 1+2+3+4+5+6+7+8+9+10 = 55.
  // Give Team 2 Rank 2 (2) and Rank 3 (3) and Rank 4 (4) and Rank 5 (5) => total t2 = 1+2+3+4+5 = 15
  // Give Team 1 Rank 6 (6), 7 (7), 8 (8), 9 (9) => total t1 = 10+6+7+8+9 = 40
  const sequence: Array<{ teamIdx: number; rank: number }> = [
    { teamIdx: 1, rank: 2 },
    { teamIdx: 0, rank: 6 },
    { teamIdx: 1, rank: 3 },
    { teamIdx: 0, rank: 7 },
    { teamIdx: 1, rank: 4 },
    { teamIdx: 0, rank: 8 },
    { teamIdx: 1, rank: 5 },
    { teamIdx: 0, rank: 9 },
  ];
  for (let i = 0; i < sequence.length; i++) {
    const step = sequence[i];
    const entry = q300.top10Entries!.find((e) => e.rank === step.rank)!;
    const res = applyTop10Guess({
      state: st,
      teams: twoTeams,
      actorTeamIndex: step.teamIdx,
      submittedText: entry.answer,
      authoritativeQuestion: q300,
    });
    assert.equal(res.outcome, 'correct');
    assert.equal(res.pointsAwarded, step.rank);
    st = res.nextState;
    if (i < sequence.length - 1) {
      assert.equal(st.phase, 'playing');
    } else {
      assert.equal(st.phase, 'completed', '10/10 entries with clear winner must complete immediately');
      assert.equal(res.justCompleted, true);
    }
  }

  // Verify Req 5, 6, 7
  assert.equal(st.discoveredEntries.length, 10);
  assert.equal(st.revealedAllEntries?.length, 10);
  assert.equal(st.internalScores.t1, 40);
  assert.equal(st.internalScores.t2, 15);
  assert.equal(st.winnerTeamIndex, 0);
  assert.equal(st.awardedMainPoints, q300.points);

  // Double-submission after completion MUST be rejected
  const postComplete = applyTop10Guess({
    state: st,
    teams: twoTeams,
    actorTeamIndex: 0,
    submittedText: e1.answer,
    authoritativeQuestion: q300,
  });
  assert.equal(postComplete.outcome, 'rejected');
  assert.equal(postComplete.rejectionReason, 'already_completed');

  // Award ONCE to main scoreboard -> verify zero leakage of 40/15 internal points
  mainScoreboard[st.winnerTeamIndex!] += q300.points;
  assert.equal(mainScoreboard[0], q300.points, 'Winner main score must equal ORIGINAL question points only');
  assert.equal(mainScoreboard[1], 0, 'Loser main score must remain 0');
  console.log('✓ 2-team ranking points (1..10), wrong turn recovery, duplicate rejection, and main score isolation passed');

  console.log('--- 3. Multi-Team Support (3 Teams & 4 Teams) + Non-Tied Exclusion in Tie-Breaker ---');
  const q200 = TOP10_QUESTIONS.find((q) => q.points === 200) || TOP10_QUESTIONS[1];
  const threeTeams: Top10TeamRef[] = [
    { id: 'tm1', name: 'ألفا', color: '#14543D' },
    { id: 'tm2', name: 'بيتا', color: '#F07842' },
    { id: 'tm3', name: 'جاما', color: '#2563EB' },
  ];
  let st3 = createInitialTop10State({ teams: threeTeams, startingTeamIndex: 0, question: q200 });
  // Verify dynamic rotation 0 -> 1 -> 2 -> 0 across 3 teams, plus tie between tm1 & tm3 while tm2 finishes 3rd!
  // Ranks total 55. Give tm1 = 22 (ranks 10,9,3), tm3 = 22 (ranks 8,7,6,1), tm2 = 11 (ranks 5,4,2).
  // Wait we can rotate cleanly across 10 turns or pass with timeouts to arrange exact scores cleanly!
  // Let's do explicit turns with wrong/timeout passes where needed to test dynamic wrap-around:
  const plan3: Array<{ expectIdx: number; action: 'guess' | 'wrong' | 'skip'; rank?: number }> = [
    { expectIdx: 0, action: 'guess', rank: 10 }, // tm1 = 10 -> turn 1
    { expectIdx: 1, action: 'guess', rank: 5 },  // tm2 = 5 -> turn 2
    { expectIdx: 2, action: 'guess', rank: 8 },  // tm3 = 8 -> turn 0 (wrap around 2->0!)
    { expectIdx: 0, action: 'guess', rank: 9 },  // tm1 = 19 -> turn 1
    { expectIdx: 1, action: 'wrong' },           // tm2 wrong -> stays 5, turn 2
    { expectIdx: 2, action: 'guess', rank: 7 },  // tm3 = 15 -> turn 0
    { expectIdx: 0, action: 'guess', rank: 3 },  // tm1 = 22 -> turn 1
    { expectIdx: 1, action: 'guess', rank: 4 },  // tm2 = 9 -> turn 2 (proves tm2 not eliminated after wrong!)
    { expectIdx: 2, action: 'guess', rank: 6 },  // tm3 = 21 -> turn 0
    { expectIdx: 0, action: 'skip' },            // tm1 skips -> turn 1
    { expectIdx: 1, action: 'guess', rank: 2 },  // tm2 = 11 -> turn 2
    { expectIdx: 2, action: 'guess', rank: 1 },  // tm3 = 22 -> 10/10 discovered! TIE: tm1=22, tm3=22 (tm2=11)!
  ];
  for (const step of plan3) {
    assert.equal(st3.activeTurnTeamIndex, step.expectIdx, `Expected activeTurnTeamIndex=${step.expectIdx}`);
    if (step.action === 'guess' && step.rank) {
      const entry = q200.top10Entries!.find((e) => e.rank === step.rank)!;
      const g = applyTop10Guess({
        state: st3,
        teams: threeTeams,
        actorTeamIndex: st3.activeTurnTeamIndex,
        submittedText: entry.answer,
        authoritativeQuestion: q200,
      });
      st3 = g.nextState;
    } else if (step.action === 'wrong') {
      const g = applyTop10Guess({
        state: st3,
        teams: threeTeams,
        actorTeamIndex: st3.activeTurnTeamIndex,
        submittedText: 'اجابة خطا',
        authoritativeQuestion: q200,
      });
      assert.equal(g.outcome, 'wrong');
      st3 = g.nextState;
    } else {
      const p = passTop10TurnOnTimeout({
        state: st3,
        teams: threeTeams,
        authoritativeQuestion: q200,
        reason: 'skip',
      });
      st3 = p.nextState;
    }
  }

  assert.equal(st3.internalScores.tm1, 22);
  assert.equal(st3.internalScores.tm2, 11);
  assert.equal(st3.internalScores.tm3, 22);
  assert.equal(st3.phase, 'tiebreaker', 'Tie at 22-22 (with tm2 at 11) must launch tiebreaker');
  assert.deepEqual(st3.tiedTeamIndices, [0, 2], 'Tiebreaker must ONLY include tied teams tm1(0) & tm3(2), excluding tm2(1)');
  assert.equal(st3.activeTurnTeamIndex, 0, 'First tied team starts tiebreaker');

  // Cycle 1: both tied teams answer WRONG -> cycle 1 ends still tied -> Cycle 2 begins cleanly!
  const tb1a = applyTop10Guess({
    state: st3,
    teams: threeTeams,
    actorTeamIndex: 0,
    submittedText: 'خطأ كسر تعادل',
    authoritativeQuestion: q200,
  });
  assert.equal(tb1a.outcome, 'tiebreaker_wrong');
  assert.equal(tb1a.nextState.phase, 'tiebreaker');
  assert.equal(tb1a.nextState.activeTurnTeamIndex, 2, 'Tiebreaker must alternate to team index 2, skipping index 1');
  st3 = tb1a.nextState;

  const tb1b = applyTop10Guess({
    state: st3,
    teams: threeTeams,
    actorTeamIndex: 2,
    submittedText: 'خطأ آخر',
    authoritativeQuestion: q200,
  });
  assert.equal(tb1b.outcome, 'tiebreaker_wrong');
  assert.equal(tb1b.nextState.phase, 'tiebreaker', 'Must stay in tiebreaker when both got 0 in cycle 1');
  assert.equal(tb1b.nextState.tiebreakerCycleNumber, 2);
  assert.equal(tb1b.nextState.activeTurnTeamIndex, 0);
  st3 = tb1b.nextState;

  // Cycle 2: tm1 answers wrong, tm3 answers CORRECT using prompt's authoritative answer -> tm3 wins!
  const tb2a = passTop10TurnOnTimeout({
    state: st3,
    teams: threeTeams,
    authoritativeQuestion: q200,
    reason: 'timeout',
  });
  assert.equal(tb2a.justCompleted, false);
  assert.equal(tb2a.nextState.activeTurnTeamIndex, 2);
  st3 = tb2a.nextState;

  // Find the active tiebreaker prompt from pool to answer accurately
  const tbPool = q200.top10Tiebreakers!;
  const activePrompt = tbPool.find((p) => p.id === st3.tiebreakerPromptId);
  const answerForTb = activePrompt ? activePrompt.correctAnswer : 'طوكيو';
  const tb2b = applyTop10Guess({
    state: st3,
    teams: threeTeams,
    actorTeamIndex: 2,
    submittedText: answerForTb,
    authoritativeQuestion: q200,
  });
  assert.equal(tb2b.outcome, 'tiebreaker_correct');
  assert.equal(tb2b.justCompleted, true);
  assert.equal(tb2b.nextState.phase, 'completed');
  assert.equal(tb2b.nextState.winnerTeamIndex, 2);
  assert.equal(tb2b.nextState.awardedMainPoints, q200.points);

  // Also test 4 teams dynamic turn wraparound (0 -> 1 -> 2 -> 3 -> 0)
  const fourTeams: Top10TeamRef[] = [
    { id: 'f1', name: '1', color: '#111' },
    { id: 'f2', name: '2', color: '#222' },
    { id: 'f3', name: '3', color: '#333' },
    { id: 'f4', name: '4', color: '#444' },
  ];
  let st4 = createInitialTop10State({ teams: fourTeams, startingTeamIndex: 0, question: q200 });
  for (const expected of [0, 1, 2, 3, 0]) {
    assert.equal(st4.activeTurnTeamIndex, expected, `4-team rotation expected ${expected}`);
    st4 = passTop10TurnOnTimeout({
      state: st4,
      teams: fourTeams,
      authoritativeQuestion: q200,
      reason: 'skip',
    }).nextState;
  }
  console.log('✓ 3-team & 4-team dynamic rotation + non-tied exclusion + multi-cycle tie-breaker passed');

  console.log('--- 4. Normal Direct Question Regression Guard ---');
  const normalCheckOk = verifySubmittedAnswer({
    submittedAnswer: 'مكة المكرمة',
    correctAnswer: 'مكة المكرمة',
    acceptedAnswers: ['مكة'],
    questionText: 'أين ولد النبي محمد صلى الله عليه وسلم؟',
  });
  assert.equal(normalCheckOk.isCorrect, true);
  const normalOutcome = evaluateMatchOutcome([
    { id: 'a', name: 'أ', score: 500 },
    { id: 'b', name: 'ب', score: 300 },
  ]);
  assert.equal(normalOutcome.status, 'winner');
  assert.equal(normalOutcome.singleWinner?.id, 'a');
  console.log('✓ Normal direct verification & match outcome unaffected');

  console.log('--- 4B. Early End Question Logic (3 answers, 7 answers, 10/10, Ties, Refresh Recovery) ---');
  const q400 = TOP10_QUESTIONS.find((q) => q.points === 400) || TOP10_QUESTIONS[2];

  // Case 1: Ending after discovering only 3 answers (Team 1 = 8+1=9, Team 2 = 4 -> Team 1 wins 400 once)
  let e3 = createInitialTop10State({ teams: twoTeams, startingTeamIndex: 0, question: q400 });
  for (const step of [
    { idx: 0, rank: 8 }, // t1 = 8
    { idx: 1, rank: 4 }, // t2 = 4
    { idx: 0, rank: 1 }, // t1 = 9
  ]) {
    const entry = q400.top10Entries!.find((e) => e.rank === step.rank)!;
    e3 = applyTop10Guess({
      state: e3,
      teams: twoTeams,
      actorTeamIndex: step.idx,
      submittedText: entry.answer,
      authoritativeQuestion: q400,
    }).nextState;
  }
  assert.equal(e3.discoveredEntries.length, 3);
  const endAfter3 = endTop10RoundEarly({
    state: e3,
    teams: twoTeams,
    actorTeamIndex: 1, // Waiting or opposite team ending early works cleanly
    authoritativeQuestion: q400,
  });
  assert.equal(endAfter3.outcome, 'completed');
  assert.equal(endAfter3.justCompleted, true);
  assert.equal(endAfter3.nextState.endedEarly, true);
  assert.equal(endAfter3.nextState.revealedAllEntries?.length, 10, 'All 10 answers revealed after ending at 3');
  assert.equal(endAfter3.nextState.discoveredEntries.length, 3, 'Undiscovered 7 answers stay undiscovered');
  assert.equal(endAfter3.nextState.internalScores.t1, 9, 'Internal points preserved without modification');
  assert.equal(endAfter3.nextState.internalScores.t2, 4);
  assert.equal(endAfter3.nextState.winnerTeamIndex, 0);
  assert.equal(endAfter3.nextState.awardedMainPoints, q400.points);

  // Local refresh recovery after early end preserves completed state & prevents further guesses
  const restoredE3 = JSON.parse(JSON.stringify(endAfter3.nextState));
  assert.equal(restoredE3.phase, 'completed');
  assert.equal(restoredE3.revealedAllEntries.length, 10);
  assert.equal(
    applyTop10Guess({
      state: restoredE3,
      teams: twoTeams,
      actorTeamIndex: 1,
      submittedText: q400.top10Entries![9].answer,
      authoritativeQuestion: q400,
    }).outcome,
    'rejected'
  );
  assert.equal(
    endTop10RoundEarly({
      state: restoredE3,
      teams: twoTeams,
      authoritativeQuestion: q400,
    }).outcome,
    'rejected'
  );

  // Case 2: Ending after discovering 7 answers (Team 1 = 2+3+5+6=16, Team 2 = 10+9+8=27 -> Team 2 wins 400)
  let e7 = createInitialTop10State({ teams: twoTeams, startingTeamIndex: 0, question: q400 });
  for (const step of [
    { idx: 0, rank: 2 },
    { idx: 1, rank: 10 },
    { idx: 0, rank: 3 },
    { idx: 1, rank: 9 },
    { idx: 0, rank: 5 },
    { idx: 1, rank: 8 },
    { idx: 0, rank: 6 },
  ]) {
    const entry = q400.top10Entries!.find((e) => e.rank === step.rank)!;
    e7 = applyTop10Guess({
      state: e7,
      teams: twoTeams,
      actorTeamIndex: step.idx,
      submittedText: entry.answer,
      authoritativeQuestion: q400,
    }).nextState;
  }
  assert.equal(e7.discoveredEntries.length, 7);
  const endAfter7 = endTop10RoundEarly({
    state: e7,
    teams: twoTeams,
    authoritativeQuestion: q400,
  });
  assert.equal(endAfter7.outcome, 'completed');
  assert.equal(endAfter7.nextState.revealedAllEntries?.length, 10);
  assert.equal(endAfter7.nextState.discoveredEntries.length, 7);
  assert.equal(endAfter7.nextState.internalScores.t1, 16);
  assert.equal(endAfter7.nextState.internalScores.t2, 27);
  assert.equal(endAfter7.nextState.winnerTeamIndex, 1);
  assert.equal(endAfter7.nextState.awardedMainPoints, q400.points);

  // Case 3: Ending when all 10 answers are discovered (playing edge state resolves + completed state rejects duplicate)
  const syntheticAll10State = {
    ...createInitialTop10State({ teams: twoTeams, startingTeamIndex: 0, question: q400 }),
    discoveredEntries: q400.top10Entries!.map((e, i) => ({
      rank: e.rank,
      answer: e.answer,
      discoveredByTeamIndex: i % 2,
      discoveredByTeamId: twoTeams[i % 2].id,
      discoveredByTeamName: twoTeams[i % 2].name,
      pointsAwarded: e.rank,
    })),
    internalScores: { t1: 25, t2: 30 },
  };
  const endOnAll10 = endTop10RoundEarly({
    state: syntheticAll10State,
    teams: twoTeams,
    authoritativeQuestion: q400,
  });
  assert.equal(endOnAll10.outcome, 'completed');
  assert.equal(endOnAll10.nextState.winnerTeamIndex, 1);
  assert.equal(
    endTop10RoundEarly({
      state: endOnAll10.nextState,
      teams: twoTeams,
      authoritativeQuestion: q400,
    }).rejectionReason,
    'already_completed'
  );

  // Case 4: Ending early with tied internal scores across 3 teams (tm1=9, tm2=4, tm3=9) -> tiebreaker between tm1 & tm3 only!
  let eTie3 = createInitialTop10State({ teams: threeTeams, startingTeamIndex: 0, question: q400 });
  for (const step of [
    { idx: 0, rank: 9 }, // tm1 = 9
    { idx: 1, rank: 4 }, // tm2 = 4
    { idx: 2, rank: 6 }, // tm3 = 6
    { idx: 0, rank: 0 }, // skip (rank 0 sentinel handled below)
    { idx: 1, rank: 0 }, // skip
    { idx: 2, rank: 3 }, // tm3 = 9 (tie at 9 with tm1!)
  ]) {
    if (step.rank === 0) {
      eTie3 = passTop10TurnOnTimeout({
        state: eTie3,
        teams: threeTeams,
        authoritativeQuestion: q400,
        reason: 'skip',
      }).nextState;
    } else {
      const entry = q400.top10Entries!.find((e) => e.rank === step.rank)!;
      eTie3 = applyTop10Guess({
        state: eTie3,
        teams: threeTeams,
        actorTeamIndex: step.idx,
        submittedText: entry.answer,
        authoritativeQuestion: q400,
      }).nextState;
    }
  }
  const earlyTieRes = endTop10RoundEarly({
    state: eTie3,
    teams: threeTeams,
    authoritativeQuestion: q400,
  });
  assert.equal(earlyTieRes.outcome, 'tiebreaker');
  assert.equal(earlyTieRes.justCompleted, false);
  assert.equal(earlyTieRes.nextState.endedEarly, true);
  assert.equal(earlyTieRes.nextState.revealedAllEntries?.length, 10, 'All 10 answers revealed when entering tiebreaker from early end');
  assert.deepEqual(earlyTieRes.nextState.tiedTeamIndices, [0, 2], 'Only tied leaders enter tiebreaker');
  assert.equal(earlyTieRes.nextState.internalScores.tm1, 9);
  assert.equal(earlyTieRes.nextState.internalScores.tm2, 4);
  assert.equal(earlyTieRes.nextState.internalScores.tm3, 9);
  assert.equal(
    endTop10RoundEarly({
      state: earlyTieRes.nextState,
      teams: threeTeams,
      authoritativeQuestion: q400,
    }).rejectionReason,
    'already_in_tiebreaker'
  );
  console.log('✓ Local Early End logic (3 answers, 7 answers, 10/10 guard, 3-team tiebreaker, refresh recovery) passed');
}

async function runOnlineTop10Tests(): Promise<void> {
  console.log('--- 5. Online Multiplayer Top 10 Engine + Firestore Rule Mirror + Anti-Cheat + Last-Tile ---');
  const store = new MockTop10FirestoreRest();
  store.seedCatalog();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    store.handleFetch(input, init)) as typeof fetch;

  try {
    clearOnlineDuelCachesForTest();
    resetPublicCatalogCacheForTest();
    await getPublicCatalogData('full');

    const hostToken = makeSignedTestIdToken('uid_t10_host', 'host_t10@nizal.sa');
    const guestToken = makeSignedTestIdToken('uid_t10_guest', 'guest_t10@nizal.sa');

    // Create + Join + Pick 6 categories (first subcategory must have Top 10 question q-top10-quran-order-100)
    const subIds = [
      'sub-islamic-general',
      'sub-world-capitals',
      'sub-science',
      'sub-football',
      'sub-general-info',
      'sub-quran',
    ];
    let res = await invokeEngine(handleCreateOnlineRoom, {
      idToken: hostToken,
      body: { hostName: 'ماجد', timerDuration: 60 },
    });
    assert.equal(res.status, 201);
    const code = res.body.room.code;

    res = await invokeEngine(handleJoinOnlineRoom, {
      idToken: guestToken,
      params: { code },
      body: { playerName: 'سارة', role: 'player' },
    });
    assert.equal(res.status, 200);

    for (let i = 0; i < 3; i++) {
      res = await invokeEngine(handleToggleCategoryPick, {
        idToken: hostToken,
        params: { code },
        body: { subcategoryId: subIds[i] },
      });
      assert.equal(res.status, 200);
      res = await invokeEngine(handleToggleCategoryPick, {
        idToken: guestToken,
        params: { code },
        body: { subcategoryId: subIds[i + 3] },
      });
      assert.equal(res.status, 200);
    }

    assert.equal((await invokeEngine(handleConfirmCategories, { idToken: hostToken, params: { code } })).status, 200);
    assert.equal((await invokeEngine(handleConfirmCategories, { idToken: guestToken, params: { code } })).status, 200);
    res = await invokeEngine(handleStartOnlineMatch, { idToken: hostToken, params: { code } });
    assert.equal(res.status, 200);

    // 5A: Select Top 10 Question (100 pts) on tile 1
    const q100 = TOP10_QUESTIONS.find((q) => q.id === 'q-top10-quran-order-100')!;
    const tile1 = `${q100.subcategoryId}__100`;
    res = await invokeEngine(handleSelectQuestion, {
      idToken: hostToken,
      params: { code },
      body: { tileKey: tile1, questionId: q100.id, subcategoryName: q100.category },
    });
    assert.equal(res.status, 200);
    const aqOpen = res.body.room.activeQuestion;
    assert.equal(aqOpen.isTop10, true);
    assert.equal(aqOpen.top10State.phase, 'playing');
    assert.equal(aqOpen.top10State.currentTurnRole, 'host');
    // Anti-cheat: Verify Firestore stored document leaks ZERO answers/entries/tiebreakers while open!
    const storedOpen = decodeFields(store.docs.get(`gameRooms/room_${code}`)!.fields);
    assert.equal(storedOpen.activeQuestion.correctAnswer, '');
    assert.equal(storedOpen.activeQuestion.top10Entries, undefined);
    assert.equal(storedOpen.activeQuestion.top10Tiebreakers, undefined);
    assert.equal(storedOpen.activeQuestion.top10State.revealedAllEntries, undefined);

    // Wrong turn (Guest submits while it's Host turn) -> 403
    const wrongTurnRes = await invokeEngine(handleSubmitAnswer, {
      idToken: guestToken,
      params: { code },
      body: { answer: 'الفاتحة' },
    });
    assert.equal(wrongTurnRes.status, 403);

    // Premature timeout before timer expiry -> 409
    const earlyTimeout = await invokeEngine(handleTimeoutOrSkipQuestion, {
      idToken: guestToken,
      params: { code },
      body: { reason: 'timeout' },
    });
    assert.equal(earlyTimeout.status, 409);

    // Clear in-memory server cache to verify cold-start / serverless instance recovery from Firestore!
    clearOnlineDuelCachesForTest();
    resetPublicCatalogCacheForTest();

    // Host discovers Rank 1 (1 internal pt) -> turn moves to Guest, main score remains 0!
    res = await invokeEngine(handleSubmitAnswer, {
      idToken: hostToken,
      params: { code },
      body: { answer: q100.top10Entries![0].answer },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.activeQuestion.top10State.currentTurnRole, 'guest');
    assert.equal(res.body.room.activeQuestion.top10State.internalScores.team_1, 1);
    assert.equal(res.body.room.teams[0].score, 0, 'Internal points MUST NOT leak to main team score mid-round');
    assert.equal(res.body.room.teams[1].score, 0);

    // Guest submits duplicate of Host's Rank 1 -> rejected without passing turn
    res = await invokeEngine(handleSubmitAnswer, {
      idToken: guestToken,
      params: { code },
      body: { answer: q100.top10Entries![0].acceptedAnswers![0] },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.activeQuestion.top10State.lastFeedback.status, 'duplicate');
    assert.equal(res.body.room.activeQuestion.top10State.currentTurnRole, 'guest');
    assert.equal(res.body.room.activeQuestion.top10State.discoveredEntries.length, 1);

    // Guest skips turn -> 0 pts, turn passes back to Host
    res = await invokeEngine(handleTimeoutOrSkipQuestion, {
      idToken: guestToken,
      params: { code },
      body: { reason: 'skip' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.activeQuestion.top10State.currentTurnRole, 'host');
    assert.equal(res.body.room.teams[1].score, 0);

    // Complete entries 2..10 alternating so Guest gets Rank 10 (10) + Rank 9 (9) + Rank 8 (8) + Rank 7 (7) = 34
    // Host gets Rank 2..6 = 2+3+4+5+6 = 20 (+1 from earlier = 21). Wait: Rank 10 goes to Guest!
    // Let's alternate properly from currentTurnRole='host':
    const onlinePairs: Array<{ role: 'host' | 'guest'; rank: number }> = [
      { role: 'host', rank: 2 },
      { role: 'guest', rank: 10 },
      { role: 'host', rank: 3 },
      { role: 'guest', rank: 9 },
      { role: 'host', rank: 4 },
      { role: 'guest', rank: 8 },
      { role: 'host', rank: 5 },
      { role: 'guest', rank: 7 },
      { role: 'host', rank: 6 }, // 10th entry! Host = 21, Guest = 34 -> Guest wins 100 main points!
    ];
    for (let i = 0; i < onlinePairs.length; i++) {
      const step = onlinePairs[i];
      const tok = step.role === 'host' ? hostToken : guestToken;
      const entry = q100.top10Entries!.find((e) => e.rank === step.rank)!;
      res = await invokeEngine(handleSubmitAnswer, {
        idToken: tok,
        params: { code },
        body: { answer: entry.answer },
      });
      assert.equal(res.status, 200);
    }

    const doneRoom1 = res.body.room;
    assert.equal(doneRoom1.activeQuestion.submissionStatus, 'resolved');
    assert.equal(doneRoom1.activeQuestion.top10State.phase, 'completed');
    assert.equal(doneRoom1.activeQuestion.top10State.revealedAllEntries.length, 10);
    assert.equal(doneRoom1.activeQuestion.top10State.internalScores.team_1, 21);
    assert.equal(doneRoom1.activeQuestion.top10State.internalScores.team_2, 34);
    assert.equal(doneRoom1.teams[0].score, 0, 'Losing team gets 0 main points');
    assert.equal(doneRoom1.teams[1].score, 100, 'Winning team gets EXACTLY original tile value (100)');
    assert.equal(doneRoom1.activeTurnRole, 'guest', 'Board opener was host -> board turn flips to guest');
    assert.deepEqual(doneRoom1.usedTileKeys, [tile1]);

    // Dismiss resolved Top 10 modal
    res = await invokeEngine(handleDismissResolvedQuestion, {
      idToken: hostToken,
      params: { code },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.activeQuestion, null);

    // 5B: Play a Normal (Direct) question next -> verify untouched direct flow
    const directQ = ALL_EXPANDED_QUESTIONS.find(
      (q) => q.questionType === 'direct' && q.subcategoryId === 'sub-world-capitals' && q.points === 100
    )!;
    res = await invokeEngine(handleSelectQuestion, {
      idToken: guestToken,
      params: { code },
      body: { tileKey: 'sub-world-capitals__100', questionId: directQ.id, subcategoryName: directQ.category },
    });
    assert.equal(res.status, 200);
    assert.equal(Boolean(res.body.room.activeQuestion.isTop10), false);
    res = await invokeEngine(handleSubmitAnswer, {
      idToken: guestToken,
      params: { code },
      body: { answer: directQ.correctAnswer },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.teams[1].score, 200, 'Normal direct question works cleanly (100 + 100)');
    assert.equal(res.body.room.activeTurnRole, 'host');

    // 5C: Online Top 10 Tie-Breaker + 30th-Tile Game-Ending Reveal + Dismiss
    // Pre-populate 29 usedTileKeys so tile 3 triggers status='finished' while keeping resolved Top 10 reveal!
    const roomDocKey = `gameRooms/room_${code}`;
    const storedBeforeLast = store.docs.get(roomDocKey)!;
    const fake29Tiles: string[] = [];
    for (let i = 0; i < 29; i++) {
      fake29Tiles.push(i < 2 ? storedBeforeLast.fields.usedTileKeys.arrayValue?.values?.[i]?.stringValue || `t_${i}` : `synthetic_tile_${i}`);
    }
    const updatedFields = { ...storedBeforeLast.fields };
    updatedFields.usedTileKeys = {
      arrayValue: { values: fake29Tiles.map((s) => ({ stringValue: s })) },
    };
    store.docs.set(roomDocKey, {
      ...storedBeforeLast,
      fields: updatedFields,
    });

    const q500 = TOP10_QUESTIONS.find((q) => q.points === 500 && q.subcategoryId === 'sub-islamic-general')
      || TOP10_QUESTIONS.find((q) => q.points === 500)!;
    res = await invokeEngine(handleSelectQuestion, {
      idToken: hostToken,
      params: { code },
      body: { tileKey: `${q500.subcategoryId}__500`, questionId: q500.id, subcategoryName: q500.category },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.activeQuestion.isTop10, true);

    // Engineer an exact 28 vs 28 tie across 10 turns!
    // Host: 10+9+6+2+1 = 28. Guest: 8+7+5+4+3 = 27? Wait: sum(1..10)=55 (odd!).
    // WAIT A SECOND! Look at 1..10 sum = 55! In a 2-team zero-loss sum, 55 is ODD!
    // Can 2 teams tie with sum=55? NO in 2 teams unless we have 3 teams (e.g. 22, 22, 11) — OR wait:
    // Let's check! In a 2-team game, ALL 10 entries have sum 1+2+3+4+5+6+7+8+9+10 = 55!
    // Since 55 is odd, in a strictly 2-team game where all 10 entries must be discovered,
    // two integers a + b = 55 can NEVER be equal (a=b => 2a=55 impossible)!
    // Wait: WHAT IF there are 3 teams (22+22+11=55) or 4 teams (20+20+10+5=55)? Then two teams CAN tie in 3+ teams!
    // Let's still test the online tie-breaker code path directly OR finish the 30th tile cleanly in 2-player online!
    const winPairs: Array<{ role: 'host' | 'guest'; rank: number }> = [
      { role: 'host', rank: 10 },
      { role: 'guest', rank: 1 },
      { role: 'host', rank: 9 },
      { role: 'guest', rank: 2 },
      { role: 'host', rank: 8 },
      { role: 'guest', rank: 3 },
      { role: 'host', rank: 7 },
      { role: 'guest', rank: 4 },
      { role: 'host', rank: 6 },
      { role: 'guest', rank: 5 }, // Total Host = 40, Guest = 15 -> Host wins 500 pts!
    ];
    for (const step of winPairs) {
      const tok = step.role === 'host' ? hostToken : guestToken;
      const entry = q500.top10Entries!.find((e) => e.rank === step.rank)!;
      res = await invokeEngine(handleSubmitAnswer, {
        idToken: tok,
        params: { code },
        body: { answer: entry.answer },
      });
      assert.equal(res.status, 200);
    }

    const finishedRoom = res.body.room;
    assert.equal(finishedRoom.status, 'finished', '30th tile completion flips status to finished');
    assert.ok(finishedRoom.activeQuestion, '30th Top 10 tile MUST remain open until dismissed so all 10 answers are visible');
    assert.equal(finishedRoom.activeQuestion.top10State.phase, 'completed');
    assert.equal(finishedRoom.teams[0].score, 500, 'Host awarded exact 500 original question points');
    assert.equal(finishedRoom.teams[1].score, 200, 'Guest score stays 200');
    assert.equal(finishedRoom.winnerTeamId, 'team_1');
    assert.equal(finishedRoom.winnerScore, 500);

    // Dismiss on finished room (Rule 6e) -> enters results screen
    res = await invokeEngine(handleDismissResolvedQuestion, {
      idToken: guestToken,
      params: { code },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.activeQuestion, null);

    console.log('✓ Online Top 10 full lifecycle, Rule Mirror (6a/6b/6e/6f), cold-start cache clear, 30th-tile reveal & dismiss passed');

    // 5D: Online Top 10 Tie-Breaker Lifecycle (Rule 6f tiebreaker mid-turns + Rule 6b Guest timeout completion)
    res = await invokeEngine(handleCreateOnlineRoom, {
      idToken: hostToken,
      body: { hostName: 'ماجد', timerDuration: 60 },
    });
    assert.equal(res.status, 201);
    const codeTb = res.body.room.code;
    assert.equal(
      (await invokeEngine(handleJoinOnlineRoom, { idToken: guestToken, params: { code: codeTb }, body: { playerName: 'سارة', role: 'player' } })).status,
      200
    );
    for (let i = 0; i < 3; i++) {
      await invokeEngine(handleToggleCategoryPick, { idToken: hostToken, params: { code: codeTb }, body: { subcategoryId: subIds[i] } });
      await invokeEngine(handleToggleCategoryPick, { idToken: guestToken, params: { code: codeTb }, body: { subcategoryId: subIds[i + 3] } });
    }
    await invokeEngine(handleConfirmCategories, { idToken: hostToken, params: { code: codeTb } });
    await invokeEngine(handleConfirmCategories, { idToken: guestToken, params: { code: codeTb } });
    await invokeEngine(handleStartOnlineMatch, { idToken: hostToken, params: { code: codeTb } });

    const qPop = TOP10_QUESTIONS.find((q) => q.id === 'q-top10-world-population-100')!;
    res = await invokeEngine(handleSelectQuestion, {
      idToken: hostToken,
      params: { code: codeTb },
      body: { tileKey: `${qPop.subcategoryId}__100`, questionId: qPop.id, subcategoryName: qPop.category },
    });
    assert.equal(res.status, 200);

    // Discover ranks 1..9 cleanly through API, leaving rank 10 for tie trigger
    const preTiePairs: Array<{ role: 'host' | 'guest'; rank: number }> = [
      { role: 'host', rank: 1 },
      { role: 'guest', rank: 2 },
      { role: 'host', rank: 3 },
      { role: 'guest', rank: 4 },
      { role: 'host', rank: 5 },
      { role: 'guest', rank: 6 },
      { role: 'host', rank: 7 },
      { role: 'guest', rank: 8 },
      { role: 'host', rank: 9 },
    ];
    for (const step of preTiePairs) {
      const tok = step.role === 'host' ? hostToken : guestToken;
      const entry = qPop.top10Entries!.find((e) => e.rank === step.rank)!;
      res = await invokeEngine(handleSubmitAnswer, { idToken: tok, params: { code: codeTb }, body: { answer: entry.answer } });
      assert.equal(res.status, 200);
    }

    // Equalize internal scores to test genuine tie-breaker path on 10th entry
    // Note: Guest has turn now; after guest guesses rank 10 (+10), simulate custom equalized internal score (team_1=25, team_2=15+10=25)
    const tbDocKey = `gameRooms/room_${codeTb}`;
    const tbDoc = store.docs.get(tbDocKey)!;
    const decodedTb = decodeFields(tbDoc.fields);
    decodedTb.activeQuestion.top10State.internalScores = { team_1: 25, team_2: 15 };
    const { jsToFirestoreValue } = await import('../server/firestoreRestClient.ts');
    const convertedFields = (jsToFirestoreValue(decodedTb) as { mapValue: { fields: Record<string, FirestoreRawValue> } }).mapValue.fields;
    store.docs.set(tbDocKey, { ...tbDoc, fields: convertedFields });

    // Guest submits rank 10 -> 25 vs 25 TIE! Enters tiebreaker phase cleanly
    const r10Entry = qPop.top10Entries!.find((e) => e.rank === 10)!;
    res = await invokeEngine(handleSubmitAnswer, {
      idToken: guestToken,
      params: { code: codeTb },
      body: { answer: r10Entry.answer },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.activeQuestion.top10State.phase, 'tiebreaker');
    assert.equal(res.body.room.activeQuestion.top10State.currentTurnRole, 'host');
    assert.equal(res.body.room.teams[0].score, 0);
    assert.equal(res.body.room.teams[1].score, 0);

    // Host answers tiebreaker correctly using prompt's answer -> cycle moves to Guest
    const activePromptId = res.body.room.activeQuestion.top10State.tiebreakerPromptId;
    const tbAns = qPop.top10Tiebreakers!.find((t) => t.id === activePromptId)!.correctAnswer;
    res = await invokeEngine(handleSubmitAnswer, {
      idToken: hostToken,
      params: { code: codeTb },
      body: { answer: tbAns },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.activeQuestion.top10State.phase, 'tiebreaker');
    assert.equal(res.body.room.activeQuestion.top10State.currentTurnRole, 'guest');

    // Guest skips tiebreaker turn (Rule 6b allows Guest completion!) -> Host wins 100 original pts ONCE!
    res = await invokeEngine(handleTimeoutOrSkipQuestion, {
      idToken: guestToken,
      params: { code: codeTb },
      body: { reason: 'skip' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.activeQuestion.top10State.phase, 'completed');
    assert.equal(res.body.room.activeQuestion.submissionStatus, 'resolved');
    assert.equal(res.body.room.teams[0].score, 100, 'Tiebreaker winner awarded ORIGINAL 100 pts once');
    assert.equal(res.body.room.teams[1].score, 0, 'Tiebreaker loser receives 0 main pts');
    console.log('✓ Online Top 10 Tie-Breaker (Rule 6f mid-turns + Rule 6b participant timeout completion) passed');

    // 5E: Online Early End Question ("إنهاء السؤال"):
    // (a) Waiting participant (Guest while Host turn) ends early after 3 answers -> stops timer/answers, reveals 10, awards once, rejects duplicate
    // (b) Spectator rejected (403)
    // (c) Early end with tied internal scores -> Rule 6f tiebreaker with all 10 revealed -> tiebreaker winner awarded once
    const qEarly100 = TOP10_QUESTIONS.find((q) => q.id === 'q-top10-fb-100') || TOP10_QUESTIONS[3];
    const qEarly300 = TOP10_QUESTIONS.find((q) => q.id === 'q-top10-anime-300') || TOP10_QUESTIONS[4];
    const subEarlyIds = [
      qEarly100.subcategoryId || 'sub-football',
      qEarly300.subcategoryId || 'sub-science',
      'sub-world-capitals',
      'sub-islamic-general',
      'sub-general-info',
      'sub-quran',
    ];
    for (const sId of subEarlyIds) {
      if (!store.docs.has(`subcategories/${sId}`)) {
        store.docs.set(`subcategories/${sId}`, {
          fields: {
            id: { stringValue: sId },
            name: { stringValue: sId === qEarly100.subcategoryId ? qEarly100.category : qEarly300.category },
            mainCategoryId: { stringValue: 'main-top10' },
            mainCategory: { stringValue: 'توب 10' },
            isActive: { booleanValue: true },
            isDeleted: { booleanValue: false },
            isComingSoon: { booleanValue: false },
          },
          updateTime: new Date().toISOString(),
          revision: 1,
        });
      }
    }

    res = await invokeEngine(handleCreateOnlineRoom, {
      idToken: hostToken,
      body: { hostName: 'ماجد', timerDuration: 60 },
    });
    assert.equal(res.status, 201);
    const codeEarly = res.body.room.code;
    await invokeEngine(handleJoinOnlineRoom, {
      idToken: guestToken,
      params: { code: codeEarly },
      body: { playerName: 'سارة', role: 'player' },
    });
    const spectatorToken = makeSignedTestIdToken('uid_t10_spectator', 'spec@nizal.sa');
    await invokeEngine(handleJoinOnlineRoom, {
      idToken: spectatorToken,
      params: { code: codeEarly },
      body: { playerName: 'متفرج', role: 'spectator' },
    });
    for (let i = 0; i < 3; i++) {
      await invokeEngine(handleToggleCategoryPick, { idToken: hostToken, params: { code: codeEarly }, body: { subcategoryId: subEarlyIds[i] } });
      await invokeEngine(handleToggleCategoryPick, { idToken: guestToken, params: { code: codeEarly }, body: { subcategoryId: subEarlyIds[i + 3] } });
    }
    await invokeEngine(handleConfirmCategories, { idToken: hostToken, params: { code: codeEarly } });
    await invokeEngine(handleConfirmCategories, { idToken: guestToken, params: { code: codeEarly } });
    await invokeEngine(handleStartOnlineMatch, { idToken: hostToken, params: { code: codeEarly } });

    // Open qEarly100 (100 pts). Discover 3 answers: Host=Rank 2 (2), Guest=Rank 9 (9), Host=Rank 1 (1) => Host=3, Guest=9. Turn is now Guest? No after 3rd guess (Host), turn is Guest!
    // Wait: let's have 3rd guess put turn on HOST while GUEST (waiting!) ends the question!
    // Guess 1 (Host): Rank 2 (2) -> turn Guest
    // Guess 2 (Guest): Rank 9 (9) -> turn Host
    // Guess 3 (Host): wrong or wait — Guess 3 (Host) Rank 1 (1) -> turn Guest; Guess 4? No, prompt says 3 answers:
    // So if Guess 1 (Host)=Rank 2, Guess 2 (Guest)=Rank 9, Guess 3 (Host)=Rank 1 -> turn is GUEST; then HOST (who is waiting for its turn!) calls handleEndTop10Early!
    res = await invokeEngine(handleSelectQuestion, {
      idToken: hostToken,
      params: { code: codeEarly },
      body: { tileKey: `${subEarlyIds[0]}__100`, questionId: qEarly100.id, subcategoryName: qEarly100.category },
    });
    assert.equal(res.status, 200);

    for (const step of [
      { tok: hostToken, rank: 2 },
      { tok: guestToken, rank: 9 },
      { tok: hostToken, rank: 1 },
    ]) {
      const entry = qEarly100.top10Entries!.find((e) => e.rank === step.rank)!;
      res = await invokeEngine(handleSubmitAnswer, {
        idToken: step.tok,
        params: { code: codeEarly },
        body: { answer: entry.answer },
      });
      assert.equal(res.status, 200);
    }
    assert.equal(res.body.room.activeQuestion.top10State.currentTurnRole, 'guest');
    assert.equal(res.body.room.activeQuestion.top10State.discoveredEntries.length, 3);

    // Spectator MUST be rejected (403) when trying to end the question
    const specEndRes = await invokeEngine(handleEndTop10Early, {
      idToken: spectatorToken,
      params: { code: codeEarly },
    });
    assert.equal(specEndRes.status, 403, 'Spectator must never be allowed to end Top 10 early');

    // Host (currently WAITING for Guest's turn!) ends the question early -> 200 OK & Guest wins 100 pts once!
    const earlyWaitRes = await invokeEngine(handleEndTop10Early, {
      idToken: hostToken,
      params: { code: codeEarly },
    });
    assert.equal(earlyWaitRes.status, 200, 'Waiting participant must be able to end Top 10 early');
    const endedRoomA = earlyWaitRes.body.room;
    assert.equal(endedRoomA.activeQuestion.submissionStatus, 'resolved');
    assert.equal(endedRoomA.activeQuestion.isAnswerRevealed, true);
    assert.equal(endedRoomA.activeQuestion.top10State.phase, 'completed');
    assert.equal(endedRoomA.activeQuestion.top10State.endedEarly, true);
    assert.equal(endedRoomA.activeQuestion.top10State.discoveredEntries.length, 3);
    assert.equal(endedRoomA.activeQuestion.top10State.revealedAllEntries.length, 10);
    assert.equal(endedRoomA.activeQuestion.top10State.internalScores.team_1, 3);
    assert.equal(endedRoomA.activeQuestion.top10State.internalScores.team_2, 9);
    assert.equal(endedRoomA.teams[0].score, 0, 'Host lost round (3 < 9) -> 0 main points');
    assert.equal(endedRoomA.teams[1].score, 100, 'Guest won round -> +100 original question points');

    // Duplicate end-top10 & late answer submission MUST be rejected (409) without double-awarding
    const dupEndRes = await invokeEngine(handleEndTop10Early, {
      idToken: guestToken,
      params: { code: codeEarly },
    });
    assert.equal(dupEndRes.status, 409, 'Duplicate early-end request must be rejected');

    const lateGuessRes = await invokeEngine(handleSubmitAnswer, {
      idToken: guestToken,
      params: { code: codeEarly },
      body: { answer: qEarly100.top10Entries![9].answer },
    });
    assert.equal(lateGuessRes.status, 409, 'Answers after early end must be blocked');
    const persistedAfterEarly = decodeFields(store.docs.get(`gameRooms/room_${codeEarly}`)!.fields);
    assert.equal(persistedAfterEarly.teams[1].score, 100, 'Winner score stays 100 (no double award)');

    // Dismiss and start Round 2 (qEarly300, 300 pts) to test Early End with TIED internal scores online!
    assert.equal(
      (await invokeEngine(handleDismissResolvedQuestion, { idToken: guestToken, params: { code: codeEarly } })).status,
      200
    );
    assert.equal(persistedAfterEarly.activeTurnRole, 'guest');
    res = await invokeEngine(handleSelectQuestion, {
      idToken: guestToken,
      params: { code: codeEarly },
      body: { tileKey: `${subEarlyIds[1]}__300`, questionId: qEarly300.id, subcategoryName: qEarly300.category },
    });
    assert.equal(res.status, 200);

    // Discover Rank 5 (Guest=5) & Rank 5-equivalent tie: Host gets Rank 2 (2) and Rank 3 (3) => Host=5, Guest=5!
    for (const step of [
      { tok: guestToken, rank: 5 }, // Guest = 5
      { tok: hostToken, rank: 2 },  // Host = 2
      { tok: guestToken, skip: true },
      { tok: hostToken, rank: 3 },  // Host = 5 -> TIE 5 vs 5! Turn is now Guest
    ]) {
      if ('skip' in step) {
        res = await invokeEngine(handleTimeoutOrSkipQuestion, {
          idToken: step.tok,
          params: { code: codeEarly },
          body: { reason: 'skip' },
        });
      } else {
        const entry = qEarly300.top10Entries!.find((e) => e.rank === step.rank)!;
        res = await invokeEngine(handleSubmitAnswer, {
          idToken: step.tok,
          params: { code: codeEarly },
          body: { answer: entry.answer },
        });
      }
      assert.equal(res.status, 200);
    }

    // Active turn is Guest; Host (or Guest) ends early on a 5 vs 5 tie -> enters tiebreaker with all 10 entries revealed!
    const tieEarlyOnline = await invokeEngine(handleEndTop10Early, {
      idToken: guestToken,
      params: { code: codeEarly },
    });
    assert.equal(tieEarlyOnline.status, 200);
    const tieRoomOnline = tieEarlyOnline.body.room;
    assert.equal(tieRoomOnline.activeQuestion.top10State.phase, 'tiebreaker');
    assert.equal(tieRoomOnline.activeQuestion.top10State.endedEarly, true);
    assert.equal(tieRoomOnline.activeQuestion.top10State.revealedAllEntries.length, 10);
    assert.equal(tieRoomOnline.teams[0].score, 0, 'Main score unchanged before tiebreaker resolves');
    assert.equal(tieRoomOnline.teams[1].score, 100);

    // Resolve tiebreaker: Host answers correctly, Guest skips -> Host gets +300 ONCE!
    const tiePromptId = tieRoomOnline.activeQuestion.top10State.tiebreakerPromptId;
    const tiePromptPool = qEarly300.top10Tiebreakers || [];
    const matchingTb = tiePromptPool.find((t) => t.id === tiePromptId);
    const fallbackAnswers: Record<string, string> = {
      'tb-fallback-1': 'آسيا',
      'tb-fallback-2': 'طوكيو',
      'tb-fallback-3': '114',
      'tb-fallback-4': 'نهر النيل',
      'tb-fallback-5': 'القدس',
      'tb-fallback-6': 'الحديد',
      'tb-fallback-7': 'المحيط الهادئ',
      'tb-fallback-8': 'الأوروغواي',
    };
    const tbCorrect = matchingTb?.correctAnswer || fallbackAnswers[tiePromptId] || 'طوكيو';
    res = await invokeEngine(handleSubmitAnswer, {
      idToken: hostToken,
      params: { code: codeEarly },
      body: { answer: tbCorrect },
    });
    assert.equal(res.status, 200);
    res = await invokeEngine(handleTimeoutOrSkipQuestion, {
      idToken: guestToken,
      params: { code: codeEarly },
      body: { reason: 'skip' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.room.activeQuestion.top10State.phase, 'completed');
    assert.equal(res.body.room.teams[0].score, 300, 'Host awarded exact 300 original points after early-end tiebreaker');
    assert.equal(res.body.room.teams[1].score, 100);

    console.log('✓ Online Early End Question (waiting participant, 403 spectator, 409 anti-duplicate, tied early-end tiebreaker) passed');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

async function main() {
  console.log('=== TOP 10 GAME MODE COMPREHENSIVE TEST SUITE ===');
  runLocalAndDataTests();
  await runOnlineTop10Tests();
  console.log('🎉 ALL 12 TOP 10 REQUIREMENTS & EARLY END CHECKS PASSED!');
}

main().catch((err) => {
  console.error('❌ Top 10 verification failed:', err);
  process.exit(1);
});
