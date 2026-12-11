import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';

// Minimal localStorage polyfill for Node verification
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
  firestoreValueToJs,
  type FirestoreRawValue,
  resetServerFirestoreDiagnosticsForTest,
} from '../server/firestoreRestClient.ts';
import {
  clearOnlineDuelCachesForTest,
  handleConfirmCategories,
  handleCreateOnlineRoom,
  handleFinishOnlineMatch,
  handleJoinOnlineRoom,
  handleLeaveOnlineRoom,
  handleListPublicOnlineRooms,
  handleRestartOnlineMatch,
  handleSelectQuestion,
  handleSendRoomReaction,
  handleStartOnlineMatch,
  handleToggleCategoryPick,
} from '../server/onlineDuelEngine.ts';
import {
  getPublicCatalogData,
  resetPublicCatalogCacheForTest,
} from '../server/publicCatalogService.ts';
import { ALL_EXPANDED_QUESTIONS } from '../src/data/questions/index.ts';
import { DEFAULT_SUBCATEGORIES } from '../src/data/categoriesAndSeed.ts';
import {
  MATCH_EMOJI_REACTIONS,
  MATCH_PHRASE_REACTIONS,
  MAX_ROOM_REACTIONS,
  REACTION_DUPLICATE_COOLDOWN_MS,
  REACTION_MIN_COOLDOWN_MS,
} from '../src/utils/matchReactions.ts';
import {
  normalizePlayerDisplayName,
  PLAYER_NAME_MAX_LEN,
  PLAYER_NAME_MIN_LEN,
  validatePlayerDisplayName,
} from '../src/utils/playerDisplayName.ts';

const firebaseCfg = loadFirebaseConfig();
const TEST_KID = 'phase7-test-kid';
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

function validateReactionUpdateRuleMirror(params: {
  uid: string | null;
  existing: Record<string, any>;
  incoming: Record<string, any>;
  changedKeys: string[];
}): { allowed: boolean; reason: string } {
  const { uid, existing, incoming, changedKeys } = params;
  if (!uid) return { allowed: false, reason: 'unauthenticated' };
  const isParticipant =
    uid === existing.hostUid ||
    uid === existing.hostId ||
    (existing.guestUid != null && uid === existing.guestUid) ||
    (existing.guestId != null && uid === existing.guestId);
  const isSpectator =
    existing.spectators != null &&
    typeof existing.spectators === 'object' &&
    Object.prototype.hasOwnProperty.call(existing.spectators, uid);
  if (!isParticipant && !isSpectator) {
    return { allowed: false, reason: 'not_a_member' };
  }
  if (['finished', 'completed'].includes(existing.status)) {
    return { allowed: false, reason: 'room_finished' };
  }
  if (!changedKeys.every((k) => k === 'reactions' || k === 'updatedAt')) {
    return { allowed: false, reason: 'unexpected_fields_in_reaction_update' };
  }
  if (incoming.hostUid !== existing.hostUid || incoming.guestUid !== existing.guestUid) {
    return { allowed: false, reason: 'host_or_guest_mutated' };
  }
  if (!Array.isArray(incoming.reactions) || incoming.reactions.length < 1 || incoming.reactions.length > 12) {
    return { allowed: false, reason: 'invalid_reactions_length' };
  }
  const latest = incoming.reactions[incoming.reactions.length - 1];
  if (
    !latest ||
    typeof latest !== 'object' ||
    latest.senderUid !== uid ||
    typeof latest.text !== 'string' ||
    latest.text.length < 1 ||
    latest.text.length > 60 ||
    typeof latest.reactionId !== 'string' ||
    latest.reactionId.length < 1 ||
    latest.reactionId.length > 40 ||
    !['host', 'guest', 'spectator'].includes(String(latest.senderRole))
  ) {
    return { allowed: false, reason: 'invalid_latest_reaction' };
  }
  return { allowed: true, reason: 'ok_branch9_reaction' };
}

