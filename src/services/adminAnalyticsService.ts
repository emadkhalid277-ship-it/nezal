import {
  collection,
  getDocs,
} from 'firebase/firestore';
import { db } from '../lib/firebase';
import { DEFAULT_SUBCATEGORIES } from '../data/categoriesAndSeed';
import { SubcategoryItem } from '../types/game';
import { PresenceStatus } from '../types/social';
import { resolveEffectivePresence } from './presenceService';
import {
  isFirestoreQuotaExceededError,
  isFirestoreQuotaPaused,
  trackFirestoreOp,
  triggerFirestoreQuotaCooldown,
} from '../utils/firestoreDiagnostics';

export type TimeFilterOption = '7d' | '30d' | '90d' | 'all';
export type MatchModeFilter = 'all' | 'local' | 'online';
export type TimelineGranularity = 'daily' | 'weekly' | 'monthly';

export interface AdminUserProfile {
  uid?: string;
  email?: string;
  displayName?: string;
  photoURL?: string;
  role?: 'admin' | 'user';
  createdAt?: any;
  lastLoginAt?: any;
}

export interface AdminPlayerPresenceInfo {
  uid: string;
  presenceStatus: PresenceStatus;
  isExplicitlyOnline: boolean;
  lastHeartbeat: number;
  currentRoomCode: string | null;
  acceptsInvites: boolean;
}

export interface AdminPlayerContributionStat {
  total: number;
  approved: number;
  pending: number;
  rejected: number;
}

export interface AdminPlayerExtras {
  presenceByUid: Map<string, AdminPlayerPresenceInfo>;
  contributionsByUid: Map<string, AdminPlayerContributionStat>;
  customListsCountByUid: Map<string, number>;
}

export interface CanonicalParticipant {
  playerKey: string;
  userId: string | null;
  isRegisteredAccount: boolean;
  displayName: string;
  email: string | null;
  teamId: string | null;
  teamName: string | null;
  isHost: boolean;
  role: 'host' | 'guest' | 'local';
  teamScore: number;
  opponentScore: number;
  questionsAnswered: number;
  correctAnswers: number;
  wrongAnswers: number;
  timeoutsCount: number;
  earnedPointsFromEvents: number;
  pickedCategories: string[];
}

export interface CanonicalTeam {
  id: string;
  name: string;
  color?: string;
  score: number;
  players?: string[];
}

export interface CategorySelectionEvent {
  categoryName: string;
  teamId: string | null;
  playerKeys: string[];
}

export interface CanonicalMatch {
  matchKey: string;
  sourceIds: string[];
  mode: 'local' | 'online';
  status: 'completed' | 'incomplete';
  rawStatus: string;
  roomCode?: string;
  visibility?: 'public' | 'private';
  timerDuration?: number;
  totalQuestionsPlayed: number;
  spectatorUids: string[];
  reactionsCount: number;
  createdAt: number;
  updatedAt: number;
  teams: CanonicalTeam[];
  winnerTeamId: string | null;
  winnerTeamName: string | null;
  winnerScore: number;
  isTie: boolean;
  participants: CanonicalParticipant[];
  subcategoryNames: string[];
  teamSubcategoryNames: Record<string, string[]>;
  categorySelections: CategorySelectionEvent[];
  isUnclassified: boolean;
}

export interface AdminPlayerMatchRecord {
  matchKey: string;
  date: number;
  mode: 'local' | 'online';
  status: 'completed' | 'incomplete';
  roomCode?: string;
  visibility?: 'public' | 'private';
  teamName: string;
  playerScore: number;
  opponentScore: number;
  opponentLabel: string;
  outcome: 'win' | 'loss' | 'draw' | 'incomplete';
  categories: string[];
  questionsPlayed: number;
  correctAnswers: number;
  wrongAnswers: number;
  timeoutsCount: number;
}

export interface AdminPlayerSummary {
  userId: string;
  isRegisteredAccount: boolean;
  userName: string;
  userEmail: string;
  photoURL: string | null;
  role: 'admin' | 'user' | 'guest';
  registeredAt: number | null;
  lastLoginAt: number | null;
  lastSeenAt: number;
  presenceStatus: PresenceStatus;
  currentRoomCode: string | null;
  firstActivityAt: number;
  totalMatches: number;
  localMatches: number;
  onlineMatches: number;
  completedMatches: number;
  incompleteMatches: number;
  completionRate: number;
  winsCount: number;
  lossesCount: number;
  drawsCount: number;
  winRate: number;
  lastPlayedAt: number;
  mostPlayedCategory: string;
  mostPlayedCategoryCount: number;
  topCategories: { categoryName: string; count: number }[];
  matchesLast7d: number;
  matchesLast30d: number;
  totalPointsScored: number;
  avgPointsPerMatch: number;
  highestMatchScore: number;
  currentWinStreak: number;
  bestWinStreak: number;
  onlineQuestionsAnswered: number;
  onlineCorrectAnswers: number;
  onlineWrongAnswers: number;
  onlineTimeouts: number;
  onlineAccuracyRate: number | null;
  spectatedMatchesCount: number;
  contributionsCount: number;
  approvedContributionsCount: number;
  customListsCount: number;
  matchHistory: AdminPlayerMatchRecord[];
}

export interface AdminCategoryStat {
  categoryName: string;
  selectionCount: number;
  matchesAppearedCount: number;
  uniquePlayersCount: number;
  selectionPercentage: number;
  localSelectionCount: number;
  onlineSelectionCount: number;
  localMatchesCount: number;
  onlineMatchesCount: number;
}

export interface TimelineBucket {
  dateLabel: string;
  sortKey: string;
  localCount: number;
  onlineCount: number;
  totalCount: number;
  completedCount: number;
}

export interface PlayerEngagementBucket {
  bucketLabel: string;
  count: number;
  fill: string;
}

export interface PlayerModeSplitBucket {
  name: string;
  value: number;
  fill: string;
}

export interface AdminAnalyticsData {
  players: AdminPlayerSummary[];
  registeredPlayersOnly: AdminPlayerSummary[];
  registeredAccountsAll: AdminPlayerSummary[];
  categoryStats: AdminCategoryStat[];
  topCategoriesAll: AdminCategoryStat[];
  topCategoriesLocal: AdminCategoryStat[];
  topCategoriesOnline: AdminCategoryStat[];
  bottom10Categories: AdminCategoryStat[];
  kpis: {
    totalMatches: number;
    totalLocalMatches: number;
    totalOnlineMatches: number;
    completedMatches: number;
    incompleteMatches: number;
    completionRate: number;
    totalUniquePlayers: number;
    localPlayersCount: number;
    onlinePlayersCount: number;
    registeredAccountsCount: number;
    totalRegisteredAccounts: number;
    zeroMatchRegisteredCount: number;
    activePlayersLast7d: number;
    activePlayersLast30d: number;
    returningPlayersCount: number;
    returningPlayersRate: number;
    currentlyOnlineCount: number;
    overallAvgPointsPerMatch: number;
    overallOnlineAccuracyRate: number | null;
    overallOnlineQuestionsAnswered: number;
    totalSpectatorsJoins: number;
    unclassifiedMatchesCount: number;
    avgMatchesPerPlayer: number;
  };
  leaderboards: {
    mostPlayed: AdminPlayerSummary[];
    mostPoints: AdminPlayerSummary[];
    mostWins: AdminPlayerSummary[];
    highestWinRate: AdminPlayerSummary[];
    bestWinStreak: AdminPlayerSummary[];
    highestAccuracy: AdminPlayerSummary[];
    mostLocal: AdminPlayerSummary[];
    mostOnline: AdminPlayerSummary[];
    mostActiveLast30d: AdminPlayerSummary[];
  };
  matchesTimelineDaily: TimelineBucket[];
  matchesTimelineWeekly: TimelineBucket[];
  matchesTimelineMonthly: TimelineBucket[];
  playerGrowthTimeline: {
    dateLabel: string;
    newPlayers: number;
    cumulativePlayers: number;
  }[];
  playerEngagementDistribution: PlayerEngagementBucket[];
  playerModeSplit: PlayerModeSplitBucket[];
  localVsOnlineChartData: {
    metric: string;
    local: number;
    online: number;
  }[];
  completionPieData: {
    name: string;
    value: number;
    fill: string;
  }[];
  topActivePlayersChartData: {
    userId: string;
    name: string;
    localMatches: number;
    onlineMatches: number;
    totalMatches: number;
    winsCount: number;
    totalPointsScored: number;
  }[];
  rawMatchesCount: number;
}

const ADMIN_CACHE_TTL_MS = 45_000;

let cachedRawMatches: { data: RawMatchCollections; expiresAt: number } | null = null;
let inflightRawMatches: Promise<RawMatchCollections> | null = null;

let cachedUsersMap: { data: Map<string, AdminUserProfile>; expiresAt: number } | null = null;
let inflightUsersMap: Promise<Map<string, AdminUserProfile>> | null = null;

let cachedPlayerExtras: { data: AdminPlayerExtras; expiresAt: number } | null = null;
let inflightPlayerExtras: Promise<AdminPlayerExtras> | null = null;

export function clearAdminAnalyticsCache(): void {
  cachedRawMatches = null;
  cachedUsersMap = null;
  cachedPlayerExtras = null;
}

