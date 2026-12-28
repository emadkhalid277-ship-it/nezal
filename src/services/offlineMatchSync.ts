import type { User } from 'firebase/auth';
import type { TeamConfig } from '../types/game';
import type { UserGameMatch } from '../types/match';
import { fetchAllMatchesForUser, saveMatchProgressToFirestore } from './matchService';
import { recordGameSessionInFirestore } from './questionService';
import { syncMyProfileStats } from './profileService';
import { invalidateLeaderboardCaches } from './leaderboardService';

const PENDING_OFFLINE_MATCHES_KEY = 'nizal_pending_offline_matches_v1';
const MAX_PENDING_MATCHES = 30;

export interface PendingOfflineMatchRecord {
  id: string;
  userId?: string | null;
  userEmail?: string | null;
  userName?: string | null;
  matchTitle: string;
  teams: TeamConfig[];
  selectedSubcategories: string[];
  usedTileKeys: string[];
  totalQuestionsPlayed: number;
  winnerTeamName?: string;
  winnerScore?: number;
  completedAtMs: number;
}

function readQueue(): PendingOfflineMatchRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(PENDING_OFFLINE_MATCHES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeQueue(records: PendingOfflineMatchRecord[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PENDING_OFFLINE_MATCHES_KEY,
      JSON.stringify(records.slice(-MAX_PENDING_MATCHES))
    );
  } catch {
    // ignore storage errors
  }
}

export function getPendingOfflineMatchesCount(): number {
  return readQueue().length;
}

export function enqueuePendingOfflineMatch(
  record: PendingOfflineMatchRecord
): void {
  if (!record?.id) return;
  const current = readQueue();
  const existingIdx = current.findIndex((item) => item.id === record.id);
  if (existingIdx >= 0) {
    current[existingIdx] = record;
  } else {
    current.push(record);
  }
  writeQueue(current);
}

let flushInFlight = false;

export async function flushPendingOfflineMatches(
  user: User | null,
  options?: {
    resolveCategoryName?: (token: string) => string;
  }
): Promise<{ syncedCount: number; remainingCount: number }> {
  if (!user?.uid || flushInFlight) {
    return { syncedCount: 0, remainingCount: readQueue().length };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { syncedCount: 0, remainingCount: readQueue().length };
  }

  const queue = readQueue();
  if (queue.length === 0) {
    return { syncedCount: 0, remainingCount: 0 };
  }

  flushInFlight = true;
  const remaining: PendingOfflineMatchRecord[] = [];
  let syncedCount = 0;

  try {
    for (const item of queue) {
      // Only sync records belonging to this user or played while signed out on this device
      if (item.userId && item.userId !== user.uid) {
        remaining.push(item);
        continue;
      }

      try {
        const matchPayload: Partial<UserGameMatch> & { id: string; userId: string } = {
          id: item.id,
          userId: user.uid,
          userEmail: item.userEmail || user.email || null,
          userName: item.userName || user.displayName || null,
          matchTitle: item.matchTitle,
          status: 'completed',
          mode: 'local',
          teams: item.teams,
          selectedSubcategories: item.selectedSubcategories,
          activeTeamIndex: 0,
          usedTileKeys: item.usedTileKeys,
          totalQuestionsPlayed: item.totalQuestionsPlayed,
          winnerTeamName: item.winnerTeamName,
          winnerScore: item.winnerScore,
          activePage: 'results',
          activeQuestionState: null,
        };

        await saveMatchProgressToFirestore(matchPayload);
        await recordGameSessionInFirestore({
          teams: item.teams,
          selectedSubcategories: item.selectedSubcategories,
          totalQuestionsPlayed: item.totalQuestionsPlayed,
          winnerTeamName: item.winnerTeamName || 'تعادل',
          winnerScore: typeof item.winnerScore === 'number' ? item.winnerScore : 0,
          userId: user.uid,
        }).catch(() => {});

        syncedCount++;
      } catch (err) {
        console.warn('Failed to sync offline match:', item.id, err);
        remaining.push(item);
      }
    }

    writeQueue(remaining);

    if (syncedCount > 0) {
      try {
        const allMatches = await fetchAllMatchesForUser(user.uid);
        await syncMyProfileStats(user, allMatches, {
          resolveCategoryName: options?.resolveCategoryName,
        });
        invalidateLeaderboardCaches();
      } catch (err) {
        console.warn('Failed to refresh stats after syncing offline matches:', err);
      }
    }

    return { syncedCount, remainingCount: remaining.length };
  } finally {
    flushInFlight = false;
  }
}