function validatePublicRoomRuleMirror(params: {
  op: 'set' | 'delete';
  uid: string | null;
  roomCode: string;
  incoming?: Record<string, any> | null;
  backingRoom?: Record<string, any> | null;
}): { allowed: boolean; reason: string } {
  const { op, uid, roomCode, incoming, backingRoom } = params;
  if (!uid) return { allowed: false, reason: 'unauthenticated' };
  if (!roomCode || roomCode.length > 128) return { allowed: false, reason: 'invalid_room_code' };

  if (op === 'delete') {
    if (
      !backingRoom ||
      ['finished', 'completed'].includes(backingRoom.status) ||
      (backingRoom.visibility || 'private') !== 'public' ||
      backingRoom.hostUid === uid
    ) {
      return { allowed: true, reason: 'ok_delete_public_listing' };
    }
    return { allowed: false, reason: 'delete_denied_for_active_public_room' };
  }

  if (!incoming || !backingRoom) {
    return { allowed: false, reason: 'missing_listing_or_backing_room' };
  }
  const required = [
    'code',
    'visibility',
    'hostName',
    'guestName',
    'status',
    'hasOpenPlayerSlot',
    'playersCount',
    'maxPlayers',
    'spectatorsCount',
    'timerDuration',
    'categoriesPickedCount',
    'createdAt',
    'updatedAt',
  ];
  const allowed = new Set([...required, 'expireAt']);
  if (!required.every((k) => Object.prototype.hasOwnProperty.call(incoming, k))) {
    return { allowed: false, reason: 'missing_required_public_fields' };
  }
  if (!Object.keys(incoming).every((k) => allowed.has(k))) {
    return { allowed: false, reason: 'unexpected_public_field' };
  }
  if (
    incoming.code !== roomCode ||
    incoming.visibility !== 'public' ||
    (backingRoom.visibility || 'private') !== 'public' ||
    ['finished', 'completed'].includes(backingRoom.status) ||
    incoming.status !== backingRoom.status ||
    incoming.hostName !== backingRoom.hostName ||
    incoming.timerDuration !== backingRoom.timerDuration ||
    incoming.createdAt !== backingRoom.createdAt ||
    incoming.updatedAt !== backingRoom.updatedAt
  ) {
    return { allowed: false, reason: 'backing_room_mismatch' };
  }
  const hasGuest = backingRoom.guestUid != null;
  if (!hasGuest) {
    const expectedOpen = !['playing', 'in_game', 'finished', 'completed'].includes(backingRoom.status);
    if (incoming.guestName !== null || incoming.playersCount !== 1 || incoming.hasOpenPlayerSlot !== expectedOpen) {
      return { allowed: false, reason: 'open_slot_mismatch' };
    }
  } else {
    if (
      incoming.playersCount !== 2 ||
      incoming.hasOpenPlayerSlot !== false ||
      (backingRoom.guestName != null && incoming.guestName !== backingRoom.guestName)
    ) {
      return { allowed: false, reason: 'filled_slot_mismatch' };
    }
  }
  return { allowed: true, reason: 'ok_set_public_listing' };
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

class Phase7MockFirestoreRestServer {
  docs = new Map<string, StoredDoc>();
  readCount = 0;
  writeCount = 0;

  seedCatalog(): void {
    const nowIso = new Date().toISOString();
    this.docs.set('settings/contact', { fields: { supportEmail: { stringValue: 'support@nizal.sa' } }, updateTime: nowIso, revision: 1 });
    this.docs.set('settings/question_dedup', { fields: { allowRepeatAfterExhaustion: { booleanValue: false }, trackSpectators: { booleanValue: false } }, updateTime: nowIso, revision: 1 });
    this.docs.set('settings/visual_effects', { fields: { enableConfetti: { booleanValue: true } }, updateTime: nowIso, revision: 1 });
    this.docs.set('questions/builtin_deleted_manifest_v1', { fields: { deletedIds: { arrayValue: { values: [] } } }, updateTime: nowIso, revision: 1 });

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
    for (const q of ALL_EXPANDED_QUESTIONS.slice(0, 15)) {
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
      this.readCount += paths.length;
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
      this.readCount += Math.max(1, matched.length);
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
      this.readCount += Math.max(1, documents.length);
      return new Response(JSON.stringify({ documents }), { status: 200, headers: { 'content-type': 'application/json' } });
    }

    if (!init?.method || init.method === 'GET') {
      this.readCount += 1;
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

      if (cleanRel.startsWith('gameRooms/') && existing) {
        const prevJs = decodeFields(existing.fields);
        const nextJs = decodeFields(nextFields);
        const changedKeys = maskFields.length > 0 ? maskFields : mapDiffAffectedKeys(prevJs, nextJs);
        if (changedKeys.includes('reactions') && !changedKeys.includes('status')) {
          const verdict = validateReactionUpdateRuleMirror({
            uid: callerUid,
            existing: prevJs,
            incoming: nextJs,
            changedKeys,
          });
          if (!verdict.allowed) {
            return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: verdict.reason } }), { status: 403 });
          }
        }
      }

      if (cleanRel.startsWith('publicRooms/')) {
        const roomCode = cleanRel.slice('publicRooms/'.length);
        const backingDoc = this.docs.get(`gameRooms/room_${roomCode}`);
        const verdict = validatePublicRoomRuleMirror({
          op: 'set',
          uid: callerUid,
          roomCode,
          incoming: decodeFields(nextFields),
          backingRoom: backingDoc ? decodeFields(backingDoc.fields) : null,
        });
        if (!verdict.allowed) {
          return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: verdict.reason } }), { status: 403 });
        }
      }

      const nextRev = (existing?.revision || 0) + 1;
      const nextUpdateTime = new Date(Date.UTC(2026, 0, 1, 0, 0, nextRev)).toISOString();
      this.writeCount += 1;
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

    if (init.method === 'DELETE') {
      if (cleanRel.startsWith('publicRooms/')) {
        const roomCode = cleanRel.slice('publicRooms/'.length);
        const backingDoc = this.docs.get(`gameRooms/room_${roomCode}`);
        const verdict = validatePublicRoomRuleMirror({
          op: 'delete',
          uid: callerUid,
          roomCode,
          backingRoom: backingDoc ? decodeFields(backingDoc.fields) : null,
        });
        if (!verdict.allowed) {
          return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: verdict.reason } }), { status: 403 });
        }
      }
      const existed = this.docs.delete(cleanRel);
      this.writeCount += 1;
      if (!existed) {
        return new Response(JSON.stringify({ error: { status: 'NOT_FOUND', message: 'Not found' } }), { status: 404 });
      }
      return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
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