// Convert Firestore Timestamp, seconds object, ISO string, or number to Unix millis
export function getMillis(val: any): number {
  if (!val) return 0;
  if (typeof val === 'number') {
    return val > 0 && val < 1e12 ? val * 1000 : val;
  }
  if (val.toMillis && typeof val.toMillis === 'function') return val.toMillis();
  if (val.toDate && typeof val.toDate === 'function') return val.toDate().getTime();
  if (typeof val.seconds === 'number') return val.seconds * 1000;
  const parsed = new Date(val).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

// Identify explicit test/dummy fixture docs that must be excluded
export function isTestOrDummyMatchDoc(docId: string, data: Record<string, any>): boolean {
  const id = String(docId || '').trim();
  if (!id) return true;
  if (/^(TEST_|test_session|dummy_|debug_)/i.test(id)) return true;
  if (data.isTest === true || data.isDummy === true) return true;

  const hasTeams = Array.isArray(data.teams) && data.teams.length > 0;
  const hasPlayers =
    data.players && typeof data.players === 'object' && Object.keys(data.players).length > 0;
  const hasSubcats =
    (Array.isArray(data.selectedSubcategories) && data.selectedSubcategories.length > 0) ||
    (Array.isArray(data.selectedSubcategoryIds) && data.selectedSubcategoryIds.length > 0);
  const hasRoomSignals = Boolean(data.code || data.roomCode || data.hostId);

  if (!hasTeams && !hasPlayers && !hasSubcats && !hasRoomSignals) {
    return true;
  }

  return false;
}

// Build a subcategory ID -> Arabic Name lookup dictionary
export function buildSubcategoryResolver(
  passedSubcategories: SubcategoryItem[] = [],
  firestoreSubcategories: SubcategoryItem[] = []
): (raw: string) => string {
  const idToName = new Map<string, string>();
  const nameToCanonical = new Map<string, string>();

  const register = (sub: Partial<SubcategoryItem>) => {
    const id = String(sub.id || '').trim();
    const name = String(sub.name || '').trim();
    if (id && name) {
      idToName.set(id, name);
      idToName.set(id.toLowerCase(), name);
    }
    if (name) {
      nameToCanonical.set(name, name);
      nameToCanonical.set(name.replace(/\s+/g, ' ').trim(), name);
    }
  };

  DEFAULT_SUBCATEGORIES.forEach(register);
  firestoreSubcategories.forEach(register);
  passedSubcategories.forEach(register);

  return (raw: string): string => {
    const clean = String(raw || '').trim();
    if (!clean) return '';

    if (idToName.has(clean)) return idToName.get(clean)!;
    if (idToName.has(clean.toLowerCase())) return idToName.get(clean.toLowerCase())!;
    if (nameToCanonical.has(clean)) return nameToCanonical.get(clean)!;

    if (/^sub[-_]/i.test(clean)) {
      return `فئة غير مصنفة (${clean.slice(-4)})`;
    }

    return clean;
  };
}

function normalizeTeamOutcome(
  teams: CanonicalTeam[],
  rawWinnerTeamId?: string | null,
  rawWinnerTeamName?: string | null,
  rawWinnerScore?: number
): {
  isTie: boolean;
  winnerTeamId: string | null;
  winnerTeamName: string | null;
  winnerScore: number;
} {
  if (!Array.isArray(teams) || teams.length === 0) {
    return {
      isTie: false,
      winnerTeamId: rawWinnerTeamId || null,
      winnerTeamName: rawWinnerTeamName || null,
      winnerScore: Number(rawWinnerScore) || 0,
    };
  }

  const sorted = [...teams].sort((a, b) => (Number(b.score) || 0) - (Number(a.score) || 0));
  const topScore = Number(sorted[0]?.score) || 0;
  const secondScore = sorted.length >= 2 ? Number(sorted[1]?.score) || 0 : -Infinity;

  if (sorted.length >= 2 && topScore === secondScore) {
    return {
      isTie: true,
      winnerTeamId: null,
      winnerTeamName: 'تعادل',
      winnerScore: topScore,
    };
  }

  const winningTeam = sorted[0];
  return {
    isTie: false,
    winnerTeamId: winningTeam?.id || rawWinnerTeamId || null,
    winnerTeamName: winningTeam?.name || rawWinnerTeamName || null,
    winnerScore: winningTeam ? Number(winningTeam.score) || 0 : Number(rawWinnerScore) || 0,
  };
}

function isLikelyFirebaseUid(val: string | null | undefined): boolean {
  if (!val) return false;
  const s = String(val).trim();
  if (!s) return false;
  if (
    s === 'guest' ||
    s === 'anonymous_legacy' ||
    s === 'unclassified_legacy' ||
    s.startsWith('player_') ||
    s.startsWith('guest:')
  ) {
    return false;
  }
  return true;
}

function resolveUserDisplayInfo(
  uid: string | null,
  fallbackName: string | null | undefined,
  fallbackEmail: string | null | undefined,
  usersMap: Map<string, AdminUserProfile>
): { displayName: string; email: string | null } {
  const profile = uid ? usersMap.get(uid) : undefined;
  const email = fallbackEmail || profile?.email || null;
  let name = fallbackName || profile?.displayName || '';
  if (!name && email && email.includes('@')) {
    name = email.split('@')[0];
  }
  if (!name) {
    name = uid ? `مستخدم (${uid.slice(0, 6)})` : 'لاعب غير مصنف';
  }
  return { displayName: name.trim(), email };
}

export interface RawMatchCollections {
  userGameMatches: { id: string; data: Record<string, any> }[];
  gameSessions: { id: string; data: Record<string, any> }[];
  gameRooms: { id: string; data: Record<string, any> }[];
  subcategories: SubcategoryItem[];
  fallbackPresenceProfiles?: AdminPlayerPresenceInfo[];
}

// Fetch raw documents across all Firestore collections safely with 45s cache + dedup
export async function fetchRawMatchCollectionsForAdmin(
  forceRefresh = false
): Promise<RawMatchCollections> {
  if (!forceRefresh && cachedRawMatches && cachedRawMatches.expiresAt > Date.now()) {
    trackFirestoreOp('match_sync', 'cache_hit', 1, 'admin_raw_matches');
    return cachedRawMatches.data;
  }

  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('match_sync', 'dedup_skip', 1, 'quota_paused_admin_matches');
    if (cachedRawMatches) return cachedRawMatches.data;
    return {
      userGameMatches: [],
      gameSessions: [],
      gameRooms: [],
      subcategories: [],
      fallbackPresenceProfiles: [],
    };
  }

  if (!forceRefresh && inflightRawMatches) {
    return inflightRawMatches;
  }

  inflightRawMatches = (async () => {
    const result: RawMatchCollections = {
      userGameMatches: [],
      gameSessions: [],
      gameRooms: [],
      subcategories: [],
      fallbackPresenceProfiles: [],
    };

    await Promise.all([
      getDocs(collection(db, 'userGameMatches'))
        .then((snap) => {
          trackFirestoreOp('match_sync', 'read', Math.max(1, snap.size), 'admin_userGameMatches');
          snap.forEach((d) => result.userGameMatches.push({ id: d.id, data: d.data() }));
        })
        .catch((err) => {
          if (isFirestoreQuotaExceededError(err)) {
            triggerFirestoreQuotaCooldown('match_sync', err);
          }
          console.warn('Admin analytics: could not read userGameMatches:', err);
        }),

      getDocs(collection(db, 'gameSessions'))
        .then((snap) => {
          trackFirestoreOp('match_sync', 'read', Math.max(1, snap.size), 'admin_gameSessions');
          snap.forEach((d) => {
            const data = d.data();
            if (d.id.startsWith('soc_prof_') || data?.socialDocType === 'playerProfile') {
              if (!data?._deleted) {
                const uid = String(data.uid || d.id.replace(/^soc_prof_/, '')).trim();
                if (uid) {
                  result.fallbackPresenceProfiles!.push({
                    uid,
                    presenceStatus: (data.presenceStatus || 'offline') as PresenceStatus,
                    isExplicitlyOnline: Boolean(data.isExplicitlyOnline),
                    lastHeartbeat: Number(data.lastHeartbeat) || 0,
                    currentRoomCode: data.currentRoomCode || null,
                    acceptsInvites: data.acceptsInvites !== false,
                  });
                }
              }
              return;
            }
            if (d.id.startsWith('soc_') || data?.socialDocType) return;
            result.gameSessions.push({ id: d.id, data });
          });
        })
        .catch((err) => {
          if (isFirestoreQuotaExceededError(err)) {
            triggerFirestoreQuotaCooldown('match_sync', err);
          }
          console.warn('Admin analytics: could not read gameSessions:', err);
        }),

      getDocs(collection(db, 'gameRooms'))
        .then((snap) => {
          trackFirestoreOp('match_sync', 'read', Math.max(1, snap.size), 'admin_gameRooms');
          snap.forEach((d) => result.gameRooms.push({ id: d.id, data: d.data() }));
        })
        .catch((err) => {
          if (isFirestoreQuotaExceededError(err)) {
            triggerFirestoreQuotaCooldown('match_sync', err);
          }
        }),

      getDocs(collection(db, 'subcategories'))
        .then((snap) => {
          trackFirestoreOp('match_sync', 'read', Math.max(1, snap.size), 'admin_subcategories_raw');
          snap.forEach((d) =>
            result.subcategories.push({ id: d.id, ...d.data() } as SubcategoryItem)
          );
        })
        .catch((err) => {
          if (isFirestoreQuotaExceededError(err)) {
            triggerFirestoreQuotaCooldown('match_sync', err);
          }
        }),
    ]);

    cachedRawMatches = {
      data: result,
      expiresAt: Date.now() + ADMIN_CACHE_TTL_MS,
    };
    return result;
  })().finally(() => {
    inflightRawMatches = null;
  });

  return inflightRawMatches;
}

// Fetch all registered user profiles (admin-protected in Firestore Rules)
export async function fetchAllUsersMapForAdmin(
  forceRefresh = false
): Promise<Map<string, AdminUserProfile>> {
  if (!forceRefresh && cachedUsersMap && cachedUsersMap.expiresAt > Date.now()) {
    trackFirestoreOp('auth_profile', 'cache_hit', 1, 'admin_users_map');
    return cachedUsersMap.data;
  }

  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('auth_profile', 'dedup_skip', 1, 'quota_paused_admin_users');
    return cachedUsersMap?.data || new Map<string, AdminUserProfile>();
  }

  if (!forceRefresh && inflightUsersMap) {
    return inflightUsersMap;
  }

  inflightUsersMap = (async () => {
    const usersMap = new Map<string, AdminUserProfile>();
    try {
      const snap = await getDocs(collection(db, 'users'));
      trackFirestoreOp('auth_profile', 'read', Math.max(1, snap.size), 'admin_users_map');
      snap.forEach((docSnap) => {
        usersMap.set(docSnap.id, {
          uid: docSnap.id,
          ...(docSnap.data() as AdminUserProfile),
        });
      });
      cachedUsersMap = {
        data: usersMap,
        expiresAt: Date.now() + ADMIN_CACHE_TTL_MS,
      };
    } catch (e) {
      if (isFirestoreQuotaExceededError(e)) {
        triggerFirestoreQuotaCooldown('auth_profile', e);
      }
      console.warn('Could not list users collection for admin:', e);
    }
    return usersMap;
  })().finally(() => {
    inflightUsersMap = null;
  });

  return inflightUsersMap;
}

