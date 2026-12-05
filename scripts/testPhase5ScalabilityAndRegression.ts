import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';

// Polyfill minimal browser globals for client-module unit checks under Node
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

import { loadFirebaseConfig } from '../server/cloudinarySignCore.ts';
import {
  clearServerQuotaCooldown,
  firestoreBatchGetDocs,
  firestoreGetDoc,
  FirestoreHttpError,
  getServerFirestoreDiagnostics,
  resetServerFirestoreDiagnosticsForTest,
} from '../server/firestoreRestClient.ts';
import {
  clearOnlineDuelCachesForTest,
  handleConfirmCategories,
  handleCreateOnlineRoom,
  handleFinishOnlineMatch,
  handleJoinOnlineRoom,
  handleLeaveOnlineRoom,
  handlePresenceUpdate,
  handleRestartOnlineMatch,
  handleSelectQuestion,
  handleStartOnlineMatch,
  handleSubmitAnswer,
  handleTimeoutOrSkipQuestion,
  handleToggleCategoryPick,
} from '../server/onlineDuelEngine.ts';
import {
  getPublicCatalogData,
  getPublicCatalogEpoch,
  invalidatePublicCatalogCache,
  peekWarmPublicCategoryMeta,
  peekWarmPublicQuestionById,
  resetPublicCatalogCacheForTest,
} from '../server/publicCatalogService.ts';
import {
  computeJitteredBackoffMs,
  isRetryableTransientStatus,
  withJitteredRetry,
} from '../src/utils/retryBackoff.ts';
import {
  getFirestoreDiagnosticsSnapshot,
  resetFirestoreDiagnosticsForTest,
  triggerFirestoreQuotaCooldown,
} from '../src/utils/firestoreDiagnostics.ts';
import { subscribeToAdminMatchUpdates } from '../src/services/adminAnalyticsService.ts';
import {
  resetSocialStoreModeForTest,
  sendOfflineKeepaliveBeacon,
  setExplicitPresence,
  syncPublicPlayerProfile,
} from '../src/services/presenceService.ts';
import {
  _setSeenQuestionsDbAdapterForTest,
  flushPendingSeenQuestions,
  getPendingSeenIdsForUser,
  recordQuestionSeenForUser,
  resetSeenQuestionsServiceForTest,
} from '../src/services/seenQuestionsService.ts';
import {
  ALL_EXPANDED_QUESTIONS,
} from '../src/data/questions/index.ts';
import { DEFAULT_SUBCATEGORIES } from '../src/data/categoriesAndSeed.ts';

// -----------------------------------------------------------------------------
// 1. Mocked Google SecureToken + Firestore REST Store
// -----------------------------------------------------------------------------
const firebaseCfg = loadFirebaseConfig();
const TEST_KID = 'phase5-test-kid';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

function makeSignedTestIdToken(uid: string, email: string): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: TEST_KID, typ: 'JWT' })).toString('base64url');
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

interface StoredRestDoc {
  fields: Record<string, unknown>;
  updateTime: string;
  revision: number;
}

class MockFirestoreRestServer {
  docs = new Map<string, StoredRestDoc>();
  readCount = 0;
  httpAttempts = 0;
  writeCount = 0;
  conflict409Count = 0;
  requestPayloadBytes = 0;
  responsePayloadBytes = 0;
  listenerFanoutDeliveries = 0;
  injectQuotaNext = false;
  inject503Count = 0;
  inject403Next = false;

  resetCounters(): void {
    this.readCount = 0;
    this.httpAttempts = 0;
    this.writeCount = 0;
    this.conflict409Count = 0;
    this.requestPayloadBytes = 0;
    this.responsePayloadBytes = 0;
    this.listenerFanoutDeliveries = 0;
    this.injectQuotaNext = false;
    this.inject503Count = 0;
    this.inject403Next = false;
  }