function buildTestPool() {
  const qsBySub = new Map<string, typeof ALL_EXPANDED_QUESTIONS>();
  for (const q of ALL_EXPANDED_QUESTIONS) {
    if (!q.subcategoryId) continue;
    const arr = qsBySub.get(q.subcategoryId) || [];
    arr.push(q);
    qsBySub.set(q.subcategoryId, arr);
  }
  const fullSubIds: string[] = [];
  for (const [subId, list] of qsBySub.entries()) {
    const pts = new Set(list.map((x) => x.points));
    if (([100, 200, 300, 400, 500] as const).every((p) => pts.has(p))) {
      fullSubIds.push(subId);
      if (fullSubIds.length === 6) break;
    }
  }
  assert.equal(fullSubIds.length, 6, 'Need 6 subcategories with full 100-500 tiers');
  return { fullSubIds, qsBySub };
}

async function runFeature1ReactionTests(
  store: Phase7MockFirestoreRestServer,
  tokens: { hostToken: string; guestToken: string; specToken: string; outsiderToken: string },
  fullSubIds: string[],
  qsBySub: Map<string, typeof ALL_EXPANDED_QUESTIONS>
) {
  console.log('--- Phase 7 Feature 1: Match Chat with Predefined Reactions ---');
  const originalDateNow = Date.now;
  let fakeNow = originalDateNow();
  Date.now = () => fakeNow;

  try {
    const createRes = await invokeEngine(handleCreateOnlineRoom, {
      idToken: tokens.hostToken,
      body: { hostName: 'مشاري المضيف', timerDuration: 60 },
    });
    assert.equal(createRes.status, 201);
    const code = createRes.body.room.code;

    assert.equal(
      (await invokeEngine(handleJoinOnlineRoom, {
        idToken: tokens.guestToken,
        params: { code },
        body: { playerName: 'سلطان الضيف', role: 'player' },
      })).status,
      200
    );
    assert.equal(
      (await invokeEngine(handleJoinOnlineRoom, {
        idToken: tokens.specToken,
        params: { code },
        body: { playerName: 'نورة المشاهدة', role: 'spectator' },
      })).status,
      200
    );

    // Unauthenticated & outsider & custom text & unknown ID rejections
    assert.equal(
      (await invokeEngine(handleSendRoomReaction, {
        idToken: undefined,
        params: { code },
        body: { reactionId: MATCH_EMOJI_REACTIONS[0].id },
      })).status,
      401
    );
    assert.equal(
      (await invokeEngine(handleSendRoomReaction, {
        idToken: tokens.outsiderToken,
        params: { code },
        body: { reactionId: MATCH_EMOJI_REACTIONS[0].id },
      })).status,
      403
    );
    assert.equal(
      (await invokeEngine(handleSendRoomReaction, {
        idToken: tokens.hostToken,
        params: { code },
        body: { reactionId: MATCH_EMOJI_REACTIONS[0].id, text: 'رسالة حرة غير مسموحة' },
      })).status,
      400
    );
    assert.equal(
      (await invokeEngine(handleSendRoomReaction, {
        idToken: tokens.hostToken,
        params: { code },
        body: { reactionId: 'custom_hacker_reaction' },
      })).status,
      400
    );

    // Host, Guest, and Spectator send predefined emoji & Arabic quick phrase
    const rHost = await invokeEngine(handleSendRoomReaction, {
      idToken: tokens.hostToken,
      params: { code },
      body: { reactionId: MATCH_EMOJI_REACTIONS[0].id },
    });
    assert.equal(rHost.status, 200);
    assert.equal(rHost.body.room.reactions.length, 1);
    assert.equal(rHost.body.room.reactions[0].senderRole, 'host');
    assert.equal(rHost.body.room.reactions[0].senderName, 'مشاري المضيف');
    assert.equal(rHost.body.room.reactions[0].text, MATCH_EMOJI_REACTIONS[0].label);

    const rGuest = await invokeEngine(handleSendRoomReaction, {
      idToken: tokens.guestToken,
      params: { code },
      body: { reactionId: MATCH_PHRASE_REACTIONS[0].id },
    });
    assert.equal(rGuest.status, 200);
    assert.equal(rGuest.body.room.reactions.length, 2);
    assert.equal(rGuest.body.room.reactions[1].senderRole, 'guest');
    assert.equal(rGuest.body.room.reactions[1].senderName, 'سلطان الضيف');
    assert.equal(rGuest.body.room.reactions[1].text, MATCH_PHRASE_REACTIONS[0].label);

    const rSpec = await invokeEngine(handleSendRoomReaction, {
      idToken: tokens.specToken,
      params: { code },
      body: { reactionId: MATCH_PHRASE_REACTIONS[1].id },
    });
    assert.equal(rSpec.status, 200);
    assert.equal(rSpec.body.room.reactions.length, 3);
    assert.equal(rSpec.body.room.reactions[2].senderRole, 'spectator');
    assert.equal(rSpec.body.room.reactions[2].senderName, 'نورة المشاهدة');

    // Rate-limit checks: rapid spam within REACTION_MIN_COOLDOWN_MS triggers 429 with retryAfterMs
    fakeNow += 400;
    const spamFast = await invokeEngine(handleSendRoomReaction, {
      idToken: tokens.hostToken,
      params: { code },
      body: { reactionId: MATCH_EMOJI_REACTIONS[1].id },
    });
    assert.equal(spamFast.status, 429);
    assert.equal(spamFast.body.code, 'room/reaction-rate-limited');
    assert.ok(spamFast.body.retryAfterMs > 0);

    // Duplicate same reaction inside duplicate cooldown triggers 429
    fakeNow += REACTION_MIN_COOLDOWN_MS + 100;
    const spamDup = await invokeEngine(handleSendRoomReaction, {
      idToken: tokens.hostToken,
      params: { code },
      body: { reactionId: MATCH_EMOJI_REACTIONS[0].id },
    });
    assert.equal(spamDup.status, 429);

    // Advance past duplicate cooldown and verify recovery + bounded cap <= MAX_ROOM_REACTIONS
    fakeNow += REACTION_DUPLICATE_COOLDOWN_MS + 100;
    const rHostRecovered = await invokeEngine(handleSendRoomReaction, {
      idToken: tokens.hostToken,
      params: { code },
      body: { reactionId: MATCH_EMOJI_REACTIONS[0].id },
    });
    assert.equal(rHostRecovered.status, 200);

    // Start match and select a live question to prove reactions do NOT disrupt timers/question state
    for (let i = 0; i < 3; i++) {
      assert.equal(
        (await invokeEngine(handleToggleCategoryPick, {
          idToken: tokens.hostToken,
          params: { code },
          body: { subcategoryId: fullSubIds[i] },
        })).status,
        200
      );
      assert.equal(
        (await invokeEngine(handleToggleCategoryPick, {
          idToken: tokens.guestToken,
          params: { code },
          body: { subcategoryId: fullSubIds[i + 3] },
        })).status,
        200
      );
    }
    assert.equal((await invokeEngine(handleConfirmCategories, { idToken: tokens.hostToken, params: { code }, body: { confirmed: true } })).status, 200);
    assert.equal((await invokeEngine(handleConfirmCategories, { idToken: tokens.guestToken, params: { code }, body: { confirmed: true } })).status, 200);
    assert.equal((await invokeEngine(handleStartOnlineMatch, { idToken: tokens.hostToken, params: { code } })).status, 200);

    const sampleQ = qsBySub.get(fullSubIds[0])!.find((q) => q.points === 100)!;
    const selRes = await invokeEngine(handleSelectQuestion, {
      idToken: tokens.hostToken,
      params: { code },
      body: { tileKey: `${fullSubIds[0]}__100`, questionId: sampleQ.id, subcategoryName: sampleQ.category },
    });
    assert.equal(selRes.status, 200);
    const aqBefore = selRes.body.room.activeQuestion;
    const turnBefore = selRes.body.room.turnNumber;
    const lastActionAtBefore = selRes.body.room.lastActionAt;

    // Send 14 more reactions alternating users cleanly -> verify array stays bounded at MAX_ROOM_REACTIONS (12)
    // and activeQuestion / openedAt / expiresAt / turnNumber / lastActionAt remain strictly untouched!
    fakeNow += REACTION_DUPLICATE_COOLDOWN_MS + 500;
    const actorSequence = [tokens.hostToken, tokens.guestToken, tokens.specToken];
    let latestRoomAfterReactions = selRes.body.room;
    for (let i = 0; i < 14; i++) {
      fakeNow += REACTION_MIN_COOLDOWN_MS + 500;
      const token = actorSequence[i % actorSequence.length];
      const allReactions = [...MATCH_EMOJI_REACTIONS, ...MATCH_PHRASE_REACTIONS];
      const reaction = allReactions[i % allReactions.length];
      const res = await invokeEngine(handleSendRoomReaction, {
        idToken: token,
        params: { code },
        body: { reactionId: reaction.id },
      });
      assert.equal(res.status, 200);
      latestRoomAfterReactions = res.body.room;
    }

    assert.equal(
      latestRoomAfterReactions.reactions.length,
      MAX_ROOM_REACTIONS,
      `Reactions feed must be capped at ${MAX_ROOM_REACTIONS}`
    );
    assert.deepEqual(latestRoomAfterReactions.activeQuestion, aqBefore, 'Reactions must never mutate activeQuestion/timers');
    assert.equal(latestRoomAfterReactions.turnNumber, turnBefore);
    assert.equal(latestRoomAfterReactions.lastActionAt, lastActionAtBefore);

    // Rule-mirror adversarial attacks on Branch 9
    const storedRoom = decodeFields(store.docs.get(`gameRooms/room_${code}`)!.fields);
    assert.equal(
      validateReactionUpdateRuleMirror({
        uid: 'uid_guest_p7',
        existing: storedRoom,
        incoming: {
          ...storedRoom,
          reactions: [
            ...storedRoom.reactions.slice(1),
            {
              id: 'spoof',
              reactionId: 'emoji_clap',
              kind: 'emoji',
              text: '👏',
              senderUid: 'uid_host_p7', // Spoofed!
              senderName: 'مشاري المضيف',
              senderRole: 'host',
              timestamp: fakeNow + 1000,
            },
          ],
          updatedAt: fakeNow + 1000,
        },
        changedKeys: ['reactions', 'updatedAt'],
      }).allowed,
      false,
      'Spoofed senderUid in reactions must be rejected by Firestore rules'
    );

    // Finish room -> reactions blocked (400 room/finished), then restart clears reactions
    assert.equal((await invokeEngine(handleFinishOnlineMatch, { idToken: tokens.hostToken, params: { code } })).status, 200);
    fakeNow += REACTION_MIN_COOLDOWN_MS + 1000;
    const finishedReactRes = await invokeEngine(handleSendRoomReaction, {
      idToken: tokens.guestToken,
      params: { code },
      body: { reactionId: MATCH_EMOJI_REACTIONS[2].id },
    });
    assert.equal(finishedReactRes.status, 400);
    assert.equal(finishedReactRes.body.code, 'room/finished');

    const restarted = await invokeEngine(handleRestartOnlineMatch, {
      idToken: tokens.hostToken,
      params: { code },
    });
    assert.equal(restarted.status, 200);
    assert.deepEqual(restarted.body.room.reactions, []);
    console.log('✓ Feature 1 Passed: Predefined reactions, roles, rate limits, bounding (<=12), timer preservation, finished lock, and restart cleanup');
  } finally {
    Date.now = originalDateNow;
  }
}