// Fetch optional admin enrichment (live presence, contributions, custom question lists)
export async function fetchAdminPlayerExtrasForAdmin(
  forceRefresh = false,
  fallbackPresenceProfiles: AdminPlayerPresenceInfo[] = []
): Promise<AdminPlayerExtras> {
  if (!forceRefresh && cachedPlayerExtras && cachedPlayerExtras.expiresAt > Date.now()) {
    trackFirestoreOp('match_sync', 'cache_hit', 1, 'admin_player_extras');
    return cachedPlayerExtras.data;
  }

  if (isFirestoreQuotaPaused()) {
    trackFirestoreOp('match_sync', 'dedup_skip', 1, 'quota_paused_admin_extras');
    if (cachedPlayerExtras) return cachedPlayerExtras.data;
  }

  if (!forceRefresh && inflightPlayerExtras) {
    return inflightPlayerExtras;
  }

  inflightPlayerExtras = (async () => {
    const presenceByUid = new Map<string, AdminPlayerPresenceInfo>();
    const contributionsByUid = new Map<string, AdminPlayerContributionStat>();
    const customListsCountByUid = new Map<string, number>();

    for (const fp of fallbackPresenceProfiles) {
      if (fp.uid) {
        presenceByUid.set(fp.uid, fp);
      }
    }

    if (!isFirestoreQuotaPaused()) {
      await Promise.all([
        getDocs(collection(db, 'playerProfiles'))
          .then((snap) => {
            trackFirestoreOp('presence', 'read', Math.max(1, snap.size), 'admin_playerProfiles');
            snap.forEach((d) => {
              const data = d.data();
              if (data?._deleted) return;
              const uid = String(data.uid || d.id).trim();
              if (!uid) return;
              const nextHeartbeat = Number(data.lastHeartbeat) || 0;
              const prev = presenceByUid.get(uid);
              if (!prev || nextHeartbeat >= prev.lastHeartbeat) {
                presenceByUid.set(uid, {
                  uid,
                  presenceStatus: (data.presenceStatus || 'offline') as PresenceStatus,
                  isExplicitlyOnline: Boolean(data.isExplicitlyOnline),
                  lastHeartbeat: nextHeartbeat,
                  currentRoomCode: data.currentRoomCode || null,
                  acceptsInvites: data.acceptsInvites !== false,
                });
              }
            });
          })
          .catch((err) => {
            if (isFirestoreQuotaExceededError(err)) {
              triggerFirestoreQuotaCooldown('presence', err);
            }
          }),

        getDocs(collection(db, 'contributions'))
          .then((snap) => {
            trackFirestoreOp(
              'questions_bootstrap',
              'read',
              Math.max(1, snap.size),
              'admin_player_contributions'
            );
            snap.forEach((d) => {
              const data = d.data();
              const uid = String(data.userId || '').trim();
              if (!uid) return;
              const cur = contributionsByUid.get(uid) || {
                total: 0,
                approved: 0,
                pending: 0,
                rejected: 0,
              };
              cur.total += 1;
              if (data.status === 'approved') cur.approved += 1;
              else if (data.status === 'rejected') cur.rejected += 1;
              else cur.pending += 1;
              contributionsByUid.set(uid, cur);
            });
          })
          .catch((err) => {
            if (isFirestoreQuotaExceededError(err)) {
              triggerFirestoreQuotaCooldown('questions_bootstrap', err);
            }
          }),

        getDocs(collection(db, 'userQuestionLists'))
          .then((snap) => {
            trackFirestoreOp(
              'questions_bootstrap',
              'read',
              Math.max(1, snap.size),
              'admin_player_custom_lists'
            );
            snap.forEach((d) => {
              const uid = String(d.data()?.userId || '').trim();
              if (!uid) return;
              customListsCountByUid.set(uid, (customListsCountByUid.get(uid) || 0) + 1);
            });
          })
          .catch((err) => {
            if (isFirestoreQuotaExceededError(err)) {
              triggerFirestoreQuotaCooldown('questions_bootstrap', err);
            }
          }),
      ]);
    }

    const result: AdminPlayerExtras = {
      presenceByUid,
      contributionsByUid,
      customListsCountByUid,
    };
    cachedPlayerExtras = {
      data: result,
      expiresAt: Date.now() + ADMIN_CACHE_TTL_MS,
    };
    return result;
  })().finally(() => {
    inflightPlayerExtras = null;
  });

  return inflightPlayerExtras;
}

