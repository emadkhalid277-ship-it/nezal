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

import { checkIsAdminUser, loadFirebaseConfig, verifyFirebaseIdToken } from '../server/cloudinarySignCore.ts';
import {
  clearServerQuotaCooldown,
  firestoreValueToJs,
  type FirestoreRawValue,
  resetServerFirestoreDiagnosticsForTest,
} from '../server/firestoreRestClient.ts';
import {
  clearOnlineDuelCachesForTest,
  handleClaimHostRole,
  handleConfirmCategories,
  handleCreateOnlineRoom,
  handleDismissResolvedQuestion,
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
  handleWalaKalimaCommit,
  handleWalaKalimaSyncState,
} from '../server/onlineDuelEngine.ts';
import {
  getPublicCatalogData,
  resetPublicCatalogCacheForTest,
} from '../server/publicCatalogService.ts';
import { ALL_EXPANDED_QUESTIONS } from '../src/data/questions/index.ts';
import { DEFAULT_SUBCATEGORIES } from '../src/data/categoriesAndSeed.ts';

const firebaseCfg = loadFirebaseConfig();
const TEST_KID = 'phase6-test-kid';
const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
});
const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

function makeSignedTestIdToken(
  uid: string,
  email: string,
  opts?: { expOffsetSec?: number; emailVerified?: boolean }
): string {
  const header = Buffer.from(
    JSON.stringify({ alg: 'RS256', kid: TEST_KID, typ: 'JWT' })
  ).toString('base64url');
  const nowSec = Math.floor(Date.now() / 1000);
  const expOffset = opts?.expOffsetSec ?? 3600;
  const payload = Buffer.from(
    JSON.stringify({
      iss: `https://securetoken.google.com/${firebaseCfg.projectId}`,
      aud: firebaseCfg.projectId,
      auth_time: nowSec,
      user_id: uid,
      sub: uid,
      iat: nowSec,
      exp: nowSec + expOffset,
      email,
      email_verified: opts?.emailVerified ?? true,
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

function hasAllKeys(obj: Record<string, unknown>, required: string[]): boolean {
  return required.every((k) => Object.prototype.hasOwnProperty.call(obj, k));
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

const VALID_ROOM_KEYS = [
  'id',
  'code',
  'mode',
  'visibility',
  'hostId',
  'hostUid',
  'hostName',
  'guestId',
  'guestUid',
  'guestName',
  'status',
  'maxPlayers',
  'allowPlayerTeamSelection',
  'timerDuration',
  'teams',
  'players',
  'spectators',
  'selectedSubcategoryIds',
  'teamSubcategoryIds',
  'categoryConfirmations',
  'activeTurnRole',
  'turnNumber',
  'activeTeamIndex',
  'usedTileKeys',
  'roundUsedQuestionIds',
  'activeQuestion',
  'lastResolvedTurn',
  'eventLog',
  'reactions',
  'winnerTeamId',
  'winnerTeamName',
  'winnerScore',
  'lastActionMessage',
  'lastActionAt',
  'hostLastSeen',
  'playerRequests',
  'createdAt',
  'updatedAt',
  'expireAt',
];

const REQUIRED_ROOM_KEYS = [
  'id',
  'code',
  'mode',
  'hostId',
  'hostUid',
  'hostName',
  'status',
  'maxPlayers',
  'timerDuration',
  'teams',
  'players',
  'selectedSubcategoryIds',
  'teamSubcategoryIds',
  'categoryConfirmations',
  'activeTurnRole',
  'turnNumber',
  'activeTeamIndex',
  'usedTileKeys',
  'roundUsedQuestionIds',
  'createdAt',
  'updatedAt',
];

const VALID_STATUSES = new Set([
  'waiting_for_opponent',
  'selecting_categories',
  'ready',
  'playing',
  'completed',
  'finished',
  'lobby',
  'waiting',
  'in_game',
]);

/**
 * Mirrors the hardened `/gameRooms/{roomId}` rules in `firestore.rules` so every
 * create/update emitted by `onlineDuelEngine.ts` AND adversarial payloads are checked.
 */
export function validateGameRoomsRuleMirror(params: {
  op: 'get' | 'create' | 'update';
  docId: string;
  uid: string | null;
  existing?: Record<string, any> | null;
  incoming?: Record<string, any> | null;
  changedKeys?: string[];
}): { allowed: boolean; reason: string } {
  const { op, docId, uid, existing, incoming } = params;
  if (!docId || docId.length > 128 || !docId.startsWith('room_')) {
    return { allowed: false, reason: 'invalid_room_doc_id' };
  }
  if (!uid) {
    return { allowed: false, reason: 'unauthenticated' };
  }
  if (op === 'get') {
    return { allowed: true, reason: 'ok' };
  }
  if (!incoming || typeof incoming !== 'object') {
    return { allowed: false, reason: 'missing_incoming' };
  }

  // isValidOnlineDuelRoom
  if (!hasAllKeys(incoming, REQUIRED_ROOM_KEYS)) {
    return { allowed: false, reason: 'missing_required_keys' };
  }
  if (!hasOnlyKeys(incoming, VALID_ROOM_KEYS)) {
    return { allowed: false, reason: 'unexpected_ghost_field' };
  }
  if (
    typeof incoming.id !== 'string' ||
    incoming.id.length < 4 ||
    incoming.id.length > 16 ||
    incoming.code !== incoming.id ||
    docId !== `room_${incoming.code}` ||
    incoming.mode !== 'host_vs_guest' ||
    (incoming.visibility !== undefined &&
      incoming.visibility !== null &&
      !['private', 'public'].includes(String(incoming.visibility))) ||
    incoming.hostUid !== incoming.hostId ||
    typeof incoming.hostName !== 'string' ||
    incoming.hostName.length < 1 ||
    incoming.hostName.length > 80 ||
    !VALID_STATUSES.has(incoming.status) ||
    !Number.isInteger(incoming.maxPlayers) ||
    incoming.maxPlayers !== 2 ||
    !Number.isInteger(incoming.timerDuration) ||
    incoming.timerDuration < 15 ||
    incoming.timerDuration > 180 ||
    !Array.isArray(incoming.teams) ||
    incoming.teams.length !== 2 ||
    typeof incoming.players !== 'object' ||
    Object.keys(incoming.players).length < 1 ||
    Object.keys(incoming.players).length > 2 ||
    (incoming.spectators != null &&
      (typeof incoming.spectators !== 'object' || Object.keys(incoming.spectators).length > 50)) ||
    !Array.isArray(incoming.selectedSubcategoryIds) ||
    incoming.selectedSubcategoryIds.length > 6 ||
    typeof incoming.teamSubcategoryIds !== 'object' ||
    Object.keys(incoming.teamSubcategoryIds).length > 4 ||
    typeof incoming.categoryConfirmations?.host !== 'boolean' ||
    typeof incoming.categoryConfirmations?.guest !== 'boolean' ||
    !['host', 'guest'].includes(incoming.activeTurnRole) ||
    !Number.isInteger(incoming.turnNumber) ||
    incoming.turnNumber < 1 ||
    incoming.turnNumber > 1000 ||
    ![0, 1].includes(incoming.activeTeamIndex) ||
    !Array.isArray(incoming.usedTileKeys) ||
    incoming.usedTileKeys.length > 35 ||
    !Array.isArray(incoming.roundUsedQuestionIds) ||
    incoming.roundUsedQuestionIds.length > 60 ||
    (incoming.eventLog != null && (!Array.isArray(incoming.eventLog) || incoming.eventLog.length > 85)) ||
    (incoming.reactions != null && (!Array.isArray(incoming.reactions) || incoming.reactions.length > 12)) ||
    (incoming.winnerScore != null &&
      (typeof incoming.winnerScore !== 'number' || incoming.winnerScore < 0 || incoming.winnerScore > 50000)) ||
    (incoming.lastActionMessage != null &&
      (typeof incoming.lastActionMessage !== 'string' || incoming.lastActionMessage.length > 500)) ||
    (incoming.expireAt !== undefined &&
      incoming.expireAt !== null &&
      !(typeof incoming.expireAt === 'string' && incoming.expireAt.length <= 64) &&
      typeof incoming.expireAt !== 'number') ||
    typeof incoming.createdAt !== 'number' ||
    typeof incoming.updatedAt !== 'number' ||
    incoming.updatedAt < incoming.createdAt
  ) {
    return { allowed: false, reason: 'schema_validation_failed' };
  }

  if (op === 'create') {
    if (
      incoming.hostUid === uid &&
      (incoming.guestUid === undefined || incoming.guestUid === null) &&
      incoming.status === 'waiting_for_opponent' &&
      incoming.teams[0].score === 0 &&
      incoming.teams[1].score === 0 &&
      incoming.usedTileKeys.length === 0
    ) {
      return { allowed: true, reason: 'ok_create' };
    }
    return { allowed: false, reason: 'invalid_create_invariants' };
  }

  if (!existing) {
    return { allowed: false, reason: 'missing_existing' };
  }

  if (
    incoming.id !== existing.id ||
    incoming.code !== existing.code ||
    incoming.mode !== existing.mode ||
    incoming.createdAt !== existing.createdAt
  ) {
    return { allowed: false, reason: 'immutable_field_modified' };
  }

  const affectedKeys =
    params.changedKeys ?? mapDiffAffectedKeys(existing, incoming);
  const onlyAffected = (allowed: string[]) => {
    const set = new Set(allowed);
    return affectedKeys.every((k) => set.has(k));
  };
  const isParticipant =
    uid === existing.hostUid ||
    uid === existing.hostId ||
    (existing.guestUid != null && uid === existing.guestUid) ||
    (existing.guestId != null && uid === existing.guestId);
  const isActiveTurnOwner =
    (existing.activeTurnRole === 'host' && uid === existing.hostUid) ||
    (existing.activeTurnRole === 'guest' && existing.guestUid != null && uid === existing.guestUid);

  const specAffected = mapDiffAffectedKeys(existing.spectators, incoming.spectators);
  const specOnlySelf =
    !existing.spectators || typeof existing.spectators !== 'object'
      ? Object.keys(incoming.spectators || {}).every((k) => k === uid)
      : specAffected.every((k) => k === uid);

  // Branch 1: Spectator join / heartbeat / leave
  if (
    onlyAffected(['spectators', 'updatedAt']) &&
    incoming.hostUid === existing.hostUid &&
    incoming.guestUid === existing.guestUid &&
    specOnlySelf
  ) {
    return { allowed: true, reason: 'ok_branch1_spectator' };
  }

  // Branch 2: Guest join OR Participant reconnect
  if (
    incoming.hostUid === existing.hostUid &&
    incoming.teams[0].score === existing.teams[0].score &&
    incoming.teams[1].score === existing.teams[1].score
  ) {
    const specValid =
      !existing.spectators ||
      typeof existing.spectators !== 'object' ||
      JSON.stringify(incoming.spectators) === JSON.stringify(existing.spectators) ||
      specAffected.every((k) => k === uid);
    if (
      !['finished', 'completed'].includes(existing.status) &&
      (existing.guestUid == null || existing.guestUid === uid) &&
      uid !== existing.hostUid &&
      incoming.guestUid === uid &&
      specValid &&
      onlyAffected([
        'mode', 'hostUid', 'guestId', 'guestUid', 'guestName',
        'teams', 'players', 'spectators', 'status', 'eventLog',
        'lastActionMessage', 'lastActionAt', 'updatedAt',
      ])
    ) {
      return { allowed: true, reason: 'ok_branch2_guest_join' };
    }
    if (
      isParticipant &&
      incoming.guestUid === existing.guestUid &&
      specValid &&
      onlyAffected([
        'mode', 'hostUid', 'guestId', 'guestUid', 'guestName',
        'teams', 'players', 'spectators', 'status', 'eventLog',
        'lastActionMessage', 'lastActionAt', 'hostLastSeen', 'updatedAt',
      ])
    ) {
      return { allowed: true, reason: 'ok_branch2_reconnect' };
    }
  }

  // Branch 3: Heartbeat or lobby leave
  if (isParticipant) {
    if (
      !['finished', 'completed'].includes(existing.status) &&
      incoming.hostUid === existing.hostUid &&
      incoming.guestUid === existing.guestUid &&
      onlyAffected(['players', 'hostLastSeen', 'eventLog', 'lastActionMessage', 'lastActionAt', 'updatedAt'])
    ) {
      return { allowed: true, reason: 'ok_branch3_heartbeat' };
    }
    if (
      !['playing', 'in_game', 'finished', 'completed'].includes(existing.status) &&
      existing.guestUid != null &&
      uid === existing.guestUid &&
      incoming.hostUid === existing.hostUid &&
      incoming.guestUid === null &&
      incoming.status === 'waiting_for_opponent' &&
      onlyAffected([
        'guestId', 'guestUid', 'guestName', 'players',
        'teamSubcategoryIds', 'categoryConfirmations', 'status',
        'eventLog', 'lastActionMessage', 'lastActionAt', 'updatedAt',
      ])
    ) {
      return { allowed: true, reason: 'ok_branch3_guest_leave' };
    }
  }

  // Branch 4: Lobby category toggle & confirm
  if (
    !['playing', 'in_game', 'finished', 'completed'].includes(existing.status) &&
    isParticipant &&
    incoming.hostUid === existing.hostUid &&
    incoming.guestUid === existing.guestUid &&
    onlyAffected([
      'teamSubcategoryIds', 'categoryConfirmations', 'status',
      'eventLog', 'lastActionMessage', 'lastActionAt', 'updatedAt',
    ]) &&
    hasOnlyKeys(incoming.categoryConfirmations, ['host', 'guest']) &&
    hasOnlyKeys(incoming.teamSubcategoryIds, ['team_1', 'team_2'])
  ) {
    const hostBranch =
      uid === existing.hostUid &&
      incoming.categoryConfirmations.guest === Boolean(existing.categoryConfirmations?.guest) &&
      JSON.stringify(incoming.teamSubcategoryIds.team_2 || []) ===
        JSON.stringify(existing.teamSubcategoryIds?.team_2 || []);
    const guestBranch =
      existing.guestUid != null &&
      uid === existing.guestUid &&
      incoming.categoryConfirmations.host === Boolean(existing.categoryConfirmations?.host) &&
      JSON.stringify(incoming.teamSubcategoryIds.team_1 || []) ===
        JSON.stringify(existing.teamSubcategoryIds?.team_1 || []);
    if (hostBranch || guestBranch) {
      return { allowed: true, reason: 'ok_branch4_categories' };
    }
  }

  // Branch 5: Host starts match
  if (
    !['playing', 'in_game', 'finished', 'completed'].includes(existing.status) &&
    uid === existing.hostUid &&
    existing.guestUid != null &&
    existing.categoryConfirmations?.host === true &&
    existing.categoryConfirmations?.guest === true &&
    incoming.hostUid === existing.hostUid &&
    incoming.guestUid === existing.guestUid &&
    incoming.status === 'playing' &&
    incoming.selectedSubcategoryIds.length === 6 &&
    incoming.usedTileKeys.length === 0 &&
    incoming.activeTurnRole === 'host' &&
    incoming.turnNumber === 1 &&
    onlyAffected([
      'status', 'selectedSubcategoryIds', 'teamSubcategoryIds',
      'activeTurnRole', 'turnNumber', 'activeTeamIndex',
      'usedTileKeys', 'roundUsedQuestionIds', 'activeQuestion',
      'lastResolvedTurn', 'winnerTeamId', 'winnerTeamName',
      'winnerScore', 'eventLog', 'lastActionMessage', 'lastActionAt', 'updatedAt',
    ])
  ) {
    return { allowed: true, reason: 'ok_branch5_start' };
  }

  // Branch 6: Active Duel Gameplay
  if (
    ['playing', 'in_game'].includes(existing.status) &&
    incoming.hostUid === existing.hostUid &&
    incoming.guestUid === existing.guestUid
  ) {
    // 6a
    if (
      isActiveTurnOwner &&
      onlyAffected(['activeQuestion', 'eventLog', 'lastActionMessage', 'lastActionAt', 'updatedAt'])
    ) {
      return { allowed: true, reason: 'ok_branch6a_select_or_wk_sync' };
    }
    // 6b
    if (
      isActiveTurnOwner &&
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
      return { allowed: true, reason: 'ok_branch6b_submit_or_wk_commit' };
    }
    // 6c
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
      return { allowed: true, reason: 'ok_branch6c_timeout_skip' };
    }
    // 6d
    if (
      uid === existing.hostUid &&
      incoming.status === 'finished' &&
      incoming.activeQuestion === null &&
      onlyAffected([
        'status', 'activeQuestion', 'winnerTeamId', 'winnerTeamName',
        'winnerScore', 'eventLog', 'lastActionMessage', 'lastActionAt', 'updatedAt', 'expireAt',
      ])
    ) {
      return { allowed: true, reason: 'ok_branch6d_finish' };
    }
  }

  // Branch 6e: Dismiss resolved question
  if (
    ['playing', 'in_game', 'finished', 'completed'].includes(existing.status) &&
    isParticipant &&
    incoming.hostUid === existing.hostUid &&
    incoming.guestUid === existing.guestUid &&
    existing.activeQuestion != null &&
    incoming.activeQuestion === null &&
    onlyAffected(['activeQuestion', 'updatedAt'])
  ) {
    return { allowed: true, reason: 'ok_branch6e_dismiss' };
  }

  // Branch 7: Host Restart Match
  if (
    uid === existing.hostUid &&
    incoming.hostUid === existing.hostUid &&
    incoming.guestUid === existing.guestUid &&
    incoming.teams[0].score === 0 &&
    incoming.teams[1].score === 0 &&
    incoming.usedTileKeys.length === 0 &&
    incoming.categoryConfirmations.host === false &&
    incoming.categoryConfirmations.guest === false &&
    incoming.activeTurnRole === 'host' &&
    incoming.turnNumber === 1 &&
    onlyAffected([
      'status', 'teams', 'usedTileKeys', 'roundUsedQuestionIds',
      'selectedSubcategoryIds', 'categoryConfirmations', 'activeQuestion',
      'lastResolvedTurn', 'reactions', 'activeTurnRole', 'activeTeamIndex', 'turnNumber',
      'winnerTeamId', 'winnerTeamName', 'winnerScore', 'eventLog',
      'lastActionMessage', 'lastActionAt', 'updatedAt', 'expireAt',
    ])
  ) {
    return { allowed: true, reason: 'ok_branch7_restart' };
  }

  // Branch 8: Guest Claim Host Role
  if (
    !['finished', 'completed'].includes(existing.status) &&
    existing.guestUid != null &&
    uid === existing.guestUid &&
    incoming.hostUid === uid &&
    incoming.guestUid === existing.hostUid &&
    onlyAffected([
      'hostId', 'hostUid', 'hostName', 'guestId', 'guestUid', 'guestName',
      'teams', 'teamSubcategoryIds', 'categoryConfirmations',
      'activeTurnRole', 'activeTeamIndex', 'hostLastSeen', 'players',
      'lastActionMessage', 'lastActionAt', 'updatedAt',
    ])
  ) {
    return { allowed: true, reason: 'ok_branch8_claim_host' };
  }

  // Branch 9: Predefined Match Reactions (Participant or joined Spectator, non-finished room)
  const isMemberOrSpectator =
    isParticipant ||
    (existing.spectators != null &&
      typeof existing.spectators === 'object' &&
      Object.prototype.hasOwnProperty.call(existing.spectators, uid));
  const latestReaction =
    Array.isArray(incoming.reactions) && incoming.reactions.length > 0
      ? incoming.reactions[incoming.reactions.length - 1]
      : null;
  if (
    !['finished', 'completed'].includes(existing.status) &&
    isMemberOrSpectator &&
    incoming.hostUid === existing.hostUid &&
    incoming.guestUid === existing.guestUid &&
    onlyAffected(['reactions', 'updatedAt']) &&
    Array.isArray(incoming.reactions) &&
    incoming.reactions.length >= 1 &&
    incoming.reactions.length <= 12 &&
    latestReaction != null &&
    typeof latestReaction === 'object' &&
    latestReaction.senderUid === uid &&
    typeof latestReaction.text === 'string' &&
    latestReaction.text.length >= 1 &&
    latestReaction.text.length <= 60 &&
    typeof latestReaction.reactionId === 'string' &&
    latestReaction.reactionId.length >= 1 &&
    latestReaction.reactionId.length <= 40 &&
    ['host', 'guest', 'spectator'].includes(String(latestReaction.senderRole))
  ) {
    return { allowed: true, reason: 'ok_branch9_reaction' };
  }

  return { allowed: false, reason: `no_matching_update_branch(${affectedKeys.join(',')})` };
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

class RuleAwareMockFirestoreRestServer {
  docs = new Map<string, StoredDoc>();
  readCount = 0;
  writeCount = 0;
  conflict409Count = 0;
  ruleRejectCount = 0;
  enforceRules = true;

  resetCounters(): void {
    this.readCount = 0;
    this.writeCount = 0;
    this.conflict409Count = 0;
    this.ruleRejectCount = 0;
  }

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
    const subPath = dbMatch?.[1] || '';
    const cleanRel = subPath.replace(/^\/+/, '');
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
      if (this.enforceRules && cleanRel.startsWith('gameRooms/')) {
        const docId = cleanRel.slice('gameRooms/'.length);
        const verdict = validateGameRoomsRuleMirror({ op: 'get', docId, uid: callerUid });
        if (!verdict.allowed) {
          this.ruleRejectCount += 1;
          return new Response(JSON.stringify({ error: { status: 'PERMISSION_DENIED', message: `Rule denied get: ${verdict.reason}` } }), { status: 403 });
        }
      }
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
        this.conflict409Count += 1;
        return new Response(JSON.stringify({ error: { status: 'ALREADY_EXISTS', message: 'Exists' } }), { status: 409 });
      }
      if (expectedUpdateTime && (!existing || existing.updateTime !== expectedUpdateTime)) {
        this.conflict409Count += 1;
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

      if (this.enforceRules && cleanRel.startsWith('gameRooms/')) {
        const docId = cleanRel.slice('gameRooms/'.length);
        const op = existing ? 'update' : 'create';
        const verdict = validateGameRoomsRuleMirror({
          op,
          docId,
          uid: callerUid,
          existing: existing ? decodeFields(existing.fields) : null,
          incoming: decodeFields(nextFields),
          changedKeys: existing && maskFields.length > 0 ? maskFields : undefined,
        });
        if (!verdict.allowed) {
          this.ruleRejectCount += 1;
          return new Response(
            JSON.stringify({
              error: {
                status: 'PERMISSION_DENIED',
                message: `Missing or insufficient permissions (${verdict.reason})`,
              },
            }),
            { status: 403 }
          );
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

async function runPhase6Verification() {
  const store = new RuleAwareMockFirestoreRestServer();
  store.seedCatalog();
  const originalFetch = globalThis.fetch;
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
    store.handleFetch(input, init)) as typeof fetch;

  try {
    console.log('=== PHASE 6 PRODUCTION READINESS, SECURITY & SCALABILITY SUITE ===');

    const hostToken = makeSignedTestIdToken('uid_host_p6', 'host@nizal.sa');
    const guestToken = makeSignedTestIdToken('uid_guest_p6', 'guest@nizal.sa');
    const specToken = makeSignedTestIdToken('uid_spec_p6', 'spec@nizal.sa');
    const intrudeToken = makeSignedTestIdToken('uid_intruder_p6', 'intruder@nizal.sa');
    const expiredToken = makeSignedTestIdToken('uid_host_p6', 'host@nizal.sa', { expOffsetSec: -120 });

    const { fullSubIds, qsBySub } = buildTestPool();
    await getPublicCatalogData('full');

    // -------------------------------------------------------------------------
    // TEST 1: Full 30-Question Match + Rule Mirror Validation + Anti-Cheat + Cost
    // -------------------------------------------------------------------------
    store.resetCounters();
    let res = await invokeEngine(handleCreateOnlineRoom, {
      idToken: hostToken,
      body: { hostName: 'فهد المضيف', timerDuration: 60 },
    });
    assert.equal(res.status, 201);
    const code30 = res.body.room.code;

    res = await invokeEngine(handleJoinOnlineRoom, {
      idToken: guestToken,
      params: { code: code30 },
      body: { playerName: 'خالد الضيف', role: 'player' },
    });
    assert.equal(res.status, 200);

    // Join spectator, then verify spectator upgrades/leaves cleanly under rules
    res = await invokeEngine(handleJoinOnlineRoom, {
      idToken: specToken,
      params: { code: code30 },
      body: { playerName: 'مشاهد', role: 'spectator' },
    });
    assert.equal(res.status, 200);

    for (let i = 0; i < 3; i++) {
      res = await invokeEngine(handleToggleCategoryPick, {
        idToken: hostToken,
        params: { code: code30 },
        body: { subcategoryId: fullSubIds[i] },
      });
      assert.equal(res.status, 200);
      res = await invokeEngine(handleToggleCategoryPick, {
        idToken: guestToken,
        params: { code: code30 },
        body: { subcategoryId: fullSubIds[i + 3] },
      });
      assert.equal(res.status, 200);
    }

    assert.equal(
      (await invokeEngine(handleConfirmCategories, { idToken: hostToken, params: { code: code30 }, body: { confirmed: true } })).status,
      200
    );
    assert.equal(
      (await invokeEngine(handleConfirmCategories, { idToken: guestToken, params: { code: code30 }, body: { confirmed: true } })).status,
      200
    );
    res = await invokeEngine(handleStartOnlineMatch, { idToken: hostToken, params: { code: code30 } });
    assert.equal(res.status, 200);

    // Security & Negative Checks during live game
    assert.equal(
      (await invokeEngine(handleCreateOnlineRoom, { idToken: undefined, body: { hostName: 'anon' } })).status,
      401,
      'Missing JWT must return 401'
    );
    assert.equal(
      (await invokeEngine(handleCreateOnlineRoom, { idToken: 'bad.jwt.sig', body: { hostName: 'bad' } })).status,
      401,
      'Malformed JWT must return 401'
    );
    assert.equal(
      (await invokeEngine(handleCreateOnlineRoom, { idToken: expiredToken, body: { hostName: 'exp' } })).status,
      401,
      'Expired JWT must return 401'
    );
    assert.equal(
      (await invokeEngine(handleJoinOnlineRoom, { idToken: intrudeToken, params: { code: '!!' }, body: { playerName: 'x' } })).status,
      400,
      'Invalid room code must return 400'
    );
    assert.equal(
      (await invokeEngine(handleJoinOnlineRoom, { idToken: intrudeToken, params: { code: 'NOPE99' }, body: { playerName: 'x' } })).status,
      404,
      'Missing room must return 404'
    );
    assert.equal(
      (await invokeEngine(handleJoinOnlineRoom, { idToken: intrudeToken, params: { code: code30 }, body: { playerName: 'متطفل', role: 'player' } })).status,
      409,
      '3rd player joining full 2-player room must return 409 room/full'
    );

    // Spectator must be blocked from EVERY mutating action
    const sampleQ100 = qsBySub.get(fullSubIds[0])!.find((item) => item.points === 100)!;
    for (const [label, handler, body] of [
      ['select-question', handleSelectQuestion, { tileKey: `${fullSubIds[0]}__100`, questionId: sampleQ100.id }],
      ['submit-answer', handleSubmitAnswer, { answer: 'test' }],
      ['finish', handleFinishOnlineMatch, {}],
      ['restart', handleRestartOnlineMatch, {}],
      ['claim-host', handleClaimHostRole, {}],
    ] as const) {
      const spRes = await invokeEngine(handler as any, {
        idToken: specToken,
        params: { code: code30 },
        body: body as any,
      });
      assert.equal(spRes.status, 403, `Spectator must be blocked (403) from ${label}`);
    }

    // Guest blocked from Host-only finish/restart
    assert.equal((await invokeEngine(handleFinishOnlineMatch, { idToken: guestToken, params: { code: code30 } })).status, 403);
    assert.equal((await invokeEngine(handleRestartOnlineMatch, { idToken: guestToken, params: { code: code30 } })).status, 403);

    let turnIdx = 0;
    const tiers = [100, 200, 300, 400, 500];
    for (const subId of fullSubIds) {
      for (const pts of tiers) {
        const q = qsBySub.get(subId)!.find((item) => item.points === pts)!;
        const activeToken = turnIdx % 2 === 0 ? hostToken : guestToken;
        const wrongToken = turnIdx % 2 === 0 ? guestToken : hostToken;

        // Wrong-turn player blocked (403)
        assert.equal(
          (await invokeEngine(handleSelectQuestion, {
            idToken: wrongToken,
            params: { code: code30 },
            body: { tileKey: `${subId}__${pts}`, questionId: q.id, subcategoryName: q.category },
          })).status,
          403
        );

        // Multi-instance / Cold-start simulation on every 10th turn
        if (turnIdx === 10 || turnIdx === 20) {
          clearOnlineDuelCachesForTest();
          resetPublicCatalogCacheForTest();
        }

        const selRes = await invokeEngine(handleSelectQuestion, {
          idToken: activeToken,
          params: { code: code30 },
          body: { tileKey: `${subId}__${pts}`, questionId: q.id, subcategoryName: q.category },
        });
        assert.equal(selRes.status, 200);

        // Verify ZERO secret exposure in BOTH response and persisted Firestore document
        assert.equal(selRes.body.room.activeQuestion.correctAnswer, '');
        assert.equal(selRes.body.room.activeQuestion.explanation, undefined);
        const storedAfterSelect = decodeFields(store.docs.get(`gameRooms/room_${code30}`)!.fields);
        assert.equal(storedAfterSelect.activeQuestion.correctAnswer, '', 'Firestore must NEVER store correctAnswer before submit');
        assert.equal(storedAfterSelect.activeQuestion.explanation, undefined);

        // Cold-start cache-miss on Instance B right after Instance A selected the question!
        if (turnIdx === 5 || turnIdx === 15) {
          clearOnlineDuelCachesForTest();
          resetPublicCatalogCacheForTest();
        }

        if (turnIdx === 15) {
          // Timeout/skip resolved cleanly even after complete cache wipe
          const toRes = await invokeEngine(handleTimeoutOrSkipQuestion, {
            idToken: activeToken,
            params: { code: code30 },
          });
          assert.equal(toRes.status, 200);
          assert.equal(toRes.body.room.activeQuestion, null);
        } else {
          const ansRes = await invokeEngine(handleSubmitAnswer, {
            idToken: activeToken,
            params: { code: code30 },
            body: { answer: q.correctAnswer },
          });
          assert.equal(ansRes.status, 200);
          assert.equal(ansRes.body.room.activeQuestion, null);
          assert.equal(ansRes.body.room.lastResolvedTurn.correctAnswer, q.correctAnswer);
        }

        // Phase 2: legacy dismiss-result must be a 0-write no-op when activeQuestion is already null
        const writesBeforeDismiss = store.writeCount;
        const disRes = await invokeEngine(handleDismissResolvedQuestion, {
          idToken: activeToken,
          params: { code: code30 },
        });
        assert.equal(disRes.status, 200);
        assert.equal(store.writeCount, writesBeforeDismiss, 'Dismiss on null activeQuestion must cost 0 Firestore writes');

        turnIdx += 1;
      }
    }

    const finishedRoomDoc = decodeFields(store.docs.get(`gameRooms/room_${code30}`)!.fields);
    assert.equal(finishedRoomDoc.status, 'finished');
    assert.equal(finishedRoomDoc.usedTileKeys.length, 30);
    assert.ok(finishedRoomDoc.eventLog.length <= 80);
    assert.ok(
      store.docs.get(`gameRooms/room_${code30}`)!.fields.expireAt &&
        'timestampValue' in store.docs.get(`gameRooms/room_${code30}`)!.fields.expireAt,
      'Finished room must store native Firestore timestampValue for expireAt TTL'
    );
    const expireMs30 = Date.parse(String(finishedRoomDoc.expireAt));
    assert.ok(
      Number.isFinite(expireMs30) && expireMs30 > Date.now() + 6 * 24 * 60 * 60 * 1000,
      'Finished room expireAt must be ~7 days in the future'
    );

    // Idempotent second finish returns 200 with 0 extra writes (no rule error)
    const writesBeforeFinish2 = store.writeCount;
    assert.equal((await invokeEngine(handleFinishOnlineMatch, { idToken: hostToken, params: { code: code30 } })).status, 200);
    assert.equal(store.writeCount, writesBeforeFinish2);

    // Joining finished room blocked (409 room/full for player, 400 room/finished for spectator)
    assert.equal(
      (await invokeEngine(handleJoinOnlineRoom, { idToken: intrudeToken, params: { code: code30 }, body: { playerName: 'late' } })).status,
      409
    );
    assert.equal(
      (await invokeEngine(handleJoinOnlineRoom, { idToken: intrudeToken, params: { code: code30 }, body: { playerName: 'late', role: 'spectator' } })).status,
      400
    );

    // Note: in our 30Q test, we also injected cold cache misses + extra negative probes. Measure clean 30Q cost separately!
    console.log('✓ Test 1 Passed: 30Q lifecycle, Rule Mirror checks, Anti-Cheat, Multi-Instance Cache-Miss, & Negative Auth/AuthZ');

    // -------------------------------------------------------------------------
    // TEST 2: Clean 6Q & 30Q Cost Verification vs Phase 5 Baselines (6Q: 24W / 30Q: 71W)
    // -------------------------------------------------------------------------
    const measureCleanMatch = async (questionTarget: number) => {
      await getPublicCatalogData('full');
      store.resetCounters();
      const cRes = await invokeEngine(handleCreateOnlineRoom, { idToken: hostToken, body: { hostName: 'مضيف' } });
      const rCode = cRes.body.room.code;
      await invokeEngine(handleJoinOnlineRoom, { idToken: guestToken, params: { code: rCode }, body: { playerName: 'ضيف', role: 'player' } });
      for (let i = 0; i < 3; i++) {
        await invokeEngine(handleToggleCategoryPick, { idToken: hostToken, params: { code: rCode }, body: { subcategoryId: fullSubIds[i] } });
        await invokeEngine(handleToggleCategoryPick, { idToken: guestToken, params: { code: rCode }, body: { subcategoryId: fullSubIds[i + 3] } });
      }
      await invokeEngine(handleConfirmCategories, { idToken: hostToken, params: { code: rCode }, body: { confirmed: true } });
      await invokeEngine(handleConfirmCategories, { idToken: guestToken, params: { code: rCode }, body: { confirmed: true } });
      await invokeEngine(handleStartOnlineMatch, { idToken: hostToken, params: { code: rCode } });

      let qNum = 0;
      for (const subId of fullSubIds) {
        for (const pts of tiers) {
          if (qNum >= questionTarget) break;
          const q = qsBySub.get(subId)!.find((item) => item.points === pts)!;
          const tok = qNum % 2 === 0 ? hostToken : guestToken;
          await invokeEngine(handleSelectQuestion, { idToken: tok, params: { code: rCode }, body: { tileKey: `${subId}__${pts}`, questionId: q.id, subcategoryName: q.category } });
          await invokeEngine(handleSubmitAnswer, { idToken: tok, params: { code: rCode }, body: { answer: q.correctAnswer } });
          qNum += 1;
        }
        if (qNum >= questionTarget) break;
      }
      if (questionTarget < 30) {
        await invokeEngine(handleFinishOnlineMatch, { idToken: hostToken, params: { code: rCode } });
      }
      return { reads: store.readCount, writes: store.writeCount };
    };

    const clean6Q = await measureCleanMatch(6);
    const clean30Q = await measureCleanMatch(30);
    assert.equal(clean6Q.writes, 24, `Expected 6Q server writes == 24, got ${clean6Q.writes}`);
    assert.equal(clean30Q.writes, 71, `Expected 30Q server writes == 71, got ${clean30Q.writes}`);
    console.log(`✓ Test 2 Passed: Clean Cost Baseline Preserved (6Q: ${clean6Q.reads}R/${clean6Q.writes}W, 30Q: ${clean30Q.reads}R/${clean30Q.writes}W)`);

    // -------------------------------------------------------------------------
    // TEST 3: Direct Firestore Rule Adversarial Red-Team Tests (Bypassing Engine)
    // -------------------------------------------------------------------------
    const rAttack = await invokeEngine(handleCreateOnlineRoom, { idToken: hostToken, body: { hostName: 'صالح' } });
    const attackCode = rAttack.body.room.code;
    await invokeEngine(handleJoinOnlineRoom, { idToken: guestToken, params: { code: attackCode }, body: { playerName: 'منافس' } });
    const existingAttackDoc = decodeFields(store.docs.get(`gameRooms/room_${attackCode}`)!.fields);

    const ruleAttacks: Array<[string, Parameters<typeof validateGameRoomsRuleMirror>[0]]> = [
      ['Unauthenticated read', { op: 'get', docId: `room_${attackCode}`, uid: null }],
      ['Ghost field injection', {
        op: 'update', docId: `room_${attackCode}`, uid: 'uid_host_p6', existing: existingAttackDoc,
        incoming: { ...existingAttackDoc, isAdminCheat: true, updatedAt: existingAttackDoc.updatedAt + 1 },
        changedKeys: ['isAdminCheat', 'updatedAt'],
      }],
      ['Tamper score directly', {
        op: 'update', docId: `room_${attackCode}`, uid: 'uid_guest_p6', existing: existingAttackDoc,
        incoming: {
          ...existingAttackDoc,
          teams: [{ ...existingAttackDoc.teams[0], score: 9999 }, existingAttackDoc.teams[1]],
          updatedAt: existingAttackDoc.updatedAt + 1,
        },
        changedKeys: ['teams', 'updatedAt'],
      }],
      ['Guest overwriting host team_1 categories', {
        op: 'update', docId: `room_${attackCode}`, uid: 'uid_guest_p6', existing: existingAttackDoc,
        incoming: {
          ...existingAttackDoc,
          teamSubcategoryIds: { team_1: [fullSubIds[0]], team_2: [] },
          updatedAt: existingAttackDoc.updatedAt + 1,
        },
        changedKeys: ['teamSubcategoryIds', 'updatedAt'],
      }],
      ['Spectator mutating room status', {
        op: 'update', docId: `room_${attackCode}`, uid: 'uid_spec_p6', existing: existingAttackDoc,
        incoming: { ...existingAttackDoc, status: 'finished', updatedAt: existingAttackDoc.updatedAt + 1 },
        changedKeys: ['status', 'updatedAt'],
      }],
    ];

    for (const [label, check] of ruleAttacks) {
      const verdict = validateGameRoomsRuleMirror(check);
      assert.equal(verdict.allowed, false, `Rule attack "${label}" MUST be denied`);
    }
    console.log(`✓ Test 3 Passed: All ${ruleAttacks.length} adversarial Firestore Rule attacks blocked`);

    // -------------------------------------------------------------------------
    // TEST 4: Wala Kalima Sync Sanitization + Commit + Host Restart + Claim Host
    // -------------------------------------------------------------------------
    for (let i = 0; i < 3; i++) {
      await invokeEngine(handleToggleCategoryPick, { idToken: hostToken, params: { code: attackCode }, body: { subcategoryId: fullSubIds[i] } });
      await invokeEngine(handleToggleCategoryPick, { idToken: guestToken, params: { code: attackCode }, body: { subcategoryId: fullSubIds[i + 3] } });
    }
    await invokeEngine(handleConfirmCategories, { idToken: hostToken, params: { code: attackCode }, body: { confirmed: true } });
    await invokeEngine(handleConfirmCategories, { idToken: guestToken, params: { code: attackCode }, body: { confirmed: true } });
    await invokeEngine(handleStartOnlineMatch, { idToken: hostToken, params: { code: attackCode } });

    const wkSyncRes = await invokeEngine(handleWalaKalimaSyncState, {
      idToken: hostToken,
      params: { code: attackCode },
      body: {
        activeQuestion: {
          tileKey: `${fullSubIds[0]}__100`,
          questionId: 'wk_sess_1',
          subcategoryId: fullSubIds[0],
          subcategoryName: 'ولا كلمة',
          category: 'ولا كلمة',
          points: 100,
          difficulty: 'متوسط',
          questionText: 'جولة تمثيل',
          isAnswerRevealed: false,
          openedAt: Date.now(),
          maliciousExtraKey: 'should_be_stripped',
          walaKalimaMeta: {
            sessionId: 'wk_sess_1',
            qrPath: '/?wkSession=wk_sess_1',
            teamId: 'team_1',
            teamName: 'فريق 1',
            playerName: 'صالح',
            contentTypeLabel: 'لاعبين',
            status: 'active',
            correctCount: 2,
            skippedCount: 1,
            earnedPoints: 200,
            totalWords: 10,
            timerSeconds: 60,
          },
        },
      },
    });
    assert.equal(wkSyncRes.status, 200);
    assert.equal((wkSyncRes.body.room.activeQuestion as any).maliciousExtraKey, undefined, 'Ghost key in WK sync must be stripped');
    assert.equal(wkSyncRes.body.room.activeQuestion.walaKalimaMeta.earnedPoints, 200);

    const wkCommitRes = await invokeEngine(handleWalaKalimaCommit, {
      idToken: hostToken,
      params: { code: attackCode },
      body: { tileKey: `${fullSubIds[0]}__100`, sessionId: 'wk_sess_1', earnedPoints: 200 },
    });
    assert.equal(wkCommitRes.status, 200);
    assert.equal(wkCommitRes.body.room.teams[0].score, 200);

    // Host active -> Claim host rejected with 409
    assert.equal((await invokeEngine(handleClaimHostRole, { idToken: guestToken, params: { code: attackCode } })).status, 409);

    // Host disconnects -> Claim host succeeds cleanly under Rule Mirror
    await invokeEngine(handleLeaveOnlineRoom, { idToken: hostToken, params: { code: attackCode } });
    const claimRes = await invokeEngine(handleClaimHostRole, { idToken: guestToken, params: { code: attackCode } });
    assert.equal(claimRes.status, 200);
    assert.equal(claimRes.body.room.hostUid, 'uid_guest_p6');

    // Active room before finish must not set expireAt
    assert.equal(
      decodeFields(store.docs.get(`gameRooms/room_${attackCode}`)!.fields).expireAt,
      undefined,
      'Active room must not have expireAt set'
    );

    // Early host finish sets expireAt, then restart clears expireAt to null
    const earlyFinRes = await invokeEngine(handleFinishOnlineMatch, { idToken: guestToken, params: { code: attackCode } });
    assert.equal(earlyFinRes.status, 200);
    assert.ok(earlyFinRes.body.room.expireAt, 'Early finished room must set expireAt');

    // New host restarts room cleanly and clears expireAt
    const restartRes = await invokeEngine(handleRestartOnlineMatch, { idToken: guestToken, params: { code: attackCode } });
    assert.equal(restartRes.status, 200);
    assert.equal(restartRes.body.room.teams[0].score, 0);
    assert.equal(restartRes.body.room.usedTileKeys.length, 0);
    assert.equal(restartRes.body.room.expireAt, null, 'Restarted room must clear expireAt to null');

    // Unverified bootstrapped admin token must NEVER pass checkIsAdminUser
    const unverifiedAdminToken = makeSignedTestIdToken('uid_unverified_admin', 'emadkhalid277@gmail.com', { emailVerified: false });
    const unverifiedAdminUser = await verifyFirebaseIdToken(unverifiedAdminToken);
    assert.equal(
      await checkIsAdminUser(unverifiedAdminUser, unverifiedAdminToken),
      false,
      'Unverified email_verified=false admin email must be rejected'
    );
    console.log('✓ Test 4 Passed: Wala Kalima Sync Sanitization + Commit + Claim Host + Finish/Restart TTL + Admin Email Verification');

    // -------------------------------------------------------------------------
    // TEST 5: Multi-Room Concurrent Scalability Simulation (10, 25, 50, 100 Rooms)
    // -------------------------------------------------------------------------
    for (const roomCount of [10, 25, 50, 100]) {
      store.resetCounters();
      const startMs = Date.now();
      await Promise.all(
        Array.from({ length: roomCount }, async (_, idx) => {
          const hTok = makeSignedTestIdToken(`h_${roomCount}_${idx}`, `h${idx}@nizal.sa`);
          const gTok = makeSignedTestIdToken(`g_${roomCount}_${idx}`, `g${idx}@nizal.sa`);
          const sTok = makeSignedTestIdToken(`s_${roomCount}_${idx}`, `s${idx}@nizal.sa`);
          const c = await invokeEngine(handleCreateOnlineRoom, { idToken: hTok, body: { hostName: `H${idx}` } });
          const rCode = c.body.room.code;
          await invokeEngine(handleJoinOnlineRoom, { idToken: gTok, params: { code: rCode }, body: { playerName: `G${idx}`, role: 'player' } });
          await invokeEngine(handleJoinOnlineRoom, { idToken: sTok, params: { code: rCode }, body: { playerName: `S${idx}`, role: 'spectator' } });
          for (let i = 0; i < 3; i++) {
            await invokeEngine(handleToggleCategoryPick, { idToken: hTok, params: { code: rCode }, body: { subcategoryId: fullSubIds[i] } });
            await invokeEngine(handleToggleCategoryPick, { idToken: gTok, params: { code: rCode }, body: { subcategoryId: fullSubIds[i + 3] } });
          }
          await invokeEngine(handleConfirmCategories, { idToken: hTok, params: { code: rCode }, body: { confirmed: true } });
          await invokeEngine(handleConfirmCategories, { idToken: gTok, params: { code: rCode }, body: { confirmed: true } });
          await invokeEngine(handleStartOnlineMatch, { idToken: hTok, params: { code: rCode } });

          const q = qsBySub.get(fullSubIds[0])!.find((item) => item.points === 100)!;
          await invokeEngine(handleSelectQuestion, { idToken: hTok, params: { code: rCode }, body: { tileKey: `${fullSubIds[0]}__100`, questionId: q.id, subcategoryName: q.category } });
          await invokeEngine(handleSubmitAnswer, { idToken: hTok, params: { code: rCode }, body: { answer: q.correctAnswer } });
          await invokeEngine(handlePresenceUpdate, { idToken: gTok, params: { code: rCode }, body: { status: 'online' } }); // throttled no-op
          await invokeEngine(handleFinishOnlineMatch, { idToken: hTok, params: { code: rCode } });
        })
      );
      const elapsedMs = Date.now() - startMs;
      assert.equal(store.ruleRejectCount, 0, `Zero unexpected rule rejections across ${roomCount} concurrent rooms`);
      console.log(
        `✓ Scalability (${roomCount} concurrent rooms + spectators): ${elapsedMs}ms, reads=${store.readCount} (${(store.readCount / roomCount).toFixed(1)}/room), writes=${store.writeCount} (${(store.writeCount / roomCount).toFixed(1)}/room), 409s=${store.conflict409Count}`
      );
    }

    console.log('\n🎉 ALL PHASE 6 PRODUCTION READINESS & SECURITY CHECKS PASSED!');
  } finally {
    globalThis.fetch = originalFetch;
    clearOnlineDuelCachesForTest();
    resetPublicCatalogCacheForTest();
    clearServerQuotaCooldown();
    resetServerFirestoreDiagnosticsForTest();
  }
}

runPhase6Verification().catch((err) => {
  console.error('❌ Phase 6 verification failed:', err);
  process.exit(1);
});