async function runFeature2PublicMatchmakingTests(
  store: Phase7MockFirestoreRestServer,
  tokens: { hostToken: string; guestToken: string; specToken: string; outsiderToken: string }
) {
  console.log('--- Phase 7 Feature 2: Public Online Matchmaking ---');
  clearOnlineDuelCachesForTest();

  // 1. Default visibility is 'private' -> creates 0 publicRooms docs and preserves private behavior
  const privRes = await invokeEngine(handleCreateOnlineRoom, {
    idToken: tokens.hostToken,
    body: { hostName: 'مضيف خاص', timerDuration: 60 },
  });
  assert.equal(privRes.status, 201);
  const privCode = privRes.body.room.code;
  assert.notEqual(privRes.body.room.visibility, 'public');
  assert.equal(store.docs.has(`publicRooms/${privCode}`), false, 'Private rooms must not create publicRooms doc');

  // 2. Public room creation creates zero-PII publicRooms/{code} summary
  const pubRes1 = await invokeEngine(handleCreateOnlineRoom, {
    idToken: tokens.hostToken,
    body: { hostName: 'مضيف عام 1', timerDuration: 45, visibility: 'public' },
  });
  assert.equal(pubRes1.status, 201);
  const pubCode = pubRes1.body.room.code;
  assert.equal(pubRes1.body.room.visibility, 'public');
  const pubStored = store.docs.get(`publicRooms/${pubCode}`);
  assert.ok(pubStored, 'Public room must create publicRooms/{code}');
  const pubListing = decodeFields(pubStored.fields);
  assert.equal(pubListing.code, pubCode);
  assert.equal(pubListing.hasOpenPlayerSlot, true);
  assert.equal(pubListing.playersCount, 1);
  assert.equal(pubListing.maxPlayers, 2);
  assert.equal(pubListing.timerDuration, 45);
  for (const forbiddenPiiKey of ['hostUid', 'guestUid', 'hostId', 'guestId', 'players', 'spectators', 'email', 'userId']) {
    assert.equal(forbiddenPiiKey in pubListing, false, `publicRooms must never contain ${forbiddenPiiKey}`);
  }

  // 3. Public room rate limit (>3 per 5m rejected with 429) while private room creation remains unaffected
  assert.equal(
    (await invokeEngine(handleCreateOnlineRoom, {
      idToken: tokens.hostToken,
      body: { hostName: 'مضيف عام 2', timerDuration: 60, visibility: 'public' },
    })).status,
    201
  );
  assert.equal(
    (await invokeEngine(handleCreateOnlineRoom, {
      idToken: tokens.hostToken,
      body: { hostName: 'مضيف عام 3', timerDuration: 60, visibility: 'public' },
    })).status,
    201
  );
  const pubRateLimited = await invokeEngine(handleCreateOnlineRoom, {
    idToken: tokens.hostToken,
    body: { hostName: 'مضيف عام 4', timerDuration: 60, visibility: 'public' },
  });
  assert.equal(pubRateLimited.status, 429);
  assert.equal(pubRateLimited.body.code, 'room/public-rate-limited');
  assert.ok(pubRateLimited.body.retryAfterMs > 0);
  // Private room still works!
  assert.equal(
    (await invokeEngine(handleCreateOnlineRoom, {
      idToken: tokens.hostToken,
      body: { hostName: 'مضيف خاص إضافي', timerDuration: 60 },
    })).status,
    201
  );

  // 4. Listing requires auth + uses 5s server cache (0 reads on second hit) + excludes private rooms
  assert.equal((await invokeEngine(handleListPublicOnlineRooms, { idToken: undefined })).status, 401);
  const readsBeforeList = store.readCount;
  const list1 = await invokeEngine(handleListPublicOnlineRooms, { idToken: tokens.guestToken });
  assert.equal(list1.status, 200);
  assert.equal(list1.body.cached, false);
  assert.ok(store.readCount > readsBeforeList);
  const codes = (list1.body.rooms as Array<{ code: string }>).map((r) => r.code);
  assert.ok(codes.includes(pubCode), 'Public room must appear in public list');
  assert.equal(codes.includes(privCode), false, 'Private room must NEVER appear in public list');

  const readsAfterList1 = store.readCount;
  const list2 = await invokeEngine(handleListPublicOnlineRooms, { idToken: tokens.outsiderToken });
  assert.equal(list2.status, 200);
  assert.equal(list2.body.cached, true);
  assert.equal(store.readCount, readsAfterList1, 'Cached public listing must cost 0 Firestore reads');

  // 5. Joining via public_browser validates visibility, duplicate member, full room, and spectator sync
  const privViaBrowser = await invokeEngine(handleJoinOnlineRoom, {
    idToken: tokens.guestToken,
    params: { code: privCode },
    body: { playerName: 'منافس', role: 'player', source: 'public_browser' },
  });
  assert.equal(privViaBrowser.status, 403);
  assert.equal(privViaBrowser.body.code, 'room/not-public');

  const hostDupJoin = await invokeEngine(handleJoinOnlineRoom, {
    idToken: tokens.hostToken,
    params: { code: pubCode },
    body: { playerName: 'مضيف', role: 'player', source: 'public_browser' },
  });
  assert.equal(hostDupJoin.status, 409);
  assert.equal(hostDupJoin.body.code, 'room/already-in-room');

  const pubJoinRes = await invokeEngine(handleJoinOnlineRoom, {
    idToken: tokens.guestToken,
    params: { code: pubCode },
    body: { playerName: 'ضيف عام', role: 'player', source: 'public_browser' },
  });
  assert.equal(pubJoinRes.status, 200);
  const pubAfterJoin = decodeFields(store.docs.get(`publicRooms/${pubCode}`)!.fields);
  assert.equal(pubAfterJoin.hasOpenPlayerSlot, false);
  assert.equal(pubAfterJoin.playersCount, 2);
  assert.equal(pubAfterJoin.guestName, 'ضيف عام');

  // Outsider cannot steal occupied slot -> 409 room/full
  const outsiderFullRes = await invokeEngine(handleJoinOnlineRoom, {
    idToken: tokens.outsiderToken,
    params: { code: pubCode },
    body: { playerName: 'دخيل', role: 'player', source: 'public_browser' },
  });
  assert.equal(outsiderFullRes.status, 409);
  assert.equal(outsiderFullRes.body.code, 'room/full');

  // Spectator can join full public room -> spectatorsCount increments in publicRooms
  const specJoinRes = await invokeEngine(handleJoinOnlineRoom, {
    idToken: tokens.specToken,
    params: { code: pubCode },
    body: { playerName: 'مشاهد عام', role: 'spectator', source: 'public_browser' },
  });
  assert.equal(specJoinRes.status, 200);
  assert.equal(decodeFields(store.docs.get(`publicRooms/${pubCode}`)!.fields).spectatorsCount, 1);

  // 6. Guest leaving in lobby reopens open slot in publicRooms/{code}
  assert.equal(
    (await invokeEngine(handleLeaveOnlineRoom, { idToken: tokens.guestToken, params: { code: pubCode } })).status,
    200
  );
  const pubAfterLeave = decodeFields(store.docs.get(`publicRooms/${pubCode}`)!.fields);
  assert.equal(pubAfterLeave.hasOpenPlayerSlot, true);
  assert.equal(pubAfterLeave.playersCount, 1);
  assert.equal(pubAfterLeave.guestName, null);

  // 7. Re-join guest -> Host finish deletes publicRooms/{code} -> Host restart restores publicRooms/{code}
  assert.equal(
    (await invokeEngine(handleJoinOnlineRoom, {
      idToken: tokens.guestToken,
      params: { code: pubCode },
      body: { playerName: 'ضيف عائد', role: 'player', source: 'public_browser' },
    })).status,
    200
  );
  assert.equal((await invokeEngine(handleFinishOnlineMatch, { idToken: tokens.hostToken, params: { code: pubCode } })).status, 200);
  assert.equal(store.docs.has(`publicRooms/${pubCode}`), false, 'Finished room must be deleted from publicRooms');

  const listAfterFinish = await invokeEngine(handleListPublicOnlineRooms, { idToken: tokens.outsiderToken });
  assert.equal((listAfterFinish.body.rooms as Array<{ code: string }>).some((r) => r.code === pubCode), false);

  assert.equal((await invokeEngine(handleRestartOnlineMatch, { idToken: tokens.hostToken, params: { code: pubCode } })).status, 200);
  assert.equal(store.docs.has(`publicRooms/${pubCode}`), true, 'Restarted public room must reappear in publicRooms');
  assert.equal(decodeFields(store.docs.get(`publicRooms/${pubCode}`)!.fields).status, 'selecting_categories');

  // 8. Rule mirror blocks forged publicRooms write against a private room or mismatched state
  assert.equal(
    validatePublicRoomRuleMirror({
      op: 'set',
      uid: 'uid_outsider_p7',
      roomCode: privCode,
      incoming: { ...pubAfterLeave, code: privCode },
      backingRoom: decodeFields(store.docs.get(`gameRooms/room_${privCode}`)!.fields),
    }).allowed,
    false,
    'Private backing room must reject publicRooms creation'
  );
  assert.equal(
    validatePublicRoomRuleMirror({
      op: 'set',
      uid: 'uid_outsider_p7',
      roomCode: pubCode,
      incoming: { ...pubAfterJoin, code: pubCode, hostUid: 'leak' },
      backingRoom: decodeFields(store.docs.get(`gameRooms/room_${pubCode}`)!.fields),
    }).allowed,
    false,
    'Extra PII fields in publicRooms must be rejected by rules'
  );
  console.log('✓ Feature 2 Passed: Private default, zero-PII publicRooms sync, rate limit, 5s cached GET, browser join guards, leave reopen, finish delete, restart restore & rule mirror');
}