// Build deduplicated, unified CanonicalMatch[] from ALL Firestore collections
export function buildCanonicalMatches(
  raw: RawMatchCollections,
  usersMap: Map<string, AdminUserProfile>,
  passedSubcategories: SubcategoryItem[] = []
): CanonicalMatch[] {
  const resolveCategory = buildSubcategoryResolver(passedSubcategories, raw.subcategories);

  type RawDoc = {
    source: 'userGameMatches' | 'gameSessions' | 'gameRooms';
    id: string;
    data: Record<string, any>;
  };
  const onlineGroups = new Map<string, RawDoc[]>();
  const localUserMatches: RawDoc[] = [];
  const localSessionDocs: RawDoc[] = [];

  const classifyAndBucket = (
    source: 'userGameMatches' | 'gameSessions' | 'gameRooms',
    id: string,
    data: Record<string, any>
  ) => {
    if (isTestOrDummyMatchDoc(id, data)) return;

    const isOnlineDoc =
      source === 'gameRooms' ||
      data.mode === 'online' ||
      Boolean(data.roomCode) ||
      id.startsWith('room_') ||
      id.startsWith('online_') ||
      Boolean(data.code) ||
      Boolean(data.hostId) ||
      (data.players && typeof data.players === 'object' && Object.keys(data.players).length > 0);

    if (isOnlineDoc) {
      let roomCode = String(data.code || data.roomCode || '').trim().toUpperCase();
      if (!roomCode) {
        if (id.startsWith('room_')) {
          roomCode = id.slice(5).trim().toUpperCase();
        } else if (id.startsWith('online_')) {
          const parts = id.slice(7).split('_');
          roomCode = (parts[0] || id).trim().toUpperCase();
        } else {
          roomCode = id.trim().toUpperCase();
        }
      }
      if (!onlineGroups.has(roomCode)) {
        onlineGroups.set(roomCode, []);
      }
      onlineGroups.get(roomCode)!.push({ source, id, data });
    } else if (source === 'userGameMatches') {
      localUserMatches.push({ source, id, data });
    } else {
      localSessionDocs.push({ source, id, data });
    }
  };

  raw.userGameMatches.forEach((d) => classifyAndBucket('userGameMatches', d.id, d.data));
  raw.gameSessions.forEach((d) => classifyAndBucket('gameSessions', d.id, d.data));
  raw.gameRooms.forEach((d) => classifyAndBucket('gameRooms', d.id, d.data));

  const canonicalMatches: CanonicalMatch[] = [];

  // 1. Canonicalize Online Matches (deduplicated 1 match per roomCode)
  onlineGroups.forEach((docs, roomCode) => {
    const roomDoc =
      docs.find((d) => d.source === 'gameRooms') ||
      docs.find((d) => d.source === 'gameSessions') ||
      docs[0];
    const matchDocs = docs.filter((d) => d.source === 'userGameMatches');

    const primaryData = roomDoc.data;
    const allSourceIds = docs.map((d) => `${d.source}:${d.id}`);

    const rawRoomStatus = String(primaryData.status || 'lobby').toLowerCase();
    const anyCompleted =
      rawRoomStatus === 'finished' ||
      rawRoomStatus === 'completed' ||
      matchDocs.some((md) => String(md.data.status || '').toLowerCase() === 'completed');

    const status: 'completed' | 'incomplete' = anyCompleted ? 'completed' : 'incomplete';

    let rawTeams: any[] = Array.isArray(primaryData.teams) ? primaryData.teams : [];
    for (const md of matchDocs) {
      if (Array.isArray(md.data.teams) && md.data.teams.length >= rawTeams.length) {
        const mdScoreSum = md.data.teams.reduce(
          (s: number, t: any) => s + (Number(t.score) || 0),
          0
        );
        const curScoreSum = rawTeams.reduce(
          (s: number, t: any) => s + (Number(t.score) || 0),
          0
        );
        if (mdScoreSum > curScoreSum || rawTeams.length === 0) {
          rawTeams = md.data.teams;
        }
      }
    }

    const teams: CanonicalTeam[] = rawTeams.map((t: any, idx: number) => ({
      id: String(t.id || `team_${idx + 1}`),
      name: String(t.name || `الفريق ${idx + 1}`),
      color: t.color,
      score: Number(t.score) || 0,
      players: Array.isArray(t.players) ? t.players : undefined,
    }));

    // Extract per-role answer stats from room eventLog
    const roleEventStats: Record<
      'host' | 'guest',
      {
        answered: number;
        correct: number;
        wrong: number;
        timeouts: number;
        earnedPoints: number;
      }
    > = {
      host: { answered: 0, correct: 0, wrong: 0, timeouts: 0, earnedPoints: 0 },
      guest: { answered: 0, correct: 0, wrong: 0, timeouts: 0, earnedPoints: 0 },
    };

    const eventLogArr = Array.isArray(primaryData.eventLog) ? primaryData.eventLog : [];
    for (const evt of eventLogArr) {
      if (!evt || typeof evt !== 'object') continue;
      const role: 'host' | 'guest' | null =
        evt.actorRole === 'host'
          ? 'host'
          : evt.actorRole === 'guest'
          ? 'guest'
          : null;
      if (!role) continue;
      if (evt.type === 'answer_submitted' && typeof evt.isCorrect === 'boolean') {
        roleEventStats[role].answered += 1;
        if (evt.isCorrect) {
          roleEventStats[role].correct += 1;
          roleEventStats[role].earnedPoints += Number(evt.earnedPoints) || 0;
        } else {
          roleEventStats[role].wrong += 1;
        }
      } else if (evt.type === 'question_timeout') {
        roleEventStats[role].answered += 1;
        roleEventStats[role].timeouts += 1;
      }
    }

    const totalQuestionsPlayed = Math.max(
      Array.isArray(primaryData.usedTileKeys) ? primaryData.usedTileKeys.length : 0,
      matchDocs.reduce(
        (mx, md) =>
          Math.max(
            mx,
            Array.isArray(md.data.usedTileKeys) ? md.data.usedTileKeys.length : 0,
            Number(md.data.totalQuestionsPlayed) || 0
          ),
        0
      )
    );

    const createdTimes = docs
      .map((d) => getMillis(d.data.createdAt || d.data.updatedAt))
      .filter((t) => t > 0);
    const updatedTimes = docs
      .map((d) => getMillis(d.data.completedAt || d.data.updatedAt || d.data.createdAt))
      .filter((t) => t > 0);
    const createdAt = createdTimes.length > 0 ? Math.min(...createdTimes) : Date.now();
    const updatedAt = updatedTimes.length > 0 ? Math.max(...updatedTimes) : createdAt;

    const teamSubcategoryNames: Record<string, string[]> = {};
    const teamSubIdsMap: Record<string, string[]> = primaryData.teamSubcategoryIds || {};

    Object.entries(teamSubIdsMap).forEach(([teamId, rawIds]) => {
      if (Array.isArray(rawIds)) {
        const resolved = Array.from(
          new Set(rawIds.map((x) => resolveCategory(String(x))).filter(Boolean))
        );
        if (resolved.length > 0) {
          teamSubcategoryNames[teamId] = resolved;
        }
      }
    });

    const rawCatPool: string[] = [];
    if (Array.isArray(primaryData.selectedSubcategoryIds)) {
      rawCatPool.push(...primaryData.selectedSubcategoryIds);
    }
    if (Array.isArray(primaryData.selectedSubcategories)) {
      rawCatPool.push(...primaryData.selectedSubcategories);
    }
    Object.values(teamSubIdsMap).forEach((arr) => {
      if (Array.isArray(arr)) rawCatPool.push(...arr);
    });
    matchDocs.forEach((md) => {
      if (Array.isArray(md.data.selectedSubcategories)) {
        rawCatPool.push(...md.data.selectedSubcategories);
      }
    });

    const subcategoryNames = Array.from(
      new Set(rawCatPool.map((x) => resolveCategory(String(x))).filter(Boolean))
    );

    const participantMap = new Map<string, CanonicalParticipant>();

    const upsertParticipant = (p: {
      rawId: string;
      userId?: string | null;
      name?: string | null;
      email?: string | null;
      teamId?: string | null;
      isHost?: boolean;
    }) => {
      const uid = isLikelyFirebaseUid(p.userId)
        ? String(p.userId).trim()
        : isLikelyFirebaseUid(p.rawId)
        ? String(p.rawId).trim()
        : null;

      const isRegistered = Boolean(uid);
      const playerKey = uid || `guest:${p.rawId || 'anonymous'}`;

      const { displayName, email } = resolveUserDisplayInfo(
        uid,
        p.name,
        p.email,
        usersMap
      );

      const isHostRole = Boolean(
        p.isHost ||
          (uid && primaryData.hostUid && uid === primaryData.hostUid) ||
          (p.rawId && primaryData.hostId && p.rawId === primaryData.hostId)
      );

      let resolvedTeamId = p.teamId || null;
      if (!resolvedTeamId && teams.length > 0) {
        const matchedTeamByPlayerName = teams.find(
          (t) => Array.isArray(t.players) && t.players.includes(displayName)
        );
        if (matchedTeamByPlayerName) {
          resolvedTeamId = matchedTeamByPlayerName.id;
        } else if (isHostRole) {
          resolvedTeamId = teams[0]?.id || null;
        } else if (teams.length >= 2) {
          resolvedTeamId = teams[1]?.id || null;
        }
      }

      const teamObj = resolvedTeamId ? teams.find((t) => t.id === resolvedTeamId) : undefined;
      const otherTeams = teams.filter((t) => t.id !== resolvedTeamId);
      const teamScore = teamObj ? Number(teamObj.score) || 0 : 0;
      const opponentScore =
        otherTeams.length > 0
          ? Math.max(...otherTeams.map((t) => Number(t.score) || 0))
          : 0;

      const pickedCats =
        resolvedTeamId && teamSubcategoryNames[resolvedTeamId]?.length
          ? teamSubcategoryNames[resolvedTeamId]
          : subcategoryNames;

      const roleKey: 'host' | 'guest' = isHostRole ? 'host' : 'guest';
      const evStats = roleEventStats[roleKey];

      const existing = participantMap.get(playerKey);
      if (existing) {
        if (!existing.email && email) existing.email = email;
        if (
          (existing.displayName.startsWith('مستخدم (') ||
            existing.displayName === 'لاعب غير مصنف') &&
          displayName
        ) {
          existing.displayName = displayName;
        }
        if (!existing.teamId && resolvedTeamId) {
          existing.teamId = resolvedTeamId;
          existing.teamName = teamObj?.name || existing.teamName;
          existing.teamScore = teamScore;
          existing.opponentScore = opponentScore;
          existing.pickedCategories = pickedCats;
        }
        if (isHostRole && !existing.isHost) {
          existing.isHost = true;
          existing.role = 'host';
          existing.questionsAnswered = roleEventStats.host.answered;
          existing.correctAnswers = roleEventStats.host.correct;
          existing.wrongAnswers = roleEventStats.host.wrong;
          existing.timeoutsCount = roleEventStats.host.timeouts;
          existing.earnedPointsFromEvents = roleEventStats.host.earnedPoints;
        }
      } else {
        participantMap.set(playerKey, {
          playerKey,
          userId: uid,
          isRegisteredAccount: isRegistered,
          displayName,
          email,
          teamId: resolvedTeamId,
          teamName: teamObj?.name || null,
          isHost: isHostRole,
          role: roleKey,
          teamScore,
          opponentScore,
          questionsAnswered: evStats.answered,
          correctAnswers: evStats.correct,
          wrongAnswers: evStats.wrong,
          timeoutsCount: evStats.timeouts,
          earnedPointsFromEvents: evStats.earnedPoints,
          pickedCategories: pickedCats,
        });
      }
    };

    const playersObj = primaryData.players;
    if (playersObj && typeof playersObj === 'object') {
      Object.values(playersObj).forEach((rp: any) => {
        if (!rp || typeof rp !== 'object') return;
        upsertParticipant({
          rawId: String(rp.id || ''),
          userId: rp.userId || null,
          name: rp.name || null,
          teamId: rp.teamId || null,
          isHost: Boolean(rp.isHost || rp.id === primaryData.hostId),
        });
      });
    } else if (primaryData.hostId || primaryData.hostName) {
      upsertParticipant({
        rawId: String(primaryData.hostId || ''),
        userId: isLikelyFirebaseUid(primaryData.hostId) ? primaryData.hostId : null,
        name: primaryData.hostName || null,
        teamId: teams[0]?.id || 'team_1',
        isHost: true,
      });
    }

    matchDocs.forEach((md) => {
      const d = md.data;
      if (d.userId || d.userEmail || d.userName) {
        upsertParticipant({
          rawId: String(d.userId || md.id),
          userId: d.userId || null,
          name: d.userName || null,
          email: d.userEmail || null,
          isHost: d.userId && primaryData.hostId === d.userId,
        });
      }
    });

    const participants = Array.from(participantMap.values());
    const participantUidSet = new Set(participants.map((p) => p.userId).filter(Boolean));

    // Extract unique spectator UIDs (excluding host/guest participants)
    const spectatorUidsSet = new Set<string>();
    if (primaryData.spectators && typeof primaryData.spectators === 'object') {
      Object.values(primaryData.spectators).forEach((sp: any) => {
        if (!sp || typeof sp !== 'object') return;
        const sUid = isLikelyFirebaseUid(sp.userId)
          ? String(sp.userId).trim()
          : isLikelyFirebaseUid(sp.id)
          ? String(sp.id).trim()
          : null;
        if (sUid && !participantUidSet.has(sUid)) {
          spectatorUidsSet.add(sUid);
        }
      });
    }

    const categorySelections: CategorySelectionEvent[] = [];
    const teamIdsWithPicks = Object.keys(teamSubcategoryNames);
    if (teamIdsWithPicks.length > 0) {
      teamIdsWithPicks.forEach((tId) => {
        const teamPlayers = participants
          .filter((p) => p.teamId === tId)
          .map((p) => p.playerKey);
        teamSubcategoryNames[tId].forEach((catName) => {
          categorySelections.push({
            categoryName: catName,
            teamId: tId,
            playerKeys:
              teamPlayers.length > 0 ? teamPlayers : participants.map((p) => p.playerKey),
          });
        });
      });
    } else {
      const allKeys = participants.map((p) => p.playerKey);
      subcategoryNames.forEach((catName) => {
        categorySelections.push({
          categoryName: catName,
          teamId: null,
          playerKeys: allKeys,
        });
      });
    }

    const outcome = normalizeTeamOutcome(
      teams,
      primaryData.winnerTeamId,
      primaryData.winnerTeamName,
      primaryData.winnerScore
    );

    const isUnclassified =
      participants.length === 0 ||
      participants.every((p) => !p.isRegisteredAccount) ||
      subcategoryNames.length === 0;

    canonicalMatches.push({
      matchKey: `online:${roomCode}`,
      sourceIds: allSourceIds,
      mode: 'online',
      status,
      rawStatus: rawRoomStatus,
      roomCode,
      visibility: primaryData.visibility === 'public' ? 'public' : 'private',
      timerDuration:
        typeof primaryData.timerDuration === 'number' ? primaryData.timerDuration : undefined,
      totalQuestionsPlayed,
      spectatorUids: Array.from(spectatorUidsSet),
      reactionsCount: Array.isArray(primaryData.reactions) ? primaryData.reactions.length : 0,
      createdAt,
      updatedAt,
      teams,
      winnerTeamId: status === 'completed' ? outcome.winnerTeamId : null,
      winnerTeamName: status === 'completed' ? outcome.winnerTeamName : null,
      winnerScore: status === 'completed' ? outcome.winnerScore : 0,
      isTie: status === 'completed' ? outcome.isTie : false,
      participants,
      subcategoryNames,
      teamSubcategoryNames,
      categorySelections,
      isUnclassified,
    });
  });

  // 2. Canonicalize Local Matches from userGameMatches
  const seenLocalSignatures: {
    id: string;
    userId: string | null;
    status: string;
    winnerTeamName: string | null;
    winnerScore: number;
    time: number;
    teamCount: number;
  }[] = [];

  const addLocalMatch = (
    source: 'userGameMatches' | 'gameSessions',
    id: string,
    data: Record<string, any>
  ) => {
    const rawStatus = String(
      data.status || (source === 'gameSessions' ? 'completed' : 'in_progress')
    ).toLowerCase();
    const status: 'completed' | 'incomplete' =
      rawStatus === 'completed' || rawStatus === 'finished' ? 'completed' : 'incomplete';

    const teams: CanonicalTeam[] = Array.isArray(data.teams)
      ? data.teams.map((t: any, idx: number) => ({
          id: String(t.id || `team_${idx + 1}`),
          name: String(t.name || `الفريق ${idx + 1}`),
          color: t.color,
          score: Number(t.score) || 0,
          players: Array.isArray(t.players) ? t.players : undefined,
        }))
      : [];

    const createdAt = getMillis(data.createdAt || data.updatedAt || data.completedAt) || Date.now();
    const updatedAt = getMillis(data.completedAt || data.updatedAt || data.createdAt) || createdAt;

    const uid = isLikelyFirebaseUid(data.userId) ? String(data.userId).trim() : null;
    const isRegistered = Boolean(uid);
    const playerKey = uid || 'unclassified_legacy';

    const { displayName, email } = uid
      ? resolveUserDisplayInfo(uid, data.userName, data.userEmail, usersMap)
      : { displayName: 'جلسات قديمة / لاعب زائر', email: null };

    const rawCats: string[] = [];
    if (Array.isArray(data.selectedSubcategories)) rawCats.push(...data.selectedSubcategories);
    if (Array.isArray(data.selectedSubcategoryIds)) rawCats.push(...data.selectedSubcategoryIds);

    const subcategoryNames = Array.from(
      new Set(rawCats.map((c) => resolveCategory(String(c))).filter(Boolean))
    );

    const firstTeamScore = teams[0] ? Number(teams[0].score) || 0 : Number(data.winnerScore) || 0;
    const otherLocalScores = teams.slice(1).map((t) => Number(t.score) || 0);
    const opponentScore = otherLocalScores.length > 0 ? Math.max(...otherLocalScores) : 0;

    const participant: CanonicalParticipant = {
      playerKey,
      userId: uid,
      isRegisteredAccount: isRegistered,
      displayName,
      email,
      teamId: teams[0]?.id || null,
      teamName: teams[0]?.name || null,
      isHost: true,
      role: 'local',
      teamScore: firstTeamScore,
      opponentScore,
      questionsAnswered: 0,
      correctAnswers: 0,
      wrongAnswers: 0,
      timeoutsCount: 0,
      earnedPointsFromEvents: 0,
      pickedCategories: subcategoryNames,
    };

    const categorySelections: CategorySelectionEvent[] = subcategoryNames.map((catName) => ({
      categoryName: catName,
      teamId: null,
      playerKeys: [playerKey],
    }));

    const outcome = normalizeTeamOutcome(
      teams,
      data.winnerTeamId,
      data.winnerTeamName,
      data.winnerScore
    );

    const totalQuestionsPlayed = Math.max(
      Array.isArray(data.usedTileKeys) ? data.usedTileKeys.length : 0,
      Number(data.totalQuestionsPlayed) || 0
    );

    const isUnclassified = !isRegistered || subcategoryNames.length === 0;

    canonicalMatches.push({
      matchKey: `local:${source}:${id}`,
      sourceIds: [`${source}:${id}`],
      mode: 'local',
      status,
      rawStatus,
      timerDuration: typeof data.timerDuration === 'number' ? data.timerDuration : undefined,
      totalQuestionsPlayed,
      spectatorUids: [],
      reactionsCount: 0,
      createdAt,
      updatedAt,
      teams,
      winnerTeamId: status === 'completed' ? outcome.winnerTeamId : null,
      winnerTeamName: status === 'completed' ? outcome.winnerTeamName : null,
      winnerScore: status === 'completed' ? outcome.winnerScore : 0,
      isTie: status === 'completed' ? outcome.isTie : false,
      participants: [participant],
      subcategoryNames,
      teamSubcategoryNames: {},
      categorySelections,
      isUnclassified,
    });

    seenLocalSignatures.push({
      id,
      userId: uid,
      status,
      winnerTeamName: outcome.winnerTeamName,
      winnerScore: outcome.winnerScore,
      time: updatedAt,
      teamCount: teams.length,
    });
  };

  localUserMatches.forEach((d) => addLocalMatch('userGameMatches', d.id, d.data));

  // 3. Merge Legacy / Non-duplicated Local gameSessions docs
  localSessionDocs.forEach((d) => {
    const data = d.data;
    const uid = isLikelyFirebaseUid(data.userId) ? String(data.userId).trim() : null;
    const time = getMillis(data.completedAt || data.createdAt);
    const teams: CanonicalTeam[] = Array.isArray(data.teams) ? data.teams : [];
    const outcome = normalizeTeamOutcome(teams, null, data.winnerTeamName, data.winnerScore);

    const isDuplicateOfUserMatch = seenLocalSignatures.some((sig) => {
      if (sig.id === d.id) return true;
      if (!uid || sig.userId !== uid) return false;
      if (sig.status !== 'completed') return false;
      if (sig.teamCount !== teams.length) return false;
      if (sig.winnerScore !== outcome.winnerScore) return false;
      if (
        sig.winnerTeamName &&
        outcome.winnerTeamName &&
        sig.winnerTeamName !== outcome.winnerTeamName
      ) {
        return false;
      }
      return Math.abs(sig.time - time) <= 120_000;
    });

    if (!isDuplicateOfUserMatch) {
      addLocalMatch('gameSessions', d.id, data);
    }
  });

  // Sort newest first
  canonicalMatches.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
  return canonicalMatches;
}