  seedCatalog(options?: { customQuestionCount?: number }): void {
    const nowIso = new Date().toISOString();
    // Seed 3 setting docs + deleted manifest + 3 mainCategories + 8 subcategories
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
    const subs = DEFAULT_SUBCATEGORIES.slice(0, 8);
    for (const sub of subs) {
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
    const qCount = options?.customQuestionCount ?? 20;
    for (let i = 0; i < qCount; i++) {
      const q = ALL_EXPANDED_QUESTIONS[i];
      if (!q) break;
      this.docs.set(`questions/${q.id}`, {
        fields: {
          id: { stringValue: q.id },
          subcategoryId: { stringValue: q.subcategoryId || 'sub-islamic-general' },
          category: { stringValue: q.category },
          questionText: { stringValue: q.questionText },
          points: { integerValue: String(q.points) },
          difficulty: { stringValue: q.difficulty || 'سهل' },
          correctAnswer: { stringValue: q.correctAnswer },
          explanation: { stringValue: q.explanation || '' },
          status: { stringValue: 'approved' },
        },
        updateTime: nowIso,
        revision: 1,
      });
    }
  }

  private nextUpdateTime(rev: number): string {
    return new Date(Date.UTC(2026, 0, 1, 0, 0, rev)).toISOString();
  }

  async handleFetch(input: RequestInfo | URL, init?: RequestInit): Promise<globalThis.Response> {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    // 1. Google SecureToken Certs
    if (urlStr.includes('securetoken@system.gserviceaccount.com')) {
      return new Response(JSON.stringify({ [TEST_KID]: publicPem }), {
        status: 200,
        headers: { 'content-type': 'application/json', 'cache-control': 'max-age=3600' },
      });
    }

    // 2. Presence keepalive PATCH capture
    if (urlStr.includes('/playerProfiles/') && init?.method === 'PATCH') {
      this.httpAttempts += 1;
      this.writeCount += 1;
      this.requestPayloadBytes += String(init.body || '').length;
      return new Response(JSON.stringify({ fields: {} }), { status: 200 });
    }

    this.httpAttempts += 1;

    // 3. Injected faults
    if (this.injectQuotaNext) {
      this.injectQuotaNext = false;
      return new Response(
        JSON.stringify({ error: { status: 'RESOURCE_EXHAUSTED', message: 'Quota exceeded.' } }),
        { status: 429, headers: { 'content-type': 'application/json' } }
      );
    }
    if (this.inject403Next) {
      this.inject403Next = false;
      return new Response(
        JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: 'Missing or insufficient permissions.' } }),
        { status: 403, headers: { 'content-type': 'application/json' } }
      );
    }
    if (this.inject503Count > 0) {
      this.inject503Count -= 1;
      return new Response(
        JSON.stringify({ error: { status: 'UNAVAILABLE', message: 'Transient backend unavailable' } }),
        { status: 503, headers: { 'content-type': 'application/json' } }
      );
    }

    const bodyText = typeof init?.body === 'string' ? init.body : '';
    this.requestPayloadBytes += bodyText.length;

    const u = new URL(urlStr);
    const dbMatch = u.pathname.match(/\/documents(.*)$/);
    const subPath = dbMatch?.[1] || '';

    // batchGet
    if (u.pathname.endsWith('/documents:batchGet')) {
      const parsed = JSON.parse(bodyText || '{}') as { documents?: string[] };
      const paths = parsed.documents || [];
      this.readCount += paths.length;
      const items = paths.map((fullPath) => {
        const m = fullPath.match(/\/documents\/(.+)$/);
        const docKey = m ? m[1] : fullPath;
        const stored = this.docs.get(docKey);
        if (!stored) {
          return { missing: fullPath };
        }
        return {
          found: {
            name: fullPath,
            fields: stored.fields,
            updateTime: stored.updateTime,
          },
        };
      });
      const respStr = JSON.stringify(items);
      this.responsePayloadBytes += respStr.length;
      return new Response(respStr, { status: 200, headers: { 'content-type': 'application/json' } });
    }

    // runQuery
    if (u.pathname.endsWith('/documents:runQuery')) {
      const parsed = JSON.parse(bodyText || '{}') as {
        structuredQuery?: { from?: Array<{ collectionId?: string }> };
      };
      const colId = parsed.structuredQuery?.from?.[0]?.collectionId || '';
      const prefix = `${colId}/`;
      const matched: Array<{ document: { name: string; fields: Record<string, unknown>; updateTime: string } }> = [];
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
      this.readCount += Math.max(1, matched.length);
      const respStr = JSON.stringify(matched);
      this.responsePayloadBytes += respStr.length;
      return new Response(respStr, { status: 200, headers: { 'content-type': 'application/json' } });
    }

    // list collection
    const cleanRel = subPath.replace(/^\/+/, '');
    if (cleanRel && !cleanRel.includes('/') && (!init?.method || init.method === 'GET')) {
      const prefix = `${cleanRel}/`;
      const documents: Array<{ name: string; fields: Record<string, unknown>; updateTime: string }> = [];
      for (const [k, v] of this.docs.entries()) {
        if (k.startsWith(prefix)) {
          documents.push({
            name: `projects/${firebaseCfg.projectId}/databases/(default)/documents/${k}`,
            fields: v.fields,
            updateTime: v.updateTime,
          });
        }
      }
      this.readCount += Math.max(1, documents.length);
      const respStr = JSON.stringify({ documents });
      this.responsePayloadBytes += respStr.length;
      return new Response(respStr, { status: 200, headers: { 'content-type': 'application/json' } });
    }

    // single doc GET
    if (!init?.method || init.method === 'GET') {
      this.readCount += 1;
      const stored = this.docs.get(cleanRel);
      if (!stored) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Not found' } }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        });
      }
      const respStr = JSON.stringify({
        name: `projects/${firebaseCfg.projectId}/databases/(default)/documents/${cleanRel}`,
        fields: stored.fields,
        updateTime: stored.updateTime,
      });
      this.responsePayloadBytes += respStr.length;
      return new Response(respStr, { status: 200, headers: { 'content-type': 'application/json' } });
    }

    // single doc PATCH (create or CAS update)
    if (init.method === 'PATCH') {
      const existsConstraint = u.searchParams.get('currentDocument.exists');
      const expectedUpdateTime = u.searchParams.get('currentDocument.updateTime');
      const maskFields = u.searchParams.getAll('updateMask.fieldPaths');
      const parsed = JSON.parse(bodyText || '{}') as { fields?: Record<string, unknown> };
      const existing = this.docs.get(cleanRel);

      if (existsConstraint === 'false' && existing) {
        this.conflict409Count += 1;
        return new Response(JSON.stringify({ error: { status: 'ALREADY_EXISTS', message: 'Exists' } }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (expectedUpdateTime && (!existing || existing.updateTime !== expectedUpdateTime)) {
        this.conflict409Count += 1;
        return new Response(JSON.stringify({ error: { status: 'ABORTED', message: 'CAS conflict' } }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        });
      }

      const nextRev = (existing?.revision || 0) + 1;
      const nextUpdateTime = this.nextUpdateTime(nextRev);
      let nextFields: Record<string, unknown>;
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

      this.writeCount += 1;
      this.docs.set(cleanRel, { fields: nextFields, updateTime: nextUpdateTime, revision: nextRev });

      const respStr = JSON.stringify({
        name: `projects/${firebaseCfg.projectId}/databases/(default)/documents/${cleanRel}`,
        fields: nextFields,
        updateTime: nextUpdateTime,
      });
      this.responsePayloadBytes += respStr.length;
      return new Response(respStr, { status: 200, headers: { 'content-type': 'application/json' } });
    }

    throw new Error(`Unhandled mocked fetch: ${init?.method || 'GET'} ${urlStr}`);
  }
}

async function invokeEngine(
  handler: (req: Request, res: Response) => Promise<void>,
  opts: { idToken: string; params?: Record<string, string>; body?: Record<string, unknown> }
): Promise<{ status: number; body: Record<string, any> }> {
  let statusCode = 200;
  let jsonBody: Record<string, any> = {};
  const req = {
    headers: { authorization: `Bearer ${opts.idToken}` },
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

// -----------------------------------------------------------------------------
// 2. Regression & Optimization Verification Tests
// -----------------------------------------------------------------------------
async function runPhase5TestsAndSimulations() {
  const mockStore = new MockFirestoreRestServer();
  mockStore.seedCatalog({ customQuestionCount: 20 });

  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    mockStore.handleFetch(input, init)) as typeof fetch;

  try {
    console.log('=== PHASE 5 REGRESSION & OPTIMIZATION VERIFICATION ===');

    // Test 1: Phase 1 userSeenQuestions protection (dedup + batch flush + retry preservation)
    resetSeenQuestionsServiceForTest();
    resetFirestoreDiagnosticsForTest();
    let flushedBatches = 0;
    let flushedOps = 0;
    _setSeenQuestionsDbAdapterForTest({
      fetchUserSeenDocs: async () => [],
      commitNewSeenBatch: async (items) => {
        flushedBatches += 1;
        flushedOps += items.length;
      },
      docExistsOnServer: async () => false,
      createSingleSeenDoc: async () => {
        flushedOps += 1;
      },
    });
    const uidSeen = 'user_phase1_check';
    await recordQuestionSeenForUser({
      uid: uidSeen,
      questionId: 'q_test_1',
      category: 'عام',
      mode: 'online',
      displayKey: 'room_1',
    });
    // Duplicate displayKey + questionId within same session must dedup without queuing twice
    await recordQuestionSeenForUser({
      uid: uidSeen,
      questionId: 'q_test_1',
      category: 'عام',
      mode: 'online',
      displayKey: 'room_1',
    });
    await recordQuestionSeenForUser({
      uid: uidSeen,
      questionId: 'q_test_2',
      category: 'عام',
      mode: 'online',
      displayKey: 'room_1',
    });
    const pendingIds = getPendingSeenIdsForUser(uidSeen);
    assert.equal(new Set(pendingIds).size, 2, 'Phase 1 must deduplicate duplicate seen question events');
    const flushedCount = await flushPendingSeenQuestions(uidSeen);
    assert.equal(flushedCount, 2);
    assert.equal(flushedBatches, 1, 'Phase 1 must coalesce pending writes into 1 writeBatch');
    assert.equal(flushedOps, 2);
    assert.equal(getPendingSeenIdsForUser(uidSeen).length, 0);
    _setSeenQuestionsDbAdapterForTest(null);
    console.log('✓ Test 1 Passed: Phase 1 (userSeenQuestions) dedup & writeBatch flush intact');

    // Test 2: Phase 5 Opt 1 (Admin Analytics whole-collection listeners disabled)
    resetFirestoreDiagnosticsForTest();
    let adminReloadTriggered = 0;
    const unsubAdmin = subscribeToAdminMatchUpdates(() => {
      adminReloadTriggered += 1;
    });
    unsubAdmin();
    assert.equal(adminReloadTriggered, 0);
    const diagAfterAdminSub = getFirestoreDiagnosticsSnapshot();
    assert.equal(
      diagAfterAdminSub.totals.listener_attach,
      0,
      'Phase 5 Opt 1: AdminPlayerAnalytics must attach 0 whole-collection onSnapshot listeners'
    );
    console.log('✓ Test 2 Passed: Phase 5 Opt 1 removes whole-DB admin analytics listeners');

    // Test 3: Phase 5 Opt 3 (Keepalive unload double-fire dedup)
    resetSocialStoreModeForTest();
    resetFirestoreDiagnosticsForTest();
    mockStore.resetCounters();
    const fakeUser = {
      uid: 'presence_user_1',
      displayName: 'Sultan',
      email: 'sultan@example.com',
      photoURL: '',
      getIdToken: async () => makeSignedTestIdToken('presence_user_1', 'sultan@example.com'),
    } as any;
    await syncPublicPlayerProfile(fakeUser).catch(() => {});
    // Now simulate browser firing BOTH pagehide and beforeunload on exit:
    sendOfflineKeepaliveBeacon('presence_user_1');
    sendOfflineKeepaliveBeacon('presence_user_1');
    assert.equal(
      mockStore.writeCount,
      1,
      'Phase 5 Opt 3: Back-to-back pagehide + beforeunload must coalesce into 1 offline keepalive PATCH'
    );
    console.log('✓ Test 3 Passed: Phase 5 Opt 3 deduplicates pagehide + beforeunload keepalive beacon');

    // Test 4: Phase 4 + Phase 5 Opt 4 (Warm catalog coalescing & online engine zero-read reuse)
    resetPublicCatalogCacheForTest();
    clearOnlineDuelCachesForTest();
    resetServerFirestoreDiagnosticsForTest();
    clearServerQuotaCooldown();
    mockStore.resetCounters();

    // 100 concurrent cold requests to getPublicCatalogData('lite') must coalesce into 1 Firestore load (15 docs)
    await Promise.all(Array.from({ length: 100 }, () => getPublicCatalogData('lite')));
    const coldLiteReads = mockStore.readCount;
    assert.ok(coldLiteReads > 0 && coldLiteReads <= 20, `Expected coalesced lite reads <= 20, got ${coldLiteReads}`);

    // Next 100 warm requests must cost 0 Firestore reads
    mockStore.resetCounters();
    await Promise.all(Array.from({ length: 100 }, () => getPublicCatalogData('lite')));
    assert.equal(mockStore.readCount, 0, 'Warm public catalog requests must perform 0 Firestore reads');

    // Load full catalog once -> onlineDuelEngine peek helpers must hit warm cache with 0 reads
    await getPublicCatalogData('full');
    assert.ok(peekWarmPublicCategoryMeta() !== null, 'Warm lite/full category metadata must be peekable');
    const firstQ = ALL_EXPANDED_QUESTIONS[0];
    assert.ok(peekWarmPublicQuestionById(firstQ.id) !== null, 'Warm full question must be peekable');

    const prevEpoch = getPublicCatalogEpoch();
    invalidatePublicCatalogCache();
    assert.equal(getPublicCatalogEpoch(), prevEpoch + 1, 'Catalog invalidation must bump epoch');
    assert.equal(peekWarmPublicCategoryMeta(), null, 'Invalidated warm category meta must clear');
    console.log('✓ Test 4 Passed: Phase 4 coalescing & Phase 5 Opt 4 warm cache reuse + epoch sync');

    // Test 5: Phase 5 Opt 4 Retry/Backoff (Retries 503 ONCE with jitter; NEVER retries 429 or 403)
    resetServerFirestoreDiagnosticsForTest();
    clearServerQuotaCooldown();
    mockStore.resetCounters();
    mockStore.inject503Count = 1;
    const recoveredDoc = await firestoreGetDoc('settings', 'contact');
    assert.equal(recoveredDoc.exists, true, 'Transient 503 on idempotent read must recover via retry');
    assert.equal(mockStore.httpAttempts, 2, '1 initial + 1 retry HTTP attempt on transient 503');

    // 403 must NOT retry
    mockStore.resetCounters();
    mockStore.inject403Next = true;
    await assert.rejects(() => firestoreGetDoc('settings', 'contact'), (err: any) => err?.status === 403);
    assert.equal(mockStore.httpAttempts, 1, '403 permission-denied must NEVER retry');

    // 429 must NOT retry AND must activate circuit breaker
    mockStore.resetCounters();
    mockStore.injectQuotaNext = true;
    await assert.rejects(() => firestoreGetDoc('settings', 'contact'), (err: any) => err?.status === 429);
    assert.equal(mockStore.httpAttempts, 1, '429 quota-exceeded must NEVER retry');
    // Subsequent read during cooldown must short-circuit with 0 REST calls
    await assert.rejects(() => firestoreGetDoc('settings', 'contact'), (err: any) => err?.status === 429);
    assert.equal(mockStore.httpAttempts, 1, 'Server circuit breaker must skip Firestore REST calls during cooldown');
    assert.equal(isRetryableTransientStatus(429), false);
    assert.equal(isRetryableTransientStatus(403), false);
    assert.equal(isRetryableTransientStatus(503), true);
    const j1 = computeJitteredBackoffMs(0, { baseMs: 100, maxMs: 500, jitterRatio: 0.5 });
    assert.ok(j1 >= 50 && j1 <= 100, `Jitter delay out of expected range: ${j1}`);
    let retryFnCount = 0;
    await assert.rejects(
      () =>
        withJitteredRetry(
          async () => {
            retryFnCount += 1;
            throw { status: 429 };
          },
          {
            maxAttempts: 3,
            shouldRetry: (e) => isRetryableTransientStatus((e as { status: number }).status),
          }
        )
    );
    assert.equal(retryFnCount, 1, 'withJitteredRetry must abort immediately on 429');
    clearServerQuotaCooldown();
    console.log('✓ Test 5 Passed: Jittered retry recovers transient 503 and never retries 403/429');

    // -------------------------------------------------------------------------
    // 3. Full Online Multiplayer Lifecycle Simulation (Mocked Firestore REST)
    // -------------------------------------------------------------------------
    console.log('\n=== PHASE 5 SCALABILITY SIMULATIONS (MOCKED FIRESTORE REST) ===');

    const playableSubs = DEFAULT_SUBCATEGORIES.filter((s) => !s.isComingSoon && s.isActive && !s.isDeleted).slice(0, 6);
    const questionsBySub = new Map<string, (typeof ALL_EXPANDED_QUESTIONS)[number][]>();
    for (const sub of playableSubs) {
      const qs = ALL_EXPANDED_QUESTIONS.filter(
        (q) => (q.subcategoryId === sub.id || q.category === sub.name) && q.status !== 'rejected'
      );
      questionsBySub.set(sub.id, qs);
    }

    async function runSimulatedRooms(roomCount: number, questionsPerMatch: number, warmCatalog: boolean) {
      resetPublicCatalogCacheForTest();
      clearOnlineDuelCachesForTest();
      resetServerFirestoreDiagnosticsForTest();
      clearServerQuotaCooldown();
      mockStore.docs.clear();
      mockStore.seedCatalog({ customQuestionCount: 20 });
      mockStore.resetCounters();

      if (warmCatalog) {
        await getPublicCatalogData('full');
        // Reset counters after initial server warm-up so warm-match deltas are isolated cleanly
        mockStore.resetCounters();
        resetServerFirestoreDiagnosticsForTest();
      }

      const roomsCreated: Array<{
        code: string;
        hostUid: string;
        hostToken: string;
        guestUid: string;
        guestToken: string;
      }> = [];

      // Stage 1: Create N rooms
      await Promise.all(
        Array.from({ length: roomCount }, async (_, idx) => {
          const hostUid = `host_${roomCount}_${idx}`;
          const hostToken = makeSignedTestIdToken(hostUid, `${hostUid}@test.local`);
          const res = await invokeEngine(handleCreateOnlineRoom, {
            idToken: hostToken,
            body: { hostName: `مضيف ${idx}`, timerDuration: 60 },
          });
          assert.equal(res.status, 201, `Create room failed: ${JSON.stringify(res.body)}`);
          const guestUid = `guest_${roomCount}_${idx}`;
          roomsCreated.push({
            code: res.body.room.code,
            hostUid,
            hostToken,
            guestUid,
            guestToken: makeSignedTestIdToken(guestUid, `${guestUid}@test.local`),
          });
        })
      );

      // Stage 2: Guests join
      await Promise.all(
        roomsCreated.map(async (r, idx) => {
          const res = await invokeEngine(handleJoinOnlineRoom, {
            idToken: r.guestToken,
            params: { code: r.code },
            body: { playerName: `ضيف ${idx}`, role: 'player' },
          });
          assert.equal(res.status, 200);
        })
      );

      // Stage 3: Category selection (3 per player, staggered slightly across rooms)
      await Promise.all(
        roomsCreated.map(async (r) => {
          for (let i = 0; i < 3; i++) {
            const hRes = await invokeEngine(handleToggleCategoryPick, {
              idToken: r.hostToken,
              params: { code: r.code },
              body: { subcategoryId: playableSubs[i].id, role: 'host' },
            });
            assert.equal(hRes.status, 200);
            const gRes = await invokeEngine(handleToggleCategoryPick, {
              idToken: r.guestToken,
              params: { code: r.code },
              body: { subcategoryId: playableSubs[i + 3].id, role: 'guest' },
            });
            assert.equal(gRes.status, 200);
          }
        })
      );

      // Stage 4 & 5: Confirm categories + Host start
      await Promise.all(
        roomsCreated.map(async (r) => {
          const hc = await invokeEngine(handleConfirmCategories, {
            idToken: r.hostToken,
            params: { code: r.code },
            body: { confirmed: true, role: 'host' },
          });
          assert.equal(hc.status, 200);
          const gc = await invokeEngine(handleConfirmCategories, {
            idToken: r.guestToken,
            params: { code: r.code },
            body: { confirmed: true, role: 'guest' },
          });
          assert.equal(gc.status, 200);
          const st = await invokeEngine(handleStartOnlineMatch, {
            idToken: r.hostToken,
            params: { code: r.code },
          });
          assert.equal(st.status, 200);
        })
      );

      // Stage 6: Play Q questions alternating host & guest (Select + Submit Answer; 0 dismiss-result calls per Phase 2)
      const pointTiers = [100, 200, 300, 400, 500];
      await Promise.all(
        roomsCreated.map(async (r) => {
          for (let qIdx = 0; qIdx < questionsPerMatch; qIdx++) {
            const isHostTurn = qIdx % 2 === 0;
            const token = isHostTurn ? r.hostToken : r.guestToken;
            const sub = playableSubs[qIdx % 6];
            const pts = pointTiers[Math.floor(qIdx / 6) % 5];
            const tileKey = `${sub.id}__${pts}`;
            const candidates = (questionsBySub.get(sub.id) || []).filter((q) => q.points === pts);
            const chosenQ = candidates[0] || ALL_EXPANDED_QUESTIONS[qIdx];

            const sel = await invokeEngine(handleSelectQuestion, {
              idToken: token,
              params: { code: r.code },
              body: { tileKey, questionId: chosenQ.id, subcategoryName: sub.name },
            });
            assert.equal(sel.status, 200);

            const ans = await invokeEngine(handleSubmitAnswer, {
              idToken: token,
              params: { code: r.code },
              body: { answer: chosenQ.correctAnswer },
            });
            assert.equal(ans.status, 200);
          }

          // Finish match explicitly if short match (< 30 questions)
          if (questionsPerMatch < 30) {
            const fin = await invokeEngine(handleFinishOnlineMatch, {
              idToken: r.hostToken,
              params: { code: r.code },
            });
            assert.equal(fin.status, 200);
          }
        })
      );

      const spectatorCount = 0;
      const listenerCount = roomCount * (2 + spectatorCount);
      const serverReads = mockStore.readCount;
      const serverWrites = mockStore.writeCount;
      const clientSnapshotDeliveriesPerSubscriber = 1 + serverWrites / roomCount;
      const totalClientReadsInclListeners =
        (2 + spectatorCount) * clientSnapshotDeliveriesPerSubscriber * roomCount;

      return {
        roomCount,
        questionsPerMatch,
        warmCatalog,
        listenerCount,
        serverReads,
        serverWrites,
        serverConflicts409: mockStore.conflict409Count,
        totalReadsInclListeners: serverReads + totalClientReadsInclListeners,
        readsPerRoomInclListeners: Number(((serverReads + totalClientReadsInclListeners) / roomCount).toFixed(1)),
        writesPerRoom: Number((serverWrites / roomCount).toFixed(1)),
        avgRoomPayloadBytes: Math.round(mockStore.responsePayloadBytes / Math.max(1, serverReads + serverWrites)),
      };
    }

    const scenarios = [
      await runSimulatedRooms(5, 30, true),
      await runSimulatedRooms(10, 30, true),
      await runSimulatedRooms(25, 30, true),
      await runSimulatedRooms(50, 30, true),
      await runSimulatedRooms(100, 30, true),
      await runSimulatedRooms(25, 30, false),
      await runSimulatedRooms(100, 6, true),
    ];

    console.table(scenarios);

    // New Users Cold vs Warm First-Load Simulation (10, 25, 50, 100, 200 concurrent users)
    console.log('\n=== NEW USERS COLD vs WARM CATALOG CONCURRENCY (MOCKED FIRESTORE REST) ===');
    const newUserRows: Array<Record<string, unknown>> = [];
    for (const userCount of [10, 25, 50, 100, 200]) {
      resetPublicCatalogCacheForTest();
      resetServerFirestoreDiagnosticsForTest();
      clearServerQuotaCooldown();
      mockStore.docs.clear();
      mockStore.seedCatalog({ customQuestionCount: 20 });
      mockStore.resetCounters();
      await Promise.all(Array.from({ length: userCount }, () => getPublicCatalogData('lite')));
      const coldLiteReads = mockStore.readCount;

      mockStore.resetCounters();
      await Promise.all(Array.from({ length: userCount }, () => getPublicCatalogData('lite')));
      const warmLiteReads = mockStore.readCount;

      resetPublicCatalogCacheForTest();
      mockStore.resetCounters();
      await Promise.all(Array.from({ length: userCount }, () => getPublicCatalogData('full')));
      const coldFullReads = mockStore.readCount;

      newUserRows.push({
        concurrentUsers: userCount,
        coldLiteServerReads: coldLiteReads,
        warmLiteServerReads: warmLiteReads,
        coldFullServerReads: coldFullReads,
        readsPerUserColdFull: Number((coldFullReads / userCount).toFixed(3)),
      });
    }
    console.table(newUserRows);

    // Spectator Scenario Simulation (10 rooms x (2 players + 5 spectators), 6-question match + spectator leave)
    resetPublicCatalogCacheForTest();
    clearOnlineDuelCachesForTest();
    resetServerFirestoreDiagnosticsForTest();
    clearServerQuotaCooldown();
    mockStore.docs.clear();
    mockStore.seedCatalog({ customQuestionCount: 20 });
    await getPublicCatalogData('full');
    mockStore.resetCounters();

    const specRoomCount = 10;
    const spectatorsPerRoom = 5;
    const specRooms: Array<{ code: string; hTok: string; gTok: string; sToks: string[] }> = [];
    await Promise.all(
      Array.from({ length: specRoomCount }, async (_, idx) => {
        const hTok = makeSignedTestIdToken(`sh_${idx}`, `sh_${idx}@test.local`);
        const gTok = makeSignedTestIdToken(`sg_${idx}`, `sg_${idx}@test.local`);
        const cRes = await invokeEngine(handleCreateOnlineRoom, {
          idToken: hTok,
          body: { hostName: `مضيف ${idx}`, timerDuration: 60 },
        });
        const code = cRes.body.room.code;
        await invokeEngine(handleJoinOnlineRoom, {
          idToken: gTok,
          params: { code },
          body: { playerName: `ضيف ${idx}`, role: 'player' },
        });
        const sToks: string[] = [];
        for (let s = 0; s < spectatorsPerRoom; s++) {
          const sTok = makeSignedTestIdToken(`spec_${idx}_${s}`, `spec_${idx}_${s}@test.local`);
          sToks.push(sTok);
          const sJoin = await invokeEngine(handleJoinOnlineRoom, {
            idToken: sTok,
            params: { code },
            body: { playerName: `مشاهد ${s}`, role: 'spectator' },
          });
          assert.equal(sJoin.status, 200);
        }
        specRooms.push({ code, hTok, gTok, sToks });
      })
    );
    await Promise.all(
      specRooms.map(async (r) => {
        for (let i = 0; i < 3; i++) {
          await invokeEngine(handleToggleCategoryPick, {
            idToken: r.hTok,
            params: { code: r.code },
            body: { subcategoryId: playableSubs[i].id, role: 'host' },
          });
          await invokeEngine(handleToggleCategoryPick, {
            idToken: r.gTok,
            params: { code: r.code },
            body: { subcategoryId: playableSubs[i + 3].id, role: 'guest' },
          });
        }
        await invokeEngine(handleConfirmCategories, {
          idToken: r.hTok,
          params: { code: r.code },
          body: { confirmed: true, role: 'host' },
        });
        await invokeEngine(handleConfirmCategories, {
          idToken: r.gTok,
          params: { code: r.code },
          body: { confirmed: true, role: 'guest' },
        });
        await invokeEngine(handleStartOnlineMatch, {
          idToken: r.hTok,
          params: { code: r.code },
        });
        for (let qIdx = 0; qIdx < 6; qIdx++) {
          const isHostTurn = qIdx % 2 === 0;
          const tok = isHostTurn ? r.hTok : r.gTok;
          const sub = playableSubs[qIdx % 6];
          const chosenQ = (questionsBySub.get(sub.id) || [])[0] || ALL_EXPANDED_QUESTIONS[qIdx];
          await invokeEngine(handleSelectQuestion, {
            idToken: tok,
            params: { code: r.code },
            body: { tileKey: `${sub.id}__100`, questionId: chosenQ.id, subcategoryName: sub.name },
          });
          await invokeEngine(handleSubmitAnswer, {
            idToken: tok,
            params: { code: r.code },
            body: { answer: chosenQ.correctAnswer },
          });
        }
        await invokeEngine(handleFinishOnlineMatch, {
          idToken: r.hTok,
          params: { code: r.code },
        });
        // Spectators leave cleanly
        for (const sTok of r.sToks) {
          const lr = await invokeEngine(handleLeaveOnlineRoom, {
            idToken: sTok,
            params: { code: r.code },
          });
          assert.equal(lr.status, 200);
        }
      })
    );
    const specServerReads = mockStore.readCount;
    const specServerWrites = mockStore.writeCount;
    const specListeners = specRoomCount * (2 + spectatorsPerRoom);
    const specDeliveries = specListeners * (1 + specServerWrites / specRoomCount);
    console.log('✓ Spectator Simulation (10 rooms, 2 players + 5 spectators/room, 6Q + clean leave):', {
      listeners: specListeners,
      serverReads: specServerReads,
      serverWrites: specServerWrites,
      listenerDeliveries: specDeliveries,
      totalReadsInclListeners: specServerReads + specDeliveries,
    });

    // Concurrent same-room CAS contention + full lifecycle regression (wrong answer, skip, reconnect, finish, post-match heartbeat skip, restart)
    clearOnlineDuelCachesForTest();
    mockStore.resetCounters();
    const hTok = makeSignedTestIdToken('cas_host', 'cashost@test.local');
    const gTok = makeSignedTestIdToken('cas_guest', 'casguest@test.local');
    const createdCas = await invokeEngine(handleCreateOnlineRoom, {
      idToken: hTok,
      body: { hostName: 'مضيف التزامن', timerDuration: 60 },
    });
    const casCode = createdCas.body.room.code;
    await invokeEngine(handleJoinOnlineRoom, {
      idToken: gTok,
      params: { code: casCode },
      body: { playerName: 'ضيف التزامن', role: 'player' },
    });
    const [rH, rG] = await Promise.all([
      invokeEngine(handleToggleCategoryPick, {
        idToken: hTok,
        params: { code: casCode },
        body: { subcategoryId: playableSubs[0].id, role: 'host' },
      }),
      invokeEngine(handleToggleCategoryPick, {
        idToken: gTok,
        params: { code: casCode },
        body: { subcategoryId: playableSubs[1].id, role: 'guest' },
      }),
    ]);
    assert.equal(rH.status, 200);
    assert.equal(rG.status, 200);
    // Test presence debounce
    const pres1 = await invokeEngine(handlePresenceUpdate, {
      idToken: hTok,
      params: { code: casCode },
      body: { connectionStatus: 'online' },
    });
    const writesBeforeHeartbeat = mockStore.writeCount;
    const pres2 = await invokeEngine(handlePresenceUpdate, {
      idToken: hTok,
      params: { code: casCode },
      body: { connectionStatus: 'online' },
    });
    assert.equal(pres1.status, 200);
    assert.equal(pres2.status, 200);
    assert.equal(
      mockStore.writeCount,
      writesBeforeHeartbeat,
      'Duplicate online heartbeat within 65s must NOT trigger an extra Firestore write'
    );

    // Complete category selection & start match for full gameplay regression
    for (const sub of [playableSubs[2], playableSubs[3]]) {
      await invokeEngine(handleToggleCategoryPick, {
        idToken: hTok,
        params: { code: casCode },
        body: { subcategoryId: sub.id, role: 'host' },
      });
    }
    for (const sub of [playableSubs[4], playableSubs[5]]) {
      await invokeEngine(handleToggleCategoryPick, {
        idToken: gTok,
        params: { code: casCode },
        body: { subcategoryId: sub.id, role: 'guest' },
      });
    }
    await invokeEngine(handleConfirmCategories, {
      idToken: hTok,
      params: { code: casCode },
      body: { confirmed: true, role: 'host' },
    });
    await invokeEngine(handleConfirmCategories, {
      idToken: gTok,
      params: { code: casCode },
      body: { confirmed: true, role: 'guest' },
    });
    const started = await invokeEngine(handleStartOnlineMatch, {
      idToken: hTok,
      params: { code: casCode },
    });
    assert.equal(started.body.room.status, 'playing');

    // Wrong answer by host -> 0 points & flips turn to guest
    const q1 = (questionsBySub.get(playableSubs[0].id) || [])[0] || ALL_EXPANDED_QUESTIONS[0];
    await invokeEngine(handleSelectQuestion, {
      idToken: hTok,
      params: { code: casCode },
      body: { tileKey: `${playableSubs[0].id}__100`, questionId: q1.id, subcategoryName: playableSubs[0].name },
    });
    const wrongRes = await invokeEngine(handleSubmitAnswer, {
      idToken: hTok,
      params: { code: casCode },
      body: { answer: 'إجابة_خاطئة_تماماً_xyz' },
    });
    assert.equal(wrongRes.status, 200);
    assert.equal(wrongRes.body.room.activeTurnRole, 'guest');
    assert.equal(wrongRes.body.room.teams[0].score, 0);

    // Mid-match guest disconnect & reconnect preserves turn & scores
    await invokeEngine(handleLeaveOnlineRoom, {
      idToken: gTok,
      params: { code: casCode },
    });
    const reconnRes = await invokeEngine(handleJoinOnlineRoom, {
      idToken: gTok,
      params: { code: casCode },
      body: { playerName: 'ضيف التزامن', role: 'player' },
    });
    assert.equal(reconnRes.status, 200);
    assert.equal(reconnRes.body.room.status, 'playing');
    assert.equal(reconnRes.body.room.activeTurnRole, 'guest');

    // Guest selects & skips/timeouts -> flips back to host
    const q2 = (questionsBySub.get(playableSubs[1].id) || [])[0] || ALL_EXPANDED_QUESTIONS[1];
    await invokeEngine(handleSelectQuestion, {
      idToken: gTok,
      params: { code: casCode },
      body: { tileKey: `${playableSubs[1].id}__100`, questionId: q2.id, subcategoryName: playableSubs[1].name },
    });
    const skipRes = await invokeEngine(handleTimeoutOrSkipQuestion, {
      idToken: gTok,
      params: { code: casCode },
    });
    assert.equal(skipRes.status, 200);
    assert.equal(skipRes.body.room.activeTurnRole, 'host');

    // Host finishes match -> post-match presence update must trigger 0 writes
    const finRes = await invokeEngine(handleFinishOnlineMatch, {
      idToken: hTok,
      params: { code: casCode },
    });
    assert.equal(finRes.body.room.status, 'finished');
    const writesAfterFinish = mockStore.writeCount;
    const postFinPres = await invokeEngine(handlePresenceUpdate, {
      idToken: hTok,
      params: { code: casCode },
      body: { connectionStatus: 'online' },
    });
    assert.equal(postFinPres.status, 200);
    assert.equal(postFinPres.body.changed, false);
    assert.equal(
      mockStore.writeCount,
      writesAfterFinish,
      'Post-match presence heartbeat on finished room must trigger 0 Firestore writes'
    );

    // Host restarts match -> clean 0-score lobby
    const restartRes = await invokeEngine(handleRestartOnlineMatch, {
      idToken: hTok,
      params: { code: casCode },
    });
    assert.equal(restartRes.status, 200);
    assert.equal(restartRes.body.room.status, 'selecting_categories');
    assert.equal(restartRes.body.room.usedTileKeys.length, 0);
    assert.equal(restartRes.body.room.teams[0].score, 0);

    console.log('✓ Concurrent CAS, wrong answer, skip, mid-match reconnect, post-match heartbeat skip & restart passed');

    // Client quota cooldown assertion
    resetFirestoreDiagnosticsForTest();
    triggerFirestoreQuotaCooldown('online_api', new Error('RESOURCE_EXHAUSTED'));
    assert.equal(getFirestoreDiagnosticsSnapshot().quotaState.paused, true);
    console.log('✓ Client quota circuit breaker verified');
    console.log('\n✅ ALL PHASE 5 REGRESSION & SCALABILITY CHECKS PASSED!');
  } finally {
    globalThis.fetch = originalFetch;
  }
}

runPhase5TestsAndSimulations().catch((err) => {
  console.error('❌ Phase 5 suite failed:', err);
  process.exit(1);
});