async function runFeature3GuestDisplayNameTests(
  store: Phase7MockFirestoreRestServer,
  tokens: { hostToken: string; guestToken: string; specToken: string; outsiderToken: string }
) {
  console.log('--- Phase 7 Feature 3: Guest Display-Name Editing ---');
  clearOnlineDuelCachesForTest();

  // 1. Normalization strips invisible/bidi control chars and collapses extra whitespace
  assert.equal(normalizePlayerDisplayName('  \u200Fفهد\u200B   المتحدي  '), 'فهد المتحدي');
  assert.equal(validatePlayerDisplayName('').reason, 'empty');
  assert.equal(validatePlayerDisplayName('   \u200F  ').reason, 'empty');
  assert.equal(validatePlayerDisplayName('أ').reason, 'too_short');
  assert.equal(
    validatePlayerDisplayName('أ'.repeat(PLAYER_NAME_MAX_LEN + 1)).reason,
    'too_long'
  );
  assert.equal(
    validatePlayerDisplayName('أ'.repeat(PLAYER_NAME_MIN_LEN)).valid,
    true
  );

  // 2. Client validation blocks profanity and system/admin impersonation without blocking normal player names
  for (const forbidden of [
    'Admin',
    'System',
    'Nizal',
    'المشرف',
    'المدير',
    'نظام نزال',
    'إدارة نزال',
    'فريق نزال',
    'shit',
    'كلب ابن',
  ]) {
    const check = validatePlayerDisplayName(forbidden);
    assert.equal(check.valid, false, `Expected forbidden name to be rejected: ${forbidden}`);
    assert.equal(check.code, 'room/invalid-name');
  }
  for (const allowedName of ['فهد المتحدي', 'نورة السريعة', 'ضيف 0', 'لاعب محترف']) {
    const check = validatePlayerDisplayName(allowedName);
    assert.equal(check.valid, true, `Expected valid player name to pass: ${allowedName}`);
  }

  // 3. Server create rejects invalid host name with 400 room/invalid-name
  const badHostRes = await invokeEngine(handleCreateOnlineRoom, {
    idToken: tokens.hostToken,
    body: { hostName: 'Admin', timerDuration: 60 },
  });
  assert.equal(badHostRes.status, 400);
  assert.equal(badHostRes.body.code, 'room/invalid-name');

  // Create valid public & private rooms for join-path checks
  const createPub = await invokeEngine(handleCreateOnlineRoom, {
    idToken: tokens.hostToken,
    body: { hostName: 'راشد المضيف', timerDuration: 60, visibility: 'public' },
  });
  assert.equal(createPub.status, 201);
  const pubCode = createPub.body.room.code;

  // 4. Nonexistent room with invalid short name still preserves 404 room/not-found
  const missingRoomRes = await invokeEngine(handleJoinOnlineRoom, {
    idToken: tokens.guestToken,
    params: { code: 'NOPE99' },
    body: { playerName: 'x', role: 'player' },
  });
  assert.equal(missingRoomRes.status, 404);

  // 5. Server rejects invalid/profane/impersonation guest names with 400 room/invalid-name and 0 Firestore writes
  for (const invalidGuestName of ['', '   ', 'أ', 'أ'.repeat(35), 'المشرف', 'Admin', 'system', 'shit']) {
    const writesBefore = store.writeCount;
    const res = await invokeEngine(handleJoinOnlineRoom, {
      idToken: tokens.guestToken,
      params: { code: pubCode },
      body: { playerName: invalidGuestName, role: 'player', source: 'public_browser' },
    });
    assert.equal(res.status, 400, `Expected 400 for invalid guest name: ${JSON.stringify(invalidGuestName)}`);
    assert.equal(res.body.code, 'room/invalid-name');
    assert.equal(store.writeCount, writesBefore, 'Invalid guest name must cause 0 Firestore writes');
  }

  // 6. Valid edited guest name via public_browser normalizes whitespace, updates room + publicRooms + teams[1], and preserves guestUid
  const joinRes = await invokeEngine(handleJoinOnlineRoom, {
    idToken: tokens.guestToken,
    params: { code: pubCode },
    body: {
      playerName: '  \u200Fفهد   المتحدي  ',
      role: 'player',
      source: 'public_browser',
    },
  });
  assert.equal(joinRes.status, 200);
  assert.equal(joinRes.body.room.guestUid, 'uid_guest_p7', 'Firebase guestUid must remain strictly bound to auth token');
  assert.equal(joinRes.body.room.hostUid, 'uid_host_p7', 'hostUid must never be altered by guest name');
  assert.equal(joinRes.body.room.guestName, 'فهد المتحدي');
  assert.equal(joinRes.body.room.players['uid_guest_p7'].name, 'فهد المتحدي');
  assert.equal(joinRes.body.room.teams[1].name, 'فهد المتحدي');
  assert.equal(decodeFields(store.docs.get(`publicRooms/${pubCode}`)!.fields).guestName, 'فهد المتحدي');

  // 7. Reactions sent by the guest display the edited display name cleanly
  const reactRes = await invokeEngine(handleSendRoomReaction, {
    idToken: tokens.guestToken,
    params: { code: pubCode },
    body: { reactionId: MATCH_EMOJI_REACTIONS[0].id },
  });
  assert.equal(reactRes.status, 200);
  assert.equal(reactRes.body.room.reactions[0].senderUid, 'uid_guest_p7');
  assert.equal(reactRes.body.room.reactions[0].senderRole, 'guest');
  assert.equal(reactRes.body.room.reactions[0].senderName, 'فهد المتحدي');

  // 8. Guest can update display name cleanly on manual reconnect / rejoin and spectator can customize display name
  const rejoinRes = await invokeEngine(handleJoinOnlineRoom, {
    idToken: tokens.guestToken,
    params: { code: pubCode },
    body: { playerName: 'فهد البطل', role: 'player', source: 'manual' },
  });
  assert.equal(rejoinRes.status, 200);
  assert.equal(rejoinRes.body.room.guestUid, 'uid_guest_p7');
  assert.equal(rejoinRes.body.room.guestName, 'فهد البطل');
  assert.equal(rejoinRes.body.room.players['uid_guest_p7'].name, 'فهد البطل');
  assert.equal(rejoinRes.body.room.teams[1].name, 'فهد البطل');

  const specJoinRes = await invokeEngine(handleJoinOnlineRoom, {
    idToken: tokens.specToken,
    params: { code: pubCode },
    body: { playerName: '  سارة  المتابعة ', role: 'spectator', source: 'public_browser' },
  });
  assert.equal(specJoinRes.status, 200);
  assert.equal(specJoinRes.body.room.spectators['uid_spec_p7'].name, 'سارة المتابعة');
  assert.equal(specJoinRes.body.room.guestUid, 'uid_guest_p7');

  console.log('✓ Feature 3 Passed: Display-name normalization, profanity/impersonation guards, 0-write invalid rejection, auth UID preservation & host-visible updates');
}