// Compute full AdminAnalyticsData with Mode Filter, Time Filter & Optional Player Extras
export function computeAdminAnalytics(
  canonicalMatches: CanonicalMatch[],
  usersMap: Map<string, AdminUserProfile>,
  timeFilter: TimeFilterOption,
  modeFilter: MatchModeFilter = 'all',
  extras?: AdminPlayerExtras
): AdminAnalyticsData {
  const now = Date.now();
  const sevenDaysAgo = now - 7 * 24 * 60 * 60 * 1000;
  const thirtyDaysAgo = now - 30 * 24 * 60 * 60 * 1000;
  let minTimestamp = 0;

  if (timeFilter === '7d') {
    minTimestamp = sevenDaysAgo;
  } else if (timeFilter === '30d') {
    minTimestamp = thirtyDaysAgo;
  } else if (timeFilter === '90d') {
    minTimestamp = now - 90 * 24 * 60 * 60 * 1000;
  }

  const timeWindowMatches = canonicalMatches.filter((m) => {
    if (minTimestamp === 0) return true;
    const matchTime = m.createdAt || m.updatedAt;
    return matchTime >= minTimestamp;
  });

  const activeMatches =
    modeFilter === 'all'
      ? timeWindowMatches
      : timeWindowMatches.filter((m) => m.mode === modeFilter);

  interface MutablePlayerAgg {
    userId: string;
    isRegisteredAccount: boolean;
    userName: string;
    userEmail: string;
    photoURL: string | null;
    role: 'admin' | 'user' | 'guest';
    registeredAt: number | null;
    lastLoginAt: number | null;
    presenceStatus: PresenceStatus;
    presenceHeartbeat: number;
    currentRoomCode: string | null;
    firstActivityAt: number;
    totalMatches: number;
    localMatches: number;
    onlineMatches: number;
    completedMatches: number;
    incompleteMatches: number;
    winsCount: number;
    lossesCount: number;
    drawsCount: number;
    lastPlayedAt: number;
    matchesLast7d: number;
    matchesLast30d: number;
    totalPointsScored: number;
    highestMatchScore: number;
    onlineQuestionsAnswered: number;
    onlineCorrectAnswers: number;
    onlineWrongAnswers: number;
    onlineTimeouts: number;
    spectatedMatchesCount: number;
    contributionsCount: number;
    approvedContributionsCount: number;
    customListsCount: number;
    categoryCounts: Map<string, number>;
    matchHistory: AdminPlayerMatchRecord[];
  }

  const playerMap = new Map<string, MutablePlayerAgg>();
  const localPlayerKeys = new Set<string>();
  const onlinePlayerKeys = new Set<string>();

  const getPresenceForUid = (uid: string | null) => {
    if (!uid || !extras?.presenceByUid) {
      return {
        presenceStatus: 'offline' as PresenceStatus,
        lastHeartbeat: 0,
        currentRoomCode: null as string | null,
      };
    }
    const rawP = extras.presenceByUid.get(uid);
    if (!rawP) {
      return {
        presenceStatus: 'offline' as PresenceStatus,
        lastHeartbeat: 0,
        currentRoomCode: null as string | null,
      };
    }
    return {
      presenceStatus: resolveEffectivePresence({
        presenceStatus: rawP.presenceStatus,
        isExplicitlyOnline: rawP.isExplicitlyOnline,
        lastHeartbeat: rawP.lastHeartbeat,
      }),
      lastHeartbeat: rawP.lastHeartbeat || 0,
      currentRoomCode: rawP.currentRoomCode || null,
    };
  };

  const initAggFromUser = (
    playerKey: string,
    isRegistered: boolean,
    displayName: string,
    email: string | null,
    uid: string | null,
    initialMatchTime: number
  ): MutablePlayerAgg => {
    const userProfile = uid ? usersMap.get(uid) : undefined;
    const regAt = userProfile?.createdAt ? getMillis(userProfile.createdAt) : null;
    const loginAt = userProfile?.lastLoginAt ? getMillis(userProfile.lastLoginAt) : null;
    const presence = getPresenceForUid(uid);
    const contribStat = uid ? extras?.contributionsByUid.get(uid) : undefined;
    const listsCount = uid ? extras?.customListsCountByUid.get(uid) || 0 : 0;

    const emailDisplay =
      email ||
      userProfile?.email ||
      (isRegistered ? 'غير مسجل البريد' : 'جلسة زائر / غير مصنف');

    const role: 'admin' | 'user' | 'guest' = isRegistered
      ? userProfile?.role === 'admin'
        ? 'admin'
        : 'user'
      : 'guest';

    const agg: MutablePlayerAgg = {
      userId: playerKey,
      isRegisteredAccount: isRegistered,
      userName: displayName,
      userEmail: emailDisplay,
      photoURL: userProfile?.photoURL || null,
      role,
      registeredAt: regAt,
      lastLoginAt: loginAt,
      presenceStatus: presence.presenceStatus,
      presenceHeartbeat: presence.lastHeartbeat,
      currentRoomCode: presence.currentRoomCode,
      firstActivityAt: initialMatchTime || regAt || loginAt || 0,
      totalMatches: 0,
      localMatches: 0,
      onlineMatches: 0,
      completedMatches: 0,
      incompleteMatches: 0,
      winsCount: 0,
      lossesCount: 0,
      drawsCount: 0,
      lastPlayedAt: 0,
      matchesLast7d: 0,
      matchesLast30d: 0,
      totalPointsScored: 0,
      highestMatchScore: 0,
      onlineQuestionsAnswered: 0,
      onlineCorrectAnswers: 0,
      onlineWrongAnswers: 0,
      onlineTimeouts: 0,
      spectatedMatchesCount: 0,
      contributionsCount: contribStat?.total || 0,
      approvedContributionsCount: contribStat?.approved || 0,
      customListsCount: listsCount,
      categoryCounts: new Map(),
      matchHistory: [],
    };
    playerMap.set(playerKey, agg);
    return agg;
  };

  const getOrInitPlayer = (p: CanonicalParticipant, matchTime: number): MutablePlayerAgg => {
    const existing = playerMap.get(p.playerKey);
    if (existing) {
      if (
        (existing.userEmail === 'غير متوفر' ||
          existing.userEmail === 'غير مسجل البريد' ||
          existing.userEmail === 'حساب مسجل') &&
        p.email
      ) {
        existing.userEmail = p.email;
      }
      if (matchTime > 0 && (existing.firstActivityAt === 0 || matchTime < existing.firstActivityAt)) {
        existing.firstActivityAt = matchTime;
      }
      return existing;
    }

    return initAggFromUser(
      p.playerKey,
      p.isRegisteredAccount,
      p.displayName,
      p.email,
      p.userId,
      matchTime
    );
  };

  interface MutableCategoryAgg {
    categoryName: string;
    selectionCount: number;
    matchKeys: Set<string>;
    playerKeys: Set<string>;
    localSelectionCount: number;
    onlineSelectionCount: number;
    localMatchKeys: Set<string>;
    onlineMatchKeys: Set<string>;
  }

  const categoryMap = new Map<string, MutableCategoryAgg>();
  let totalCategorySelections = 0;

  const ensureCategory = (catName: string): MutableCategoryAgg => {
    if (!categoryMap.has(catName)) {
      categoryMap.set(catName, {
        categoryName: catName,
        selectionCount: 0,
        matchKeys: new Set(),
        playerKeys: new Set(),
        localSelectionCount: 0,
        onlineSelectionCount: 0,
        localMatchKeys: new Set(),
        onlineMatchKeys: new Set(),
      });
    }
    return categoryMap.get(catName)!;
  };

  let totalLocalMatches = 0;
  let totalOnlineMatches = 0;
  let completedMatches = 0;
  let incompleteMatches = 0;
  let unclassifiedMatchesCount = 0;

  let localCompleted = 0;
  let localIncomplete = 0;
  let onlineCompleted = 0;
  let onlineIncomplete = 0;

  let totalTeamScoreSum = 0;
  let totalTeamScoreEntries = 0;
  let overallOnlineQuestionsAnswered = 0;
  let overallOnlineCorrectAnswers = 0;
  let totalSpectatorsJoins = 0;

  activeMatches.forEach((m) => {
    const matchTime = m.updatedAt || m.createdAt;
    const isCompleted = m.status === 'completed';

    if (m.mode === 'local') {
      totalLocalMatches += 1;
      if (isCompleted) localCompleted += 1;
      else localIncomplete += 1;
    } else {
      totalOnlineMatches += 1;
      if (isCompleted) onlineCompleted += 1;
      else onlineIncomplete += 1;
    }

    if (isCompleted) completedMatches += 1;
    else incompleteMatches += 1;

    if (m.isUnclassified) unclassifiedMatchesCount += 1;

    totalSpectatorsJoins += m.spectatorUids.length;
    m.spectatorUids.forEach((sUid) => {
      if (usersMap.has(sUid) || playerMap.has(sUid)) {
        const info = resolveUserDisplayInfo(sUid, null, null, usersMap);
        const sAgg =
          playerMap.get(sUid) ||
          initAggFromUser(sUid, true, info.displayName, info.email, sUid, matchTime);
        sAgg.spectatedMatchesCount += 1;
      }
    });

    m.participants.forEach((p) => {
      const agg = getOrInitPlayer(p, m.createdAt || matchTime);
      agg.totalMatches += 1;
      if (m.mode === 'local') {
        agg.localMatches += 1;
        localPlayerKeys.add(p.playerKey);
      } else {
        agg.onlineMatches += 1;
        onlinePlayerKeys.add(p.playerKey);
      }

      if (isCompleted) {
        agg.completedMatches += 1;
      } else {
        agg.incompleteMatches += 1;
      }

      if (matchTime > agg.lastPlayedAt) {
        agg.lastPlayedAt = matchTime;
      }
      if (matchTime >= sevenDaysAgo) {
        agg.matchesLast7d += 1;
      }
      if (matchTime >= thirtyDaysAgo) {
        agg.matchesLast30d += 1;
      }

      const pScore = Number(p.teamScore) || 0;
      agg.totalPointsScored += pScore;
      if (pScore > agg.highestMatchScore) {
        agg.highestMatchScore = pScore;
      }
      if (m.teams.length > 0) {
        totalTeamScoreSum += pScore;
        totalTeamScoreEntries += 1;
      }

      if (p.questionsAnswered > 0) {
        agg.onlineQuestionsAnswered += p.questionsAnswered;
        agg.onlineCorrectAnswers += p.correctAnswers;
        agg.onlineWrongAnswers += p.wrongAnswers;
        agg.onlineTimeouts += p.timeoutsCount;
        overallOnlineQuestionsAnswered += p.questionsAnswered;
        overallOnlineCorrectAnswers += p.correctAnswers;
      }

      let outcome: AdminPlayerMatchRecord['outcome'] = 'incomplete';
      if (isCompleted) {
        if (m.isTie) {
          agg.drawsCount += 1;
          outcome = 'draw';
        } else if (m.mode === 'online') {
          if (p.teamId && m.winnerTeamId) {
            if (p.teamId === m.winnerTeamId) {
              agg.winsCount += 1;
              outcome = 'win';
            } else {
              agg.lossesCount += 1;
              outcome = 'loss';
            }
          } else if (p.teamName && m.winnerTeamName) {
            if (p.teamName === m.winnerTeamName) {
              agg.winsCount += 1;
              outcome = 'win';
            } else {
              agg.lossesCount += 1;
              outcome = 'loss';
            }
          }
        } else {
          if (m.teams.length >= 2) {
            const firstTeam = m.teams[0];
            if (firstTeam.id === m.winnerTeamId || firstTeam.name === m.winnerTeamName) {
              agg.winsCount += 1;
              outcome = 'win';
            } else {
              agg.lossesCount += 1;
              outcome = 'loss';
            }
          } else if (m.winnerTeamName) {
            agg.winsCount += 1;
            outcome = 'win';
          }
        }
      }

      const otherParticipants = m.participants.filter((op) => op.playerKey !== p.playerKey);
      const opponentLabel =
        otherParticipants.length > 0
          ? otherParticipants.map((op) => op.displayName).join('، ')
          : m.teams
              .filter((t) => t.id !== p.teamId && t.name !== p.teamName)
              .map((t) => t.name)
              .join('، ') || '—';

      agg.matchHistory.push({
        matchKey: m.matchKey,
        date: matchTime,
        mode: m.mode,
        status: m.status,
        roomCode: m.roomCode,
        visibility: m.visibility,
        teamName: p.teamName || m.teams[0]?.name || 'الفريق 1',
        playerScore: pScore,
        opponentScore: p.opponentScore,
        opponentLabel,
        outcome,
        categories: m.subcategoryNames,
        questionsPlayed: m.totalQuestionsPlayed,
        correctAnswers: p.correctAnswers,
        wrongAnswers: p.wrongAnswers,
        timeoutsCount: p.timeoutsCount,
      });

      p.pickedCategories.forEach((catName) => {
        if (!catName) return;
        agg.categoryCounts.set(catName, (agg.categoryCounts.get(catName) || 0) + 1);
      });
    });

    m.categorySelections.forEach((evt) => {
      const cleanName = evt.categoryName.trim();
      if (!cleanName) return;
      totalCategorySelections += 1;
      const cAgg = ensureCategory(cleanName);
      cAgg.selectionCount += 1;
      cAgg.matchKeys.add(m.matchKey);
      evt.playerKeys.forEach((pk) => cAgg.playerKeys.add(pk));

      if (m.mode === 'local') {
        cAgg.localSelectionCount += 1;
        cAgg.localMatchKeys.add(m.matchKey);
      } else {
        cAgg.onlineSelectionCount += 1;
        cAgg.onlineMatchKeys.add(m.matchKey);
      }
    });
  });

  // Always compute 7d & 30d activity across all canonicalMatches (filtered by mode) so recency remains true under 7d filter
  const last7dMap = new Map<string, number>();
  const last30dMap = new Map<string, number>();
  const allTimeMatchCountByUid = new Map<string, number>();
  canonicalMatches
    .filter((m) => (modeFilter === 'all' ? true : m.mode === modeFilter))
    .forEach((m) => {
      const ts = m.updatedAt || m.createdAt;
      m.participants.forEach((p) => {
        if (ts >= sevenDaysAgo) {
          last7dMap.set(p.playerKey, (last7dMap.get(p.playerKey) || 0) + 1);
        }
        if (ts >= thirtyDaysAgo) {
          last30dMap.set(p.playerKey, (last30dMap.get(p.playerKey) || 0) + 1);
        }
      });
    });

  canonicalMatches.forEach((m) => {
    m.participants.forEach((p) => {
      if (p.userId) {
        allTimeMatchCountByUid.set(
          p.userId,
          (allTimeMatchCountByUid.get(p.userId) || 0) + 1
        );
      }
    });
  });

  const finalizePlayer = (agg: MutablePlayerAgg): AdminPlayerSummary => {
    const decided = agg.winsCount + agg.lossesCount + agg.drawsCount;
    const winRate = decided > 0 ? Math.round((agg.winsCount / decided) * 1000) / 10 : 0;
    const completionRate =
      agg.totalMatches > 0
        ? Math.round((agg.completedMatches / agg.totalMatches) * 1000) / 10
        : 0;
    const avgPointsPerMatch =
      agg.totalMatches > 0 ? Math.round(agg.totalPointsScored / agg.totalMatches) : 0;

    // Chronological streak over completed matches
    const completedHistory = [...agg.matchHistory]
      .filter((h) => h.status === 'completed')
      .sort((a, b) => a.date - b.date);
    let runningStreak = 0;
    let bestWinStreak = 0;
    for (const h of completedHistory) {
      if (h.outcome === 'win') {
        runningStreak += 1;
        if (runningStreak > bestWinStreak) bestWinStreak = runningStreak;
      } else {
        runningStreak = 0;
      }
    }

    const sortedCategories = Array.from(agg.categoryCounts.entries())
      .map(([categoryName, count]) => ({ categoryName, count }))
      .sort((a, b) => b.count - a.count || a.categoryName.localeCompare(b.categoryName, 'ar'));
    const topCat = sortedCategories[0]?.categoryName || '—';
    const topCatCount = sortedCategories[0]?.count || 0;

    const onlineAccuracyRate =
      agg.onlineQuestionsAnswered > 0
        ? Math.round((agg.onlineCorrectAnswers / agg.onlineQuestionsAnswered) * 1000) / 10
        : null;

    const lastSeenAt = Math.max(
      agg.lastPlayedAt || 0,
      agg.lastLoginAt || 0,
      agg.presenceHeartbeat || 0
    );

    const sortedHistory = [...agg.matchHistory].sort((a, b) => b.date - a.date);

    return {
      userId: agg.userId,
      isRegisteredAccount: agg.isRegisteredAccount,
      userName: agg.userName,
      userEmail: agg.userEmail,
      photoURL: agg.photoURL,
      role: agg.role,
      registeredAt: agg.registeredAt,
      lastLoginAt: agg.lastLoginAt,
      lastSeenAt,
      presenceStatus: agg.presenceStatus,
      currentRoomCode: agg.currentRoomCode,
      firstActivityAt: agg.firstActivityAt,
      totalMatches: agg.totalMatches,
      localMatches: agg.localMatches,
      onlineMatches: agg.onlineMatches,
      completedMatches: agg.completedMatches,
      incompleteMatches: agg.incompleteMatches,
      completionRate,
      winsCount: agg.winsCount,
      lossesCount: agg.lossesCount,
      drawsCount: agg.drawsCount,
      winRate,
      lastPlayedAt: agg.lastPlayedAt,
      mostPlayedCategory: topCat,
      mostPlayedCategoryCount: topCatCount,
      topCategories: sortedCategories.slice(0, 5),
      matchesLast7d:
        timeFilter === '7d' ? agg.matchesLast7d : last7dMap.get(agg.userId) || agg.matchesLast7d,
      matchesLast30d:
        timeFilter === 'all' || timeFilter === '90d' || timeFilter === '30d'
          ? agg.matchesLast30d
          : last30dMap.get(agg.userId) || agg.matchesLast30d,
      totalPointsScored: agg.totalPointsScored,
      avgPointsPerMatch,
      highestMatchScore: agg.highestMatchScore,
      currentWinStreak: runningStreak,
      bestWinStreak,
      onlineQuestionsAnswered: agg.onlineQuestionsAnswered,
      onlineCorrectAnswers: agg.onlineCorrectAnswers,
      onlineWrongAnswers: agg.onlineWrongAnswers,
      onlineTimeouts: agg.onlineTimeouts,
      onlineAccuracyRate,
      spectatedMatchesCount: agg.spectatedMatchesCount,
      contributionsCount: agg.contributionsCount,
      approvedContributionsCount: agg.approvedContributionsCount,
      customListsCount: agg.customListsCount,
      matchHistory: sortedHistory,
    };
  };

  // Active players who participated in at least 1 match (or spectated) in the current filter
  const allPlayers: AdminPlayerSummary[] = Array.from(playerMap.values())
    .filter((agg) => agg.totalMatches > 0)
    .map(finalizePlayer);

  allPlayers.sort(
    (a, b) =>
      b.totalMatches - a.totalMatches ||
      b.totalPointsScored - a.totalPointsScored ||
      b.lastPlayedAt - a.lastPlayedAt
  );
  const registeredPlayersOnly = allPlayers.filter((p) => p.isRegisteredAccount);

  // Ensure every registered user in `usersMap` is represented in `registeredAccountsAll`
  const registeredAllMap = new Map<string, AdminPlayerSummary>();
  registeredPlayersOnly.forEach((p) => registeredAllMap.set(p.userId, p));

  usersMap.forEach((profile, uid) => {
    if (registeredAllMap.has(uid)) return;
    const existingSpectatorAgg = playerMap.get(uid);
    if (existingSpectatorAgg) {
      registeredAllMap.set(uid, finalizePlayer(existingSpectatorAgg));
      return;
    }
    const { displayName, email } = resolveUserDisplayInfo(
      uid,
      profile.displayName,
      profile.email,
      usersMap
    );
    const agg = initAggFromUser(uid, true, displayName, email, uid, 0);
    registeredAllMap.set(uid, finalizePlayer(agg));
  });

  const registeredAccountsAll = Array.from(registeredAllMap.values()).sort(
    (a, b) =>
      b.totalMatches - a.totalMatches ||
      b.lastSeenAt - a.lastSeenAt ||
      (b.registeredAt || 0) - (a.registeredAt || 0)
  );

  // Leaderboards (prefer registered accounts; fallback to allPlayers if empty)
  const leaderboardBase =
    registeredPlayersOnly.length > 0 ? registeredPlayersOnly : allPlayers;

  const leaderboards = {
    mostPlayed: [...leaderboardBase]
      .sort((a, b) => b.totalMatches - a.totalMatches || b.winsCount - a.winsCount)
      .slice(0, 10),
    mostPoints: [...leaderboardBase]
      .filter((p) => p.totalPointsScored > 0)
      .sort(
        (a, b) =>
          b.totalPointsScored - a.totalPointsScored ||
          b.avgPointsPerMatch - a.avgPointsPerMatch
      )
      .slice(0, 10),
    mostWins: [...leaderboardBase]
      .filter((p) => p.winsCount > 0)
      .sort((a, b) => b.winsCount - a.winsCount || b.winRate - a.winRate)
      .slice(0, 10),
    highestWinRate: [...leaderboardBase]
      .filter((p) => p.winsCount + p.lossesCount + p.drawsCount > 0)
      .sort(
        (a, b) =>
          b.winRate - a.winRate ||
          b.winsCount - a.winsCount ||
          b.completedMatches - a.completedMatches
      )
      .slice(0, 10),
    bestWinStreak: [...leaderboardBase]
      .filter((p) => p.bestWinStreak > 0)
      .sort(
        (a, b) =>
          b.bestWinStreak - a.bestWinStreak ||
          b.currentWinStreak - a.currentWinStreak ||
          b.winsCount - a.winsCount
      )
      .slice(0, 10),
    highestAccuracy: [...leaderboardBase]
      .filter((p) => p.onlineQuestionsAnswered >= 3 && p.onlineAccuracyRate !== null)
      .sort(
        (a, b) =>
          (b.onlineAccuracyRate || 0) - (a.onlineAccuracyRate || 0) ||
          b.onlineCorrectAnswers - a.onlineCorrectAnswers
      )
      .slice(0, 10),
    mostLocal: [...leaderboardBase]
      .filter((p) => p.localMatches > 0)
      .sort((a, b) => b.localMatches - a.localMatches || b.winsCount - a.winsCount)
      .slice(0, 10),
    mostOnline: [...leaderboardBase]
      .filter((p) => p.onlineMatches > 0)
      .sort((a, b) => b.onlineMatches - a.onlineMatches || b.winsCount - a.winsCount)
      .slice(0, 10),
    mostActiveLast30d: [...leaderboardBase]
      .filter((p) => p.matchesLast30d > 0)
      .sort((a, b) => b.matchesLast30d - a.matchesLast30d || b.lastPlayedAt - a.lastPlayedAt)
      .slice(0, 10),
  };

  // Finalize Category Stats
  const categoryStats: AdminCategoryStat[] = Array.from(categoryMap.values())
    .map((c) => ({
      categoryName: c.categoryName,
      selectionCount: c.selectionCount,
      matchesAppearedCount: c.matchKeys.size,
      uniquePlayersCount: c.playerKeys.size,
      selectionPercentage:
        totalCategorySelections > 0
          ? Math.round((c.selectionCount / totalCategorySelections) * 1000) / 10
          : 0,
      localSelectionCount: c.localSelectionCount,
      onlineSelectionCount: c.onlineSelectionCount,
      localMatchesCount: c.localMatchKeys.size,
      onlineMatchesCount: c.onlineMatchKeys.size,
    }))
    .sort(
      (a, b) =>
        b.selectionCount - a.selectionCount ||
        b.matchesAppearedCount - a.matchesAppearedCount
    );

  const topCategoriesAll = categoryStats.slice(0, 10);
  const topCategoriesLocal = [...categoryStats]
    .filter((c) => c.localSelectionCount > 0)
    .sort((a, b) => b.localSelectionCount - a.localSelectionCount)
    .slice(0, 10);
  const topCategoriesOnline = [...categoryStats]
    .filter((c) => c.onlineSelectionCount > 0)
    .sort((a, b) => b.onlineSelectionCount - a.onlineSelectionCount)
    .slice(0, 10);
  const bottom10Categories = [...categoryStats].reverse().slice(0, 10);

  // KPIs
  const totalMatches = activeMatches.length;
  const totalUniquePlayers =
    registeredPlayersOnly.length > 0 ? registeredPlayersOnly.length : allPlayers.length;
  const registeredLocalCount = Array.from(localPlayerKeys).filter(
    (k) => playerMap.get(k)?.isRegisteredAccount && (playerMap.get(k)?.localMatches || 0) > 0
  ).length;
  const registeredOnlineCount = Array.from(onlinePlayerKeys).filter(
    (k) => playerMap.get(k)?.isRegisteredAccount && (playerMap.get(k)?.onlineMatches || 0) > 0
  ).length;

  const localPlayersCount =
    registeredPlayersOnly.length > 0 ? registeredLocalCount : localPlayerKeys.size;
  const onlinePlayersCount =
    registeredPlayersOnly.length > 0 ? registeredOnlineCount : onlinePlayerKeys.size;

  const completionRate =
    totalMatches > 0 ? Math.round((completedMatches / totalMatches) * 1000) / 10 : 0;
  const avgMatchesPerPlayer =
    totalUniquePlayers > 0
      ? Math.round((totalMatches / totalUniquePlayers) * 10) / 10
      : 0;

  const totalRegisteredAccounts =
    usersMap.size > 0 ? usersMap.size : registeredPlayersOnly.length;

  let zeroMatchRegisteredCount = 0;
  if (usersMap.size > 0) {
    usersMap.forEach((_profile, uid) => {
      if ((allTimeMatchCountByUid.get(uid) || 0) === 0) {
        zeroMatchRegisteredCount += 1;
      }
    });
  }

  const activePlayersLast7d = registeredAccountsAll.filter(
    (p) => p.matchesLast7d > 0 || (p.lastSeenAt > 0 && p.lastSeenAt >= sevenDaysAgo)
  ).length;
  const activePlayersLast30d = registeredAccountsAll.filter(
    (p) => p.matchesLast30d > 0 || (p.lastSeenAt > 0 && p.lastSeenAt >= thirtyDaysAgo)
  ).length;

  const returningBase = registeredPlayersOnly.length > 0 ? registeredPlayersOnly : allPlayers;
  const returningPlayersCount = returningBase.filter((p) => p.totalMatches >= 2).length;
  const returningPlayersRate =
    returningBase.length > 0
      ? Math.round((returningPlayersCount / returningBase.length) * 1000) / 10
      : 0;

  const currentlyOnlineCount = registeredAccountsAll.filter(
    (p) => p.presenceStatus !== 'offline'
  ).length;

  const overallAvgPointsPerMatch =
    totalTeamScoreEntries > 0 ? Math.round(totalTeamScoreSum / totalTeamScoreEntries) : 0;

  const overallOnlineAccuracyRate =
    overallOnlineQuestionsAnswered > 0
      ? Math.round((overallOnlineCorrectAnswers / overallOnlineQuestionsAnswered) * 1000) / 10
      : null;

  // Player Engagement Distribution (Registered Accounts All or All Players fallback)
  const distributionSource =
    registeredAccountsAll.length > 0 ? registeredAccountsAll : allPlayers;
  let b0 = 0;
  let b1 = 0;
  let b2to5 = 0;
  let b6to15 = 0;
  let b16plus = 0;
  let onlyLocal = 0;
  let onlyOnline = 0;
  let bothModes = 0;
  let noMatchesInFilter = 0;

  distributionSource.forEach((p) => {
    if (p.totalMatches === 0) {
      b0 += 1;
      noMatchesInFilter += 1;
    } else {
      if (p.totalMatches === 1) b1 += 1;
      else if (p.totalMatches <= 5) b2to5 += 1;
      else if (p.totalMatches <= 15) b6to15 += 1;
      else b16plus += 1;

      if (p.localMatches > 0 && p.onlineMatches > 0) bothModes += 1;
      else if (p.onlineMatches > 0) onlyOnline += 1;
      else if (p.localMatches > 0) onlyLocal += 1;
    }
  });

  const playerEngagementDistribution: PlayerEngagementBucket[] = [
    { bucketLabel: '0 مباريات', count: b0, fill: '#9CA3AF' },
    { bucketLabel: 'مباراة واحدة', count: b1, fill: '#D97706' },
    { bucketLabel: '2–5 مباريات', count: b2to5, fill: '#F07842' },
    { bucketLabel: '6–15 مباراة', count: b6to15, fill: '#14543D' },
    { bucketLabel: '16+ مباراة', count: b16plus, fill: '#0E3F2D' },
  ];

  const playerModeSplit: PlayerModeSplitBucket[] = [
    { name: 'محلي فقط', value: onlyLocal, fill: '#14543D' },
    { name: 'أونلاين فقط', value: onlyOnline, fill: '#F07842' },
    { name: 'محلي + أونلاين', value: bothModes, fill: '#16A34A' },
    { name: 'بدون مباريات', value: noMatchesInFilter, fill: '#CBD5E1' },
  ].filter((d) => d.value > 0);

  // Timeline Builders (Daily, Weekly, Monthly)
  const buildTimeline = (granularity: TimelineGranularity): TimelineBucket[] => {
    const map = new Map<string, TimelineBucket>();

    activeMatches.forEach((m) => {
      const ts = m.createdAt || m.updatedAt;
      if (!ts) return;
      const d = new Date(ts);

      let sortKey = '';
      let dateLabel = '';

      if (granularity === 'daily') {
        const y = d.getFullYear();
        const mo = String(d.getMonth() + 1).padStart(2, '0');
        const day = String(d.getDate()).padStart(2, '0');
        sortKey = `${y}-${mo}-${day}`;
        dateLabel = `${d.getDate()}/${d.getMonth() + 1}`;
      } else if (granularity === 'weekly') {
        const weekStart = new Date(d);
        weekStart.setHours(0, 0, 0, 0);
        weekStart.setDate(d.getDate() - d.getDay());
        const y = weekStart.getFullYear();
        const mo = String(weekStart.getMonth() + 1).padStart(2, '0');
        const day = String(weekStart.getDate()).padStart(2, '0');
        sortKey = `${y}-${mo}-${day}`;
        dateLabel = `أسبوع ${weekStart.getDate()}/${weekStart.getMonth() + 1}`;
      } else {
        const y = d.getFullYear();
        const mo = String(d.getMonth() + 1).padStart(2, '0');
        sortKey = `${y}-${mo}`;
        const arabicMonths = [
          'يناير',
          'فبراير',
          'مارس',
          'أبريل',
          'مايو',
          'يونيو',
          'يوليو',
          'أغسطس',
          'سبتمبر',
          'أكتوبر',
          'نوفمبر',
          'ديسمبر',
        ];
        dateLabel = `${arabicMonths[d.getMonth()]} ${y}`;
      }

      if (!map.has(sortKey)) {
        map.set(sortKey, {
          sortKey,
          dateLabel,
          localCount: 0,
          onlineCount: 0,
          totalCount: 0,
          completedCount: 0,
        });
      }
      const bucket = map.get(sortKey)!;
      bucket.totalCount += 1;
      if (m.mode === 'local') bucket.localCount += 1;
      else bucket.onlineCount += 1;
      if (m.status === 'completed') bucket.completedCount += 1;
    });

    const sorted = Array.from(map.values()).sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    return granularity === 'daily' ? sorted.slice(-21) : sorted.slice(-16);
  };

  // Player Growth Timeline
  const buildPlayerGrowth = () => {
    const growthSource =
      registeredAccountsAll.length > 0 ? registeredAccountsAll : leaderboardBase;
    const dayMap = new Map<string, { sortKey: string; dateLabel: string; count: number }>();

    growthSource.forEach((p) => {
      const ts = p.registeredAt || p.firstActivityAt || p.lastPlayedAt;
      if (!ts) return;
      if (minTimestamp > 0 && ts < minTimestamp) return;
      const d = new Date(ts);
      const y = d.getFullYear();
      const mo = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      const sortKey = `${y}-${mo}-${day}`;
      const dateLabel = `${d.getDate()}/${d.getMonth() + 1}`;
      if (!dayMap.has(sortKey)) {
        dayMap.set(sortKey, { sortKey, dateLabel, count: 0 });
      }
      dayMap.get(sortKey)!.count += 1;
    });

    const baseline =
      minTimestamp > 0
        ? growthSource.filter((p) => {
            const ts = p.registeredAt || p.firstActivityAt || p.lastPlayedAt;
            return ts > 0 && ts < minTimestamp;
          }).length
        : 0;

    let cumulative = baseline;
    return Array.from(dayMap.values())
      .sort((a, b) => a.sortKey.localeCompare(b.sortKey))
      .map((item) => {
        cumulative += item.count;
        return {
          dateLabel: item.dateLabel,
          newPlayers: item.count,
          cumulativePlayers: cumulative,
        };
      })
      .slice(-21);
  };

  const localVsOnlineChartData = [
    { metric: 'إجمالي المباريات', local: totalLocalMatches, online: totalOnlineMatches },
    { metric: 'المكتملة', local: localCompleted, online: onlineCompleted },
    { metric: 'غير المكتملة', local: localIncomplete, online: onlineIncomplete },
    { metric: 'اللاعبون المشاركون', local: localPlayersCount, online: onlinePlayersCount },
  ];

  const completionPieData = [
    { name: 'مكتملة', value: completedMatches, fill: '#14543D' },
    { name: 'غير مكتملة', value: incompleteMatches, fill: '#F07842' },
  ].filter((d) => d.value > 0);

  const topActivePlayersChartData = leaderboards.mostPlayed.slice(0, 8).map((p) => ({
    userId: p.userId,
    name: p.userName.length > 16 ? `${p.userName.slice(0, 15)}..` : p.userName,
    localMatches: p.localMatches,
    onlineMatches: p.onlineMatches,
    totalMatches: p.totalMatches,
    winsCount: p.winsCount,
    totalPointsScored: p.totalPointsScored,
  }));

  return {
    players: allPlayers,
    registeredPlayersOnly,
    registeredAccountsAll,
    categoryStats,
    topCategoriesAll,
    topCategoriesLocal,
    topCategoriesOnline,
    bottom10Categories,
    kpis: {
      totalMatches,
      totalLocalMatches,
      totalOnlineMatches,
      completedMatches,
      incompleteMatches,
      completionRate,
      totalUniquePlayers,
      localPlayersCount,
      onlinePlayersCount,
      registeredAccountsCount: registeredPlayersOnly.length,
      totalRegisteredAccounts,
      zeroMatchRegisteredCount,
      activePlayersLast7d,
      activePlayersLast30d,
      returningPlayersCount,
      returningPlayersRate,
      currentlyOnlineCount,
      overallAvgPointsPerMatch,
      overallOnlineAccuracyRate,
      overallOnlineQuestionsAnswered,
      totalSpectatorsJoins,
      unclassifiedMatchesCount,
      avgMatchesPerPlayer,
    },
    leaderboards,
    matchesTimelineDaily: buildTimeline('daily'),
    matchesTimelineWeekly: buildTimeline('weekly'),
    matchesTimelineMonthly: buildTimeline('monthly'),
    playerGrowthTimeline: buildPlayerGrowth(),
    playerEngagementDistribution,
    playerModeSplit,
    localVsOnlineChartData,
    completionPieData,
    topActivePlayersChartData,
    rawMatchesCount: canonicalMatches.length,
  };
}

// Phase 5 Opt 1: Whole-collection onSnapshot listeners on `gameSessions` and `userGameMatches`
// were removed to prevent unbounded Firestore snapshot reads whenever matches update.
// Admin analytics loads on mount and on explicit refresh via `fetchRawMatchCollectionsForAdmin`.
export function subscribeToAdminMatchUpdates(_onChange: () => void): () => void {
  return () => {};
}