async function main() {
  const store = new Phase7MockFirestoreRestServer();
  store.seedCatalog();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    store.handleFetch(input, init)) as typeof fetch;

  try {
    console.log('=== PHASE 7 MULTIPLAYER SOCIAL FEATURES VERIFICATION ===');
    const tokens = {
      hostToken: makeSignedTestIdToken('uid_host_p7', 'host@nizal.sa'),
      guestToken: makeSignedTestIdToken('uid_guest_p7', 'guest@nizal.sa'),
      specToken: makeSignedTestIdToken('uid_spec_p7', 'spec@nizal.sa'),
      outsiderToken: makeSignedTestIdToken('uid_outsider_p7', 'outsider@nizal.sa'),
    };
    const { fullSubIds, qsBySub } = buildTestPool();
    await getPublicCatalogData('full');

    await runFeature1ReactionTests(store, tokens, fullSubIds, qsBySub);
    await runFeature2PublicMatchmakingTests(store, tokens);
    await runFeature3GuestDisplayNameTests(store, tokens);
  } finally {
    globalThis.fetch = originalFetch;
    clearOnlineDuelCachesForTest();
    resetPublicCatalogCacheForTest();
    clearServerQuotaCooldown();
    resetServerFirestoreDiagnosticsForTest();
  }
}

main().catch((err) => {
  console.error('❌ Phase 7 verification failed:', err);
  process.exit(1);
});
